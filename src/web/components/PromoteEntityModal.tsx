import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, BookPlus, Check, RefreshCw, Sparkles, X } from 'lucide-react';
import type {
  ActivationPolicy,
  CharacterLiveState,
  DirectoryVisibility,
  LifeStatus,
  WorldEntityKind,
  WorldEntityLiveState,
  WorldEntityStatus,
  WorldPackMeta,
} from '../../shared/types.js';
import { resolveWorldCapabilities } from '../../shared/world-capabilities.js';
import { ApiHttpError, type PromoteEntityConflictInfo, type PromoteEntityPayload } from '../api.js';
import { DfSelect } from './DfSelect.js';
import { ConfirmDialog, useEscapeKey } from './DialogModal.js';
import {
  ACTIVATION_POLICY_LABELS,
  CHARACTER_TIER_LABELS,
  WORLD_ENTITY_KIND_LABELS,
  WORLD_ENTITY_STATUS_LABELS,
} from '../domainLabels.js';

export type PromoteEntityTarget =
  | {
      targetType: 'world_entity';
      entity: WorldEntityLiveState;
      alreadyInWorldPack: boolean;
    }
  | {
      targetType: 'character';
      name: string;
      character: CharacterLiveState;
      alreadyInWorldPack: boolean;
    };

interface Props {
  target: PromoteEntityTarget;
  worldPackMeta: WorldPackMeta;
  scenarioCount?: number;
  currentScenarioTitle?: string;
  currentRegion?: string;
  onClose: () => void;
  onSubmit: (payload: PromoteEntityPayload) => Promise<void>;
}

const KIND_LABELS: Record<WorldEntityKind, string> = {
  place: WORLD_ENTITY_KIND_LABELS.place,
  faction: WORLD_ENTITY_KIND_LABELS.faction,
  item: WORLD_ENTITY_KIND_LABELS.item,
  rule: WORLD_ENTITY_KIND_LABELS.rule,
};

const WORLD_STATUS_OPTIONS: Array<{ value: WorldEntityStatus; label: string }> = (
  ['active', 'sealed', 'lost', 'consumed', 'archived', 'destroyed'] as WorldEntityStatus[]
).map((value) => ({ value, label: WORLD_ENTITY_STATUS_LABELS[value] }));

const LIFE_STATUS_OPTIONS: Array<{ value: LifeStatus; label: string }> = [
  { value: '活跃', label: '活跃' },
  { value: '未登场', label: '未登场' },
  { value: '外放退场', label: '外放退场' },
  { value: '已故', label: '已故' },
];

function splitAliases(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[,，、\n]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  );
}

export const PromoteEntityModal: React.FC<Props> = ({
  target,
  worldPackMeta,
  scenarioCount = 1,
  currentScenarioTitle,
  currentRegion,
  onClose,
  onSubmit,
}) => {
  const isWorldEntity = target.targetType === 'world_entity';
  const initName = isWorldEntity ? target.entity.name : target.name;
  const initRegion = isWorldEntity
    ? target.entity.region || currentRegion || ''
    : target.character.region || currentRegion || '';
  const initCard = isWorldEntity
    ? target.entity.summary || `${target.entity.name}`
    : `${target.name}，${target.character.role || '剧情中登场的角色'}。${target.character.attitude ? `当前态度：${target.character.attitude}。` : ''}`;
  const initContent = isWorldEntity
    ? target.entity.detail || target.entity.summary || ''
    : [
        target.character.role ? `身份职责：${target.character.role}` : '',
        target.character.cse?.core ? `核心性格：${target.character.cse.core}` : '',
        target.character.cse?.adaptive ? `长期倾向：${target.character.cse.adaptive}` : '',
        target.character.delta ? `剧情经历：${target.character.delta}` : '',
      ]
        .filter(Boolean)
        .join('\n');

  const regionsEnabled = resolveWorldCapabilities(worldPackMeta).regions;
  const [initialDraft] = useState(() => ({
    mode: 'save_only',
    name: initName,
    comment: initName,
    aliasesText: '',
    region: regionsEnabled ? initRegion : '',
    shortHook: isWorldEntity
      ? (target.entity.summary || '').slice(0, 26)
      : (target.character.role || target.character.delta || '').slice(0, 26),
    card: initCard,
    content: initContent,
    activationPolicy: isWorldEntity && target.entity.kind === 'rule'
      ? regionsEnabled && Boolean(initRegion) ? 'auto' : 'always'
      : 'semantic',
    directoryVisibility: 'auto',
    status: isWorldEntity ? target.entity.status : 'active',
    owner: isWorldEntity ? target.entity.owner || '' : '',
    count: isWorldEntity && target.entity.count !== undefined ? String(target.entity.count) : '',
    tag: isWorldEntity ? target.entity.tag || '' : '',
    role: !isWorldEntity ? target.character.role || '' : '',
    tier: !isWorldEntity ? target.character.tier === 'minor' ? 'promoted' : target.character.tier : 'promoted',
    lifeStatus: !isWorldEntity ? target.character.status : '活跃',
    location: !isWorldEntity ? target.character.location || '' : '',
    attitude: !isWorldEntity ? target.character.attitude || '' : '',
    cseCore: !isWorldEntity ? target.character.cse?.core || '' : '',
    cseAdaptive: !isWorldEntity ? target.character.cse?.adaptive || '' : '',
    cseSituational: !isWorldEntity ? target.character.cse?.situational || '' : '',
  }));

  const [mode, setMode] = useState<'save_only' | 'worldpack'>('save_only');
  const [scenarioScope, setScenarioScope] = useState<'current_scenario' | 'all_scenarios'>('current_scenario');
  const [name, setName] = useState(initName);
  const [comment, setComment] = useState(initName);
  const [commentManuallyEdited, setCommentManuallyEdited] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [aliasesText, setAliasesText] = useState('');
  const [region, setRegion] = useState(regionsEnabled ? initRegion : '');
  const [shortHook, setShortHook] = useState(
    isWorldEntity
      ? (target.entity.summary || '').slice(0, 26)
      : (target.character.role || target.character.delta || '').slice(0, 26),
  );
  const [card, setCard] = useState(initCard);
  const [content, setContent] = useState(initContent);
  const [activationPolicy, setActivationPolicy] = useState<ActivationPolicy>(
    isWorldEntity && target.entity.kind === 'rule'
      ? resolveWorldCapabilities(worldPackMeta).regions && Boolean(initRegion)
        ? 'auto'
        : 'always'
      : 'semantic',
  );
  const [directoryVisibility, setDirectoryVisibility] = useState<DirectoryVisibility>('auto');

  // world_entity fields
  const [status, setStatus] = useState<WorldEntityStatus>(
    isWorldEntity ? target.entity.status : 'active',
  );
  const [owner, setOwner] = useState(isWorldEntity ? target.entity.owner || '' : '');
  const [count, setCount] = useState<string>(
    isWorldEntity && target.entity.count !== undefined ? String(target.entity.count) : '',
  );
  const [tag, setTag] = useState(isWorldEntity ? target.entity.tag || '' : '');

  // character fields
  const [role, setRole] = useState(!isWorldEntity ? target.character.role || '' : '');
  const [tier, setTier] = useState<'core' | 'vip' | 'promoted' | 'minor'>(
    !isWorldEntity
      ? target.character.tier === 'minor'
        ? 'promoted'
        : target.character.tier
      : 'promoted',
  );
  const [lifeStatus, setLifeStatus] = useState<LifeStatus>(
    !isWorldEntity ? target.character.status : '活跃',
  );
  const [location, setLocation] = useState(!isWorldEntity ? target.character.location || '' : '');
  const [attitude, setAttitude] = useState(!isWorldEntity ? target.character.attitude || '' : '');
  const [cseCore, setCseCore] = useState(!isWorldEntity ? target.character.cse?.core || '' : '');
  const [cseAdaptive, setCseAdaptive] = useState(
    !isWorldEntity ? target.character.cse?.adaptive || '' : '',
  );
  const [cseSituational, setCseSituational] = useState(
    !isWorldEntity ? target.character.cse?.situational || '' : '',
  );

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [conflict, setConflict] = useState<PromoteEntityConflictInfo | null>(null);

  useEffect(() => {
    if (!commentManuallyEdited) setComment(name);
  }, [commentManuallyEdited, name]);

  const dirty = JSON.stringify({
    mode, name, comment, aliasesText, region, shortHook, card, content,
    activationPolicy, directoryVisibility, status, owner, count, tag,
    role, tier, lifeStatus, location, attitude, cseCore, cseAdaptive, cseSituational,
  }) !== JSON.stringify(initialDraft);
  const requestClose = () => {
    if (submitting) return;
    if (dirty) setConfirmClose(true);
    else onClose();
  };
  useEscapeKey(requestClose, !confirmClose);

  const declaredRegions = useMemo(
    () => (worldPackMeta.regions || []).map((r) => r.name).filter(Boolean),
    [worldPackMeta.regions],
  );

  const buildPayload = (onConflict: 'reject' | 'merge'): PromoteEntityPayload => {
    const base: PromoteEntityPayload = {
      targetType: target.targetType,
      mode,
      onConflict,
      ...(mode === 'worldpack' ? { scenarioScope } : {}),
      name: name.trim(),
      comment: comment.trim() || name.trim(),
      aliases: splitAliases(aliasesText),
      region: regionsEnabled ? region.trim() : undefined,
      shortHook: shortHook.trim() || undefined,
      card: card.trim() || undefined,
      content: content.trim() || undefined,
      activationPolicy,
      directoryVisibility,
    };
    if (isWorldEntity) {
      return {
        ...base,
        kind: target.entity.kind,
        status,
        owner: owner.trim(),
        count: count.trim() !== '' && Number.isFinite(Number(count)) ? Math.round(Number(count)) : undefined,
        tag: tag.trim(),
      };
    }
    return {
      ...base,
      role: role.trim() || undefined,
      tier,
      lifeStatus,
      location: location.trim() || undefined,
      attitude: attitude.trim() || undefined,
      cseCore: cseCore.trim() || undefined,
      cseAdaptive: cseAdaptive.trim() || undefined,
      cseSituational: cseSituational.trim() || undefined,
    };
  };

  const handleSubmit = async (onConflict: 'reject' | 'merge' = target.alreadyInWorldPack ? 'merge' : 'reject') => {
    if (!name.trim()) {
      setErrorMsg('名称不能为空');
      return;
    }
    if (mode === 'worldpack' && (!card.trim() || !content.trim())) {
      setErrorMsg('保存到作品设定词条时，请填写「摘要」与「词条正文」');
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    if (onConflict === 'reject') setConflict(null);
    try {
      await onSubmit(buildPayload(onConflict));
      onClose();
    } catch (err) {
      if (err instanceof ApiHttpError && err.status === 409 && err.code === 'ENTITY_CONFLICT') {
        setConflict(err.conflict || null);
        setErrorMsg(err.message);
      } else {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return createPortal(
    <>
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 p-3 sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !submitting) requestClose();
      }}
    >
      <div
        className="df-popover flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden text-xs"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between gap-2 border-b px-4 py-3"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-sm font-semibold" style={{ color: 'var(--text-main)' }}>
              <Sparkles className="h-4 w-4 shrink-0" style={{ color: 'var(--accent-primary)' }} />
              <span className="truncate">
                {isWorldEntity
                  ? `保存设定到作品 · ${KIND_LABELS[target.entity.kind]}「${target.entity.name}」`
                  : `保存设定到作品 · 角色「${target.name}」`}
              </span>
            </div>
            <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {target.alreadyInWorldPack
                ? '该条目已存在常驻设定词条，可继续强化本档实态或合并更新设定词条'
                : '补全词条以在本档深度生效，或直接沉淀进作品设定词条供后续新存档复用'}
            </p>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={requestClose}
            className="df-btn-ghost h-7 w-7 shrink-0 p-0"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex-1 space-y-3.5 overflow-y-auto p-4">
          {/* 两段式固化范围切换 */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => {
                setMode('save_only');
                setConflict(null);
                setErrorMsg(null);
              }}
              className="rounded-xl border p-2.5 text-left transition-all"
              style={{
                background: mode === 'save_only' ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                borderColor: mode === 'save_only' ? 'var(--border-strong)' : 'var(--border-subtle)',
              }}
            >
              <div className="flex items-center justify-between font-semibold">
                <span style={{ color: mode === 'save_only' ? 'var(--accent-primary)' : 'var(--text-main)' }}>
                  仅强化当前存档
                </span>
                {mode === 'save_only' && <Check className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />}
              </div>
              <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                仅修改当前存档，可随回滚复原，不改动作品设定词条
              </div>
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('worldpack');
                setConflict(null);
                setErrorMsg(null);
              }}
              className="rounded-xl border p-2.5 text-left transition-all"
              style={{
                background: mode === 'worldpack' ? 'var(--accent-secondary-soft)' : 'var(--bg-elevated)',
                borderColor: mode === 'worldpack' ? 'var(--accent-secondary)' : 'var(--border-subtle)',
              }}
            >
              <div className="flex items-center justify-between font-semibold">
                <span
                  className="flex items-center gap-1"
                  style={{ color: mode === 'worldpack' ? 'var(--accent-secondary)' : 'var(--text-main)' }}
                >
                  <BookPlus className="h-3.5 w-3.5" />
                  <span>收录到作品设定词条</span>
                </span>
                {mode === 'worldpack' && (
                  <Check className="h-3.5 w-3.5" style={{ color: 'var(--accent-secondary)' }} />
                )}
              </div>
              <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                经规范名重名校验后写回作品词条库，并同步更新本档
              </div>
            </button>
          </div>

          {/* 冲突或报错提示 */}
          {errorMsg && (
            <div
              className="rounded-xl border p-3 text-[11px]"
              style={{
                borderColor: 'var(--accent-danger)',
                background: 'var(--accent-danger-soft)',
                color: 'var(--accent-danger)',
              }}
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <div className="flex-1 space-y-1.5">
                  <div className="font-medium">{errorMsg}</div>
                  {conflict && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <span className="rounded px-1.5 py-0.5 font-mono text-[10px]" style={{ background: 'var(--bg-page)' }}>
                        冲突词条：{conflict.comment}（{conflict.id}）
                      </span>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => void handleSubmit('merge')}
                        className="df-btn h-6 px-2.5 text-[10.5px] font-semibold"
                        style={{ background: 'var(--accent-danger)', color: '#ffffff' }}
                      >
                        合并更新到该词条
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 基础字段 */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>规范名称 *</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="df-input h-8 px-2.5 text-xs"
              />
            </label>
            {regionsEnabled && (
              <label className="flex flex-col gap-1">
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>所属大区（可选）</span>
                {declaredRegions.length > 0 ? (
                  <DfSelect
                    value={region}
                    onChange={setRegion}
                    size="sm"
                    className="w-full"
                    options={[{ value: '', label: '通用 / 全区' }, ...declaredRegions.map((item) => ({ value: item, label: item }))]}
                  />
                ) : (
                  <input value={region} onChange={(event) => setRegion(event.target.value)} placeholder="留空表示通用/全区" className="df-input h-8 px-2.5 text-xs" />
                )}
              </label>
            )}
          </div>

          {isWorldEntity ? (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="flex flex-col gap-1">
                <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>状态</span>
                <DfSelect
                  value={status}
                  onChange={(v) => setStatus(v as WorldEntityStatus)}
                  size="sm"
                  options={WORLD_STATUS_OPTIONS}
                />
              </div>
              {target.entity.kind === 'item' && (
                <>
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>持有/归属者</span>
                    <input value={owner} onChange={(event) => setOwner(event.target.value)} placeholder="可选" className="df-input h-8 px-2 text-xs" />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>数量</span>
                    <input type="number" min={0} value={count} onChange={(event) => setCount(event.target.value)} placeholder="不限" className="df-input h-8 px-2 text-xs" />
                  </label>
                </>
              )}
              <label className="flex flex-col gap-1">
                <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>标签</span>
                <input
                  value={tag}
                  onChange={(e) => setTag(e.target.value)}
                  placeholder="如：装备/线索"
                  className="df-input h-8 px-2 text-xs"
                />
              </label>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <label className="flex flex-col gap-1 sm:col-span-2">
                  <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>身份与职责</span>
                  <input
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                    className="df-input h-8 px-2.5 text-xs"
                  />
                </label>
                <div className="flex flex-col gap-1">
                  <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>角色梯队</span>
                  <DfSelect
                    value={tier}
                    onChange={(v) => setTier(v as 'core' | 'vip' | 'promoted' | 'minor')}
                    size="sm"
                    options={[
                      { value: 'promoted', label: CHARACTER_TIER_LABELS.promoted },
                      { value: 'vip', label: CHARACTER_TIER_LABELS.vip },
                      { value: 'core', label: CHARACTER_TIER_LABELS.core },
                      { value: 'minor', label: CHARACTER_TIER_LABELS.minor },
                    ]}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>状态</span>
                  <DfSelect
                    value={lifeStatus}
                    onChange={(v) => setLifeStatus(v as LifeStatus)}
                    size="sm"
                    options={LIFE_STATUS_OPTIONS}
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>当前所在地点</span>
                  <input
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    className="df-input h-8 px-2.5 text-xs"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>对主角态度</span>
                  <input
                    value={attitude}
                    onChange={(e) => setAttitude(e.target.value)}
                    className="df-input h-8 px-2.5 text-xs"
                  />
                </label>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <label className="flex flex-col gap-1">
                  <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>性格底色</span>
                  <input
                    value={cseCore}
                    onChange={(e) => setCseCore(e.target.value)}
                    className="df-input h-8 px-2 text-xs"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>长期倾向</span>
                  <input
                    value={cseAdaptive}
                    onChange={(e) => setCseAdaptive(e.target.value)}
                    className="df-input h-8 px-2 text-xs"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>当下心态</span>
                  <input
                    value={cseSituational}
                    onChange={(e) => setCseSituational(e.target.value)}
                    className="df-input h-8 px-2 text-xs"
                  />
                </label>
              </div>
            </>
          )}

          {/* 作品设定词条配置字段 */}
          {mode === 'worldpack' && (
            <div className="df-surface space-y-2.5 p-3">
              <label className="flex flex-col gap-1">
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>词条标题 *</span>
                <input
                  value={comment}
                  onChange={(event) => { setComment(event.target.value); setCommentManuallyEdited(true); }}
                  className="df-input h-8 px-2 text-xs"
                />
              </label>
              {scenarioCount > 1 && (
                <div className="space-y-1.5 rounded-lg border p-2.5 text-[11px]" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-elevated)' }}>
                  <div className="font-medium" style={{ color: 'var(--text-secondary)' }}>
                    新建词条适用场景（合并既有词条时保留原范围）
                  </div>
                  <div className="flex flex-wrap gap-3">
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input
                        type="radio"
                        checked={scenarioScope === 'current_scenario'}
                        onChange={() => setScenarioScope('current_scenario')}
                      />
                      <span>仅当前场景{currentScenarioTitle ? `「${currentScenarioTitle}」` : ''}（推荐）</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input
                        type="radio"
                        checked={scenarioScope === 'all_scenarios'}
                        onChange={() => setScenarioScope('all_scenarios')}
                      />
                      <span>永久全场景共享（含未来新建）</span>
                    </label>
                  </div>
                </div>
              )}
              <button type="button" onClick={() => setAdvancedOpen((value) => !value)} className="text-[11px] font-medium hover:underline" style={{ color: 'var(--accent-primary)' }}>
                {advancedOpen ? '收起高级设置' : '展开高级设置（别名、触发与可见性）'}
              </button>
              {advancedOpen && (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div className="flex flex-col gap-1">
                      <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>触发策略</span>
                      <DfSelect value={activationPolicy} onChange={(value) => setActivationPolicy(value as ActivationPolicy)} size="sm" options={[
                        { value: 'semantic', label: ACTIVATION_POLICY_LABELS.semantic },
                        { value: 'auto', label: ACTIVATION_POLICY_LABELS.auto },
                        { value: 'always', label: ACTIVATION_POLICY_LABELS.always },
                      ]} />
                    </div>
                    <div className="flex flex-col gap-1">
                      <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>目录可见性</span>
                      <DfSelect value={directoryVisibility} onChange={(value) => setDirectoryVisibility(value as DirectoryVisibility)} size="sm" options={[
                        { value: 'auto', label: '按大区显隐' },
                        { value: 'always', label: '始终可见' },
                        { value: 'hidden', label: '隐藏秘密' },
                      ]} />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>别名与称谓（逗号分隔）</span>
                      <input value={aliasesText} onChange={(event) => setAliasesText(event.target.value)} placeholder="用于重名校验与语义命中" className="df-input h-8 px-2 text-xs" />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>一句话目录简述</span>
                      <input value={shortHook} onChange={(event) => setShortHook(event.target.value)} placeholder="简洁定位" className="df-input h-8 px-2 text-xs" />
                    </label>
                  </div>
                </div>
              )}
            </div>
          )}

          <label className="flex flex-col gap-1">
            <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              {isWorldEntity ? '一句话摘要 *' : '简介摘要 *'}
            </span>
            <textarea
              rows={2}
              value={card}
              onChange={(e) => setCard(e.target.value)}
              className="df-input w-full p-2.5 text-xs leading-relaxed"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              {isWorldEntity ? '详细设定 / 规则原文 *' : '详细人物设定 *'}
            </span>
            <textarea
              rows={5}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="补全细节设定、规则原文或人物经历，供后续回合按需激活注入主笔…"
              className="df-input w-full p-2.5 text-xs leading-relaxed"
            />
          </label>
        </div>

        <div
          className="flex items-center justify-end gap-2 border-t px-4 py-3"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <button type="button" disabled={submitting} onClick={requestClose} className="df-btn-ghost h-8 px-3 text-xs">
            取消
          </button>
          <button
            type="button"
            disabled={submitting || !name.trim()}
            onClick={() => void handleSubmit()}
            className="df-btn-primary h-8 gap-1.5 px-4 text-xs disabled:opacity-50"
          >
            {submitting ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
            <span>{mode === 'worldpack' ? '保存到作品设定词条' : '保存本档强化'}</span>
          </button>
        </div>
      </div>
    </div>
      <ConfirmDialog
        open={confirmClose}
        title="放弃未保存的设定？"
        description="当前填写内容尚未保存，关闭后将丢失这些修改。"
        confirmText="放弃修改"
        tone="danger"
        onClose={() => setConfirmClose(false)}
        onConfirm={() => { setConfirmClose(false); onClose(); }}
      />
    </>,
    document.body,
  );
};
