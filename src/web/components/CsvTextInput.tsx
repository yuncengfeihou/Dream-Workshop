import React, { useEffect, useState } from 'react';

export function splitCsvValues(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[,，、\n]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  );
}

/**
 * 通用逗号/顿号/换行分隔输入框：
 * 输入期间保留本地草稿（不吞中英文逗号与空格），失焦或回车时统一清洗去重并规范展示。
 */
export const CsvTextInput: React.FC<{
  values?: string[];
  onCommit: (next?: string[]) => void;
  placeholder?: string;
  className?: string;
  style?: React.CSSProperties;
  disabled?: boolean;
}> = ({ values, onCommit, placeholder, className, style, disabled = false }) => {
  const joined = (values || []).join(', ');
  const [draft, setDraft] = useState(joined);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setDraft(joined);
  }, [joined, focused]);

  const commitNormalized = () => {
    const parsed = splitCsvValues(draft);
    onCommit(parsed.length ? parsed : undefined);
    setDraft(parsed.join(', '));
  };

  return (
    <input
      value={draft}
      onFocus={() => setFocused(true)}
      onChange={(e) => {
        const nextRaw = e.target.value;
        setDraft(nextRaw);
        const parsed = splitCsvValues(nextRaw);
        onCommit(parsed.length ? parsed : undefined);
      }}
      onBlur={() => {
        setFocused(false);
        commitNormalized();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          commitNormalized();
        }
      }}
      placeholder={placeholder}
      className={className}
      style={style}
      disabled={disabled}
    />
  );
};
