import { RELEASE_VERSION } from './version.js';
import { computeAgeReport } from './calendar.js';
import { buildThemeCssVars, type ResolvedUiTheme } from './themes.js';
import type {
  ActionIntent,
  DirectiveEvaluationDetail,
  DomainEventPayload,
  DreamForgeStageTurnPayloadPatch,
  DreamForgeTriggerSkillOptions,
  DreamForgeWidgetInlineContext,
  DreamForgeWidgetSnapshot,
  DreamForgeWidgetSubmitIntent,
  LiveWorldState,
  StoredDomainEvent,
  TurnRecord,
  UiExtensionSlot,
  WorldPackMeta,
} from './types.js';

export const DREAMFORGE_WIDGET_SDK_VERSION = RELEASE_VERSION;
export const DREAMFORGE_WIDGET_PROTOCOL = 'dreamforge-widget-v1';

// ==================== Host <-> Widget postMessage Protocol ====================

export type HostToWidgetMessage =
  | {
      protocol: typeof DREAMFORGE_WIDGET_PROTOCOL;
      channelId: string;
      type: 'df:state_update';
      snapshot: DreamForgeWidgetSnapshot;
    }
  | {
      protocol: typeof DREAMFORGE_WIDGET_PROTOCOL;
      channelId: string;
      type: 'df:theme_update';
      theme: DreamForgeWidgetSnapshot['theme'];
    }
  | {
      protocol: typeof DREAMFORGE_WIDGET_PROTOCOL;
      channelId: string;
      type: 'df:visibility_shown';
    }
  | {
      protocol: typeof DREAMFORGE_WIDGET_PROTOCOL;
      channelId: string;
      type: 'df:ack';
      requestId: string;
      ok: boolean;
      error?: string;
      data?: Record<string, unknown>;
    };

export type WidgetToHostMessage =
  | {
      protocol: typeof DREAMFORGE_WIDGET_PROTOCOL;
      channelId: string;
      type: 'df:ready';
    }
  | {
      protocol: typeof DREAMFORGE_WIDGET_PROTOCOL;
      channelId: string;
      type: 'df:resize';
      height: number;
    }
  | {
      protocol: typeof DREAMFORGE_WIDGET_PROTOCOL;
      channelId: string;
      type: 'df:fill_input';
      requestId: string;
      text: string;
    }
  | {
      protocol: typeof DREAMFORGE_WIDGET_PROTOCOL;
      channelId: string;
      type: 'df:submit_action';
      requestId: string;
      intent: DreamForgeWidgetSubmitIntent | ActionIntent;
    }
  | {
      protocol: typeof DREAMFORGE_WIDGET_PROTOCOL;
      channelId: string;
      type: 'df:emit_state_events';
      requestId: string;
      events: DomainEventPayload[];
    }
  | {
      protocol: typeof DREAMFORGE_WIDGET_PROTOCOL;
      channelId: string;
      type: 'df:stage_turn_payload';
      requestId: string;
      patch: DreamForgeStageTurnPayloadPatch;
    }
  | {
      protocol: typeof DREAMFORGE_WIDGET_PROTOCOL;
      channelId: string;
      type: 'df:close_popover';
      requestId?: string;
    }
  | {
      protocol: typeof DREAMFORGE_WIDGET_PROTOCOL;
      channelId: string;
      type: 'df:trigger_skill';
      requestId: string;
      skillId: string;
      targetName?: string;
      options?: DreamForgeTriggerSkillOptions;
    }
  | {
      protocol: typeof DREAMFORGE_WIDGET_PROTOCOL;
      channelId: string;
      type: 'df:error';
      message: string;
      source?: string;
      line?: number;
    };

/**
 * 构建标准化只读微件快照（100% 通用，零作品硬编码）
 */
export function buildWidgetSnapshot(params: {
  saveId: string;
  saveTitle: string;
  headTurnId: string;
  streaming: boolean;
  aftermathPending?: boolean;
  resyncing?: boolean;
  activeModuleIds?: string[];
  stagedExtensionIds?: string[];
  directiveEvaluations?: DirectiveEvaluationDetail[];
  worldPackMeta: WorldPackMeta;
  state: LiveWorldState;
  latestTurn: TurnRecord | null;
  latestEvents: StoredDomainEvent[];
  totalTurns?: number;
  formatEventBadge: (ev: StoredDomainEvent, meta: WorldPackMeta) => string;
  theme: ResolvedUiTheme;
  inlineContext?: DreamForgeWidgetInlineContext;
}): DreamForgeWidgetSnapshot {
  const {
    saveId,
    saveTitle,
    headTurnId,
    streaming,
    aftermathPending = false,
    resyncing = false,
    activeModuleIds = [],
    stagedExtensionIds = [],
    directiveEvaluations = [],
    worldPackMeta,
    state,
    latestTurn,
    latestEvents,
    totalTurns,
    formatEventBadge,
    theme,
    inlineContext,
  } = params;

  const ageReport = computeAgeReport(state, worldPackMeta.calendarConfig);

  return {
    version: DREAMFORGE_WIDGET_SDK_VERSION,
    saveId,
    saveTitle,
    headTurnId,
    turnIndex: latestTurn?.turnIndex ?? totalTurns ?? 0,
    streaming,
    aftermathPending,
    resyncing,
    activeModuleIds: [...activeModuleIds],
    stagedExtensionIds: [...stagedExtensionIds],
    directiveEvaluations: directiveEvaluations.map((d) => ({
      id: d.id,
      title: d.title,
      kind: d.kind,
      lifecycle: d.lifecycle,
      status: d.status,
    })),
    worldPack: {
      id: worldPackMeta.id,
      title: worldPackMeta.title,
      ...(worldPackMeta.description ? { description: worldPackMeta.description } : {}),
      protagonistName: state.protagonist.name || worldPackMeta.protagonistName,
      protagonistMode: worldPackMeta.protagonistMode,
      capabilities: worldPackMeta.capabilities,
      meters: worldPackMeta.meters || [],
      characterMetrics: worldPackMeta.characterMetrics,
      factionMetrics: worldPackMeta.factionMetrics,
      buckets: worldPackMeta.buckets || [],
      customModules: worldPackMeta.customModules,
      explicitSkills: (worldPackMeta.explicitSkills || []).map((sk) => ({
        id: sk.id,
        label: sk.label,
        costMeterKey: sk.costMeterKey,
        cost: sk.cost,
        requiresTarget: sk.requiresTarget,
        targetPlaceholder: sk.targetPlaceholder,
      })),
      phaseNames: worldPackMeta.phaseNames || {},
    },
    state: {
      ...state,
      worldEntities: state.worldEntities || {},
      modules: state.modules || {},
      directiveStates: state.directiveStates || {},
    },
    age: {
      protagonistAge: ageReport.protagonistAge,
      elapsedDays: state.world.elapsedDays,
      elapsedYears: ageReport.elapsedYears,
      benchmarksText: ageReport.benchmarksText,
      childAgeText: ageReport.childAgeText || null,
    },
    latestTurn: latestTurn
      ? {
          id: latestTurn.id,
          turnIndex: latestTurn.turnIndex,
          userInput: latestTurn.userInput,
          prosePreview: latestTurn.proseText.slice(0, 280),
          options: latestTurn.options || [],
        }
      : null,
    latestEvents: latestEvents.map((ev) => ({
      id: ev.id,
      enabled: ev.enabled,
      type: ev.payload.type,
      badge: formatEventBadge(ev, worldPackMeta),
    })),
    inlineContext,
    theme: {
      presetId: theme.presetId,
      colorMode: theme.colorMode,
      cssVars: buildThemeCssVars(theme),
    },
  };
}

function escapeInlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function renderRootCssVarsBlock(cssVars: Record<string, string>): string {
  const lines = Object.entries(cssVars)
    .filter(([k, v]) => /^--[a-zA-Z0-9_-]+$/.test(k) && typeof v === 'string')
    .map(([k, v]) => `  ${k}: ${v.replace(/[;{}<>]/g, '')};`);
  return `:root {\n${lines.join('\n')}\n}`;
}

/**
 * 编译强隔离沙盒 iframe 的完整 `srcDoc`：
 * - 运行于 `sandbox="allow-scripts"`（无 allow-same-origin），100% 物理隔离宿主 DOM、Cookie、localStorage 与 API；
 * - 注入宿主全部 CSS 主题变量，并在主题/状态变动时实时热更新无需重载 iframe；
 * - 注入 `window.DreamForgeUI` SDK（getSnapshot / onStateChange / fillInput / submitAction / triggerSkill / reportHeight）；
 * - 注入自动高度同步（ResizeObserver + MutationObserver）与未捕获异常隔离拦截器。
 */
export function compileSandboxWidgetSrcDoc(params: {
  htmlBundle: string;
  channelId: string;
  initialSnapshot: DreamForgeWidgetSnapshot;
  slot: UiExtensionSlot;
}): string {
  const { htmlBundle, channelId, initialSnapshot, slot } = params;
  const cssVarsBlock = renderRootCssVarsBlock(initialSnapshot.theme.cssVars);

  const injectedHead = `
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: https:; font-src data: https:; connect-src 'none'" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<style id="__df_host_theme_vars">
${cssVarsBlock}
* { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  background: transparent;
  color: var(--text-main, #eef1f7);
  font-family: var(--font-sans, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif);
  -webkit-font-smoothing: antialiased;
  overflow-x: hidden;
}
::-webkit-scrollbar { width: 5px; height: 5px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb { background: rgba(148, 163, 184, 0.28); border-radius: 999px; }
</style>
<script>
(function () {
  var PROTOCOL = ${escapeInlineJson(DREAMFORGE_WIDGET_PROTOCOL)};
  var CHANNEL_ID = ${escapeInlineJson(channelId)};
  var SLOT = ${escapeInlineJson(slot)};
  var currentSnapshot = ${escapeInlineJson(initialSnapshot)};
  var listeners = new Set();
  var pending = new Map();
  var seq = 0;

  function cloneSafe(obj) {
    try {
      if (typeof structuredClone === 'function') return structuredClone(obj);
      return JSON.parse(JSON.stringify(obj));
    } catch (_e) {
      return obj;
    }
  }

  function applyTheme(theme) {
    if (!theme) return;
    var root = document.documentElement;
    if (theme.presetId) root.setAttribute('data-theme-preset', String(theme.presetId));
    if (theme.colorMode) root.setAttribute('data-color-mode', String(theme.colorMode));
    if (theme.cssVars && typeof theme.cssVars === 'object') {
      var keys = Object.keys(theme.cssVars);
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        if (/^--[a-zA-Z0-9_-]+$/.test(k)) {
          root.style.setProperty(k, String(theme.cssVars[k]));
        }
      }
    }
  }

  applyTheme(currentSnapshot && currentSnapshot.theme);

  function postToHost(payload) {
    try {
      window.parent.postMessage(
        Object.assign({ protocol: PROTOCOL, channelId: CHANNEL_ID }, payload),
        '*'
      );
    } catch (_e) {
      // isolated
    }
  }

  function sendCommand(type, extra) {
    return new Promise(function (resolve) {
      var requestId = CHANNEL_ID + '_' + (++seq) + '_' + Date.now().toString(36);
      var timer = setTimeout(function () {
        if (pending.has(requestId)) {
          pending.delete(requestId);
          resolve({ ok: false, error: 'host_timeout' });
        }
      }, 10000);
      pending.set(requestId, function (res) {
        clearTimeout(timer);
        resolve(res);
      });
      postToHost(Object.assign({ type: type, requestId: requestId }, extra || {}));
    });
  }

  function notifyListeners() {
    var snap = cloneSafe(currentSnapshot);
    listeners.forEach(function (fn) {
      try {
        fn(snap);
      } catch (err) {
        postToHost({
          type: 'df:error',
          message: err && err.message ? String(err.message) : String(err),
          source: 'onStateChange',
        });
      }
    });
  }

  window.addEventListener('message', function (ev) {
    var data = ev && ev.data;
    if (!data || data.protocol !== PROTOCOL || data.channelId !== CHANNEL_ID) return;
    if (data.type === 'df:state_update' && data.snapshot) {
      currentSnapshot = data.snapshot;
      applyTheme(currentSnapshot.theme);
      notifyListeners();
      scheduleHeightReport();
    } else if (data.type === 'df:theme_update' && data.theme) {
      if (currentSnapshot) currentSnapshot.theme = data.theme;
      applyTheme(data.theme);
    } else if (data.type === 'df:visibility_shown') {
      measureAndReportHeight(true);
      setTimeout(function () {
        measureAndReportHeight(true);
      }, 60);
    } else if (data.type === 'df:ack' && data.requestId) {
      var resolver = pending.get(data.requestId);
      if (resolver) {
        pending.delete(data.requestId);
        var extra = data.data && typeof data.data === 'object' ? cloneSafe(data.data) : {};
        resolver(Object.assign(extra, { ok: Boolean(data.ok), error: data.error }));
      }
    }
  });

  window.addEventListener('error', function (ev) {
    postToHost({
      type: 'df:error',
      message: (ev && ev.message) || 'Widget runtime error',
      source: (ev && ev.filename) || 'widget',
      line: (ev && ev.lineno) || 0,
    });
  });

  window.addEventListener('unhandledrejection', function (ev) {
    var reason = ev && ev.reason;
    var msg = reason && reason.message ? String(reason.message) : String(reason || 'Unhandled promise rejection');
    postToHost({
      type: 'df:error',
      message: msg,
      source: 'promise',
    });
  });

  var resizeTimer = null;
  var lastHeight = 0;
  function measureAndReportHeight(force) {
    try {
      var body = document.body;
      var doc = document.documentElement;
      if (!body || !doc) return;
      var h = Math.ceil(
        Math.max(
          body.scrollHeight || 0,
          body.offsetHeight || 0,
          doc.scrollHeight || 0
        )
      );
      if (h > 0 && (force || Math.abs(h - lastHeight) >= 2)) {
        lastHeight = h;
        postToHost({ type: 'df:resize', height: h });
      }
    } catch (_e) {
      // ignore
    }
  }

  function scheduleHeightReport() {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      measureAndReportHeight(false);
    }, 36);
  }

  function startObservers() {
    measureAndReportHeight(true);
    if (typeof ResizeObserver === 'function' && document.body) {
      try {
        var ro = new ResizeObserver(scheduleHeightReport);
        ro.observe(document.body);
      } catch (_e) {
        // ignore
      }
    }
    if (typeof MutationObserver === 'function' && document.body) {
      try {
        var mo = new MutationObserver(scheduleHeightReport);
        mo.observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
      } catch (_e) {
        // ignore
      }
    }
    postToHost({ type: 'df:ready' });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startObservers, { once: true });
  } else {
    setTimeout(startObservers, 0);
  }
  window.addEventListener('load', function () {
    measureAndReportHeight(true);
  });

  var sdk = {
    version: ${escapeInlineJson(DREAMFORGE_WIDGET_SDK_VERSION)},
    slot: SLOT,
    getSnapshot: function () {
      return cloneSafe(currentSnapshot);
    },
    onStateChange: function (cb) {
      if (typeof cb !== 'function') return function () {};
      listeners.add(cb);
      return function () {
        listeners.delete(cb);
      };
    },
    fillInput: function (text) {
      return sendCommand('df:fill_input', { text: String(text == null ? '' : text) });
    },
    submitAction: function (intent) {
      var normalized = typeof intent === 'string' ? { text: intent } : (intent || { text: '' });
      return sendCommand('df:submit_action', { intent: normalized });
    },
    emitStateEvents: function (events) {
      return sendCommand('df:emit_state_events', {
        events: Array.isArray(events) ? events : [],
      });
    },
    stageTurnPayload: function (patch) {
      return sendCommand('df:stage_turn_payload', {
        patch: patch && typeof patch === 'object' ? patch : {},
      });
    },
    closePopover: function () {
      return sendCommand('df:close_popover', {});
    },
    triggerSkill: function (id, target, options) {
      return sendCommand('df:trigger_skill', {
        skillId: String(id || ''),
        targetName: target != null && String(target).trim() ? String(target).trim() : undefined,
        options: options && typeof options === 'object' ? options : undefined,
      });
    },
    reportHeight: function () {
      measureAndReportHeight(true);
    },
  };

  Object.freeze(sdk);
  Object.defineProperty(window, 'DreamForgeUI', {
    value: sdk,
    writable: false,
    configurable: false,
  });
})();
</script>
`;

  const raw = (htmlBundle || '').trim();
  if (/<html[\s>]/i.test(raw)) {
    if (/<head[\s>]/i.test(raw)) {
      return raw.replace(/<head([^>]*)>/i, `<head$1>${injectedHead}`);
    }
    return raw.replace(/<html([^>]*)>/i, `<html$1><head>${injectedHead}</head>`);
  }

  return `<!doctype html>
<html data-theme-preset="${initialSnapshot.theme.presetId}" data-color-mode="${initialSnapshot.theme.colorMode}">
<head>${injectedHead}</head>
<body>
${raw}
</body>
</html>`;
}
