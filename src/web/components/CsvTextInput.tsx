import React, { useEffect, useRef, useState } from 'react';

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

function sameCsvValues(left?: string[], right?: string[]): boolean {
  const a = left || [];
  const b = right || [];
  return a.length === b.length && a.every((value, index) => value === b[index]);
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
  const lastEmittedValuesRef = useRef<string[] | undefined>(values);

  useEffect(() => {
    if (!sameCsvValues(values, lastEmittedValuesRef.current)) {
      setDraft(joined);
      lastEmittedValuesRef.current = values;
    } else if (!focused) {
      setDraft(joined);
    }
  }, [values, joined, focused]);

  const commitNormalized = () => {
    const parsed = splitCsvValues(draft);
    lastEmittedValuesRef.current = parsed;
    onCommit(parsed);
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
        const emitted = parsed.length ? parsed : undefined;
        lastEmittedValuesRef.current = emitted;
        onCommit(emitted);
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
