export interface CharacterStatusBadgeStyle {
  bg: string;
  color: string;
  border: string;
  dotColor: string;
  dotHollow: boolean;
}

export function getCharacterStatusStyle(status: string): CharacterStatusBadgeStyle {
  switch (status) {
    case '活跃':
      return {
        bg: 'var(--accent-secondary-soft)',
        color: 'var(--accent-secondary)',
        border: '1px solid color-mix(in srgb, var(--accent-secondary) 28%, transparent)',
        dotColor: 'var(--accent-secondary)',
        dotHollow: false,
      };
    case '未登场':
      return {
        bg: 'color-mix(in srgb, var(--bg-page) 65%, transparent)',
        color: 'var(--text-muted)',
        border: '1px dashed color-mix(in srgb, var(--text-muted) 42%, transparent)',
        dotColor: 'var(--text-muted)',
        dotHollow: true,
      };
    case '外放退场':
      return {
        bg: 'color-mix(in srgb, var(--log-warn) 14%, transparent)',
        color: 'var(--log-warn)',
        border: '1px solid color-mix(in srgb, var(--log-warn) 32%, transparent)',
        dotColor: 'var(--log-warn)',
        dotHollow: false,
      };
    case '已故':
      return {
        bg: 'var(--accent-danger-soft)',
        color: 'var(--accent-danger)',
        border: '1px solid color-mix(in srgb, var(--accent-danger) 30%, transparent)',
        dotColor: 'var(--accent-danger)',
        dotHollow: false,
      };
    default:
      return {
        bg: 'var(--accent-primary-soft)',
        color: 'var(--accent-primary)',
        border: '1px solid color-mix(in srgb, var(--accent-primary) 26%, transparent)',
        dotColor: 'var(--accent-primary)',
        dotHollow: false,
      };
  }
}
