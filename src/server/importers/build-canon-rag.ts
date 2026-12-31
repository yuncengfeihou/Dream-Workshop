import fs from 'node:fs';
import path from 'node:path';
import { getExternalPaths, resolveExternalDir, WORLDPACKS_DIR } from '../config.js';
import { CanonRagStore, type CanonChunkInput } from '../db/canon-rag.js';
import { embedTexts } from '../llm/embedding.js';

function chapterToPhase(ch: number): number {
  if (ch <= 105) return 1; // 第一卷·文州潜龙
  if (ch <= 205) return 2; // 第二卷·入京夺魁与清田
  if (ch <= 305) return 3; // 第三卷·万寿宫变与释仆
  if (ch <= 385) return 4; // 第四卷·鲛人武举与南北征伐
  return 5; // 第五卷·迟暮清洗与未知终章
}

function splitLongText(text: string, maxChars = 1100, overlap = 160): string[] {
  const clean = text.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (clean.length <= maxChars) return clean ? [clean] : [];
  const chunks: string[] = [];
  let start = 0;
  while (start < clean.length) {
    let end = Math.min(clean.length, start + maxChars);
    if (end < clean.length) {
      const nl = clean.lastIndexOf('\n', end);
      if (nl > start + maxChars * 0.55) end = nl;
    }
    const piece = clean.slice(start, end).trim();
    if (piece.length >= 40) chunks.push(piece);
    if (end >= clean.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return chunks;
}

function walkMarkdownFiles(dir: string): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkMarkdownFiles(full));
    else if (entry.name.endsWith('.md')) out.push(full);
  }
  return out;
}

function inferWikiPhase(relPath: string): number {
  if (relPath.includes('01-') || relPath.includes('文州')) return 1;
  if (relPath.includes('02-') || relPath.includes('京城')) return 2;
  if (relPath.includes('03-') || relPath.includes('万寿')) return 3;
  if (relPath.includes('04-') || relPath.includes('05-') || relPath.includes('鲛人')) return 4;
  if (relPath.includes('06-')) return 5;
  return 1; // 通用人物/世界观 Wiki 归为 Phase 1（允许系统考据）
}

export async function buildJiangdarenCanonRag(): Promise<{
  dbPath: string;
  stats: { total: number; chapters: number; wikis: number; embedded: number };
}> {
  const novelDir = resolveExternalDir(
    'DF_NOVEL_DIR',
    path.join(getExternalPaths().novelSourcesDir, '女尊：姜大人她只想升官'),
  );
  if (!fs.existsSync(novelDir)) {
    throw new Error(
      `未找到原著目录: ${novelDir}（请在 项目根目录的 .env 中设置 DF_NOVEL_DIR 或 DF_NOVEL_SOURCES_DIR）`,
    );
  }
  const wikiDir = path.join(novelDir, 'wiki');
  const chunks: CanonChunkInput[] = [];

  // 1. 切片全部 416 章原著正文（仅只读！）
  const chapterFiles = fs
    .readdirSync(novelDir)
    .filter((f) => /^第\d+章.*\.txt$/.test(f))
    .sort((a, b) => {
      const na = Number(a.match(/^第(\d+)章/)?.[1] || 0);
      const nb = Number(b.match(/^第(\d+)章/)?.[1] || 0);
      return na - nb;
    });

  for (const file of chapterFiles) {
    const m = file.match(/^第(\d+)章\s*(.*?)\.txt$/);
    const chNum = Number(m?.[1] || 0);
    const chTitle = m?.[2]?.trim() || file.replace(/\.txt$/, '');
    const raw = fs.readFileSync(path.join(novelDir, file), 'utf8');
    const parts = splitLongText(raw, 1150, 160);
    const phase = chapterToPhase(chNum);
    parts.forEach((p, idx) => {
      chunks.push({
        id: `ch_${chNum}_${idx + 1}`,
        sourceType: 'chapter',
        title: `第${chNum}章 ${chTitle}`,
        chapterNum: chNum,
        phase,
        content: p,
      });
    });
  }

  // 2. 切片全部 46 份全核验 Wiki，并全量计算 4096 维 Qwen3-Embedding-8B 向量
  const wikiFiles = walkMarkdownFiles(wikiDir);
  const wikiChunks: CanonChunkInput[] = [];
  for (const fullPath of wikiFiles) {
    const rel = path.relative(wikiDir, fullPath).replace(/\\/g, '/');
    const raw = fs.readFileSync(fullPath, 'utf8');
    const parts = splitLongText(raw, 1000, 120);
    const phase = inferWikiPhase(rel);
    parts.forEach((p, idx) => {
      wikiChunks.push({
        id: `wiki_${rel.replace(/[^a-zA-Z0-9_\u4e00-\u9fa5]/g, '_')}_${idx + 1}`,
        sourceType: 'wiki',
        title: `Wiki · ${rel.replace(/\.md$/, '')}`,
        chapterNum: null,
        phase,
        content: p,
      });
    });
  }

  console.log(`📚 正在为 ${wikiChunks.length} 个核验 Wiki 切片计算 Qwen3-Embedding-8B (4096维) 语义向量...`);
  const BATCH_SIZE = 24;
  let embeddedOk = 0;
  for (let i = 0; i < wikiChunks.length; i += BATCH_SIZE) {
    const batch = wikiChunks.slice(i, i + BATCH_SIZE);
    const vecs = await embedTexts(
      batch.map((b) => `${b.title}\n${b.content}`),
      25_000,
    );
    if (vecs && vecs.length === batch.length) {
      batch.forEach((b, idx) => {
        b.embedding = vecs[idx];
        embeddedOk += 1;
      });
    }
  }
  console.log(`✅ Wiki 语义向量计算完成: ${embeddedOk}/${wikiChunks.length}`);

  chunks.push(...wikiChunks);

  const dbPath = path.join(WORLDPACKS_DIR, 'jiang_daren.canon.sqlite');
  const store = new CanonRagStore(dbPath);
  store.replaceAll(chunks);
  const stats = store.getStats();

  // 立刻自测一次真实考据检索（FTS5 + 4096维向量 + Qwen3-Reranker-8B）
  const sample = await store.search({ query: '冬狩白狐黑熊 姜念之救人', maxPhase: 5, topK: 3 });
  console.log('🔍 实时考据自测 Top-3:', sample.map((s) => `[${s.score}] ${s.title} (${s.snippet.slice(0, 42).replace(/\s+/g, ' ')}…)`));

  store.close();
  return { dbPath, stats };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  buildJiangdarenCanonRag()
    .then((res) => console.log('🎉 416 章原著 + Wiki 考据 RAG 库构建完成:', JSON.stringify(res, null, 2)))
    .catch((err) => {
      console.error('❌ 构建失败:', err);
      process.exit(1);
    });
}
