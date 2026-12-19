import { z } from 'zod';

/**
 * 造梦工坊 v0.16 应用插件系统共享契约（零 Node 依赖、零作品专名）。
 * 本文件是前后端、Host 子进程、路由校验与测试共用的唯一类型真源；
 * 面向前端/插件开发者的 SDK 类型声明见 plugins/dreamforge-plugin.d.ts。
 */

export const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9_-]{1,47}$/;

export const MAX_PLUGIN_STATE_OPS = 20;
export const MAX_PLUGIN_PROMPT_TEXT_CHARS = 2000;
export const MAX_PLUGIN_STATE_KEY_CHARS = 80;
export const MAX_PLUGIN_KV_KEY_CHARS = 80;
export const MAX_ATTACHMENT_TITLE_CHARS = 120;
export const MAX_ATTACHMENT_TEXT_CHARS = 200_000;

export const ExtensionSourceSchema = z.enum(['worldpack_widget', 'application_plugin']);
export type ExtensionSource = z.infer<typeof ExtensionSourceSchema>;

// ==================== 插件清单与设置 ====================

export const PluginSettingFieldTypeSchema = z.enum([
  'string',
  'textarea',
  'password',
  'number',
  'boolean',
  'select',
]);
export type PluginSettingFieldType = z.infer<typeof PluginSettingFieldTypeSchema>;

export const PluginSettingOptionSchema = z.object({
  label: z.string().trim().min(1).max(80),
  value: z.string().trim().min(1).max(200),
});
export type PluginSettingOption = z.infer<typeof PluginSettingOptionSchema>;

export const PluginSettingFieldSchema = z
  .object({
    key: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/, '设置项 key 格式非法'),
    label: z.string().trim().min(1).max(80),
    type: PluginSettingFieldTypeSchema,
    description: z.string().max(500).optional(),
    placeholder: z.string().max(200).optional(),
    defaultValue: z.union([z.string(), z.number(), z.boolean()]).optional(),
    min: z.number().optional(),
    max: z.number().optional(),
    step: z.number().optional(),
    options: z.array(PluginSettingOptionSchema).max(50).optional(),
    required: z.boolean().optional(),
  })
  .superRefine((field, ctx) => {
    if (field.type === 'select' && (!field.options || field.options.length === 0)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `select 设置项 ${field.key} 必须提供 options` });
    }
    if (field.type === 'number') {
      if (
        field.defaultValue !== undefined &&
        (typeof field.defaultValue !== 'number' || !Number.isFinite(field.defaultValue))
      ) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `number 设置项 ${field.key} 的 defaultValue 必须为数字` });
      }
      if (field.min !== undefined && field.max !== undefined && field.min > field.max) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `number 设置项 ${field.key} 的 min 不得大于 max` });
      }
    }
    if (field.type === 'boolean' && field.defaultValue !== undefined && typeof field.defaultValue !== 'boolean') {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `boolean 设置项 ${field.key} 的 defaultValue 必须为布尔值` });
    }
    if (
      (field.type === 'string' || field.type === 'textarea' || field.type === 'password') &&
      field.defaultValue !== undefined &&
      typeof field.defaultValue !== 'string'
    ) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${field.type} 设置项 ${field.key} 的 defaultValue 必须为字符串` });
    }
  });
export type PluginSettingField = z.infer<typeof PluginSettingFieldSchema>;

const PLUGIN_UI_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/;
const PLUGIN_UI_ACTION_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/;

export const PluginUiTurnActionSchema = z
  .object({
    id: z.string().regex(PLUGIN_UI_ID_RE),
    label: z.string().trim().min(1).max(40),
    actionName: z.string().regex(PLUGIN_UI_ACTION_NAME_RE).optional(),
    description: z.string().max(200).optional(),
    tone: z.enum(['neutral', 'accent', 'success', 'warn', 'danger']).optional(),
    confirmText: z.string().max(200).optional(),
    payload: z.record(z.unknown()).optional(),
  })
  .strict();

export const PluginUiFloatingPanelSchema = z
  .object({
    id: z.string().regex(PLUGIN_UI_ID_RE),
    title: z.string().trim().min(1).max(40),
    icon: z.string().max(16).optional(),
    description: z.string().max(200).optional(),
    defaultOpen: z.boolean().optional(),
    width: z.number().int().min(200).max(900).optional(),
    height: z.number().int().min(160).max(900).optional(),
  })
  .strict();

export const PluginUiSidebarTabSchema = z
  .object({
    id: z.string().regex(PLUGIN_UI_ID_RE),
    title: z.string().trim().min(1).max(40),
    icon: z.string().max(16).optional(),
    description: z.string().max(200).optional(),
  })
  .strict();

export const PluginUiActionPopoverSchema = z
  .object({
    id: z.string().regex(PLUGIN_UI_ID_RE),
    title: z.string().trim().min(1).max(40),
    label: z.string().trim().min(1).max(20).optional(),
    icon: z.string().max(16).optional(),
    description: z.string().max(200).optional(),
  })
  .strict();

export const PluginUiDeclarationsSchema = z
  .object({
    turnActions: z.array(PluginUiTurnActionSchema).max(20).optional(),
    floatingPanels: z.array(PluginUiFloatingPanelSchema).max(10).optional(),
    sidebarTabs: z.array(PluginUiSidebarTabSchema).max(10).optional(),
    actionPopovers: z.array(PluginUiActionPopoverSchema).max(10).optional(),
  })
  .strict();
export type PluginUiDeclarations = z.infer<typeof PluginUiDeclarationsSchema>;
export type PluginUiTurnAction = z.infer<typeof PluginUiTurnActionSchema>;
export type PluginUiFloatingPanel = z.infer<typeof PluginUiFloatingPanelSchema>;
export type PluginUiSidebarTab = z.infer<typeof PluginUiSidebarTabSchema>;
export type PluginUiActionPopover = z.infer<typeof PluginUiActionPopoverSchema>;

export const PluginManifestSchema = z
  .object({
    id: z.string().regex(PLUGIN_ID_RE, '插件 id 必须匹配 ^[a-z0-9][a-z0-9_-]{1,47}$'),
    name: z.string().trim().min(1).max(80),
    version: z.string().trim().min(1).max(40),
    description: z.string().trim().max(500).optional(),
    author: z.string().trim().max(80).optional(),
    serverEntry: z.string().min(1).max(200).optional(),
    clientEntry: z.string().min(1).max(200).optional(),
    settingsSchema: z.array(PluginSettingFieldSchema).max(40).optional(),
    ui: PluginUiDeclarationsSchema.optional(),
  })
  .strict();
export type PluginManifest = z.infer<typeof PluginManifestSchema>;

export type PluginHostMode = 'host_process' | 'in_process';

export interface PluginHostStatus {
  running: boolean;
  mode: PluginHostMode;
  pid?: number;
  restartCount: number;
  hostSafeStopped?: boolean;
  lastDispatchedPluginId?: string | null;
  circuitBrokenIds?: string[];
}

export interface PluginSummary {
  id: string;
  name: string;
  version: string;
  description?: string;
  author?: string;
  enabled: boolean;
  valid: boolean;
  hasServerEntry: boolean;
  hasClientEntry: boolean;
  serverEntry?: string;
  clientEntry?: string;
  reloadNonce: number;
  settingsSchema?: PluginSettingField[];
  ui?: PluginUiDeclarations;
  settingsMasked?: Record<string, unknown>;
  hasSecret?: Record<string, boolean>;
  loaded: boolean;
  circuitBroken: boolean;
  error?: string;
}

/** 供 GET /api/plugins/:id/client 校验与客户端 SDK 使用的相对路径规范化（返回 null 表示非法/越界）。 */
export function normalizePluginRelativePath(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().replace(/\\/g, '/');
  if (!normalized) return null;
  if (normalized.startsWith('/')) return null;
  if (/^[a-zA-Z]:/.test(normalized)) return null;
  if (normalized.startsWith('//')) return null;
  if (normalized.includes('\0')) return null;
  const segments = normalized.split('/');
  const out: string[] = [];
  for (const seg of segments) {
    if (!seg || seg === '.') continue;
    if (seg === '..') return null;
    if (!/^[a-zA-Z0-9._\-\u4e00-\u9fa5]+$/.test(seg)) return null;
    out.push(seg);
  }
  if (out.length === 0) return null;
  return out.join('/');
}

// ==================== 插件状态事件溯源 ====================

export const ActionPluginStateOpCoreSchema = z
  .object({
    stateKey: z.string().trim().min(1).max(MAX_PLUGIN_STATE_KEY_CHARS),
    op: z.enum(['set', 'remove']),
    value: z.unknown().optional(),
    promptText: z.string().max(MAX_PLUGIN_PROMPT_TEXT_CHARS).optional(),
    expiresAfterTurnIndex: z.number().int().min(0).max(10_000_000).nullable().optional(),
  })
  .superRefine((item, ctx) => {
    if (item.promptText !== undefined && item.promptText.trim().length > MAX_PLUGIN_PROMPT_TEXT_CHARS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `promptText 不得超过 ${MAX_PLUGIN_PROMPT_TEXT_CHARS} 字`,
      });
    }
    if (item.op === 'remove' && item.expiresAfterTurnIndex !== undefined && item.expiresAfterTurnIndex !== null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'remove 操作的 expiresAfterTurnIndex 仅允许 null 或省略',
      });
    }
  });
export type ActionPluginStateOpCore = z.infer<typeof ActionPluginStateOpCoreSchema>;

export const ActionPluginStateOpSchema = z.object({
  pluginId: z.string().regex(PLUGIN_ID_RE, 'pluginId 格式非法'),
  stateKey: z.string().trim().min(1).max(MAX_PLUGIN_STATE_KEY_CHARS),
  op: z.enum(['set', 'remove']),
  value: z.unknown().optional(),
  promptText: z.string().max(MAX_PLUGIN_PROMPT_TEXT_CHARS).optional(),
  expiresAfterTurnIndex: z.number().int().min(0).max(10_000_000).nullable().optional(),
});
export type ActionPluginStateOp = z.infer<typeof ActionPluginStateOpSchema>;

export interface PluginTurnStateRecord {
  id: string;
  turnId: string;
  pluginId: string;
  stateKey: string;
  op: 'set' | 'remove';
  value?: unknown;
  promptText?: string;
  expiresAfterTurnIndex: number | null;
  seq: number;
  createdAt: number;
}

export interface ProjectedPluginState {
  pluginId: string;
  stateKey: string;
  value?: unknown;
  promptText?: string;
  expiresAfterTurnIndex: number | null;
  sourceTurnId: string;
  seq: number;
}

// ==================== 回合附件 ====================

export const AttachmentKindSchema = z.enum(['image', 'audio', 'sandboxed_html', 'markdown', 'json']);
export type AttachmentKind = z.infer<typeof AttachmentKindSchema>;

export const AttachmentInvalidationPolicySchema = z.enum(['prose_bound', 'turn_bound']);
export type AttachmentInvalidationPolicy = z.infer<typeof AttachmentInvalidationPolicySchema>;

export interface TurnAttachmentRecord {
  id: string;
  turnId: string;
  turnProseVersion: number;
  pluginId: string;
  slotKey: string | null;
  kind: AttachmentKind;
  invalidationPolicy: AttachmentInvalidationPolicy;
  title: string | null;
  mimeType: string | null;
  textContent: string | null;
  jsonData: unknown;
  mediaFile: string | null;
  mediaBytes: number | null;
  meta: Record<string, unknown> | null;
  createdAt: number;
  stale: boolean;
}

// ==================== 引擎生命周期事件与全局 SSE ====================

export const ENGINE_EVENT_TYPES = [
  'turn.committed',
  'turn.replaced',
  'turn.edited',
  'turn.aborted',
  'turn.failed',
  'timeline.truncated',
  'aftermath.committed',
  'aftermath.aborted',
  'aftermath.failed',
  'attachment.updated',
  'plugin.status_changed',
  'plugin.settings_changed',
  'plugin.state_updated',
  'plugin.action',
  'plugin.push',
  'plugin.safe_stopped',
  'save.forked',
  'save.deleted',
] as const;
export type BuiltinEngineEventType = (typeof ENGINE_EVENT_TYPES)[number];

export interface EngineLifecycleEvent {
  type: BuiltinEngineEventType | (string & {});
  timestamp: number;
  sequence: number;
  saveId?: string;
  turnId?: string;
  turnIndex?: number;
  pluginId?: string;
  attachmentId?: string;
  payload?: Record<string, unknown>;
}

export interface PluginGlobalSseEvent {
  event: string;
  data: EngineLifecycleEvent | Record<string, unknown>;
}

// ==================== 前端 SDK 暂存载荷补丁 ====================

export interface PluginStageTurnPayloadPatch {
  extensionContext?: string | { title?: string; content: string } | null;
  extensionBadge?:
    | string
    | { text: string; tone?: 'neutral' | 'success' | 'warn' | 'danger'; spoiler?: boolean }
    | null;
  pluginStateOps?: Array<ActionPluginStateOpCore> | null;
  text?: string;
  overwriteText?: boolean;
}

export interface PluginSlotMountHandle {
  update?: (nextCtx: unknown) => void;
  unmount?: () => void;
}

export interface PluginStagedPayloadSnapshot {
  extensionContext?: { title?: string; content: string };
  extensionBadge?: { text: string; tone?: 'neutral' | 'success' | 'warn' | 'danger'; spoiler?: boolean };
  pluginStateOps?: ActionPluginStateOpCore[];
}

export type PluginSettingValue = string | number | boolean | null | undefined;
export type PluginSettingsValues = Record<string, PluginSettingValue>;
