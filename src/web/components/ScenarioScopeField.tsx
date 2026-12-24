import React, { useId } from 'react';

export interface ScenarioScopeOption {
  id: string;
  title: string;
}

interface Props {
  scenarios: ScenarioScopeOption[];
  value?: string[];
  onChange: (next: string[]) => void;
}

/**
 * 显式共享 vs 限定场景单选控件：
 * - 仅在世界包存在 ≥2 个场景时展示；
 * - 「永久全场景共享（含未来新建）」写 []；
 * - 「仅限定勾选场景」写显式 ID 数组，绝不因手动全选当前场景而自动压缩为 []。
 */
export const ScenarioScopeField: React.FC<Props> = ({ scenarios, value, onChange }) => {
  const radioName = useId();
  if (scenarios.length <= 1) return null;
  const explicit = Array.isArray(value) ? value : [];
  const limited = explicit.length > 0;
  const selectedIds = limited ? explicit.filter((id) => scenarios.some((sc) => sc.id === id)) : [];

  const switchToLimited = () => {
    if (limited) return;
    onChange(scenarios.map((sc) => sc.id));
  };

  const toggleId = (id: string) => {
    const has = selectedIds.includes(id);
    if (has && selectedIds.length <= 1) return;
    const next = has ? selectedIds.filter((item) => item !== id) : [...selectedIds, id];
    onChange(next);
  };

  return (
    <div
      className="space-y-2 rounded-xl border p-3"
      style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-elevated)' }}
      data-testid="scenario-scope-field"
    >
      <div className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
        适用场景
      </div>
      <div className="space-y-1.5">
        <label className="flex cursor-pointer items-start gap-2 text-[11px]">
          <input
            type="radio"
            name={radioName}
            checked={!limited}
            onChange={() => onChange([])}
            className="mt-0.5"
          />
          <span>
            <span className="font-medium" style={{ color: 'var(--text-main)' }}>
              永久全场景共享（含未来新建）
            </span>
            <span className="ml-1" style={{ color: 'var(--text-muted)' }}>
              —— 所有现有与未来场景均可见
            </span>
          </span>
        </label>
        <label className="flex cursor-pointer items-start gap-2 text-[11px]">
          <input
            type="radio"
            name={radioName}
            checked={limited}
            onChange={switchToLimited}
            className="mt-0.5"
          />
          <span>
            <span className="font-medium" style={{ color: 'var(--text-main)' }}>
              仅限定勾选场景
            </span>
            <span className="ml-1" style={{ color: 'var(--text-muted)' }}>
              —— 未来新增场景默认不可见
            </span>
          </span>
        </label>
      </div>
      {limited && (
        <div className="flex flex-wrap gap-2 pl-5">
          {scenarios.map((sc) => {
            const checked = selectedIds.includes(sc.id);
            const lastOne = checked && selectedIds.length <= 1;
            return (
              <label
                key={sc.id}
                className="flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px]"
                style={{
                  borderColor: checked ? 'var(--accent-primary)' : 'var(--border-subtle)',
                  background: checked ? 'var(--accent-primary-soft)' : 'var(--bg-panel)',
                  opacity: lastOne ? 0.7 : 1,
                }}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={lastOne}
                  onChange={() => toggleId(sc.id)}
                />
                <span>{sc.title}</span>
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
};
