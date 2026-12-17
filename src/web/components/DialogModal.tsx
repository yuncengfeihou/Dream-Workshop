import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

const escapeStack: Array<{ id: symbol; callback: () => void }> = [];

function dispatchTopEscape(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
  const top = escapeStack[escapeStack.length - 1];
  if (!top) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  top.callback();
}

export function useEscapeKey(onEscape: () => void, enabled = true) {
  const callbackRef = useRef(onEscape);
  callbackRef.current = onEscape;

  useEffect(() => {
    if (!enabled) return;
    const id = Symbol('escape-layer');
    escapeStack.push({ id, callback: () => callbackRef.current() });
    if (escapeStack.length === 1) document.addEventListener('keydown', dispatchTopEscape);
    return () => {
      const index = escapeStack.findIndex((entry) => entry.id === id);
      if (index >= 0) escapeStack.splice(index, 1);
      if (escapeStack.length === 0) document.removeEventListener('keydown', dispatchTopEscape);
    };
  }, [enabled]);
}

export interface DialogModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  headerActions?: React.ReactNode;
  children?: React.ReactNode;
  footer?: React.ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
  bodyClassName?: string;
  scrollable?: boolean;
  closeOnBackdrop?: boolean;
  hideCloseButton?: boolean;
  autoFocus?: boolean;
  /** 可选覆盖层 z-index 类（默认 z-[10000]；叠层弹窗可传更高值） */
  overlayClassName?: string;
}

const SIZE_CLASSES = {
  sm: 'max-w-md',
  md: 'max-w-xl',
  lg: 'max-w-3xl',
  xl: 'max-w-5xl',
};

export const DialogModal: React.FC<DialogModalProps> = ({
  open,
  onClose,
  title,
  description,
  headerActions,
  children,
  footer,
  size = 'md',
  className = '',
  bodyClassName = '',
  scrollable = true,
  closeOnBackdrop = true,
  hideCloseButton = false,
  autoFocus = true,
  overlayClassName = 'z-[10000]',
}) => {
  const titleId = useId();
  const descriptionId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEscapeKey(() => closeRef.current(), open);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = panelRef.current;
    const formField = panel?.querySelector<HTMLElement>(
      'input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), select:not([disabled])',
    );
    if (autoFocus) (formField ?? panel)?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || !panel) return;
      const nodes = Array.from(
        panel.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((node) => node.offsetParent !== null);
      if (nodes.length === 0) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [open, autoFocus]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={`fixed inset-0 ${overlayClassName} flex items-center justify-center bg-black/60 p-3 backdrop-blur-xs sm:p-5`}
      style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
      onMouseDown={(event) => {
        if (closeOnBackdrop && event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        className={`df-popover df-fade-in flex max-h-[calc(100dvh-1.5rem)] w-full flex-col overflow-hidden outline-none ${SIZE_CLASSES[size]} ${className}`}
        style={{ background: 'var(--bg-panel)' }}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b px-4 py-3.5 sm:px-5" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="min-w-0">
            <h2 id={titleId} className="text-sm font-semibold" style={{ color: 'var(--text-main)' }}>
              {title}
            </h2>
            {description && (
              <p id={descriptionId} className="mt-1 text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                {description}
              </p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {headerActions}
            {!hideCloseButton && (
              <button type="button" onClick={onClose} className="df-btn-ghost h-8 w-8 shrink-0 p-0" title="关闭 (Esc)" aria-label="关闭">
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
        {children && (
          <div className={`min-h-0 flex-1 ${scrollable ? 'overflow-y-auto p-4 sm:p-5' : 'overflow-hidden'} ${bodyClassName}`}>
            {children}
          </div>
        )}
        {footer && (
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t px-4 py-3 sm:px-5" style={{ borderColor: 'var(--border-subtle)' }}>
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

export interface PromptDialogProps {
  open: boolean;
  title: string;
  label?: string;
  defaultValue?: string;
  placeholder?: string;
  confirmText?: string;
  cancelText?: string;
  required?: boolean;
  multiline?: boolean;
  onClose: () => void;
  onConfirm: (value: string) => void;
}

export const PromptDialog: React.FC<PromptDialogProps> = ({
  open,
  title,
  label,
  defaultValue = '',
  placeholder,
  confirmText = '确定',
  cancelText = '取消',
  required = true,
  multiline = false,
  onClose,
  onConfirm,
}) => {
  const [value, setValue] = React.useState(defaultValue);
  const inputId = useId();
  useEffect(() => {
    if (open) setValue(defaultValue);
  }, [open, defaultValue]);

  const submit = () => {
    const next = value.trim();
    if (required && !next) return;
    onConfirm(next);
  };

  return (
    <DialogModal
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <>
          <button type="button" className="df-btn h-9 px-4 text-xs" onClick={onClose}>
            {cancelText}
          </button>
          <button type="button" className="df-btn-primary h-9 px-4 text-xs" disabled={required && !value.trim()} onClick={submit}>
            {confirmText}
          </button>
        </>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {label && (
          <label htmlFor={inputId} className="mb-1.5 block text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
            {label}
          </label>
        )}
        {multiline ? (
          <textarea
            id={inputId}
            autoFocus
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                event.preventDefault();
                submit();
              }
            }}
            placeholder={placeholder}
            className="df-input min-h-28 w-full px-3 py-2 text-sm"
          />
        ) : (
          <input
            id={inputId}
            autoFocus
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                event.preventDefault();
                submit();
              }
            }}
            placeholder={placeholder}
            className="df-input h-10 w-full px-3 text-sm"
          />
        )}
      </form>
    </DialogModal>
  );
}

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description?: string;
  confirmText?: string;
  cancelText?: string;
  tone?: 'default' | 'danger';
  confirmDisabled?: boolean;
  onClose: () => void;
  onConfirm: () => void;
  overlayClassName?: string;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  title,
  description,
  confirmText = '确定',
  cancelText = '取消',
  tone = 'default',
  confirmDisabled = false,
  onClose,
  onConfirm,
  overlayClassName,
}) => (
  <DialogModal
    open={open}
    onClose={onClose}
    title={title}
    size="sm"
    overlayClassName={overlayClassName}
    footer={
      <>
        <button type="button" className="df-btn h-9 px-4 text-xs" onClick={onClose}>
          {cancelText}
        </button>
        <button
          type="button"
          className={`h-9 px-4 text-xs ${tone === 'danger' ? 'df-btn-primary' : 'df-btn-primary'}`}
          style={tone === 'danger' ? { background: 'var(--accent-danger)', color: '#fff' } : undefined}
          disabled={confirmDisabled}
          onClick={onConfirm}
        >
          {confirmText}
        </button>
      </>
    }
  >
    {description ? (
      <p className="whitespace-pre-wrap text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
        {description}
      </p>
    ) : null}
  </DialogModal>
);

export interface ConfirmDialogOptions {
  title: string;
  description?: string;
  confirmText?: string;
  cancelText?: string;
  tone?: 'default' | 'danger';
}

export function useConfirmDialog() {
  const [options, setOptions] = useState<ConfirmDialogOptions | null>(null);
  const resolverRef = useRef<((confirmed: boolean) => void) | null>(null);

  const settle = useCallback((confirmed: boolean) => {
    resolverRef.current?.(confirmed);
    resolverRef.current = null;
    setOptions(null);
  }, []);

  const confirm = useCallback(
    (next: ConfirmDialogOptions) =>
      new Promise<boolean>((resolve) => {
        resolverRef.current?.(false);
        resolverRef.current = resolve;
        setOptions(next);
      }),
    [],
  );

  const confirmDialog = (
    <ConfirmDialog
      open={Boolean(options)}
      title={options?.title ?? ''}
      description={options?.description}
      confirmText={options?.confirmText}
      cancelText={options?.cancelText}
      tone={options?.tone}
      onClose={() => settle(false)}
      onConfirm={() => settle(true)}
    />
  );

  return { confirm, confirmDialog, confirmOpen: Boolean(options) };
}
