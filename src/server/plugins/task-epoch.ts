import crypto from 'node:crypto';
import type { AttachmentInvalidationPolicy } from '../../shared/plugin-types.js';

export type TaskTokenErrorCode = 'STALE_TASK_TOKEN' | 'STALE_TARGET' | 'STALE_PROSE_VERSION';

export interface TaskTokenRecord {
  token: string;
  saveId: string;
  pluginId: string;
  turnId: string;
  turnIndex: number;
  proseVersion: number;
  invalidationPolicy: AttachmentInvalidationPolicy;
  slotKey: string | null;
  slotClaimKey: string | null;
  createdAt: number;
  invalidated: boolean;
  invalidReason?: string;
}

export type TaskTokenValidationResult =
  | { ok: true; record: TaskTokenRecord }
  | { ok: false; code: TaskTokenErrorCode; message: string };

/**
 * 插件异步任务 Task Token 纪元管理器（P6）：
 * - createToken 签发绑定 (saveId, turnId, turnIndex, proseVersion, invalidationPolicy) 的一次性任务凭证；
 * - 同一 (saveId, pluginId, turnId, slotKey) 的新任务签发即抢占作废旧任务（STALE_TASK_TOKEN）；
 * - 正文编辑作废 prose_bound 凭证；删回/重续/切开场白按回合范围或整档批量作废。
 */
export class PluginTaskEpochManager {
  private readonly tokens = new Map<string, TaskTokenRecord>();
  private readonly slotClaims = new Map<string, string>();
  private readonly maxTokens: number;

  constructor(options?: { maxTokens?: number }) {
    this.maxTokens = Math.max(100, options?.maxTokens ?? 10_000);
  }

  public createToken(params: {
    saveId: string;
    turnId: string;
    pluginId: string;
    turnIndex: number;
    proseVersion: number;
    slotKey?: string | null;
    invalidationPolicy?: AttachmentInvalidationPolicy;
  }): string {
    const token = `pt_${crypto.randomBytes(12).toString('hex')}`;
    const slotKey =
      typeof params.slotKey === 'string' && params.slotKey.trim()
        ? params.slotKey.trim().slice(0, 80)
        : null;
    const slotClaimKey = slotKey
      ? `${params.saveId}\u0000${params.pluginId}\u0000${params.turnId}\u0000${slotKey}`
      : null;
    if (slotClaimKey) {
      const previousToken = this.slotClaims.get(slotClaimKey);
      if (previousToken) {
        const previous = this.tokens.get(previousToken);
        if (previous && !previous.invalidated) {
          previous.invalidated = true;
          previous.invalidReason = 'superseded_by_newer_task';
        }
      }
    }
    const record: TaskTokenRecord = {
      token,
      saveId: params.saveId,
      pluginId: params.pluginId,
      turnId: params.turnId,
      turnIndex: Math.max(0, Math.floor(params.turnIndex)),
      proseVersion: Math.max(1, Math.floor(params.proseVersion)),
      invalidationPolicy: params.invalidationPolicy === 'turn_bound' ? 'turn_bound' : 'prose_bound',
      slotKey,
      slotClaimKey,
      createdAt: Date.now(),
      invalidated: false,
    };
    this.tokens.set(token, record);
    if (slotClaimKey) this.slotClaims.set(slotClaimKey, token);
    this.pruneIfNeeded();
    return token;
  }

  private pruneIfNeeded(): void {
    if (this.tokens.size <= this.maxTokens) return;
    const overflow = this.tokens.size - this.maxTokens;
    let removed = 0;
    for (const [token, record] of this.tokens) {
      if (removed >= overflow) break;
      this.tokens.delete(token);
      if (record.slotClaimKey && this.slotClaims.get(record.slotClaimKey) === token) {
        this.slotClaims.delete(record.slotClaimKey);
      }
      removed += 1;
    }
  }

  public getToken(token: string): TaskTokenRecord | null {
    return this.tokens.get(token) || null;
  }

  public validate(params: {
    token: string | null | undefined;
    saveId?: string;
    turnId?: string;
    pluginId?: string;
    expectedProseVersion?: number;
    proseBound?: boolean;
  }): TaskTokenValidationResult {
    const raw = typeof params.token === 'string' ? params.token.trim() : '';
    if (!raw) {
      return { ok: false, code: 'STALE_TASK_TOKEN', message: '缺少 taskToken' };
    }
    const record = this.tokens.get(raw);
    if (!record || record.invalidated) {
      return {
        ok: false,
        code: 'STALE_TASK_TOKEN',
        message: record?.invalidReason
          ? `taskToken 已失效（${record.invalidReason}）`
          : 'taskToken 无效或已过期',
      };
    }
    if (params.saveId !== undefined && record.saveId !== params.saveId) {
      return { ok: false, code: 'STALE_TARGET', message: 'taskToken 与目标存档不匹配' };
    }
    if (params.turnId !== undefined && record.turnId !== params.turnId) {
      return { ok: false, code: 'STALE_TARGET', message: 'taskToken 与目标回合不匹配' };
    }
    if (params.pluginId !== undefined && record.pluginId !== params.pluginId) {
      return { ok: false, code: 'STALE_TASK_TOKEN', message: 'taskToken 不属于当前插件' };
    }
    const proseBound =
      params.proseBound ?? record.invalidationPolicy === 'prose_bound';
    if (
      proseBound &&
      params.expectedProseVersion !== undefined &&
      record.proseVersion !== Math.floor(params.expectedProseVersion)
    ) {
      return {
        ok: false,
        code: 'STALE_PROSE_VERSION',
        message: `taskToken 绑定的 proseVersion=${record.proseVersion} 与当前期望 ${params.expectedProseVersion} 不一致`,
      };
    }
    return { ok: true, record };
  }

  public isTokenValid(
    token: string,
    expected?: {
      saveId?: string;
      turnId?: string;
      pluginId?: string;
      expectedProseVersion?: number;
      proseBound?: boolean;
    },
  ): boolean {
    return this.validate({
      token,
      saveId: expected?.saveId,
      turnId: expected?.turnId,
      pluginId: expected?.pluginId,
      expectedProseVersion: expected?.expectedProseVersion,
      proseBound: expected?.proseBound,
    }).ok;
  }

  public invalidateToken(token: string, reason = 'invalidated'): boolean {
    const record = this.tokens.get(token);
    if (!record || record.invalidated) return false;
    record.invalidated = true;
    record.invalidReason = reason;
    return true;
  }

  public invalidateTurn(
    saveId: string,
    turnId: string,
    options?: { proseBoundOnly?: boolean; reason?: string },
  ): number {
    let count = 0;
    for (const record of this.tokens.values()) {
      if (record.invalidated) continue;
      if (record.saveId !== saveId || record.turnId !== turnId) continue;
      if (options?.proseBoundOnly && record.invalidationPolicy !== 'prose_bound') continue;
      record.invalidated = true;
      record.invalidReason = options?.reason || 'target_turn_changed';
      count += 1;
    }
    return count;
  }

  public invalidateTurnRange(saveId: string, fromTurnIndex: number, reason = 'timeline_truncated'): number {
    let count = 0;
    const cut = Math.max(0, Math.floor(fromTurnIndex));
    for (const record of this.tokens.values()) {
      if (record.invalidated) continue;
      if (record.saveId !== saveId) continue;
      if (record.turnIndex < cut) continue;
      record.invalidated = true;
      record.invalidReason = reason;
      count += 1;
    }
    return count;
  }

  public invalidateSave(saveId: string, reason = 'save_deleted'): number {
    let count = 0;
    for (const record of this.tokens.values()) {
      if (record.invalidated) continue;
      if (record.saveId !== saveId) continue;
      record.invalidated = true;
      record.invalidReason = reason;
      count += 1;
    }
    return count;
  }

  public size(): number {
    return this.tokens.size;
  }

  public clear(): void {
    this.tokens.clear();
    this.slotClaims.clear();
  }
}
