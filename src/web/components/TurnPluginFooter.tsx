import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Image as ImageIcon,
  Loader2,
  Music,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { TurnAttachmentRecord } from '../../shared/plugin-types.js';
import { api } from '../api.js';
import { PluginMountSlot, usePluginRuntime } from '../plugins/plugin-runtime.js';

export interface TurnPluginFooterProps {
  saveId: string;
  turnId: string;
  turnIndex: number;
  proseVersion: number;
  attachments: TurnAttachmentRecord[];
}

const TONE_STYLES: Record<string, { background: string; color: string }> = {
  neutral: { background: 'var(--bg-input, rgba(127,127,127,0.12))', color: 'var(--text-primary)' },
  accent: { background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' },
  success: { background: 'rgba(16,185,129,0.15)', color: '#059669' },
  warn: { background: 'rgba(245,158,11,0.16)', color: '#b45309' },
  danger: { background: 'rgba(239,68,68,0.14)', color: '#dc2626' },
};

function formatError(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err ?? '未知错误');
}

interface AttachmentCardProps {
  saveId: string;
  attachment: TurnAttachmentRecord;
  pluginName: string;
  onDelete: (attachmentId: string) => Promise<void>;
  deleting: boolean;
}

const MissingMediaPlaceholder: React.FC<{ title?: string | null }> = ({ title }) => (
  <div
    className="flex items-center gap-2 rounded-lg border border-dashed px-3 py-2.5 text-[11px]"
    data-attachment-missing="true"
    style={{
      borderColor: 'var(--border-subtle)',
      color: 'var(--text-muted)',
      background: 'var(--bg-input, rgba(127,127,127,0.06))',
    }}
  >
    <AlertTriangle className="h-3.5 w-3.5 shrink-0" style={{ color: '#b45309' }} />
    <span>{title ? `「${title}」媒体文件未随备份导入 · 可点击重生成` : '媒体文件未随备份导入 · 可点击重生成'}</span>
  </div>
);

const AttachmentCard: React.FC<AttachmentCardProps> = ({
  saveId,
  attachment,
  pluginName,
  onDelete,
  deleting,
}) => {
  const [mediaMissing, setMediaMissing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const mediaUrl = attachment.mediaFile ? api.mediaUrl(saveId, attachment.mediaFile) : null;
  const title = attachment.title || `${attachment.kind} 附件`;

  useEffect(() => {
    setMediaMissing(false);
    setConfirming(false);
  }, [attachment.id, attachment.mediaFile]);

  const kind = attachment.kind;
  let body: React.ReactNode;
  if (kind === 'image') {
    if (!mediaUrl || mediaMissing) {
      body = <MissingMediaPlaceholder title={attachment.title} />;
    } else {
      body = (
        <img
          src={mediaUrl}
          alt={title}
          loading="lazy"
          className="max-h-72 max-w-full rounded-lg object-contain"
          style={{ border: '1px solid var(--border-subtle)', background: 'var(--bg-input)' }}
          onError={() => setMediaMissing(true)}
        />
      );
    }
  } else if (kind === 'audio') {
    if (!mediaUrl || mediaMissing) {
      body = <MissingMediaPlaceholder title={attachment.title} />;
    } else {
      body = (
        <audio
          controls
          preload="metadata"
          playsInline
          className="w-full max-w-md"
          src={mediaUrl}
          onError={() => setMediaMissing(true)}
        />
      );
    }
  } else if (kind === 'sandboxed_html') {
    const html = attachment.textContent || '';
    const rawHeight =
      attachment.meta && typeof attachment.meta.height === 'number'
        ? attachment.meta.height
        : undefined;
    const height = rawHeight ? Math.min(Math.max(rawHeight, 96), 800) : 180;
    body = (
      <iframe
        title={title}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        loading="lazy"
        srcDoc={html}
        data-attachment-sandboxed-html="true"
        style={{
          width: '100%',
          height,
          border: '1px solid var(--border-subtle)',
          borderRadius: 10,
          background: '#fff',
        }}
      />
    );
  } else if (kind === 'markdown') {
    body = (
      <div
        className="whitespace-pre-wrap break-words rounded-lg px-3 py-2 text-xs leading-relaxed"
        data-attachment-markdown="true"
        style={{
          background: 'var(--bg-input, rgba(127,127,127,0.06))',
          color: 'var(--text-primary)',
        }}
      >
        {attachment.textContent || ''}
      </div>
    );
  } else if (kind === 'json') {
    let text = '';
    try {
      const value =
        attachment.jsonData !== undefined && attachment.jsonData !== null
          ? attachment.jsonData
          : attachment.textContent
            ? JSON.parse(attachment.textContent)
            : null;
      text = JSON.stringify(value, null, 2);
    } catch {
      text = attachment.textContent || String(attachment.jsonData ?? '');
    }
    body = (
      <pre
        className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg px-3 py-2 text-[11px] leading-relaxed"
        data-attachment-json="true"
        style={{
          background: 'var(--bg-input, rgba(127,127,127,0.06))',
          color: 'var(--text-primary)',
        }}
      >
        {text}
      </pre>
    );
  } else {
    body = (
      <div
        className="rounded-lg border border-dashed px-3 py-2 text-[11px]"
        data-attachment-unknown="true"
        style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
      >
        未知自定义附件类型（{String((attachment as { kind?: unknown }).kind ?? 'unknown')}），无法展示。
      </div>
    );
  }

  return (
    <div
      data-attachment-card={attachment.id}
      data-attachment-kind={kind}
      data-attachment-stale={attachment.stale ? 'true' : 'false'}
      className="rounded-xl border p-2.5"
      style={{
        borderColor: attachment.stale ? 'rgba(245,158,11,0.5)' : 'var(--border-subtle)',
        background: 'var(--bg-panel, rgba(127,127,127,0.05))',
      }}
    >
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold">
            {kind === 'image' && <ImageIcon className="h-3.5 w-3.5" />}
            {kind === 'audio' && <Music className="h-3.5 w-3.5" />}
            {kind === 'image' || kind === 'audio' ? null : <span aria-hidden="true">◆</span>}
            <span className="break-words">{title}</span>
          </span>
          <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
            · {pluginName}
          </span>
          {attachment.stale && (
            <span
              data-attachment-stale-badge="true"
              className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px]"
              style={{ background: 'rgba(245,158,11,0.16)', color: '#b45309' }}
              title="生成此附件后正文已改动，附件可能已过期（仍保留可读，turn_bound 不受影响）"
            >
              <AlertTriangle className="h-3 w-3" />
              正文已改动 · 可能过期
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {confirming ? (
            <>
              <button
                type="button"
                data-attachment-delete-confirm={attachment.id}
                disabled={deleting}
                onClick={() => void onDelete(attachment.id)}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg px-2.5 text-[11px] font-medium text-white disabled:opacity-50"
                style={{ background: '#dc2626' }}
              >
                {deleting ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                <span>确认删除</span>
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirming(false)}
                className="inline-flex min-h-[32px] items-center rounded-lg border px-2.5 text-[11px] disabled:opacity-50"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
              >
                取消
              </button>
            </>
          ) : (
            <button
              type="button"
              data-attachment-delete={attachment.id}
              disabled={deleting}
              onClick={() => setConfirming(true)}
              className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border px-2.5 text-[11px] disabled:opacity-50"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary, var(--text-muted))' }}
              title="删除此附件（不影响正文、场记与 Copilot 流）"
            >
              <Trash2 className="h-3 w-3" />
              <span>删除</span>
            </button>
          )}
        </div>
      </div>
      {body}
      {attachment.stale && attachment.invalidationPolicy === 'prose_bound' && (
        <div className="mt-1.5 text-[10px]" style={{ color: 'var(--text-muted)' }}>
          此附件与正文版本绑定，正文已重写；可删除后由插件重新生成。
        </div>
      )}
    </div>
  );
};

export const TurnPluginFooter: React.FC<TurnPluginFooterProps> = ({
  saveId,
  turnId,
  turnIndex,
  proseVersion,
  attachments,
}) => {
  const { runtime, version } = usePluginRuntime();
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const plugins = runtime.getPlugins();
  const enabledPlugins = useMemo(
    () => plugins.filter((p) => p.enabled && p.valid && !p.circuitBroken),
    [plugins],
  );

  const pluginNameOf = useCallback(
    (pluginId: string) => plugins.find((p) => p.id === pluginId)?.name || pluginId,
    [plugins],
  );

  const footerActions = useMemo(() => {
    const list: Array<{
      pluginId: string;
      pluginName: string;
      action: NonNullable<NonNullable<(typeof enabledPlugins)[number]['ui']>['turnActions']>[number];
    }> = [];
    for (const plugin of enabledPlugins) {
      for (const action of plugin.ui?.turnActions || []) {
        if (runtime.hasSlotRenderer(plugin.id, 'turn_footer', action.id)) continue;
        list.push({ pluginId: plugin.id, pluginName: plugin.name, action });
      }
    }
    return list;
  }, [enabledPlugins, runtime, version]);

  const customFooters = useMemo(() => {
    const list: Array<{ pluginId: string; pluginName: string; slotId: string }> = [];
    for (const plugin of enabledPlugins) {
      for (const slotId of runtime.getSlotIds(plugin.id, 'turn_footer')) {
        list.push({ pluginId: plugin.id, pluginName: plugin.name, slotId });
      }
    }
    return list;
  }, [enabledPlugins, runtime, version]);

  const handleInvoke = async (
    pluginId: string,
    actionName: string,
    payload: Record<string, unknown> | undefined,
    confirmText?: string,
  ) => {
    if (confirmText && typeof window !== 'undefined' && !window.confirm(confirmText)) return;
    const key = `${pluginId}:${actionName}`;
    setActionError(null);
    setBusyAction(key);
    try {
      const args = {
        ...(payload || {}),
        saveId,
        turnId,
        turnIndex,
        proseVersion,
      };
      const res = await api.invokePluginAction(pluginId, actionName, args);
      const resultText =
        res.result && typeof res.result === 'object' && res.result !== null
          ? JSON.stringify(res.result)
          : String(res.result ?? '');
      runtime.notify(
        resultText ? `插件动作已执行：${resultText.slice(0, 160)}` : '插件动作已执行',
        'success',
      );
      runtime.refreshActiveSave();
    } catch (err) {
      const msg = formatError(err);
      setActionError(msg);
      runtime.notify(`插件动作失败：${msg}`, 'danger');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDelete = useCallback(
    async (attachmentId: string) => {
      setDeletingId(attachmentId);
      setActionError(null);
      try {
        await api.deleteAttachment(saveId, attachmentId);
        runtime.notify('附件已删除', 'success');
        runtime.refreshActiveSave();
      } catch (err) {
        const msg = formatError(err);
        setActionError(msg);
        runtime.notify(`删除附件失败：${msg}`, 'danger');
      } finally {
        setDeletingId(null);
      }
    },
    [saveId, runtime],
  );

  const hasAnything =
    attachments.length > 0 || footerActions.length > 0 || customFooters.length > 0;
  if (!hasAnything) return null;

  const slotContext = { saveId, turnId, turnIndex, proseVersion, attachments };
  const attachmentsKey = attachments
    .map((a) => `${a.id}:${a.stale ? 's' : 'n'}:${a.title ?? ''}`)
    .join('|');

  return (
    <div
      className="mt-5 space-y-2.5"
      data-turn-plugin-footer={turnId}
      data-turn-id={turnId}
    >
      {(footerActions.length > 0 || customFooters.length > 0) && (
        <div className="flex flex-wrap items-center gap-2">
          {footerActions.map(({ pluginId, pluginName, action }) => {
            const key = `${pluginId}:${action.actionName || action.id}`;
            const toneStyle = TONE_STYLES[action.tone || 'neutral'] || TONE_STYLES.neutral;
            const busy = busyAction === key;
            return (
              <button
                key={`${pluginId}:${action.id}`}
                type="button"
                data-plugin-turn-action={`${pluginId}:${action.id}`}
                data-plugin-id={pluginId}
                disabled={busyAction !== null}
                title={action.description || `${pluginName} · ${action.label}`}
                onClick={() => {
                  if (!action.actionName) {
                    runtime.notify('该声明式动作未绑定服务端 actionName', 'warn');
                    return;
                  }
                  void handleInvoke(pluginId, action.actionName, action.payload, action.confirmText);
                }}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-colors disabled:opacity-50"
                style={{
                  ...toneStyle,
                  borderColor: 'var(--border-subtle)',
                  touchAction: 'manipulation',
                }}
              >
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{busy ? '执行中…' : action.label}</span>
                <span className="text-[10px] opacity-65">· {pluginName}</span>
              </button>
            );
          })}
          {customFooters.map(({ pluginId, pluginName, slotId }) => (
            <div
              key={`${pluginId}:${slotId}`}
              data-plugin-custom-footer={`${pluginId}:${slotId}`}
              className="w-full"
            >
              <PluginMountSlot
                pluginId={pluginId}
                slotType="turn_footer"
                slotId={slotId}
                context={{ ...slotContext, pluginName }}
                contextKey={`${saveId}:${turnId}:${proseVersion}:${attachmentsKey}`}
                className="w-full"
              />
            </div>
          ))}
        </div>
      )}

      {actionError && (
        <div
          className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px]"
          data-plugin-footer-error="true"
          style={{ background: 'rgba(239,68,68,0.12)', color: '#dc2626' }}
        >
          <XCircle className="h-3.5 w-3.5 shrink-0" />
          <span className="break-words">{actionError}</span>
        </div>
      )}

      {attachments.length > 0 && (
        <div className="space-y-2" data-turn-attachments={turnId}>
          {attachments.map((attachment) => (
            <AttachmentCard
              key={attachment.id}
              saveId={saveId}
              attachment={attachment}
              pluginName={pluginNameOf(attachment.pluginId)}
              onDelete={handleDelete}
              deleting={deletingId === attachment.id}
            />
          ))}
        </div>
      )}
    </div>
  );
};
