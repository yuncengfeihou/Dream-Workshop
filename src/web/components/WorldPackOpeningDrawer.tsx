import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import {
  resolveEffectiveOpeningPreview,
} from '../../shared/opening-state.js';
import { mergeTextRules } from '../../shared/text-rules.js';
import { interpolateProtagonistPlaceholders } from '../../shared/protagonist-placeholders.js';
import type {
  DreamForgeWidgetSnapshot,
  LifeStatus,
  LiveWorldState,
  OpeningCharacterOverride,
  OpeningInitialStateOverrides,
  OpeningProtagonistOverride,
  TextTransformRule,
  UiColorMode,
  WorldPackEntity,
  WorldPackMeta,
  WorldPackOpening,
} from '../../shared/types.js';
import { DfSelect } from './DfSelect.js';
import { ProseRenderer } from './ProseRenderer.js';

interface Props {
  open: boolean;
  openingDraft: WorldPackOpening | null;
  isNew: boolean;
  resetNonce?: number;
  saveNonce?: number;
  dirty: boolean;
  saving: boolean;
  canDelete: boolean;
  meta: WorldPackMeta;
  initialState: LiveWorldState;
  entities: WorldPackEntity[];
  globalTextRules: TextTransformRule[];
  previewWidgetSnapshot: DreamForgeWidgetSnapshot | null;
  colorMode: UiColorMode;
  onPatch: (patch: Partial<WorldPackOpening>) => void;
  onSave: () => void;
  onDiscard: () => void;
  onDelete: (openingId: string) => void;
  onClose: () => void;
}

type CharOverrideRow = OpeningCharacterOverride & { rowId: string; name: string };

const LIFE_STATUS_OPTIONS: Array<{ value: '' | LifeStatus; label: string }> = [
  { value: '', label: '继承默认（不覆盖）' },
  { value: '活跃', label: '活跃' },
  { value: '未登场', label: '未登场' },
  { value: '外放退场', label: '外放退场' },
  { value: '已故', label: '已故' },
];

function makeRowId(prefix = 'char'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function pruneEmptyOpeningOverridesDraft(
  raw: OpeningInitialStateOverrides,
): OpeningInitialStateOverrides | undefined {
  const out: OpeningInitialStateOverrides = {};
  if (typeof raw.eraDate === 'string' && raw.eraDate.length > 0) {
    out.eraDate = raw.eraDate;
  }
  if (typeof raw.phase === 'number' && Number.isInteger(raw.phase) && raw.phase >= 1 && raw.phase <= 20) {
    out.phase = raw.phase;
  }
  if (raw.protagonist) {
    const prot: OpeningProtagonistOverride = {};
    if (typeof raw.protagonist.baseAge === 'number' && Number.isFinite(raw.protagonist.baseAge) && raw.protagonist.baseAge >= 0) {
      prot.baseAge = raw.protagonist.baseAge;
    }
    if (typeof raw.protagonist.age === 'number' && Number.isFinite(raw.protagonist.age) && raw.protagonist.age >= 0) {
      prot.age = raw.protagonist.age;
    }
    for (const key of ['rankTitle', 'health', 'currentFocus'] as const) {
      const val = raw.protagonist[key];
      if (typeof val === 'string' && val.length > 0) prot[key] = val;
    }
    if (raw.protagonist.meters) {
      const meters: Record<string, number> = {};
      for (const [k, v] of Object.entries(raw.protagonist.meters)) {
        if (k.trim() && typeof v === 'number' && Number.isFinite(v)) meters[k.trim()] = v;
      }
      if (Object.keys(meters).length > 0) prot.meters = meters;
    }
    if (Object.keys(prot).length > 0) out.protagonist = prot;
  }
  if (raw.characters) {
    const characters: Record<string, OpeningCharacterOverride> = {};
    for (const [name, ch] of Object.entries(raw.characters)) {
      if (!name.trim() || !ch) continue;
      const cleanCh: OpeningCharacterOverride = {};
      if (ch.status) cleanCh.status = ch.status;
      for (const key of ['role', 'attitude', 'delta', 'location', 'region'] as const) {
        const val = ch[key];
        if (typeof val === 'string' && val.length > 0) cleanCh[key] = val;
      }
      if (ch.metrics) {
        const metrics: Record<string, number> = {};
        for (const [k, v] of Object.entries(ch.metrics)) {
          if (k.trim() && typeof v === 'number' && Number.isFinite(v)) metrics[k.trim()] = v;
        }
        if (Object.keys(metrics).length > 0) cleanCh.metrics = metrics;
      }
      if (Object.keys(cleanCh).length > 0) characters[name] = cleanCh;
    }
    if (Object.keys(characters).length > 0) out.characters = characters;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export const WorldPackOpeningDrawer: React.FC<Props> = ({
  open,
  openingDraft,
  isNew,
  resetNonce = 0,
  saveNonce = 0,
  dirty,
  saving,
  canDelete,
  meta,
  initialState,
  entities,
  globalTextRules,
  previewWidgetSnapshot,
  colorMode,
  onPatch,
  onSave,
  onDiscard,
  onDelete,
  onClose,
}) => {
  const [narrowPane, setNarrowPane] = useState<'edit' | 'preview'>('edit');
  const [overrideExpanded, setOverrideExpanded] = useState(false);
  const [charRows, setCharRows] = useState<CharOverrideRow[]>([]);
  const openingIdentity = `${openingDraft?.id || ''}:${isNew ? 'new' : 'saved'}`;

  useEffect(() => {
    if (!open || !openingDraft) return;
    const chars = openingDraft.initialStateOverrides?.characters || {};
    setCharRows(
      Object.entries(chars).map(([name, override]) => ({
        ...structuredClone(override || {}),
        rowId: makeRowId(),
        name,
      })),
    );
    setOverrideExpanded(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, openingIdentity, resetNonce]);

  const prevDirtyRef = useRef(dirty);
  useEffect(() => {
    const wasDirty = prevDirtyRef.current;
    prevDirtyRef.current = dirty;
    if (!open || !openingDraft || !wasDirty || dirty) return;
    const chars = openingDraft.initialStateOverrides?.characters || {};
    setCharRows(
      Object.entries(chars).map(([name, override]) => ({
        ...structuredClone(override || {}),
        rowId: makeRowId(),
        name,
      })),
    );
  }, [open, openingDraft, dirty]);

  const prevSaveNonceRef = useRef(saveNonce);
  useEffect(() => {
    if (prevSaveNonceRef.current === saveNonce) return;
    prevSaveNonceRef.current = saveNonce;
    if (!open || !openingDraft) return;
    const chars = openingDraft.initialStateOverrides?.characters || {};
    setCharRows(
      Object.entries(chars).map(([name, override]) => ({
        ...structuredClone(override || {}),
        rowId: makeRowId(),
        name,
      })),
    );
  }, [open, openingDraft, saveNonce]);

  if (!open || !openingDraft) return null;

  const effectivePreview = resolveEffectiveOpeningPreview({
    meta,
    initialState,
    opening: openingDraft,
    allEntities: entities,
  });
  const previewProse = interpolateProtagonistPlaceholders(
    openingDraft.content,
    meta.protagonistName?.trim() || '主角',
  );

  const mergedDisplayRules = mergeTextRules(globalTextRules, undefined, meta.textRules);
  const overrides = openingDraft.initialStateOverrides || {};
  const protagonistOverride = overrides.protagonist || {};

  const overrideCount =
    (overrides.eraDate ? 1 : 0) +
    (overrides.phase !== undefined ? 1 : 0) +
    Object.keys(protagonistOverride).length +
    Object.keys(overrides.characters || {}).length;

  const patchOverrides = (mutator: (draft: OpeningInitialStateOverrides) => void) => {
    const draft = structuredClone(openingDraft.initialStateOverrides || {}) as OpeningInitialStateOverrides;
    mutator(draft);
    const clean = pruneEmptyOpeningOverridesDraft(draft);
    onPatch({ initialStateOverrides: clean });
  };

  const patchProtagonist = (mutator: (draft: OpeningProtagonistOverride) => void) => {
    patchOverrides((draft) => {
      const prot = draft.protagonist ? { ...draft.protagonist } : {};
      mutator(prot);
      if (Object.keys(prot).length > 0) draft.protagonist = prot;
      else delete draft.protagonist;
    });
  };

  const charNameCounts = new Map<string, number>();
  for (const row of charRows) {
    const name = row.name.trim();
    if (!name) continue;
    charNameCounts.set(name, (charNameCounts.get(name) || 0) + 1);
  }
  const duplicateCharNames = Array.from(charNameCounts.entries())
    .filter(([, count]) => count > 1)
    .map(([name]) => name);

  const buildCharactersFromRows = (rows: CharOverrideRow[]): Record<string, OpeningCharacterOverride> | undefined => {
    const out: Record<string, OpeningCharacterOverride> = {};
    for (const row of rows) {
      const name = row.name.trim();
      if (!name) continue;
      const { rowId: _rowId, name: _name, ...override } = row;
      out[name] = override;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  };

  const commitCharRows = (nextRows: CharOverrideRow[]) => {
    setCharRows(nextRows);
    const characters = buildCharactersFromRows(nextRows);
    patchOverrides((draft) => {
      if (characters) draft.characters = characters;
      else delete draft.characters;
    });
  };

  const updateCharRow = (rowId: string, patch: Partial<CharOverrideRow>) => {
    const nextRows = charRows.map((row) => (row.rowId === rowId ? { ...row, ...patch } : row));
    commitCharRows(nextRows);
  };

  const removeCharRow = (rowId: string) => {
    commitCharRows(charRows.filter((row) => row.rowId !== rowId));
  };

  const addCharRow = () => {
    commitCharRows([...charRows, { rowId: makeRowId(), name: '' }]);
  };

  const phaseOptions = Object.entries(meta.phaseNames || {})
    .map(([k, v]) => ({ num: Number(k), label: v }))
    .filter((item) => Number.isFinite(item.num))
    .sort((a, b) => a.num - b.num);
  if (
    overrides.phase !== undefined &&
    !phaseOptions.some((item) => item.num === overrides.phase)
  ) {
    phaseOptions.push({ num: overrides.phase, label: `阶段 ${overrides.phase}` });
  }

  const protagonistMeterKeys = Array.from(
    new Set([
      ...(meta.meters || []).map((m) => m.key),
      ...Object.keys(protagonistOverride.meters || {}),
    ]),
  );
  const protagonistMeterLabel = (key: string) =>
    meta.meters.find((m) => m.key === key)?.label || key;

  const charMetricKeysFor = (row: CharOverrideRow) =>
    Array.from(
      new Set([
        ...(meta.characterMetrics || []).map((m) => m.key),
        ...Object.keys(row.metrics || {}),
      ]),
    );
  const characterMetricLabel = (key: string) =>
    (meta.characterMetrics || []).find((m) => m.key === key)?.label || key;

  const numberInputValue = (raw: number | undefined) =>
    raw === undefined || Number.isNaN(raw) ? '' : String(raw);

  const parseNumberField = (raw: string): number | undefined => {
    if (!raw.trim()) return undefined;
    const num = Number(raw);
    return Number.isFinite(num) ? num : undefined;
  };

  const renderRestoreButton = (show: boolean, onClick: () => void) =>
    show ? (
      <button
        type="button"
        onClick={onClick}
        className="df-btn-ghost h-5 shrink-0 px-1.5 text-[10px]"
        style={{ color: 'var(--accent-primary)' }}
      >
        恢复默认
      </button>
    ) : null;

  return createPortal(
    <div
      className="fixed inset-0 z-[90] flex justify-end bg-black/50 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <aside
        data-testid="worldpack-opening-drawer"
        className="df-popover df-fade-in flex h-full w-full flex-col overflow-hidden rounded-none border-l sm:w-[min(920px,82vw)]"
        style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex shrink-0 items-center justify-between gap-2 border-b px-4 py-3 sm:px-5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex min-w-0 items-center gap-2">
            <h3 className="truncate text-sm font-semibold" style={{ color: 'var(--text-main)' }}>
              {isNew ? '新增开场白' : `编辑开场白 · ${openingDraft.title || '未命名'}`}
            </h3>
            <span className="shrink-0 whitespace-nowrap font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              {openingDraft.content.length} 字
            </span>
            {dirty && (
              <span
                className="df-pill h-5 shrink-0 whitespace-nowrap px-2 text-[10px] font-medium"
                style={{ background: 'rgba(245, 158, 11, 0.14)', color: 'var(--log-warn)' }}
              >
                未保存
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {!isNew && canDelete && (
              <button
                type="button"
                onClick={() => onDelete(openingDraft.id)}
                className="df-btn-ghost df-btn-ghost-danger h-8 px-2.5 text-xs"
                aria-label="删除开场白"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">删除</span>
              </button>
            )}
            {dirty && (
              <button
                type="button"
                disabled={saving}
                onClick={onDiscard}
                className="df-btn h-8 px-2.5 text-xs"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">放弃</span>
              </button>
            )}
            <button
              type="button"
              disabled={saving || !openingDraft.title.trim() || !openingDraft.content.trim()}
              onClick={onSave}
              className="df-btn-primary h-8 px-3.5 text-xs"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? '保存中…' : '保存开场白'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="df-btn-ghost h-8 w-8 p-0"
              aria-label="关闭开场白抽屉"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
          <div className="mx-auto max-w-5xl space-y-4 text-xs">
            {/* 实际开局状态预览卡（前端预览与后端建档 100% 同源） */}
            <section
              data-testid="opening-effective-preview"
              className="df-surface space-y-2 p-3.5"
              style={{
                borderColor: !effectivePreview.regionMatched ? 'rgba(245, 158, 11, 0.5)' : 'var(--border-subtle)',
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11.5px] font-semibold" style={{ color: 'var(--accent-primary)' }}>
                  实际开局状态预览（建档生效值）
                </span>
                <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                  {effectivePreview.effectiveEraDate || '未填纪年'} · 第 {effectivePreview.effectivePhase} 阶段
                  {effectivePreview.phaseName ? `（${effectivePreview.phaseName}）` : ''} · 主角 {effectivePreview.protagonistName}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5" style={{ background: 'var(--bg-panel)' }}>
                  <span style={{ color: 'var(--text-muted)' }}>
                    开局时间：<strong style={{ color: 'var(--text-main)' }}>{effectivePreview.effectiveEraDate || '未设置'}</strong>
                  </span>
                  <span
                    className="df-pill h-5 px-1.5 text-[10px]"
                    style={{
                      background: effectivePreview.eraDateSource === 'override' ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                      color: effectivePreview.eraDateSource === 'override' ? 'var(--accent-primary)' : 'var(--text-muted)',
                    }}
                  >
                    {effectivePreview.eraDateSource === 'override' ? '本开场覆盖' : '继承作品默认'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5" style={{ background: 'var(--bg-panel)' }}>
                  <span style={{ color: 'var(--text-muted)' }}>
                    开局阶段：<strong style={{ color: 'var(--text-main)' }}>第 {effectivePreview.effectivePhase} 阶段{effectivePreview.phaseName ? ` · ${effectivePreview.phaseName}` : ''}</strong>
                  </span>
                  <span
                    className="df-pill h-5 px-1.5 text-[10px]"
                    style={{
                      background: effectivePreview.phaseSource === 'override' ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                      color: effectivePreview.phaseSource === 'override' ? 'var(--accent-primary)' : 'var(--text-muted)',
                    }}
                  >
                    {effectivePreview.phaseSource === 'override' ? '本开场覆盖' : '继承作品默认'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5" style={{ background: 'var(--bg-panel)' }}>
                  <span style={{ color: 'var(--text-muted)' }}>
                    主角：<strong style={{ color: 'var(--text-main)' }}>{effectivePreview.protagonistName}</strong>
                    {' · '}{effectivePreview.resolvedState.protagonist.age} 岁
                  </span>
                  <span
                    className="df-pill h-5 px-1.5 text-[10px]"
                    style={{
                      background: effectivePreview.hasProtagonistOverride ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                      color: effectivePreview.hasProtagonistOverride ? 'var(--accent-primary)' : 'var(--text-muted)',
                    }}
                  >
                    {effectivePreview.hasProtagonistOverride ? '本开场覆盖' : '继承作品默认'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5" style={{ background: 'var(--bg-panel)' }}>
                  <span className="min-w-0 truncate" style={{ color: 'var(--text-muted)' }}>
                    初始人物覆盖：<strong style={{ color: 'var(--text-main)' }}>
                      {effectivePreview.overriddenCharacterNames.length > 0
                        ? effectivePreview.overriddenCharacterNames.join('、')
                        : '无'}
                    </strong>
                  </span>
                  <span
                    className="df-pill h-5 shrink-0 px-1.5 text-[10px]"
                    style={{
                      background: effectivePreview.overriddenCharacterNames.length > 0 ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                      color: effectivePreview.overriddenCharacterNames.length > 0 ? 'var(--accent-primary)' : 'var(--text-muted)',
                    }}
                  >
                    {effectivePreview.overriddenCharacterNames.length > 0 ? '本开场覆盖' : '继承作品默认'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5" style={{ background: 'var(--bg-panel)' }}>
                  <span style={{ color: 'var(--text-muted)' }}>
                    开局地点：<strong style={{ color: 'var(--text-main)' }}>{effectivePreview.effectiveLocation || '未设置'}</strong>
                  </span>
                  <span
                    className="df-pill h-5 px-1.5 text-[10px]"
                    style={{
                      background: effectivePreview.locationSource === 'override' ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                      color: effectivePreview.locationSource === 'override' ? 'var(--accent-primary)' : 'var(--text-muted)',
                    }}
                  >
                    {effectivePreview.locationSource === 'override' ? '本开场覆盖' : '继承作品默认'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5" style={{ background: 'var(--bg-panel)' }}>
                  <span style={{ color: 'var(--text-muted)' }}>
                    开局天气：<strong style={{ color: 'var(--text-main)' }}>{effectivePreview.effectiveWeather || '未设置'}</strong>
                  </span>
                  <span
                    className="df-pill h-5 px-1.5 text-[10px]"
                    style={{
                      background: effectivePreview.weatherSource === 'override' ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                      color: effectivePreview.weatherSource === 'override' ? 'var(--accent-primary)' : 'var(--text-muted)',
                    }}
                  >
                    {effectivePreview.weatherSource === 'override' ? '本开场覆盖' : '继承作品默认'}
                  </span>
                </div>
              </div>
              {effectivePreview.regionsEnabled && (
                <div
                  className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px]"
                  style={{
                    background: effectivePreview.regionMatched ? 'var(--accent-secondary-soft)' : 'rgba(245, 158, 11, 0.12)',
                    color: effectivePreview.regionMatched ? 'var(--accent-secondary)' : 'var(--log-warn)',
                  }}
                >
                  {effectivePreview.regionMatched ? (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      <span>已匹配所属大区：{effectivePreview.resolvedRegion}</span>
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span>多区隔离已开启，但当前开局地点暂未匹配任何大区名/别名（建议在地点名中含大区关键词）</span>
                    </>
                  )}
                </div>
              )}
            </section>

            {/* 窄屏编辑/预览切换 */}
            <div className="flex items-center justify-between lg:hidden">
              <div className="df-segmented text-xs">
                <button
                  type="button"
                  data-active={narrowPane === 'edit' ? 'true' : 'false'}
                  onClick={() => setNarrowPane('edit')}
                  className="df-segmented-item h-7 px-3 font-medium"
                  style={{ color: narrowPane === 'edit' ? 'var(--accent-primary)' : 'var(--text-muted)' }}
                >
                  编辑正文
                </button>
                <button
                  type="button"
                  data-active={narrowPane === 'preview' ? 'true' : 'false'}
                  onClick={() => setNarrowPane('preview')}
                  className="df-segmented-item h-7 px-3 font-medium"
                  style={{ color: narrowPane === 'preview' ? 'var(--accent-primary)' : 'var(--text-muted)' }}
                >
                  渲染预览
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div className={`space-y-3 ${narrowPane === 'preview' ? 'hidden lg:block' : ''}`}>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>开场白标题</span>
                  <input
                    value={openingDraft.title}
                    onChange={(e) => onPatch({ title: e.target.value })}
                    placeholder="开场白标题"
                    className="df-input h-8.5 w-full px-3 text-xs"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>开场简介</span>
                  <input
                    value={openingDraft.description}
                    onChange={(e) => onPatch({ description: e.target.value })}
                    placeholder="一句话引导简介"
                    className="df-input h-8.5 w-full px-3 text-xs"
                  />
                </label>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="space-y-1 rounded-lg p-2.5" style={{ background: 'var(--bg-elevated)' }}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium">覆盖开局地点（可选）</span>
                      {openingDraft.initialLocation?.trim() && (
                        <button
                          type="button"
                          onClick={() => onPatch({ initialLocation: undefined })}
                          className="df-btn-ghost h-5 px-1.5 text-[10px]"
                          style={{ color: 'var(--accent-primary)' }}
                        >
                          恢复默认
                        </button>
                      )}
                    </div>
                    <input
                      value={openingDraft.initialLocation || ''}
                      onChange={(e) => onPatch({ initialLocation: e.target.value || undefined })}
                      placeholder={`继承：${initialState.world.location || '未设置'}`}
                      className="df-input h-8 w-full px-2.5 text-xs"
                    />
                  </div>
                  <div className="space-y-1 rounded-lg p-2.5" style={{ background: 'var(--bg-elevated)' }}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium">覆盖开局天气（可选）</span>
                      {openingDraft.initialWeather?.trim() && (
                        <button
                          type="button"
                          onClick={() => onPatch({ initialWeather: undefined })}
                          className="df-btn-ghost h-5 px-1.5 text-[10px]"
                          style={{ color: 'var(--accent-primary)' }}
                        >
                          恢复默认
                        </button>
                      )}
                    </div>
                    <input
                      value={openingDraft.initialWeather || ''}
                      onChange={(e) => onPatch({ initialWeather: e.target.value || undefined })}
                      placeholder={`继承：${initialState.world.weather || '未设置'}`}
                      className="df-input h-8 w-full px-2.5 text-xs"
                    />
                  </div>
                </div>

                {/* 默认折叠：自定义本开局状态（可选） */}
                <section
                  className="overflow-hidden rounded-xl border"
                  style={{ borderColor: 'var(--border-subtle)' }}
                  data-testid="opening-state-overrides-section"
                >
                  <button
                    type="button"
                    onClick={() => setOverrideExpanded((value) => !value)}
                    aria-expanded={overrideExpanded}
                    className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-left"
                    style={{ background: 'var(--bg-elevated)' }}
                  >
                    <span className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--text-main)' }}>
                      {overrideExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                      <span>自定义本开局状态（可选）</span>
                    </span>
                    <span className="text-[10.5px]" style={{ color: overrideCount > 0 ? 'var(--accent-primary)' : 'var(--text-muted)' }}>
                      {overrideCount > 0 ? `已覆盖 ${overrideCount} 项` : '未覆盖（全部继承）'}
                    </span>
                  </button>
                  {overrideExpanded && (
                    <div className="space-y-3 border-t p-3" style={{ borderColor: 'var(--border-subtle)' }}>
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <div className="space-y-1 rounded-lg p-2.5" style={{ background: 'var(--bg-panel)' }}>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-medium">开局时间</span>
                            {renderRestoreButton(Boolean(overrides.eraDate), () =>
                              patchOverrides((draft) => {
                                delete draft.eraDate;
                              }),
                            )}
                          </div>
                          <input
                            value={overrides.eraDate || ''}
                            onChange={(e) =>
                              patchOverrides((draft) => {
                                if (e.target.value.length > 0) draft.eraDate = e.target.value;
                                else delete draft.eraDate;
                              })
                            }
                            placeholder={`继承：${initialState.world.eraDate || '未设置'}`}
                            className="df-input h-8 w-full px-2.5 text-xs"
                          />
                        </div>
                        <div className="space-y-1 rounded-lg p-2.5" style={{ background: 'var(--bg-panel)' }}>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-medium">开局阶段</span>
                            {renderRestoreButton(overrides.phase !== undefined, () =>
                              patchOverrides((draft) => {
                                delete draft.phase;
                              }),
                            )}
                          </div>
                          <DfSelect
                            value={overrides.phase !== undefined ? String(overrides.phase) : ''}
                            onChange={(value) =>
                              patchOverrides((draft) => {
                                if (value === '') delete draft.phase;
                                else {
                                  const num = Number(value);
                                  if (Number.isInteger(num) && num >= 1 && num <= 20) draft.phase = num;
                                }
                              })
                            }
                            size="sm"
                            className="w-full"
                            options={[
                              {
                                value: '',
                                label: `继承：第 ${initialState.world.phase} 阶段${initialState.world.phaseName ? ` · ${initialState.world.phaseName}` : ''}`,
                              },
                              ...phaseOptions.map((item) => ({
                                value: String(item.num),
                                label: `第 ${item.num} 阶段 · ${item.label}`,
                              })),
                            ]}
                          />
                        </div>
                      </div>

                      {/* 主角覆盖 */}
                      <div className="space-y-2 rounded-lg p-2.5" style={{ background: 'var(--bg-panel)' }}>
                        <div className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                          主角初始状态覆盖
                        </div>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                          <div className="flex flex-col gap-1">
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>基准年龄</span>
                              {renderRestoreButton(protagonistOverride.baseAge !== undefined, () =>
                                patchProtagonist((p) => {
                                  delete p.baseAge;
                                }),
                              )}
                            </div>
                            <input
                              type="number"
                              min={0}
                              value={numberInputValue(protagonistOverride.baseAge)}
                              onChange={(e) => {
                                const num = parseNumberField(e.target.value);
                                patchProtagonist((p) => {
                                  if (num !== undefined && num >= 0) p.baseAge = num;
                                  else delete p.baseAge;
                                });
                              }}
                              placeholder={`继承：${initialState.protagonist.baseAge}`}
                              className="df-input h-7 w-full px-2 text-[11px]"
                            />
                          </div>
                          <div className="flex flex-col gap-1">
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>当前年龄</span>
                              {renderRestoreButton(protagonistOverride.age !== undefined, () =>
                                patchProtagonist((p) => {
                                  delete p.age;
                                }),
                              )}
                            </div>
                            <input
                              type="number"
                              min={0}
                              value={numberInputValue(protagonistOverride.age)}
                              onChange={(e) => {
                                const num = parseNumberField(e.target.value);
                                patchProtagonist((p) => {
                                  if (num !== undefined && num >= 0) p.age = num;
                                  else delete p.age;
                                });
                              }}
                              placeholder={`继承：${initialState.protagonist.age}`}
                              className="df-input h-7 w-full px-2 text-[11px]"
                            />
                          </div>
                          <div className="flex flex-col gap-1">
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>头衔</span>
                              {renderRestoreButton(protagonistOverride.rankTitle !== undefined, () =>
                                patchProtagonist((p) => {
                                  delete p.rankTitle;
                                }),
                              )}
                            </div>
                            <input
                              value={protagonistOverride.rankTitle || ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                patchProtagonist((p) => {
                                  if (val.length > 0) p.rankTitle = val;
                                  else delete p.rankTitle;
                                });
                              }}
                              placeholder={`继承：${initialState.protagonist.rankTitle || '无'}`}
                              className="df-input h-7 w-full px-2 text-[11px]"
                            />
                          </div>
                          <div className="flex flex-col gap-1">
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>身体 / 精神状态</span>
                              {renderRestoreButton(protagonistOverride.health !== undefined, () =>
                                patchProtagonist((p) => {
                                  delete p.health;
                                }),
                              )}
                            </div>
                            <input
                              value={protagonistOverride.health || ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                patchProtagonist((p) => {
                                  if (val.length > 0) p.health = val;
                                  else delete p.health;
                                });
                              }}
                              placeholder={`继承：${initialState.protagonist.health || '无'}`}
                              className="df-input h-7 w-full px-2 text-[11px]"
                            />
                          </div>
                          <div className="col-span-2 flex flex-col gap-1">
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>当前重心</span>
                              {renderRestoreButton(protagonistOverride.currentFocus !== undefined, () =>
                                patchProtagonist((p) => {
                                  delete p.currentFocus;
                                }),
                              )}
                            </div>
                            <input
                              value={protagonistOverride.currentFocus || ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                patchProtagonist((p) => {
                                  if (val.length > 0) p.currentFocus = val;
                                  else delete p.currentFocus;
                                });
                              }}
                              placeholder={`继承：${initialState.protagonist.currentFocus || '无'}`}
                              className="df-input h-7 w-full px-2 text-[11px]"
                            />
                          </div>
                        </div>
                        {protagonistMeterKeys.length > 0 && (
                          <div className="space-y-1.5 border-t pt-2" style={{ borderColor: 'var(--border-subtle)' }}>
                            <div className="text-[10.5px] font-medium" style={{ color: 'var(--text-muted)' }}>
                              主角初始数值覆盖
                            </div>
                            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                              {protagonistMeterKeys.map((key) => {
                                const setVal = protagonistOverride.meters?.[key];
                                const inheritVal = initialState.protagonist.meters?.[key];
                                return (
                                  <div key={key} className="flex flex-col gap-1">
                                    <div className="flex items-center justify-between gap-1">
                                      <span className="truncate text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                                        {protagonistMeterLabel(key)}
                                      </span>
                                      {renderRestoreButton(setVal !== undefined, () =>
                                        patchProtagonist((p) => {
                                          if (!p.meters) return;
                                          const next = { ...p.meters };
                                          delete next[key];
                                          if (Object.keys(next).length > 0) p.meters = next;
                                          else delete p.meters;
                                        }),
                                      )}
                                    </div>
                                    <input
                                      type="number"
                                      step="any"
                                      value={numberInputValue(setVal)}
                                      onChange={(e) => {
                                        const num = parseNumberField(e.target.value);
                                        patchProtagonist((p) => {
                                          const next = { ...(p.meters || {}) };
                                          if (num !== undefined) next[key] = num;
                                          else delete next[key];
                                          if (Object.keys(next).length > 0) p.meters = next;
                                          else delete p.meters;
                                        });
                                      }}
                                      placeholder={`继承：${inheritVal ?? 0}`}
                                      className="df-input h-7 w-full px-2 text-[11px]"
                                    />
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* 指定初始人物覆盖 */}
                      <div className="space-y-2 rounded-lg p-2.5" style={{ background: 'var(--bg-panel)' }}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                            指定初始人物状态覆盖
                          </span>
                          <button
                            type="button"
                            onClick={addCharRow}
                            className="df-btn h-6 gap-1 px-2 text-[10.5px]"
                          >
                            <Plus className="h-3 w-3" />
                            <span>添加人物覆盖</span>
                          </button>
                        </div>
                        {charRows.length === 0 ? (
                          <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                            尚未覆盖任何人物；已有角色只覆盖你填写的字段，其余沿用默认；未建立词条的角色会按默认人物状态初始化。
                          </div>
                        ) : (
                          <div className="space-y-2">
                            {charRows.map((row) => (
                              <div
                                key={row.rowId}
                                className="space-y-2 rounded-lg border p-2.5"
                                style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
                              >
                                <div className="flex flex-wrap items-center gap-2">
                                  <input
                                    value={row.name}
                                    onChange={(e) => updateCharRow(row.rowId, { name: e.target.value })}
                                    placeholder="角色名（如：林知夏）"
                                    className="df-input h-7 min-w-[120px] flex-1 px-2 text-[11px]"
                                  />
                                  <div className="w-36">
                                    <DfSelect
                                      value={row.status || ''}
                                      onChange={(value) => {
                                        updateCharRow(row.rowId, {
                                          status: value ? (value as LifeStatus) : undefined,
                                        });
                                      }}
                                      size="xs"
                                      className="w-full"
                                      options={LIFE_STATUS_OPTIONS.map((opt) => ({
                                        value: opt.value,
                                        label: opt.label,
                                      }))}
                                    />
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => removeCharRow(row.rowId)}
                                    className="df-btn-ghost df-btn-ghost-danger h-7 w-7 p-0"
                                    title="移除该人物覆盖"
                                    aria-label="移除该人物覆盖"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                  <div className="flex flex-col gap-0.5">
                                    <div className="flex items-center justify-between gap-1">
                                      <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>初始态度</span>
                                      {renderRestoreButton(row.attitude !== undefined, () => updateCharRow(row.rowId, { attitude: undefined }))}
                                    </div>
                                    <input
                                      value={row.attitude || ''}
                                      onChange={(e) => updateCharRow(row.rowId, { attitude: e.target.value || undefined })}
                                      placeholder="留空继承默认"
                                      className="df-input h-7 w-full px-2 text-[11px]"
                                    />
                                  </div>
                                  <div className="flex flex-col gap-0.5">
                                    <div className="flex items-center justify-between gap-1">
                                      <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>初始位置</span>
                                      {renderRestoreButton(row.location !== undefined, () => updateCharRow(row.rowId, { location: undefined }))}
                                    </div>
                                    <input
                                      value={row.location || ''}
                                      onChange={(e) => updateCharRow(row.rowId, { location: e.target.value || undefined })}
                                      placeholder="留空继承默认"
                                      className="df-input h-7 w-full px-2 text-[11px]"
                                    />
                                  </div>
                                </div>
                                {charMetricKeysFor(row).length > 0 && (
                                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                                    {charMetricKeysFor(row).map((key) => {
                                      const setVal = row.metrics?.[key];
                                      return (
                                        <div key={key} className="flex flex-col gap-0.5">
                                          <div className="flex items-center justify-between gap-1">
                                            <span className="truncate text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                                              {characterMetricLabel(key)}
                                            </span>
                                            {renderRestoreButton(setVal !== undefined, () => {
                                              const nextMetrics = { ...(row.metrics || {}) };
                                              delete nextMetrics[key];
                                              updateCharRow(row.rowId, {
                                                metrics: Object.keys(nextMetrics).length > 0 ? nextMetrics : undefined,
                                              });
                                            })}
                                          </div>
                                          <input
                                            type="number"
                                            step="any"
                                            value={numberInputValue(setVal)}
                                            onChange={(e) => {
                                              const num = parseNumberField(e.target.value);
                                              const nextMetrics = { ...(row.metrics || {}) };
                                              if (num !== undefined) nextMetrics[key] = num;
                                              else delete nextMetrics[key];
                                              updateCharRow(row.rowId, {
                                                metrics: Object.keys(nextMetrics).length > 0 ? nextMetrics : undefined,
                                              });
                                            }}
                                            placeholder="继承默认"
                                            className="df-input h-7 w-full px-2 text-[11px]"
                                          />
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                        {duplicateCharNames.length > 0 && (
                          <div className="text-[10.5px]" style={{ color: 'var(--accent-danger)' }}>
                            人物覆盖中存在重复角色名：{duplicateCharNames.join('、')}（同名行以最后填写的一行为准，请改为不同名称）。
                          </div>
                        )}
                      </div>

                      <p className="text-[10px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                        仅覆盖当前开场白建档与第 0 回切换时的初始状态，不修改作品默认初始状态，也不触碰任何既有存档。
                      </p>
                    </div>
                  )}
                </section>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>开篇正文</span>
                  <textarea
                    rows={15}
                    value={openingDraft.content}
                    onChange={(e) => onPatch({ content: e.target.value })}
                    placeholder="书写开篇序幕正文……"
                    className="df-input min-h-[260px] w-full resize-y p-3 font-sans text-xs leading-relaxed"
                  />
                </label>
              </div>

              <div className={`df-surface flex flex-col overflow-hidden p-4 ${narrowPane === 'edit' ? 'hidden lg:flex' : ''}`}>
                <div className="mb-2 flex items-center justify-between border-b pb-2" style={{ borderColor: 'var(--border-subtle)' }}>
                  <span className="text-[11.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                    实时阅读排版效果预览
                  </span>
                  <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    已叠加全局与本作品正则
                  </span>
                </div>
                <div className="min-h-[260px] flex-1 overflow-y-auto">
                  <ProseRenderer
                    prose={previewProse}
                    explicitSkills={meta.explicitSkills}
                    textRules={mergedDisplayRules}
                    uiExtensions={meta.uiExtensions}
                    widgetSnapshotBase={previewWidgetSnapshot || undefined}
                    colorMode={colorMode}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </aside>
    </div>,
    document.body,
  );
};
