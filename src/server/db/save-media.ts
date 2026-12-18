import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * DreamForge v0.16 方案 B 媒体工具：
 * - 存档数据库与媒体文件物理隔离（data/saves/<saveId>.sqlite + data/saves/<saveId>.media/）
 * - 已提交媒体文件永久不可变（write-once），每次写入/同槽替换必须生成全新文件名
 * - 跨平台硬链接优先，Termux/Android/FUSE/Windows 跨盘等全部错误码自动降级为复制
 * - 60s mtime 保护的在途文件孤儿清理
 */

export const MEDIA_FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
export const MEDIA_ORPHAN_MIN_AGE_MS = 60_000;

const LINK_FALLBACK_CODES = new Set([
  'EXDEV',
  'EACCES',
  'EPERM',
  'ENOSYS',
  'EOPNOTSUPP',
  'ENOTSUP',
  'EMLINK',
]);

export function safeMediaSaveId(rawSaveId: string): string {
  return String(rawSaveId || '').replace(/[^a-zA-Z0-9_\-]/g, '_');
}

export function getSaveMediaDir(savesDir: string, saveId: string): string {
  return path.join(savesDir, `${safeMediaSaveId(saveId)}.media`);
}

export function isValidMediaFileName(file: string): boolean {
  return typeof file === 'string' && MEDIA_FILE_RE.test(file) && !file.includes('..');
}

/**
 * 跨平台路径穿越校验：拒绝 POSIX 绝对路径、Windows 盘符、UNC 与任何 `..` 越界段，
 * 并确保 path.resolve 后严格位于 mediaDir 内部。
 */
export function resolveSafeMediaFilePath(mediaDir: string, file: string): string | null {
  if (typeof file !== 'string') return null;
  // 不做 trim：文件名必须与登记/目录项逐字节一致，避免 ' a.png' 被解析成 'a.png' 误删合法媒体
  const raw = file;
  if (!raw) return null;
  if (raw.includes('\0')) return null;
  if (raw.startsWith('/') || raw.startsWith('\\') || path.isAbsolute(raw)) return null;
  if (/^[a-zA-Z]:/.test(raw)) return null;
  if (/[\\/]/.test(raw)) return null;
  if (raw === '.' || raw === '..' || raw.includes('..')) return null;
  if (!MEDIA_FILE_RE.test(raw)) return null;
  const base = path.resolve(mediaDir);
  const resolved = path.resolve(base, raw);
  if (resolved !== path.join(base, raw)) return null;
  if (!resolved.startsWith(base + path.sep)) return null;
  return resolved;
}

function sanitizeMediaExt(ext: string | undefined): string {
  const clean = String(ext || '')
    .trim()
    .replace(/^\./, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  return clean.slice(0, 10) || 'bin';
}

export function extensionFromMime(mimeType: string | null | undefined): string {
  const mime = String(mimeType || '').trim().toLowerCase();
  if (!mime) return 'bin';
  const map: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/svg+xml': 'svg',
    'audio/mpeg': 'mp3',
    'audio/mp3': 'mp3',
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
    'audio/ogg': 'ogg',
    'audio/mp4': 'm4a',
    'audio/aac': 'aac',
    'audio/webm': 'webm',
    'video/mp4': 'mp4',
    'application/json': 'json',
    'text/plain': 'txt',
    'text/markdown': 'md',
    'text/html': 'html',
  };
  return map[mime] || 'bin';
}

export function mimeFromMediaFile(file: string): string {
  const ext = path.extname(file).slice(1).toLowerCase();
  const map: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
    svg: 'image/svg+xml',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    m4a: 'audio/mp4',
    aac: 'audio/aac',
    webm: 'audio/webm',
    mp4: 'video/mp4',
    json: 'application/json',
    txt: 'text/plain; charset=utf-8',
    md: 'text/markdown; charset=utf-8',
    html: 'text/html; charset=utf-8',
    bin: 'application/octet-stream',
  };
  return map[ext] || 'application/octet-stream';
}

/**
 * write-once 原子写盘：
 * 1) 先写入 .tmp_<attId>_<rand>.<ext>；
 * 2) renameSync 为全新唯一文件名 <attId>.<ext>（若目标名已存在则追加随机后缀，绝不复用/覆写旧文件）。
 * 返回的 mediaFile 仅含单段安全文件名。
 */
export function writeMediaAtomically(params: {
  mediaDir: string;
  attachmentId: string;
  ext?: string;
  mimeType?: string | null;
  data: Buffer | Uint8Array;
  now?: number;
}): { mediaFile: string; mediaBytes: number; filePath: string } {
  const mediaDir = params.mediaDir;
  fs.mkdirSync(mediaDir, { recursive: true });
  const baseId = String(params.attachmentId || '').replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 96) || 'att';
  const ext = sanitizeMediaExt(params.ext || extensionFromMime(params.mimeType));
  const rand = crypto.randomBytes(4).toString('hex');
  let mediaFile = `${baseId}.${ext}`;
  if (fs.existsSync(path.join(mediaDir, mediaFile))) {
    mediaFile = `${baseId}_${rand}.${ext}`;
  }
  if (!isValidMediaFileName(mediaFile)) {
    mediaFile = `att_${Date.now().toString(36)}_${rand}.${ext}`;
  }
  const tmpFile = `.tmp_${baseId}_${rand}.${ext}`;
  const tmpPath = path.join(mediaDir, tmpFile);
  const buf = Buffer.isBuffer(params.data) ? params.data : Buffer.from(params.data);
  try {
    fs.writeFileSync(tmpPath, buf);
    // 使用 COPYFILE_EXCL 原子独占创建目标文件，避免 existsSync→rename 竞态覆盖已登记媒体
    let chosen = mediaFile;
    let createdPath = '';
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const target = path.join(mediaDir, chosen);
      try {
        fs.copyFileSync(tmpPath, target, fs.constants.COPYFILE_EXCL);
        createdPath = target;
        break;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code !== 'EEXIST') throw err;
        const suffix = attempt === 0 ? rand : `${rand}${attempt}`;
        const candidate = `${baseId}_${suffix}.${ext}`;
        chosen = isValidMediaFileName(candidate)
          ? candidate
          : `att_${Date.now().toString(36)}_${suffix}.${ext}`;
      }
    }
    if (!createdPath) throw new Error('无法生成唯一媒体文件名');
    return { mediaFile: chosen, mediaBytes: buf.byteLength, filePath: createdPath };
  } finally {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore temp cleanup failure
    }
  }
}

export interface MediaLinkDeps {
  linkSync?: (existingPath: string, newPath: string) => void;
  copyFileSync?: (src: string, dest: string) => void;
}

export interface MediaLinkResult {
  linked: string[];
  copied: string[];
  skipped: string[];
}

/**
 * forkSave 媒体克隆：优先硬链接，遇跨盘/权限/平台不支持错误码无感降级复制；
 * 源文件缺失（轻备份导入后）记 warn 并跳过，绝不阻断分叉。
 */
export function linkOrCopyMediaFiles(
  sourceDir: string,
  destDir: string,
  files: string[],
  deps?: MediaLinkDeps & { onWarn?: (message: string) => void },
): MediaLinkResult {
  const linkSync = deps?.linkSync ?? ((src: string, dest: string) => fs.linkSync(src, dest));
  const copyFileSync = deps?.copyFileSync ?? ((src: string, dest: string) => fs.copyFileSync(src, dest));
  const warn = deps?.onWarn ?? ((message: string) => console.warn(message));
  const result: MediaLinkResult = { linked: [], copied: [], skipped: [] };
  fs.mkdirSync(destDir, { recursive: true });
  for (const file of files) {
    if (!isValidMediaFileName(file)) {
      result.skipped.push(String(file));
      continue;
    }
    const srcPath = resolveSafeMediaFilePath(sourceDir, file);
    const destPath = resolveSafeMediaFilePath(destDir, file);
    if (!srcPath || !destPath) {
      result.skipped.push(file);
      continue;
    }
    if (!fs.existsSync(srcPath)) {
      warn(`[save-media] 源媒体文件缺失，分叉时跳过：${file}`);
      result.skipped.push(file);
      continue;
    }
    try {
      linkSync(srcPath, destPath);
      result.linked.push(file);
      continue;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') {
        warn(`[save-media] 源媒体文件缺失（ENOENT），分叉时跳过：${file}`);
        result.skipped.push(file);
        continue;
      }
      if (code === 'EEXIST') {
        // 目标目录为全新目录时理论上不会出现；若出现则视为已存在，直接保留
        result.linked.push(file);
        continue;
      }
      if (!code || !LINK_FALLBACK_CODES.has(code)) {
        throw err;
      }
    }
    try {
      copyFileSync(srcPath, destPath);
      result.copied.push(file);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') {
        warn(`[save-media] 复制源媒体文件时缺失（ENOENT），分叉时跳过：${file}`);
        result.skipped.push(file);
        continue;
      }
      throw err;
    }
  }
  return result;
}

export function unlinkMediaFilesQuietly(mediaDir: string, files: Iterable<string>): string[] {
  const removed: string[] = [];
  for (const file of files) {
    if (!isValidMediaFileName(file)) continue;
    const fp = resolveSafeMediaFilePath(mediaDir, file);
    if (!fp) continue;
    try {
      if (fs.existsSync(fp)) {
        fs.unlinkSync(fp);
        removed.push(file);
      }
    } catch {
      // best-effort cleanup; never block transaction commit callers
    }
  }
  return removed;
}

export function removeSaveMediaDir(savesDir: string, saveId: string): void {
  const dir = getSaveMediaDir(savesDir, saveId);
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // best-effort cleanup
  }
}

/**
 * 清理未登记在 turn_attachments.media_file 的孤儿文件与 .tmp_* 残留；
 * mtime 距今 < minAgeMs（默认 60s）的在途文件绝不误删。
 */
export function cleanupOrphanMediaFiles(
  store: { listAllMediaFiles: () => string[] },
  mediaDir: string,
  options?: { now?: number; minAgeMs?: number; onWarn?: (message: string) => void },
): { removed: string[]; skippedRecent: string[]; kept: string[] } {
  const now = options?.now ?? Date.now();
  const minAgeMs = options?.minAgeMs ?? MEDIA_ORPHAN_MIN_AGE_MS;
  const warn = options?.onWarn ?? ((message: string) => console.warn(message));
  const removed: string[] = [];
  const skippedRecent: string[] = [];
  const kept: string[] = [];
  if (!fs.existsSync(mediaDir)) {
    return { removed, skippedRecent, kept };
  }
  const registered = new Set(store.listAllMediaFiles());
  let entries: string[] = [];
  try {
    entries = fs.readdirSync(mediaDir);
  } catch (err) {
    warn(`[save-media] 读取媒体目录失败：${err instanceof Error ? err.message : String(err)}`);
    return { removed, skippedRecent, kept };
  }
  for (const entry of entries) {
    let fp = resolveSafeMediaFilePath(mediaDir, entry);
    if (!fp && /^\.tmp_[A-Za-z0-9_.-]{1,127}$/.test(entry) && !entry.includes('..')) {
      const base = path.resolve(mediaDir);
      const candidate = path.resolve(base, entry);
      if (candidate === path.join(base, entry) && candidate.startsWith(base + path.sep)) {
        fp = candidate;
      }
    }
    if (!fp) continue;
    let stat: fs.Stats;
    try {
      stat = fs.statSync(fp);
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;
    if (now - stat.mtimeMs < minAgeMs) {
      skippedRecent.push(entry);
      continue;
    }
    const isTmp = entry.startsWith('.tmp_');
    if (isTmp || !registered.has(entry)) {
      try {
        fs.unlinkSync(fp);
        removed.push(entry);
      } catch (err) {
        warn(`[save-media] 清理孤儿媒体失败 ${entry}：${err instanceof Error ? err.message : String(err)}`);
      }
    } else {
      kept.push(entry);
    }
  }
  return { removed, skippedRecent, kept };
}
