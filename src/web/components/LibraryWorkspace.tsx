import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronRight,
  Download,
  FileUp,
  Folder,
  FolderPlus,
  Layers,
  LayoutGrid,
  List,
  MoreHorizontal,
  Palette,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { WorldPackUiConfig } from '../../shared/types.js';
import type { ResolvedUiTheme } from '../../shared/themes.js';
import type { UiShelfGroup, UiShelfSettings } from '../../shared/ui-state.js';
import { WORLDPACK_TEMPLATES, type WorldPackTemplateId } from '../../shared/worldpack-templates.js';
import {
  api,
  assetUrl,
  type SaveListItem,
  type WorldPackDetailPayload,
  type WorldPackListItem,
} from '../api.js';

interface Props {
  worldpacks: WorldPackListItem[];
  saves: SaveListItem[];
  activeWorldPackId?: string;
  isMobile: boolean;
  theme: ResolvedUiTheme;
  shelf: UiShelfSettings;
  onShelfChange: (patch: Partial<UiShelfSettings>) => void;
  onRefresh: () => Promise<void>;
  onOpenWork: (worldPackId: string) => Promise<void>;
  onOpenNewSaveModal: (worldPackId?: string) => void;
  onEnterStudio: (worldPackId: string) => void;
  onError: (stage: string, title: string, err: unknown) => void;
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

const ACCEPT_IMAGE = 'image/png,image/jpeg,image/webp,image/avif,image/gif';

function deriveWorkTags(wp: WorldPackListItem): string[] {
  if (Array.isArray(wp.tags) && wp.tags.length > 0) {
    return wp.tags;
  }
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of (wp.genre || '').split(/[/、,，·\s]+/)) {
    const clean = part.trim();
    if (clean && clean !== '未分类' && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  const kindTag = wp.workKind === 'original' ? '原创' : '改编';
  if (!seen.has(kindTag)) out.push(kindTag);
  return out;
}

export const LibraryWorkspace: React.FC<Props> = ({
  worldpacks,
  saves,
  activeWorldPackId,
  isMobile,
  theme,
  shelf,
  onShelfChange,
  onRefresh,
  onOpenWork,
  onOpenNewSaveModal,
  onEnterStudio,
  onError,
}) => {
  const { terminology } = theme;
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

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
  const [createGenre, setCreateGenre] = useState('');
  const [createProtagonist, setCreateProtagonist] = useState('');
  const [createCompanion, setCreateCompanion] = useState('');
  const [createTagsText, setCreateTagsText] = useState('');

  // 封面与场景背景弹窗
  const [appearanceFor, setAppearanceFor] = useState<WorldPackListItem | null>(null);
  const [appearanceDetail, setAppearanceDetail] = useState<WorldPackDetailPayload | null>(null);
  const [loadingAppearance, setLoadingAppearance] = useState(false);

  const wpImportRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const pushSuccess = useCallback((title: string) => {
    setToast(title);
    window.setTimeout(() => setToast((cur) => (cur === title ? null : cur)), 2800);
  }, []);

  // 关闭菜单（点击外部或 Esc）
  useEffect(() => {
    if (!actionMenu) return;
    const onPointerDown = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      if (target && menuRef.current?.contains(target)) return;
      setActionMenu(null);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setActionMenu(null);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [actionMenu]);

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

  const workTagsMap = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const wp of worldpacks) {
      map.set(wp.id, deriveWorkTags(wp));
    }
    return map;
  }, [worldpacks]);

  const compareWorks = useCallback(
    (a: WorldPackListItem, b: WorldPackListItem): number => {
      const sa = workStatsMap.get(a.id);
      const sb = workStatsMap.get(b.id);
      const activeDiff = (sb?.lastActiveAt ?? 0) - (sa?.lastActiveAt ?? 0);
      if (activeDiff !== 0) return activeDiff;
      const createDiff = (sb?.createdAt ?? 0) - (sa?.createdAt ?? 0);
      if (createDiff !== 0) return createDiff;
      return a.title.localeCompare(b.title, 'zh-CN');
    },
    [workStatsMap],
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
          wp.subtitle.toLowerCase().includes(q) ||
          wp.genre.toLowerCase().includes(q) ||
          wp.protagonistName.toLowerCase().includes(q) ||
          (wp.companionName || '').toLowerCase().includes(q) ||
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

  const handleCreateWork = async () => {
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
        genre: createGenre.trim(),
        tags,
        protagonistName: createProtagonist.trim(),
        ...(createCompanion.trim() ? { companionName: createCompanion.trim() } : {}),
      });
      setCreateOpen(false);
      setCreateTemplateId('blank');
      setCreateTitle('');
      setCreateGenre('');
      setCreateProtagonist('');
      setCreateCompanion('');
      setCreateTagsText('');
      await onRefresh();
      pushSuccess(`已按「${selectedTpl.name}」创建作品，可继续微调设定或直接开局`);
      onEnterStudio(id);
    } catch (err) {
      onError('新建作品', '创建作品失败', err);
    } finally {
      setBusy(null);
    }
  };

  const handleImportWorldPack = async (file: File) => {
    setBusy('import-wp');
    try {
      const res = await api.importWorldPack(file);
      await onRefresh();
      pushSuccess(`已导入《${res.meta.title}》`);
    } catch (err) {
      onError('导入作品', '导入作品包失败', err);
    } finally {
      setBusy(null);
      if (wpImportRef.current) wpImportRef.current.value = '';
    }
  };

  const handleCascadeDeleteWork = async (wp: WorldPackListItem) => {
    setBusy(`delete:${wp.id}`);
    try {
      const res = await api.deleteWorldPack(wp.id);
      setDeleteTargetWp(null);
      await onRefresh();
      const count = res.deletedSaveIds?.length || 0;
      pushSuccess(
        count > 0 ? `已删除《${wp.title}》及其 ${count} 个关联会话` : `已删除《${wp.title}》`,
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

  const uploadImage = useCallback(
    async (scope: string, file: File) => {
      try {
        const { asset } = await api.uploadAsset(scope, file);
        return asset.id;
      } catch (err) {
        onError('作品资产', '上传图片失败', err);
        return null;
      }
    },
    [onError],
  );

  const patchUiConfig = useCallback(
    async (worldPackId: string, patch: WorldPackUiConfig) => {
      try {
        const { meta } = await api.updateWorldPackMeta(worldPackId, { uiConfig: patch });
        setAppearanceDetail((prev) => (prev && prev.meta.id === worldPackId ? { ...prev, meta } : prev));
        await onRefresh();
        return true;
      } catch (err) {
        onError('作品外观', '保存作品外观失败', err);
        return false;
      }
    },
    [onError, onRefresh],
  );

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

  const patchAppearance = async (patch: WorldPackUiConfig) => {
    if (!appearanceFor) return;
    setBusy('appearance');
    try {
      await patchUiConfig(appearanceFor.id, patch);
      pushSuccess('外观配置已保存');
    } finally {
      setBusy(null);
    }
  };

  const uploadAppearanceAsset = async (file: File, kind: 'cover' | 'ambient' | string) => {
    if (!appearanceFor || !appearanceDetail) return;
    setBusy(`appearance-upload:${kind}`);
    try {
      const assetId = await uploadImage(appearanceFor.id, file);
      if (!assetId) return;
      const uiConfig = appearanceDetail.meta.uiConfig || {};
      if (kind === 'cover') {
        await patchAppearance({ coverAsset: assetId });
      } else if (kind === 'ambient') {
        await patchAppearance({ ambientAsset: assetId });
      } else {
        await patchAppearance({
          regionAssets: { ...(uiConfig.regionAssets || {}), [kind]: assetId },
        });
      }
    } finally {
      setBusy(null);
    }
  };

  const removeAppearanceAsset = async (kind: 'cover' | 'ambient' | string) => {
    if (!appearanceDetail) return;
    const uiConfig = appearanceDetail.meta.uiConfig || {};
    if (kind === 'cover') {
      await patchAppearance({ coverAsset: '' });
    } else if (kind === 'ambient') {
      await patchAppearance({ ambientAsset: '' });
    } else {
      const next = { ...(uiConfig.regionAssets || {}) };
      delete next[kind];
      await patchAppearance({ regionAssets: next });
    }
  };

  const regions = useMemo(() => {
    if (!appearanceDetail) return [] as string[];
    return Array.from(
      new Set(
        appearanceDetail.entities
          .map((e) => (e.region || '').trim())
          .filter((r) => r && r !== '通用'),
      ),
    ).sort();
  }, [appearanceDetail]);

  // ==================== 共享渲染组件 ====================

  const renderCoverSurface = (wp: WorldPackListItem, compact = false) => {
    const cover = wp.uiConfig?.coverAsset;
    if (cover) {
      return (
        <img
          src={assetUrl(cover)}
          alt={wp.title}
          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          loading="lazy"
        />
      );
    }
    return (
      <div
        className="flex h-full w-full flex-col items-center justify-center p-2 text-center"
        style={{
          background:
            'linear-gradient(155deg, color-mix(in srgb, var(--accent-primary) 20%, var(--bg-elevated)) 0%, var(--bg-page) 100%)',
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
            {wp.genre || '互动叙事'}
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
    const progressText =
      stats && stats.latestTurnCount !== null ? `${stats.latestTurnCount}${terminology.turnUnit}` : '新';

    return (
      <div key={wp.id} className="group flex flex-col">
        <div
          role="button"
          tabIndex={0}
          onClick={() => void handleOpenWorkClick(wp)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              void handleOpenWorkClick(wp);
            }
          }}
          className="relative aspect-[3/4] w-full cursor-pointer overflow-hidden rounded-xl border transition-all duration-150 active:scale-[0.98]"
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

          {/* 右下角极简进度角标 */}
          <span
            className="df-tabular pointer-events-none absolute bottom-1.5 right-1.5 rounded-md px-1.5 py-0.5 text-[9.5px] font-medium leading-none backdrop-blur-xs"
            style={{
              background: isCurrent ? 'var(--accent-primary)' : 'rgba(0, 0, 0, 0.56)',
              color: isCurrent ? 'var(--accent-primary-contrast)' : '#ffffff',
            }}
          >
            {progressText}
          </span>

          {/* 搜索态命中分组内的归属轻标识 */}
          {grp && (
            <span
              className="pointer-events-none absolute left-1.5 top-1.5 max-w-[68%] truncate rounded-md px-1.5 py-0.5 text-[9.5px] font-medium leading-none backdrop-blur-xs"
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
            className={`absolute right-1.5 top-1.5 inline-flex h-6 w-6 items-center justify-center rounded-full backdrop-blur-xs transition-opacity ${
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
            <div className="absolute inset-0 flex items-center justify-center bg-black/45 backdrop-blur-[1px]">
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
      </div>
    );
  };

  const renderGroupCard = (entry: EnrichedGroup) => {
    const { group, members } = entry;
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
            className="df-tabular pointer-events-none absolute bottom-1.5 right-1.5 rounded-md px-1.5 py-0.5 text-[9.5px] font-medium leading-none backdrop-blur-xs"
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

    return (
      <div
        key={wp.id}
        role="button"
        tabIndex={0}
        onClick={() => void handleOpenWorkClick(wp)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            void handleOpenWorkClick(wp);
          }
        }}
        className="flex cursor-pointer items-center gap-3 rounded-xl border p-2.5 transition-colors active:scale-[0.99]"
        style={{
          background: 'var(--bg-page)',
          borderColor: isCurrent ? 'var(--accent-primary)' : 'var(--border-subtle)',
          boxShadow: 'var(--page-shadow)',
        }}
      >
        <div
          className="relative h-[72px] w-[54px] shrink-0 overflow-hidden rounded-lg border"
          style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-elevated)' }}
        >
          {renderCoverSurface(wp, true)}
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-1.5">
            <span
              className="truncate text-[13px] font-semibold"
              style={{ color: isCurrent ? 'var(--accent-primary)' : 'var(--text-main)' }}
            >
              {wp.title}
            </span>
            {grp && (
              <span
                className="df-pill h-4 shrink-0 px-1.5 text-[9.5px]"
                style={{ background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}
              >
                {grp.name}
              </span>
            )}
          </div>
          {tags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              {tags.map((t) => (
                <span
                  key={t}
                  className="df-pill h-4 px-1.5 text-[9.5px]"
                  style={{ background: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}
                >
                  {t}
                </span>
              ))}
            </div>
          )}
          <div className="truncate text-[11px]" style={{ color: 'var(--text-muted)' }}>
            {wp.protagonistName}
            {wp.companionName ? ` × ${wp.companionName}` : ''} · {progressText}
          </div>
        </div>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setActionMenu({ wp });
          }}
          aria-label={`更多操作 ${wp.title}`}
          className="df-btn-ghost h-8 w-8 shrink-0 p-0"
          style={{ color: 'var(--text-muted)' }}
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>
      </div>
    );
  };

  const renderMobileGroupRow = (entry: EnrichedGroup) => {
    const { group, members } = entry;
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
              className="df-pill df-tabular h-4 shrink-0 px-1.5 text-[9.5px]"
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
          <span>编辑设定</span>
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
          <span>新开独立会话</span>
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
      ? { position: 'fixed', left, bottom: vh - rect.top + 6, width, zIndex: 80 }
      : { position: 'fixed', left, top: rect.bottom + 6, width, zIndex: 80 };
  }, [actionMenu]);

  // ==================== 主渲染 ====================

  const deleteSaveCount = deleteTargetWp ? (workStatsMap.get(deleteTargetWp.id)?.saveCount ?? 0) : 0;

  return (
    <div className="df-canvas flex-1 overflow-y-auto">
      <div className="mx-auto max-w-[1280px] space-y-4 p-3.5 sm:space-y-5 sm:p-7">
        {/* 顶栏 */}
        <header className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-baseline gap-2.5">
            <h1 className="text-lg font-semibold" style={{ color: 'var(--text-main)' }}>
              作品书架
            </h1>
            <span className="df-tabular text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
              {worldpacks.length} 部作品
              {sortedGroups.length > 0 ? ` · ${sortedGroups.length} 个分组` : ''}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="df-btn-primary h-8 gap-1.5 px-3 text-xs"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>新建作品</span>
            </button>
            <button
              type="button"
              disabled={busy === 'import-wp'}
              onClick={() => wpImportRef.current?.click()}
              className="df-btn h-8 gap-1.5 px-3 text-xs"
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
            <input
              ref={wpImportRef}
              type="file"
              accept=".sqlite"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleImportWorldPack(f);
              }}
            />
          </div>
        </header>

        {/* 搜索 + 移动端视图切换 + 标签筛选条 */}
        {worldpacks.length > 0 && (
          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <div className="relative min-w-0 flex-1 sm:max-w-sm">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
                  style={{ color: 'var(--text-muted)' }}
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="搜索作品名称、标签或主角…"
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

              {isMobile && (
                <div className="df-segmented shrink-0" aria-label="切换书架视图">
                  <button
                    type="button"
                    data-active={shelf.mobileViewMode === 'grid'}
                    onClick={() => onShelfChange({ mobileViewMode: 'grid' })}
                    className="df-segmented-item h-7 w-8 p-0"
                    style={{
                      color:
                        shelf.mobileViewMode === 'grid' ? 'var(--accent-primary)' : 'var(--text-muted)',
                    }}
                    title="三列封面网格"
                    aria-label="三列封面网格"
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    data-active={shelf.mobileViewMode === 'list'}
                    onClick={() => onShelfChange({ mobileViewMode: 'list' })}
                    className="df-segmented-item h-7 w-8 p-0"
                    style={{
                      color:
                        shelf.mobileViewMode === 'list' ? 'var(--accent-primary)' : 'var(--text-muted)',
                    }}
                    title="左图右文列表"
                    aria-label="左图右文列表"
                  >
                    <List className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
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
          <div className="df-surface p-10 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
            书架空空如也。点击「新建作品」从空白世界启幕，或导入原生作品包。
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
          ) : isMobile && shelf.mobileViewMode === 'list' ? (
            <div className="space-y-2.5">
              {filteredWorks.map((wp) => renderMobileWorkRow(wp, true))}
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-x-2.5 gap-y-4 sm:grid-cols-4 sm:gap-x-4 sm:gap-y-5 lg:grid-cols-5 xl:grid-cols-6">
              {filteredWorks.map((wp) => renderWorkCard(wp, { showGroupBadge: true }))}
            </div>
          )
        ) : isMobile && shelf.mobileViewMode === 'list' ? (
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
              className="fixed inset-0 z-[70] flex flex-col justify-end bg-black/50 backdrop-blur-[1px]"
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

      {/* 分组弹层：桌面端居中毛玻璃 / 移动端底部大抽屉 */}
      {openGroup &&
        createPortal(
          <div
            className={`fixed inset-0 z-[60] flex bg-black/55 backdrop-blur-[2px] ${
              isMobile ? 'flex-col justify-end' : 'items-center justify-center p-4'
            }`}
            onClick={() => {
              setOpenGroupId(null);
              setAddingToGroup(false);
              setConfirmDissolveGroup(false);
            }}
          >
            <div
              className={`df-popover flex flex-col overflow-hidden ${
                isMobile
                  ? 'df-sheet-in max-h-[84dvh] w-full rounded-b-none rounded-t-2xl'
                  : 'df-fade-in max-h-[82vh] w-full max-w-2xl'
              }`}
              onClick={(e) => e.stopPropagation()}
            >
              {isMobile && (
                <div className="flex shrink-0 items-center justify-center pb-1 pt-2.5">
                  <span
                    className="h-1 w-9 rounded-full"
                    style={{ background: 'var(--border-strong)', opacity: 0.5 }}
                  />
                </div>
              )}

              <div
                className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-3"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                {renamingGroup ? (
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    <input
                      type="text"
                      value={groupRenameDraft}
                      onChange={(e) => setGroupRenameDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleCommitRenameGroup();
                        if (e.key === 'Escape') setRenamingGroup(false);
                      }}
                      maxLength={32}
                      autoFocus
                      className="df-input h-8 min-w-0 flex-1 px-2.5 text-xs"
                    />
                    <button
                      type="button"
                      onClick={handleCommitRenameGroup}
                      className="df-btn-primary h-8 px-2.5 text-xs"
                    >
                      保存
                    </button>
                    <button
                      type="button"
                      onClick={() => setRenamingGroup(false)}
                      className="df-btn-ghost h-8 px-2 text-xs"
                    >
                      取消
                    </button>
                  </div>
                ) : (
                  <div className="flex min-w-0 items-center gap-2">
                    <Folder className="h-4 w-4 shrink-0" style={{ color: 'var(--accent-primary)' }} />
                    <h3 className="truncate text-sm font-semibold" style={{ color: 'var(--text-main)' }}>
                      {openGroup.group.name}
                    </h3>
                    <span className="df-tabular text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {openGroup.members.length} 部
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setGroupRenameDraft(openGroup.group.name);
                        setRenamingGroup(true);
                      }}
                      className="df-btn-ghost h-6 w-6 p-0"
                      title="重命名分组"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                  </div>
                )}

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setAddingToGroup((v) => !v)}
                    className={addingToGroup ? 'df-btn-primary h-7 px-2.5 text-[11px]' : 'df-btn h-7 px-2.5 text-[11px]'}
                  >
                    {addingToGroup ? '完成调整' : '+ 添加/调整作品'}
                  </button>
                  {confirmDissolveGroup ? (
                    <button
                      type="button"
                      onClick={handleDissolveGroup}
                      className="df-btn h-7 px-2.5 text-[11px] font-semibold"
                      style={{ background: 'var(--accent-danger-soft)', color: 'var(--accent-danger)' }}
                    >
                      确认解散
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDissolveGroup(true)}
                      className="df-btn-ghost h-7 px-2 text-[11px]"
                      style={{ color: 'var(--text-muted)' }}
                      title="解散分组（仅移出作品，不会删除作品）"
                    >
                      解散分组
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setOpenGroupId(null);
                      setAddingToGroup(false);
                      setConfirmDissolveGroup(false);
                    }}
                    className="df-btn-ghost h-7 w-7 p-0"
                    aria-label="关闭分组弹窗"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div
                className="min-h-0 flex-1 overflow-y-auto p-4"
                style={isMobile ? { paddingBottom: 'max(18px, env(safe-area-inset-bottom))' } : undefined}
              >
                {addingToGroup ? (
                  <div className="space-y-2">
                    <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      每部作品至多属于 1 个分组；勾选其他分组的作品会自动将其调入本组。
                    </div>
                    <div className="space-y-1.5">
                      {worldpacks.map((wp) => {
                        const inThis = openGroup.group.worldPackIds.includes(wp.id);
                        const otherGrp = !inThis ? groupByWpId.get(wp.id) : undefined;
                        return (
                          <button
                            key={wp.id}
                            type="button"
                            onClick={() => toggleWorkInOpenGroup(wp.id)}
                            className="flex w-full items-center gap-2.5 rounded-xl border px-3 py-2 text-left text-xs transition-colors"
                            style={{
                              background: inThis ? 'var(--accent-primary-soft)' : 'var(--bg-page)',
                              borderColor: inThis ? 'var(--border-strong)' : 'var(--border-subtle)',
                            }}
                          >
                            <div className="h-10 w-[30px] shrink-0 overflow-hidden rounded">
                              {renderCoverSurface(wp, true)}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-medium" style={{ color: 'var(--text-main)' }}>
                                {wp.title}
                              </div>
                              {otherGrp && (
                                <div className="truncate text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                                  当前在「{otherGrp.name}」
                                </div>
                              )}
                            </div>
                            <span
                              className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border"
                              style={{
                                borderColor: inThis ? 'var(--accent-primary)' : 'var(--border-subtle)',
                                background: inThis ? 'var(--accent-primary)' : 'transparent',
                                color: 'var(--accent-primary-contrast)',
                              }}
                            >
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
                    <button
                      type="button"
                      onClick={() => setAddingToGroup(true)}
                      className="df-btn-primary h-8 px-3.5 text-xs"
                    >
                      + 添加作品
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-3 gap-x-2.5 gap-y-4 sm:grid-cols-4 sm:gap-x-4 sm:gap-y-5">
                    {openGroup.members.map((wp) =>
                      renderWorkCard(wp, { fromGroupId: openGroup.group.id }),
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* 新建分组弹窗 */}
      {createGroupOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
          onClick={() => setCreateGroupOpen(false)}
        >
          <div className="df-popover flex max-h-[82vh] w-full max-w-md flex-col overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="flex shrink-0 items-center justify-between border-b px-4 py-3" style={{ borderColor: 'var(--border-subtle)' }}>
              <h3 className="text-sm font-semibold" style={{ color: 'var(--text-main)' }}>
                新建书架分组
              </h3>
              <button type="button" onClick={() => setCreateGroupOpen(false)} className="df-btn-ghost h-7 w-7 p-0">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
              <input
                value={createGroupName}
                onChange={(e) => setCreateGroupName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && createGroupName.trim()) handleCreateGroup();
                }}
                maxLength={32}
                placeholder="分组名称，如：在追 / 待品鉴 / 完结篇"
                className="df-input h-9 w-full px-3 text-xs"
                autoFocus
              />
              {worldpacks.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    可选立即收入分组的作品：
                  </div>
                  <div className="max-h-56 space-y-1 overflow-y-auto pr-0.5">
                    {worldpacks.map((wp) => {
                      const checked = createGroupSelectedWps.includes(wp.id);
                      const curGrp = groupByWpId.get(wp.id);
                      return (
                        <button
                          key={wp.id}
                          type="button"
                          onClick={() =>
                            setCreateGroupSelectedWps((prev) =>
                              checked ? prev.filter((id) => id !== wp.id) : [...prev, wp.id],
                            )
                          }
                          className="flex w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs"
                          style={{
                            background: checked ? 'var(--accent-primary-soft)' : 'var(--bg-page)',
                            borderColor: checked ? 'var(--border-strong)' : 'var(--border-subtle)',
                          }}
                        >
                          <span className="min-w-0 flex-1 truncate" style={{ color: 'var(--text-main)' }}>
                            {wp.title}
                          </span>
                          {curGrp && (
                            <span className="shrink-0 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                              原属「{curGrp.name}」
                            </span>
                          )}
                          <span
                            className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border"
                            style={{
                              borderColor: checked ? 'var(--accent-primary)' : 'var(--border-subtle)',
                              background: checked ? 'var(--accent-primary)' : 'transparent',
                              color: 'var(--accent-primary-contrast)',
                            }}
                          >
                            {checked && <Check className="h-3 w-3" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
            <div className="flex shrink-0 justify-end gap-2 border-t px-4 py-3" style={{ borderColor: 'var(--border-subtle)' }}>
              <button type="button" onClick={() => setCreateGroupOpen(false)} className="df-btn-ghost h-8 px-3 text-xs">
                取消
              </button>
              <button
                type="button"
                disabled={!createGroupName.trim()}
                onClick={handleCreateGroup}
                className="df-btn-primary h-8 px-4 text-xs disabled:opacity-50"
              >
                创建分组
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 作品移入/调整分组弹窗 */}
      {assignGroupWp &&
        createPortal(
          <div
            className="fixed inset-0 z-[75] flex items-center justify-center bg-black/55 p-4"
            onClick={() => setAssignGroupWp(null)}
          >
          <div className="df-popover w-full max-w-sm space-y-3 p-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-2">
              <h3 className="truncate text-sm font-semibold" style={{ color: 'var(--text-main)' }}>
                调整分组 · {assignGroupWp.title}
              </h3>
              <button type="button" onClick={() => setAssignGroupWp(null)} className="df-btn-ghost h-7 w-7 shrink-0 p-0">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="max-h-56 space-y-1 overflow-y-auto">
              {groupByWpId.has(assignGroupWp.id) && (
                <button
                  type="button"
                  onClick={() => {
                    assignWorkToGroup(assignGroupWp.id, null);
                    setAssignGroupWp(null);
                    pushSuccess(`已将《${assignGroupWp.title}》设为未分组`);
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
                      pushSuccess(`已移入分组「${group.name}」`);
                    }}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition-colors hover:bg-[var(--bg-hover)]"
                    style={{
                      background: current ? 'var(--accent-primary-soft)' : 'transparent',
                      color: current ? 'var(--accent-primary)' : 'var(--text-main)',
                    }}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <Folder className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{group.name}</span>
                    </span>
                    <span className="df-tabular shrink-0 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      {current ? '当前' : `${members.length} 部`}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="flex items-center gap-1.5 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
              <input
                value={inlineNewGroupName}
                onChange={(e) => setInlineNewGroupName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && inlineNewGroupName.trim()) {
                    handleCreateGroupAndAssign(assignGroupWp.id);
                  }
                }}
                maxLength={32}
                placeholder="或输入新分组名并移入…"
                className="df-input h-8 min-w-0 flex-1 px-2.5 text-xs"
              />
              <button
                type="button"
                disabled={!inlineNewGroupName.trim()}
                onClick={() => handleCreateGroupAndAssign(assignGroupWp.id)}
                className="df-btn-primary h-8 shrink-0 px-3 text-xs disabled:opacity-45"
              >
                新建并移入
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {/* 编辑标签弹窗 */}
      {tagEditorWp &&
        createPortal(
          <div
            className="fixed inset-0 z-[75] flex items-center justify-center bg-black/55 p-4"
            onClick={() => setTagEditorWp(null)}
          >
          <div className="df-popover w-full max-w-md space-y-3 p-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-2">
              <h3 className="truncate text-sm font-semibold" style={{ color: 'var(--text-main)' }}>
                编辑标签 · {tagEditorWp.title}
              </h3>
              <button type="button" onClick={() => setTagEditorWp(null)} className="df-btn-ghost h-7 w-7 shrink-0 p-0">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {tagDraftList.length === 0 ? (
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  暂无标签，可在下方输入添加
                </span>
              ) : (
                tagDraftList.map((tag) => (
                  <span
                    key={tag}
                    className="df-pill h-6 gap-1 px-2.5 text-[11px]"
                    style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                  >
                    <span>{tag}</span>
                    <button
                      type="button"
                      onClick={() => setTagDraftList((prev) => prev.filter((t) => t !== tag))}
                      aria-label={`移除标签 ${tag}`}
                      className="inline-flex h-4 w-4 items-center justify-center rounded-full hover:bg-black/15"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </span>
                ))
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <input
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    appendDraftTag(tagInput);
                  }
                }}
                placeholder="输入标签后按回车（支持逗号或空格分隔）"
                className="df-input h-8 min-w-0 flex-1 px-2.5 text-xs"
                autoFocus
              />
              <button
                type="button"
                disabled={!tagInput.trim()}
                onClick={() => appendDraftTag(tagInput)}
                className="df-btn h-8 shrink-0 px-2.5 text-xs"
              >
                添加
              </button>
            </div>

            {allTags.some(({ tag }) => !tagDraftList.includes(tag)) && (
              <div className="space-y-1.5">
                <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                  快捷选用已有标签：
                </div>
                <div className="flex flex-wrap gap-1">
                  {allTags
                    .filter(({ tag }) => !tagDraftList.includes(tag))
                    .slice(0, 12)
                    .map(({ tag }) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => appendDraftTag(tag)}
                        className="df-pill h-5 px-2 text-[10.5px] transition-colors hover:bg-[var(--bg-hover)]"
                        style={{ background: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}
                      >
                        + {tag}
                      </button>
                    ))}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
              <button type="button" onClick={() => setTagEditorWp(null)} className="df-btn-ghost h-8 px-3 text-xs">
                取消
              </button>
              <button
                type="button"
                disabled={busy === `tags:${tagEditorWp.id}`}
                onClick={() => void handleSaveTags()}
                className="df-btn-primary h-8 px-4 text-xs"
              >
                {busy === `tags:${tagEditorWp.id}` ? '保存中…' : '保存标签'}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {/* 级联删除作品确认弹窗 */}
      {deleteTargetWp &&
        createPortal(
          <div
            className="fixed inset-0 z-[75] flex items-center justify-center bg-black/60 p-4"
            onClick={() => setDeleteTargetWp(null)}
          >
          <div className="df-popover w-full max-w-md space-y-3 p-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--accent-danger)' }}>
              <Trash2 className="h-4 w-4 shrink-0" />
              <span>确认永久删除作品？</span>
            </div>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              将永久删除《<strong style={{ color: 'var(--text-main)' }}>{deleteTargetWp.title}</strong>》
              {deleteSaveCount > 0 ? (
                <>
                  及其名下全部 <strong style={{ color: 'var(--accent-danger)' }}>{deleteSaveCount} 条关联聊天会话与记忆档案</strong>
                </>
              ) : (
                '及其全部世界设定数据'
              )}
              ，此操作不可撤销。如需留存，请先导出作品包或备份存档。
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={busy === `delete:${deleteTargetWp.id}`}
                onClick={() => setDeleteTargetWp(null)}
                className="df-btn-ghost h-8 px-3 text-xs"
              >
                取消
              </button>
              <button
                type="button"
                disabled={busy === `delete:${deleteTargetWp.id}`}
                onClick={() => void handleCascadeDeleteWork(deleteTargetWp)}
                className="df-btn h-8 px-4 text-xs font-semibold"
                style={{ background: 'var(--accent-danger)', color: '#ffffff' }}
              >
                {busy === `delete:${deleteTargetWp.id}`
                  ? '正在删除…'
                  : deleteSaveCount > 0
                    ? `连同 ${deleteSaveCount} 条会话一并删除`
                    : '确认删除'}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {/* 新建作品弹窗（D-1：五套声明式开局脚手架模板） */}
      {createOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-[75] flex items-center justify-center bg-black/55 p-3 sm:p-4"
            onClick={() => setCreateOpen(false)}
          >
            <div
              className="df-popover flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div
                className="flex items-center justify-between border-b px-4 py-3"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div>
                  <h3 className="text-sm font-semibold" style={{ color: 'var(--text-main)' }}>
                    新建原创作品
                  </h3>
                  <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    选择开局脚手架模板，未开启的能力模块在运行时保持 0 字零负担
                  </p>
                </div>
                <button type="button" onClick={() => setCreateOpen(false)} className="df-btn-ghost h-7 w-7 p-0">
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="flex-1 space-y-4 overflow-y-auto p-4">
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
                                className="rounded-md px-1.5 py-0.5 text-[9.5px] font-medium"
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
                  const showCompanion =
                    createTemplateId === 'romance_multi_ending' || createTemplateId === 'rpg_tabletop';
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
                        autoFocus
                      />
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <input
                          value={createGenre}
                          onChange={(e) => setCreateGenre(e.target.value)}
                          placeholder={`题材分类（留空默认：${selectedTpl.defaultGenre}）`}
                          className="df-input h-9 w-full px-3 text-xs"
                        />
                        <input
                          value={createTagsText}
                          onChange={(e) => setCreateTagsText(e.target.value)}
                          placeholder={`标签（留空默认：${selectedTpl.defaultTags.join(' ')}）`}
                          className="df-input h-9 w-full px-3 text-xs"
                        />
                      </div>
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <input
                          value={createProtagonist}
                          onChange={(e) => setCreateProtagonist(e.target.value)}
                          placeholder="主角名（可选，默认「主角」）"
                          className="df-input h-9 w-full px-3 text-xs"
                        />
                        {showCompanion && (
                          <input
                            value={createCompanion}
                            onChange={(e) => setCreateCompanion(e.target.value)}
                            placeholder={
                              createTemplateId === 'romance_multi_ending'
                                ? '核心攻略对象名（留空默认「林知夏」）'
                                : '同行队友名（留空默认「艾琳」）'
                            }
                            className="df-input h-9 w-full px-3 text-xs"
                          />
                        )}
                      </div>
                    </div>
                  );
                })()}
              </div>

              <div
                className="flex items-center justify-end gap-2 border-t px-4 py-3"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <button type="button" onClick={() => setCreateOpen(false)} className="df-btn-ghost h-8 px-3 text-xs">
                  取消
                </button>
                <button
                  type="button"
                  disabled={!createTitle.trim() || busy === 'create'}
                  onClick={() => void handleCreateWork()}
                  className="df-btn-primary h-8 gap-1.5 px-4 text-xs disabled:opacity-50"
                >
                  {busy === 'create' ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                  <span>按模板创建并编辑</span>
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* 封面与场景背景弹窗 */}
      {appearanceFor &&
        createPortal(
          <div className="fixed inset-0 z-[75] flex items-center justify-center bg-black/55 p-3 sm:p-4" onClick={() => setAppearanceFor(null)}>
          <div className="df-popover flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b px-4 py-3" style={{ borderColor: 'var(--border-subtle)' }}>
              <div>
                <h3 className="text-sm font-semibold" style={{ color: 'var(--text-main)' }}>
                  {appearanceFor.title} · 封面与场景背景
                </h3>
                <p className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                  大区背景优先于作品默认背景；全局默认背景仅作兜底。
                </p>
              </div>
              <button type="button" onClick={() => setAppearanceFor(null)} className="df-btn-ghost h-7 w-7 p-0">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="space-y-4 overflow-y-auto p-4">
              {loadingAppearance || !appearanceDetail ? (
                <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-muted)' }}>
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  <span>正在读取作品配置…</span>
                </div>
              ) : (
                <>
                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                      作品封面（书架竖版 3:4 展示）
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="aspect-[3/4] h-28 overflow-hidden rounded-lg" style={{ background: 'var(--bg-elevated)' }}>
                        {appearanceDetail.meta.uiConfig?.coverAsset ? (
                          <img src={assetUrl(appearanceDetail.meta.uiConfig.coverAsset)} alt="" className="h-full w-full object-cover" />
                        ) : null}
                      </div>
                      <div className="flex gap-2">
                        <label className="df-btn h-7 cursor-pointer px-2.5 text-[11px]">
                          <Upload className="mr-1 h-3 w-3" />
                          <span>{busy?.startsWith('appearance-upload:cover') ? '上传中…' : '上传封面'}</span>
                          <input
                            type="file"
                            accept={ACCEPT_IMAGE}
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) void uploadAppearanceAsset(f, 'cover');
                              e.target.value = '';
                            }}
                          />
                        </label>
                        {appearanceDetail.meta.uiConfig?.coverAsset && (
                          <button type="button" onClick={() => void removeAppearanceAsset('cover')} className="df-btn-ghost h-7 px-2 text-[11px]">
                            移除
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                      作品默认阅读背景
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="h-20 w-32 overflow-hidden rounded-lg" style={{ background: 'var(--bg-elevated)' }}>
                        {appearanceDetail.meta.uiConfig?.ambientAsset ? (
                          <img src={assetUrl(appearanceDetail.meta.uiConfig.ambientAsset)} alt="" className="h-full w-full object-cover" />
                        ) : null}
                      </div>
                      <div className="flex gap-2">
                        <label className="df-btn h-7 cursor-pointer px-2.5 text-[11px]">
                          <Upload className="mr-1 h-3 w-3" />
                          <span>{busy?.startsWith('appearance-upload:ambient') ? '上传中…' : '上传背景'}</span>
                          <input
                            type="file"
                            accept={ACCEPT_IMAGE}
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) void uploadAppearanceAsset(f, 'ambient');
                              e.target.value = '';
                            }}
                          />
                        </label>
                        {appearanceDetail.meta.uiConfig?.ambientAsset && (
                          <button type="button" onClick={() => void removeAppearanceAsset('ambient')} className="df-btn-ghost h-7 px-2 text-[11px]">
                            移除
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                      分大区场景背景（进入对应大区自动淡入）
                    </div>
                    {regions.length === 0 ? (
                      <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        该作品还没有为大区填写名称，可在「创作工坊 → 世界设定」补齐后再绑定。
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {regions.map((region) => {
                          const asset = appearanceDetail.meta.uiConfig?.regionAssets?.[region];
                          return (
                            <div
                              key={region}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-lg px-2.5 py-2"
                              style={{ background: 'var(--bg-page)' }}
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <div className="h-10 w-16 overflow-hidden rounded" style={{ background: 'var(--bg-elevated)' }}>
                                  {asset ? <img src={assetUrl(asset)} alt="" className="h-full w-full object-cover" /> : null}
                                </div>
                                <span className="truncate text-[11.5px]" style={{ color: 'var(--text-main)' }}>
                                  {region}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <label className="df-btn h-6 cursor-pointer px-2 text-[10.5px]">
                                  <span>{busy === `appearance-upload:${region}` ? '上传中…' : asset ? '更换' : '上传'}</span>
                                  <input
                                    type="file"
                                    accept={ACCEPT_IMAGE}
                                    className="hidden"
                                    onChange={(e) => {
                                      const f = e.target.files?.[0];
                                      if (f) void uploadAppearanceAsset(f, region);
                                      e.target.value = '';
                                    }}
                                  />
                                </label>
                                {asset && (
                                  <button
                                    type="button"
                                    onClick={() => void removeAppearanceAsset(region)}
                                    className="df-btn-ghost h-6 px-2 text-[10.5px]"
                                  >
                                    移除
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>,
        document.body,
      )}

      {toast && (
        <div
          className="df-pill df-glass fixed bottom-20 left-1/2 z-50 -translate-x-1/2 px-3.5 py-2 text-xs shadow-lg sm:bottom-5"
          style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)', color: 'var(--text-main)' }}
        >
          {toast}
        </div>
      )}
    </div>
  );
};
