import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import type { PluginSummary, PluginUiFloatingPanel } from '../../shared/plugin-types.js';
import { PluginMountSlot, usePluginRuntime } from '../plugins/plugin-runtime.js';
import { useEscapeKey } from './DialogModal.js';

interface PanelEntry {
  key: string;
  plugin: PluginSummary;
  panel: PluginUiFloatingPanel;
}

interface DragState {
  key: string;
  pointerId: number;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
}

const MOBILE_QUERY = '(max-width: 640px)';
const EDGE_MARGIN = 8;

function useIsMobileViewport(): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia(MOBILE_QUERY).matches;
  });
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(MOBILE_QUERY);
    const onChange = () => setIsMobile(mq.matches);
    onChange();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    mq.addListener(onChange);
    return () => mq.removeListener(onChange);
  }, []);
  return isMobile;
}

/**
 * 应用插件悬浮层宿主：
 * - 悬浮球入口 + 可拖拽窗口（Pointer Events + setPointerCapture + touch-action: none）；
 * - ≤640px 自动切换为底部抽屉（Bottom Sheet），预留 env(safe-area-inset-bottom)；
 * - Esc 通过统一 escapeStack 栈顶优先关闭最近打开的窗口。
 */
export const PluginFloatingHost: React.FC = () => {
  const { runtime, version } = usePluginRuntime();
  const isMobile = useIsMobileViewport();
  const snapshot = runtime.getSnapshot();
  const [openOrder, setOpenOrder] = useState<string[]>([]);
  const [positions, setPositions] = useState<Record<string, { x: number; y: number }>>({});
  const dragRef = useRef<DragState | null>(null);
  const panelRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const initializedDefaultKeysRef = useRef<Set<string>>(new Set());

  const plugins = runtime.getPlugins();
  const entries = useMemo<PanelEntry[]>(() => {
    const list: PanelEntry[] = [];
    for (const plugin of plugins) {
      if (!plugin.enabled || !plugin.valid || plugin.circuitBroken) continue;
      for (const panel of plugin.ui?.floatingPanels || []) {
        if (!runtime.hasSlotRenderer(plugin.id, 'floating_panel', panel.id)) continue;
        list.push({ key: `${plugin.id}:${panel.id}`, plugin, panel });
      }
    }
    return list;
  }, [plugins, runtime, version]);

  // 切换存档时关闭全部悬浮窗并重置位置与 defaultOpen 初始化标记（零业务状态残留）
  const saveId = snapshot.saveId;
  const lastSaveRef = useRef<string | null>(saveId);
  useEffect(() => {
    if (lastSaveRef.current !== saveId) {
      lastSaveRef.current = saveId;
      initializedDefaultKeysRef.current.clear();
      setOpenOrder([]);
      setPositions({});
    }
  }, [saveId]);

  // 插件被禁用/删除/重载后清理打开状态，并在首次注册且 defaultOpen=true 时自动展开一次
  const entryKeySet = useMemo(() => new Set(entries.map((e) => e.key)), [entries]);
  useEffect(() => {
    for (const seenKey of [...initializedDefaultKeysRef.current]) {
      if (!entryKeySet.has(seenKey)) {
        initializedDefaultKeysRef.current.delete(seenKey);
      }
    }
    const newlyOpenedDefaults: string[] = [];
    for (const entry of entries) {
      if (!initializedDefaultKeysRef.current.has(entry.key)) {
        initializedDefaultKeysRef.current.add(entry.key);
        if (entry.panel.defaultOpen) {
          newlyOpenedDefaults.push(entry.key);
        }
      }
    }
    setOpenOrder((prev) => {
      const retained = prev.filter((key) => entryKeySet.has(key));
      const added = newlyOpenedDefaults.filter((key) => !retained.includes(key));
      if (retained.length === prev.length && added.length === 0) return prev;
      return [...retained, ...added];
    });
  }, [entries, entryKeySet]);

  const closePanel = useCallback((key: string) => {
    setOpenOrder((prev) => prev.filter((item) => item !== key));
  }, []);

  const closeTopmost = useCallback(() => {
    setOpenOrder((prev) => {
      if (prev.length === 0) return prev;
      return prev.slice(0, -1);
    });
  }, []);

  useEscapeKey(closeTopmost, openOrder.length > 0);

  const togglePanel = useCallback(
    (entry: PanelEntry) => {
      setOpenOrder((prev) => {
        if (prev.includes(entry.key)) return prev.filter((item) => item !== entry.key);
        return [...prev, entry.key];
      });
    },
    [],
  );

  // 注册悬浮窗程序化开关控制器（插件仅可操作自身 panelId）
  useEffect(() => {
    return runtime.registerFloatingPanelController({
      open: (key) => {
        if (!entryKeySet.has(key)) return false;
        setOpenOrder((prev) => (prev.includes(key) && prev[prev.length - 1] === key ? prev : [...prev.filter((k) => k !== key), key]));
        return true;
      },
      close: (key) => {
        if (!entryKeySet.has(key)) return false;
        setOpenOrder((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : prev));
        return true;
      },
      toggle: (key) => {
        if (!entryKeySet.has(key)) return false;
        setOpenOrder((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
        return true;
      },
    });
  }, [runtime, entryKeySet]);

  const clampPosition = useCallback((key: string, x: number, y: number): { x: number; y: number } => {
    const el = panelRefs.current.get(key);
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const width = el?.offsetWidth ?? 320;
    const height = el?.offsetHeight ?? 260;
    const minVisibleX = 48;
    const maxX = Math.max(EDGE_MARGIN, vw - Math.min(width, vw - EDGE_MARGIN * 2) - EDGE_MARGIN);
    const maxY = Math.max(EDGE_MARGIN, vh - minVisibleX - 48);
    return {
      x: Math.min(Math.max(x, EDGE_MARGIN - (width - minVisibleX)), maxX),
      y: Math.min(Math.max(y, EDGE_MARGIN), maxY - Math.min(height, 80) + Math.min(height, 80)),
    };
  }, []);

  const handlePointerDown = (entryKey: string) => (e: React.PointerEvent<HTMLDivElement>) => {
    if (isMobile) return;
    if ((e.target as HTMLElement | null)?.closest('button')) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const el = panelRefs.current.get(entryKey);
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cur = positions[entryKey] || { x: rect.left, y: rect.top };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore pointer capture failure
    }
    dragRef.current = {
      key: entryKey,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: cur.x,
      originY: cur.y,
    };
    // 拖拽置顶
    setOpenOrder((prev) => {
      if (!prev.includes(entryKey) || prev[prev.length - 1] === entryKey) return prev;
      return [...prev.filter((k) => k !== entryKey), entryKey];
    });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    const next = clampPosition(drag.key, drag.originX + dx, drag.originY + dy);
    setPositions((prev) => ({ ...prev, [drag.key]: next }));
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore release failure
    }
    dragRef.current = null;
  };

  if (entries.length === 0) return null;

  const openEntries = entries.filter((entry) => openOrder.includes(entry.key));
  const mobileTopEntry = isMobile && openOrder.length > 0
    ? entries.find((entry) => entry.key === openOrder[openOrder.length - 1])
    : undefined;

  const renderPanelContent = (entry: PanelEntry) => (
    <PluginMountSlot
      pluginId={entry.plugin.id}
      slotType="floating_panel"
      slotId={entry.panel.id}
      mountKey={`${snapshot.saveId ?? ''}:${entry.key}`}
      context={{
        saveId: snapshot.saveId,
        headTurnId: snapshot.headTurnId,
        headTurnIndex: snapshot.headTurnIndex,
        contentRevision: snapshot.contentRevision,
        attachmentRevision: snapshot.attachmentRevision,
        panelId: entry.panel.id,
      }}
      contextKey={`${snapshot.saveId ?? ''}:${entry.key}:${snapshot.headTurnId ?? ''}:${snapshot.headTurnIndex ?? ''}:${snapshot.contentRevision ?? ''}:${snapshot.attachmentRevision ?? ''}`}
      className="min-h-0 flex-1 overflow-auto"
    />
  );

  const overlay = (
    <div data-plugin-floating-host="true" data-plugin-floating-mobile={isMobile ? 'true' : 'false'}>
      {/* 悬浮球入口（始终可点，无 hover-only） */}
      <div
        className="fixed right-3 z-[65] flex flex-col items-end gap-2"
        style={{
          bottom: `calc(16px + env(safe-area-inset-bottom, 0px))`,
        }}
      >
        {entries.map((entry) => {
          const isOpen = openOrder.includes(entry.key);
          return (
            <button
              key={entry.key}
              type="button"
              data-plugin-floating-ball={entry.key}
              data-plugin-id={entry.plugin.id}
              aria-label={`${isOpen ? '收起' : '打开'}插件面板：${entry.panel.title}`}
              aria-expanded={isOpen ? 'true' : 'false'}
              title={`${entry.panel.title} · ${entry.plugin.name}`}
              onClick={() => togglePanel(entry)}
              className="flex h-12 w-12 items-center justify-center rounded-full border text-lg shadow-lg transition-transform active:scale-95"
              style={{
                touchAction: 'manipulation',
                background: isOpen ? 'var(--accent-primary)' : 'var(--bg-panel, #1f2937)',
                color: isOpen ? '#fff' : 'var(--text-primary)',
                borderColor: isOpen ? 'var(--accent-primary)' : 'var(--border-subtle, rgba(127,127,127,0.4))',
              }}
            >
              <span aria-hidden="true">{entry.panel.icon || '🧩'}</span>
            </button>
          );
        })}
      </div>

      {/* 桌面端：可拖拽悬浮窗 */}
      {!isMobile &&
        openEntries.map((entry) => {
          const pos = positions[entry.key] || {
            x: Math.max(EDGE_MARGIN, (typeof window !== 'undefined' ? window.innerWidth : 1280) - (entry.panel.width ?? 320) - 76),
            y: 90 + (openOrder.indexOf(entry.key) % 5) * 28,
          };
          const width = entry.panel.width ?? 320;
          const height = entry.panel.height ?? 260;
          const zBase = 70 + openOrder.indexOf(entry.key);
          return (
            <div
              key={entry.key}
              ref={(el) => {
                if (el) panelRefs.current.set(entry.key, el);
                else panelRefs.current.delete(entry.key);
              }}
              data-plugin-floating-panel={entry.key}
              data-plugin-id={entry.plugin.id}
              role="dialog"
              aria-label={entry.panel.title}
              className="fixed flex flex-col overflow-hidden rounded-2xl border shadow-2xl"
              style={{
                left: pos.x,
                top: pos.y,
                width: `min(${width}px, calc(100vw - 16px))`,
                height: `min(${height}px, calc(100vh - 24px))`,
                zIndex: zBase,
                background: 'var(--bg-panel, #111827)',
                borderColor: 'var(--border-subtle, rgba(127,127,127,0.35))',
              }}
            >
              <div
                data-plugin-floating-drag-handle={entry.key}
                onPointerDown={handlePointerDown(entry.key)}
                onPointerMove={handlePointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                className="flex shrink-0 cursor-move select-none items-center justify-between gap-2 border-b px-3 py-2"
                style={{
                  borderColor: 'var(--border-subtle)',
                  touchAction: 'none',
                  background: 'var(--bg-elevated, rgba(127,127,127,0.08))',
                }}
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  <span aria-hidden="true">{entry.panel.icon || '🧩'}</span>
                  <span className="truncate text-xs font-semibold">{entry.panel.title}</span>
                  <span className="truncate text-[10px]" style={{ color: 'var(--text-muted)' }}>
                    · {entry.plugin.name}
                  </span>
                </div>
                <button
                  type="button"
                  data-plugin-floating-close={entry.key}
                  aria-label={`关闭${entry.panel.title}`}
                  onClick={() => closePanel(entry.key)}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
                  style={{ color: 'var(--text-muted)', touchAction: 'manipulation' }}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-auto">{renderPanelContent(entry)}</div>
            </div>
          );
        })}

      {/* 移动端：仅显示栈顶面板的底部抽屉，预留 safe-area-inset-bottom */}
      {isMobile && mobileTopEntry && (
        <div
          data-plugin-floating-sheet={mobileTopEntry.key}
          data-plugin-id={mobileTopEntry.plugin.id}
          role="dialog"
          aria-label={mobileTopEntry.panel.title}
          className="fixed inset-x-0 bottom-0 z-[75] flex flex-col overflow-hidden rounded-t-2xl border shadow-2xl"
          style={{
            height: `min(${Math.min(mobileTopEntry.panel.height ?? 320, 520)}px, 72vh)`,
            paddingBottom: 'env(safe-area-inset-bottom, 0px)',
            background: 'var(--bg-panel, #111827)',
            borderColor: 'var(--border-subtle, rgba(127,127,127,0.35))',
            boxSizing: 'border-box',
          }}
        >
          <div
            className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex min-w-0 items-center gap-1.5">
              <span aria-hidden="true">{mobileTopEntry.panel.icon || '🧩'}</span>
              <span className="truncate text-xs font-semibold">{mobileTopEntry.panel.title}</span>
              <span className="truncate text-[10px]" style={{ color: 'var(--text-muted)' }}>
                · {mobileTopEntry.plugin.name}
              </span>
            </div>
            <button
              type="button"
              data-plugin-floating-close={mobileTopEntry.key}
              aria-label={`关闭${mobileTopEntry.panel.title}`}
              onClick={() => closePanel(mobileTopEntry.key)}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
              style={{ color: 'var(--text-muted)', touchAction: 'manipulation' }}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">{renderPanelContent(mobileTopEntry)}</div>
        </div>
      )}
    </div>
  );

  if (typeof document === 'undefined') return overlay;
  return createPortal(overlay, document.body);
};

export default PluginFloatingHost;
