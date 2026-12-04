import React, { useId } from 'react';

export interface DfSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  label?: string;
  description?: string;
  ariaLabel?: string;
  className?: string;
}

export const DfSwitch: React.FC<DfSwitchProps> = ({
  checked,
  onChange,
  disabled = false,
  label,
  description,
  ariaLabel,
  className = '',
}) => {
  const id = useId();
  const labelId = label ? `${id}-label` : undefined;
  const descriptionId = description ? `${id}-description` : undefined;

  return (
    <div className={`flex min-w-0 items-start justify-between gap-3 ${className}`}>
      {(label || description) && (
        <div className="min-w-0 flex-1">
          {label && (
            <label
              id={labelId}
              htmlFor={id}
              className="block cursor-pointer text-xs font-medium leading-5"
              style={{ color: 'var(--text-main)' }}
            >
              {label}
            </label>
          )}
          {description && (
            <p id={descriptionId} className="mt-0.5 text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
              {description}
            </p>
          )}
        </div>
      )}
      <label
        className="df-switch mt-0.5 shrink-0"
        data-checked={checked ? 'true' : 'false'}
        onClick={(event) => event.stopPropagation()}
      >
        <input
          id={id}
          type="checkbox"
          className="sr-only"
          role="switch"
          checked={checked}
          disabled={disabled}
          aria-label={ariaLabel}
          aria-labelledby={ariaLabel ? undefined : labelId}
          aria-describedby={descriptionId}
          aria-checked={checked}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span className="df-switch-thumb" aria-hidden="true" />
      </label>
    </div>
  );
};
