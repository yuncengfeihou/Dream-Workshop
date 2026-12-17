import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Archive,
  BookOpen,
  Check,
  ChevronRight,
  Download,
  FileText,
  FileUp,
  Folder,
  FolderPlus,
  Layers,
  LayoutGrid,
  List,
  MoreHorizontal,
  Palette,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Tag,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { ResolvedUiTheme } from '../../shared/themes.js';
import type { UiShelfGroup, UiShelfSettings } from '../../shared/ui-state.js';
import { resolveWorldCapabilities } from '../../shared/world-capabilities.js';
import { WORLDPACK_TEMPLATES, type WorldPackTemplateId } from '../../shared/worldpack-templates.js';
import {
  api,
  assetUrl,
  type SaveListItem,
  type WorldPackDetailPayload,
  type WorldPackListItem,
} from '../api.js';
import { WorldPackVisualAssetsSection } from './WorldPackVisualAssetsSection.js';
import { PersonaManagerModal } from './PersonaManagerModal.js';
import { DfSelect } from './DfSelect.js';
import { ConfirmDialog, DialogModal, PromptDialog, useEscapeKey } from './DialogModal.js';

interface Props {
  worldpacks: WorldPackListItem[];
  saves: SaveListItem[];
  activeWorldPackId?: string;
  activeSaveId?: string;
  streaming?: boolean;
  onSwitchSave?: (saveId: string) => void;
  isMobile: boolean;
  theme: ResolvedUiTheme;
  shelf: UiShelfSettings;
  onShelfChange: (patch: Partial<UiShelfSettings>) => void;
  onRefresh: () => Promise<void>;
  onOpenWork: (worldPackId: string) => Promise<void>;
  onOpenNewSaveModal: (worldPackId?: string) => void;
  onEnterStudio: (worldPackId: string) => void;
  onError: (stage: string, title: string, err: unknown) => void;
  onToast?: (msg: string) => void;
}

interface WorkStats {
  saveCount: number;
  lastActiveAt: number;
  latestTurnCount: number | null;
  createdAt: number;
}

interface EnrichedGroup {
  group: UiShelfGroup;
  members: WorldPackListItem[];
  lastActiveAt: number;
  createdAt: number;
}

function deriveWorkTags(wp: WorldPackListItem): string[] {
  if (Array.isArray(wp.tags) && (wp.tags.length > 0 || wp.tagsExplicit)) {
    return wp.tags;
  }
  const out: string[] = [];
  const kindTag = wp.workKind === 'original' ? '原创' : '改编';
  out.push(kindTag);
  return out;
}

export const LibraryWorkspace: React.FC<Props> = ({
  worldpacks,
  saves,
  activeWorldPackId,
  activeSaveId,
  streaming = false,
  onSwitchSave,
  isMobile,
  theme,
  shelf,
  onShelfChange,
  onRefresh,
  onOpenWork,
  onOpenNewSaveModal,
  onEnterStudio,
  onError,
  onToast,
}) => {
  const { terminology } = theme;
  const [busy, setBusy] = useState<string | null>(null);
  const [mobileHeaderMenuOpen, setMobileHeaderMenuOpen] = useState(false);
  const [personaManagerOpen, setPersonaManagerOpen] = useState(false);

  // 搜索与标签筛选
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);

  // 作品操作菜单（桌面定位浮层 / 手机 Bottom Sheet）
  const [actionMenu, setActionMenu] = useState<{
    wp: WorldPackListItem;
    rect?: DOMRect;
    fromGroupId?: string;
  } | null>(null);

  // 分组详情弹层与编辑
  const [openGroupId, setOpenGroupId] = useState<string | null>(null);
  const [renamingGroup, setRenamingGroup] = useState(false);
  const [groupRenameDraft, setGroupRenameDraft] = useState('');
  const [confirmDissolveGroup, setConfirmDissolveGroup] = useState(false);
  const [addingToGroup, setAddingToGroup] = useState(false);

  // 新建分组弹窗
  const [createGroupOpen, setCreateGroupOpen] = useState(false);
  const [createGroupName, setCreateGroupName] = useState('');
  const [createGroupSelectedWps, setCreateGroupSelectedWps] = useState<string[]>([]);

  // 作品移入分组弹窗
  const [assignGroupWp, setAssignGroupWp] = useState<WorldPackListItem | null>(null);
  const [inlineNewGroupName, setInlineNewGroupName] = useState('');

  // 标签编辑弹窗
  const [tagEditorWp, setTagEditorWp] = useState<WorldPackListItem | null>(null);
  const [tagDraftList, setTagDraftList] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');

  // 级联删除作品确认弹窗
  const [deleteTargetWp, setDeleteTargetWp] = useState<WorldPackListItem | null>(null);

  // 新建作品弹窗
  const [createOpen, setCreateOpen] = useState(false);
  const [createTemplateId, setCreateTemplateId] = useState<WorldPackTemplateId>('blank');
  const [createTitle, setCreateTitle] = useState('');
  const [createDescription, setCreateDescription] = useState('');
  const [createProtagonist, setCreateProtagonist] = useState('');
  const [createTagsText, setCreateTagsText] = useState('');

  // 封面与场景背景弹窗
  const [appearanceFor, setAppearanceFor] = useState<WorldPackListItem | null>(null);
  const [appearanceDetail, setAppearanceDetail] = useState<WorldPackDetailPayload | null>(null);
  const [loadingAppearance, setLoadingAppearance] = useState(false);
  const [saveManagerWp, setSaveManagerWp] = useState<WorldPackListItem | null>(null);
  const [renameSaveTarget, setRenameSaveTarget] = useState<SaveListItem | null>(null);
  const [renameSaveDraft, setRenameSaveDraft] = useState('');
  const [deleteSaveTarget, setDeleteSaveTarget] = useState<SaveListItem | null>(null);
  const [failedCovers, setFailedCovers] = useState<Set<string>>(new Set());

  const wpImportRef = useRef<HTMLInputElement>(null);
  const saveImportRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const pushSuccess = useCallback(
    (title: string) => {
      onToast?.(title);
    },
    [onToast],
  );

  // 关闭菜单（点击外部或 Esc）
  useEffect(() => {
    if (!actionMenu) return;
    const onPointerDown = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      if (target && menuRef.current?.contains(target)) return;
      setActionMenu(null);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [actionMenu]);

  useEscapeKey(() => setActionMenu(null), Boolean(actionMenu));

  // 统计每部作品的活跃度与标签
  const wpById = useMemo(() => {
    const map = new Map<string, WorldPackListItem>();
    for (const wp of worldpacks) map.set(wp.id, wp);
    return map;
  }, [worldpacks]);

  const workStatsMap = useMemo(() => {
    const map = new Map<string, WorkStats>();
    for (const wp of worldpacks) {
      map.set(wp.id, {
        saveCount: 0,
        lastActiveAt: 0,
        latestTurnCount: null,
        createdAt: wp.createdAt || 0,
      });
    }
    const sortedSaves = [...saves].sort((a, b) => b.updatedAt - a.updatedAt);
    for (const s of sortedSaves) {
      const cur = map.get(s.worldPackId);
      if (!cur) continue;
      cur.saveCount += 1;
      if (s.updatedAt > cur.lastActiveAt) {
        cur.lastActiveAt = s.updatedAt;
        cur.latestTurnCount = s.turnCount;
      }
    }
    return map;
  }, [worldpacks, saves]);

  const managedSaves = useMemo(
    () => saves.filter((save) => save.worldPackId === saveManagerWp?.id).sort((a, b) => b.updatedAt - a.updatedAt),
    [saves, saveManagerWp?.id],
  );

  const workTagsMap = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const wp of worldpacks) {
      map.set(wp.id, deriveWorkTags(wp));
    }
    return map;
  }, [worldpacks]);

  const compareWorks = useCallback(
    (a: WorldPackListItem, b: WorldPackListItem): number => {
      const pinnedDiff = Number(shelf.pinnedWorldPackIds.includes(b.id)) - Number(shelf.pinnedWorldPackIds.includes(a.id));
      if (pinnedDiff !== 0) return pinnedDiff;
      const sa = workStatsMap.get(a.id);
      const sb = workStatsMap.get(b.id);
      if (shelf.sortBy === 'title') return a.title.localeCompare(b.title, 'zh-CN');
      if (shelf.sortBy === 'created') return (sb?.createdAt ?? 0) - (sa?.createdAt ?? 0);
      if (shelf.sortBy === 'turns') return (sb?.latestTurnCount ?? -1) - (sa?.latestTurnCount ?? -1);
      const activeDiff = (sb?.lastActiveAt ?? 0) - (sa?.lastActiveAt ?? 0);
      if (activeDiff !== 0) return activeDiff;
      const createDiff = (sb?.createdAt ?? 0) - (sa?.createdAt ?? 0);
      if (createDiff !== 0) return createDiff;
      return a.title.localeCompare(b.title, 'zh-CN');
    },
    [shelf.pinnedWorldPackIds, shelf.sortBy, workStatsMap],
  );

  // 分组映射（互斥）
  const groupByWpId = useMemo(() => {
    const map = new Map<string, UiShelfGroup>();
    for (const g of shelf.groups) {
      for (const wpId of g.worldPackIds) {
        if (!map.has(wpId)) map.set(wpId, g);
      }
    }
    return map;
  }, [shelf.groups]);

  // 排序后的分组与未分组作品
  const { sortedGroups, sortedUngrouped } = useMemo(() => {
    const groups: EnrichedGroup[] = shelf.groups.map((g) => {
      const members = g.worldPackIds
        .map((id) => wpById.get(id))
        .filter((w): w is WorldPackListItem => Boolean(w))
        .sort(compareWorks);
      let lastActiveAt = 0;
      let maxCreatedAt = 0;
      for (const m of members) {
        const st = workStatsMap.get(m.id);
        if (st) {
          if (st.lastActiveAt > lastActiveAt) lastActiveAt = st.lastActiveAt;
          if (st.createdAt > maxCreatedAt) maxCreatedAt = st.createdAt;
        }
      }
      return {
        group: g,
        members,
        lastActiveAt,
        createdAt: members.length > 0 ? maxCreatedAt : g.createdAt,
      };
    });

    groups.sort((a, b) => {
      const activeDiff = b.lastActiveAt - a.lastActiveAt;
      if (activeDiff !== 0) return activeDiff;
      const createDiff = b.createdAt - a.createdAt;
      if (createDiff !== 0) return createDiff;
      return a.group.name.localeCompare(b.group.name, 'zh-CN');
    });

    const ungrouped = worldpacks.filter((w) => !groupByWpId.has(w.id)).sort(compareWorks);
    return { sortedGroups: groups, sortedUngrouped: ungrouped };
  }, [shelf.groups, wpById, compareWorks, workStatsMap, worldpacks, groupByWpId]);

  const openGroup = useMemo(
    () => sortedGroups.find((g) => g.group.id === openGroupId) || null,
    [sortedGroups, openGroupId],
  );

  // 聚合全站可用标签（按出现频次降序）
  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const wp of worldpacks) {
      for (const t of workTagsMap.get(wp.id) || []) {
        counts.set(t, (counts.get(t) || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
      .map(([tag, count]) => ({ tag, count }));
  }, [worldpacks, workTagsMap]);

  const isFiltering = Boolean(searchQuery.trim() || selectedTag);

  const filteredWorks = useMemo(() => {
    if (!isFiltering) return [];
    const q = searchQuery.trim().toLowerCase();
    return worldpacks
      .filter((wp) => {
        const tags = workTagsMap.get(wp.id) || [];
        if (selectedTag && !tags.includes(selectedTag)) return false;
        if (!q) return true;
        const groupName = groupByWpId.get(wp.id)?.name || '';
        return (
          wp.title.toLowerCase().includes(q) ||
          (wp.description || '').toLowerCase().includes(q) ||
          wp.protagonistName.toLowerCase().includes(q) ||
          groupName.toLowerCase().includes(q) ||
          tags.some((t) => t.toLowerCase().includes(q))
        );
      })
      .sort(compareWorks);
  }, [isFiltering, searchQuery, selectedTag, worldpacks, workTagsMap, groupByWpId, compareWorks]);

  // ==================== 作品动作 ====================

  const handleOpenWorkClick = async (wp: WorldPackListItem) => {
    if (busy) return;
    setBusy(`open:${wp.id}`);
    try {
      await onOpenWork(wp.id);
    } finally {
      setBusy(null);
    }
  };

  const handleCreateWork = async (startAfterCreate = false) => {
    if (!createTitle.trim()) return;
    setBusy('create');
    try {
      const tags = Array.from(
        new Set(
          createTagsText
            .split(/[,，\s/]+/)
            .map((t) => t.trim().slice(0, 20))
            .filter(Boolean),
        ),
      ).slice(0, 20);
      const selectedTpl =
        WORLDPACK_TEMPLATES.find((t) => t.id === createTemplateId) || WORLDPACK_TEMPLATES[0];
      const { id } = await api.createWorldPack({
        templateId: createTemplateId,
        title: createTitle.trim(),
        description: createDescription.trim(),
        tags,
        protagonistName: createProtagonist.trim(),
      });
      setCreateOpen(false);
      setCreateTemplateId('blank');
      setCreateTitle('');
      setCreateDescription('');
      setCreateProtagonist('');
      setCreateTagsText('');
      await onRefresh();
      pushSuccess(`已按「${selectedTpl.name}」创建作品`);
      if (startAfterCreate) await onOpenWork(id);
      else onEnterStudio(id);
    } catch (err) {
      onError('新建作品', '创建作品失败', err);
    } finally {
      setBusy(null);
    }
  };

  const handleImportWorldPack = async (file: File) => {
    setBusy('import-wp');
    try {
      const isJsonFile =
        file.name.toLowerCase().endsWith('.json') || file.type === 'application/json';
      if (isJsonFile) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(await file.text()) as unknown;
        } catch {
          throw new Error('所选 JSON 文件不是合法 JSON 格式');
        }
        const res = await api.importWorldPackJson(parsed);
        await onRefresh();
        pushSuccess(
          res.bundledPresetId
            ? `已导入作品《${res.meta.title}》及随包专属预设`
            : `已导入作品《${res.meta.title}》`,
        );
      } else {
        const res = await api.importWorldPack(file);
        await onRefresh();
        pushSuccess(`已导入《${res.meta.title}》`);
      }
    } catch (err) {
      onError('导入作品', '导入作品包失败', err);
    } finally {
      setBusy(null);
      if (wpImportRef.current) wpImportRef.current.value = '';
    }
  };

  const handleImportSave = async (file: File) => {
    setBusy('import-save');
    try {
      const result = await api.importSave(file);
      await onRefresh();
      pushSuccess(`已导入存档《${result.meta.title}》`);
    } catch (err) {
      onError('导入存档', '导入存档备份失败', err);
    } finally {
      setBusy(null);
      if (saveImportRef.current) saveImportRef.current.value = '';
    }
  };

  const handleCascadeDeleteWork = async (wp: WorldPackListItem) => {
    if (streaming && wp.id === activeWorldPackId) {
      pushSuccess('正在推演当前作品，暂时不能删除');
      return;
    }
    setBusy(`delete:${wp.id}`);
    try {
      const res = await api.deleteWorldPack(wp.id);
      setDeleteTargetWp(null);
      await onRefresh();
      onShelfChange({
        groups: shelf.groups.map((group) => ({
          ...group,
          worldPackIds: group.worldPackIds.filter((id) => id !== wp.id),
        })),
        pinnedWorldPackIds: shelf.pinnedWorldPackIds.filter((id) => id !== wp.id),
      });
      const count = res.deletedSaveIds?.length || 0;
      pushSuccess(
        count > 0 ? `已删除《${wp.title}》及其 ${count} 个关联存档` : `已删除《${wp.title}》`,
      );
    } catch (err) {
      onError('删除作品', '删除作品失败', err);
    } finally {
      setBusy(null);
    }
  };

  // ==================== 分组管理（互斥模型） ====================

  const assignWorkToGroup = useCallback(
    (wpId: string, targetGroupId: string | null) => {
      const nextGroups = shelf.groups.map((g) => {
        const without = g.worldPackIds.filter((id) => id !== wpId);
        if (targetGroupId && g.id === targetGroupId) {
          return { ...g, worldPackIds: [...without, wpId] };
        }
        return { ...g, worldPackIds: without };
      });
      onShelfChange({ groups: nextGroups });
    },
    [shelf.groups, onShelfChange],
  );

  const handleCreateGroup = () => {
    const clean = createGroupName.trim().slice(0, 32);
    if (!clean) return;
    const newId = `grp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const pickedSet = new Set(createGroupSelectedWps);
    const cleanedExisting = shelf.groups.map((g) => ({
      ...g,
      worldPackIds: g.worldPackIds.filter((id) => !pickedSet.has(id)),
    }));
    const newGroup: UiShelfGroup = {
      id: newId,
      name: clean,
      worldPackIds: createGroupSelectedWps,
      createdAt: Date.now(),
    };
    onShelfChange({ groups: [...cleanedExisting, newGroup] });
    setCreateGroupOpen(false);
    setCreateGroupName('');
    setCreateGroupSelectedWps([]);
    pushSuccess(`已新建分组「${clean}」`);
  };

  const handleCreateGroupAndAssign = (wpId: string) => {
    const clean = inlineNewGroupName.trim().slice(0, 32);
    if (!clean) return;
    const newId = `grp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const cleanedExisting = shelf.groups.map((g) => ({
      ...g,
      worldPackIds: g.worldPackIds.filter((id) => id !== wpId),
    }));
    const newGroup: UiShelfGroup = {
      id: newId,
      name: clean,
      worldPackIds: [wpId],
      createdAt: Date.now(),
    };
    onShelfChange({ groups: [...cleanedExisting, newGroup] });
    setInlineNewGroupName('');
    setAssignGroupWp(null);
    pushSuccess(`已移入新建分组「${clean}」`);
  };

  const handleCommitRenameGroup = () => {
    if (!openGroup) return;
    const clean = groupRenameDraft.trim().slice(0, 32);
    if (!clean) return;
    onShelfChange({
      groups: shelf.groups.map((g) => (g.id === openGroup.group.id ? { ...g, name: clean } : g)),
    });
    setRenamingGroup(false);
    pushSuccess(`分组已重命名为「${clean}」`);
  };

  const handleDissolveGroup = () => {
    if (!openGroup) return;
    const name = openGroup.group.name;
    onShelfChange({
      groups: shelf.groups.filter((g) => g.id !== openGroup.group.id),
    });
    setOpenGroupId(null);
    setConfirmDissolveGroup(false);
    setAddingToGroup(false);
    pushSuccess(`已解散分组「${name}」，组内作品已放回书架`);
  };

  const toggleWorkInOpenGroup = (wpId: string) => {
    if (!openGroup) return;
    const inThisGroup = openGroup.group.worldPackIds.includes(wpId);
    if (inThisGroup) {
      assignWorkToGroup(wpId, null);
    } else {
      assignWorkToGroup(wpId, openGroup.group.id);
    }
  };

  // ==================== 标签编辑 ====================

  const openTagEditor = (wp: WorldPackListItem) => {
    setTagEditorWp(wp);
    setTagDraftList(deriveWorkTags(wp));
    setTagInput('');
  };

  const appendDraftTag = (raw: string) => {
    const parts = raw
      .split(/[,，\s/]+/)
      .map((t) => t.trim().slice(0, 20))
      .filter(Boolean);
    if (parts.length === 0) return;
    setTagDraftList((prev) => {
      const seen = new Set(prev);
      const next = [...prev];
      for (const p of parts) {
        if (!seen.has(p) && next.length < 20) {
          seen.add(p);
          next.push(p);
        }
      }
      return next;
    });
    setTagInput('');
  };

  const handleSaveTags = async () => {
    if (!tagEditorWp) return;
    setBusy(`tags:${tagEditorWp.id}`);
    try {
      const pending = tagInput
        .split(/[,，\s/]+/)
        .map((t) => t.trim().slice(0, 20))
        .filter(Boolean);
      const merged = Array.from(new Set([...tagDraftList, ...pending])).slice(0, 20);
      await api.updateWorldPackMeta(tagEditorWp.id, { tags: merged });
      setTagEditorWp(null);
      await onRefresh();
      pushSuccess('作品标签已更新');
    } catch (err) {
      onError('编辑标签', '保存作品标签失败', err);
    } finally {
      setBusy(null);
    }
  };

  // ==================== 封面与背景图弹窗 ====================

  const openAppearance = async (wp: WorldPackListItem) => {
    setAppearanceFor(wp);
    setAppearanceDetail(null);
    setLoadingAppearance(true);
    try {
      const detail = await api.getWorldPack(wp.id);
      setAppearanceDetail(detail);
    } catch (err) {
      onError('作品外观', '读取作品外观配置失败', err);
    } finally {
      setLoadingAppearance(false);
    }
  };

  const regions = useMemo(() => {
    if (!appearanceDetail || !resolveWorldCapabilities(appearanceDetail.meta).regions) return [] as string[];
    const set = new Set<string>();
    for (const r of appearanceDetail.meta.regions || []) {
      const name = (r.name || '').trim();
      if (name && name !== '通用') set.add(name);
    }
    for (const e of appearanceDetail.entities) {
      const name = (e.region || '').trim();
      if (name && name !== '通用') set.add(name);
    }
    return Array.from(set).sort();
  }, [appearanceDetail]);

  // ==================== 共享渲染组件 ====================

  const renderCoverSurface = (wp: WorldPackListItem, compact = false) => {
    const cover = wp.uiConfig?.coverAsset;
    const coverKey = `${wp.id}:${cover}`;
    if (cover && !failedCovers.has(coverKey)) {
      return (
        <img
          src={assetUrl(cover)}
          alt={wp.title}
          onError={() =>
            setFailedCovers((previous) => {
              if (previous.has(coverKey)) return previous;
              return new Set(previous).add(coverKey);
            })
          }
          className="pointer-events-none h-full w-full select-none object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          loading="lazy"
        />
      );
    }
    const hash = Array.from(wp.id).reduce((total, character) => total + character.charCodeAt(0), 0);
    const hue = hash % 360;
    return (
      <div
        className="pointer-events-none flex h-full w-full select-none flex-col items-center justify-center p-2 text-center"
        style={{
          background: `linear-gradient(155deg, hsl(${hue} 42% 28% / 0.72), var(--bg-page))`,
        }}
      >
        <span
          className={compact ? 'text-base font-semibold' : 'text-2xl font-semibold sm:text-3xl'}
          style={{ color: 'var(--accent-primary)', fontFamily: 'var(--font-serif)' }}
        >
          {wp.title.slice(0, 1)}
        </span>
        {!compact && (
          <span
            className="mt-1.5 line-clamp-2 text-[10px] leading-snug opacity-75"
            style={{ color: 'var(--text-secondary)' }}
          >
            {(wp.tags && wp.tags[0]) || (wp.description || '').slice(0, 18) || '互动叙事'}
          </span>
        )}
      </div>
    );
  };

  const renderWorkCard = (wp: WorldPackListItem, opts?: { fromGroupId?: string; showGroupBadge?: boolean }) => {
    const stats = workStatsMap.get(wp.id);
    const isCurrent = wp.id === activeWorldPackId;
    const isOpening = busy === `open:${wp.id}`;
    const grp = opts?.showGroupBadge ? groupByWpId.get(wp.id) : undefined;
    const saveCount = stats?.saveCount ?? 0;
    const progressText =
      stats && stats.latestTurnCount !== null ? `${stats.latestTurnCount}${terminology.turnUnit}` : '新';
    const lastActiveText = stats?.lastActiveAt ? new Date(stats.lastActiveAt).toLocaleDateString('zh-CN') : '尚未游玩';

    return (
      <div key={wp.id} className="group flex flex-col">
        <div
          className="relative aspect-[3/4] w-full overflow-hidden rounded-xl border transition-all duration-150 active:scale-[0.98]"
          style={{
            background: 'var(--bg-elevated)',
            borderColor: isCurrent ? 'var(--accent-primary)' : 'var(--border-subtle)',
            boxShadow: isCurrent
              ? '0 0 0 2px var(--accent-primary-soft), var(--page-shadow)'
              : 'var(--page-shadow)',
          }}
          title={`点击打开《${wp.title}》`}
        >
          {renderCoverSurface(wp)}

          <button
            type="button"
            onClick={() => void handleOpenWorkClick(wp)}
            className="absolute inset-0 z-[1] h-full w-full cursor-pointer rounded-[inherit] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent-primary)]"
            aria-label={`打开《${wp.title}》`}
          />

          {/* 右下角极简进度角标 */}
          <span
            className="df-tabular pointer-events-none absolute bottom-1.5 right-1.5 z-[2] rounded-md px-1.5 py-0.5 text-[11px] font-medium leading-none backdrop-blur-xs"
            style={{
              background: isCurrent ? 'var(--accent-primary)' : 'rgba(0, 0, 0, 0.56)',
              color: isCurrent ? 'var(--accent-primary-contrast)' : '#ffffff',
            }}
          >
            {saveCount} 档 · {progressText}
          </span>

          {/* 搜索态命中分组内的归属轻标识 */}
          {grp && (
            <span
              className="pointer-events-none absolute left-1.5 top-1.5 z-[2] max-w-[68%] truncate rounded-md px-1.5 py-0.5 text-[11px] font-medium leading-none backdrop-blur-xs"
              style={{ background: 'rgba(0, 0, 0, 0.56)', color: '#ffffff' }}
            >
              {grp.name}
            </span>
          )}

          {/* 右上角轻量操作菜单按钮 */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              const rect = e.currentTarget.getBoundingClientRect();
              setActionMenu({ wp, rect, fromGroupId: opts?.fromGroupId });
            }}
            aria-label={`更多操作 ${wp.title}`}
            title="作品操作菜单"
            className={`absolute right-1.5 top-1.5 z-10 inline-flex h-9 w-9 items-center justify-center rounded-full backdrop-blur-xs transition-opacity ${
              isMobile
                ? 'opacity-85'
                : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'
            }`}
            style={{
              background: 'rgba(0, 0, 0, 0.48)',
              color: '#ffffff',
            }}
          >
            <MoreHorizontal className="h-3.5 w-3.5" />
          </button>

          {isOpening && (
            <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/45 backdrop-blur-[1px]">
              <RefreshCw className="h-5 w-5 animate-spin text-white" />
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => void handleOpenWorkClick(wp)}
          className="mt-1.5 line-clamp-2 w-full text-left text-[12px] font-medium leading-[1.35] transition-colors hover:text-[var(--accent-primary)] sm:text-[13px]"
          style={{ color: isCurrent ? 'var(--accent-primary)' : 'var(--text-main)' }}
          title={wp.title}
        >
          {wp.title}
        </button>
        {wp.description && (
          <div className="mt-0.5 line-clamp-1 text-[10.5px]" style={{ color: 'var(--text-muted)' }} title={wp.description}>
            {wp.description}
          </div>
        )}
        <div className="mt-0.5 truncate text-[10.5px]" style={{ color: 'var(--text-muted)' }} title={`最近游玩：${lastActiveText}`}>
          {saveCount} 个存档 · {lastActiveText}
        </div>
      </div>
    );
  };

  const renderGroupCard = (entry: EnrichedGroup) => {
    const { group, members } = entry;
    if (members.length === 0) {
      return (
        <div key={group.id} className="flex flex-col">
          <button type="button" onClick={() => setOpenGroupId(group.id)} className="flex aspect-[3/4] w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed p-3 text-center" style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-page)' }}>
            <Folder className="h-7 w-7" style={{ color: 'var(--accent-primary)' }} />
            <span className="text-xs font-medium" style={{ color: 'var(--text-main)' }}>{group.name}</span>
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>空分组 · 点击添加作品</span>
          </button>
        </div>
      );
    }
    const thumbs = members.slice(0, 4);
    const slots = [0, 1, 2, 3];
    return (
      <div key={group.id} className="group flex flex-col">
        <div
          role="button"
          tabIndex={0}
          onClick={() => {
            setOpenGroupId(group.id);
            setRenamingGroup(false);
            setGroupRenameDraft(group.name);
            setConfirmDissolveGroup(false);
            setAddingToGroup(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setOpenGroupId(group.id);
              setRenamingGroup(false);
              setGroupRenameDraft(group.name);
              setConfirmDissolveGroup(false);
              setAddingToGroup(false);
            }
          }}
          className="relative aspect-[3/4] w-full cursor-pointer overflow-hidden rounded-xl border p-1.5 transition-all duration-150 hover:border-[var(--border-strong)] active:scale-[0.98] sm:p-2"
          style={{
            background: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
            boxShadow: 'var(--page-shadow)',
          }}
          title={`打开分组「${group.name}」（共 ${members.length} 部作品）`}
        >
          <div className="grid h-full w-full grid-cols-2 grid-rows-2 gap-1 sm:gap-1.5">
            {slots.map((idx) => {
              const member = thumbs[idx];
              if (!member) {
                return (
                  <div
                    key={idx}
                    className="h-full w-full rounded-md"
                    style={{ background: 'color-mix(in srgb, var(--bg-page) 68%, transparent)' }}
                  />
                );
              }
              return (
                <div
                  key={member.id}
                  className="h-full w-full overflow-hidden rounded-md"
                  style={{ background: 'var(--bg-page)' }}
                >
                  {renderCoverSurface(member, true)}
                </div>
              );
            })}
          </div>

          <span
            className="df-tabular pointer-events-none absolute bottom-1.5 right-1.5 z-[2] rounded-md px-1.5 py-0.5 text-[11px] font-medium leading-none backdrop-blur-xs"
            style={{ background: 'rgba(0, 0, 0, 0.56)', color: '#ffffff' }}
          >
            {members.length}
          </span>
        </div>

        <button
          type="button"
          onClick={() => {
            setOpenGroupId(group.id);
            setRenamingGroup(false);
            setGroupRenameDraft(group.name);
            setConfirmDissolveGroup(false);
            setAddingToGroup(false);
          }}
          className="mt-1.5 line-clamp-2 w-full text-left text-[12px] font-medium leading-[1.35] transition-colors hover:text-[var(--accent-primary)] sm:text-[13px]"
          style={{ color: 'var(--text-main)' }}
          title={group.name}
        >
          {group.name}
        </button>
      </div>
    );
  };

  const renderMobileWorkRow = (wp: WorldPackListItem, showGroupBadge = false) => {
    const stats = workStatsMap.get(wp.id);
    const tags = (workTagsMap.get(wp.id) || []).slice(0, 3);
    const isCurrent = wp.id === activeWorldPackId;
    const grp = showGroupBadge ? groupByWpId.get(wp.id) : undefined;
    const progressText =
      stats && stats.latestTurnCount !== null
        ? `第 ${stats.latestTurnCount} ${terminology.turnUnit}`
        : '尚未开篇';
    const lastActiveText = stats?.lastActiveAt ? new Date(stats.lastActiveAt).toLocaleDateString('zh-CN') : '尚未游玩';

    return (
      <div
        key={wp.id}
        className="relative flex cursor-pointer items-center gap-3 rounded-xl border p-2.5 transition-colors active:scale-[0.99]"
        style={{
          background: 'var(--bg-page)',
          borderColor: isCurrent ? 'var(--accent-primary)' : 'var(--border-subtle)',
          boxShadow: 'var(--page-shadow)',
        }}
      >
        <button type="button" onClick={() => void handleOpenWorkClick(wp)} className="absolute inset-0 z-[1] cursor-pointer rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent-primary)]" aria-label={`打开《${wp.title}》`} />
        <div
          className="pointer-events-none relative h-[72px] w-[54px] shrink-0 overflow-hidden rounded-lg border"
          style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-elevated)' }}
        >
          {renderCoverSurface(wp, true)}
        </div>
        <div className="pointer-events-none min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-1.5">
            <span
              className="truncate text-[13px] font-semibold"
              style={{ color: isCurrent ? 'var(--accent-primary)' : 'var(--text-main)' }}
            >
              {wp.title}
            </span>
            {grp && (
              <span
                className="df-pill h-4 shrink-0 px-1.5 text-[11px]"
                style={{ background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}
              >
                {grp.name}
              </span>
            )}
          </div>
          {wp.description && (
            <div className="line-clamp-1 text-[11px]" style={{ color: 'var(--text-muted)' }} title={wp.description}>
              {wp.description}
            </div>
          )}
          {tags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              {tags.map((t) => (
                <span
                  key={t}
                  className="df-pill h-4 px-1.5 text-[11px]"
                  style={{ background: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}
                >
                  {t}
                </span>
              ))}
            </div>
          )}
          <div className="truncate text-[11px]" style={{ color: 'var(--text-muted)' }}>
            {[wp.protagonistName, progressText].filter(Boolean).join(' · ')}
          </div>
          <div className="truncate text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
            {stats?.saveCount ?? 0} 个存档 · {lastActiveText}
          </div>
        </div>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            setActionMenu({ wp, rect });
          }}
          aria-label={`更多操作 ${wp.title}`}
          className="df-btn-ghost relative z-10 h-9 w-9 shrink-0 p-0"
          style={{ color: 'var(--text-muted)' }}
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>
      </div>
    );
  };

  const renderMobileGroupRow = (entry: EnrichedGroup) => {
    const { group, members } = entry;
    if (members.length === 0) {
      return (
        <button key={group.id} type="button" onClick={() => setOpenGroupId(group.id)} className="flex w-full items-center gap-3 rounded-xl border border-dashed p-3 text-left" style={{ borderColor: 'var(--border-strong)' }}>
          <Folder className="h-6 w-6" style={{ color: 'var(--accent-primary)' }} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs font-semibold" style={{ color: 'var(--text-main)' }}>{group.name}</span>
            <span className="block text-[11px]" style={{ color: 'var(--text-muted)' }}>空分组 · 点击添加作品</span>
          </span>
          <ChevronRight className="h-4 w-4" style={{ color: 'var(--text-muted)' }} />
        </button>
      );
    }
    const thumbs = members.slice(0, 4);
    const previewNames = members
      .slice(0, 3)
      .map((m) => m.title.split(/[（(]/)[0].trim())
      .join('、');

    return (
      <div
        key={group.id}
        role="button"
        tabIndex={0}
        onClick={() => {
          setOpenGroupId(group.id);
          setRenamingGroup(false);
          setGroupRenameDraft(group.name);
          setConfirmDissolveGroup(false);
          setAddingToGroup(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpenGroupId(group.id);
            setRenamingGroup(false);
            setGroupRenameDraft(group.name);
            setConfirmDissolveGroup(false);
            setAddingToGroup(false);
          }
        }}
        className="flex cursor-pointer items-center gap-3 rounded-xl border p-2.5 transition-colors active:scale-[0.99]"
        style={{
          background: 'var(--bg-page)',
          borderColor: 'var(--border-subtle)',
          boxShadow: 'var(--page-shadow)',
        }}
      >
        <div
          className="grid h-[72px] w-[54px] shrink-0 grid-cols-2 grid-rows-2 gap-0.5 rounded-lg border p-1"
          style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-elevated)' }}
        >
          {[0, 1, 2, 3].map((idx) => {
            const m = thumbs[idx];
            if (!m) {
              return (
                <div
                  key={idx}
                  className="h-full w-full rounded-[3px]"
                  style={{ background: 'color-mix(in srgb, var(--bg-page) 68%, transparent)' }}
                />
              );
            }
            return (
              <div key={m.id} className="h-full w-full overflow-hidden rounded-[3px]">
                {renderCoverSurface(m, true)}
              </div>
            );
          })}
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-1.5">
            <Folder className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-primary)' }} />
            <span className="truncate text-[13px] font-semibold" style={{ color: 'var(--text-main)' }}>
              {group.name}
            </span>
            <span
              className="df-pill df-tabular h-4 shrink-0 px-1.5 text-[11px]"
              style={{ background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}
            >
              {members.length} 本
            </span>
          </div>
          <div className="line-clamp-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            {previewNames || '空分组 · 点击添加作品'}
          </div>
        </div>
        <ChevronRight className="h-4 w-4 shrink-0" style={{ color: 'var(--text-muted)' }} />
      </div>
    );
  };

  // ==================== 作品操作菜单内容 ====================

  const renderActionMenuItems = (wp: WorldPackListItem, fromGroupId?: string) => {
    const currentGroup = groupByWpId.get(wp.id);
    return (
      <div className="space-y-0.5 text-xs">
        <button
          type="button"
          onClick={() => {
            setActionMenu(null);
            onEnterStudio(wp.id);
          }}
          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
          style={{ color: 'var(--text-main)' }}
        >
          <Layers className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-primary)' }} />
          <span>编辑作品</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActionMenu(null);
            setSaveManagerWp(wp);
          }}
          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
          style={{ color: 'var(--text-main)' }}
        >
          <Archive className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-primary)' }} />
          <span>管理存档 ({workStatsMap.get(wp.id)?.saveCount ?? 0})</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActionMenu(null);
            const pinned = shelf.pinnedWorldPackIds.includes(wp.id);
            onShelfChange({ pinnedWorldPackIds: pinned ? shelf.pinnedWorldPackIds.filter((id) => id !== wp.id) : [...shelf.pinnedWorldPackIds, wp.id].slice(0, 60) });
          }}
          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
          style={{ color: 'var(--text-main)' }}
        >
          <Pin className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-primary)' }} />
          <span>{shelf.pinnedWorldPackIds.includes(wp.id) ? '取消置顶' : '置顶作品'}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActionMenu(null);
            void openAppearance(wp);
          }}
          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
          style={{ color: 'var(--text-main)' }}
        >
          <Palette className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-primary)' }} />
          <span>封面与背景图</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActionMenu(null);
            openTagEditor(wp);
          }}
          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
          style={{ color: 'var(--text-main)' }}
        >
          <Tag className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-primary)' }} />
          <span>编辑标签</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActionMenu(null);
            setInlineNewGroupName('');
            setAssignGroupWp(wp);
          }}
          className="flex w-full items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
          style={{ color: 'var(--text-main)' }}
        >
          <span className="flex items-center gap-2.5">
            <Folder className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-primary)' }} />
            <span>{currentGroup ? '调整分组' : '移入分组'}</span>
          </span>
          {currentGroup && (
            <span className="max-w-[90px] truncate text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              {currentGroup.name}
            </span>
          )}
        </button>

        {fromGroupId && (
          <button
            type="button"
            onClick={() => {
              setActionMenu(null);
              assignWorkToGroup(wp.id, null);
              pushSuccess(`已将《${wp.title}》移出分组`);
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-secondary)' }}
          >
            <X className="h-3.5 w-3.5 shrink-0" />
            <span>移出本分组</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            setActionMenu(null);
            onOpenNewSaveModal(wp.id);
          }}
          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
          style={{ color: 'var(--text-main)' }}
        >
          <Plus className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-secondary)' }} />
          <span>开始游玩</span>
        </button>

        <a
          href={api.exportWorldPackUrl(wp.id)}
          download
          onClick={() => setActionMenu(null)}
          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
          style={{ color: 'var(--text-main)' }}
        >
          <Download className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
          <span>导出作品包</span>
        </a>

        <div className="my-1 h-px" style={{ background: 'var(--border-subtle)' }} />

        <button
          type="button"
          onClick={() => {
            setActionMenu(null);
            setDeleteTargetWp(wp);
          }}
          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left font-medium transition-colors hover:bg-[var(--accent-danger-soft)]"
          style={{ color: 'var(--accent-danger)' }}
        >
          <Trash2 className="h-3.5 w-3.5 shrink-0" />
          <span>删除作品</span>
        </button>
      </div>
    );
  };

  const desktopMenuStyle = useMemo<React.CSSProperties>(() => {
    if (!actionMenu?.rect) return {};
    const rect = actionMenu.rect;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
    const width = 188;
    const estHeight = 296;
    let left = rect.right - width;
    if (left < 12) left = rect.left;
    if (left + width > vw - 12) left = vw - width - 12;
    const openUpward = vh - rect.bottom < estHeight && rect.top > vh - rect.bottom;
    return openUpward
      ? { position: 'fixed', left, bottom: vh - rect.top + 6, width, zIndex: 10050 }
      : { position: 'fixed', left, top: rect.bottom + 6, width, zIndex: 10050 };
  }, [actionMenu]);

  // ==================== 主渲染 ====================

  const deleteSaveCount = deleteTargetWp ? (workStatsMap.get(deleteTargetWp.id)?.saveCount ?? 0) : 0;
  const shelfViewMode = isMobile ? shelf.mobileViewMode : shelf.desktopViewMode;

  return (
    <div className="df-canvas flex-1 overflow-y-auto">
      <div className="mx-auto max-w-[1280px] space-y-3 p-3 sm:space-y-5 sm:p-7">
        {/* 顶栏 */}
        <header className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-baseline gap-2 sm:gap-2.5">
            <h1 className="truncate text-[16px] font-semibold sm:text-lg" style={{ color: 'var(--text-main)' }}>
              作品书架
            </h1>
            <span className="df-tabular shrink-0 text-[11.5px] sm:hidden" style={{ color: 'var(--text-muted)' }}>
              {worldpacks.length} 部
            </span>
            <span className="df-tabular hidden text-[11.5px] sm:inline" style={{ color: 'var(--text-muted)' }}>
              {worldpacks.length} 部作品
              {sortedGroups.length > 0 ? ` · ${sortedGroups.length} 个分组` : ''}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              data-testid="open-persona-manager-btn"
              onClick={() => setPersonaManagerOpen(true)}
              className="df-btn h-8 gap-1 px-2.5 text-xs sm:gap-1.5 sm:px-3"
              title="管理全局玩家面具（新建存档时可直接选用）"
            >
              <Users className="h-3.5 w-3.5" />
              <span>我的面具</span>
            </button>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="df-btn-primary h-8 gap-1 px-2.5 text-xs sm:gap-1.5 sm:px-3"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>新建作品</span>
            </button>
            {isMobile ? (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setMobileHeaderMenuOpen((v) => !v)}
                  className="df-btn h-8 w-8 p-0 text-xs"
                  title="导入作品、导入存档或新建分组"
                  aria-label="更多书架操作"
                  aria-expanded={mobileHeaderMenuOpen}
                  data-testid="mobile-library-more-btn"
                >
                  <MoreHorizontal className="h-4 w-4" />
                </button>
                {mobileHeaderMenuOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-30"
                      onClick={() => setMobileHeaderMenuOpen(false)}
                    />
                    <div
                      role="menu"
                      className="df-popover df-popover-in absolute right-0 top-full z-40 mt-1.5 w-44 space-y-0.5 p-1.5 text-xs"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        disabled={busy === 'import-wp'}
                        onClick={() => {
                          setMobileHeaderMenuOpen(false);
                          wpImportRef.current?.click();
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
                        style={{ color: 'var(--text-main)' }}
                      >
                        <FileUp className="h-3.5 w-3.5" />
                        <span>{busy === 'import-wp' ? '导入中…' : '导入作品 (.sqlite)'}</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={busy === 'import-save'}
                        onClick={() => {
                          setMobileHeaderMenuOpen(false);
                          saveImportRef.current?.click();
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
                        style={{ color: 'var(--text-main)' }}
                      >
                        <FileUp className="h-3.5 w-3.5" />
                        <span>{busy === 'import-save' ? '导入中…' : '导入存档 (.sqlite)'}</span>
                      </button>
                      <div className="my-1 h-px" style={{ background: 'var(--border-subtle)' }} />
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMobileHeaderMenuOpen(false);
                          setCreateGroupName('');
                          setCreateGroupSelectedWps([]);
                          setCreateGroupOpen(true);
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
                        style={{ color: 'var(--text-main)' }}
                      >
                        <FolderPlus className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />
                        <span>新建分组</span>
                      </button>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <>
                <button
                  type="button"
                  disabled={busy === 'import-wp'}
                  onClick={() => wpImportRef.current?.click()}
                  className="df-btn h-8 gap-1.5 px-3 text-xs"
                  title="导入作品包（支持 .worldpack.sqlite 与工坊导出的 .worldpack.json）"
                >
                  <FileUp className="h-3.5 w-3.5" />
                  <span>{busy === 'import-wp' ? '导入中…' : '导入作品'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCreateGroupName('');
                    setCreateGroupSelectedWps([]);
                    setCreateGroupOpen(true);
                  }}
                  className="df-btn-ghost h-8 gap-1.5 px-2.5 text-xs"
                  title="新建书架分组"
                >
                  <FolderPlus className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />
                  <span>新建分组</span>
                </button>
                <button
                  type="button"
                  disabled={busy === 'import-save'}
                  onClick={() => saveImportRef.current?.click()}
                  className="df-btn h-8 gap-1.5 px-3 text-xs"
                  title="导入存档备份（.sqlite），与作品包导入区分"
                >
                  <FileUp className="h-3.5 w-3.5" />
                  <span>{busy === 'import-save' ? '导入中…' : '导入存档'}</span>
                </button>
              </>
            )}
            <input
              ref={wpImportRef}
              type="file"
              accept=".sqlite,.json,application/json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleImportWorldPack(f);
              }}
            />
            <input
              ref={saveImportRef}
              type="file"
              accept=".sqlite"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleImportSave(f);
              }}
            />
          </div>
        </header>

        {/* 搜索 + 排序 + 视图切换 */}
        {worldpacks.length > 0 && (
          <div className="space-y-2.5">
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
              <div className="relative min-w-0 w-full sm:w-auto sm:flex-1 sm:max-w-sm">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
                  style={{ color: 'var(--text-muted)' }}
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="搜索作品、标签或主角…"
                  className="df-input h-8 w-full pl-8 pr-7 text-xs"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="清空搜索"
                    className="absolute right-1.5 top-1/2 inline-flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded opacity-70 hover:opacity-100"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 sm:contents">
                <DfSelect
                  value={shelf.sortBy}
                  onChange={(value) => onShelfChange({ sortBy: value as UiShelfSettings['sortBy'] })}
                  size="sm"
                  variant="subtle"
                  className="min-w-0 flex-1 sm:w-36 sm:flex-none"
                  title="作品排序"
                  options={[
                    { value: 'recent', label: '最近活跃' },
                    { value: 'created', label: '最新创建' },
                    { value: 'title', label: '按名称' },
                    { value: 'turns', label: '按章节数' },
                  ]}
                />
                <div className="df-segmented shrink-0" aria-label="切换书架视图">
                  <button type="button" data-active={shelfViewMode === 'grid'} onClick={() => onShelfChange(isMobile ? { mobileViewMode: 'grid' } : { desktopViewMode: 'grid' })} className="df-segmented-item h-7 w-8 p-0" style={{ color: shelfViewMode === 'grid' ? 'var(--accent-primary)' : 'var(--text-muted)' }} title="封面网格" aria-label="封面网格">
                    <LayoutGrid className="h-3.5 w-3.5" />
                  </button>
                  <button type="button" data-active={shelfViewMode === 'list'} onClick={() => onShelfChange(isMobile ? { mobileViewMode: 'list' } : { desktopViewMode: 'list' })} className="df-segmented-item h-7 w-8 p-0" style={{ color: shelfViewMode === 'list' ? 'var(--accent-primary)' : 'var(--text-muted)' }} title="详情列表" aria-label="详情列表">
                    <List className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {allTags.length > 0 && (
              <div className="df-hscroll flex items-center gap-1.5 py-0.5">
                <button
                  type="button"
                  onClick={() => setSelectedTag(null)}
                  className="df-pill h-6 shrink-0 px-2.5 text-[11px] font-medium transition-colors"
                  style={{
                    background: selectedTag === null ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                    color: selectedTag === null ? 'var(--accent-primary)' : 'var(--text-secondary)',
                  }}
                >
                  全部
                </button>
                {allTags.map(({ tag }) => {
                  const active = selectedTag === tag;
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setSelectedTag(active ? null : tag)}
                      className="df-pill h-6 shrink-0 px-2.5 text-[11px] font-medium transition-colors"
                      style={{
                        background: active ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                        color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
                      }}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* 主书架内容区 */}
        {worldpacks.length === 0 ? (
          <div className="df-surface flex flex-col items-center gap-3 p-10 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
            <Folder className="h-9 w-9" style={{ color: 'var(--accent-primary)' }} />
            <span>书架空空如也。新建一部作品，或导入已有作品包。</span>
            <div className="flex flex-wrap justify-center gap-2">
              <button type="button" onClick={() => setCreateOpen(true)} className="df-btn-primary h-8 px-3.5 text-xs"><Plus className="h-3.5 w-3.5" />新建作品</button>
              <button type="button" onClick={() => wpImportRef.current?.click()} className="df-btn h-8 px-3.5 text-xs"><FileUp className="h-3.5 w-3.5" />导入作品包</button>
            </div>
          </div>
        ) : isFiltering ? (
          filteredWorks.length === 0 ? (
            <div className="df-surface space-y-2 p-8 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
              <div>没有找到匹配的作品</div>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSelectedTag(null);
                }}
                className="df-btn h-7 px-3 text-[11px]"
                style={{ color: 'var(--accent-primary)' }}
              >
                清除筛选条件
              </button>
            </div>
          ) : shelfViewMode === 'list' ? (
            <div className="space-y-2.5">
              {filteredWorks.map((wp) => renderMobileWorkRow(wp, true))}
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-x-2.5 gap-y-4 sm:grid-cols-4 sm:gap-x-4 sm:gap-y-5 lg:grid-cols-5 xl:grid-cols-6">
              {filteredWorks.map((wp) => renderWorkCard(wp, { showGroupBadge: true }))}
            </div>
          )
        ) : shelfViewMode === 'list' ? (
          <div className="space-y-2.5">
            {sortedGroups.map((entry) => renderMobileGroupRow(entry))}
            {sortedUngrouped.map((wp) => renderMobileWorkRow(wp))}
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-x-2.5 gap-y-4 sm:grid-cols-4 sm:gap-x-4 sm:gap-y-5 lg:grid-cols-5 xl:grid-cols-6">
            {sortedGroups.map((entry) => renderGroupCard(entry))}
            {sortedUngrouped.map((wp) => renderWorkCard(wp))}
          </div>
        )}
      </div>

      {/* 作品操作菜单：桌面端锚定浮层 / 移动端 Bottom Sheet */}
      {actionMenu &&
        createPortal(
          isMobile ? (
            <div
              className="fixed inset-0 z-[10050] flex flex-col justify-end bg-black/50 backdrop-blur-[1px]"
              onClick={() => setActionMenu(null)}
            >
              <div
                ref={menuRef}
                className="df-popover df-sheet-in flex max-h-[80dvh] flex-col rounded-b-none rounded-t-2xl"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex shrink-0 items-center justify-center pb-1 pt-2.5">
                  <span
                    className="h-1 w-9 rounded-full"
                    style={{ background: 'var(--border-strong)', opacity: 0.5 }}
                  />
                </div>
                <div
                  className="flex shrink-0 items-center justify-between border-b px-4 pb-2.5 pt-1"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <span className="truncate text-[13px] font-semibold" style={{ color: 'var(--text-main)' }}>
                    {actionMenu.wp.title}
                  </span>
                  <button
                    type="button"
                    onClick={() => setActionMenu(null)}
                    className="df-btn-ghost h-7 w-7 shrink-0 p-0"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div
                  className="min-h-0 flex-1 overflow-y-auto p-3"
                  style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom))' }}
                >
                  {renderActionMenuItems(actionMenu.wp, actionMenu.fromGroupId)}
                </div>
              </div>
            </div>
          ) : (
            <div
              ref={menuRef}
              style={desktopMenuStyle}
              className="df-popover df-popover-in p-1.5"
              onClick={(e) => e.stopPropagation()}
            >
              {renderActionMenuItems(actionMenu.wp, actionMenu.fromGroupId)}
            </div>
          ),
          document.body,
        )}

      {/* 作品存档管理面板 */}
      {saveManagerWp && (
        <DialogModal
          open
          onClose={() => setSaveManagerWp(null)}
          title={`${saveManagerWp.title} · 存档管理`}
          description="切换续玩、新建、重命名、导出正文、备份或删除存档。"
          size="lg"
          footer={
            <>
              <button type="button" className="df-btn h-9 px-4 text-xs" onClick={() => setSaveManagerWp(null)}>关闭</button>
              <button type="button" className="df-btn-primary h-9 px-4 text-xs" onClick={() => { setSaveManagerWp(null); onOpenNewSaveModal(saveManagerWp.id); }}>
                <Plus className="h-3.5 w-3.5" />
                新建存档
              </button>
            </>
          }
        >
          <div className="space-y-2.5">
            {managedSaves.length === 0 ? (
              <div className="df-surface space-y-3 py-10 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                <Archive className="mx-auto h-8 w-8" style={{ color: 'var(--accent-primary)' }} />
                <div>这部作品还没有存档。</div>
                <button type="button" className="df-btn-primary h-8 px-3.5 text-xs" onClick={() => { setSaveManagerWp(null); onOpenNewSaveModal(saveManagerWp.id); }}>创建第一个存档</button>
              </div>
            ) : managedSaves.map((save) => {
              const active = save.id === activeSaveId;
              return (
                <div key={save.id} className="df-surface flex flex-wrap items-center justify-between gap-3 p-3.5" style={{ borderColor: active ? 'var(--accent-primary)' : 'transparent' }}>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-semibold" style={{ color: active ? 'var(--accent-primary)' : 'var(--text-main)' }}>{save.title}</span>
                      {active && <span className="df-badge h-5 px-1.5 text-[10px]" style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}>当前存档</span>}
                      {save.forkedFromTitle && <span className="df-badge h-5 px-1.5 text-[10px]" style={{ background: 'var(--bg-page)', color: 'var(--text-muted)' }}>分叉自 {save.forkedFromTitle}</span>}
                    </div>
                    <div className="mt-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {save.turnCount} 回 · {save.eraDate} · {save.location} · 更新于 {new Date(save.updatedAt).toLocaleString('zh-CN')}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={streaming || active}
                      onClick={() => { setSaveManagerWp(null); onSwitchSave?.(save.id); }}
                      className="df-btn h-8 px-2.5 text-[11px]"
                      style={{ color: 'var(--accent-primary)' }}
                    >
                      <BookOpen className="h-3.5 w-3.5" />
                      {active ? '正在游玩' : '切换续玩'}
                    </button>
                    <button type="button" onClick={() => { setRenameSaveTarget(save); setRenameSaveDraft(save.title); }} className="df-btn h-8 px-2.5 text-[11px]"><Pencil className="h-3.5 w-3.5" />重命名</button>
                    <a href={api.exportSaveUrl(save.id)} download className="df-btn h-8 px-2.5 text-[11px]" title="导出正文 Markdown"><FileText className="h-3.5 w-3.5" />正文</a>
                    <a href={api.backupSaveUrl(save.id)} download className="df-btn h-8 px-2.5 text-[11px]" title="备份完整 SQLite 存档"><Archive className="h-3.5 w-3.5" />备份</a>
                    <button type="button" disabled={streaming} onClick={() => setDeleteSaveTarget(save)} className="df-btn h-8 px-2.5 text-[11px]" style={{ color: 'var(--accent-danger)' }}><Trash2 className="h-3.5 w-3.5" />删除</button>
                  </div>
                </div>
              );
            })}
          </div>
        </DialogModal>
      )}

      <PromptDialog
        open={Boolean(renameSaveTarget)}
        title="重命名存档"
        label="存档名称"
        defaultValue={renameSaveDraft}
        onClose={() => setRenameSaveTarget(null)}
        onConfirm={(value) => {
          if (!renameSaveTarget || !value.trim()) return;
          const target = renameSaveTarget;
          setBusy(`rename-save:${target.id}`);
          void api.renameSave(target.id, value.trim()).then(async () => {
            await onRefresh();
            pushSuccess('存档已重命名');
            setRenameSaveTarget(null);
          }).catch((err) => onError('重命名存档', '重命名存档失败', err)).finally(() => setBusy(null));
        }}
      />
      <ConfirmDialog
        open={Boolean(deleteSaveTarget)}
        title="删除存档"
        description={deleteSaveTarget ? `确认永久删除《${deleteSaveTarget.title}》及其全部剧情、记忆与状态记录？此操作不可撤销。` : ''}
        confirmText="确认删除"
        tone="danger"
        onClose={() => setDeleteSaveTarget(null)}
        onConfirm={() => {
          if (!deleteSaveTarget) return;
          const target = deleteSaveTarget;
          setBusy(`delete-save:${target.id}`);
          void api.deleteSave(target.id).then(async () => {
            await onRefresh();
            pushSuccess('存档已删除');
            setDeleteSaveTarget(null);
          }).catch((err) => onError('删除存档', '删除存档失败', err)).finally(() => setBusy(null));
        }}
      />

      {/* 分组弹层 */}
      <DialogModal
        open={Boolean(openGroup)}
        onClose={() => {
          setOpenGroupId(null);
          setAddingToGroup(false);
          setConfirmDissolveGroup(false);
        }}
        title={openGroup ? openGroup.group.name : '作品分组'}
        description={openGroup ? openGroup.members.length + ' 部作品 · 分组仅用于整理书架' : ''}
        size="lg"
        footer={
          <>
            {openGroup && !renamingGroup && (
              <button
                type="button"
                onClick={() => {
                  setGroupRenameDraft(openGroup.group.name);
                  setRenamingGroup(true);
                }}
                className="df-btn-ghost h-8 px-2.5 text-xs"
                style={{ color: 'var(--text-muted)' }}
              >
                <Pencil className="h-3.5 w-3.5" />
                重命名
              </button>
            )}
            {openGroup && (
              <button
                type="button"
                onClick={() => setAddingToGroup((value) => !value)}
                className={addingToGroup ? 'df-btn-primary h-8 px-2.5 text-xs' : 'df-btn h-8 px-2.5 text-xs'}
              >
                {addingToGroup ? '完成调整' : '添加/调整作品'}
              </button>
            )}
            {openGroup && (confirmDissolveGroup ? (
              <>
                <button type="button" onClick={() => setConfirmDissolveGroup(false)} className="df-btn-ghost h-8 px-2.5 text-xs">取消</button>
                <button type="button" onClick={handleDissolveGroup} className="df-btn h-8 px-2.5 text-xs font-semibold" style={{ background: 'var(--accent-danger-soft)', color: 'var(--accent-danger)' }}>确认解散</button>
              </>
            ) : (
              <button type="button" onClick={() => setConfirmDissolveGroup(true)} className="df-btn-ghost h-8 px-2.5 text-xs" style={{ color: 'var(--text-muted)' }}>解散分组</button>
            ))}
            <button type="button" onClick={() => { setOpenGroupId(null); setAddingToGroup(false); setConfirmDissolveGroup(false); }} className="df-btn h-8 px-3 text-xs">关闭</button>
          </>
        }
      >
        {openGroup && (
          <div className="space-y-3">
            {renamingGroup && (
              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  type="text"
                  value={groupRenameDraft}
                  onChange={(event) => setGroupRenameDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') handleCommitRenameGroup();
                    if (event.key === 'Escape') {
                      event.preventDefault();
                      event.stopPropagation();
                      setRenamingGroup(false);
                    }
                  }}
                  maxLength={32}
                  className="df-input h-8 min-w-0 flex-1 px-2.5 text-xs"
                />
                <button type="button" onClick={handleCommitRenameGroup} className="df-btn-primary h-8 px-2.5 text-xs">保存</button>
                <button type="button" onClick={() => setRenamingGroup(false)} className="df-btn-ghost h-8 px-2 text-xs">取消</button>
              </div>
            )}
            {addingToGroup ? (
              <div className="space-y-2">
                <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>每部作品至多属于 1 个分组；勾选其他分组的作品会自动将其调入本组。</div>
                <div className="space-y-1.5">
                  {worldpacks.map((wp) => {
                    const inThis = openGroup.group.worldPackIds.includes(wp.id);
                    const otherGroup = !inThis ? groupByWpId.get(wp.id) : undefined;
                    return (
                      <button
                        key={wp.id}
                        type="button"
                        onClick={() => toggleWorkInOpenGroup(wp.id)}
                        className="flex w-full items-center gap-2.5 rounded-xl border px-3 py-2 text-left text-xs transition-colors"
                        style={{ background: inThis ? 'var(--accent-primary-soft)' : 'var(--bg-page)', borderColor: inThis ? 'var(--border-strong)' : 'var(--border-subtle)' }}
                      >
                        <div className="h-10 w-[30px] shrink-0 overflow-hidden rounded">{renderCoverSurface(wp, true)}</div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium" style={{ color: 'var(--text-main)' }}>{wp.title}</div>
                          {otherGroup && <div className="truncate text-[10.5px]" style={{ color: 'var(--text-muted)' }}>当前在「{otherGroup.name}」</div>}
                        </div>
                        <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border" style={{ borderColor: inThis ? 'var(--accent-primary)' : 'var(--border-subtle)', background: inThis ? 'var(--accent-primary)' : 'transparent', color: 'var(--accent-primary-contrast)' }}>
                          {inThis && <Check className="h-3.5 w-3.5" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : openGroup.members.length === 0 ? (
              <div className="df-surface space-y-2.5 p-8 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                <div>该分组还没有放入作品</div>
                <button type="button" onClick={() => setAddingToGroup(true)} className="df-btn-primary h-8 px-3.5 text-xs">添加作品</button>
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-x-2.5 gap-y-4 sm:grid-cols-4 sm:gap-x-4 sm:gap-y-5">
                {openGroup.members.map((wp) => renderWorkCard(wp, { fromGroupId: openGroup.group.id }))}
              </div>
            )}
          </div>
        )}
      </DialogModal>

      {/* 新建分组弹窗 */}
      <DialogModal
        open={createGroupOpen}
        onClose={() => setCreateGroupOpen(false)}
        title="新建书架分组"
        description="分组仅用于整理书架，不会修改作品或存档。"
        size="md"
        footer={
          <>
            <button type="button" onClick={() => setCreateGroupOpen(false)} className="df-btn-ghost h-8 px-3 text-xs">取消</button>
            <button type="button" disabled={!createGroupName.trim()} onClick={handleCreateGroup} className="df-btn-primary h-8 px-4 text-xs disabled:opacity-50">创建分组</button>
          </>
        }
      >
        <div className="space-y-3">
          <input
            value={createGroupName}
            onChange={(event) => setCreateGroupName(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter' && createGroupName.trim()) handleCreateGroup(); }}
            maxLength={32}
            placeholder="分组名称，如：在追 / 待品鉴 / 完结篇"
            className="df-input h-9 w-full px-3 text-xs"
          />
          {worldpacks.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>可选立即收入分组的作品：</div>
              <div className="max-h-56 space-y-1 overflow-y-auto pr-0.5">
                {worldpacks.map((wp) => {
                  const checked = createGroupSelectedWps.includes(wp.id);
                  const currentGroup = groupByWpId.get(wp.id);
                  return (
                    <button
                      key={wp.id}
                      type="button"
                      onClick={() => setCreateGroupSelectedWps((previous) => checked ? previous.filter((id) => id !== wp.id) : [...previous, wp.id])}
                      className="flex w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs"
                      style={{ background: checked ? 'var(--accent-primary-soft)' : 'var(--bg-page)', borderColor: checked ? 'var(--border-strong)' : 'var(--border-subtle)' }}
                    >
                      <span className="min-w-0 flex-1 truncate" style={{ color: 'var(--text-main)' }}>{wp.title}</span>
                      {currentGroup && <span className="shrink-0 text-[10px]" style={{ color: 'var(--text-muted)' }}>原属「{currentGroup.name}」</span>}
                      <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border" style={{ borderColor: checked ? 'var(--accent-primary)' : 'var(--border-subtle)', background: checked ? 'var(--accent-primary)' : 'transparent', color: 'var(--accent-primary-contrast)' }}>
                        {checked && <Check className="h-3 w-3" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </DialogModal>

      {/* 作品移入/调整分组弹窗 */}
      <DialogModal
        open={Boolean(assignGroupWp)}
        onClose={() => setAssignGroupWp(null)}
        title={assignGroupWp ? '调整分组 · ' + assignGroupWp.title : '调整分组'}
        size="sm"
        footer={<button type="button" onClick={() => setAssignGroupWp(null)} className="df-btn h-8 px-3 text-xs">关闭</button>}
      >
        {assignGroupWp && (
          <div className="space-y-3">
            <div className="max-h-56 space-y-1 overflow-y-auto">
              {groupByWpId.has(assignGroupWp.id) && (
                <button
                  type="button"
                  onClick={() => {
                    assignWorkToGroup(assignGroupWp.id, null);
                    setAssignGroupWp(null);
                    pushSuccess('已将《' + assignGroupWp.title + '》设为未分组');
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition-colors hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <span>移出分组（放回未分组书架）</span>
                </button>
              )}
              {sortedGroups.map(({ group, members }) => {
                const current = groupByWpId.get(assignGroupWp.id)?.id === group.id;
                return (
                  <button
                    key={group.id}
                    type="button"
                    onClick={() => {
                      assignWorkToGroup(assignGroupWp.id, group.id);
                      setAssignGroupWp(null);
                      pushSuccess('已移入分组「' + group.name + '」');
                    }}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition-colors hover:bg-[var(--bg-hover)]"
                    style={{ background: current ? 'var(--accent-primary-soft)' : 'transparent', color: current ? 'var(--accent-primary)' : 'var(--text-main)' }}
                  >
                    <span className="flex min-w-0 items-center gap-2"><Folder className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{group.name}</span></span>
                    <span className="df-tabular shrink-0 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>{current ? '当前' : members.length + ' 部'}</span>
                  </button>
                );
              })}
            </div>
            <div className="flex items-center gap-1.5 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
              <input
                value={inlineNewGroupName}
                onChange={(event) => setInlineNewGroupName(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter' && inlineNewGroupName.trim()) handleCreateGroupAndAssign(assignGroupWp.id); }}
                maxLength={32}
                placeholder="或输入新分组名并移入…"
                className="df-input h-8 min-w-0 flex-1 px-2.5 text-xs"
              />
              <button type="button" disabled={!inlineNewGroupName.trim()} onClick={() => handleCreateGroupAndAssign(assignGroupWp.id)} className="df-btn-primary h-8 shrink-0 px-3 text-xs disabled:opacity-45">新建并移入</button>
            </div>
          </div>
        )}
      </DialogModal>

      {/* 编辑标签弹窗 */}
      <DialogModal
        open={Boolean(tagEditorWp)}
        onClose={() => setTagEditorWp(null)}
        title={tagEditorWp ? '编辑标签 · ' + tagEditorWp.title : '编辑标签'}
        size="md"
        footer={
          <>
            <button type="button" onClick={() => setTagEditorWp(null)} className="df-btn-ghost h-8 px-3 text-xs">取消</button>
            <button type="button" disabled={Boolean(tagEditorWp && busy === 'tags:' + tagEditorWp.id)} onClick={() => void handleSaveTags()} className="df-btn-primary h-8 px-4 text-xs">
              {tagEditorWp && busy === 'tags:' + tagEditorWp.id ? '保存中…' : '保存标签'}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {tagDraftList.length === 0 ? (
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>暂无标签，可在下方输入添加</span>
            ) : tagDraftList.map((tag) => (
              <span key={tag} className="df-pill h-6 gap-1 px-2.5 text-[11px]" style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}>
                <span>{tag}</span>
                <button type="button" onClick={() => setTagDraftList((previous) => previous.filter((item) => item !== tag))} aria-label={'移除标签 ' + tag} className="inline-flex h-4 w-4 items-center justify-center rounded-full hover:bg-black/15"><X className="h-2.5 w-2.5" /></button>
              </span>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <input
              value={tagInput}
              onChange={(event) => setTagInput(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); appendDraftTag(tagInput); } }}
              placeholder="输入标签后按回车（支持逗号或空格分隔）"
              className="df-input h-8 min-w-0 flex-1 px-2.5 text-xs"
            />
            <button type="button" disabled={!tagInput.trim()} onClick={() => appendDraftTag(tagInput)} className="df-btn h-8 shrink-0 px-2.5 text-xs">添加</button>
          </div>
          {allTags.some(({ tag }) => !tagDraftList.includes(tag)) && (
            <div className="space-y-1.5">
              <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>快捷选用已有标签：</div>
              <div className="flex flex-wrap gap-1">
                {allTags.filter(({ tag }) => !tagDraftList.includes(tag)).slice(0, 12).map(({ tag }) => (
                  <button key={tag} type="button" onClick={() => appendDraftTag(tag)} className="df-pill h-5 px-2 text-[10.5px] transition-colors hover:bg-[var(--bg-hover)]" style={{ background: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}>+ {tag}</button>
                ))}
              </div>
            </div>
          )}
        </div>
      </DialogModal>

      {/* 级联删除作品确认弹窗 */}
      <ConfirmDialog
        open={Boolean(deleteTargetWp)}
        title="确认永久删除作品？"
        description={deleteTargetWp
          ? `将永久删除《${deleteTargetWp.title}》${deleteSaveCount > 0 ? `及其名下全部 ${deleteSaveCount} 条关联存档与记忆档案` : '及其全部作品设定'}，此操作不可撤销。如需留存，请先导出作品包或备份存档。`
          : ''}
        confirmText={busy === `delete:${deleteTargetWp?.id}` ? '正在删除…' : deleteSaveCount > 0 ? `连同 ${deleteSaveCount} 条存档一并删除` : '确认删除'}
        tone="danger"
        confirmDisabled={Boolean(deleteTargetWp && (busy === `delete:${deleteTargetWp.id}` || (streaming && deleteTargetWp.id === activeWorldPackId)))}
        onClose={() => setDeleteTargetWp(null)}
        onConfirm={() => { if (deleteTargetWp) void handleCascadeDeleteWork(deleteTargetWp); }}
      />

      {/* 新建作品弹窗 */}
      <DialogModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="新建原创作品"
        description="选择开局模板，未开启的能力模块不会进入 AI 上下文。"
        size="lg"
        autoFocus={false}
        footer={
          <div className="flex flex-wrap items-center justify-end gap-2">
                <button type="button" onClick={() => setCreateOpen(false)} className="df-btn-ghost h-8 px-3 text-xs">
                  取消
                </button>
                <button
                  type="button"
                  disabled={!createTitle.trim() || busy === 'create'}
                  onClick={() => void handleCreateWork(false)}
                  className="df-btn h-8 gap-1.5 px-4 text-xs disabled:opacity-50"
                >
                  {busy === 'create' ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Pencil className="h-3.5 w-3.5" />}
                  <span>创建并编辑设定</span>
                </button>
                <button
                  type="button"
                  disabled={!createTitle.trim() || busy === 'create'}
                  onClick={() => void handleCreateWork(true)}
                  className="df-btn-primary h-8 gap-1.5 px-4 text-xs disabled:opacity-50"
                >
                  {busy === 'create' ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <BookOpen className="h-3.5 w-3.5" />}
                  <span>创建并直接开局</span>
                </button>
          </div>
        }
      >
        <div className="space-y-4">
<div className="space-y-2">
                  <div className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                    1. 选择声明式开局模板
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {WORLDPACK_TEMPLATES.map((tpl) => {
                      const active = createTemplateId === tpl.id;
                      return (
                        <button
                          key={tpl.id}
                          type="button"
                          onClick={() => setCreateTemplateId(tpl.id)}
                          data-template-id={tpl.id}
                          className="rounded-xl border p-3 text-left transition-all"
                          style={{
                            background: active ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                            borderColor: active ? 'var(--border-strong)' : 'var(--border-subtle)',
                          }}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className="text-xs font-semibold"
                              style={{ color: active ? 'var(--accent-primary)' : 'var(--text-main)' }}
                            >
                              {tpl.name}
                            </span>
                            {active && <Check className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-primary)' }} />}
                          </div>
                          <div className="mt-0.5 text-[10.5px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                            {tpl.tagline}
                          </div>
                          <div className="mt-1 line-clamp-2 text-[10.5px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                            {tpl.description}
                          </div>
                          <div className="mt-2 flex flex-wrap gap-1">
                            {tpl.capabilityBadges.map((b) => (
                              <span
                                key={b}
                                className="rounded-md px-1.5 py-0.5 text-[11px] font-medium"
                                style={{
                                  background: active ? 'var(--bg-page)' : 'var(--bg-panel)',
                                  color: active ? 'var(--accent-primary)' : 'var(--text-muted)',
                                }}
                              >
                                {b}
                              </span>
                            ))}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {(() => {
                  const selectedTpl =
                    WORLDPACK_TEMPLATES.find((t) => t.id === createTemplateId) || WORLDPACK_TEMPLATES[0];
                  return (
                    <div className="space-y-2.5">
                      <div className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                        2. 填写基础信息
                      </div>
                      <input
                        value={createTitle}
                        onChange={(e) => setCreateTitle(e.target.value)}
                        placeholder="作品标题（必填）"
                        className="df-input h-9 w-full px-3 text-xs"
                      />
                      <textarea
                        value={createDescription}
                        onChange={(e) => setCreateDescription(e.target.value)}
                        rows={2}
                        maxLength={2000}
                        placeholder="作品简介（可选，多行）：概括故事基调与卖点，用于书架展示"
                        className="df-input w-full resize-y px-3 py-2 text-xs leading-relaxed"
                      />
                      <input
                        value={createTagsText}
                        onChange={(e) => setCreateTagsText(e.target.value)}
                        placeholder={`标签（留空默认：${selectedTpl.defaultTags.join(' ')}）`}
                        className="df-input h-9 w-full px-3 text-xs"
                      />
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <input
                          value={createProtagonist}
                          onChange={(e) => setCreateProtagonist(e.target.value)}
                          placeholder="主角名（可选，默认「主角」）"
                          className="df-input h-9 w-full px-3 text-xs"
                        />
                      </div>
                    </div>
                  );
                })()}
        </div>
      </DialogModal>

      {/* 作品封面弹窗 */}
      <DialogModal
        open={Boolean(appearanceFor)}
        onClose={() => setAppearanceFor(null)}
        title={appearanceFor ? appearanceFor.title + ' · 作品封面' : '作品封面'}
        description="上传作品封面（3:4 竖版）；分大区场景背景已迁至「玩法与规则 → 时间、阶段与大区」统一维护。"
        size="lg"
        footer={<button type="button" onClick={() => setAppearanceFor(null)} className="df-btn h-8 px-3 text-xs">关闭</button>}
      >
        {!appearanceFor || loadingAppearance || !appearanceDetail ? (
          <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-muted)' }}><RefreshCw className="h-3.5 w-3.5 animate-spin" /><span>正在读取作品配置…</span></div>
        ) : (
          <WorldPackVisualAssetsSection
            worldPackId={appearanceFor.id}
            uiConfig={appearanceDetail.meta.uiConfig}
            onSaved={async (updatedMeta) => {
              setAppearanceDetail((previous) => previous && previous.meta.id === updatedMeta.id ? { ...previous, meta: updatedMeta } : previous);
              await onRefresh();
            }}
            onError={onError}
            onToast={pushSuccess}
          />
        )}
      </DialogModal>

      <PersonaManagerModal
        open={personaManagerOpen}
        onClose={() => setPersonaManagerOpen(false)}
        onError={onError}
        onToast={pushSuccess}
      />
    </div>
  );
};
