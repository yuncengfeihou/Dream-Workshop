import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, Loader2, Search, Star, Trash2 } from 'lucide-react';
import type {
  BookmarkListEntry,
  PipelineNotice,
  ProseSearchHit,
  ProseSearchResult,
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

export interface SearchPanelProps {
  saveId: string;
  onOpenHit: (hit: ProseSearchHit) => void;
  onNotice?: (notice: PipelineNotice) => void;
  onClose: () => void;
}

export const SearchPanel: React.FC<SearchPanelProps> = ({
  saveId,
  onOpenHit,
  onNotice,
  onClose,
}) => {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<'lineage' | 'all'>('lineage');
  const [result, setResult] = useState<ProseSearchResult | null>(null);
  const [searching, setSearching] = useState(false);
  const [pendingHit, setPendingHit] = useState<ProseSearchHit | null>(null);
  const seqRef = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // 移动/触屏设备不自动聚焦，避免虚拟键盘随检索面板弹出
    const coarsePointer =
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(hover: none) and (pointer: coarse)').matches ||
        (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0));
    if (!coarsePointer) inputRef.current?.focus();
  }, []);

  const runSearch = async (raw: string, nextScope: 'lineage' | 'all') => {
    const q = raw.trim();
    setPendingHit(null);
    if (!q) {
      setResult(null);
      return;
    }
    const seq = ++seqRef.current;
    setSearching(true);
    try {
      const res = await api.searchSaveProse(saveId, { q, scope: nextScope, limit: 30 });
      if (seqRef.current === seq) setResult(res);
    } catch (err) {
      if (seqRef.current !== seq) return;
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
      if (seqRef.current === seq) setSearching(false);
    }
  };

  const handleOpen = (hit: ProseSearchHit) => {
    if (!hit.isCurrentLineage) {
      setPendingHit(hit);
      return;
    }
    onOpenHit(hit);
    onClose();
  };

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between px-1">
        <span className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--text-main)' }}>
          <Search className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />
          聊天检索
        </span>
        <button
          type="button"
          onClick={onClose}
          className="text-[11px]"
          style={{ color: 'var(--text-muted)' }}
        >
          收起
        </button>
      </div>

      <div className="flex items-center gap-1.5">
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void runSearch(query, scope);
            }
          }}
          placeholder="输入关键词，回车检索（Ctrl+Shift+F 唤起）"
          className="df-input h-8 w-full px-2.5 text-xs"
        />
        <button
          type="button"
          disabled={searching || !query.trim()}
          onClick={() => void runSearch(query, scope)}
          className="df-btn h-8 shrink-0 px-3 text-xs font-medium"
          style={{ color: 'var(--accent-primary)' }}
        >
          {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : '检索'}
        </button>
      </div>

      <div className="flex items-center justify-between gap-2 px-1">
        <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
          索引当前存档全部玩家输入与正文
        </span>
        <div className="df-segmented">
          <button
            type="button"
            data-active={scope === 'lineage'}
            onClick={() => {
              setScope('lineage');
              if (query.trim()) void runSearch(query, 'lineage');
            }}
            className="df-segmented-item h-6 px-2 text-[10.5px]"
            style={{
              color: scope === 'lineage' ? 'var(--text-main)' : 'var(--text-muted)',
              fontWeight: scope === 'lineage' ? 600 : 400,
            }}
          >
            当前线
          </button>
          <button
            type="button"
            data-active={scope === 'all'}
            onClick={() => {
              setScope('all');
              if (query.trim()) void runSearch(query, 'all');
            }}
            className="df-segmented-item h-6 px-2 text-[10.5px]"
            style={{
              color: scope === 'all' ? 'var(--text-main)' : 'var(--text-muted)',
              fontWeight: scope === 'all' ? 600 : 400,
            }}
          >
            全部
          </button>
        </div>
      </div>

      {pendingHit && (
        <div
          className="space-y-1.5 rounded-lg border px-2.5 py-2 text-[10.5px]"
          style={{
            borderColor: 'var(--accent-secondary)',
            background: 'var(--accent-secondary-soft)',
            color: 'var(--text-secondary)',
          }}
        >
          <div>
            该命中位于其他分支「{pendingHit.branchName}」，跳转会切换当前时间线。
          </div>
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setPendingHit(null)}
              className="df-btn-ghost h-6 px-2 text-[10.5px]"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => {
                onOpenHit(pendingHit);
                setPendingHit(null);
                onClose();
              }}
              className="df-btn h-6 px-2 text-[10.5px] font-medium"
              style={{ color: 'var(--accent-primary)' }}
            >
              切换并跳转
            </button>
          </div>
        </div>
      )}

      {result && (
        <div className="px-1 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
          共 {result.total} 条命中
          {result.hasMore ? `，当前显示前 ${result.hits.length} 条（请补充更精确的关键词）` : ''}
        </div>
      )}

      {result && result.hits.length === 0 && (
        <div className="px-1 py-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
          未找到匹配内容，试试更短或更精确的关键词。
        </div>
      )}

      {result?.hits.map((hit) => (
        <button
          key={hit.turnId}
          type="button"
          onClick={() => handleOpen(hit)}
          className="df-surface-interactive w-full px-2.5 py-2 text-left"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11.5px] font-semibold" style={{ color: 'var(--accent-primary)' }}>
              {hit.turnIndex === 0 ? '序幕' : `第 ${hit.turnIndex} 回`}
            </span>
            <span className="flex items-center gap-1">
              {!hit.isCurrentLineage && (
                <span
                  className="df-pill h-5 px-1.5 text-[10px]"
                  style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}
                  title="该命中不在当前时间线上，点击会先确认切换"
                >
                  {hit.branchName}
                </span>
              )}
              <span
                className="df-pill h-5 px-1.5 text-[10px]"
                style={{ background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}
              >
                {hit.matchSource === 'user' ? '玩家输入' : hit.matchSource === 'prose' ? '正文' : '输入+正文'}
              </span>
            </span>
          </div>
          <div
            className="mt-1 line-clamp-3 text-[11px] leading-relaxed"
            style={{ color: 'var(--text-secondary)' }}
          >
            <HighlightedSnippet text={hit.snippet} ranges={hit.highlightRanges} />
          </div>
          {hit.userInputPreview && (
            <div className="mt-1 line-clamp-1 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              {hit.userInputPreview}
            </div>
          )}
        </button>
      ))}
    </div>
  );
};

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
}

export const BookmarkPanel: React.FC<BookmarkPanelProps> = ({
  saveId,
  bookmarks,
  onOpenBookmark,
  onUpdateBookmark,
  onDeleteBookmark,
  onClose,
}) => {
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [pendingEntry, setPendingEntry] = useState<BookmarkListEntry | null>(null);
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

      {pendingEntry && (
        <div
          className="space-y-1.5 rounded-lg border px-2.5 py-2 text-[10.5px]"
          style={{
            borderColor: 'var(--accent-secondary)',
            background: 'var(--accent-secondary-soft)',
            color: 'var(--text-secondary)',
          }}
        >
          <div>
            该收藏位于其他分支「{pendingEntry.branchName}」，跳转会切换当前时间线。
          </div>
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setPendingEntry(null)}
              className="df-btn-ghost h-6 px-2 text-[10.5px]"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => {
                onOpenBookmark(pendingEntry);
                setPendingEntry(null);
                onClose();
              }}
              className="df-btn h-6 px-2 text-[10.5px] font-medium"
              style={{ color: 'var(--accent-primary)' }}
            >
              切换并跳转
            </button>
          </div>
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
                if (!entry.isCurrentLineage) {
                  setPendingEntry(entry);
                  return;
                }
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
              {!entry.isCurrentLineage && (
                <span
                  className="df-pill h-5 px-1.5 text-[10px]"
                  style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}
                  title="该收藏不在当前时间线上，点击回合号会先确认切换"
                >
                  非当前线
                </span>
              )}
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
                  className="df-pill h-5 px-1.5 text-[9.5px]"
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