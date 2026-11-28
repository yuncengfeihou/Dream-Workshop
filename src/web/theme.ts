import { flushSync } from 'react-dom';
import {
  buildThemeCssVars,
  resolveUiTheme,
  type ProseScalePreset,
  type ReadingFontOverride,
  type ResolvedUiTheme,
} from '../shared/themes.js';
import type { WorldPackUiConfig } from '../shared/types.js';
import { sanitizeUiState, type UiThemePref } from '../shared/ui-state.js';

export type StoredThemePref = UiThemePref;

export interface ThemeTransitionOrigin {
  x: number;
  y: number;
}

export function normalizeThemePref(raw: unknown): UiThemePref {
  return sanitizeUiState({ theme: raw }).theme;
}

export function applyUiThemeToDocument(theme: ResolvedUiTheme): void {
  const root = document.documentElement;
  const { preset, presetId, colorMode } = theme;

  root.setAttribute('data-theme-preset', presetId);
  root.setAttribute('data-color-mode', colorMode);
  root.setAttribute('data-surface-pattern', preset.surfacePattern);
  root.setAttribute('data-theme', colorMode === 'light' ? 'paper' : 'dark');

  const vars = buildThemeCssVars(theme);
  for (const [k, v] of Object.entries(vars)) {
    root.style.setProperty(k, v);
  }
}

export function runThemeRippleTransition(
  origin: ThemeTransitionOrigin | undefined,
  commit: () => void,
): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    commit();
    return;
  }
  const doc = document as Document & {
    startViewTransition?: (cb: () => void) => {
      ready: Promise<void>;
      finished: Promise<void>;
    };
  };
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (!doc.startViewTransition || reducedMotion) {
    commit();
    return;
  }

  const x = typeof origin?.x === 'number' && Number.isFinite(origin.x) ? origin.x : window.innerWidth / 2;
  const y = typeof origin?.y === 'number' && Number.isFinite(origin.y) ? origin.y : window.innerHeight / 2;
  const endRadius = Math.hypot(
    Math.max(x, window.innerWidth - x),
    Math.max(y, window.innerHeight - y),
  );

  const root = document.documentElement;
  root.classList.add('df-theme-rippling');

  const transition = doc.startViewTransition(() => {
    flushSync(commit);
  });

  transition.ready
    .then(() => {
      root.animate(
        {
          clipPath: [
            `circle(0px at ${x}px ${y}px)`,
            `circle(${endRadius}px at ${x}px ${y}px)`,
          ],
        },
        {
          duration: 480,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          pseudoElement: '::view-transition-new(root)',
        },
      );
    })
    .catch(() => undefined);

  transition.finished
    .finally(() => {
      root.classList.remove('df-theme-rippling');
    })
    .catch(() => undefined);
}

export { buildThemeCssVars };

export { resolveUiTheme };
export type { ProseScalePreset, ReadingFontOverride, ResolvedUiTheme, WorldPackUiConfig };
