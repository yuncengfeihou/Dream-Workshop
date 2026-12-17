import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';

const PROTAGONIST_PLACEHOLDER_OPTION = '{{user}}';

interface Props {
  value: string;
  onChange: (value: string) => void;
  suggestions: string[];
  placeholder?: string;
}

export const RelationNameCombobox: React.FC<Props> = ({
  value,
  onChange,
  suggestions,
  placeholder = '输入或选择人物',
}) => {
  const [open, setOpen] = useState(false);
  const query = value.trim().toLowerCase();
  const filtered = useMemo(() => {
    return suggestions
      .filter((name) => name !== PROTAGONIST_PLACEHOLDER_OPTION)
      .filter((name) => !query || name.toLowerCase().includes(query))
      .slice(0, 8);
  }, [suggestions, query]);
  const showPlaceholderOption =
    !query ||
    PROTAGONIST_PLACEHOLDER_OPTION.includes(query) ||
    '当前主角占位符'.includes(query) ||
    '{{protagonist}}'.includes(query);

  return (
    <div
      className="relative min-w-0"
      onBlur={() => {
        window.setTimeout(() => setOpen(false), 120);
      }}
    >
      <Search
        className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
        style={{ color: 'var(--text-muted)' }}
      />
      <input
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        placeholder={placeholder}
        className="df-input w-full py-1.5 pl-8 pr-2 text-xs"
        autoComplete="off"
      />
      <div className="mt-1 text-[10px] leading-snug" style={{ color: 'var(--text-muted)' }}>
        支持输入 {'{{user}}'} / {'{{protagonist}}'} 代表当前主角
      </div>
      {open && (
        <div
          className="df-popover absolute left-0 right-0 top-full z-50 mt-1 max-h-56 overflow-y-auto p-1 text-xs"
          role="listbox"
        >
          {showPlaceholderOption && (
            <button
              type="button"
              role="option"
              data-testid="relation-placeholder-option"
              aria-selected={value === PROTAGONIST_PLACEHOLDER_OPTION}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onChange(PROTAGONIST_PLACEHOLDER_OPTION);
                setOpen(false);
              }}
              className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--bg-hover)]"
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="truncate font-medium">{PROTAGONIST_PLACEHOLDER_OPTION}</span>
                <span className="shrink-0 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                  当前主角占位符
                </span>
              </span>
              {value === PROTAGONIST_PLACEHOLDER_OPTION && (
                <span style={{ color: 'var(--accent-primary)' }}>✓</span>
              )}
            </button>
          )}
          {filtered.map((name) => (
            <button
              key={name}
              type="button"
              role="option"
              aria-selected={value === name}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onChange(name);
                setOpen(false);
              }}
              className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--bg-hover)]"
            >
              <span className="truncate">{name}</span>
              {value === name && <span style={{ color: 'var(--accent-primary)' }}>✓</span>}
            </button>
          ))}
          {!showPlaceholderOption && filtered.length === 0 && (
            <div className="px-2.5 py-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              没有匹配的人物；当前输入会作为未入库人物保存。
            </div>
          )}
        </div>
      )}
    </div>
  );
};
