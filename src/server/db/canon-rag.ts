import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { toChineseBigrams } from '../../shared/calendar.js';
import type { CanonExcerpt } from '../../shared/types.js';
import { bufferToFloat32, cosineSimilarity, embedSingle, float32ToBuffer } from '../llm/embedding.js';
import { callSiliconFlowRerank } from '../llm/retrieval.js';
import { runSchemaInitWithVersionGuard, CANON_APPLICATION_ID, CANON_SCHEMA_VERSION } from './schema-version.js';

export interface CanonChunkInput {
  id: string;
  sourceType: 'chapter' | 'wiki';
  title: string;
  chapterNum: number | null;
  phase: number;
  content: string;
  embedding?: Float32Array | null;
}

export class CanonRagStore {
  private db: DatabaseSync;
  public readonly filePath: string;

  constructor(filePath: string) {
    this.filePath = filePath;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    this.db = new DatabaseSync(filePath);
    try {
      runSchemaInitWithVersionGuard(
        this.db,
        {
          label: 'Canon 典籍库',
          filePath,
          applicationId: CANON_APPLICATION_ID,
          expected: CANON_SCHEMA_VERSION,
        },
        () => this.initSchema(),
      );
      this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS canon_chunks (
        id TEXT PRIMARY KEY,
        source_type TEXT NOT NULL,
        title TEXT NOT NULL,
        chapter_num INTEGER,
        phase INTEGER NOT NULL DEFAULT 1,
        content TEXT NOT NULL,
        embedding BLOB
      );

      CREATE INDEX IF NOT EXISTS idx_canon_phase ON canon_chunks(phase, source_type);

      CREATE VIRTUAL TABLE IF NOT EXISTS canon_chunks_fts USING fts5(
        chunk_id UNINDEXED,
        bigrams
      );
    `);
  }

  public replaceAll(chunks: CanonChunkInput[]): void {
    this.db.exec('BEGIN');
    try {
      this.db.exec('DELETE FROM canon_chunks; DELETE FROM canon_chunks_fts;');
      const ins = this.db.prepare(
        `INSERT INTO canon_chunks (id, source_type, title, chapter_num, phase, content, embedding)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      const insFts = this.db.prepare('INSERT INTO canon_chunks_fts (chunk_id, bigrams) VALUES (?, ?)');

      for (const c of chunks) {
        ins.run(
          c.id,
          c.sourceType,
          c.title,
          c.chapterNum,
          c.phase,
          c.content,
          c.embedding ? float32ToBuffer(c.embedding) : null,
        );
        insFts.run(c.id, toChineseBigrams(`${c.title} ${c.content}`));
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public getStats(): { total: number; chapters: number; wikis: number; embedded: number } {
    const row = this.db
      .prepare(
        `SELECT
          COUNT(*) as total,
          SUM(CASE WHEN source_type='chapter' THEN 1 ELSE 0 END) as chapters,
          SUM(CASE WHEN source_type='wiki' THEN 1 ELSE 0 END) as wikis,
          SUM(CASE WHEN embedding IS NOT NULL THEN 1 ELSE 0 END) as embedded
        FROM canon_chunks`,
      )
      .get() as Record<string, number>;
    return {
      total: Number(row.total || 0),
      chapters: Number(row.chapters || 0),
      wikis: Number(row.wikis || 0),
      embedded: Number(row.embedded || 0),
    };
  }

  /**
   * 混合考据检索：FTS5 Bigram BM25 + Wiki 4096维向量 RRF 粗召回 → Qwen3-Reranker-8B 0.99 级精排
   */
  public async search(params: {
    query: string;
    maxPhase?: number;
    topK?: number;
    sourceFilter?: 'all' | 'chapter' | 'wiki';
  }): Promise<CanonExcerpt[]> {
    const query = params.query.trim();
    if (!query) return [];
    const maxPhase = params.maxPhase ?? 5;
    const topK = params.topK ?? 5;
    const sourceFilter = params.sourceFilter ?? 'all';

    const rrf = new Map<string, number>();
    const addRrf = (id: string, rank: number, weight = 1.0) => {
      rrf.set(id, (rrf.get(id) || 0) + weight / (60 + rank));
    };

    // 路 1：FTS5 Bigram 全库检索（覆盖 416 章原文 + 46 份 Wiki）
    const bigrams = toChineseBigrams(query)
      .split(/\s+/)
      .filter((t) => t.length >= 2)
      .slice(0, 20);
    if (bigrams.length > 0) {
      const ftsQuery = bigrams.map((t) => `"${t.replace(/"/g, '')}"`).join(' OR ');
      try {
        const rows = this.db
          .prepare('SELECT chunk_id FROM canon_chunks_fts WHERE canon_chunks_fts MATCH ? ORDER BY bm25(canon_chunks_fts) LIMIT 60')
          .all(ftsQuery) as Array<{ chunk_id: string }>;
        rows.forEach((r, idx) => addRrf(String(r.chunk_id), idx + 1, 1.0));
      } catch {
        // ignore FTS syntax edge
      }
    }

    // 路 2：4096维语义向量检索（覆盖已嵌入的 Wiki 考据库，抓跨词义/隐喻）
    const qVec = await embedSingle(query);
    if (qVec) {
      const embRows = this.db
        .prepare('SELECT id, phase, source_type, embedding FROM canon_chunks WHERE embedding IS NOT NULL AND phase <= ?')
        .all(maxPhase) as Array<{ id: string; phase: number; source_type: string; embedding: Uint8Array }>;
      const scored: Array<{ id: string; sim: number }> = [];
      let dimMismatchCount = 0;
      let mismatchSampleDim = 0;
      for (const r of embRows) {
        if (sourceFilter !== 'all' && r.source_type !== sourceFilter) continue;
        const vec = bufferToFloat32(r.embedding);
        if (vec.length !== qVec.length) {
          dimMismatchCount += 1;
          if (mismatchSampleDim === 0) mismatchSampleDim = vec.length;
          continue;
        }
        const sim = cosineSimilarity(qVec, vec);
        if (sim > 0.25) scored.push({ id: String(r.id), sim });
      }
      if (dimMismatchCount > 0) {
        console.warn(
          `[Embedding] CanonRag 跳过 ${dimMismatchCount} 条异维旧向量（库内 ${mismatchSampleDim}d vs 当前 ${qVec.length}d），已回退全文检索`,
        );
      }
      scored.sort((a, b) => b.sim - a.sim);
      scored.slice(0, 24).forEach((s, idx) => addRrf(s.id, idx + 1, 1.2));
    }

    const candidateIds = [...rrf.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([id]) => id)
      .slice(0, 32);
    if (candidateIds.length === 0) return [];

    const stmt = this.db.prepare('SELECT id, source_type, title, chapter_num, phase, content FROM canon_chunks WHERE id = ?');
    const candidates: CanonExcerpt[] = [];
    for (const id of candidateIds) {
      const r = stmt.get(id) as Record<string, unknown> | undefined;
      if (!r) continue;
      const phase = Number(r.phase || 1);
      const st = String(r.source_type) as 'chapter' | 'wiki';
      if (phase > maxPhase) continue;
      if (sourceFilter !== 'all' && st !== sourceFilter) continue;
      candidates.push({
        id: String(r.id),
        sourceType: st,
        title: String(r.title),
        chapterNum: r.chapter_num !== null && r.chapter_num !== undefined ? Number(r.chapter_num) : null,
        phase,
        snippet: String(r.content),
      });
    }
    if (candidates.length === 0) return [];

    // 路 3：Qwen3-Reranker-8B 高锐度精排
    const docs = candidates.map((c) => `[${c.sourceType === 'wiki' ? '核验Wiki' : `原著第${c.chapterNum}章`} · ${c.title}]\n${c.snippet}`);
    const rr = await callSiliconFlowRerank(query, docs, Math.min(topK, candidates.length), 8000);
    if (rr && rr.length > 0) {
      return rr
        .filter((x) => candidates[x.index] && x.score >= 0.08)
        .slice(0, topK)
        .map((x) => ({
          ...candidates[x.index],
          score: Number(x.score.toFixed(4)),
        }));
    }

    return candidates.slice(0, topK);
  }

  public close(): void {
    this.db.close();
  }
}
