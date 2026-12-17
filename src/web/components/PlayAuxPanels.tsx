import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  List,
  Loader2,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BookmarkListEntry,
  PipelineNotice,
  ProseSearchHit,
  ProseSearchResult,
  SaveTocEntry,
} from '../../shared/types.js';
import { api } from '../api.js';

function HighlightedSnippet({
  text,
  ranges,
}: {
  text: string;
  ranges: Array<{ start: number; end: number }>;
}) {
  if (ranges.length === 0) return <>{text}</>;
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  ranges.forEach((range, idx) => {
    const start = Math.max(cursor, Math.min(range.start, text.length));
    const end = Math.max(start, Math.min(range.end, text.length));
    if (start > cursor) parts.push(text.slice(cursor, start));
    if (end > start) {
      parts.push(
        <mark key={`m_${idx}`} className="df-search-mark">
          {text.slice(start, end)}
        </mark>,
      );
    }
    cursor = end;
  });
  if (cursor < text.length) parts.push(text.slice(cursor));
  return <>{parts}</>;
}

export interface BookmarkPanelProps {
  saveId: string;
  bookmarks: BookmarkListEntry[];
  onOpenBookmark: (bookmark: BookmarkListEntry) => void;
  onUpdateBookmark: (
    bookmarkId: string,
    patch: { note?: string | null; tags?: string[] },
  ) => Promise<void>;
  onDeleteBookmark: (bookmarkId: string) => Promise<void>;
  onClose: () => void;
  embedded?: boolean;
}

export const BookmarkPanel: React.FC<BookmarkPanelProps> = ({
  saveId,
  bookmarks,
  onOpenBookmark,
  onUpdateBookmark,
  onDeleteBookmark,
  onClose,
  embedded = false,
}) => {
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [tagsDraft, setTagsDraft] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);

  const allTags = useMemo(
    () => Array.from(new Set(bookmarks.flatMap((b) => b.tags))).slice(0, 24),
    [bookmarks],
  );
  const filtered = tagFilter ? bookmarks.filter((b) => b.tags.includes(tagFilter)) : bookmarks;

  const startEdit = (entry: BookmarkListEntry) => {
    setEditingId(entry.id);
    setNoteDraft(entry.note ?? '');
    setTagsDraft(entry.tags.join('，'));
  };

  const saveEdit = async (entry: BookmarkListEntry) => {
    setSavingId(entry.id);
    try {
      const tags = tagsDraft
        .split(/[,，;；\s]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      await onUpdateBookmark(entry.id, { note: noteDraft.trim() || null, tags });
      setEditingId(null);
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="space-y-2.5">
      {!embedded && (
        <div className="flex items-center justify-between px-1">
          <span className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--text-main)' }}>
            <Star className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />
            整回收藏
            {bookmarks.length > 0 && (
              <span className="df-tabular text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                {bookmarks.length}
              </span>
            )}
          </span>
          <span className="flex items-center gap-2">
            <a
              href={api.exportBookmarksUrl(saveId)}
              download
              className="inline-flex items-center gap-1 text-[11px]"
              style={{ color: 'var(--accent-primary)' }}
              title="导出收藏为 Markdown 合集"
            >
              <ExternalLink className="h-3 w-3" />
              导出
            </a>
          </span>
        </div>
      )}
      {embedded && (
        <div className="flex items-center justify-end px-1">
          <a
            href={api.exportBookmarksUrl(saveId)}
            download
            className="inline-flex items-center gap-1 text-[11px]"
            style={{ color: 'var(--accent-primary)' }}
            title="导出收藏为 Markdown 合集"
          >
            <ExternalLink className="h-3 w-3" />
            导出收藏
          </a>
        </div>
      )}

      {allTags.length > 0 && (
        <div className="flex flex-wrap gap-1 px-0.5">
          {allTags.map((tag) => {
            const active = tagFilter === tag;
            return (
              <button
                key={tag}
                type="button"
                onClick={() => setTagFilter(active ? null : tag)}
                className="df-pill h-5 px-2 text-[10px]"
                style={{
                  background: active ? 'var(--accent-primary)' : 'var(--bg-elevated)',
                  color: active ? 'var(--accent-primary-contrast)' : 'var(--text-muted)',
                }}
              >
                #{tag}
              </button>
            );
          })}
        </div>
      )}

      {filtered.length === 0 && (
        <div className="px-1 py-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
          {bookmarks.length === 0
            ? '暂无收藏。在任意回合卡片右上角点「收藏」，即可整回摘录并随时回看。'
            : '该标签下暂无收藏。'}
        </div>
      )}

      {filtered.map((entry) => (
        <div
          key={entry.id}
          className="df-surface px-2.5 py-2"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                onOpenBookmark(entry);
                onClose();
              }}
              className="min-w-0 text-left text-[11.5px] font-semibold"
              style={{ color: 'var(--accent-primary)' }}
              title="跳转到该回合"
            >
              {entry.turnIndex === 0 ? '序幕' : `第 ${entry.turnIndex} 回`}
            </button>
            <span className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => (editingId === entry.id ? setEditingId(null) : startEdit(entry))}
                className="df-btn-ghost h-6 px-1.5 text-[10.5px]"
              >
                备注
              </button>
              <button
                type="button"
                disabled={savingId === entry.id}
                onClick={() => void onDeleteBookmark(entry.id)}
                className="df-btn-ghost h-6 px-1.5 text-[10.5px]"
                style={{ color: 'var(--accent-danger)' }}
                title="取消收藏"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </span>
          </div>

          <div className="mt-1 line-clamp-2 text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            {entry.prosePreview || entry.userInputPreview}
          </div>

          {entry.note && editingId !== entry.id && (
            <div className="mt-1 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              备注：{entry.note}
            </div>
          )}
          {entry.tags.length > 0 && editingId !== entry.id && (
            <div className="mt-1 flex flex-wrap gap-1">
              {entry.tags.map((tag) => (
                <span
                  key={tag}
                  className="df-pill h-5 px-1.5 text-[11px]"
                  style={{ background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}
                >
                  #{tag}
                </span>
              ))}
            </div>
          )}

          {editingId === entry.id && (
            <div className="mt-1.5 space-y-1.5">
              <input
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                placeholder="一句话备注（可留空）"
                className="df-input h-7 w-full px-2 text-[11px]"
              />
              <input
                value={tagsDraft}
                onChange={(e) => setTagsDraft(e.target.value)}
                placeholder="标签，用逗号或空格分隔"
                className="df-input h-7 w-full px-2 text-[11px]"
              />
              <div className="flex justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setEditingId(null)}
                  className="df-btn-ghost h-6 px-2 text-[10.5px]"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={savingId === entry.id}
                  onClick={() => void saveEdit(entry)}
                  className="df-btn h-6 px-2 text-[10.5px] font-medium"
                  style={{ color: 'var(--accent-primary)' }}
                >
                  {savingId === entry.id ? '保存中…' : '保存备注'}
                </button>
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
};

export interface DirectoryVolume {
  id: string;
  volumeIndex: number;
  fromTurnIndex: number;
  toTurnIndex: number;
  title: string;
  summaryText: string;
}

export interface DirectoryDrawerPanelProps {
  saveId: string;
  totalTurns: number;
  timelineRevision: number;
  contentRevision: number;
  volumes: DirectoryVolume[];
  bookmarks: BookmarkListEntry[];
  initialTab?: 'toc' | 'bookmarks';
  focusSearch?: boolean;
  focusSearchNonce?: number;
  onJumpToTurnByIndex: (turnIndex: number) => void;
  onJumpToTocEntry: (entry: SaveTocEntry) => void;
  onOpenBookmark: (entry: BookmarkListEntry) => void;
  onOpenSearchHit: (hit: ProseSearchHit) => void;
  onUpdateBookmark: (
    bookmarkId: string,
    patch: { note?: string | null; tags?: string[] },
  ) => Promise<void>;
  onDeleteBookmark: (bookmarkId: string) => Promise<void>;
  onNotice?: (notice: PipelineNotice) => void;
  onClose: () => void;
}

type DirectorySearchFilter = 'all' | 'prose' | 'user' | 'bookmarked';

const DIRECTORY_FILTERS: Array<{ key: DirectorySearchFilter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'prose', label: '仅正文' },
  { key: 'user', label: '仅输入' },
  { key: 'bookmarked', label: '仅收藏' },
];

export const DirectoryDrawerPanel: React.FC<DirectoryDrawerPanelProps> = ({
  saveId,
  totalTurns,
  timelineRevision,
  contentRevision,
  volumes,
  bookmarks,
  initialTab = 'toc',
  focusSearch = false,
  focusSearchNonce = 0,
  onJumpToTurnByIndex,
  onJumpToTocEntry,
  onOpenBookmark,
  onOpenSearchHit,
  onUpdateBookmark,
  onDeleteBookmark,
  onNotice,
  onClose,
}) => {
  const [tab, setTab] = useState<'toc' | 'bookmarks'>(initialTab);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<DirectorySearchFilter>('all');
  const [result, setResult] = useState<ProseSearchResult | null>(null);
  const [searching, setSearching] = useState(false);
  const [tocItems, setTocItems] = useState<SaveTocEntry[]>([]);
  const [tocLoading, setTocLoading] = useState(true);
  const [tocError, setTocError] = useState<string | null>(null);
  const [expandedVolumes, setExpandedVolumes] = useState<Record<string, boolean>>({});
  const searchSeqRef = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const bookmarkKey = useMemo(
    () => bookmarks.map((entry) => entry.turnId).sort().join('|'),
    [bookmarks],
  );

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    setQuery('');
    setFilter('all');
    setResult(null);
    setExpandedVolumes({});
  }, [saveId]);

  useEffect(() => {
    if (!focusSearch) return;
    const coarsePointer =
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(hover: none) and (pointer: coarse)').matches ||
        (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0));
    if (!coarsePointer) inputRef.current?.focus();
  }, [focusSearch, focusSearchNonce]);

  useEffect(() => {
    let cancelled = false;
    setTocLoading(true);
    setTocError(null);
    void api
      .getSaveTree(saveId, { toc: true })
      .then((res) => {
        if (cancelled) return;
        setTocItems(res.tocItems ?? []);
      })
      .catch((err) => {
        if (cancelled) return;
        const detail = err instanceof Error ? err.message : String(err);
        setTocError(detail);
        onNotice?.({
          id: `ntc_toc_${Date.now().toString(36)}`,
          level: 'error',
          stage: '章节目录',
          title: '加载全档目录失败',
          detail,
          createdAt: Date.now(),
        });
      })
      .finally(() => {
        if (!cancelled) setTocLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [saveId, timelineRevision, contentRevision, bookmarkKey, onNotice]);

  const runSearch = async (raw: string, activeFilter: DirectorySearchFilter = filter) => {
    const q = raw.trim();
    if (!q) {
      setResult(null);
      return;
    }
    const seq = ++searchSeqRef.current;
    setSearching(true);
    try {
      const res = await api.searchSaveProse(saveId, {
        q,
        scope: 'lineage',
        limit: 30,
        matchIn:
          activeFilter === 'prose' ? 'prose' : activeFilter === 'user' ? 'user' : 'all',
        bookmarkedOnly: activeFilter === 'bookmarked' || undefined,
      });
      if (searchSeqRef.current !== seq) return;
      setResult(res);
    } catch (err) {
      if (searchSeqRef.current !== seq) return;
      setResult(null);
      onNotice?.({
        id: `ntc_search_${Date.now().toString(36)}`,
        level: 'error',
        stage: '聊天检索',
        title: '全文检索失败',
        detail: err instanceof Error ? err.message : String(err),
        createdAt: Date.now(),
      });
    } finally {
      if (searchSeqRef.current === seq) setSearching(false);
    }
  };

  const numericTarget = useMemo(() => {
    const trimmed = query.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const n = Number(trimmed);
    if (!Number.isFinite(n) || n < 0 || n > totalTurns) return null;
    return Math.floor(n);
  }, [query, totalTurns]);

  const visibleResult = useMemo(
    () => (result && result.query === query.trim() ? result : null),
    [result, query],
  );

  const sortedVolumes = useMemo(
    () => [...volumes].sort((a, b) => a.volumeIndex - b.volumeIndex),
    [volumes],
  );

  const unarchivedTocItems = useMemo(
    () =>
      tocItems.filter(
        (item) =>
          !sortedVolumes.some(
            (volume) =>
              item.turnIndex >= volume.fromTurnIndex && item.turnIndex <= volume.toTurnIndex,
          ),
      ),
    [tocItems, sortedVolumes],
  );

  const renderTocRow = (entry: SaveTocEntry) => {
    const timePlace = [entry.eraDate, entry.location].filter(Boolean).join(' · ');
    return (
      <button
        key={entry.turnId}
        type="button"
        onClick={() => {
          onJumpToTocEntry(entry);
          onClose();
        }}
        className="df-surface-interactive w-full px-2.5 py-2 text-left"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-1.5">
            <span
              className="shrink-0 text-[11.5px] font-semibold"
              style={{ color: 'var(--accent-primary)' }}
            >
              {entry.turnIndex === 0 ? '序幕' : `第 ${entry.turnIndex} 回`}
            </span>
            {entry.hasDeath && (
              <span
                className="df-pill h-4 shrink-0 px-1.5 text-[9.5px]"
                style={{
                  background: 'var(--accent-danger-soft, rgba(239,68,68,0.12))',
                  color: 'var(--accent-danger, #ef4444)',
                }}
              >
                人物退场
              </span>
            )}
          </span>
          <span className="flex shrink-0 items-center gap-1.5">
            {timePlace && (
              <span className="max-w-[150px] truncate text-[10px]" style={{ color: 'var(--text-muted)' }}>
                {timePlace}
              </span>
            )}
            <Star
              className="h-3 w-3 shrink-0"
              style={{ color: entry.bookmarked ? 'var(--accent-primary)' : 'var(--border-strong)' }}
              fill={entry.bookmarked ? 'currentColor' : 'none'}
              aria-label={entry.bookmarked ? '已收藏' : '未收藏'}
            />
          </span>
        </div>
        <div
          className="mt-1 line-clamp-2 text-[11px] leading-relaxed"
          style={{ color: 'var(--text-secondary)' }}
        >
          {entry.summary || entry.userInputPreview || '（无摘要）'}
        </div>
        {entry.prosePreview && entry.prosePreview !== entry.summary && (
          <div
            className="mt-0.5 line-clamp-1 text-[10px]"
            style={{ color: 'var(--text-muted)' }}
          >
            {entry.prosePreview}
          </div>
        )}
      </button>
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col text-xs">
      <div
        className="flex shrink-0 items-center justify-between gap-2 border-b px-1 pb-2"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <span className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--text-main)' }}>
          <List className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />
          目录
        </span>
        <button
          type="button"
          onClick={onClose}
          className="df-btn-ghost h-7 w-7 p-0"
          style={{ color: 'var(--text-muted)' }}
          title="关闭目录"
          aria-label="关闭目录"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="shrink-0 space-y-2 pt-2.5">
        <div className="flex items-center gap-1.5">
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void runSearch(query);
              }
            }}
            placeholder="输入关键词回车检索，或输入回号直达"
            className="df-input h-8 min-w-0 flex-1 px-2.5 text-xs"
            aria-label="检索或跳转回号"
          />
          <button
            type="button"
            disabled={searching || !query.trim()}
            onClick={() => void runSearch(query)}
            className="df-btn h-8 shrink-0 px-3 text-xs font-medium"
            style={{ color: 'var(--accent-primary)' }}
          >
            {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : '检索'}
          </button>
        </div>

        {numericTarget !== null && (
          <button
            type="button"
            onClick={() => {
              onJumpToTurnByIndex(numericTarget);
              onClose();
            }}
            className="df-surface-interactive flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left"
          >
            <span style={{ color: 'var(--accent-primary)' }}>
              跳转到{numericTarget === 0 ? '序幕' : `第 ${numericTarget} 回`}
            </span>
            <ChevronRight className="h-3.5 w-3.5" style={{ color: 'var(--text-muted)' }} />
          </button>
        )}

        <div className="flex flex-wrap items-center gap-1">
          {DIRECTORY_FILTERS.map((item) => {
            const active = filter === item.key;
            return (
              <button
                key={item.key}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setFilter(item.key);
                  if (query.trim()) void runSearch(query, item.key);
                }}
                className="df-pill h-6 px-2 text-[10.5px] transition-colors"
                style={{
                  background: active ? 'var(--accent-primary)' : 'var(--bg-elevated)',
                  color: active ? 'var(--accent-primary-contrast)' : 'var(--text-muted)',
                }}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      <div
        className="mt-2 flex shrink-0 items-center gap-1 border-b pb-1.5"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <button
          type="button"
          data-active={tab === 'toc'}
          onClick={() => setTab('toc')}
          className="df-segmented-item h-7 rounded-lg px-3 text-[11.5px]"
          style={{
            background: tab === 'toc' ? 'var(--accent-primary-soft)' : 'transparent',
            color: tab === 'toc' ? 'var(--accent-primary)' : 'var(--text-muted)',
            fontWeight: tab === 'toc' ? 600 : 400,
          }}
        >
          章节目录
        </button>
        <button
          type="button"
          data-active={tab === 'bookmarks'}
          onClick={() => setTab('bookmarks')}
          className="df-segmented-item h-7 rounded-lg px-3 text-[11.5px]"
          style={{
            background: tab === 'bookmarks' ? 'var(--accent-primary-soft)' : 'transparent',
            color: tab === 'bookmarks' ? 'var(--accent-primary)' : 'var(--text-muted)',
            fontWeight: tab === 'bookmarks' ? 600 : 400,
          }}
        >
          整回收藏{bookmarks.length > 0 ? ` ${bookmarks.length}` : ''}
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-0.5 pb-2 pt-2">
        {visibleResult && (
          <div className="mb-2 space-y-1.5">
            <div className="flex items-center justify-between px-1 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              <span>
                共 {visibleResult.total} 条命中
                {visibleResult.hasMore
                  ? `，当前显示前 ${visibleResult.hits.length} 条（请补充更精确的关键词）`
                  : ''}
              </span>
            </div>
            {visibleResult.hits.length === 0 ? (
              <div className="px-1 py-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                未找到匹配内容，试试更短或更精确的关键词。
              </div>
            ) : (
              visibleResult.hits.map((hit) => (
                <button
                  key={hit.turnId}
                  type="button"
                  onClick={() => onOpenSearchHit(hit)}
                  className="df-surface-interactive w-full px-2.5 py-2 text-left"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11.5px] font-semibold" style={{ color: 'var(--accent-primary)' }}>
                      {hit.turnIndex === 0 ? '序幕' : `第 ${hit.turnIndex} 回`}
                    </span>
                    <span
                      className="df-pill h-5 px-1.5 text-[10px]"
                      style={{ background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}
                    >
                      {hit.matchSource === 'user' ? '玩家输入' : hit.matchSource === 'prose' ? '正文' : '输入+正文'}
                    </span>
                  </div>
                  <div className="mt-1 line-clamp-3 text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                    <HighlightedSnippet text={hit.snippet} ranges={hit.highlightRanges} />
                  </div>
                  {hit.userInputPreview && (
                    <div className="mt-1 line-clamp-1 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      {hit.userInputPreview}
                    </div>
                  )}
                </button>
              ))
            )}
            <div className="border-t" style={{ borderColor: 'var(--border-subtle)' }} />
          </div>
        )}

        {tab === 'toc' && (
          <div className="space-y-2">
            {tocLoading && (
              <div className="flex items-center gap-1.5 px-1 py-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                正在加载全档目录…
              </div>
            )}
            {tocError && !tocLoading && (
              <div className="px-1 py-2 text-[11px]" style={{ color: 'var(--accent-danger, #ef4444)' }}>
                加载目录失败：{tocError}
              </div>
            )}
            {!tocLoading && !tocError && sortedVolumes.map((volume) => {
              const entries = tocItems.filter(
                (item) => item.turnIndex >= volume.fromTurnIndex && item.turnIndex <= volume.toTurnIndex,
              );
              const expanded = expandedVolumes[volume.id] !== false;
              const rangeLabel = `第 ${volume.fromTurnIndex}–${volume.toTurnIndex} 回`;
              return (
                <div
                  key={volume.id}
                  className="df-surface overflow-hidden"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() =>
                      setExpandedVolumes((prev) => ({ ...prev, [volume.id]: !expanded }))
                    }
                    className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left"
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      {expanded ? (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-primary)' }} />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
                      )}
                      <span className="truncate text-[11.5px] font-semibold" style={{ color: 'var(--text-main)' }}>
                        {volume.title}
                      </span>
                    </span>
                    <span className="shrink-0 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                      {rangeLabel}
                    </span>
                  </button>
                  <div
                    className="line-clamp-2 px-2.5 pb-2 text-[10.5px] leading-relaxed"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {volume.summaryText}
                  </div>
                  {expanded && (
                    <div className="space-y-1 border-t px-1.5 pb-2 pt-1.5" style={{ borderColor: 'var(--border-subtle)' }}>
                      {entries.length === 0 ? (
                        <div className="px-1 py-1.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                          该卷暂无目录条目。
                        </div>
                      ) : (
                        entries.map(renderTocRow)
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            {!tocLoading && !tocError && unarchivedTocItems.length > 0 && (
              <div className="space-y-1">
                <div className="px-1 text-[10.5px] font-medium" style={{ color: 'var(--text-muted)' }}>
                  当前未归卷回合（{unarchivedTocItems.length}）
                </div>
                {unarchivedTocItems.map(renderTocRow)}
              </div>
            )}
            {!tocLoading && !tocError && tocItems.length === 0 && (
              <div className="px-1 py-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                暂无可用目录条目。
              </div>
            )}
          </div>
        )}

        {tab === 'bookmarks' && (
          <BookmarkPanel
            saveId={saveId}
            bookmarks={bookmarks}
            embedded
            onOpenBookmark={onOpenBookmark}
            onUpdateBookmark={onUpdateBookmark}
            onDeleteBookmark={onDeleteBookmark}
            onClose={onClose}
          />
        )}
      </div>
    </div>
  );
};