import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { PlayerPersona } from '../shared/types.js';
import { isSafeAssetId } from '../shared/ui-state.js';

export class PersonaValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PersonaValidationError';
  }
}

export interface PersonaCreateInput {
  name: string;
  profile?: string;
  avatarAsset?: string | null;
}

export interface PersonaUpdatePatch {
  name?: string;
  profile?: string;
  avatarAsset?: string | null;
}

/**
 * 头像资产安全作用域校验：
 * - 仅认 `isSafeAssetId` 且 scope === 'personas' 的图片资产 ID（拒绝 wp_* 等其他作用域，防止随作品删除被连带清理）；
 * - 空串 / null 视为清空（删键），返回 undefined；
 * - 非法非空值抛出 PersonaValidationError（路由映射 400）。
 */
export function validatePersonaAvatarAsset(raw: unknown): string | undefined {
  if (raw === null || raw === undefined) return undefined;
  if (typeof raw !== 'string') throw new PersonaValidationError('头像资产必须为字符串');
  const clean = raw.trim();
  if (!clean) return undefined;
  if (!isSafeAssetId(clean)) throw new PersonaValidationError('头像资产 ID 非法');
  const scope = clean.split('/')[0];
  if (scope !== 'personas') {
    throw new PersonaValidationError('头像资产必须位于 personas 作用域');
  }
  return clean;
}

function normalizePersonaName(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (!name) throw new PersonaValidationError('面具名称不能为空');
  if (name.length > 60) throw new PersonaValidationError('面具名称不能超过 60 个字符');
  return name;
}

function normalizePersonaProfile(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().slice(0, 8000);
}

function normalizeStoredPersona(raw: unknown): PlayerPersona | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const src = raw as Record<string, unknown>;
  const id = typeof src.id === 'string' ? src.id.trim() : '';
  const name = typeof src.name === 'string' ? src.name.trim() : '';
  if (!id || !name) return null;
  const now = Date.now();
  const createdAt = typeof src.createdAt === 'number' && Number.isFinite(src.createdAt) ? src.createdAt : now;
  const updatedAt = typeof src.updatedAt === 'number' && Number.isFinite(src.updatedAt) ? src.updatedAt : createdAt;
  const persona: PlayerPersona = {
    id,
    name,
    profile: typeof src.profile === 'string' ? src.profile : '',
    createdAt,
    updatedAt,
  };
  if (typeof src.avatarAsset === 'string' && src.avatarAsset.trim()) {
    persona.avatarAsset = src.avatarAsset.trim();
  }
  return persona;
}

function clonePersona(persona: PlayerPersona): PlayerPersona {
  return { ...persona };
}

/**
 * 全局玩家面具库（服务端落盘 data/personas.json；实例路径必须由 CreateAppOptions.personasPath 注入，严禁模块级单例）。
 * 铁律：更新 / 删除全局面具绝不删除磁盘图片文件，也绝不读取或改写任何存档。
 */
export class PersonaStore {
  public readonly filePath: string;

  constructor(filePath: string) {
    this.filePath = filePath;
  }

  public validatePersonaAvatarAsset(raw: unknown): string | undefined {
    return validatePersonaAvatarAsset(raw);
  }

  private readAll(): PlayerPersona[] {
    if (!fs.existsSync(this.filePath)) return [];
    const raw = fs.readFileSync(this.filePath, 'utf8');
    if (!raw.trim()) return [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new PersonaValidationError(`面具库文件损坏，无法解析 JSON：${this.filePath}`);
    }
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).personas)
        ? ((parsed as Record<string, unknown>).personas as unknown[])
        : null;
    if (!list) throw new PersonaValidationError(`面具库文件格式不正确：${this.filePath}`);
    const out: PlayerPersona[] = [];
    for (const item of list) {
      const normalized = normalizeStoredPersona(item);
      if (normalized) out.push(normalized);
    }
    return out;
  }

  private writeAll(personas: PlayerPersona[]): void {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ personas }, null, 2), 'utf8');
    fs.renameSync(tmp, this.filePath);
  }

  public list(): PlayerPersona[] {
    return this.readAll()
      .sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt || a.id.localeCompare(b.id))
      .map(clonePersona);
  }

  public get(id: string): PlayerPersona | undefined {
    const cleanId = typeof id === 'string' ? id.trim() : '';
    if (!cleanId) return undefined;
    const found = this.readAll().find((persona) => persona.id === cleanId);
    return found ? clonePersona(found) : undefined;
  }

  public create(input: PersonaCreateInput): PlayerPersona {
    const personas = this.readAll();
    const name = normalizePersonaName(input.name);
    const profile = normalizePersonaProfile(input.profile);
    const avatarAsset = validatePersonaAvatarAsset(input.avatarAsset);
    const now = Date.now();
    let id = '';
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const candidate = `persona_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      if (!personas.some((persona) => persona.id === candidate)) {
        id = candidate;
        break;
      }
    }
    if (!id) id = `persona_${now.toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
    const persona: PlayerPersona = {
      id,
      name,
      profile,
      ...(avatarAsset ? { avatarAsset } : {}),
      createdAt: now,
      updatedAt: now,
    };
    personas.push(persona);
    this.writeAll(personas);
    return clonePersona(persona);
  }

  public update(id: string, patch: PersonaUpdatePatch): PlayerPersona | undefined {
    const cleanId = typeof id === 'string' ? id.trim() : '';
    if (!cleanId) return undefined;
    const personas = this.readAll();
    const index = personas.findIndex((persona) => persona.id === cleanId);
    if (index < 0) return undefined;
    const cur = personas[index];
    const next: PlayerPersona = { ...cur };
    if (patch.name !== undefined) next.name = normalizePersonaName(patch.name);
    if (patch.profile !== undefined) next.profile = normalizePersonaProfile(patch.profile);
    if ('avatarAsset' in patch) {
      const avatarAsset = validatePersonaAvatarAsset(patch.avatarAsset);
      if (avatarAsset) next.avatarAsset = avatarAsset;
      else delete next.avatarAsset;
    }
    const now = Date.now();
    next.updatedAt = now > cur.updatedAt ? now : cur.updatedAt + 1;
    personas[index] = next;
    this.writeAll(personas);
    return clonePersona(next);
  }

  public delete(id: string): boolean {
    const cleanId = typeof id === 'string' ? id.trim() : '';
    if (!cleanId) return false;
    const personas = this.readAll();
    const next = personas.filter((persona) => persona.id !== cleanId);
    if (next.length === personas.length) return false;
    // 仅移除全局库记录：绝不删除磁盘头像文件，也不触碰任何已冻结该头像的存档。
    this.writeAll(next);
    return true;
  }
}
