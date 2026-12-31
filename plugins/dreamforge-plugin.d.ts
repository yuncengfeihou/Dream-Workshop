/**
 * 浮生绘（DreamForge 引擎）v0.16 应用插件开发者类型声明 —— 唯一真源（Single Source of Truth）。
 *
 * 本文件仅包含类型声明，不含任何运行时代码；插件 `server.mjs` / `client.mjs` 可直接通过 JSDoc
 * `@typedef {import('../dreamforge-plugin.js').DreamForgeServerSdk} ServerSdk` 引用。
 *
 * 运行模式切换（Android/Termux 低内存或 Phantom Process Killer 环境）：
 *   环境变量 `DF_PLUGIN_RUNTIME_MODE=host_process | in_process`（默认 `host_process`）。
 *   0 个启用服务端插件时绝不启动子进程；`in_process` 仅用于测试/应急免子进程运行。
 *
 * 禁区声明（写入本引擎任何插件都会被静态检查或运行期拒绝）：
 *   1. 严禁插件直接访问宿主 SQLite 数据库、`localStorage`/`sessionStorage`/`IndexedDB` 业务存储；
 *   2. 严禁在服务端通过 `child_process`、`eval` 或动态 `import()` 访问宿主源码/密钥；
 *   3. 严禁在 Pass 2 主笔正文中输出状态标签或滥用 `pluginStateOps` 改写引擎核心状态树
 *      （插件状态只通过 `df.stageTurnPayload` / `df.submitAction` / `df.turn.applyHeadStateOps`
 *      走引擎事务，不触碰 `state` 核心结构）；
 *   4. 严禁在 `df.ui.renderSandboxedHtml` 中请求 `allow-same-origin` 或向宿主注入写入消息桥；
 *   5. 插件 `manifest.json` 必须位于 `plugins/<pluginId>/`，且目录名与 `manifest.id` 严格小写且区分大小写全等。
 */

// ==================== 标识与通用 ====================

/** 插件 id 规范：小写字母/数字开头，2–48 位，仅含小写字母、数字、下划线与连字符。 */
export type PluginId = string;

/** 扩展载荷来源：世界包微件（默认）或应用插件。 */
export type ExtensionSource = 'worldpack_widget' | 'application_plugin';

export type PluginHostMode = 'host_process' | 'in_process';

export type PluginSettingFieldType =
  | 'string'
  | 'textarea'
  | 'password'
  | 'number'
  | 'boolean'
  | 'select';

export interface PluginSettingOption {
  label: string;
  value: string;
}

export interface PluginSettingField {
  key: string;
  label: string;
  type: PluginSettingFieldType;
  description?: string;
  placeholder?: string;
  defaultValue?: string | number | boolean;
  min?: number;
  max?: number;
  step?: number;
  options?: PluginSettingOption[];
  required?: boolean;
}

export interface PluginUiTurnAction {
  id: string;
  label: string;
  actionName?: string;
  description?: string;
  tone?: 'neutral' | 'accent' | 'success' | 'warn' | 'danger';
  confirmText?: string;
  payload?: Record<string, unknown>;
}

export interface PluginUiFloatingPanel {
  id: string;
  title: string;
  icon?: string;
  description?: string;
  defaultOpen?: boolean;
  width?: number;
  height?: number;
}

export interface PluginUiSidebarTab {
  id: string;
  title: string;
  icon?: string;
  description?: string;
}

export interface PluginUiActionPopover {
  id: string;
  title: string;
  label?: string;
  icon?: string;
  description?: string;
}

export interface PluginUiDeclarations {
  turnActions?: PluginUiTurnAction[];
  floatingPanels?: PluginUiFloatingPanel[];
  sidebarTabs?: PluginUiSidebarTab[];
  actionPopovers?: PluginUiActionPopover[];
}

export interface PluginManifest {
  id: PluginId;
  name: string;
  version: string;
  description?: string;
  author?: string;
  serverEntry?: string;
  clientEntry?: string;
  settingsSchema?: PluginSettingField[];
  ui?: PluginUiDeclarations;
}

// ==================== 生命周期事件 ====================

export type BuiltinEngineEventType =
  | 'turn.committed'
  | 'turn.replaced'
  | 'turn.edited'
  | 'turn.aborted'
  | 'turn.failed'
  | 'timeline.truncated'
  | 'aftermath.committed'
  | 'aftermath.aborted'
  | 'aftermath.failed'
  | 'attachment.updated'
  | 'plugin.status_changed'
  | 'plugin.settings_changed'
  | 'plugin.state_updated'
  | 'plugin.action'
  | 'plugin.push'
  | 'plugin.safe_stopped'
  | 'save.forked'
  | 'save.deleted';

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

// ==================== 状态操作与附件 ====================

export interface PluginStateOp {
  stateKey: string;
  op: 'set' | 'remove';
  value?: unknown;
  /** 仅作为 L2 插件上下文渲染进主笔 Prompt 的文本（≤ 2000 字）。 */
  promptText?: string;
  /** 仅对 set 有效；等于此回合索引时仍有效，超过后失效（过期不复活旧值）。 */
  expiresAfterTurnIndex?: number | null;
}

export interface ProjectedPluginState {
  pluginId: PluginId;
  stateKey: string;
  value?: unknown;
  promptText?: string;
  expiresAfterTurnIndex: number | null;
  sourceTurnId: string;
  seq: number;
}

export interface PluginStateOpWithPlugin extends PluginStateOp {
  pluginId: PluginId;
}

export type AttachmentKind = 'image' | 'audio' | 'sandboxed_html' | 'markdown' | 'json';
export type AttachmentInvalidationPolicy = 'prose_bound' | 'turn_bound';

export interface TurnAttachmentRecord {
  id: string;
  turnId: string;
  turnProseVersion: number;
  pluginId: PluginId;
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

export interface TurnAttachResultOk {
  ok: true;
  attachment: TurnAttachmentRecord;
  attachmentRevision: number;
  replaced: boolean;
}

export interface TurnAttachResultError {
  ok: false;
  code:
    | 'STALE_TARGET'
    | 'STALE_TASK_TOKEN'
    | 'STALE_PROSE_VERSION'
    | 'INVALID_ATTACHMENT'
    | 'ATTACH_FAILED'
    | string;
  error: string;
}

export type TurnAttachResult = TurnAttachResultOk | TurnAttachResultError;

export interface TurnAttachParams {
  saveId: string;
  turnId: string;
  /** 必填：通过 df.tasks.createToken 签发；服务端强制四重校验。 */
  taskToken: string;
  kind: AttachmentKind;
  invalidationPolicy?: AttachmentInvalidationPolicy;
  slotKey?: string | null;
  title?: string | null;
  mimeType?: string | null;
  textContent?: string | null;
  jsonData?: unknown;
  /** 媒体文件 Base64（≤ 64 MB），单次 write-once 落盘并生成全新 mediaFile。 */
  mediaBase64?: string;
  mediaExt?: string;
  meta?: Record<string, unknown> | null;
  expectedProseVersion?: number;
}

export interface TaskTokenParams {
  saveId: string;
  turnId: string;
  slotKey?: string | null;
  invalidationPolicy?: AttachmentInvalidationPolicy;
}

export interface TaskTokenValidationParams {
  saveId?: string;
  turnId?: string;
  expectedProseVersion?: number;
  proseBound?: boolean;
}

export interface ApplyHeadStateOpsParams {
  saveId: string;
  expectedHeadTurnId: string;
  expectedTimelineRevision: number;
  expectedContentRevision: number;
  ops: PluginStateOp[];
}

export interface ApplyHeadStateOpsResult {
  ok: true;
  states: Array<{
    pluginId: PluginId;
    stateKey: string;
    value?: unknown;
    promptText?: string;
    expiresAfterTurnIndex: number | null;
    sourceTurnId: string;
    seq: number;
  }>;
  contentRevision: number;
}

// ==================== 服务端 SDK（server.mjs） ====================

export interface DreamForgeServerSdk {
  readonly pluginId: PluginId;
  /** 插件只读源码目录绝对路径。 */
  readonly pluginDir: string;
  /** 插件可写私有数据目录绝对路径（位于宿主隔离数据目录内）。 */
  readonly dataDir: string;
  readonly log: {
    info: (message: string, meta?: unknown) => void;
    warn: (message: string, meta?: unknown) => void;
    error: (message: string, meta?: unknown) => void;
  };
  /** 已按 settingsSchema 清洗并合并默认值的只读设置；不含被掩码密钥字段以外的隐藏实现。 */
  readonly settings: Record<string, unknown>;
  readonly actions: {
    register: (
      name: string,
      handler: (args: unknown, sdk: DreamForgeServerSdk) => unknown | Promise<unknown>,
    ) => void;
  };
  readonly events: {
    /** 只读通知；严禁在事件回调中承担回滚/补写事务 A 玩法态职责。 */
    on: (
      type: BuiltinEngineEventType | (string & {}),
      handler: (event: EngineLifecycleEvent) => unknown | Promise<unknown>,
    ) => () => void;
  };
  readonly saves: {
    list: () => Promise<unknown>;
    getMeta: (saveId: string) => Promise<unknown>;
    getTurns: (saveId: string, options?: { limit?: number }) => Promise<unknown>;
    getTurn: (saveId: string, turnId: string) => Promise<unknown>;
    getState: (saveId: string, turnId?: string) => Promise<unknown>;
    /** 默认仅返回本插件在目标回合的启用态投影；allPlugins=true 时返回全部启用插件状态。 */
    getPluginStates: (
      saveId: string,
      options?: { turnId?: string; allPlugins?: boolean },
    ) => Promise<ProjectedPluginState[]>;
    /** 默认仅返回本插件附件；allPlugins=true 时返回全部附件。 */
    getAttachments: (
      saveId: string,
      options?: { turnId?: string; allPlugins?: boolean },
    ) => Promise<TurnAttachmentRecord[]>;
    /** 存档级非剧情配置 KV（与前端 df.kv 同源；严禁存放随时间线演进的剧情状态）。 */
    kv: {
      get: (saveId: string, key: string) => Promise<unknown>;
      getAll: (saveId: string) => Promise<Record<string, unknown>>;
      set: (saveId: string, key: string, value: unknown) => Promise<{ ok: true; deleted?: boolean }>;
      delete: (saveId: string, key: string) => Promise<{ ok: true; deleted: boolean }>;
    };
  };
  readonly worldpacks: {
    list: () => Promise<unknown>;
    getMeta: (worldPackId: string) => Promise<unknown>;
    getEntities: (worldPackId: string) => Promise<unknown>;
    getOpenings: (worldPackId: string) => Promise<unknown>;
  };
  /** 宿主代理 LLM 调用：密钥全部隐藏于服务端，不暴露给插件。 */
  readonly llm: {
    generate: (params: {
      endpoint?: 'writer' | 'logic' | 'fastRewrite';
      system?: string;
      messages: Array<{ role: 'user' | 'assistant'; content: string }>;
      maxTokens?: number;
      temperature?: number;
      effort?: string;
      timeoutMs?: number;
      [key: string]: unknown;
    }) => Promise<unknown>;
    generateJSON: (params: Record<string, unknown>) => Promise<unknown>;
    stream: (
      params: Record<string, unknown>,
      handlers?: {
        onText?: (delta: string) => void;
        onThinking?: (delta: string) => void;
      },
    ) => Promise<unknown>;
  };
  readonly tasks: {
    /** 签发附件写入任务令牌；同 slot 新令牌自动使旧令牌失效。 */
    createToken: (params: TaskTokenParams) => Promise<string>;
    isTokenValid: (token: string, expected?: TaskTokenValidationParams) => Promise<boolean>;
  };
  readonly turn: {
    /** 强制 taskToken 四重校验，仅接受已登记在档的回合。 */
    attach: (params: TurnAttachParams) => Promise<TurnAttachResult>;
    /** 仅允许删除本插件创建的附件；事务提交后自动清理对应媒体文件并广播 attachment.updated。 */
    deleteAttachment: (params: {
      saveId: string;
      attachmentId: string;
    }) => Promise<
      | { ok: true; attachmentRevision: number }
      | { ok: false; code: 'NOT_FOUND' | 'FORBIDDEN' | 'BAD_REQUEST' | string; error: string }
    >;
    /** 回合间操作：强制快照参数，遇回滚/重续返回 REVISION_CONFLICT，Pass 3 忙碌返回 AFTERMATH_BUSY。 */
    applyHeadStateOps: (params: ApplyHeadStateOpsParams) => Promise<ApplyHeadStateOpsResult>;
  };
  pushToClient: (payload: unknown) => Promise<unknown>;
}

// ==================== 前端 SDK（client.mjs）与宿主桥 ====================

export interface PluginRuntimeSnapshot {
  saveId: string | null;
  saveTitle: string;
  headTurnId: string | null;
  headTurnIndex: number | null;
  timelineRevision: number | null;
  contentRevision: number | null;
  attachmentRevision: number | null;
  streaming: boolean;
  aftermathPending: boolean;
  state?: unknown;
  worldPackMetaId?: string | null;
  worldPackTitle?: string;
  totalTurns?: number;
  pluginStates: ProjectedPluginState[];
  attachments: TurnAttachmentRecord[];
}

export interface PluginStagedPayloadSnapshot {
  extensionContext?: { title?: string; content: string };
  extensionBadge?: { text: string; tone?: 'neutral' | 'success' | 'warn' | 'danger'; spoiler?: boolean };
  pluginStateOps?: PluginStateOp[];
}

export interface PluginSlotMountHandle {
  update?: (nextCtx: unknown) => void;
  unmount?: () => void;
}

export interface PluginStageTurnPayloadPatch {
  extensionContext?: string | { title?: string; content: string } | null;
  extensionBadge?:
    | string
    | { text: string; tone?: 'neutral' | 'success' | 'warn' | 'danger'; spoiler?: boolean }
    | null;
  pluginStateOps?: PluginStateOp[] | null;
  text?: string;
  overwriteText?: boolean;
}

export interface PluginDirectIntentInput {
  text: string;
  directorMode?: 'turbo' | 'deep';
  directorNote?: string;
  pinnedDirectorNote?: string;
  directorIntensity?: unknown;
  explicitSkill?: unknown;
  extensionContext?: string | { title?: string; content: string } | null;
  extensionBadge?:
    | string
    | { text: string; tone?: 'neutral' | 'success' | 'warn' | 'danger'; spoiler?: boolean }
    | null;
  pluginStateOps?: PluginStateOp[];
}

/** Shadow DOM 槽位渲染器：可返回清理函数，或返回支持原地刷新的 { update, unmount } 句柄。 */
export type PluginSlotRenderer = (
  container: ShadowRoot,
  ctx: unknown,
) => void | (() => void) | PluginSlotMountHandle;

export interface DreamForgeClientSdk {
  readonly pluginId: PluginId;
  /** 调用同插件 server.mjs 注册的 action。 */
  invoke: (actionName: string, args?: unknown) => Promise<unknown>;
  getSnapshot: () => PluginRuntimeSnapshot;
  /** 响应式订阅存档快照与暂存胶囊变更（在 React effect 阶段异步触发）。 */
  subscribeSnapshot: (listener: (snapshot: PluginRuntimeSnapshot) => void) => () => void;
  /** 本插件状态便捷读写通道（自动隔离 pluginId 与乐观锁刷新）。 */
  readonly state: {
    getAll: () => ProjectedPluginState[];
    get: (stateKey: string) => ProjectedPluginState | null;
    fetch: (turnId?: string) => Promise<ProjectedPluginState[]>;
    applyHeadOps: (ops: PluginStateOp[]) => Promise<{
      ok: true;
      states: ProjectedPluginState[];
      contentRevision: number;
    }>;
  };
  /** 本插件设置读写通道（password 字段仅返回掩码与 hasSecret）。 */
  readonly settings: {
    get: () => { settings: Record<string, unknown>; hasSecret: Record<string, boolean> };
    update: (
      patch: Record<string, unknown>,
    ) => Promise<{ settings: Record<string, unknown>; hasSecret: Record<string, boolean> }>;
  };
  /** 本插件附件便捷管理通道。 */
  readonly attachments: {
    list: (turnId?: string) => TurnAttachmentRecord[];
    delete: (attachmentId: string) => Promise<{ ok: true; attachmentRevision: number }>;
  };
  getStagedPayload: () => PluginStagedPayloadSnapshot | null;
  clearStagedPayload: () => Promise<{ ok: boolean; error?: string }>;
  assetUrl: (relPath: string) => string;
  mediaUrl: (mediaFile: string) => string;
  readonly events: {
    /** 订阅全局 SSE 生命周期事件（内部断开自动指数退避重连）。 */
    on: (
      type: BuiltinEngineEventType | '*' | (string & {}),
      handler: (event: EngineLifecycleEvent) => unknown,
    ) => () => void;
  };
  /** 暂存本回合载荷：自动绑定 source='application_plugin' 与真实 pluginId。 */
  stageTurnPayload: (patch: PluginStageTurnPayloadPatch) => Promise<{ ok: boolean; error?: string }>;
  /** 专用直发入口：只携带本插件 pluginId 的载荷，绝不混入同名世界包微件。 */
  submitAction: (input: PluginDirectIntentInput) => Promise<{ ok: boolean; error?: string }>;
  fillInput: (text: string) => { ok: boolean; error?: string };
  readonly ui: {
    registerTurnFooterRenderer: (id: string, renderer: PluginSlotRenderer) => () => void;
    mountFloatingPanel: (panelId: string, renderer: PluginSlotRenderer) => () => void;
    openFloatingPanel: (panelId: string) => boolean;
    closeFloatingPanel: (panelId: string) => boolean;
    toggleFloatingPanel: (panelId: string) => boolean;
    mountSidebarTab: (tabId: string, renderer: PluginSlotRenderer) => () => void;
    mountActionPopover: (popoverId: string, renderer: PluginSlotRenderer) => () => void;
    /**
     * 严格只读沙盒 HTML：仅 sandbox="allow-scripts"，绝无 allow-same-origin，不提供任何宿主写入桥。
     * 模型/插件 HTML 不得读取宿主 DOM、Cookie 或调用宿主业务 API。
     */
    renderSandboxedHtml: (html: string, container?: HTMLElement) => HTMLIFrameElement;
    notify: (message: string, tone?: 'neutral' | 'success' | 'warn' | 'danger') => void;
  };
  readonly kv: {
    get: (key: string) => Promise<unknown>;
    getAll: () => Promise<Record<string, unknown>>;
    set: (key: string, value: unknown) => Promise<unknown>;
    delete: (key: string) => Promise<unknown>;
  };
}

export interface DreamForgePluginModule<Sdk = DreamForgeServerSdk> {
  activate: (sdk: Sdk) => void | (() => void) | Promise<void | (() => void)>;
  deactivate?: (sdk: Sdk) => void | Promise<void>;
}

export type DreamForgeServerPluginModule = DreamForgePluginModule<DreamForgeServerSdk>;
export type DreamForgeClientPluginModule = DreamForgePluginModule<DreamForgeClientSdk>;

/** 宿主内置事件总线可推送的全部全局 SSE 事件名（供客户端 events.on 参考）。 */
export type DreamForgeGlobalEventName = BuiltinEngineEventType | 'plugin.push';
