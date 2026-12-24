import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Copy,
  Pencil,
  Plus,
  Trash2,
  User,
  ArrowUp,
  ArrowDown,
} from 'lucide-react';
import { resolveEffectiveOpeningPreview } from '../../shared/opening-state.js';
import { scanProtagonistRenameReferences } from '../../shared/protagonist-rename.js';
import type {
  LiveWorldState,
  WorldPackMeta,
  WorldPackOpening,
  WorldPackScenario,
} from '../../shared/types.js';
import type { WorldPackDetailPayload } from '../api.js';
import { DfSelect } from './DfSelect.js';
import { WorldPackInitialStateEditor } from './WorldPackInitialStateEditor.js';
import { useDragReorder } from './useDragReorder.js';

export interface ScenarioDraft {
  title: string;
  description: string;
}

export interface NewScenarioPayload {
  title: string;
  description?: string;
  initialState: LiveWorldState;
  firstOpening: {
    title: string;
    description?: string;
    content: string;
  };
}

export interface CloneScenarioPayload {
  title: string;
  description?: string;
  copyOpenings: boolean;
  firstOpening?: {
    title: string;
    description?: string;
    content: string;
  };
}

interface Props {
  detail: WorldPackDetailPayload;
  metaDraft: WorldPackMeta;
  onMetaChange: (next: WorldPackMeta) => void;
  activeScenarioId: string;
  scenarioDraft: ScenarioDraft;
  onScenarioDraftChange: (next: ScenarioDraft) => void;
  scenarioDirty: boolean;
  onSelectScenario: (scenarioId: string) => void;
  onCreateScenario: (payload: NewScenarioPayload) => Promise<boolean>;
  onCloneScenario: (scenarioId: string, payload: CloneScenarioPayload) => Promise<boolean>;
  onDeleteScenario: (scenarioId: string) => void;
  onReorderScenarios: (orderedIds: string[]) => void;
  expandInitialStateNonce?: number;
  initialStateDraft: LiveWorldState;
  onInitialStateChange: (next: LiveWorldState) => void;
  initialStateDirty: boolean;
  onOpenOpeningDrawer: (opening: WorldPackOpening) => void;
  onCreateNewOpening: () => void;
  openingOrderIds?: string[];
  openingOrderDirty?: boolean;
  onReorderOpenings: (orderedIds: string[]) => void;
  onDeleteOpening: (openingId: string) => void;
}

export const WorldPackOpeningPanel: React.FC<Props> = ({
  detail,
  metaDraft,
  onMetaChange,
  activeScenarioId,
  scenarioDraft,
  onScenarioDraftChange,
  scenarioDirty,
  onSelectScenario,
  onCreateScenario,
  onCloneScenario,
  onDeleteScenario,
  onReorderScenarios,
  expandInitialStateNonce = 0,
  initialStateDraft,
  onInitialStateChange,
  initialStateDirty,
  onOpenOpeningDrawer,
  onCreateNewOpening,
  openingOrderIds,
  openingOrderDirty = false,
  onReorderOpenings,
  onDeleteOpening,
}) => {
  const [initialExpanded, setInitialExpanded] = useState(false);
  const [scenarioSettingsOpen, setScenarioSettingsOpen] = useState(false);
  const [creatingScenario, setCreatingScenario] = useState(false);
  const [submittingScenario, setSubmittingScenario] = useState(false);
  const [newScenarioTitle, setNewScenarioTitle] = useState('');
  const [newScenarioDescription, setNewScenarioDescription] = useState('');
  const [copyCurrentScenario, setCopyCurrentScenario] = useState(true);

  React.useEffect(() => {
    if (expandInitialStateNonce > 0) setInitialExpanded(true);
  }, [expandInitialStateNonce]);

  const scenarios = detail.scenarios;
  const activeScenario = scenarios.find((sc) => sc.id === activeScenarioId) || scenarios[0] || null;
  const multiScenario = scenarios.length > 1;

  const scenarioOpenings = useMemo(
    () => detail.openings.filter((opening) => opening.scenarioId === activeScenario?.id),
    [detail.openings, activeScenario?.id],
  );

  const orderedOpenings = useMemo(() => {
    if (!openingOrderIds) return scenarioOpenings;
    const byId = new Map(scenarioOpenings.map((opening) => [opening.id, opening]));
    const ordered = openingOrderIds
      .map((id) => byId.get(id))
      .filter((opening): opening is WorldPackOpening => Boolean(opening));
    for (const opening of scenarioOpenings) {
      if (!ordered.some((item) => item.id === opening.id)) ordered.push(opening);
    }
    return ordered;
  }, [scenarioOpenings, openingOrderIds]);

  const openingDrag = useDragReorder<WorldPackOpening>({
    items: orderedOpenings,
    getId: (opening) => opening.id,
    getLabel: (opening) => `拖拽排序开场白：${opening.title}`,
    onReorder: (draggedId, targetId, position) => {
      const ids = orderedOpenings.map((opening) => opening.id);
      const from = ids.indexOf(draggedId);
      if (from < 0) return;
      const [moved] = ids.splice(from, 1);
      const targetIdx = ids.indexOf(targetId);
      if (targetIdx < 0) return;
      ids.splice(position === 'before' ? targetIdx : targetIdx + 1, 0, moved);
      const scenarioSet = new Set(ids);
      const baseOrder = openingOrderIds && openingOrderIds.length > 0
        ? openingOrderIds
        : detail.openings.map((o) => o.id);
      const merged: string[] = [];
      let cursor = 0;
      for (const existingId of baseOrder) {
        if (scenarioSet.has(existingId)) {
          if (cursor < ids.length) merged.push(ids[cursor++]);
        } else if (detail.openings.some((o) => o.id === existingId)) {
          merged.push(existingId);
        }
      }
      while (cursor < ids.length) merged.push(ids[cursor++]);
      for (const o of detail.openings) {
        if (!merged.includes(o.id)) merged.push(o.id);
      }
      onReorderOpenings(merged);
    },
  });

  const initialSummary = `${initialStateDraft.world.eraDate || '未填纪年'} · ${
    initialStateDraft.world.location || '未填地点'
  } · 初始人物 ${Object.keys(initialStateDraft.characters || {}).length} 人`;

  const oldName = detail.meta.protagonistName.trim();
  const nextName = metaDraft.protagonistName.trim();
  const renameImpact = useMemo(() => {
    if (!oldName || !nextName || oldName === nextName) return null;
    const previewScenarios: WorldPackScenario[] = scenarios.map((sc) =>
      sc.id === activeScenario?.id ? { ...sc, initialState: initialStateDraft } : sc,
    );
    return scanProtagonistRenameReferences({
      meta: metaDraft,
      scenarios: previewScenarios,
      entities: detail.entities,
      relations: detail.relations,
      openings: detail.openings,
      from: oldName,
      to: nextName,
    });
  }, [oldName, nextName, metaDraft, scenarios, activeScenario?.id, initialStateDraft, detail.entities, detail.relations, detail.openings]);

  const buildCleanScenarioInitialState = (): LiveWorldState => {
    const base = structuredClone(initialStateDraft);
    const defaultMeters: Record<string, number> = {};
    for (const m of metaDraft.meters || []) {
      if (typeof m.defaultValue === 'number' && Number.isFinite(m.defaultValue)) {
        defaultMeters[m.key] = m.defaultValue;
      } else {
        defaultMeters[m.key] = Math.max(0, m.min ?? 0);
      }
    }
    const firstPhaseKey = Object.keys(metaDraft.phaseNames || {})
      .map((k) => Number(k))
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 20)
      .sort((a, b) => a - b)[0] ?? 1;
    const firstPhaseName = metaDraft.phaseNames?.[firstPhaseKey] || '';
    return {
      world: {
        phase: firstPhaseKey,
        phaseName: firstPhaseName,
        scriptState: '',
        eraDate: base.world.eraDate || '开局之日',
        elapsedDays: 0,
        elapsedYears: 0,
        location: base.world.location || '待定地点',
        ...(base.world.region ? { region: base.world.region } : {}),
        weather: base.world.weather || '晴',
      },
      protagonist: {
        name: metaDraft.protagonistName || base.protagonist.name || '主角',
        baseAge: base.protagonist.baseAge ?? 20,
        age: base.protagonist.baseAge ?? 20,
        meters: defaultMeters,
        currentFocus: '',
      },
      characters: {},
      worldEntities: {},
      buckets: {},
      modules: {},
      openLoops: [],
      tombstones: [],
      historyDeviations: [],
      epistemicFacts: [],
      directiveStates: {},
    };
  };

  const submitCreateScenario = async () => {
    const title = newScenarioTitle.trim();
    if (!title || !activeScenario || submittingScenario) return;
    const description = newScenarioDescription.trim() || undefined;
    setSubmittingScenario(true);
    try {
      const ok = copyCurrentScenario
        ? await onCloneScenario(activeScenario.id, {
            title,
            ...(description ? { description } : {}),
            copyOpenings: true,
          })
        : await onCreateScenario({
            title,
            ...(description ? { description } : {}),
            initialState: buildCleanScenarioInitialState(),
            firstOpening: {
              title: '序章',
              description: '新场景的开局序幕',
              content: '〔时空 · 地点 · 天气〕\n在这里书写该场景的开篇序幕正文……',
            },
          });
      if (ok) {
        setCreatingScenario(false);
        setNewScenarioTitle('');
        setNewScenarioDescription('');
      }
    } finally {
      setSubmittingScenario(false);
    }
  };

  const renderScenarioCard = (scenario: WorldPackScenario, index: number) => {
    const active = scenario.id === activeScenario?.id;
    const openingsCount = detail.openings.filter((o) => o.scenarioId === scenario.id).length;
    return (
      <div
        key={scenario.id}
        className="df-surface flex min-w-[180px] flex-1 flex-col gap-1 rounded-xl border p-2.5"
        style={{
          borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)',
          background: active ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
        }}
      >
        <button
          type="button"
          onClick={() => onSelectScenario(scenario.id)}
          className="min-w-0 text-left"
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 truncate text-xs font-semibold" style={{ color: 'var(--text-main)' }}>
              {scenario.title}
            </span>
            {active && (
              <span
                className="df-pill h-4 px-1.5 text-[10px]"
                style={{ background: 'var(--accent-primary)', color: 'var(--bg-page)' }}
              >
                当前
              </span>
            )}
          </div>
          <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
            {openingsCount} 条开场白 · 第 {scenario.initialState.world.phase} 阶段
          </div>
        </button>
        <div className="mt-1 flex items-center gap-1">
          <button
            type="button"
            className="df-btn-ghost h-6 w-6 p-0"
            title="上移场景"
            aria-label={`上移场景 ${scenario.title}`}
            disabled={index === 0}
            onClick={() => {
              const ids = scenarios.map((s) => s.id);
              const [moved] = ids.splice(index, 1);
              ids.splice(index - 1, 0, moved);
              onReorderScenarios(ids);
            }}
          >
            <ArrowUp className="h-3 w-3" />
          </button>
          <button
            type="button"
            className="df-btn-ghost h-6 w-6 p-0"
            title="下移场景"
            aria-label={`下移场景 ${scenario.title}`}
            disabled={index === scenarios.length - 1}
            onClick={() => {
              const ids = scenarios.map((s) => s.id);
              const [moved] = ids.splice(index, 1);
              ids.splice(index + 1, 0, moved);
              onReorderScenarios(ids);
            }}
          >
            <ArrowDown className="h-3 w-3" />
          </button>
          <button
            type="button"
            className="df-btn-ghost h-6 w-6 p-0"
            title="复制场景"
            aria-label={`复制场景 ${scenario.title}`}
            onClick={() =>
              onCloneScenario(scenario.id, {
                title: `${scenario.title} 副本`,
                description: scenario.description,
                copyOpenings: true,
              })
            }
          >
            <Copy className="h-3 w-3" />
          </button>
          {scenarios.length > 1 && (
            <button
              type="button"
              className="df-btn-ghost df-btn-ghost-danger h-6 w-6 p-0"
              title="删除场景"
              aria-label={`删除场景 ${scenario.title}`}
              onClick={() => onDeleteScenario(scenario.id)}
            >
              <Trash2 className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="flex-1 overflow-y-auto p-3 sm:p-6" data-testid="worldpack-opening-panel">
      <div className="mx-auto max-w-5xl space-y-5 text-xs sm:space-y-6">
        {/* 1. 主角模式与默认主角设定 */}
        <section className="df-card space-y-3 p-4 sm:p-5">
          <div className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
            <User className="h-4 w-4" />
            <span>主角设定</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                主角模式（仅作用于未来新建存档）
              </span>
              <div data-testid="protagonist-mode-select" className="w-full">
                <DfSelect
                  value={metaDraft.protagonistMode}
                  onChange={(value) =>
                    onMetaChange({
                      ...metaDraft,
                      protagonistMode: value === 'fixed' ? 'fixed' : 'customizable',
                    })
                  }
                  size="sm"
                  className="w-full"
                  options={[
                    { value: 'fixed', label: '固定主角（新建存档不可改名或选面具）' },
                    { value: 'customizable', label: '开放自定（可选默认、改名、面具或自定义）' },
                  ]}
                />
              </div>
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="flex items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                <span>默认主角姓名（用于人称替换、视角定位与初始状态同步）</span>
                <span className="text-[10px] opacity-80">新建存档默认主角名</span>
              </span>
              <input
                value={metaDraft.protagonistName}
                onChange={(event) => onMetaChange({ ...metaDraft, protagonistName: event.target.value })}
                placeholder="主角名（必填）"
                className="df-input w-full px-3 py-1.5 text-xs"
              />
            </label>
          </div>
          <label className="flex flex-col gap-1.5">
            <span className="flex items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              <span>默认主角设定（留空则仅输出姓名与简洁提示）</span>
              <span className="text-[10px] opacity-80">支持 {'{{user}}'} / {'{{protagonist}}'} 占位符</span>
            </span>
            <textarea
              data-testid="default-protagonist-profile"
              value={metaDraft.defaultProtagonistProfile || ''}
              onChange={(event) => onMetaChange({ ...metaDraft, defaultProtagonistProfile: event.target.value })}
              maxLength={8000}
              placeholder="填写默认主角的身份、性格、过往或能力边界；可用 {{user}} 代表当前主角"
              rows={5}
              className="df-input w-full px-3 py-2 text-xs leading-relaxed"
            />
          </label>
          {renameImpact && (
            <div
              className="rounded-xl border px-3 py-2 text-[11px] leading-relaxed"
              style={{
                borderColor: 'rgba(245, 158, 11, 0.4)',
                background: 'rgba(245, 158, 11, 0.1)',
                color: 'var(--log-warn)',
              }}
            >
              <div className="font-medium">
                将主角名由「{oldName}」改为「{nextName}」：保存时会再次确认改名影响。
              </div>
              <div className="mt-1" style={{ color: 'var(--text-secondary)' }}>
                自动同步：{renameImpact.structural.length > 0 ? renameImpact.structural.join('、') : '初始状态无结构化引用'}
              </div>
              {renameImpact.literal.length > 0 && (
                <div className="mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                  仍需手动核对：{renameImpact.literal.slice(0, 4).join('、')}
                  {renameImpact.literal.length > 4 ? ` 等 ${renameImpact.literal.length} 处` : ''}
                </div>
              )}
            </div>
          )}
        </section>

        {/* 2. 开局场景（单场景无感 / 多场景管理） */}
        <section className="df-card space-y-3 p-4 sm:p-5" data-testid="worldpack-scenario-section">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
                开局场景（{scenarios.length}）
              </div>
              <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                每个场景持有独立完整的历史状态；共享设定改一次全部场景生效
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!multiScenario && (
                <button
                  type="button"
                  className="df-btn-ghost h-8 gap-1 px-3 text-xs"
                  onClick={() => setScenarioSettingsOpen((v) => !v)}
                >
                  {scenarioSettingsOpen ? '收起场景设置' : '场景设置'}
                </button>
              )}
              <button
                type="button"
                data-testid="add-scenario-btn"
                className="df-btn-primary h-8 gap-1 px-3 text-xs"
                onClick={() => setCreatingScenario((v) => !v)}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{multiScenario ? '新增场景' : '新增独立场景（可复制当前）'}</span>
              </button>
            </div>
          </div>

          {multiScenario && (
            <div className="flex flex-wrap gap-2" data-testid="worldpack-scenario-cards">
              {scenarios.map((sc, idx) => renderScenarioCard(sc, idx))}
            </div>
          )}

          {creatingScenario && (
            <div
              className="space-y-2 rounded-xl border p-3"
              style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-page)' }}
            >
              <div className="text-xs font-semibold">新增独立开局场景</div>
              <div className="grid gap-2 sm:grid-cols-2">
                <input
                  value={newScenarioTitle}
                  onChange={(e) => setNewScenarioTitle(e.target.value)}
                  placeholder="场景标题（如：后期分堂立足期）"
                  className="df-input w-full px-3 py-1.5 text-xs"
                />
                <input
                  value={newScenarioDescription}
                  onChange={(e) => setNewScenarioDescription(e.target.value)}
                  placeholder="场景简介（可选）"
                  className="df-input w-full px-3 py-1.5 text-xs"
                />
              </div>
              <label className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                <input
                  type="checkbox"
                  checked={copyCurrentScenario}
                  onChange={(e) => setCopyCurrentScenario(e.target.checked)}
                />
                复制当前场景的初始状态与开场白（取消则新建独立空场景 + 默认序幕）
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="df-btn-primary h-8 px-3 text-xs"
                  disabled={!newScenarioTitle.trim() || submittingScenario}
                  onClick={() => void submitCreateScenario()}
                >
                  {submittingScenario ? '创建中…' : '创建场景'}
                </button>
                <button
                  type="button"
                  className="df-btn-ghost h-8 px-3 text-xs"
                  disabled={submittingScenario}
                  onClick={() => setCreatingScenario(false)}
                >
                  取消
                </button>
              </div>
            </div>
          )}

          {(multiScenario || scenarioSettingsOpen) && activeScenario && (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5">
                <span className="flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  当前场景标题
                  {scenarioDirty && (
                    <span
                      className="df-pill h-4 px-1.5 text-[10px] font-medium"
                      style={{ background: 'rgba(245, 158, 11, 0.14)', color: 'var(--log-warn)' }}
                    >
                      未保存
                    </span>
                  )}
                </span>
                <input
                  value={scenarioDraft.title}
                  onChange={(e) => onScenarioDraftChange({ ...scenarioDraft, title: e.target.value })}
                  placeholder="场景标题（必填）"
                  className="df-input w-full px-3 py-1.5 text-xs"
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  当前场景简介
                </span>
                <input
                  value={scenarioDraft.description}
                  onChange={(e) => onScenarioDraftChange({ ...scenarioDraft, description: e.target.value })}
                  placeholder="场景简介（可选）"
                  className="df-input w-full px-3 py-1.5 text-xs"
                />
              </label>
            </div>
          )}
        </section>

        {/* 3. 当前场景初始状态（折叠） */}
        <section className="df-card space-y-4 p-4 sm:p-5">
          <div className="overflow-hidden rounded-xl border" style={{ borderColor: 'var(--border-subtle)' }}>
            <button
              type="button"
              onClick={() => setInitialExpanded((value) => !value)}
              aria-expanded={initialExpanded}
              className="flex w-full flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-left"
              style={{ background: 'var(--bg-elevated)' }}
            >
              <span className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--text-main)' }}>
                {initialExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                <span>{activeScenario ? `「${scenarioDraft.title || activeScenario.title}」初始状态` : '场景初始状态'}</span>
                {initialStateDirty && (
                  <span
                    className="df-pill h-4.5 px-1.5 text-[10px] font-medium"
                    style={{ background: 'rgba(245, 158, 11, 0.14)', color: 'var(--log-warn)' }}
                  >
                    未保存
                  </span>
                )}
              </span>
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {initialSummary}
              </span>
            </button>
            {initialExpanded && (
              <div className="space-y-4 border-t p-3.5 sm:p-4" style={{ borderColor: 'var(--border-subtle)' }}>
                <WorldPackInitialStateEditor value={initialStateDraft} meta={metaDraft} onChange={onInitialStateChange} />
              </div>
            )}
          </div>
        </section>

        {/* 4. 当前场景开场白列表 */}
        <section className="df-card space-y-4 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-sm font-bold" style={{ color: 'var(--accent-primary)' }}>
                开场白（{scenarioOpenings.length}）
              </div>
              <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {activeScenario
                  ? `属于场景「${scenarioDraft.title || activeScenario.title}」；可局部指定首幕落点与天气，其余继承场景初始状态`
                  : '每条开场白归属于一个开局场景'}
              </p>
            </div>
            <button
              type="button"
              data-testid="add-opening-btn"
              onClick={onCreateNewOpening}
              className="df-btn-primary h-8 gap-1 px-3 text-xs"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>新增开场白</span>
            </button>
          </div>

          {openingOrderDirty && (
            <div
              className="rounded-xl border px-3 py-2 text-[11px]"
              style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-page)', color: 'var(--log-warn)' }}
            >
              开场白顺序有未保存修改，请使用底部统一保存栏「校验并保存 / 放弃更改」处理。
            </div>
          )}

          <div className="space-y-2" data-testid="worldpack-openings-list">
            {orderedOpenings.map((op, index) => {
              const previewScenario: WorldPackScenario = activeScenario
                ? {
                    ...activeScenario,
                    title: scenarioDraft.title || activeScenario.title,
                    initialState: initialStateDraft,
                  }
                : { id: '', title: '', initialState: initialStateDraft };
              const eff = resolveEffectiveOpeningPreview({
                meta: metaDraft,
                scenario: previewScenario,
                opening: op,
                allEntities: detail.entities,
              });
              return (
                <div
                  key={op.id}
                  {...openingDrag.getRowProps(op)}
                  data-opening-row={op.id}
                  className="df-opening-row df-surface flex items-center gap-2 p-3 transition-colors hover:border-[var(--border-strong)]"
                >
                  <button
                    type="button"
                    {...openingDrag.getHandleProps(op)}
                    onClick={(event) => event.stopPropagation()}
                    className="df-btn-ghost h-7 w-6 shrink-0 cursor-grab p-0 active:cursor-grabbing"
                    style={{ color: 'var(--text-muted)', touchAction: 'none' }}
                    title="拖拽排序（≡，Alt+↑/↓ 微调）"
                  >
                    <span aria-hidden="true">≡</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenOpeningDrawer(op)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-semibold" style={{ color: 'var(--text-main)' }}>
                        {op.title}
                      </span>
                      {index === 0 && (
                        <span
                          className="df-pill h-4.5 px-1.5 text-[10px] font-medium"
                          style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}
                        >
                          默认开局
                        </span>
                      )}
                      {!eff.regionMatched && (
                        <span
                          className="df-pill h-4.5 gap-1 px-1.5 text-[10px] font-medium"
                          style={{ background: 'rgba(245, 158, 11, 0.14)', color: 'var(--log-warn)' }}
                        >
                          <AlertTriangle className="h-3 w-3" />
                          <span>未匹配大区</span>
                        </span>
                      )}
                    </div>
                    {op.description && (
                      <div className="mt-1 line-clamp-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {op.description}
                      </div>
                    )}
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[10.5px]" style={{ color: 'var(--text-secondary)' }}>
                      <span>
                        时间：<strong>{eff.effectiveEraDate || '未设置'}</strong>
                        <span className="ml-1 opacity-70">(继承场景)</span>
                      </span>
                      <span className="opacity-35">·</span>
                      <span>
                        阶段：<strong>第 {eff.effectivePhase} 阶段{eff.phaseName ? ` · ${eff.phaseName}` : ''}</strong>
                        <span className="ml-1 opacity-70">(继承场景)</span>
                      </span>
                      <span className="opacity-35">·</span>
                      <span>
                        地点：<strong>{eff.effectiveLocation || '未设置'}</strong>
                        <span className="ml-1 opacity-70">({eff.locationSource === 'override' ? '本开场指定' : '继承场景'})</span>
                      </span>
                      <span className="opacity-35">·</span>
                      <span>
                        天气：<strong>{eff.effectiveWeather || '未设置'}</strong>
                        <span className="ml-1 opacity-70">({eff.weatherSource === 'override' ? '本开场指定' : '继承场景'})</span>
                      </span>
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onOpenOpeningDrawer(op)}
                      className="df-btn-ghost h-7 w-7 p-0"
                      style={{ color: 'var(--accent-primary)' }}
                      title={`编辑开场白 ${op.title}`}
                      aria-label={`编辑开场白 ${op.title}`}
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                    {scenarioOpenings.length > 1 && (
                      <button
                        type="button"
                        onClick={() => onDeleteOpening(op.id)}
                        className="df-btn-ghost df-btn-ghost-danger h-7 w-7 p-0"
                        title="删除开场白"
                        aria-label={`删除开场白 ${op.title}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
};
