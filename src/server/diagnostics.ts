import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DATA_DIR, getEngineConfig, getMaskedModelsSummary, PRESETS_DIR, SAVES_DIR, WORLDPACKS_DIR } from './config.js';
import {
  formatEntryText,
  getLogSettings,
  LOG_DIR,
  queryLogs,
  statsLogs,
} from './logger.js';

function dirSize(dir: string): { files: number; bytes: number } {
  try {
    let files = 0;
    let bytes = 0;
    for (const f of fs.readdirSync(dir)) {
      const st = fs.statSync(path.join(dir, f));
      if (st.isFile()) {
        files += 1;
        bytes += st.size;
      }
    }
    return { files, bytes };
  } catch {
    return { files: 0, bytes: 0 };
  }
}

function mb(n: number): string {
  return `${(n / 1024 / 1024).toFixed(2)}MB`;
}

/**
 * 一键诊断包：环境 + 配置摘要（无密钥）+ 近期异常 + 最近请求，
 * 供用户复制/导出后直接发给 AI 或开发者定位问题。
 */
export function buildDiagnosticReport(extra?: { clientEnv?: Record<string, unknown> }): string {
  const cfg = getEngineConfig();
  const stats = statsLogs({ maxFiles: 4 });
  const lines: string[] = [];
  const push = (s = '') => lines.push(s);

  push('==================== 造梦工坊 诊断包 ====================');
  push(`生成时间：${new Date().toLocaleString('zh-CN', { hour12: false })}`);
  push();
  push('## 运行环境');
  push(`- Node ${process.version} · ${process.platform}/${process.arch} · pid ${process.pid}`);
  push(`- 服务已运行：${Math.round(process.uptime())}s · 端口 ${cfg.port} · 主机 ${os.hostname()}`);
  push(`- 内存：RSS ${mb(process.memoryUsage().rss)} · Heap ${mb(process.memoryUsage().heapUsed)}`);
  push(`- cwd：${process.cwd()}`);
  push(`- 前端产物 dist/web：${fs.existsSync(path.join(DATA_DIR, '..', 'dist', 'web')) ? '存在' : '缺失（需要 pnpm build）'}`);
  const wp = dirSize(WORLDPACKS_DIR);
  const sv = dirSize(SAVES_DIR);
  const pr = dirSize(PRESETS_DIR);
  push(`- 数据：世界包文件 ${wp.files}（${mb(wp.bytes)}）· 存档文件 ${sv.files}（${mb(sv.bytes)}）· 预设文件 ${pr.files}`);
  push();
  push('## 模型配置（密钥已隐藏）');
  try {
    const m = getMaskedModelsSummary() as Record<string, { model: string; configured: boolean; baseUrl?: string }>;
    for (const [k, v] of Object.entries(m)) {
      push(`- ${k}: ${v.model} ${v.configured ? '✔已配置密钥' : '✘未配置密钥'}${v.baseUrl ? ` @ ${v.baseUrl}` : ''}`);
    }
  } catch {
    push('- （读取失败）');
  }
  push(
    `- 检索：${cfg.retrieval.routerProvider} · 精排 ${cfg.retrieval.memoryRerankMode} · 改写 ${cfg.retrieval.queryRewriteMode}`,
  );
  push();
  push('## 日志设置');
  push(`- ${JSON.stringify(getLogSettings())}`);
  push(`- 目录：${LOG_DIR}（${stats.files.length} 个文件 / ${mb(stats.totalBytes)}）`);
  push(
    `- 近期统计：共 ${stats.total} 条 · DEBUG ${stats.byLevel.debug} / INFO ${stats.byLevel.info} / WARN ${stats.byLevel.warn} / ERROR ${stats.byLevel.error} · 服务端 ${stats.bySource.server} / 前端 ${stats.bySource.client}`,
  );
  if (extra?.clientEnv) {
    push();
    push('## 浏览器环境');
    push(`- ${JSON.stringify(extra.clientEnv)}`);
  }

  const errs = queryLogs({ minLevel: 'warn', lines: 60, maxFiles: 4 }).entries;
  push();
  push(`## 最近 ${errs.length} 条 WARN/ERROR（时间升序）`);
  if (errs.length === 0) push('（无异常记录）');
  for (const e of errs) push(formatEntryText(e, 'brief'));

  const reqs = queryLogs({ category: 'http', lines: 30, maxFiles: 2 }).entries;
  push();
  push(`## 最近 ${reqs.length} 条 API 请求`);
  for (const e of reqs) push(formatEntryText(e, 'none'));

  const clientErr = queryLogs({ src: 'client', minLevel: 'error', lines: 20, maxFiles: 4 }).entries;
  push();
  push(`## 最近 ${clientErr.length} 条 浏览器端 ERROR（含弹窗原文与请求面包屑）`);
  for (const e of clientErr) push(formatEntryText(e, 'full'));

  push();
  push('=== 诊断包结束 ===');
  return `${lines.join('\n')}\n`;
}
