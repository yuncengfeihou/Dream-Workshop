import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookMarked,
  BookOpen,
  Brain,
  CheckCircle2,
  Edit3,
  Download,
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
  Undo2,
  Users,
} from 'lucide-react';
import type {
  EpistemicFact,
  FloorMemoryRecord,
  OpenLoopItem,
  OpenLoopKind,
  OpenLoopStatus,
  PipelineNotice,
} from '../../shared/types.js';
import { OPEN_LOOP_TENSION_LABELS } from '../../shared/open-loops.js';
import {
  api,
  type SaveAuditEventItem,
  type SaveDetailPayload,
  type SaveListItem,
  type SaveTreeNode,
  type WorldPackListItem,
} from '../api.js';
import { getCharacterStatusStyle } from '../characterStatus.js';
import { DfSelect } from './DfSelect.js';
import { CsvTextInput } from './CsvTextInput.js';
import { ConfirmDialog, PromptDialog } from './DialogModal.js';
import {
  CSE_LAYER_LABELS,
  CSE_VISIBILITY_LABELS,
  CHARACTER_TIER_LABELS,
  EPISTEMIC_VISIBILITY_META,
  OPEN_LOOP_KIND_LABELS,
  OPEN_LOOP_STATUS_META,
  UI_DOMAIN_TERMS,
  formatEventBadge,
} from '../domainLabels.js';

interface Props {
  isMobile?: boolean;
  activeSave: SaveDetailPayload;
  saves?: SaveListItem[];
  worldpacks?: WorldPackListItem[];
  streaming?: boolean;
  aftermathLocked?: boolean;
  onSwitchSave?: (saveId: string) => void;
  onJumpToPlay?: () => void;
  onJumpToTurnInPlay?: (turnIndex: number) => void;
  resyncingTurnId?: string | null;
  onSaveMutated: () => Promise<void>;
  onResyncTurn?: (
    turnId: string,
  ) => Promise<{ ok: boolean; degraded?: boolean; error?: string } | void>;
  onNotice?: (notice: PipelineNotice) => void;
  onFork: (turnId: string, saveTitle: string) => Promise<void>;
  onDeleteTurn?: (turnId: string, turnIndex?: number) => Promise<void>;
  onToggleEvent: (eventId: string, enabled: boolean) => Promise<void>;
  onToast?: (msg: string) => void;
}

type ArchiveTab = 'memories' | 'loops' | 'cse' | 'volumes' | 'dag';

const EVENT_SOURCE_LABEL: Record<string, string> = {
  chronicler: '后台场记',
  user_edit: '手动修改',
  system_rule: '系统规则',
  system: '系统',
};

const EVENT_TYPE_LABELS: Record<string, string> = {
  CLOCK_ADVANCED: '时间推进',
  METER_CHANGED: '数值变化',
  PROTAGONIST_UPDATED: '主角状态',
  ENTITY_UPDATED: '人物变化',
  ENTITY_DIED: '人物死亡',
  NPC_CREATED: '人物登场',
  BUCKET_UPDATED: '宏观状态',
  WORLD_ENTITY_UPSERTED: '动态词条',
  MODULE_UPDATED: '自定义模块',
  DIRECTIVE_STATE_CHANGED: '剧情触发器',
  OPEN_LOOP_UPSERTED: '伏笔与待办',
  FACT_LEARNED: '秘密与认知',
  DIRECTOR_PACING_STEPPED: '导演节奏推进',
  DIRECTOR_CUE_RECORDED: '导演提示记录',
  STORY_ARC_UPDATED: '故事篇章更新',
};

export const MemoryDagWorkspace: React.FC<Props> = ({
  isMobile = false,
  activeSave,
  saves = [],
  worldpacks = [],
  streaming = false,
  aftermathLocked = false,
  onSwitchSave,
  onJumpToPlay,
  onJumpToTurnInPlay,
  resyncingTurnId,
  onSaveMutated,
  onResyncTurn,
  onNotice,
  onFork,
  onDeleteTurn,
  onToggleEvent,
  onToast,
}) => {
  const [tab, setTab] = useState<ArchiveTab>('memories');
  const [mobileCharView, setMobileCharView] = useState<'list' | 'detail'>('list');
  const [rebuildingVolumeId, setRebuildingVolumeId] = useState<string | null>(null);
  const [pendingRebuildVolume, setPendingRebuildVolume] = useState<{ id: string; volumeIndex: number } | null>(null);

  useEffect(() => {
    setMobileCharView('list');
  }, [tab, activeSave.meta.id]);

  useEffect(() => {
    setCreatingLoop(false);
    setEditingLoop(null);
    setEditingMem(null);
    setEditingFact(null);
    setEditingVolume(null);
    setNewLoopDraft({
      kind: 'task',
      title: '',
      detail: '',
      owner: activeSave.state.protagonist.name,
      counterparty: '',
      dueHint: '',
    });
  }, [activeSave.meta.id]);

  // 本回记忆 state
  const [memQuery, setMemQuery] = useState('');
  const [memArcTag, setMemArcTag] = useState('');
  const [memories, setMemories] = useState<FloorMemoryRecord[]>([]);
  const [arcTags, setArcTags] = useState<string[]>([]);
  const [totalMemories, setTotalMemories] = useState(0);
  const [memLoading, setMemLoading] = useState(false);
  const [memAscending, setMemAscending] = useState(false);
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
  const [editingFact, setEditingFact] = useState<EpistemicFact | null>(null);
  const [editingVolume, setEditingVolume] = useState<{ id: string; title: string; summaryText: string } | null>(null);

  // CSE History state
  const charEntries = useMemo(() => {
    const order = { core: 0, vip: 1, promoted: 2, minor: 3 };
    return Object.entries(activeSave.state.characters).sort(
      (a, b) => (order[a[1].tier] ?? 9) - (order[b[1].tier] ?? 9),
    );
  }, [activeSave.state.characters]);
  const [selectedCharName, setSelectedCharName] = useState<string>(charEntries[0]?.[0] || '');
  const [charQuery, setCharQuery] = useState('');
  const [charTierFilter, setCharTierFilter] = useState<'all' | 'core' | 'vip' | 'promoted' | 'minor' | 'deceased'>('all');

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
  const [dagDescending, setDagDescending] = useState(true);
  const [dagTurnFilter, setDagTurnFilter] = useState('');
  const [eventTypeFilter, setEventTypeFilter] = useState('all');
  const [eventSourceFilter, setEventSourceFilter] = useState('all');
  const [forkDialog, setForkDialog] = useState<{ turnId: string; title: string } | null>(null);
  const [forkTitle, setForkTitle] = useState('');
  const [deleteTurnDialog, setDeleteTurnDialog] = useState<{ turnId: string; turnIndex: number } | null>(null);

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
    onToast?.(msg);
  };

  useEffect(() => {
    setSelectedCharName((current) =>
      current && activeSave.state.characters[current] ? current : charEntries[0]?.[0] || '',
    );
  }, [activeSave.meta.id, activeSave.state.characters, charEntries]);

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
  setPendingRebuildVolume({ id: volumeId, volumeIndex });
};

const performRebuildVolume = async (volumeId: string, volumeIndex: number) => {
  setPendingRebuildVolume(null);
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
            ? `已抹除第 ${fm.turnIndex} 回记忆（如需同步移除第 ${archivedVol.volumeIndex} 卷描述，请点击「重新总结」）`
            : `已永久隐藏第 ${fm.turnIndex} 回记忆`,
        );
      } else {
        showToast(`已清除第 ${fm.turnIndex} 回记忆，可前往该回合点击「重抽场记」重新提取`);
      }
    } catch (err) {
      pushError('记忆删除', '删除记忆卡失败', err);
    }
  };

  const handleUpdateLoopStatus = async (loopId: string, status: OpenLoopStatus) => {
    try {
      await api.patchOpenLoop(activeSave.meta.id, loopId, { status });
      await onSaveMutated();
      showToast(`已标记为「${OPEN_LOOP_STATUS_META[status].label}」`);
    } catch (err) {
      pushError('伏笔待办', '更新伏笔待办状态失败', err);
    }
  };

  const handleSaveLoopEdit = async () => {
    if (!editingLoop) return;
    try {
      await api.patchOpenLoop(activeSave.meta.id, editingLoop.loopId, {
        kind: editingLoop.kind,
        title: editingLoop.title,
        detail: editingLoop.detail,
        status: editingLoop.status,
        owner: editingLoop.owner || null,
        counterparty: editingLoop.counterparty || null,
        dueHint: editingLoop.dueHint || null,
        resolutionNote: editingLoop.resolutionNote || null,
        triggerAfterDay: editingLoop.triggerAfterDay ?? null,
        tensionStage: editingLoop.tensionStage ?? null,
        exactQuote: editingLoop.exactQuote?.trim() ? editingLoop.exactQuote.trim() : null,
      });
      setEditingLoop(null);
      await onSaveMutated();
      showToast('已更新伏笔待办');
    } catch (err) {
      pushError('伏笔待办', '保存伏笔待办失败', err);
    }
  };

  const handleSaveFactEdit = async () => {
    if (!editingFact) return;
    try {
      await api.applyStateEvents(activeSave.meta.id, [{
        type: 'FACT_LEARNED',
        factId: editingFact.factId,
        summary: editingFact.summary,
        visibility: editingFact.visibility,
        knownBy: editingFact.visibility === 'private' ? [activeSave.state.protagonist.name] : editingFact.knownBy,
        replaceKnowers: true,
        ...(editingFact.quote ? { quote: editingFact.quote } : {}),
      }]);
      setEditingFact(null);
      await onSaveMutated();
      showToast('已更新秘密与知情范围');
    } catch (err) {
      pushError('秘密编辑', '保存秘密与知情范围失败', err);
    }
  };

  const handleSaveVolumeEdit = async () => {
    if (!editingVolume) return;
    if (!editingVolume.title.trim() || editingVolume.summaryText.trim().length < 20) {
      showToast('卷宗标题不能为空，摘要至少 20 字');
      return;
    }
    try {
      await api.patchL2Volume(activeSave.meta.id, editingVolume.id, {
        title: editingVolume.title.trim(),
        summaryText: editingVolume.summaryText.trim(),
      });
      setEditingVolume(null);
      await onSaveMutated();
      showToast('已保存阶段卷宗');
    } catch (err) {
      pushError('卷宗编辑', '保存阶段卷宗失败', err);
    }
  };

  const jumpToTurn = (turnIndex: number) => {
    if (onJumpToTurnInPlay) onJumpToTurnInPlay(turnIndex);
    else onJumpToPlay?.();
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
      showToast('已添加新的伏笔待办');
    } catch (err) {
      pushError('伏笔待办', '新增伏笔待办失败', err);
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
  const orderedMemories = useMemo(() => memAscending ? [...memories] : [...memories].reverse(), [memAscending, memories]);
  const visibleMemories = useMemo(
    () => orderedMemories.slice(0, memVisibleCount),
    [orderedMemories, memVisibleCount],
  );
  const filteredCharEntries = useMemo(() => charEntries.filter(([name, character]) => {
    const query = charQuery.trim().toLowerCase();
    const matchesQuery = !query || name.toLowerCase().includes(query) || character.role.toLowerCase().includes(query);
    const matchesTier = charTierFilter === 'all'
      || (charTierFilter === 'deceased' ? character.status === '已故' : character.tier === charTierFilter);
    return matchesQuery && matchesTier;
  }), [charEntries, charQuery, charTierFilter]);
  useEffect(() => {
    setSelectedCharName((current) =>
      filteredCharEntries.some(([name]) => name === current)
        ? current
        : filteredCharEntries[0]?.[0] || '',
    );
  }, [filteredCharEntries]);
  const turnIndexById = useMemo(() => new Map(activeSave.turns.map((turn) => [turn.id, turn.turnIndex])), [activeSave.turns]);
  const filteredAuditEvents = useMemo(() => auditEvents.filter((event) => {
    const matchesType = eventTypeFilter === 'all' || event.ev.payload.type === eventTypeFilter;
    const matchesSource = eventSourceFilter === 'all' || event.ev.source === eventSourceFilter;
    return matchesType && matchesSource;
  }), [auditEvents, eventTypeFilter, eventSourceFilter]);
  const reversedFacts = useMemo(() => [...filteredFacts].reverse(), [filteredFacts]);
  const reversedCseHistory = useMemo(
    () => (selectedChar ? [...selectedChar.cseHistory].reverse() : []),
    [selectedChar],
  );
  const filteredDagTree = useMemo(() => {
    const filtered = dagTurnFilter.trim()
      ? dagTree.filter((node) => String(node.turnIndex).includes(dagTurnFilter.trim()))
      : dagTree;
    return dagDescending ? [...filtered].reverse() : filtered;
  }, [dagTree, dagDescending, dagTurnFilter]);
  const visibleDagTree = useMemo(
    () => filteredDagTree.slice(0, dagTreeVisibleCount),
    [filteredDagTree, dagTreeVisibleCount],
  );
  const activeLoopsCount = activeSave.state.openLoops.filter(
    (l) => l.status === 'open' || l.status === 'progressed',
  ).length;

  const workTitleById = useMemo(() => {
    const map = new Map<string, string>();
    for (const w of worldpacks) {
      map.set(w.id, w.title.split(/[（(]/)[0].trim() || w.title);
    }
    return map;
  }, [worldpacks]);

  const archiveSaveOptions = useMemo(
    () =>
      saves.map((s) => {
        const workPrefix = worldpacks.length > 1 ? `${workTitleById.get(s.worldPackId) || ''} · ` : '';
        return {
          value: s.id,
          label: s.title,
          badge: `${s.turnCount} 回`,
          description: `${workPrefix}${s.eraDate} · ${s.location}`,
        };
      }),
    [saves, worldpacks.length, workTitleById],
  );

  const handleExportVolumes = () => {
    const markdown = [
      `# ${activeSave.meta.title} · 阶段卷宗编年史`,
      '',
      ...activeSave.l2Volumes.flatMap((volume) => [
        `## 第 ${volume.volumeIndex} 卷 · ${volume.title}`,
        `范围：第 ${volume.fromTurnIndex} – ${volume.toTurnIndex} 回`,
        '',
        volume.summaryText,
        '',
      ]),
    ].join('\n');
    const url = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${activeSave.meta.title}-阶段卷宗编年史.md`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  };

  const tabs: Array<{ id: ArchiveTab; label: string; shortLabel: string; icon: React.ComponentType<{ className?: string }>; count?: number }> = [
    { id: 'memories', label: '剧情记忆', shortLabel: '记忆', icon: Brain, count: totalMemories || activeSave.recentFloorMemories.length },
    { id: 'loops', label: UI_DOMAIN_TERMS.openLoops, shortLabel: '伏笔', icon: ListChecks, count: activeLoopsCount },
    { id: 'cse', label: '角色变化', shortLabel: '角色', icon: Users, count: charEntries.length },
    { id: 'volumes', label: '阶段卷宗', shortLabel: '卷宗', icon: BookMarked, count: activeSave.l2Volumes.length },
    { id: 'dag', label: '时间线', shortLabel: '时间线', icon: GitBranch, count: activeSave.totalTurns + 1 },
  ];

  return (
    <main className="df-canvas relative flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* 单行紧凑页头 + 原地存档切换 */}
      <div
        className="df-glass flex h-12 shrink-0 items-center justify-between gap-2 border-b px-3 sm:h-auto sm:px-5 sm:py-2.5"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex shrink-0 items-center gap-2.5">
          <div
            className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-xl sm:flex"
            style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
          >
            <Brain className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-[14px] font-bold sm:text-sm">剧情档案</h1>
            <p className="mt-0.5 hidden truncate text-[11px] sm:block" style={{ color: 'var(--text-muted)' }}>
              剧情记忆纠错 · 伏笔与秘密 · 角色变化 · 阶段卷宗 · 时间线回溯
            </p>
          </div>
        </div>

        <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5 sm:flex-initial sm:gap-2">
          {onSwitchSave && archiveSaveOptions.length > 0 && (
            <DfSelect
              value={activeSave.meta.id}
              disabled={streaming}
              onChange={(val) => val && val !== activeSave.meta.id && onSwitchSave(val)}
              options={archiveSaveOptions}
              placeholder="切换存档"
              title="切换查阅的存档"
              variant="subtle"
              size="sm"
              className="min-w-0 flex-1 font-medium sm:w-64 sm:flex-none"
              minMenuWidth={isMobile ? 280 : 300}
            />
          )}
          {isMobile && onJumpToTurnInPlay && (
            <button
              type="button"
              onClick={() => jumpToTurn((activeSave.turns.find((turn) => turn.id === activeSave.meta.headTurnId)?.turnIndex ?? activeSave.totalTurns))}
              className="df-btn-ghost h-8 shrink-0 gap-1 px-2 text-[11px]"
              style={{ color: 'var(--accent-primary)' }}
              title="跳回聊天正文"
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span>正文</span>
            </button>
          )}
        </div>
      </div>

      {/* 移动端单行轻量态势摘要 */}
      <div
        className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-1.5 text-[11px] sm:hidden"
        style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
      >
        <span className="min-w-0 truncate">
          {activeSave.state.world.eraDate} · {activeSave.state.world.location}
        </span>
        <span className="df-tabular shrink-0 font-mono text-[10.5px]">
          共 {activeSave.totalTurns + 1} 回 · 伏笔 {activeLoopsCount}
        </span>
      </div>

      {/* 桌面端完整态势条 */}
      <div className="df-glass hidden shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b px-5 py-2 text-[11px] sm:flex" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}>
        <span>{activeSave.state.world.eraDate}</span>
        <span>地点：{activeSave.state.world.location}</span>
        <span>已推进 {activeSave.state.world.elapsedDays} 日</span>
        <span>共 {activeSave.totalTurns + 1} 回</span>
        <span>待收伏笔 {activeLoopsCount} 条</span>
        <span>已归档 {activeSave.l2Volumes.length} 卷</span>
        {onJumpToTurnInPlay && (
          <button type="button" onClick={() => jumpToTurn((activeSave.turns.find((turn) => turn.id === activeSave.meta.headTurnId)?.turnIndex ?? activeSave.totalTurns))} className="ml-auto inline-flex items-center gap-1 font-medium hover:underline" style={{ color: 'var(--accent-primary)' }}>
            <BookOpen className="h-3.5 w-3.5" />
            跳回聊天正文
          </button>
        )}
      </div>

      {/* 子标签（移动端 5 列等宽对称，桌面自适应左排） */}
      <div
        role="tablist"
        aria-label="剧情档案视图"
        className="grid shrink-0 grid-cols-5 border-b px-1 sm:df-hscroll sm:flex sm:items-center sm:gap-1 sm:px-5"
        style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
      >
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(t.id)}
              className="flex h-10 min-w-0 items-center justify-center gap-1 border-b-2 px-0.5 text-[12px] font-medium transition-colors sm:h-auto sm:shrink-0 sm:justify-start sm:gap-1.5 sm:px-3.5 sm:py-2.5 sm:text-xs"
              style={{
                borderColor: active ? 'var(--accent-primary)' : 'transparent',
                color: active ? 'var(--accent-primary)' : 'var(--text-muted)',
              }}
            >
              <Icon className="hidden h-3.5 w-3.5 sm:inline-block" />
              <span className="truncate sm:hidden">{t.shortLabel}</span>
              <span className="hidden sm:inline">{t.label}</span>
              {t.count !== undefined && (
                <span
                  className="hidden rounded-full px-1.5 py-0.5 font-mono text-[10px] sm:inline-flex"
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
                <button type="button" onClick={() => setMemAscending((value) => !value)} className="df-btn h-8 px-3 text-xs">
                  <History className="h-3.5 w-3.5" />
                  {memAscending ? '当前正序' : '当前倒序'}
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
              <div className="df-card flex flex-col items-center gap-3 py-12 text-center" style={{ color: 'var(--text-muted)' }}>
                <div>暂无匹配的剧情记忆（推进至少 1 回合后自动生成）。</div>
                {onJumpToPlay && !memQuery.trim() && !memArcTag && (
                  <button
                    type="button"
                    onClick={onJumpToPlay}
                    className="df-btn h-8 px-3.5 text-xs"
                    style={{ color: 'var(--accent-primary)' }}
                  >
                    <BookOpen className="h-3.5 w-3.5" />
                    <span>返回存档列表</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                {visibleMemories.map((fm) => {
                  const isEditing = editingMem?.id === fm.id;
                  const archivedVolume = activeSave.l2Volumes.find(
                    (volume) => fm.turnIndex >= volume.fromTurnIndex && fm.turnIndex <= volume.toTurnIndex,
                  );
                  return (
                    <div key={fm.id} className="df-card p-3.5 sm:p-4">
                      {isEditing && editingMem ? (
                        <div className="space-y-3">
                          <div className="flex items-center justify-between">
                            <span className="font-bold" style={{ color: 'var(--accent-primary)' }}>
                              纠错编辑 · 第 {fm.turnIndex} 回记忆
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
                          <div className="space-y-2 border-l-2 pl-3 text-[11px] leading-relaxed" style={{ borderColor: 'var(--accent-primary)', color: 'var(--text-secondary)' }}>
                            <p>保存后本回记忆将标记为人工校订并锁定，同时更新检索索引与向量。校订不会重写原正文、状态树或已归档的阶段卷宗。</p>
                            {archivedVolume ? (
                              <div className="flex flex-wrap items-center gap-2">
                                <span>已归入第 {archivedVolume.volumeIndex} 卷（第 {archivedVolume.fromTurnIndex}–{archivedVolume.toTurnIndex} 回）。</span>
                                <button
                                  type="button"
                                  onClick={() => void handleRebuildVolume(archivedVolume.id, archivedVolume.volumeIndex)}
                                  disabled={Boolean(rebuildingVolumeId)}
                                  className="df-btn px-2.5 py-1 text-[11px]"
                                >
                                  <RefreshCw className="h-3 w-3" />
                                  {rebuildingVolumeId === archivedVolume.id ? '正在重建…' : '重建该卷'}
                                </button>
                              </div>
                            ) : <span>本回尚未归入阶段卷宗。</span>}
                          </div>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                            <label className="flex flex-col gap-1">
                              <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>日期</span>
                              <input value={editingMem.eraDate} onChange={(event) => setEditingMem({ ...editingMem, eraDate: event.target.value })} className="df-input px-2.5 py-1.5 text-xs" />
                            </label>
                            <label className="flex flex-col gap-1">
                              <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>地点</span>
                              <input value={editingMem.location} onChange={(event) => setEditingMem({ ...editingMem, location: event.target.value })} className="df-input px-2.5 py-1.5 text-xs" />
                            </label>
                            <label className="flex flex-col gap-1">
                              <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>剧情线标签</span>
                              <input value={editingMem.arcTag || ''} onChange={(event) => setEditingMem({ ...editingMem, arcTag: event.target.value })} className="df-input px-2.5 py-1.5 text-xs" />
                            </label>
                          </div>
                          <label className="flex flex-col gap-1">
                            <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>本回事实摘要</span>
                            <textarea rows={3} value={editingMem.summary} onChange={(event) => setEditingMem({ ...editingMem, summary: event.target.value })} className="df-input w-full p-2.5 text-xs leading-relaxed" />
                          </label>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <label className="flex flex-col gap-1">
                              <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>在场对象</span>
                              <CsvTextInput values={editingMem.presentEntities} onCommit={(values) => setEditingMem({ ...editingMem, presentEntities: values || [] })} placeholder="逗号分隔" className="df-input px-2.5 py-1.5 text-xs" />
                            </label>
                            <label className="flex flex-col gap-1">
                              <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>提及对象</span>
                              <CsvTextInput values={editingMem.mentionedEntities} onCommit={(values) => setEditingMem({ ...editingMem, mentionedEntities: values || [] })} placeholder="逗号分隔" className="df-input px-2.5 py-1.5 text-xs" />
                            </label>
                          </div>
                          <label className="flex flex-col gap-1">
                            <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>承诺与伏笔要点</span>
                            <CsvTextInput values={editingMem.commitments} onCommit={(values) => setEditingMem({ ...editingMem, commitments: values || [] })} placeholder="逗号分隔" className="df-input px-2.5 py-1.5 text-xs" />
                          </label>
                          <label className="flex flex-col gap-1">
                            <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>仅主角知晓备注</span>
                            <input value={editingMem.privateNotes || ''} onChange={(event) => setEditingMem({ ...editingMem, privateNotes: event.target.value })} className="df-input px-2.5 py-1.5 text-xs" />
                          </label>
                        </div>
                      ) : (
                        <>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-bold" style={{ color: 'var(--accent-primary)' }}>
                                第 {fm.turnIndex} 回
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
                                  <span>已手动锁定</span>
                                </span>
                              )}
                              {fm.source === 'fallback_degraded' && (
                                <span
                                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium"
                                  style={{ background: 'rgba(245, 158, 11, 0.16)', color: '#f59e0b' }}
                                >
                                  <AlertTriangle className="h-2.5 w-2.5" />
                                  <span>自动总结异常（可重试）</span>
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-2">
                              {onJumpToTurnInPlay && (
                                <button type="button" onClick={() => jumpToTurn(fm.turnIndex)} className="df-btn px-2 py-1 text-[11px]" style={{ color: 'var(--accent-primary)' }}>
                                  <BookOpen className="h-3 w-3" />
                                  查看原文
                                </button>
                              )}
                              {fm.source === 'fallback_degraded' && onResyncTurn && (
                                <button
                                  onClick={async () => {
                                    const result = await onResyncTurn(fm.turnId);
                                    if (result && !result.ok) {
                                      onToast?.(
                                        result.error ||
                                          (result.degraded
                                            ? '场记重抽未应用，原结算已保留'
                                            : '重新提取失败'),
                                      );
                                    } else {
                                      await loadMemories();
                                      onToast?.('已重新提取该回记忆');
                                    }
                                  }}
                                  disabled={aftermathLocked || resyncingTurnId === fm.turnId}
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
                                title="永久隐藏此条记忆或清除以便重新总结"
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
                                永久隐藏此条记忆（AI 不会再想起这段），或清除记忆以便稍后重新总结。
                              </span>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteMemory(fm, 'suppress')}
                                  className="df-btn px-2 py-1 text-[11px] font-medium"
                                  style={{ background: 'var(--accent-danger-soft)', color: 'var(--accent-danger)' }}
                                >
                                  永久隐藏此条记忆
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
                          {fm.privateNotes && (
                            <div className="mt-2 rounded-lg px-3 py-2 text-[11px] leading-relaxed" style={{ background: 'var(--accent-primary-soft)', color: 'var(--text-secondary)' }}>
                              <span className="font-semibold" style={{ color: 'var(--accent-primary)' }}>仅主角知晓备注：</span>
                              {fm.privateNotes}
                            </div>
                          )}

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
                {memVisibleCount < orderedMemories.length && (
                  <div className="pt-2 text-center">
                    <button
                      type="button"
                      onClick={() => setMemVisibleCount((c) => c + 60)}
                      className="df-btn-ghost h-8 px-4 text-xs"
                    >
                      加载更多记忆（已显示 {visibleMemories.length} / {orderedMemories.length}）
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
            {/* 左 7 列：伏笔待办管理 */}
            <div className="space-y-4 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex gap-1">
                  {(
                    [
                      ['active', `进行中 (${activeLoopsCount})`],
                      ['closed', `已完成 (${activeSave.state.openLoops.length - activeLoopsCount})`],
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
                    新增伏笔与待办
                  </div>
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>当前故事已至第 {activeSave.state.world.elapsedDays} 日。</p>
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
                      options={Object.entries(OPEN_LOOP_KIND_LABELS).map(([k, v]) => ({ value: k, label: v }))}
                    />
                  </div>
                  <textarea
                    rows={2}
                    value={newLoopDraft.detail || ''}
                    onChange={(e) => setNewLoopDraft({ ...newLoopDraft, detail: e.target.value })}
                    placeholder="具体内容、条件或后果…"
                    className="df-input w-full p-2.5 text-xs"
                  />
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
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
                      max={36500}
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
                    当前筛选下无伏笔待办。
                  </div>
                ) : (
                  filteredLoops.map((l) => {
                    const sm = OPEN_LOOP_STATUS_META[l.status];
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
                                options={Object.entries(OPEN_LOOP_STATUS_META).map(([k, v]) => ({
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
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                              <label className="flex flex-col gap-1">
                                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>类型</span>
                                <DfSelect value={editingLoop.kind} onChange={(value) => setEditingLoop({ ...editingLoop, kind: value as OpenLoopKind })} size="sm" className="w-full" options={Object.entries(OPEN_LOOP_KIND_LABELS).map(([value, label]) => ({ value, label }))} />
                              </label>
                              <label className="flex flex-col gap-1">
                                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>张力阶段</span>
                                <DfSelect value={editingLoop.tensionStage || ''} onChange={(value) => setEditingLoop({ ...editingLoop, tensionStage: value ? value as OpenLoopItem['tensionStage'] : undefined })} size="sm" className="w-full" options={[{ value: '', label: '未标注' }, ...Object.entries(OPEN_LOOP_TENSION_LABELS).map(([value, label]) => ({ value, label }))]} />
                              </label>
                              <label className="flex flex-col gap-1">
                                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>触发日（留空清除）</span>
                                <input type="number" min={0} max={36500} value={editingLoop.triggerAfterDay ?? ''} onChange={(event) => setEditingLoop({ ...editingLoop, triggerAfterDay: event.target.value ? Number(event.target.value) : undefined })} className="df-input h-8 px-2.5 text-xs" />
                              </label>
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                              <label className="flex flex-col gap-1">
                                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>发起方</span>
                                <input value={editingLoop.owner || ''} onChange={(event) => setEditingLoop({ ...editingLoop, owner: event.target.value })} className="df-input h-8 px-2.5 text-xs" />
                              </label>
                              <label className="flex flex-col gap-1">
                                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>相关方</span>
                                <input value={editingLoop.counterparty || ''} onChange={(event) => setEditingLoop({ ...editingLoop, counterparty: event.target.value })} className="df-input h-8 px-2.5 text-xs" />
                              </label>
                            </div>
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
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
                              <input
                                value={editingLoop.exactQuote || ''}
                                onChange={(e) => setEditingLoop({ ...editingLoop, exactQuote: e.target.value })}
                                placeholder="原话引用（留空清除）"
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
                                    style={{ background: sm.background, color: sm.color }}
                                  >
                                    {sm.label}
                                  </span>
                                  <span
                                    className="rounded px-1.5 py-0.5 text-[10px]"
                                    style={{ background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}
                                  >
                                    {OPEN_LOOP_KIND_LABELS[l.kind]}
                                  </span>
                                  {l.tensionStage && (
                                    <span className="rounded px-1.5 py-0.5 text-[10px]" style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}>
                                      [{OPEN_LOOP_TENSION_LABELS[l.tensionStage]}]
                                    </span>
                                  )}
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
                                      <span>标记完成</span>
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
                  <span>秘密与知情范围（{activeSave.state.epistemicFacts.length}）</span>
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
                  reversedFacts.map((fact) => {
                    const meta = EPISTEMIC_VISIBILITY_META[fact.visibility];
                    const isEditing = editingFact?.factId === fact.factId;
                    return (
                      <div key={fact.factId} className="df-card p-3">
                        <div className="mb-1 flex items-center justify-between gap-2">
                          <span className="rounded px-1.5 py-0.5 text-[10px] font-medium" style={{ background: meta.background, color: meta.color }}>
                            {meta.label}
                          </span>
                          <button type="button" onClick={() => setEditingFact(isEditing ? null : structuredClone(fact))} className="df-btn-ghost h-7 px-2 text-[11px]">
                            <Edit3 className="h-3 w-3" />
                            {isEditing ? '取消' : '编辑'}
                          </button>
                        </div>
                        {isEditing && editingFact ? (
                          <div className="space-y-2">
                            <label className="flex flex-col gap-1">
                              <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>秘密摘要</span>
                              <textarea rows={3} value={editingFact.summary} onChange={(event) => setEditingFact({ ...editingFact, summary: event.target.value })} className="df-input w-full p-2 text-xs" />
                            </label>
                            <label className="flex flex-col gap-1">
                              <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>可见性</span>
                              <DfSelect
                                value={editingFact.visibility}
                                onChange={(value) => setEditingFact({
                                  ...editingFact,
                                  visibility: value as EpistemicFact['visibility'],
                                  knownBy: value === 'private' ? [activeSave.state.protagonist.name] : editingFact.knownBy,
                                })}
                                size="sm"
                                className="w-full"
                                options={Object.entries(EPISTEMIC_VISIBILITY_META).map(([value, item]) => ({ value, label: item.label }))}
                              />
                            </label>
                            {editingFact.visibility === 'private' && (
                              <p className="rounded-lg px-2.5 py-2 text-[11px]" style={{ background: 'var(--accent-danger-soft)', color: 'var(--accent-danger)' }}>
                                切换为仅主角私密后，知情名单将清空为仅主角。
                              </p>
                            )}
                            <label className="flex flex-col gap-1">
                              <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>知情人名单</span>
                              <CsvTextInput
                                values={editingFact.knownBy}
                                onCommit={(values) => setEditingFact({ ...editingFact, knownBy: values || [] })}
                                disabled={editingFact.visibility === 'private'}
                                placeholder="逗号分隔"
                                className="df-input px-2.5 py-1.5 text-xs disabled:opacity-50"
                              />
                            </label>
                            <button type="button" onClick={() => void handleSaveFactEdit()} className="df-btn-primary h-8 px-3 text-xs">保存秘密</button>
                          </div>
                        ) : (
                          <>
                            <p className="leading-relaxed" style={{ color: 'var(--text-main)' }}>{fact.summary}</p>
                            <div className="mt-1.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                              知情人：{fact.knownBy.join('、') || '仅主角'}
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })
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
            <div className="space-y-2 pb-2">
              <input value={charQuery} onChange={(event) => setCharQuery(event.target.value)} placeholder="搜索姓名或身份" className="df-input h-8 w-full px-2.5 text-xs" />
              <DfSelect
                value={charTierFilter}
                onChange={(value) => setCharTierFilter(value as typeof charTierFilter)}
                size="sm"
                variant="subtle"
                className="w-full"
                options={[
                  { value: 'all', label: '全部角色' },
                  { value: 'core', label: CHARACTER_TIER_LABELS.core },
                  { value: 'vip', label: CHARACTER_TIER_LABELS.vip },
                  { value: 'promoted', label: CHARACTER_TIER_LABELS.promoted },
                  { value: 'minor', label: CHARACTER_TIER_LABELS.minor },
                  { value: 'deceased', label: '已故' },
                ]}
              />
            </div>
            {filteredCharEntries.map(([name, c]) => {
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
                            {selectedChar.status} · {CHARACTER_TIER_LABELS[selectedChar.tier] || selectedChar.tier}
                          </span>
                        </span>
                      );
                    })()}
                  </div>

                  {selectedChar.metrics && Object.keys(selectedChar.metrics).length > 0 && (
                    <div className="mt-4 flex flex-wrap gap-2">
                      {Object.entries(selectedChar.metrics).map(([key, value]) => (
                        <span key={key} className="df-badge h-6 px-2 text-[11px]" style={{ background: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}>
                          {activeSave.worldPackMeta.characterMetrics?.find((metric) => metric.key === key)?.label || key}：{value}
                        </span>
                      ))}
                    </div>
                  )}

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
                      {Object.values(selectedChar.directedStances).map((s) => {
                        const towardChar = activeSave.state.characters[s.toward];
                        return (
                          <div key={s.toward} className="df-surface p-3">
                            <div className="flex items-center justify-between">
                              {towardChar ? (
                                <button type="button" className="font-semibold hover:underline" style={{ color: 'var(--accent-primary)' }} onClick={() => {
                                  setSelectedCharName(s.toward);
                                  setCharQuery('');
                                  setCharTierFilter('all');
                                  if (isMobile) setMobileCharView('detail');
                                }}>对 {s.toward}</button>
                              ) : (
                                <span className="font-semibold" style={{ color: 'var(--text-main)' }}>对 {s.toward}</span>
                              )}
                              <span
                                className="rounded px-1.5 py-0.5 text-[10px]"
                                style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                              >
                                {CSE_VISIBILITY_LABELS[s.visibility]}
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
                        );
                      })}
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
                              {h.toward ? `对 ${h.toward}` : CSE_LAYER_LABELS[h.layer]}
                            </span>
                            <span style={{ color: 'var(--text-muted)' }}>
                              第 {turnIndexById.get(h.turnId) ?? '—'} 回 · {CSE_VISIBILITY_LABELS[h.visibility]}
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
            {activeSave.l2Volumes.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="df-hscroll flex items-center gap-1.5">
                  {activeSave.l2Volumes.length > 2 && activeSave.l2Volumes.map((volume) => (
                    <button key={volume.id} type="button" onClick={() => document.getElementById(`volume-${volume.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })} className="df-btn h-8 px-2.5 text-[11px]">
                      第 {volume.volumeIndex} 卷
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  {onJumpToTurnInPlay && activeSave.l2Volumes[0] && (
                    <button type="button" onClick={() => jumpToTurn(activeSave.l2Volumes[0].fromTurnIndex)} className="df-btn h-8 px-3 text-[11px]">
                      <BookOpen className="h-3.5 w-3.5" />
                      跳转对应回合区间
                    </button>
                  )}
                  <button type="button" onClick={handleExportVolumes} className="df-btn h-8 px-3 text-[11px]">
                    <Download className="h-3.5 w-3.5" />
                    导出全卷编年史
                  </button>
                </div>
              </div>
            )}

            {activeSave.l2Volumes.length === 0 ? (
              <div className="df-card py-14 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                当前尚无已归档的阶段卷宗（推进达到归档步长后，将自动归纳早期回合生成卷宗）。
              </div>
            ) : (
              activeSave.l2Volumes.map((v) => (
                <article key={v.id} id={`volume-${v.id}`} className="df-chapter-card scroll-mt-4 p-5 sm:p-8">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b pb-3" style={{ borderColor: 'var(--border-subtle)' }}>
                    <h3 className="text-base font-bold" style={{ color: 'var(--accent-primary)', fontFamily: 'var(--font-serif)' }}>
                      第 {v.volumeIndex} 卷 · {v.title}
                    </h3>
                    <div className="flex flex-wrap items-center gap-2">
                      {onJumpToTurnInPlay && (
                        <button type="button" onClick={() => jumpToTurn(v.fromTurnIndex)} className="df-btn px-2.5 py-1 text-[11px]" style={{ color: 'var(--accent-primary)' }}>
                          <BookOpen className="h-3 w-3" />
                          查看原文
                        </button>
                      )}
                      <button type="button" onClick={() => setEditingVolume(editingVolume?.id === v.id ? null : { id: v.id, title: v.title, summaryText: v.summaryText })} className="df-btn px-2.5 py-1 text-[11px]">
                        <Edit3 className="h-3 w-3" />
                        编辑本卷
                      </button>
                      <span
                        className="rounded-full px-2.5 py-0.5 font-mono text-[11px]"
                        style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                      >
                        第 {v.fromTurnIndex} – {v.toTurnIndex} 回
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
                  {editingVolume?.id === v.id ? (
                    <div className="space-y-3">
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>卷宗标题</span>
                        <input value={editingVolume.title} onChange={(event) => setEditingVolume({ ...editingVolume, title: event.target.value })} className="df-input h-9 px-3 text-xs" />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>卷宗摘要（至少 20 字）</span>
                        <textarea rows={8} value={editingVolume.summaryText} onChange={(event) => setEditingVolume({ ...editingVolume, summaryText: event.target.value })} className="df-input w-full p-3 text-xs leading-relaxed" />
                      </label>
                      {editingVolume.summaryText.trim().length < 20 && <p className="text-[11px]" style={{ color: 'var(--accent-danger)' }}>摘要至少 20 字。</p>}
                      <div className="flex justify-end gap-2">
                        <button type="button" onClick={() => setEditingVolume(null)} className="df-btn h-8 px-3 text-xs">取消</button>
                        <button type="button" onClick={() => void handleSaveVolumeEdit()} className="df-btn-primary h-8 px-3 text-xs">保存本卷</button>
                      </div>
                    </div>
                  ) : (
                    <div className="whitespace-pre-wrap text-sm leading-8" style={{ color: 'var(--text-main)', fontFamily: 'var(--font-serif)' }}>
                      {v.summaryText}
                    </div>
                  )}
                </article>
              ))
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 5: 线性时间线与变更记录 ==================== */}
      {tab === 'dag' && (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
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
                  时间线 ({dagTreeLoaded ? dagTree.length : activeSave.totalTurns + 1})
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
                {activeSave.meta.forkedFromTitle
                  ? `分叉自《${activeSave.meta.forkedFromTitle}》第 ${activeSave.meta.forkedFromTurnIndex ?? 0} 回`
                  : '时间线 · 支持从任意节点分叉为独立存档或删除此回并回退'}
              </span>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2 sm:px-5" style={{ borderColor: 'var(--border-subtle)' }}>
              {dagMode === 'tree' ? (
                <>
                  <button type="button" onClick={() => setDagDescending((value) => !value)} className="df-btn h-8 px-3 text-[11px]">
                    <History className="h-3.5 w-3.5" />
                    {dagDescending ? '最新在前' : '最早在前'}
                  </button>
                  <button type="button" onClick={() => jumpToTurn((activeSave.turns.find((turn) => turn.id === activeSave.meta.headTurnId)?.turnIndex ?? activeSave.totalTurns))} className="df-btn h-8 px-3 text-[11px]">
                    <BookOpen className="h-3.5 w-3.5" />
                    跳转当前进度
                  </button>
                  <input value={dagTurnFilter} onChange={(event) => setDagTurnFilter(event.target.value)} placeholder="按回号定位" className="df-input h-8 w-32 px-2.5 text-xs" />
                </>
              ) : (
                <>
                  <DfSelect
                    value={eventTypeFilter}
                    onChange={setEventTypeFilter}
                    size="sm"
                    variant="subtle"
                    className="w-44"
                    title="按事件类型筛选"
                    options={[
                      { value: 'all', label: '全部类型' },
                      ...Array.from(new Set(auditEvents.map(({ ev }) => ev.payload.type))).map((type) => ({ value: type, label: EVENT_TYPE_LABELS[type] || type })),
                    ]}
                  />
                  <DfSelect value={eventSourceFilter} onChange={setEventSourceFilter} size="sm" variant="subtle" className="w-36" title="按来源筛选" options={[{ value: 'all', label: '全部来源' }, { value: 'chronicler', label: EVENT_SOURCE_LABEL.chronicler }, { value: 'user_edit', label: '手动修改' }, { value: 'system_rule', label: '系统规则' }]} />
                </>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-3 sm:p-5">
              {dagMode === 'tree' ? (
                <div className="mx-auto max-w-4xl space-y-2.5 border-l-2 pl-3 sm:pl-5" style={{ borderColor: 'var(--border-strong)' }}>
                  {dagTreeLoading && !dagTreeLoaded ? (
                    <div className="df-card py-10 text-center" style={{ color: 'var(--text-muted)' }}>
                      正在加载时间线节点…
                    </div>
                  ) : (
                    <>
                      {visibleDagTree.map((node) => {
                        const isHead = node.id === activeSave.meta.headTurnId;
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
                                    ? '序幕'
                                    : `第 ${node.turnIndex} 回`}
                                </span>
                                {node.aftermathStatus === 'failed' && (
                                  <span
                                    className="rounded px-1.5 py-0.5 text-[10px]"
                                    style={{
                                      background: 'var(--accent-danger-soft, rgba(220,38,38,0.12))',
                                      color: 'var(--accent-danger)',
                                    }}
                                  >
                                    场记待补抽
                                  </span>
                                )}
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
                              {onJumpToTurnInPlay && (
                                <button type="button" onClick={() => jumpToTurn(node.turnIndex)} className="df-btn px-2.5 py-1 text-[11px]" style={{ color: 'var(--accent-primary)' }}>
                                  <BookOpen className="h-3 w-3" />
                                  查看原文
                                </button>
                              )}
                              <button
                                onClick={() => {
                                  setForkDialog({ turnId: node.id, title: `${activeSave.meta.title} · 平行线@第${node.turnIndex}回` });
                                  setForkTitle(`${activeSave.meta.title} · 平行线@第${node.turnIndex}回`);
                                }}
                                className="df-btn px-2.5 py-1 text-[11px]"
                                style={{ borderColor: 'var(--border-strong)', color: 'var(--accent-primary)' }}
                              >
                                <GitBranch className="h-3 w-3" />
                                <span>分叉新档</span>
                              </button>
                              {onDeleteTurn && node.turnIndex > 0 && (
                                <button
                                  onClick={() => setDeleteTurnDialog({ turnId: node.id, turnIndex: node.turnIndex })}
                                  className="df-btn px-2.5 py-1 text-[11px]"
                                  style={{ color: 'var(--accent-danger)' }}
                                  title="回滚本回及全部后续，时间线退回至上一回"
                                >
                                  <Undo2 className="h-3 w-3" />
                                  <span>回滚至上一回</span>
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                      {dagTreeVisibleCount < filteredDagTree.length && (
                        <div className="pt-2 text-center">
                          <button
                            type="button"
                            onClick={() => setDagTreeVisibleCount((c) => c + 80)}
                            className="df-btn-ghost h-8 px-4 text-xs"
                          >
                            加载更多节点（已显示 {visibleDagTree.length} / {filteredDagTree.length}）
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
                      {filteredAuditEvents.map(({ turnIndex, ev }) => (
                        <div
                          key={ev.id}
                          className="df-card flex items-center justify-between gap-3 px-3.5 py-2.5 sm:px-4"
                          style={{ opacity: ev.enabled ? 1 : 0.45 }}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono font-semibold" style={{ color: 'var(--accent-primary)' }}>
                                第{turnIndex}回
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

      <PromptDialog
        open={Boolean(forkDialog)}
        title="分叉为独立存档"
        label="新存档名称"
        defaultValue={forkTitle}
        onClose={() => setForkDialog(null)}
        onConfirm={(value) => {
          if (!forkDialog || !value.trim()) return;
          void onFork(forkDialog.turnId, value.trim());
          setForkDialog(null);
        }}
      />
      <ConfirmDialog
        open={Boolean(deleteTurnDialog)}
        title={deleteTurnDialog ? `删除第 ${deleteTurnDialog.turnIndex} 回并回退至上一回` : '删除此回并回退'}
        description={deleteTurnDialog
          ? `将移除第 ${deleteTurnDialog.turnIndex} 回及之后全部回合，时间线退回至上一回。此操作不可撤销。`
          : ''}
        confirmText="确认删除并回退"
        tone="danger"
        onClose={() => setDeleteTurnDialog(null)}
        onConfirm={() => {
          if (!deleteTurnDialog || !onDeleteTurn) return;
          void onDeleteTurn(deleteTurnDialog.turnId, deleteTurnDialog.turnIndex);
          setDeleteTurnDialog(null);
        }}
      />
      <ConfirmDialog
        open={Boolean(pendingRebuildVolume)}
        title={`重建第 ${pendingRebuildVolume?.volumeIndex ?? ''} 卷`}
        description={pendingRebuildVolume
          ? `将按最新记忆重新压缩第 ${pendingRebuildVolume.volumeIndex} 卷（第 ${activeSave.l2Volumes.find((volume) => volume.id === pendingRebuildVolume.id)?.fromTurnIndex ?? '?'}–${activeSave.l2Volumes.find((volume) => volume.id === pendingRebuildVolume.id)?.toTurnIndex ?? '?'} 回），并覆盖当前卷宗标题与摘要。已手写的卷宗摘要将被覆盖，且无法撤销。`
          : ''}
        confirmText="确认重建"
        tone="danger"
        onClose={() => setPendingRebuildVolume(null)}
        onConfirm={() => {
          if (!pendingRebuildVolume) return;
          void performRebuildVolume(pendingRebuildVolume.id, pendingRebuildVolume.volumeIndex);
        }}
      />
    </main>
  );
};
