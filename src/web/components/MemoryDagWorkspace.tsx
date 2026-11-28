import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookMarked,
  Brain,
  Check,
  CheckCircle2,
  Edit3,
  Eye,
  GitBranch,
  History,
  ListChecks,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Tag,
  Trash2,
  Users,
} from 'lucide-react';
import type {
  FloorMemoryRecord,
  OpenLoopItem,
  OpenLoopKind,
  OpenLoopStatus,
  PipelineNotice,
  UiTerminology,
} from '../../shared/types.js';
import {
  api,
  type SaveAuditEventItem,
  type SaveDetailPayload,
  type SaveTreeNode,
} from '../api.js';
import { getCharacterStatusStyle } from '../characterStatus.js';
import { DfSelect } from './DfSelect.js';
import { formatEventBadge } from './SandboxDrawer.js';

interface Props {
  isMobile?: boolean;
  activeSave: SaveDetailPayload;
  terminology: Required<UiTerminology>;
  resyncingTurnId?: string | null;
  onSaveMutated: () => Promise<void>;
  onResyncTurn?: (turnId: string) => Promise<void>;
  onNotice?: (notice: PipelineNotice) => void;
  onCheckout: (turnId: string, branchId?: string) => Promise<void>;
  onFork: (turnId: string, branchName: string) => Promise<void>;
  onToggleEvent: (eventId: string, enabled: boolean) => Promise<void>;
}

type ArchiveTab = 'memories' | 'loops' | 'cse' | 'volumes' | 'dag';

const TIER_LABEL: Record<string, string> = {
  core: '核心',
  vip: '重要',
  promoted: '帮手',
  minor: '龙套',
};

const EVENT_SOURCE_LABEL: Record<string, string> = {
  chronicler: '自动场记',
  user_edit: '手动修改',
  system: '系统',
};

const LOOP_KIND_LABEL: Record<OpenLoopKind, string> = {
  promise: '承诺',
  appointment: '约定',
  clue: '伏笔线索',
  threat: '威胁危机',
  secret_code: '暗号密语',
  task: '待办事项',
};

const LOOP_STATUS_META: Record<OpenLoopStatus, { label: string; color: string; bg: string }> = {
  open: { label: '未决', color: 'var(--accent-primary)', bg: 'var(--accent-primary-soft)' },
  progressed: { label: '推进中', color: 'var(--accent-secondary)', bg: 'var(--accent-secondary-soft)' },
  resolved: { label: '已结案', color: 'var(--accent-secondary)', bg: 'var(--accent-secondary-soft)' },
  broken: { label: '已违约', color: 'var(--accent-danger)', bg: 'var(--accent-danger-soft)' },
  abandoned: { label: '已放弃', color: 'var(--text-muted)', bg: 'var(--bg-elevated)' },
};

function splitTags(raw: string): string[] {
  return raw
    .split(/[，,\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export const MemoryDagWorkspace: React.FC<Props> = ({
  isMobile = false,
  activeSave,
  terminology,
  resyncingTurnId,
  onSaveMutated,
  onResyncTurn,
  onNotice,
  onCheckout,
  onFork,
  onToggleEvent,
}) => {
  const [tab, setTab] = useState<ArchiveTab>('memories');
  const [mobileCharView, setMobileCharView] = useState<'list' | 'detail'>('list');
  const [toast, setToast] = useState<string | null>(null);
  const [rebuildingVolumeId, setRebuildingVolumeId] = useState<string | null>(null);

  useEffect(() => {
    setMobileCharView('list');
  }, [tab, activeSave.meta.id]);

  // FloorMemory state
  const [memQuery, setMemQuery] = useState('');
  const [memArcTag, setMemArcTag] = useState('');
  const [memories, setMemories] = useState<FloorMemoryRecord[]>([]);
  const [arcTags, setArcTags] = useState<string[]>([]);
  const [totalMemories, setTotalMemories] = useState(0);
  const [memLoading, setMemLoading] = useState(false);
  const [editingMem, setEditingMem] = useState<FloorMemoryRecord | null>(null);
  const [deletingMemId, setDeletingMemId] = useState<string | null>(null);

  // OpenLoops & Epistemic state
  const [loopFilter, setLoopFilter] = useState<'active' | 'closed' | 'all'>('active');
  const [editingLoop, setEditingLoop] = useState<OpenLoopItem | null>(null);
  const [creatingLoop, setCreatingLoop] = useState(false);
  const [newLoopDraft, setNewLoopDraft] = useState<Partial<OpenLoopItem>>({
    kind: 'task',
    title: '',
    detail: '',
    owner: activeSave.state.protagonist.name,
    counterparty: '',
    dueHint: '',
  });
  const [epistemicFilter, setEpistemicFilter] = useState<'all' | 'private' | 'local' | 'public'>('all');

  // CSE History state
  const charEntries = useMemo(() => {
    const order = { core: 0, vip: 1, promoted: 2, minor: 3 };
    return Object.entries(activeSave.state.characters).sort(
      (a, b) => (order[a[1].tier] ?? 9) - (order[b[1].tier] ?? 9),
    );
  }, [activeSave.state.characters]);
  const [selectedCharName, setSelectedCharName] = useState<string>(charEntries[0]?.[0] || '');

  // DAG sub-view（按需懒加载分支树与全档事件分页）
  const [dagMode, setDagMode] = useState<'tree' | 'events'>('tree');
  const [dagTree, setDagTree] = useState<SaveTreeNode[]>(() => activeSave.tree || []);
  const [dagTreeLoaded, setDagTreeLoaded] = useState(Boolean(activeSave.tree));
  const [dagTreeLoading, setDagTreeLoading] = useState(false);
  const [dagTreeVisibleCount, setDagTreeVisibleCount] = useState(80);
  const [auditEvents, setAuditEvents] = useState<SaveAuditEventItem[]>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditHasMore, setAuditHasMore] = useState(false);
  const [auditLoaded, setAuditLoaded] = useState(false);
  const [auditLoading, setAuditLoading] = useState(false);

  const memReqSeqRef = useRef(0);
  const dagTreeReqSeqRef = useRef(0);
  const auditReqSeqRef = useRef(0);
  const [memVisibleCount, setMemVisibleCount] = useState(60);

  const pushError = useCallback(
    (stage: string, title: string, err: unknown) => {
      onNotice?.({
        id: `ntc_dag_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        level: 'error',
        stage,
        title,
        detail: err instanceof Error ? err.message : String(err),
        createdAt: Date.now(),
      });
    },
    [onNotice],
  );

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2400);
  };

  useEffect(() => {
    if (!selectedCharName && charEntries[0]) {
      setSelectedCharName(charEntries[0][0]);
    }
  }, [charEntries, selectedCharName]);

  useEffect(() => {
    setDagTree(activeSave.tree || []);
    setDagTreeLoaded(Boolean(activeSave.tree));
    setDagTreeVisibleCount(80);
    setAuditEvents([]);
    setAuditTotal(0);
    setAuditHasMore(false);
    setAuditLoaded(false);
  }, [activeSave.meta.id, activeSave.meta.headTurnId]);

  const loadDagTree = useCallback(async () => {
    const seq = ++dagTreeReqSeqRef.current;
    setDagTreeLoading(true);
    try {
      const res = await api.getSaveTree(activeSave.meta.id);
      if (seq !== dagTreeReqSeqRef.current) return;
      setDagTree(res.tree);
      setDagTreeLoaded(true);
    } catch (err) {
      if (seq !== dagTreeReqSeqRef.current) return;
      pushError('分支树加载', '读取时间线分支树失败', err);
    } finally {
      if (seq === dagTreeReqSeqRef.current) setDagTreeLoading(false);
    }
  }, [activeSave.meta.id, pushError]);

  const loadAuditEvents = useCallback(
    async (offset = 0) => {
      const seq = ++auditReqSeqRef.current;
      setAuditLoading(true);
      try {
        const res = await api.listSaveEvents(activeSave.meta.id, {
          limit: 100,
          offset,
          order: 'desc',
        });
        if (seq !== auditReqSeqRef.current) return;
        setAuditEvents((prev) => (offset === 0 ? res.events : [...prev, ...res.events]));
        setAuditTotal(res.total);
        setAuditHasMore(res.hasMore);
        setAuditLoaded(true);
    } catch (err) {
      if (seq !== auditReqSeqRef.current) return;
      pushError('状态变更记录', '读取状态变更记录失败', err);
    } finally {
      if (seq === auditReqSeqRef.current) setAuditLoading(false);
    }
  },
  [activeSave.meta.id, pushError],
);

useEffect(() => {
  if (tab !== 'dag') return;
  if (dagMode === 'tree' && !dagTreeLoaded) {
    void loadDagTree();
  } else if (dagMode === 'events' && !auditLoaded) {
    void loadAuditEvents(0);
  }
}, [tab, dagMode, dagTreeLoaded, auditLoaded, loadDagTree, loadAuditEvents]);

const loadMemories = async () => {
  const seq = ++memReqSeqRef.current;
  setMemLoading(true);
  try {
    const res = await api.listMemories(activeSave.meta.id, {
      q: memQuery.trim() || undefined,
      arcTag: memArcTag || undefined,
    });
    if (seq !== memReqSeqRef.current) return;
    setMemories(res.memories);
    setArcTags(res.arcTags);
    setTotalMemories(res.totalInLineage);
    setMemVisibleCount(60);
  } catch (err) {
    if (seq !== memReqSeqRef.current) return;
    pushError('剧情记忆', '读取剧情记忆失败', err);
  } finally {
    if (seq === memReqSeqRef.current) setMemLoading(false);
  }
};

useEffect(() => {
  if (tab === 'memories') {
    void loadMemories();
  }
}, [tab, activeSave.meta.id, activeSave.meta.headTurnId, memArcTag]);

const handleSaveMemory = async () => {
  if (!editingMem) return;
  try {
    const res = await api.patchMemory(activeSave.meta.id, editingMem.id, {
      eraDate: editingMem.eraDate,
      location: editingMem.location,
      arcTag: editingMem.arcTag,
      summary: editingMem.summary,
      presentEntities: editingMem.presentEntities,
      mentionedEntities: editingMem.mentionedEntities,
      commitments: editingMem.commitments,
      privateNotes: editingMem.privateNotes,
    });
    if (res.notice) onNotice?.(res.notice);
    setEditingMem(null);
    await loadMemories();
    await onSaveMutated();
    showToast('已保存剧情记忆（已锁定，后续不会自动覆盖）');
  } catch (err) {
    pushError('记忆编辑', '保存剧情记忆失败', err);
  }
};

const handleRebuildVolume = async (volumeId: string, volumeIndex: number) => {
  if (rebuildingVolumeId) return;
  setRebuildingVolumeId(volumeId);
  try {
    await api.rebuildL2Volume(activeSave.meta.id, volumeId);
    await onSaveMutated();
    showToast(`第 ${volumeIndex} 卷阶段卷宗已重新总结完成`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    onNotice?.({
      id: `ntc_vol_${volumeId}_${Date.now().toString(36)}`,
      level: 'error',
      stage: '阶段卷宗',
      title: `重新总结第 ${volumeIndex} 卷失败`,
      detail: msg,
      createdAt: Date.now(),
    });
  } finally {
    setRebuildingVolumeId(null);
  }
};

  const handleDeleteMemory = async (fm: FloorMemoryRecord, mode: 'suppress' | 'purge') => {
    try {
      await api.deleteMemory(activeSave.meta.id, fm.id, mode);
      setDeletingMemId(null);
      if (editingMem?.id === fm.id) setEditingMem(null);
      await loadMemories();
      await onSaveMutated();
      const archivedVol = activeSave.l2Volumes.find(
        (v) => fm.turnIndex >= v.fromTurnIndex && fm.turnIndex <= v.toTurnIndex,
      );
      if (mode === 'suppress') {
        showToast(
          archivedVol
            ? `已抹除第 ${fm.turnIndex} ${terminology.turnUnit}记忆（如需同步移除第 ${archivedVol.volumeIndex} 卷描述，请点击「重新总结」）`
            : `已抹除第 ${fm.turnIndex} ${terminology.turnUnit}记忆（不入史）`,
        );
      } else {
        showToast(`已清除第 ${fm.turnIndex} ${terminology.turnUnit}记忆，可前往该回合点击「重抽场记」重新提取`);
      }
    } catch (err) {
      pushError('记忆删除', '删除记忆卡失败', err);
    }
  };

  const handleUpdateLoopStatus = async (loopId: string, status: OpenLoopStatus) => {
    try {
      await api.patchOpenLoop(activeSave.meta.id, loopId, { status });
      await onSaveMutated();
      showToast(`已标记为「${LOOP_STATUS_META[status].label}」`);
    } catch (err) {
      pushError('未决事项', '更新未决事项状态失败', err);
    }
  };

  const handleSaveLoopEdit = async () => {
    if (!editingLoop) return;
    try {
      await api.patchOpenLoop(activeSave.meta.id, editingLoop.loopId, editingLoop);
      setEditingLoop(null);
      await onSaveMutated();
      showToast('已更新未决事项');
    } catch (err) {
      pushError('未决事项', '保存未决事项失败', err);
    }
  };

  const handleCreateLoop = async () => {
    if (!newLoopDraft.title?.trim()) return;
    try {
      await api.createOpenLoop(activeSave.meta.id, newLoopDraft);
      setCreatingLoop(false);
      setNewLoopDraft({
        kind: 'task',
        title: '',
        detail: '',
        owner: activeSave.state.protagonist.name,
        counterparty: '',
        dueHint: '',
      });
      await onSaveMutated();
      showToast('已添加新的未决事项');
    } catch (err) {
      pushError('未决事项', '新增未决事项失败', err);
    }
  };

  const filteredLoops = useMemo(() => {
    return activeSave.state.openLoops.filter((l) => {
      const isActive = l.status === 'open' || l.status === 'progressed';
      if (loopFilter === 'active') return isActive;
      if (loopFilter === 'closed') return !isActive;
      return true;
    });
  }, [activeSave.state.openLoops, loopFilter]);

  const filteredFacts = useMemo(() => {
    if (epistemicFilter === 'all') return activeSave.state.epistemicFacts;
    return activeSave.state.epistemicFacts.filter((f) => f.visibility === epistemicFilter);
  }, [activeSave.state.epistemicFacts, epistemicFilter]);

  const selectedChar = selectedCharName ? activeSave.state.characters[selectedCharName] : null;
  const reversedMemories = useMemo(() => [...memories].reverse(), [memories]);
  const visibleMemories = useMemo(
    () => reversedMemories.slice(0, memVisibleCount),
    [reversedMemories, memVisibleCount],
  );
  const reversedFacts = useMemo(() => [...filteredFacts].reverse(), [filteredFacts]);
  const reversedCseHistory = useMemo(
    () => (selectedChar ? [...selectedChar.cseHistory].reverse() : []),
    [selectedChar],
  );
  const visibleDagTree = useMemo(
    () => dagTree.slice(0, dagTreeVisibleCount),
    [dagTree, dagTreeVisibleCount],
  );
  const activeLoopsCount = activeSave.state.openLoops.filter(
    (l) => l.status === 'open' || l.status === 'progressed',
  ).length;

  const tabs: Array<{ id: ArchiveTab; label: string; icon: React.ComponentType<{ className?: string }>; count?: number }> = [
    { id: 'memories', label: '剧情记忆', icon: Brain, count: totalMemories || activeSave.recentFloorMemories.length },
    { id: 'loops', label: '伏笔与秘密', icon: ListChecks, count: activeLoopsCount },
    { id: 'cse', label: '角色变化', icon: Users, count: charEntries.length },
    { id: 'volumes', label: '阶段卷宗', icon: BookMarked, count: activeSave.l2Volumes.length },
    { id: 'dag', label: '时间线', icon: GitBranch, count: activeSave.branches.length },
  ];

  return (
    <main className="df-canvas relative flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* 顶栏（移动端隐藏大标题，直接露出子标签） */}
      <div
        className="df-glass hidden shrink-0 items-center justify-between gap-3 border-b px-5 py-3 sm:flex"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-3">
          <div
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
            style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
          >
            <Brain className="h-4 w-4" />
          </div>
          <div>
            <h1 className="text-sm font-bold">剧情档案</h1>
            <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              剧情记忆纠错 · 伏笔与秘密 · 角色变化 · 阶段卷宗 · 时间线回溯
            </p>
          </div>
        </div>

        {toast && (
          <span
            className="df-fade-in inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium"
            style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}
          >
            <Check className="h-3.5 w-3.5" />
            <span>{toast}</span>
          </span>
        )}
      </div>

      {/* 子标签 */}
      <div
        className="df-hscroll flex shrink-0 items-center gap-1 border-b px-3 sm:px-5"
        style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
      >
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className="flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-medium transition-colors sm:px-3.5"
              style={{
                borderColor: active ? 'var(--accent-primary)' : 'transparent',
                color: active ? 'var(--accent-primary)' : 'var(--text-muted)',
              }}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{t.label}</span>
              {t.count !== undefined && (
                <span
                  className="rounded-full px-1.5 py-0.5 font-mono text-[10px]"
                  style={{
                    background: active ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                    color: active ? 'var(--accent-primary)' : 'var(--text-muted)',
                  }}
                >
                  {t.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* ==================== TAB 1: 剧情记忆 ==================== */}
      {tab === 'memories' && (
        <div className="flex-1 overflow-y-auto p-3 sm:p-6">
          <div className="mx-auto max-w-5xl space-y-4 text-xs">
            <div className="df-card space-y-3 p-3.5 sm:p-4">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
                    style={{ color: 'var(--text-muted)' }}
                  />
                  <input
                    value={memQuery}
                    onChange={(e) => setMemQuery(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && void loadMemories()}
                    placeholder="检索剧情记忆：摘要、原话、人物、地点、承诺…"
                    className="df-input h-8 w-full pl-8 pr-3 text-xs"
                  />
                </div>
                <button onClick={() => void loadMemories()} className="df-btn-primary h-8 px-4 text-xs">
                  <RefreshCw className={`h-3.5 w-3.5 ${memLoading ? 'animate-spin' : ''}`} />
                  <span>检索</span>
                </button>
              </div>

              {arcTags.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="flex items-center gap-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    <Tag className="h-3 w-3" />
                    按剧情线筛选：
                  </span>
                  <button
                    onClick={() => setMemArcTag('')}
                    className="rounded-full px-2.5 py-0.5 text-[11px]"
                    style={{
                      background: !memArcTag ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                      color: !memArcTag ? 'var(--accent-primary)' : 'var(--text-muted)',
                    }}
                  >
                    全部 ({totalMemories})
                  </button>
                  {arcTags.map((tag) => (
                    <button
                      key={tag}
                      onClick={() => setMemArcTag(memArcTag === tag ? '' : tag)}
                      className="rounded-full px-2.5 py-0.5 text-[11px]"
                      style={{
                        background: memArcTag === tag ? 'var(--accent-secondary-soft)' : 'var(--bg-elevated)',
                        color: memArcTag === tag ? 'var(--accent-secondary)' : 'var(--text-secondary)',
                      }}
                    >
                      #{tag}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {memories.length === 0 ? (
              <div className="df-card py-12 text-center" style={{ color: 'var(--text-muted)' }}>
                暂无匹配的剧情记忆（推进至少 1 {terminology.turnUnit}后自动生成）。
              </div>
            ) : (
              <div className="space-y-3">
                {visibleMemories.map((fm) => {
                  const isEditing = editingMem?.id === fm.id;
                  return (
                    <div key={fm.id} className="df-card p-3.5 sm:p-4">
                      {isEditing && editingMem ? (
                        <div className="space-y-3">
                          <div className="flex items-center justify-between">
                            <span className="font-bold" style={{ color: 'var(--accent-primary)' }}>
                              纠错编辑 · 第 {fm.turnIndex} {terminology.turnUnit}记忆
                            </span>
                            <div className="flex gap-2">
                              <button onClick={() => setEditingMem(null)} className="df-btn px-3 py-1">
                                取消
                              </button>
                              <button onClick={() => void handleSaveMemory()} className="df-btn-primary px-3.5 py-1">
                                <Save className="h-3.5 w-3.5" />
                                <span>保存纠错</span>
                              </button>
                            </div>
                          </div>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                            <input
                              value={editingMem.eraDate}
                              onChange={(e) => setEditingMem({ ...editingMem, eraDate: e.target.value })}
                              placeholder="日期"
                              className="df-input px-2.5 py-1.5 text-xs"
                            />
                            <input
                              value={editingMem.location}
                              onChange={(e) => setEditingMem({ ...editingMem, location: e.target.value })}
                              placeholder="地点"
                              className="df-input px-2.5 py-1.5 text-xs"
                            />
                            <input
                              value={editingMem.arcTag || ''}
                              onChange={(e) => setEditingMem({ ...editingMem, arcTag: e.target.value })}
                              placeholder="所属剧情线标签"
                              className="df-input px-2.5 py-1.5 text-xs"
                            />
                          </div>
                          <textarea
                            rows={3}
                            value={editingMem.summary}
                            onChange={(e) => setEditingMem({ ...editingMem, summary: e.target.value })}
                            placeholder="本回事实摘要"
                            className="df-input w-full p-2.5 text-xs leading-relaxed"
                          />
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <input
                              value={editingMem.presentEntities.join(', ')}
                              onChange={(e) =>
                                setEditingMem({ ...editingMem, presentEntities: splitTags(e.target.value) })
                              }
                              placeholder="在场实体（逗号分隔）"
                              className="df-input px-2.5 py-1.5 text-xs"
                            />
                            <input
                              value={editingMem.mentionedEntities.join(', ')}
                              onChange={(e) =>
                                setEditingMem({ ...editingMem, mentionedEntities: splitTags(e.target.value) })
                              }
                              placeholder="提及实体（逗号分隔）"
                              className="df-input px-2.5 py-1.5 text-xs"
                            />
                          </div>
                          <input
                            value={editingMem.commitments.join(', ')}
                            onChange={(e) =>
                              setEditingMem({ ...editingMem, commitments: splitTags(e.target.value) })
                            }
                            placeholder="承诺/伏笔要点（逗号分隔）"
                            className="df-input w-full px-2.5 py-1.5 text-xs"
                          />
                          <input
                            value={editingMem.privateNotes || ''}
                            onChange={(e) => setEditingMem({ ...editingMem, privateNotes: e.target.value })}
                            placeholder="仅主角私密备注（可选）"
                            className="df-input w-full px-2.5 py-1.5 text-xs"
                          />
                        </div>
                      ) : (
                        <>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-bold" style={{ color: 'var(--accent-primary)' }}>
                                第 {fm.turnIndex} {terminology.turnUnit}
                              </span>
                              <span style={{ color: 'var(--text-muted)' }}>
                                {fm.eraDate}
                                {fm.elapsedDays > 0 ? `（第${fm.elapsedDays}日）` : ''} · {fm.location}
                              </span>
                              {fm.arcTag && (
                                <span
                                  className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                                  style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}
                                >
                                  #{fm.arcTag}
                                </span>
                              )}
                              {fm.source === 'user' && (
                                <span
                                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium"
                                  style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                                  title="人工编辑已锁定，点击重场记不会覆盖本条记忆"
                                >
                                  <Lock className="h-2.5 w-2.5" />
                                  <span>人工锁定</span>
                                </span>
                              )}
                              {fm.source === 'fallback_degraded' && (
                                <span
                                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium"
                                  style={{ background: 'rgba(245, 158, 11, 0.16)', color: '#f59e0b' }}
                                >
                                  <AlertTriangle className="h-2.5 w-2.5" />
                                  <span>曾降级兜底</span>
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-2">
                              {fm.source === 'fallback_degraded' && onResyncTurn && (
                                <button
                                  onClick={() =>
                                    void onResyncTurn(fm.turnId).then(() => loadMemories())
                                  }
                                  disabled={resyncingTurnId === fm.turnId}
                                  className="df-btn px-2 py-1 text-[11px]"
                                  style={{ background: 'rgba(245, 158, 11, 0.15)', color: '#f59e0b' }}
                                >
                                  <RefreshCw
                                    className={`h-3 w-3 ${resyncingTurnId === fm.turnId ? 'animate-spin' : ''}`}
                                  />
                                  <span>重新提取</span>
                                </button>
                              )}
                              <button
                                onClick={() => setEditingMem(structuredClone(fm))}
                                className="df-btn px-2 py-1 text-[11px]"
                              >
                                <Edit3 className="h-3 w-3" />
                                <span>纠错</span>
                              </button>
                              <button
                                onClick={() =>
                                  setDeletingMemId((cur) => (cur === fm.id ? null : fm.id))
                                }
                                className="df-btn px-2 py-1 text-[11px]"
                                style={{ color: 'var(--accent-danger)' }}
                                title="抹除记忆或清除以便重抽"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          </div>

                          {deletingMemId === fm.id && (
                            <div
                              className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-[11px]"
                              style={{
                                background: 'var(--bg-elevated)',
                                borderColor: 'var(--accent-danger)',
                              }}
                            >
                              <span style={{ color: 'var(--text-secondary)' }}>
                                选择删除方式：<strong>抹除</strong>后重压卷宗也不会复活旧剧情；<strong>清除</strong>后可重抽恢复。
                              </span>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteMemory(fm, 'suppress')}
                                  className="df-btn px-2 py-1 text-[11px] font-medium"
                                  style={{ background: 'var(--accent-danger-soft)', color: 'var(--accent-danger)' }}
                                >
                                  抹除记忆（不入史）
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteMemory(fm, 'purge')}
                                  className="df-btn px-2 py-1 text-[11px]"
                                  style={{ color: 'var(--text-main)' }}
                                >
                                  清除以便重抽
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeletingMemId(null)}
                                  className="df-btn-ghost px-2 py-1 text-[11px]"
                                >
                                  取消
                                </button>
                              </div>
                            </div>
                          )}

                          <p className="mt-2 leading-relaxed" style={{ color: 'var(--text-main)' }}>
                            {fm.summary}
                          </p>

                          <div className="mt-2.5 flex flex-wrap gap-1.5 text-[10.5px]">
                            {fm.presentEntities.map((e) => (
                              <span
                                key={`p_${e}`}
                                className="rounded px-2 py-0.5"
                                style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                              >
                                在场：{e}
                              </span>
                            ))}
                            {fm.mentionedEntities.map((e) => (
                              <span
                                key={`m_${e}`}
                                className="rounded px-2 py-0.5"
                                style={{ background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}
                              >
                                提及：{e}
                              </span>
                            ))}
                          </div>

                          {fm.exactQuotes.length > 0 && (
                            <div className="mt-2.5 space-y-1 border-t pt-2" style={{ borderColor: 'var(--border-subtle)' }}>
                              {fm.exactQuotes.map((q, idx) => (
                                <div key={idx} className="text-[11px]" style={{ color: 'var(--accent-secondary)' }}>
                                  原话 · <strong>{q.speaker || '角色'}</strong>：“{q.quote}”
                                  {q.context ? `（${q.context}）` : ''}
                                </div>
                              ))}
                            </div>
                          )}

                          {fm.commitments.length > 0 && (
                            <div className="mt-1.5 text-[11px]" style={{ color: 'var(--accent-primary)' }}>
                              承诺/约定：{fm.commitments.join(' ｜ ')}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
                {memVisibleCount < reversedMemories.length && (
                  <div className="pt-2 text-center">
                    <button
                      type="button"
                      onClick={() => setMemVisibleCount((c) => c + 60)}
                      className="df-btn-ghost h-8 px-4 text-xs"
                    >
                      加载更多记忆（已显示 {visibleMemories.length} / {reversedMemories.length}）
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 2: 伏笔与秘密 ==================== */}
      {tab === 'loops' && (
        <div className="flex-1 overflow-y-auto p-3 sm:p-6">
          <div className="mx-auto grid max-w-6xl grid-cols-1 gap-5 text-xs lg:grid-cols-12 lg:gap-6">
            {/* 左 7 列：未决事项管理 */}
            <div className="space-y-4 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex gap-1">
                  {(
                    [
                      ['active', `进行中 (${activeLoopsCount})`],
                      ['closed', `已闭环 (${activeSave.state.openLoops.length - activeLoopsCount})`],
                      ['all', `全部 (${activeSave.state.openLoops.length})`],
                    ] as const
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      onClick={() => setLoopFilter(k)}
                      className="rounded-lg px-3 py-1.5 text-xs font-medium"
                      style={{
                        background: loopFilter === k ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                        color: loopFilter === k ? 'var(--accent-primary)' : 'var(--text-muted)',
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <button onClick={() => setCreatingLoop((v) => !v)} className="df-btn-primary px-3 py-1.5 text-xs">
                  <Plus className="h-3.5 w-3.5" />
                  <span>新增伏笔/待办</span>
                </button>
              </div>

              {creatingLoop && (
                <div className="df-card df-fade-in space-y-2.5 p-4" style={{ borderColor: 'var(--border-strong)' }}>
                  <div className="font-bold" style={{ color: 'var(--accent-primary)' }}>
                    新增未决事项
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      value={newLoopDraft.title || ''}
                      onChange={(e) => setNewLoopDraft({ ...newLoopDraft, title: e.target.value })}
                      placeholder="事项标题"
                      className="df-input h-8 px-2.5 text-xs"
                    />
                    <DfSelect
                      value={newLoopDraft.kind || 'task'}
                      onChange={(val) => setNewLoopDraft({ ...newLoopDraft, kind: val as OpenLoopKind })}
                      size="sm"
                      className="w-full"
                      options={Object.entries(LOOP_KIND_LABEL).map(([k, v]) => ({ value: k, label: v }))}
                    />
                  </div>
                  <textarea
                    rows={2}
                    value={newLoopDraft.detail || ''}
                    onChange={(e) => setNewLoopDraft({ ...newLoopDraft, detail: e.target.value })}
                    placeholder="具体内容、条件或后果…"
                    className="df-input w-full p-2.5 text-xs"
                  />
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      value={newLoopDraft.owner || ''}
                      onChange={(e) => setNewLoopDraft({ ...newLoopDraft, owner: e.target.value })}
                      placeholder="发起方"
                      className="df-input px-2.5 py-1 text-xs"
                    />
                    <input
                      value={newLoopDraft.counterparty || ''}
                      onChange={(e) => setNewLoopDraft({ ...newLoopDraft, counterparty: e.target.value })}
                      placeholder="对手/相关方"
                      className="df-input px-2.5 py-1 text-xs"
                    />
                    <input
                      type="number"
                      min={0}
                      value={newLoopDraft.triggerAfterDay ?? ''}
                      onChange={(e) =>
                        setNewLoopDraft({
                          ...newLoopDraft,
                          triggerAfterDay: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                      placeholder="第N日触发(可选)"
                      className="df-input px-2.5 py-1 text-xs"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button onClick={() => setCreatingLoop(false)} className="df-btn px-3 py-1">
                      取消
                    </button>
                    <button onClick={() => void handleCreateLoop()} className="df-btn-primary px-4 py-1">
                      写入存档
                    </button>
                  </div>
                </div>
              )}

              <div className="space-y-2.5">
                {filteredLoops.length === 0 ? (
                  <div className="df-card py-10 text-center" style={{ color: 'var(--text-muted)' }}>
                    当前筛选下无未决事项。
                  </div>
                ) : (
                  filteredLoops.map((l) => {
                    const sm = LOOP_STATUS_META[l.status];
                    const isEditing = editingLoop?.loopId === l.loopId;
                    const isActive = l.status === 'open' || l.status === 'progressed';
                    return (
                      <div key={l.loopId} className="df-card p-4">
                        {isEditing && editingLoop ? (
                          <div className="space-y-2.5">
                            <div className="grid grid-cols-2 gap-2">
                              <input
                                value={editingLoop.title}
                                onChange={(e) => setEditingLoop({ ...editingLoop, title: e.target.value })}
                                className="df-input h-8 px-2.5 text-xs font-medium"
                              />
                              <DfSelect
                                value={editingLoop.status}
                                onChange={(val) =>
                                  setEditingLoop({ ...editingLoop, status: val as OpenLoopStatus })
                                }
                                size="sm"
                                className="w-full"
                                options={Object.entries(LOOP_STATUS_META).map(([k, v]) => ({
                                  value: k,
                                  label: v.label,
                                }))}
                              />
                            </div>
                            <textarea
                              rows={2}
                              value={editingLoop.detail}
                              onChange={(e) => setEditingLoop({ ...editingLoop, detail: e.target.value })}
                              className="df-input w-full p-2 text-xs"
                            />
                            <div className="grid grid-cols-2 gap-2">
                              <input
                                value={editingLoop.dueHint || ''}
                                onChange={(e) => setEditingLoop({ ...editingLoop, dueHint: e.target.value })}
                                placeholder="时限描述"
                                className="df-input px-2.5 py-1 text-xs"
                              />
                              <input
                                value={editingLoop.resolutionNote || ''}
                                onChange={(e) => setEditingLoop({ ...editingLoop, resolutionNote: e.target.value })}
                                placeholder="结案备注"
                                className="df-input px-2.5 py-1 text-xs"
                              />
                            </div>
                            <div className="flex justify-end gap-2">
                              <button onClick={() => setEditingLoop(null)} className="df-btn px-3 py-1">
                                取消
                              </button>
                              <button onClick={() => void handleSaveLoopEdit()} className="df-btn-primary px-3.5 py-1">
                                保存修改
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-[13px] font-bold">{l.title}</span>
                                  <span
                                    className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                                    style={{ background: sm.bg, color: sm.color }}
                                  >
                                    {sm.label}
                                  </span>
                                  <span
                                    className="rounded px-1.5 py-0.5 text-[10px]"
                                    style={{ background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}
                                  >
                                    {LOOP_KIND_LABEL[l.kind]}
                                  </span>
                                  {l.triggerAfterDay !== undefined && (
                                    <span
                                      className="rounded px-1.5 py-0.5 font-mono text-[10px]"
                                      style={{
                                        background:
                                          activeSave.state.world.elapsedDays >= l.triggerAfterDay
                                            ? 'var(--accent-danger-soft)'
                                            : 'var(--accent-secondary-soft)',
                                        color:
                                          activeSave.state.world.elapsedDays >= l.triggerAfterDay
                                            ? 'var(--accent-danger)'
                                            : 'var(--accent-secondary)',
                                      }}
                                    >
                                      触发日：第{l.triggerAfterDay}日
                                    </span>
                                  )}
                                </div>
                                {(l.owner || l.counterparty) && (
                                  <div className="mt-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                    关联方：{[l.owner, l.counterparty].filter(Boolean).join(' ↔ ')}
                                    {l.dueHint ? ` ｜ 时限：${l.dueHint}` : ''}
                                  </div>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-1">
                                {isActive ? (
                                  <>
                                    <button
                                      onClick={() => void handleUpdateLoopStatus(l.loopId, 'resolved')}
                                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold"
                                      style={{
                                        background: 'var(--accent-secondary-soft)',
                                        color: 'var(--accent-secondary)',
                                      }}
                                    >
                                      <CheckCircle2 className="h-3 w-3" />
                                      <span>一键结案</span>
                                    </button>
                                    <button
                                      onClick={() => void handleUpdateLoopStatus(l.loopId, 'abandoned')}
                                      className="df-btn px-2 py-1 text-[11px]"
                                    >
                                      放弃
                                    </button>
                                  </>
                                ) : (
                                  <button
                                    onClick={() => void handleUpdateLoopStatus(l.loopId, 'open')}
                                    className="df-btn px-2.5 py-1 text-[11px]"
                                  >
                                    重新打开
                                  </button>
                                )}
                                <button
                                  onClick={() => setEditingLoop(structuredClone(l))}
                                  className="df-btn px-2 py-1 text-[11px]"
                                >
                                  <Edit3 className="h-3 w-3" />
                                </button>
                              </div>
                            </div>

                            <p className="mt-2 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                              {l.detail}
                            </p>
                            {l.exactQuote && (
                              <div className="mt-1.5 italic text-[11px]" style={{ color: 'var(--accent-secondary)' }}>
                                原话：“{l.exactQuote}”
                              </div>
                            )}
                            {l.resolutionNote && (
                              <div className="mt-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                结案说明：{l.resolutionNote}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* 右 5 列：知情范围 */}
            <div className="space-y-3 lg:col-span-5">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-bold" style={{ color: 'var(--accent-primary)' }}>
                  <Eye className="h-4 w-4" />
                  <span>知情范围（{activeSave.state.epistemicFacts.length}）</span>
                </span>
                <div className="flex gap-1">
                  {(['all', 'private', 'local', 'public'] as const).map((vis) => (
                    <button
                      key={vis}
                      onClick={() => setEpistemicFilter(vis)}
                      className="rounded px-2 py-0.5 text-[10px]"
                      style={{
                        background: epistemicFilter === vis ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                        color: epistemicFilter === vis ? 'var(--accent-primary)' : 'var(--text-muted)',
                      }}
                    >
                      {vis === 'all' ? '全部' : vis === 'private' ? '私密' : vis === 'local' ? '局部' : '公开'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                {filteredFacts.length === 0 ? (
                  <div className="df-card py-8 text-center" style={{ color: 'var(--text-muted)' }}>
                    暂无知情记录。
                  </div>
                ) : (
                  reversedFacts.map((f) => (
                    <div key={f.factId} className="df-card p-3">
                      <div className="mb-1 flex items-center justify-between">
                        <span
                          className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                          style={{
                            background:
                              f.visibility === 'private'
                                ? 'var(--accent-danger-soft)'
                                : f.visibility === 'local'
                                  ? 'var(--accent-primary-soft)'
                                  : 'var(--accent-secondary-soft)',
                            color:
                              f.visibility === 'private'
                                ? 'var(--accent-danger)'
                                : f.visibility === 'local'
                                  ? 'var(--accent-primary)'
                                  : 'var(--accent-secondary)',
                          }}
                        >
                          {f.visibility === 'private' ? '绝对私密' : f.visibility === 'local' ? '局部知情' : '公开事实'}
                        </span>
                      </div>
                      <p className="leading-relaxed" style={{ color: 'var(--text-main)' }}>
                        {f.summary}
                      </p>
                      <div className="mt-1.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                        知情名单：{f.knownBy.join('、') || '仅主角'}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 3: 角色变化 ==================== */}
      {tab === 'cse' && (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div
            className={`${
              isMobile
                ? mobileCharView === 'list'
                  ? 'w-full flex-1 space-y-1.5 overflow-y-auto p-3'
                  : 'hidden'
                : 'w-72 shrink-0 space-y-1.5 overflow-y-auto border-r p-3'
            }`}
            style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
          >
            {charEntries.map(([name, c]) => {
              const active = selectedCharName === name;
              const st = getCharacterStatusStyle(c.status);
              return (
                <button
                  key={name}
                  type="button"
                  onClick={() => {
                    setSelectedCharName(name);
                    if (isMobile) setMobileCharView('detail');
                  }}
                  className="w-full rounded-xl p-2.5 text-left text-xs transition-colors"
                  style={{
                    background: active ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold" style={{ color: active ? 'var(--accent-primary)' : 'var(--text-main)' }}>
                      {name}
                    </span>
                    <span
                      className="df-badge h-5 gap-1 px-1.5 text-[10px] font-medium"
                      style={{
                        background: st.bg,
                        color: st.color,
                        border: st.border,
                      }}
                    >
                      <span
                        className="h-1.5 w-1.5 shrink-0 rounded-full"
                        style={
                          st.dotHollow
                            ? { border: `1.5px solid ${st.dotColor}` }
                            : { background: st.dotColor }
                        }
                      />
                      <span>{c.status}</span>
                    </span>
                  </div>
                  <div className="mt-1 truncate text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    {c.role} · 变化 {c.cseHistory.length} 条
                  </div>
                </button>
              );
            })}
          </div>

          <div
            className={`${
              isMobile
                ? mobileCharView === 'detail'
                  ? 'flex min-w-0 flex-1 flex-col overflow-hidden'
                  : 'hidden'
                : 'flex-1 overflow-y-auto p-6'
            }`}
          >
            {isMobile && mobileCharView === 'detail' && (
              <div
                className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2"
                style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
              >
                <button
                  type="button"
                  onClick={() => setMobileCharView('list')}
                  className="df-btn-ghost h-8 gap-1 px-2 text-xs"
                  style={{ color: 'var(--accent-primary)' }}
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>返回角色列表</span>
                </button>
                <span className="min-w-0 flex-1 truncate text-right text-xs font-semibold">
                  {selectedCharName || '角色详情'}
                </span>
              </div>
            )}

            <div className={isMobile ? 'flex-1 overflow-y-auto p-3' : ''}>
            {selectedChar ? (
              <div className="mx-auto max-w-4xl space-y-4 text-xs sm:space-y-5">
                <div className="df-card p-4 sm:p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-lg font-bold">{selectedCharName}</h2>
                      <div className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
                        {selectedChar.role}
                        {selectedChar.location ? ` ｜ 所在：${selectedChar.location}` : ''}
                        {selectedChar.title ? ` ｜ ${selectedChar.title}` : ''}
                        {selectedChar.children && selectedChar.children !== '未育'
                          ? ` ｜ 子嗣：${selectedChar.children}`
                          : ''}
                      </div>
                    </div>
                    {(() => {
                      const st = getCharacterStatusStyle(selectedChar.status);
                      return (
                        <span
                          className="df-pill h-7 gap-1.5 px-3 text-xs font-semibold"
                          style={{
                            background: st.bg,
                            color: st.color,
                            border: st.border,
                          }}
                        >
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={
                              st.dotHollow
                                ? { border: `1.5px solid ${st.dotColor}` }
                                : { background: st.dotColor }
                            }
                          />
                          <span>
                            {selectedChar.status} · {TIER_LABEL[selectedChar.tier] || selectedChar.tier}
                          </span>
                        </span>
                      );
                    })()}
                  </div>

                  <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
                    <div className="df-surface p-3.5">
                      <div className="text-[10.5px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                        性格底色
                      </div>
                      <p className="mt-1.5 leading-relaxed">{selectedChar.cse?.core || '未记录'}</p>
                    </div>
                    <div className="df-surface p-3.5">
                      <div className="text-[10.5px] font-semibold" style={{ color: 'var(--accent-secondary)' }}>
                        长期倾向
                      </div>
                      <p className="mt-1.5 leading-relaxed">{selectedChar.cse?.adaptive || '未记录'}</p>
                    </div>
                    <div className="df-surface p-3.5">
                      <div className="flex items-center justify-between gap-2 text-[10.5px] font-semibold" style={{ color: 'var(--accent-primary)' }}>
                        <span>当下心态</span>
                        {selectedChar.cse?.situationalUpdatedDay !== undefined && (
                          <span className="font-mono font-normal" style={{ color: 'var(--text-muted)' }}>
                            第 {selectedChar.cse.situationalUpdatedDay} 日
                          </span>
                        )}
                      </div>
                      <p className="mt-1.5 leading-relaxed">{selectedChar.cse?.situational || selectedChar.delta}</p>
                    </div>
                  </div>
                </div>

                {/* 对他人态度 */}
                {Object.values(selectedChar.directedStances || {}).length > 0 && (
                  <div className="df-card space-y-2.5 p-4 sm:p-5">
                    <div className="font-bold" style={{ color: 'var(--accent-primary)' }}>
                      对他人态度
                    </div>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {Object.values(selectedChar.directedStances).map((s) => (
                        <div key={s.toward} className="df-surface p-3">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold">对 {s.toward}</span>
                            <span
                              className="rounded px-1.5 py-0.5 text-[10px]"
                              style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                            >
                              {s.visibility === 'private' ? '暗藏' : s.visibility === 'observable' ? '可察觉' : '已明言'}
                            </span>
                          </div>
                          <p className="mt-1.5 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                            {s.stance}
                          </p>
                          {s.quote && (
                            <div className="mt-1 italic text-[11px]" style={{ color: 'var(--accent-secondary)' }}>
                              “{s.quote}”
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* 心态与关系变化记录 */}
                <div className="df-card space-y-3 p-4 sm:p-5">
                  <div className="font-bold" style={{ color: 'var(--accent-primary)' }}>
                    心态与关系变化记录（{selectedChar.cseHistory.length} 条）
                  </div>
                  {selectedChar.cseHistory.length === 0 ? (
                    <div className="py-6 text-center" style={{ color: 'var(--text-muted)' }}>
                      暂无历史变化记录（推进剧情后由系统自动记录每次心态转折）。
                    </div>
                  ) : (
                    <div className="space-y-2.5 border-l-2 pl-4" style={{ borderColor: 'var(--border-strong)' }}>
                      {reversedCseHistory.map((h, idx) => (
                        <div key={idx} className="df-surface p-3">
                          <div className="flex items-center gap-2 text-[10.5px]">
                            <span
                              className="rounded px-1.5 py-0.5 font-semibold"
                              style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                            >
                              {h.toward ? `对 ${h.toward}` : h.layer}
                            </span>
                            <span style={{ color: 'var(--text-muted)' }}>
                              {h.visibility === 'private' ? '暗藏' : h.visibility === 'observable' ? '可察觉' : '已明言'}
                            </span>
                          </div>
                          <div className="mt-1.5 leading-relaxed">
                            {h.before && (
                              <span className="line-through opacity-60" style={{ color: 'var(--text-muted)' }}>
                                {h.before} →{' '}
                              </span>
                            )}
                            <span>{h.after}</span>
                          </div>
                          {h.quote && (
                            <div className="mt-1 italic text-[11px]" style={{ color: 'var(--accent-secondary)' }}>
                              “{h.quote}”
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex h-full items-center justify-center text-xs" style={{ color: 'var(--text-muted)' }}>
                请选择左侧角色查看心态与关系变化轨迹。
              </div>
            )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 4: 阶段卷宗 ==================== */}
      {tab === 'volumes' && (
        <div className="flex-1 overflow-y-auto p-3 sm:p-6">
          <div className="mx-auto max-w-4xl space-y-5">
            {activeSave.l2Volumes.length === 0 ? (
              <div className="df-card py-14 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                当前尚无已归档的阶段卷宗（推进超过 8 {terminology.turnUnit}后将自动归纳早期章节生成卷宗）。
              </div>
            ) : (
              activeSave.l2Volumes.map((v) => (
                <article key={v.id} className="df-chapter-card p-5 sm:p-8">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b pb-3" style={{ borderColor: 'var(--border-subtle)' }}>
                    <h3 className="text-base font-bold" style={{ color: 'var(--accent-primary)', fontFamily: 'var(--font-serif)' }}>
                      第 {v.volumeIndex} 卷 · {v.title}
                    </h3>
                    <div className="flex items-center gap-2">
                      <span
                        className="rounded-full px-2.5 py-0.5 font-mono text-[11px]"
                        style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                      >
                        第 {v.fromTurnIndex} – {v.toTurnIndex} {terminology.turnUnit}
                      </span>
                      <button
                        type="button"
                        disabled={rebuildingVolumeId === v.id}
                        onClick={() => void handleRebuildVolume(v.id, v.volumeIndex)}
                        className="df-btn px-2.5 py-1 text-[11px]"
                        title="按当前最新的剧情记忆与正文重新总结本卷内容"
                      >
                        <RefreshCw
                          className={`h-3 w-3 ${rebuildingVolumeId === v.id ? 'animate-spin' : ''}`}
                        />
                        <span>{rebuildingVolumeId === v.id ? '总结中…' : '重新总结本卷'}</span>
                      </button>
                    </div>
                  </div>
                  <div
                    className="whitespace-pre-wrap text-sm leading-8"
                    style={{ color: 'var(--text-main)', fontFamily: 'var(--font-serif)' }}
                  >
                    {v.summaryText}
                  </div>
                </article>
              ))
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 5: 时间线与变更记录 ==================== */}
      {tab === 'dag' && (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden sm:flex-row">
          {/* 桌面左侧分支列表 */}
          {!isMobile && (
            <div
              className="w-64 shrink-0 space-y-2 overflow-y-auto border-r p-3.5"
              style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="text-xs font-bold" style={{ color: 'var(--accent-primary)' }}>
                平行时间线（{activeSave.branches.length}）
              </div>
              {activeSave.branches.map((b) => {
                const active = b.id === activeSave.meta.activeBranchId;
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => void onCheckout(b.headTurnId, b.id)}
                    className="w-full rounded-xl p-3 text-left text-xs transition-colors"
                    style={{
                      background: active ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                    }}
                  >
                    <div className="font-semibold" style={{ color: active ? 'var(--accent-primary)' : 'var(--text-main)' }}>
                      {b.name}
                    </div>
                    <div className="mt-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      已演进 {b.turnCount} {terminology.turnUnit}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* 右侧/主区节点或状态变更记录 */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {isMobile && (
              <div
                className="df-hscroll flex shrink-0 items-center gap-1.5 border-b px-3 py-2 text-[11px]"
                style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
              >
                <span className="shrink-0 font-medium" style={{ color: 'var(--text-muted)' }}>
                  分支：
                </span>
                {activeSave.branches.map((b) => {
                  const active = b.id === activeSave.meta.activeBranchId;
                  return (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => void onCheckout(b.headTurnId, b.id)}
                      className="df-pill h-7 shrink-0 px-2.5 text-[11px] font-medium"
                      style={{
                        background: active ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                        color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
                      }}
                    >
                      {b.name} ({b.turnCount})
                    </button>
                  );
                })}
              </div>
            )}

            <div
              className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2.5 text-xs sm:px-5"
              style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex flex-wrap gap-1.5">
                <button
                  onClick={() => setDagMode('tree')}
                  className="rounded-lg px-3 py-1 font-medium"
                  style={{
                    background: dagMode === 'tree' ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                    color: dagMode === 'tree' ? 'var(--accent-primary)' : 'var(--text-muted)',
                  }}
                >
                  时间线节点 ({dagTreeLoaded ? dagTree.length : activeSave.totalTurns + 1})
                </button>
                <button
                  onClick={() => setDagMode('events')}
                  className="rounded-lg px-3 py-1 font-medium"
                  style={{
                    background: dagMode === 'events' ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                    color: dagMode === 'events' ? 'var(--accent-primary)' : 'var(--text-muted)',
                  }}
                >
                  状态变更记录 ({auditLoaded ? auditTotal : '点击加载'})
                </button>
              </div>
              <span className="hidden text-[11px] md:inline" style={{ color: 'var(--text-muted)' }}>
                随时回溯节点、开辟平行分支或撤销某条状态变动
              </span>
            </div>

            <div className="flex-1 overflow-y-auto p-3 sm:p-5">
              {dagMode === 'tree' ? (
                <div className="mx-auto max-w-4xl space-y-2.5">
                  {dagTreeLoading && !dagTreeLoaded ? (
                    <div className="df-card py-10 text-center" style={{ color: 'var(--text-muted)' }}>
                      正在加载时间线节点…
                    </div>
                  ) : (
                    <>
                      {visibleDagTree.map((node) => {
                        const isHead = node.id === activeSave.meta.headTurnId;
                        const branchName =
                          activeSave.branches.find((b) => b.id === node.branchId)?.name || node.branchId;
                        return (
                          <div
                            key={node.id}
                            className="df-card flex items-start justify-between gap-3 p-3.5 text-xs"
                            style={{
                              borderColor: isHead ? 'var(--accent-secondary)' : 'var(--border-subtle)',
                              background: isHead ? 'var(--accent-secondary-soft)' : 'var(--bg-page)',
                            }}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-bold" style={{ color: 'var(--accent-primary)' }}>
                                  {node.turnIndex === 0
                                    ? terminology.prologueLabel
                                    : `第 ${node.turnIndex} ${terminology.turnUnit}`}
                                </span>
                                <span
                                  className="rounded px-1.5 py-0.5 text-[10px]"
                                  style={{ background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}
                                >
                                  {branchName}
                                </span>
                                {isHead && (
                                  <span
                                    className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
                                    style={{
                                      background: 'var(--accent-secondary)',
                                      color: 'var(--accent-primary-contrast)',
                                    }}
                                  >
                                    当前进度
                                  </span>
                                )}
                                <span className="truncate text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                  {node.userInputPreview || '（开篇启幕）'}
                                </span>
                              </div>
                              <div className="mt-1.5 line-clamp-2 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                                {node.prosePreview}
                              </div>
                            </div>

                            <div className="flex shrink-0 flex-col gap-1.5">
                              {!isHead && (
                                <button
                                  onClick={() => void onCheckout(node.id, node.branchId)}
                                  className="df-btn px-2.5 py-1 text-[11px]"
                                >
                                  <History className="h-3 w-3" />
                                  <span>回到此处</span>
                                </button>
                              )}
                              <button
                                onClick={() => {
                                  const name = window.prompt(
                                    `从第 ${node.turnIndex} ${terminology.turnUnit}开辟平行分支：`,
                                    `平行线@${node.turnIndex}${terminology.turnUnit}`,
                                  );
                                  if (name?.trim()) void onFork(node.id, name.trim());
                                }}
                                className="df-btn px-2.5 py-1 text-[11px]"
                                style={{ borderColor: 'var(--border-strong)', color: 'var(--accent-primary)' }}
                              >
                                <GitBranch className="h-3 w-3" />
                                <span>由此分叉</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                      {dagTreeVisibleCount < dagTree.length && (
                        <div className="pt-2 text-center">
                          <button
                            type="button"
                            onClick={() => setDagTreeVisibleCount((c) => c + 80)}
                            className="df-btn-ghost h-8 px-4 text-xs"
                          >
                            加载更多节点（已显示 {visibleDagTree.length} / {dagTree.length}）
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              ) : (
                <div className="mx-auto max-w-4xl space-y-2 text-xs">
                  {auditLoading && !auditLoaded ? (
                    <div className="df-card py-10 text-center" style={{ color: 'var(--text-muted)' }}>
                      正在加载状态变更记录…
                    </div>
                  ) : auditEvents.length === 0 ? (
                    <div className="df-card py-10 text-center" style={{ color: 'var(--text-muted)' }}>
                      当前主线暂无状态变更记录。
                    </div>
                  ) : (
                    <>
                      {auditEvents.map(({ turnIndex, ev }) => (
                        <div
                          key={ev.id}
                          className="df-card flex items-center justify-between gap-3 px-3.5 py-2.5 sm:px-4"
                          style={{ opacity: ev.enabled ? 1 : 0.45 }}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono font-semibold" style={{ color: 'var(--accent-primary)' }}>
                                第{turnIndex}{terminology.turnUnit}
                              </span>
                              <span
                                className="rounded px-1.5 py-0.5 text-[10px]"
                                style={{
                                  background:
                                    ev.source === 'user_edit'
                                      ? 'var(--accent-secondary-soft)'
                                      : 'var(--bg-elevated)',
                                  color:
                                    ev.source === 'user_edit'
                                      ? 'var(--accent-secondary)'
                                      : 'var(--text-muted)',
                                }}
                              >
                                {EVENT_SOURCE_LABEL[ev.source] || ev.source}
                              </span>
                              <span className={ev.enabled ? '' : 'line-through'}>
                                {formatEventBadge(ev, activeSave.worldPackMeta)}
                              </span>
                            </div>
                          </div>
                          <button
                            onClick={() => {
                              const nextEnabled = !ev.enabled;
                              void onToggleEvent(ev.id, nextEnabled).then(() => {
                                setAuditEvents((prev) =>
                                  prev.map((item) =>
                                    item.ev.id === ev.id
                                      ? { ...item, ev: { ...item.ev, enabled: nextEnabled } }
                                      : item,
                                  ),
                                );
                              });
                            }}
                            className="df-btn shrink-0 px-2.5 py-1 text-[11px]"
                          >
                            <RotateCcw className="h-3 w-3" />
                            <span>{ev.enabled ? '撤销' : '恢复'}</span>
                          </button>
                        </div>
                      ))}
                      {auditHasMore && (
                        <div className="pt-2 text-center">
                          <button
                            type="button"
                            disabled={auditLoading}
                            onClick={() => void loadAuditEvents(auditEvents.length)}
                            className="df-btn-ghost h-8 px-4 text-xs"
                          >
                            {auditLoading
                              ? '正在加载…'
                              : `加载更多记录（已显示 ${auditEvents.length} / ${auditTotal}）`}
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {toast && isMobile && (
        <div
          className="df-pill df-glass fixed bottom-20 left-1/2 z-50 -translate-x-1/2 px-3.5 py-2 text-xs shadow-lg"
          style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)', color: 'var(--text-main)' }}
        >
          {toast}
        </div>
      )}
    </main>
  );
};
