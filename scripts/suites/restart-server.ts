import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { getEngineConfig, PROJECT_ROOT } from '../../src/server/config.js';
import { LOG_DIR } from '../../src/server/logger.js';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function findListeningPids(port: number): number[] {
  try {
    if (process.platform === 'win32') {
      const out = execFileSync(
        'powershell',
        [
          '-NoProfile',
          '-Command',
          `(Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue).OwningProcess | Sort-Object -Unique`,
        ],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
      );
      return out
        .split(/\r?\n/)
        .map((line) => Number(line.trim()))
        .filter((pid) => Number.isInteger(pid) && pid > 0 && pid !== process.pid);
    }
    const out = execFileSync('lsof', ['-ti', `tcp:${port}`, '-sTCP:LISTEN'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out
      .split(/\r?\n/)
      .map((line) => Number(line.trim()))
      .filter((pid) => Number.isInteger(pid) && pid > 0 && pid !== process.pid);
  } catch {
    return [];
  }
}

async function stopExistingListeners(port: number): Promise<number[]> {
  const pids = findListeningPids(port);
  for (const pid of pids) {
    try {
      if (process.platform === 'win32') {
        execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
      } else {
        process.kill(pid, 'SIGTERM');
      }
    } catch {
      // ignore already exited
    }
  }
  if (pids.length > 0) {
    for (let i = 0; i < 20; i += 1) {
      if (findListeningPids(port).length === 0) break;
      await sleep(250);
    }
  }
  return pids;
}

function readTail(filePath: string, maxChars = 1200): string {
  try {
    if (!fs.existsSync(filePath)) return '';
    const text = fs.readFileSync(filePath, 'utf8').trim();
    return text.length > maxChars ? text.slice(-maxChars) : text;
  } catch {
    return '';
  }
}

async function main(): Promise<void> {
  const cfg = getEngineConfig();
  const port = cfg.port;
  const bindHost = process.env.DF_HOST || '127.0.0.1';
  const probeHost = bindHost === '0.0.0.0' || bindHost === '::' ? '127.0.0.1' : bindHost;
  const healthUrl = `http://${probeHost}:${port}/api/health`;

  const stopped = await stopExistingListeners(port);
  if (stopped.length > 0) {
    console.log(`🛑 已停止端口 ${port} 旧服务进程: ${stopped.join(', ')}`);
  }

  fs.mkdirSync(LOG_DIR, { recursive: true });
  const outLogPath = path.join(LOG_DIR, 'server-console.log');
  const errLogPath = path.join(LOG_DIR, 'server-console.err.log');
  const outFd = fs.openSync(outLogPath, 'w');
  const errFd = fs.openSync(errLogPath, 'w');

  const tsxCli = path.join(PROJECT_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const child = spawn(process.execPath, [tsxCli, 'src/server/index.ts'], {
    cwd: PROJECT_ROOT,
    detached: true,
    windowsHide: true,
    stdio: ['ignore', outFd, errFd],
  });
  fs.closeSync(outFd);
  fs.closeSync(errFd);
  child.unref();

  const deadline = Date.now() + 15_000;
  let lastError = 'no response';
  while (Date.now() < deadline) {
    await sleep(300);
    try {
      const res = await fetch(healthUrl, { signal: AbortSignal.timeout(2_000) });
      if (res.ok) {
        const json = (await res.json()) as { ok?: boolean; engine?: string };
        if (json?.ok) {
          console.log(`✅ 造梦工坊已重启并健康就绪: ${json.engine ?? 'DreamForge'} | ${healthUrl} | PID=${child.pid}`);
          console.log(`   控制台日志: ${path.relative(PROJECT_ROOT, outLogPath)}`);
          return;
        }
        lastError = `unexpected payload: ${JSON.stringify(json)}`;
      } else {
        lastError = `HTTP ${res.status}`;
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  console.error(`❌ 造梦工坊重启后健康检查超时 (${healthUrl}): ${lastError}`);
  const errTail = readTail(errLogPath);
  const outTail = readTail(outLogPath);
  if (errTail) console.error(`--- stderr ---\n${errTail}`);
  if (outTail) console.error(`--- stdout ---\n${outTail}`);
  process.exit(1);
}

void main();
