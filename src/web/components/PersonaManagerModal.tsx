import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ImagePlus, Plus, Save, Trash2, UserRound, X } from 'lucide-react';
import type { PlayerPersona } from '../../shared/types.js';
import { api, assetUrl } from '../api.js';
import { ConfirmDialog, useEscapeKey } from './DialogModal.js';

interface Props {
  open: boolean;
  onClose: () => void;
  onChanged?: (personas: PlayerPersona[]) => void;
  onError?: (stage: string, title: string, err: unknown) => void;
  onToast?: (msg: string) => void;
}

interface PersonaDraft {
  id: string | null;
  name: string;
  profile: string;
  avatarAsset: string | null;
}

const EMPTY_DRAFT: PersonaDraft = { id: null, name: '', profile: '', avatarAsset: null };

export const PersonaManagerModal: React.FC<Props> = ({
  open,
  onClose,
  onChanged,
  onError,
  onToast,
}) => {
  const [personas, setPersonas] = useState<PlayerPersona[]>([]);
  const [draft, setDraft] = useState<PersonaDraft>(EMPTY_DRAFT);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<PlayerPersona | null>(null);
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const loadSeqRef = useRef(0);

  const hasDraftChanges = (() => {
    if (!draft.id) {
      return Boolean(draft.name.trim() || draft.profile.trim() || draft.avatarAsset);
    }
    const saved = personas.find((item) => item.id === draft.id);
    if (!saved) return Boolean(draft.name.trim() || draft.profile.trim() || draft.avatarAsset);
    return (
      draft.name !== saved.name ||
      draft.profile !== saved.profile ||
      (draft.avatarAsset ?? null) !== (saved.avatarAsset ?? null)
    );
  })();

  const requestLeave = (action: () => void) => {
    if (!hasDraftChanges) {
      action();
      return;
    }
    setPendingLeave(() => action);
  };

  useEscapeKey(() => {
    if (pendingLeave) return;
    requestLeave(onClose);
  }, open && !deleteTarget);

  const applyList = (list: PlayerPersona[]) => {
    setPersonas(list);
    onChanged?.(list);
  };

  useEffect(() => {
    if (!open) return;
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setErrorMessage('');
    setPendingLeave(null);
    api
      .listPersonas()
      .then(({ personas: list }) => {
        if (seq !== loadSeqRef.current) return;
        applyList(list);
        setDraft(EMPTY_DRAFT);
      })
      .catch((err) => {
        if (seq !== loadSeqRef.current) return;
        setErrorMessage(err instanceof Error ? err.message : String(err));
        onError?.('加载面具库', '加载全局面具失败', err);
      })
      .finally(() => {
        if (seq === loadSeqRef.current) setLoading(false);
      });
  }, [open]);

  if (!open || typeof document === 'undefined') return null;

  const selectPersona = (persona: PlayerPersona) => {
    const apply = () => {
      setErrorMessage('');
      setDraft({
        id: persona.id,
        name: persona.name,
        profile: persona.profile,
        avatarAsset: persona.avatarAsset ?? null,
      });
    };
    if (!hasDraftChanges || draft.id === persona.id) {
      apply();
      return;
    }
    requestLeave(apply);
  };

  const startCreate = () => {
    const apply = () => {
      setErrorMessage('');
      setDraft(EMPTY_DRAFT);
    };
    if (!hasDraftChanges) {
      apply();
      return;
    }
    requestLeave(apply);
  };

  const handlePickFile = async (file: File | null) => {
    if (!file) return;
    setUploading(true);
    setErrorMessage('');
    try {
      const { asset } = await api.uploadAsset('personas', file);
      setDraft((prev) => ({ ...prev, avatarAsset: asset.id }));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setErrorMessage(message);
      onError?.('上传面具头像', '头像上传失败', err);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSave = async () => {
    const name = draft.name.trim();
    if (!name) {
      setErrorMessage('请填写面具名称');
      return;
    }
    if (name.length > 60) {
      setErrorMessage('面具名称不能超过 60 个字符');
      return;
    }
    setSaving(true);
    setErrorMessage('');
    try {
      if (draft.id) {
        const { persona } = await api.updatePersona(draft.id, {
          name,
          profile: draft.profile,
          avatarAsset: draft.avatarAsset,
        });
        const nextList = personas.map((item) => (item.id === persona.id ? persona : item));
        nextList.sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt);
        applyList(nextList);
        setDraft({
          id: persona.id,
          name: persona.name,
          profile: persona.profile,
          avatarAsset: persona.avatarAsset ?? null,
        });
        onToast?.('面具已保存');
      } else {
        const { persona } = await api.createPersona({
          name,
          profile: draft.profile,
          avatarAsset: draft.avatarAsset,
        });
        applyList([persona, ...personas]);
        setDraft({
          id: persona.id,
          name: persona.name,
          profile: persona.profile,
          avatarAsset: persona.avatarAsset ?? null,
        });
        onToast?.('面具已创建');
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setErrorMessage(message);
      onError?.('保存面具', '保存面具失败', err);
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    const target = deleteTarget;
    if (!target) return;
    setDeleteTarget(null);
    setErrorMessage('');
    try {
      await api.deletePersona(target.id);
      const nextList = personas.filter((item) => item.id !== target.id);
      applyList(nextList);
      if (draft.id === target.id) setDraft(EMPTY_DRAFT);
      onToast?.('全局面具已删除（不影响已有存档）');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setErrorMessage(message);
      onError?.('删除面具', '删除面具失败', err);
    }
  };

  const editing = Boolean(draft.id);

  return createPortal(
    <>
      <div
        className="fixed inset-0 z-[10050] flex items-center justify-center bg-black/60 p-3 backdrop-blur-xs sm:p-5"
        style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) requestLeave(onClose);
        }}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label="我的面具"
          data-testid="persona-manager-modal"
          className="df-popover df-fade-in flex max-h-[calc(100dvh-1.5rem)] w-full max-w-4xl flex-col overflow-hidden outline-none"
          style={{ background: 'var(--bg-panel)' }}
        >
          <div
            className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-3.5 sm:px-5"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="min-w-0">
              <h2 className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--text-main)' }}>
                <UserRound className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
                <span>我的面具</span>
              </h2>
              <p className="mt-1 text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                全局面具保存在本地服务端，可在新建存档时直接选用；仅定义“我是谁”，不携带数值或世界状态。
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                data-testid="persona-new-btn"
                onClick={startCreate}
                className="df-btn h-8 gap-1 px-2.5 text-xs"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>新建面具</span>
              </button>
              <button
                type="button"
                onClick={() => requestLeave(onClose)}
                className="df-btn-ghost h-8 w-8 p-0"
                title="关闭 (Esc)"
                aria-label="关闭面具库"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="flex min-h-0 flex-1 flex-col overflow-hidden sm:flex-row">
            <aside
              className="max-h-44 shrink-0 overflow-y-auto border-b p-2 sm:max-h-none sm:w-60 sm:border-b-0 sm:border-r"
              style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-elevated)' }}
              data-testid="persona-list"
            >
              {loading ? (
                <div className="px-2.5 py-3 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  加载中…
                </div>
              ) : personas.length === 0 ? (
                <div className="px-2.5 py-3 text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                  还没有全局面具，点击「新建面具」创建第一个。
                </div>
              ) : (
                <div className="space-y-1">
                  {personas.map((persona) => {
                    const active = draft.id === persona.id;
                    return (
                      <button
                        key={persona.id}
                        type="button"
                        data-testid={`persona-item-${persona.id}`}
                        onClick={() => selectPersona(persona)}
                        className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
                        style={{
                          background: active ? 'var(--accent-primary-soft)' : 'transparent',
                          color: 'var(--text-main)',
                        }}
                      >
                        <span
                          className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full text-[11px] font-semibold"
                          style={{ background: 'var(--bg-panel)', color: 'var(--accent-primary)' }}
                        >
                          {persona.avatarAsset ? (
                            <img
                              src={assetUrl(persona.avatarAsset)}
                              alt={persona.name}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            persona.name.slice(0, 1) || '面'
                          )}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-semibold">{persona.name}</span>
                          <span className="block truncate text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                            {persona.profile ? persona.profile.split('\n')[0] : '未填写设定'}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </aside>

            <section className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="text-xs font-semibold" style={{ color: 'var(--text-main)' }}>
                  {editing ? '编辑面具' : '新建面具'}
                </div>
                {editing && (
                  <button
                    type="button"
                    data-testid="persona-delete-btn"
                    onClick={() => {
                      const target = personas.find((item) => item.id === draft.id);
                      if (target) setDeleteTarget(target);
                    }}
                    className="df-btn h-7 px-2.5 text-[11px]"
                    style={{ color: 'var(--accent-danger)' }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    删除面具
                  </button>
                )}
              </div>

              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-3">
                  <div
                    className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-2xl border"
                    style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-elevated)' }}
                  >
                    {draft.avatarAsset ? (
                      <img
                        src={assetUrl(draft.avatarAsset)}
                        alt="面具头像预览"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <UserRound className="h-6 w-6" style={{ color: 'var(--text-muted)' }} />
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/avif,image/gif"
                      className="hidden"
                      onChange={(event) => void handlePickFile(event.target.files?.[0] || null)}
                    />
                    <button
                      type="button"
                      disabled={uploading || saving}
                      onClick={() => fileInputRef.current?.click()}
                      className="df-btn h-8 gap-1.5 px-2.5 text-xs disabled:opacity-45"
                    >
                      <ImagePlus className="h-3.5 w-3.5" />
                      <span>{uploading ? '上传中…' : draft.avatarAsset ? '更换头像' : '上传头像'}</span>
                    </button>
                    {draft.avatarAsset && (
                      <button
                        type="button"
                        disabled={saving}
                        data-testid="persona-remove-avatar-btn"
                        onClick={() => setDraft((prev) => ({ ...prev, avatarAsset: null }))}
                        className="df-btn-ghost h-8 px-2.5 text-xs"
                        title="仅移除面具上的头像引用，不会删除磁盘图片或影响已有存档"
                      >
                        移除头像
                      </button>
                    )}
                    <span className="w-full text-[10.5px] leading-relaxed sm:w-auto" style={{ color: 'var(--text-muted)' }}>
                      建议方形图片；移除头像不会删除磁盘上的旧图片。
                    </span>
                  </div>
                </div>

                <label className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                    面具名称（必填，最多 60 字）
                  </span>
                  <input
                    data-testid="persona-name-input"
                    value={draft.name}
                    onChange={(event) => setDraft((prev) => ({ ...prev, name: event.target.value }))}
                    placeholder="例如：林砚、无名旅人"
                    maxLength={60}
                    className="df-input w-full px-3 py-2 text-xs"
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                    面具设定（最多 8000 字，可留空）
                  </span>
                  <textarea
                    data-testid="persona-profile-input"
                    value={draft.profile}
                    onChange={(event) => setDraft((prev) => ({ ...prev, profile: event.target.value }))}
                    rows={10}
                    maxLength={8000}
                    placeholder="身份、性格、外貌、过往与能力边界；仅描述“我是谁”，不要填写数值或道具。"
                    className="df-input w-full resize-y p-3 text-xs leading-relaxed"
                  />
                </label>

                {errorMessage && (
                  <div
                    className="rounded-xl border px-3 py-2 text-[11px]"
                    style={{
                      borderColor: 'rgba(239, 68, 68, 0.4)',
                      background: 'rgba(239, 68, 68, 0.08)',
                      color: 'var(--accent-danger)',
                    }}
                  >
                    {errorMessage}
                  </div>
                )}
              </div>
            </section>
          </div>

          <div
            className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t px-4 py-3 sm:px-5"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <button type="button" className="df-btn h-9 px-4 text-xs" onClick={() => requestLeave(onClose)}>
              关闭
            </button>
            <button
              type="button"
              data-testid="persona-save-btn"
              disabled={saving || uploading}
              onClick={() => void handleSave()}
              className="df-btn-primary h-9 gap-1.5 px-4 text-xs disabled:opacity-45"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? '保存中…' : editing ? '保存修改' : '创建面具'}</span>
            </button>
          </div>
        </div>
      </div>
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="删除全局面具"
        description={
          deleteTarget
            ? `确认删除全局面具「${deleteTarget.name}」？\n\n此操作仅从全局面具库移除，不影响已有存档（已选用该面具的存档仍完整保留姓名、人设与头像），也不会删除磁盘上的头像图片。`
            : ''
        }
        confirmText="确认删除"
        tone="danger"
        overlayClassName="z-[10060]"
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
      <ConfirmDialog
        open={Boolean(pendingLeave)}
        title="放弃未保存修改？"
        description="当前面具草稿有未保存修改，确认放弃并继续？"
        confirmText="放弃并继续"
        cancelText="继续编辑"
        tone="danger"
        overlayClassName="z-[10060]"
        onClose={() => setPendingLeave(null)}
        onConfirm={() => {
          const action = pendingLeave;
          setPendingLeave(null);
          action?.();
        }}
      />
    </>,
    document.body,
  );
};
