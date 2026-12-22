import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import { useEscapeKey } from './DialogModal.js';

export interface DfSelectOption {
  value: string;
  label: string;
  description?: string;
  badge?: string;
  disabled?: boolean;
}

export interface DfSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: DfSelectOption[];
  /** 可选触发按钮 id（供外部 label htmlFor 关联） */
  id?: string;
  placeholder?: string;
  title?: string;
  disabled?: boolean;
  className?: string;
  menuClassName?: string;
  size?: 'xs' | 'sm' | 'md';
  variant?: 'default' | 'subtle' | 'ghost';
  prefixIcon?: React.ReactNode;
  align?: 'left' | 'right';
  minMenuWidth?: number;
  /** 是否在右侧展示下拉指示箭头 */
  showIndicator?: boolean;
  /** 可选下拉顶部扩展区（如范围切换条） */
  header?: (closeMenu: () => void) => React.ReactNode;
  /** 可选下拉底部扩展区（如「+ 本作品新开会话」） */
  footer?: (closeMenu: () => void) => React.ReactNode;
  /** 空列表提示 */
  emptyText?: string;
  /** 下拉开关状态变化回调 */
  onOpenChange?: (open: boolean) => void;
  /** 可选每行右侧操作槽位（如行内删除与二次确认） */
  renderOptionAction?: (
    opt: DfSelectOption,
    helpers: { closeMenu: () => void },
  ) => React.ReactNode;
  /** 可选覆盖触发按钮显示文案（当 options 为分组/聚合视图时保留当前选择显示） */
  selectedLabel?: string;
  /** 可选整行自定义渲染（如行内重命名编辑态）；返回非 null 时替代默认选项行 */
  renderOptionRow?: (
    opt: DfSelectOption,
    helpers: { closeMenu: () => void; isSelected: boolean },
  ) => React.ReactNode;
}

const SIZE_CLASSES: Record<NonNullable<DfSelectProps['size']>, string> = {
  xs: 'h-7 px-2.5 text-[11px]',
  sm: 'h-8 px-2.5 text-xs',
  md: 'h-9 px-3 text-xs',
};

/**
 * 造梦工坊自定义极简下拉选择器（Portal 定位 + 键盘导航 + 垂直居中 + 零浏览器原生样式与倒三角图标）
 */
export const DfSelect: React.FC<DfSelectProps> = ({
  value,
  onChange,
  options,
  id,
  placeholder = '请选择',
  title,
  disabled = false,
  className = '',
  menuClassName = '',
  size = 'sm',
  variant = 'default',
  prefixIcon,
  align = 'left',
  minMenuWidth,
  showIndicator = true,
  header,
  footer,
  emptyText = '暂无选项',
  onOpenChange,
  renderOptionAction,
  renderOptionRow,
  selectedLabel,
}) => {
  const [open, setOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState<number>(-1);
  const [menuStyle, setMenuStyle] = useState<React.CSSProperties>({});
  const listboxId = useId();

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  useEscapeKey(() => {
    setOpen(false);
    triggerRef.current?.focus();
  }, open);

  useEffect(() => {
    onOpenChangeRef.current?.(open);
  }, [open]);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) || null,
    [options, value],
  );

  const enabledIndices = useMemo(
    () => options.map((o, i) => (o.disabled ? -1 : i)).filter((i) => i >= 0),
    [options],
  );

  const updatePosition = () => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const desiredWidth = Math.max(rect.width, minMenuWidth ?? 168);
    const maxWidth = Math.min(vw - 24, Math.max(desiredWidth, 340));
    const width = Math.min(desiredWidth, vw - 24);
    const estHeight = Math.min(340, Math.max(1, options.length) * 40 + (header ? 44 : 0) + (footer ? 48 : 0) + 16);

    const spaceBelow = vh - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const openUpward = spaceBelow < Math.min(estHeight, 180) && spaceAbove > spaceBelow;

    let left = align === 'right' ? rect.right - width : rect.left;
    if (left + width > vw - 12) left = vw - width - 12;
    if (left < 12) left = 12;

    const style: React.CSSProperties = {
      position: 'fixed',
      left,
      minWidth: width,
      maxWidth,
      zIndex: 10050,
    };

    if (openUpward) {
      style.bottom = vh - rect.top + 6;
      style.maxHeight = Math.min(380, Math.max(140, spaceAbove - 8));
    } else {
      style.top = rect.bottom + 6;
      style.maxHeight = Math.min(380, Math.max(140, spaceBelow - 8));
    }

    setMenuStyle(style);
  };

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    setHighlightIdx((current) => {
      if (current >= 0 && options[current] && !options[current].disabled) return current;
      const selectedIdx = options.findIndex((option) => option.value === value && !option.disabled);
      return selectedIdx >= 0 ? selectedIdx : enabledIndices[0] ?? -1;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, options, value, enabledIndices]);

  useEffect(() => {
    if (!open || highlightIdx < 0) return;
    menuRef.current
      ?.querySelector<HTMLElement>(`[data-df-select-index="${highlightIdx}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [highlightIdx, open]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (ev: PointerEvent) => {
      const target = ev.target as Node | null;
      if (
        target &&
        (triggerRef.current?.contains(target) || menuRef.current?.contains(target))
      ) {
        return;
      }
      setOpen(false);
    };

    const handleKey = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented) return;
      const targetEl = ev.target as HTMLElement | null;
      if (
        targetEl &&
        (targetEl.tagName === 'INPUT' ||
          targetEl.tagName === 'TEXTAREA' ||
          targetEl.tagName === 'SELECT' ||
          targetEl.isContentEditable)
      ) {
        return;
      }
      if (ev.key === 'Tab') {
        setOpen(false);
      } else if (ev.key === 'Home' || ev.key === 'End') {
        ev.preventDefault();
        if (enabledIndices.length === 0) return;
        setHighlightIdx(ev.key === 'Home' ? enabledIndices[0] : enabledIndices[enabledIndices.length - 1]);
      } else if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        if (enabledIndices.length === 0) return;
        setHighlightIdx((cur) => {
          const pos = enabledIndices.indexOf(cur);
          return enabledIndices[(pos + 1) % enabledIndices.length];
        });
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        if (enabledIndices.length === 0) return;
        setHighlightIdx((cur) => {
          const pos = enabledIndices.indexOf(cur);
          return enabledIndices[(pos - 1 + enabledIndices.length) % enabledIndices.length];
        });
      } else if (ev.key === 'Enter' || ev.key === ' ') {
        if (targetEl?.tagName === 'BUTTON' || targetEl?.tagName === 'A') return;
        if (highlightIdx >= 0 && options[highlightIdx] && !options[highlightIdx].disabled) {
          ev.preventDefault();
          onChange(options[highlightIdx].value);
          setOpen(false);
          triggerRef.current?.focus();
        }
      }
    };

    const handleScrollOrResize = (ev: Event) => {
      if (menuRef.current && ev.target instanceof Node && menuRef.current.contains(ev.target)) {
        return;
      }
      updatePosition();
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKey);
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKey);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, highlightIdx, options, enabledIndices, onChange]);

  const handleTriggerKeyDown = (ev: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (!open && (ev.key === 'ArrowDown' || ev.key === 'ArrowUp' || ev.key === 'Enter' || ev.key === ' ')) {
      ev.preventDefault();
      setOpen(true);
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        title={title || selectedOption?.label || selectedLabel || placeholder}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-label={title || selectedOption?.label || selectedLabel || placeholder}
        data-open={open ? 'true' : 'false'}
        data-variant={variant}
        onClick={() => !disabled && setOpen((v) => !v)}
        onKeyDown={handleTriggerKeyDown}
        className={`df-select-trigger ${SIZE_CLASSES[size]} ${className}`}
      >
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          {prefixIcon && (
            <span className="inline-flex shrink-0 items-center justify-center" style={{ color: 'var(--text-muted)' }}>
              {prefixIcon}
            </span>
          )}
          <span
            className="truncate leading-none"
            style={{ color: selectedOption || selectedLabel ? 'var(--text-main)' : 'var(--text-muted)' }}
          >
            {selectedOption ? selectedOption.label : selectedLabel || placeholder}
          </span>
        </span>
        {showIndicator && (
          <ChevronDown
            aria-hidden="true"
            className={`h-3.5 w-3.5 shrink-0 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
            style={{ color: open ? 'var(--accent-primary)' : 'var(--text-muted)' }}
          />
        )}
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            data-df-select-menu
            style={menuStyle}
            className={`df-popover df-popover-in flex flex-col overflow-hidden p-1.5 ${menuClassName}`}
          >
            {header && (
              <div
                className="mb-1.5 shrink-0 border-b pb-1.5"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                {header(() => setOpen(false))}
              </div>
            )}
            <div id={listboxId} role="listbox" aria-label={title || placeholder} className="min-h-0 flex-1 space-y-0.5 overflow-y-auto">
              {options.length === 0 ? (
                <div className="px-2.5 py-4 text-center text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  {emptyText}
                </div>
              ) : (
                options.map((opt, idx) => {
                  const isSelected = opt.value === value;
                  const isHighlighted = idx === highlightIdx;
                  const customRow = renderOptionRow
                    ? renderOptionRow(opt, { closeMenu: () => setOpen(false), isSelected })
                    : null;
                  if (customRow) {
                    return (
                      <div key={opt.value} data-df-select-index={idx}>
                        {customRow}
                      </div>
                    );
                  }
                  const actionNode = renderOptionAction
                    ? renderOptionAction(opt, { closeMenu: () => setOpen(false) })
                    : null;
                  if (actionNode) {
                    return (
                      <div
                        key={opt.value}
                        data-df-select-index={idx}
                        onMouseEnter={() => !opt.disabled && setHighlightIdx(idx)}
                        className="flex w-full items-center gap-1 rounded-lg pr-1 text-xs transition-colors"
                        style={{
                          background: isSelected
                            ? 'var(--accent-primary-soft)'
                            : isHighlighted
                              ? 'var(--bg-hover)'
                              : 'transparent',
                          color: isSelected ? 'var(--accent-primary)' : 'var(--text-main)',
                        }}
                      >
                        <button
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          disabled={opt.disabled}
                          onClick={() => {
                            if (opt.disabled) return;
                            onChange(opt.value);
                            setOpen(false);
                            triggerRef.current?.focus();
                          }}
                          className="flex min-w-0 flex-1 items-center justify-between gap-2 px-2.5 py-2 text-left disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-2">
                              <span className={`truncate leading-snug ${isSelected ? 'font-semibold' : 'font-normal'}`}>
                                {opt.label}
                              </span>
                              {opt.badge && (
                                <span
                                  className="df-badge shrink-0 px-1.5 py-0.5 font-mono text-[10px]"
                                  style={{
                                    background: isSelected ? 'var(--bg-page)' : 'var(--bg-elevated)',
                                    color: isSelected ? 'var(--accent-primary)' : 'var(--text-muted)',
                                  }}
                                >
                                  {opt.badge}
                                </span>
                              )}
                            </span>
                            {opt.description && (
                              <span
                                className="mt-0.5 block truncate text-[10.5px] leading-snug"
                                style={{ color: 'var(--text-muted)' }}
                              >
                                {opt.description}
                              </span>
                            )}
                          </span>
                          <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center">
                            {isSelected && <Check className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />}
                          </span>
                        </button>
                        <div className="flex shrink-0 items-center" onClick={(e) => e.stopPropagation()}>
                          {actionNode}
                        </div>
                      </div>
                    );
                  }
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="option"
                      data-df-select-index={idx}
                      title={opt.description ? `${opt.label} · ${opt.description}` : opt.label}
                      aria-selected={isSelected}
                      disabled={opt.disabled}
                      onMouseEnter={() => !opt.disabled && setHighlightIdx(idx)}
                      onClick={() => {
                        if (opt.disabled) return;
                        onChange(opt.value);
                        setOpen(false);
                        triggerRef.current?.focus();
                      }}
                      className="flex w-full items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40"
                      style={{
                        background: isSelected
                          ? 'var(--accent-primary-soft)'
                          : isHighlighted
                            ? 'var(--bg-hover)'
                            : 'transparent',
                        color: isSelected ? 'var(--accent-primary)' : 'var(--text-main)',
                      }}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className={`truncate leading-snug ${isSelected ? 'font-semibold' : 'font-normal'}`}>
                            {opt.label}
                          </span>
                          {opt.badge && (
                            <span
                              className="df-badge px-1.5 py-0.5 font-mono text-[10px]"
                              style={{
                                background: isSelected ? 'var(--bg-page)' : 'var(--bg-elevated)',
                                color: isSelected ? 'var(--accent-primary)' : 'var(--text-muted)',
                              }}
                            >
                              {opt.badge}
                            </span>
                          )}
                        </span>
                        {opt.description && (
                          <span
                            className="mt-0.5 block truncate text-[10.5px] leading-snug"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            {opt.description}
                          </span>
                        )}
                      </span>
                      <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center">
                        {isSelected && <Check className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
            {footer && (
              <div
                className="mt-1.5 shrink-0 border-t pt-1.5"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                {footer(() => setOpen(false))}
              </div>
            )}
          </div>,
          document.body,
        )}
    </>
  );
};
