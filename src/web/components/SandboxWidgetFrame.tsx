import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Puzzle, RotateCw, ShieldCheck } from 'lucide-react';
import type {
  ActionExtensionBadge,
  ActionExtensionContextItem,
  ActionIntent,
  DomainEventPayload,
  DreamForgeStageTurnPayloadPatch,
  DreamForgeTriggerSkillOptions,
  DreamForgeWidgetSnapshot,
  DreamForgeWidgetSubmitIntent,
  LiveWorldState,
  WorldPackUiExtension,
} from '../../shared/types.js';
import {
  compileSandboxWidgetSrcDoc,
  DREAMFORGE_WIDGET_PROTOCOL,
  type HostToWidgetMessage,
  type WidgetToHostMessage,
} from '../../shared/widget-sdk.js';

export interface WidgetHostActions {
  onFillInput?: (text: string) => void | Promise<void>;
  onSubmitAction?: (
    intent: ActionIntent,
  ) => { ok: boolean; error?: string } | void | Promise<{ ok: boolean; error?: string } | void>;
  onTriggerSkill?: (
    skillId: string,
    targetName?: string,
    options?: DreamForgeTriggerSkillOptions,
  ) => { ok: boolean; error?: string } | Promise<{ ok: boolean; error?: string }>;
  onEmitStateEvents?: (
    events: DomainEventPayload[],
  ) => Promise<{ ok: boolean; error?: string; state?: LiveWorldState }>;
  onStageTurnPayload?: (
    extensionId: string,
    extensionTitle: string,
    patch: DreamForgeStageTurnPayloadPatch,
  ) => { ok: boolean; error?: string } | void | Promise<{ ok: boolean; error?: string } | void>;
  onClosePopover?: () => void;
}

interface Props extends WidgetHostActions {
  extension: WorldPackUiExtension;
  snapshot: DreamForgeWidgetSnapshot;
  showHeader?: boolean;
  visible?: boolean;
  className?: string;
}

let channelCounter = 0;

function createChannelId(extId: string): string {
  channelCounter += 1;
  const rand = Math.random().toString(36).slice(2, 8);
  return `dfw_${extId.replace(/[^a-zA-Z0-9_-]/g, '')}_${channelCounter}_${rand}`;
}

function computeSnapshotSignature(snapshot: DreamForgeWidgetSnapshot): string {
  try {
    return JSON.stringify(snapshot);
  } catch {
    return String(Date.now());
  }
}

function normalizeWidgetBadgeTone(raw: unknown): ActionExtensionBadge['tone'] {
  return raw === 'success' || raw === 'warn' || raw === 'danger' || raw === 'neutral'
    ? raw
    : undefined;
}

function normalizeWidgetContextItem(
  extensionId: string,
  extensionTitle: string,
  raw: unknown,
): ActionExtensionContextItem | undefined {
  if (typeof raw === 'string') {
    const content = raw.trim().slice(0, 2000);
    return content ? { extensionId, title: extensionTitle.slice(0, 80), content } : undefined;
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as { title?: unknown; content?: unknown };
    const content = typeof obj.content === 'string' ? obj.content.trim().slice(0, 2000) : '';
    if (!content) return undefined;
    const title =
      typeof obj.title === 'string' && obj.title.trim()
        ? obj.title.trim().slice(0, 80)
        : extensionTitle.slice(0, 80);
    return { extensionId, title, content };
  }
  return undefined;
}

function normalizeWidgetBadgeItem(
  extensionId: string,
  raw: unknown,
): ActionExtensionBadge | undefined {
  if (typeof raw === 'string') {
    const text = raw.trim().slice(0, 120);
    return text ? { extensionId, text } : undefined;
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as { text?: unknown; tone?: unknown; spoiler?: unknown };
    const text = typeof obj.text === 'string' ? obj.text.trim().slice(0, 120) : '';
    if (!text) return undefined;
    const tone = normalizeWidgetBadgeTone(obj.tone);
    return { extensionId, text, ...(tone ? { tone } : {}), ...(obj.spoiler === true ? { spoiler: true } : {}) };
  }
  return undefined;
}

/**
 * P4.1 受控沙盒微件容器（强隔离 sandbox="allow-scripts" iframe + 自动高度同步 + 主题透传 + DreamForgeUI postMessage SDK）
 */
export const SandboxWidgetFrame: React.FC<Props> = React.memo(({
  extension,
  snapshot,
  showHeader = true,
  visible = true,
  className = '',
  onFillInput,
  onSubmitAction,
  onTriggerSkill,
  onEmitStateEvents,
  onStageTurnPayload,
  onClosePopover,
}) => {
  const defaultMinHeight =
    extension.minHeight ??
    (extension.slot === 'sidebar_tab' ? 420 : extension.slot === 'action_popover' ? 220 : 168);
  const [height, setHeight] = useState<number>(defaultMinHeight);
  const [reloadNonce, setReloadNonce] = useState<number>(0);
  const [ready, setReady] = useState<boolean>(false);
  const [widgetError, setWidgetError] = useState<string | null>(null);

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const latestSnapshotRef = useRef<DreamForgeWidgetSnapshot>(snapshot);
  latestSnapshotRef.current = snapshot;
  const lastSentSigRef = useRef<string | null>(null);
  const prevVisibleRef = useRef<boolean>(visible);

  const actionsRef = useRef<WidgetHostActions>({
    onFillInput,
    onSubmitAction,
    onTriggerSkill,
    onEmitStateEvents,
    onStageTurnPayload,
    onClosePopover,
  });
  actionsRef.current = {
    onFillInput,
    onSubmitAction,
    onTriggerSkill,
    onEmitStateEvents,
    onStageTurnPayload,
    onClosePopover,
  };

  const { channelId, srcDoc } = useMemo(() => {
    const chId = createChannelId(extension.id);
    const compiled = compileSandboxWidgetSrcDoc({
      htmlBundle: extension.htmlBundle,
      channelId: chId,
      initialSnapshot: latestSnapshotRef.current,
      slot: extension.slot,
    });
    return { channelId: chId, srcDoc: compiled };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [extension.id, extension.htmlBundle, extension.slot, reloadNonce]);

  useEffect(() => {
    setReady(false);
    setWidgetError(null);
    setHeight(defaultMinHeight);
    lastSentSigRef.current = null;
  }, [channelId, defaultMinHeight]);

  const postToWidget = (msg: HostToWidgetMessage) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage(msg, '*');
    } catch {
      // isolated iframe might be detaching
    }
  };

  useEffect(() => {
    if (!ready) return;
    const sig = computeSnapshotSignature(snapshot);
    if (sig === lastSentSigRef.current) return;
    lastSentSigRef.current = sig;
    postToWidget({
      protocol: DREAMFORGE_WIDGET_PROTOCOL,
      channelId,
      type: 'df:state_update',
      snapshot,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot, ready, channelId]);

  useEffect(() => {
    const wasVisible = prevVisibleRef.current;
    prevVisibleRef.current = visible;
    if (visible && !wasVisible && ready) {
      postToWidget({
        protocol: DREAMFORGE_WIDGET_PROTOCOL,
        channelId,
        type: 'df:visibility_shown',
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, ready, channelId]);

  useEffect(() => {
    const handleMessage = (ev: MessageEvent) => {
      if (!iframeRef.current || ev.source !== iframeRef.current.contentWindow) return;
      const data = ev.data as WidgetToHostMessage | undefined;
      if (!data || data.protocol !== DREAMFORGE_WIDGET_PROTOCOL || data.channelId !== channelId) return;

      if (data.type === 'df:ready') {
        setReady(true);
        const snap = latestSnapshotRef.current;
        lastSentSigRef.current = computeSnapshotSignature(snap);
        postToWidget({
          protocol: DREAMFORGE_WIDGET_PROTOCOL,
          channelId,
          type: 'df:state_update',
          snapshot: snap,
        });
        return;
      }

      if (data.type === 'df:resize') {
        const nextH = Math.max(defaultMinHeight, Math.min(2400, Math.ceil(Number(data.height) || defaultMinHeight)));
        setHeight(nextH);
        return;
      }

      if (data.type === 'df:error') {
        setWidgetError(String(data.message || '微件脚本执行异常').slice(0, 240));
        return;
      }

      const ack = (requestId: string, ok: boolean, error?: string, extraData?: Record<string, unknown>) => {
        postToWidget({
          protocol: DREAMFORGE_WIDGET_PROTOCOL,
          channelId,
          type: 'df:ack',
          requestId,
          ok,
          error,
          ...(extraData ? { data: extraData } : {}),
        });
      };

      if (data.type === 'df:close_popover') {
        actionsRef.current.onClosePopover?.();
        if (data.requestId) ack(data.requestId, true);
        return;
      }

      if (data.type === 'df:fill_input') {
        const cleanText = String(data.text || '').slice(0, 4000);
        const handler = actionsRef.current.onFillInput;
        if (!handler) {
          ack(data.requestId, false, '当前预览环境不支持写入行动框');
          return;
        }
        Promise.resolve(handler(cleanText))
          .then(() => ack(data.requestId, true))
          .catch((err) => ack(data.requestId, false, err instanceof Error ? err.message : String(err)));
        return;
      }

      if (data.type === 'df:emit_state_events') {
        const handler = actionsRef.current.onEmitStateEvents;
        if (!handler) {
          ack(data.requestId, false, '当前预览环境不支持写入游戏状态');
          return;
        }
        if (!Array.isArray(data.events) || data.events.length === 0) {
          ack(data.requestId, false, '请提供至少一条待写入的状态事件');
          return;
        }
        if (data.events.length > 20) {
          ack(data.requestId, false, '单次最多提交 20 条状态事件');
          return;
        }
        Promise.resolve(handler(data.events))
          .then((res) =>
            ack(data.requestId, res.ok, res.error, res.state ? { state: res.state } : undefined),
          )
          .catch((err) => ack(data.requestId, false, err instanceof Error ? err.message : String(err)));
        return;
      }

      if (data.type === 'df:stage_turn_payload') {
        const handler = actionsRef.current.onStageTurnPayload;
        if (!handler) {
          ack(data.requestId, false, '当前预览环境不支持暂存本回合载荷');
          return;
        }
        const rawPatch =
          data.patch && typeof data.patch === 'object'
            ? (data.patch as DreamForgeStageTurnPayloadPatch)
            : {};
        Promise.resolve(handler(extension.id, extension.title, rawPatch))
          .then((res) => {
            if (res && typeof res === 'object' && 'ok' in res) {
              ack(data.requestId, res.ok, res.error);
            } else {
              ack(data.requestId, true);
            }
          })
          .catch((err) => ack(data.requestId, false, err instanceof Error ? err.message : String(err)));
        return;
      }

      if (data.type === 'df:submit_action') {
        if (latestSnapshotRef.current.streaming || latestSnapshotRef.current.resyncing) {
          ack(data.requestId, false, '当前回合正在推演或重同步场记中，请稍候再试');
          return;
        }
        const rawIntent = data.intent as DreamForgeWidgetSubmitIntent | undefined;
        const cleanText = String(rawIntent?.text || '').trim().slice(0, 4000);
        if (!cleanText) {
          ack(data.requestId, false, '行动文本不能为空');
          return;
        }
        const handler = actionsRef.current.onSubmitAction;
        if (!handler) {
          ack(data.requestId, false, '当前预览环境不支持直接提交行动');
          return;
        }
        const ctxItem = normalizeWidgetContextItem(extension.id, extension.title, rawIntent?.extensionContext);
        const badgeItem = normalizeWidgetBadgeItem(extension.id, rawIntent?.extensionBadge);
        const stagedEvents =
          Array.isArray(rawIntent?.stagedStateEvents) && rawIntent.stagedStateEvents.length > 0
            ? rawIntent.stagedStateEvents.slice(0, 20)
            : undefined;
        const sanitizedIntent: ActionIntent = {
          text: cleanText,
          directorMode:
            rawIntent?.directorMode === 'deep' || rawIntent?.directorMode === 'turbo'
              ? rawIntent.directorMode
              : undefined,
          directorNote: rawIntent?.directorNote ? String(rawIntent.directorNote).slice(0, 800) : undefined,
          explicitSkill: rawIntent?.explicitSkill?.skillId
            ? {
                skillId: String(rawIntent.explicitSkill.skillId),
                targetName: rawIntent.explicitSkill.targetName
                  ? String(rawIntent.explicitSkill.targetName).slice(0, 80)
                  : undefined,
              }
            : undefined,
          ...(ctxItem ? { extensionContexts: [ctxItem] } : {}),
          ...(badgeItem ? { extensionBadges: [badgeItem] } : {}),
          ...(stagedEvents ? { stagedStateEvents: stagedEvents } : {}),
        };
        Promise.resolve(handler(sanitizedIntent))
          .then((res) => {
            if (res && typeof res === 'object' && 'ok' in res) {
              ack(data.requestId, res.ok, res.error);
            } else {
              ack(data.requestId, true);
            }
          })
          .catch((err) => ack(data.requestId, false, err instanceof Error ? err.message : String(err)));
        return;
      }

      if (data.type === 'df:trigger_skill') {
        const skillId = String(data.skillId || '').trim();
        const targetName = data.targetName ? String(data.targetName).trim().slice(0, 80) : undefined;
        const handler = actionsRef.current.onTriggerSkill;
        if (!skillId) {
          ack(data.requestId, false, '未指定技能 ID');
          return;
        }
        if (!handler) {
          ack(data.requestId, false, '当前预览环境不支持发动技能');
          return;
        }
        const rawOpts =
          data.options && typeof data.options === 'object'
            ? (data.options as Record<string, unknown>)
            : undefined;
        const safeOptions: DreamForgeTriggerSkillOptions | undefined = rawOpts
          ? {
              ...(typeof rawOpts.submit === 'boolean' ? { submit: rawOpts.submit } : {}),
              ...(typeof rawOpts.actionText === 'string' && rawOpts.actionText.trim()
                ? { actionText: rawOpts.actionText.trim().slice(0, 4000) }
                : {}),
              ...(rawOpts.directorMode === 'turbo' || rawOpts.directorMode === 'deep'
                ? { directorMode: rawOpts.directorMode }
                : {}),
              ...(typeof rawOpts.directorNote === 'string' && rawOpts.directorNote.trim()
                ? { directorNote: rawOpts.directorNote.trim().slice(0, 800) }
                : {}),
            }
          : undefined;
        Promise.resolve(handler(skillId, targetName, safeOptions))
          .then((res) => ack(data.requestId, res.ok, res.error))
          .catch((err) => ack(data.requestId, false, err instanceof Error ? err.message : String(err)));
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelId, defaultMinHeight, extension.id, extension.title]);

  return (
    <div
      className={`overflow-hidden rounded-xl ${className}`}
      style={{
        border: widgetError ? '1px solid var(--accent-danger)' : '1px solid var(--border-subtle)',
        background: extension.slot === 'inline_widget' ? 'var(--bg-elevated)' : 'transparent',
      }}
      data-widget-id={extension.id}
      data-widget-slot={extension.slot}
    >
      {showHeader && (
        <div
          className="flex h-8 items-center justify-between gap-2 border-b px-3 font-sans text-[11px]"
          style={{
            borderColor: 'var(--border-subtle)',
            background: 'var(--bg-panel)',
            color: 'var(--text-muted)',
          }}
        >
          <span className="flex min-w-0 items-center gap-1.5 truncate font-medium">
            <Puzzle className="h-3 w-3 shrink-0" style={{ color: 'var(--accent-primary)' }} />
            <span className="truncate leading-none" style={{ color: 'var(--text-secondary)' }}>
              {extension.title}
            </span>
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            <span
              className="df-pill h-5 px-2 text-[10px]"
              style={{
                background: 'var(--accent-secondary-soft)',
                color: 'var(--accent-secondary)',
              }}
              title="运行于 sandbox='allow-scripts' 隔离容器（无同源权限，样式与异常与主应用物理隔离）"
            >
              <ShieldCheck className="h-2.5 w-2.5 shrink-0" />
              <span>沙盒隔离</span>
            </span>
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              className="df-btn-ghost h-6 w-6 p-0"
              title="重载沙盒微件"
            >
              <RotateCw className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}

      {widgetError && (
        <div
          className="flex items-center justify-between gap-2 border-b px-3 py-2 font-sans text-[11px]"
          style={{
            borderColor: 'var(--accent-danger)',
            background: 'var(--accent-danger-soft)',
            color: 'var(--accent-danger)',
          }}
          role="alert"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">微件内部异常已隔离：{widgetError}</span>
          </span>
          <button
            type="button"
            onClick={() => setWidgetError(null)}
            className="shrink-0 underline"
          >
            忽略
          </button>
        </div>
      )}

      <iframe
        ref={iframeRef}
        title={`DreamForge Widget · ${extension.title}`}
        sandbox="allow-scripts"
        srcDoc={srcDoc}
        style={{ height: `${height}px` }}
        className="block w-full border-0 bg-transparent transition-[height] duration-150"
      />
    </div>
  );
});
