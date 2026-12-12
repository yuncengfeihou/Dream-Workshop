import type {
  ThemePresetId,
  UiColorMode,
  UiFontPreset,
  UiTerminology,
  WorldPackUiConfig,
} from './types.js';

export type ReadingFontOverride = 'auto' | 'wenkai' | 'noto_sans' | 'noto_serif';
export type ProseScalePreset = 'sm' | 'md' | 'lg';

export interface ThemePalette {
  bgApp: string;
  bgPage: string;
  bgPanel: string;
  bgElevated: string;
  bgHover: string;
  bgGlass: string;
  bgPopover: string;
  bgInput: string;
  borderSubtle: string;
  borderStrong: string;
  textMain: string;
  textSecondary: string;
  textMuted: string;
  accentPrimary: string;
  accentPrimarySoft: string;
  accentPrimaryContrast: string;
  accentSecondary: string;
  accentSecondarySoft: string;
  accentDanger: string;
  accentDangerSoft: string;
  ambientGlow: string;
  pageShadow: string;
  popoverShadow: string;
  proseBgAccent: string;
  proseQuoteDouble: string;
  proseQuoteCorner: string;
}

export interface ThemePresetDefinition {
  id: ThemePresetId;
  name: string;
  englishName: string;
  description: string;
  defaultFont: UiFontPreset;
  cardRadius: string;
  badgeStyle: 'pill' | 'sharp' | 'framed';
  surfacePattern: 'none' | 'ink_wash' | 'cyber_grid' | 'parchment_grain';
  swatches: [string, string, string];
  dark: ThemePalette;
  light: ThemePalette;
}

export const DEFAULT_TERMINOLOGY = {
  appName: '造梦工坊',
  turnUnit: '章',
  prologueLabel: '序幕',
  submitAction: '发送',
  saveUnit: '存档',
  newSaveAction: '新建存档',
  exportAction: '导出正文',
  playLabel: '游玩台',
  libraryLabel: '作品书架',
  worldLabel: '世界百科',
  presetLabel: '预设与规则',
  memoryLabel: '记忆与分支',
  inspectorLabel: '透视与设置',
  actionPromptPrefix: '行动',
  streamingLabel: '推演生成中…',
  sandboxTitle: '实时沙盘',
  overviewTab: '局势',
  charactersTab: '角色',
  memoryTab: '记忆',
  canonTab: '典籍',
} as const;

export type ResolvedTerminology = Required<UiTerminology>;

const CLEAN_UI_SANS =
  '"Inter", "Noto Sans SC", "Source Han Sans CN", "PingFang SC", "Hiragino Sans GB", -apple-system, BlinkMacSystemFont, sans-serif';
const CLEAN_MONO =
  '"JetBrains Mono", "Cascadia Code", "Cascadia Mono", "Fira Code", ui-monospace, SFMono-Regular, monospace';
const WENKAI_PROSE =
  '"LXGW WenKai Screen", "Noto Serif SC", "Source Han Serif SC", "PingFang SC", "Hiragino Sans GB", serif';
const NOTO_SERIF_PROSE =
  '"Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", Georgia, serif';
const NOTO_SANS_PROSE =
  '"Noto Sans SC", "Source Han Sans CN", "Inter", "PingFang SC", "Hiragino Sans GB", sans-serif';

export const READING_FONT_META: Record<
  ReadingFontOverride,
  { id: ReadingFontOverride; label: string; desc: string; family?: string }
> = {
  auto: {
    id: 'auto',
    label: '跟随主题',
    desc: '按当前题材皮肤自动匹配最佳阅读字体',
  },
  wenkai: {
    id: 'wenkai',
    label: '霞鹜文楷',
    desc: '温润清晰，久读不累的中文屏幕楷书',
    family: WENKAI_PROSE,
  },
  noto_sans: {
    id: 'noto_sans',
    label: '思源黑体',
    desc: '现代利落，笔画均匀的高清无衬线',
    family: NOTO_SANS_PROSE,
  },
  noto_serif: {
    id: 'noto_serif',
    label: '思源宋体',
    desc: '经典出版物书卷感，适合古风与长卷',
    family: NOTO_SERIF_PROSE,
  },
};

export const PROSE_SCALE_META: Record<
  ProseScalePreset,
  { id: ProseScalePreset; label: string; size: string; lineHeight: string }
> = {
  sm: { id: 'sm', label: '紧凑', size: '0.975rem', lineHeight: '1.92' },
  md: { id: 'md', label: '舒适', size: '1.0625rem', lineHeight: '2.02' },
  lg: { id: 'lg', label: '大字', size: '1.155rem', lineHeight: '2.08' },
};

export const FONT_PRESET_STACKS: Record<
  UiFontPreset,
  { ui: string; prose: string; mono: string; proseSize: string; proseLineHeight: string }
> = {
  editorial_sans: {
    ui: CLEAN_UI_SANS,
    prose: WENKAI_PROSE,
    mono: CLEAN_MONO,
    proseSize: '1.055rem',
    proseLineHeight: '2.0',
  },
  classic_serif: {
    ui: CLEAN_UI_SANS,
    prose: WENKAI_PROSE,
    mono: CLEAN_MONO,
    proseSize: '1.0625rem',
    proseLineHeight: '2.04',
  },
  mono_terminal: {
    ui: CLEAN_UI_SANS,
    prose: NOTO_SANS_PROSE,
    mono: CLEAN_MONO,
    proseSize: '1.025rem',
    proseLineHeight: '1.94',
  },
  fantasy_serif: {
    ui: CLEAN_UI_SANS,
    prose: WENKAI_PROSE,
    mono: CLEAN_MONO,
    proseSize: '1.0625rem',
    proseLineHeight: '2.02',
  },
};

export const THEME_PRESETS: Record<ThemePresetId, ThemePresetDefinition> = {
  modern_neutral: {
    id: 'modern_neutral',
    name: '现代素雅',
    englishName: 'Modern Neutral',
    description: '低饱和中性石板与柔和靛蓝，极简留白层次，百搭现代与通用题材',
    defaultFont: 'editorial_sans',
    cardRadius: '14px',
    badgeStyle: 'pill',
    surfacePattern: 'none',
    swatches: ['#151820', '#7c96f5', '#4bb896'],
    dark: {
      bgApp: '#0f1116',
      bgPage: '#161921',
      bgPanel: '#12151c',
      bgElevated: '#1d212c',
      bgHover: '#252a38',
      bgGlass: 'rgba(18, 21, 28, 0.88)',
      bgPopover: '#1b1f29',
      bgInput: '#13161e',
      borderSubtle: 'rgba(226, 232, 244, 0.075)',
      borderStrong: 'rgba(124, 150, 245, 0.34)',
      textMain: '#eaeef5',
      textSecondary: '#b6bfd0',
      textMuted: '#788296',
      accentPrimary: '#7c96f5',
      accentPrimarySoft: 'rgba(124, 150, 245, 0.13)',
      accentPrimaryContrast: '#0b0e17',
      accentSecondary: '#4bb896',
      accentSecondarySoft: 'rgba(75, 184, 150, 0.13)',
      accentDanger: '#e06c75',
      accentDangerSoft: 'rgba(224, 108, 117, 0.13)',
      ambientGlow: 'radial-gradient(ellipse 68% 36% at 50% 0%, rgba(124, 150, 245, 0.045), transparent 72%)',
      pageShadow: '0 2px 12px rgba(0, 0, 0, 0.18)',
      popoverShadow: '0 14px 36px rgba(0, 0, 0, 0.48), 0 2px 8px rgba(0, 0, 0, 0.24)',
      proseBgAccent: 'rgba(124, 150, 245, 0.055)',
      proseQuoteDouble: '#b8c8ff',
      proseQuoteCorner: '#7dd3be',
    },
    light: {
      bgApp: '#f4f5f7',
      bgPage: '#ffffff',
      bgPanel: '#fafafa',
      bgElevated: '#eef0f4',
      bgHover: '#e5e8ef',
      bgGlass: 'rgba(250, 250, 252, 0.9)',
      bgPopover: '#ffffff',
      bgInput: '#ffffff',
      borderSubtle: 'rgba(20, 26, 38, 0.08)',
      borderStrong: 'rgba(75, 92, 224, 0.3)',
      textMain: '#181c24',
      textSecondary: '#495163',
      textMuted: '#7b8496',
      accentPrimary: '#4b5ce0',
      accentPrimarySoft: 'rgba(75, 92, 224, 0.09)',
      accentPrimaryContrast: '#ffffff',
      accentSecondary: '#178767',
      accentSecondarySoft: 'rgba(23, 135, 103, 0.1)',
      accentDanger: '#cc3e4a',
      accentDangerSoft: 'rgba(204, 62, 74, 0.09)',
      ambientGlow: 'radial-gradient(ellipse 68% 34% at 50% 0%, rgba(75, 92, 224, 0.03), transparent 70%)',
      pageShadow: '0 1px 6px rgba(15, 23, 42, 0.04), 0 6px 20px rgba(15, 23, 42, 0.03)',
      popoverShadow: '0 12px 32px rgba(15, 23, 42, 0.12), 0 2px 6px rgba(15, 23, 42, 0.06)',
      proseBgAccent: 'rgba(75, 92, 224, 0.04)',
      proseQuoteDouble: '#3b4ca8',
      proseQuoteCorner: '#166f55',
    },
  },
  classic_ink: {
    id: 'classic_ink',
    name: '墨韵宣纸',
    englishName: 'Classic Ink',
    description: '温润松烟暗夜与素雅宣纸双态，克制茶金与青瓷点缀，舒朗耐读的东方书斋美学',
    defaultFont: 'classic_serif',
    cardRadius: '14px',
    badgeStyle: 'pill',
    surfacePattern: 'ink_wash',
    swatches: ['#171619', '#c9a66b', '#6ba895'],
    dark: {
      bgApp: '#111113',
      bgPage: '#18181b',
      bgPanel: '#141417',
      bgElevated: '#202025',
      bgHover: '#28282f',
      bgGlass: 'rgba(20, 20, 23, 0.88)',
      bgPopover: '#1e1e23',
      bgInput: '#141417',
      borderSubtle: 'rgba(232, 226, 214, 0.075)',
      borderStrong: 'rgba(201, 166, 107, 0.34)',
      textMain: '#eae4d8',
      textSecondary: '#b9b1a3',
      textMuted: '#7f786d',
      accentPrimary: '#c9a66b',
      accentPrimarySoft: 'rgba(201, 166, 107, 0.12)',
      accentPrimaryContrast: '#13110e',
      accentSecondary: '#6ba895',
      accentSecondarySoft: 'rgba(107, 168, 149, 0.12)',
      accentDanger: '#cc6868',
      accentDangerSoft: 'rgba(204, 104, 104, 0.13)',
      ambientGlow: 'radial-gradient(ellipse 68% 36% at 50% 0%, rgba(201, 166, 107, 0.048), transparent 72%)',
      pageShadow: '0 2px 14px rgba(0, 0, 0, 0.22)',
      popoverShadow: '0 14px 36px rgba(0, 0, 0, 0.5), 0 2px 8px rgba(0, 0, 0, 0.25)',
      proseBgAccent: 'rgba(201, 166, 107, 0.055)',
      proseQuoteDouble: '#e2c99b',
      proseQuoteCorner: '#88c5b2',
    },
    light: {
      bgApp: '#f3f0e8',
      bgPage: '#fcfbf8',
      bgPanel: '#f8f6f0',
      bgElevated: '#ede9df',
      bgHover: '#e4dfd3',
      bgGlass: 'rgba(248, 246, 240, 0.9)',
      bgPopover: '#fdfcf9',
      bgInput: '#fdfcf9',
      borderSubtle: 'rgba(42, 36, 28, 0.08)',
      borderStrong: 'rgba(148, 108, 48, 0.32)',
      textMain: '#24201b',
      textSecondary: '#544d43',
      textMuted: '#867d70',
      accentPrimary: '#946c30',
      accentPrimarySoft: 'rgba(148, 108, 48, 0.1)',
      accentPrimaryContrast: '#fffdf9',
      accentSecondary: '#2d7560',
      accentSecondarySoft: 'rgba(45, 117, 96, 0.1)',
      accentDanger: '#b04343',
      accentDangerSoft: 'rgba(176, 67, 67, 0.1)',
      ambientGlow: 'radial-gradient(ellipse 66% 36% at 50% 0%, rgba(148, 108, 48, 0.038), transparent 70%)',
      pageShadow: '0 1px 6px rgba(42, 33, 18, 0.045), 0 6px 20px rgba(42, 33, 18, 0.03)',
      popoverShadow: '0 12px 32px rgba(42, 33, 18, 0.12), 0 2px 6px rgba(42, 33, 18, 0.05)',
      proseBgAccent: 'rgba(148, 108, 48, 0.045)',
      proseQuoteDouble: '#7c5522',
      proseQuoteCorner: '#236652',
    },
  },
  cyber_terminal: {
    id: 'cyber_terminal',
    name: '赛博终端',
    englishName: 'Cyber Terminal',
    description: '冷冽深蓝夜幕与克制电青微光，利落干净的现代终端质感，适配科幻与刑侦',
    defaultFont: 'mono_terminal',
    cardRadius: '11px',
    badgeStyle: 'sharp',
    surfacePattern: 'cyber_grid',
    swatches: ['#0c121e', '#22d3ee', '#a78bfa'],
    dark: {
      bgApp: '#090d15',
      bgPage: '#101624',
      bgPanel: '#0c111d',
      bgElevated: '#161f32',
      bgHover: '#1d2940',
      bgGlass: 'rgba(12, 17, 29, 0.88)',
      bgPopover: '#141c2d',
      bgInput: '#0d1320',
      borderSubtle: 'rgba(148, 198, 224, 0.095)',
      borderStrong: 'rgba(34, 211, 238, 0.36)',
      textMain: '#e5f2fa',
      textSecondary: '#a8c3d8',
      textMuted: '#6a87a0',
      accentPrimary: '#22d3ee',
      accentPrimarySoft: 'rgba(34, 211, 238, 0.13)',
      accentPrimaryContrast: '#04141c',
      accentSecondary: '#a78bfa',
      accentSecondarySoft: 'rgba(167, 139, 250, 0.13)',
      accentDanger: '#f06b82',
      accentDangerSoft: 'rgba(240, 107, 130, 0.14)',
      ambientGlow: 'radial-gradient(ellipse 70% 38% at 50% 0%, rgba(56, 199, 223, 0.055), transparent 72%)',
      pageShadow: '0 2px 14px rgba(0, 0, 0, 0.28)',
      popoverShadow: '0 14px 38px rgba(0, 0, 0, 0.54), 0 2px 8px rgba(0, 0, 0, 0.28)',
      proseBgAccent: 'rgba(56, 199, 223, 0.055)',
      proseQuoteDouble: '#7be3f5',
      proseQuoteCorner: '#c4b5fd',
    },
    light: {
      bgApp: '#edf3f8',
      bgPage: '#fbfdfe',
      bgPanel: '#f4f8fb',
      bgElevated: '#e4edf5',
      bgHover: '#d9e5f0',
      bgGlass: 'rgba(244, 248, 251, 0.9)',
      bgPopover: '#ffffff',
      bgInput: '#ffffff',
      borderSubtle: 'rgba(14, 42, 68, 0.09)',
      borderStrong: 'rgba(11, 125, 184, 0.32)',
      textMain: '#102030',
      textSecondary: '#34506a',
      textMuted: '#637f99',
      accentPrimary: '#0b7db8',
      accentPrimarySoft: 'rgba(11, 125, 184, 0.1)',
      accentPrimaryContrast: '#ffffff',
      accentSecondary: '#7c3aed',
      accentSecondarySoft: 'rgba(124, 58, 237, 0.1)',
      accentDanger: '#d12c52',
      accentDangerSoft: 'rgba(209, 44, 82, 0.09)',
      ambientGlow: 'radial-gradient(ellipse 68% 36% at 50% 0%, rgba(11, 125, 184, 0.04), transparent 70%)',
      pageShadow: '0 1px 6px rgba(12, 28, 44, 0.045), 0 6px 20px rgba(12, 28, 44, 0.03)',
      popoverShadow: '0 12px 32px rgba(12, 28, 44, 0.12), 0 2px 6px rgba(12, 28, 44, 0.05)',
      proseBgAccent: 'rgba(11, 125, 184, 0.04)',
      proseQuoteDouble: '#0b6699',
      proseQuoteCorner: '#6432c4',
    },
  },
  parchment_fantasy: {
    id: 'parchment_fantasy',
    name: '羊皮奇幻',
    englishName: 'Parchment Fantasy',
    description: '深暮秘典与轻盈羊皮纸卷，暖琥珀配星辉薰衣草，舒缓沉静的幻想阅读氛围',
    defaultFont: 'fantasy_serif',
    cardRadius: '14px',
    badgeStyle: 'pill',
    surfacePattern: 'parchment_grain',
    swatches: ['#181520', '#d49d5b', '#9d8df1'],
    dark: {
      bgApp: '#121017',
      bgPage: '#191622',
      bgPanel: '#15131d',
      bgElevated: '#221e2e',
      bgHover: '#2b263a',
      bgGlass: 'rgba(21, 19, 29, 0.88)',
      bgPopover: '#1f1b2a',
      bgInput: '#15131d',
      borderSubtle: 'rgba(235, 224, 208, 0.075)',
      borderStrong: 'rgba(212, 157, 91, 0.34)',
      textMain: '#eee7da',
      textSecondary: '#c1b7c4',
      textMuted: '#887e91',
      accentPrimary: '#d49d5b',
      accentPrimarySoft: 'rgba(212, 157, 91, 0.13)',
      accentPrimaryContrast: '#16110a',
      accentSecondary: '#9d8df1',
      accentSecondarySoft: 'rgba(157, 141, 241, 0.13)',
      accentDanger: '#da6473',
      accentDangerSoft: 'rgba(218, 100, 115, 0.14)',
      ambientGlow: 'radial-gradient(ellipse 68% 36% at 50% 0%, rgba(157, 141, 241, 0.055), transparent 72%)',
      pageShadow: '0 2px 14px rgba(0, 0, 0, 0.25)',
      popoverShadow: '0 14px 36px rgba(0, 0, 0, 0.5), 0 2px 8px rgba(0, 0, 0, 0.25)',
      proseBgAccent: 'rgba(212, 157, 91, 0.055)',
      proseQuoteDouble: '#e8c18b',
      proseQuoteCorner: '#b8acf7',
    },
    light: {
      bgApp: '#f2ece1',
      bgPage: '#fcfaf4',
      bgPanel: '#f7f3ea',
      bgElevated: '#eae2d4',
      bgHover: '#e0d6c4',
      bgGlass: 'rgba(247, 243, 234, 0.9)',
      bgPopover: '#fdfbf6',
      bgInput: '#fdfbf6',
      borderSubtle: 'rgba(54, 38, 22, 0.085)',
      borderStrong: 'rgba(158, 93, 33, 0.32)',
      textMain: '#281e16',
      textSecondary: '#544335',
      textMuted: '#846f5c',
      accentPrimary: '#9e5d21',
      accentPrimarySoft: 'rgba(158, 93, 33, 0.1)',
      accentPrimaryContrast: '#fffbf4',
      accentSecondary: '#644bb3',
      accentSecondarySoft: 'rgba(100, 75, 179, 0.1)',
      accentDanger: '#ab3643',
      accentDangerSoft: 'rgba(171, 54, 67, 0.1)',
      ambientGlow: 'radial-gradient(ellipse 68% 36% at 50% 0%, rgba(158, 93, 33, 0.04), transparent 70%)',
      pageShadow: '0 1px 6px rgba(54, 38, 22, 0.05), 0 6px 20px rgba(54, 38, 22, 0.03)',
      popoverShadow: '0 12px 32px rgba(54, 38, 22, 0.12), 0 2px 6px rgba(54, 38, 22, 0.05)',
      proseBgAccent: 'rgba(158, 93, 33, 0.045)',
      proseQuoteDouble: '#854c19',
      proseQuoteCorner: '#543c9e',
    },
  },
};

export interface ResolvedUiTheme {
  presetId: ThemePresetId;
  colorMode: UiColorMode;
  fontPreset: UiFontPreset;
  readingFont: ReadingFontOverride;
  proseScale: ProseScalePreset;
  preset: ThemePresetDefinition;
  palette: ThemePalette;
  fonts: (typeof FONT_PRESET_STACKS)[UiFontPreset];
  terminology: ResolvedTerminology;
}

export function resolveUiTheme(
  uiConfig?: WorldPackUiConfig,
  userOverride?: {
    themePreset?: ThemePresetId | 'auto';
    colorMode?: UiColorMode;
    readingFont?: ReadingFontOverride;
    proseScale?: ProseScalePreset;
  },
): ResolvedUiTheme {
  const presetId: ThemePresetId =
    userOverride?.themePreset && userOverride.themePreset !== 'auto'
      ? userOverride.themePreset
      : uiConfig?.themePreset && THEME_PRESETS[uiConfig.themePreset]
        ? uiConfig.themePreset
        : 'modern_neutral';

  const colorMode: UiColorMode = userOverride?.colorMode ?? uiConfig?.defaultColorMode ?? 'dark';
  const preset = THEME_PRESETS[presetId] || THEME_PRESETS.modern_neutral;
  const basePalette = preset[colorMode];
  const ov = uiConfig?.paletteOverrides;

  // 仅当未手动切换其他预设时才叠加 WorldPack 的色板微调
  const applyWorldOverrides = !userOverride?.themePreset || userOverride.themePreset === 'auto';
  const palette: ThemePalette =
    applyWorldOverrides && ov
      ? {
          ...basePalette,
          ...(ov.bgApp ? { bgApp: ov.bgApp } : {}),
          ...(ov.bgPage ? { bgPage: ov.bgPage } : {}),
          ...(ov.bgPanel ? { bgPanel: ov.bgPanel } : {}),
          ...(ov.bgElevated ? { bgElevated: ov.bgElevated } : {}),
          ...(ov.accentPrimary ? { accentPrimary: ov.accentPrimary } : {}),
          ...(ov.accentSecondary ? { accentSecondary: ov.accentSecondary } : {}),
          ...(ov.accentDanger ? { accentDanger: ov.accentDanger } : {}),
          ...(ov.textMain ? { textMain: ov.textMain } : {}),
          ...(ov.textMuted ? { textMuted: ov.textMuted } : {}),
        }
      : basePalette;

  const fontPreset: UiFontPreset =
    applyWorldOverrides && uiConfig?.fontPreset && FONT_PRESET_STACKS[uiConfig.fontPreset]
      ? uiConfig.fontPreset
      : preset.defaultFont;

  const readingFont: ReadingFontOverride = userOverride?.readingFont || 'auto';
  const proseScale: ProseScalePreset = userOverride?.proseScale || 'md';
  const baseFonts = FONT_PRESET_STACKS[fontPreset];
  const scaleMeta = PROSE_SCALE_META[proseScale] || PROSE_SCALE_META.md;
  const customProseFamily = READING_FONT_META[readingFont]?.family;

  const fonts = {
    ...baseFonts,
    prose: customProseFamily || baseFonts.prose,
    proseSize: userOverride?.proseScale ? scaleMeta.size : baseFonts.proseSize,
    proseLineHeight: userOverride?.proseScale ? scaleMeta.lineHeight : baseFonts.proseLineHeight,
  };

  const terminology: ResolvedTerminology = { ...DEFAULT_TERMINOLOGY };
  if (uiConfig?.terminology) {
    for (const key of Object.keys(DEFAULT_TERMINOLOGY) as Array<keyof ResolvedTerminology>) {
      const val = uiConfig.terminology[key];
      if (typeof val === 'string' && val.trim()) {
        terminology[key] = val.trim();
      }
    }
  }

  return {
    presetId,
    colorMode,
    fontPreset,
    readingFont,
    proseScale,
    preset,
    palette,
    fonts,
    terminology,
  };
}

/**
 * 单一真源：生成宿主与沙盒微件 iframe 共享的全部 CSS 主题变量映射
 */
export function buildThemeCssVars(theme: ResolvedUiTheme): Record<string, string> {
  const { palette, fonts, preset } = theme;
  return {
    '--bg-app': palette.bgApp,
    '--bg-page': palette.bgPage,
    '--bg-panel': palette.bgPanel,
    '--bg-elevated': palette.bgElevated,
    '--bg-hover': palette.bgHover,
    '--bg-glass': palette.bgGlass,
    '--bg-popover': palette.bgPopover,
    '--bg-input': palette.bgInput,
    '--border-subtle': palette.borderSubtle,
    '--border-strong': palette.borderStrong,
    '--border-gold': palette.borderStrong,
    '--text-main': palette.textMain,
    '--text-secondary': palette.textSecondary,
    '--text-muted': palette.textMuted,
    '--accent-primary': palette.accentPrimary,
    '--accent-primary-soft': palette.accentPrimarySoft,
    '--accent-primary-contrast': palette.accentPrimaryContrast,
    '--accent-gold': palette.accentPrimary,
    '--accent-secondary': palette.accentSecondary,
    '--accent-secondary-soft': palette.accentSecondarySoft,
    '--accent-jade': palette.accentSecondary,
    '--accent-danger': palette.accentDanger,
    '--accent-danger-soft': palette.accentDangerSoft,
    '--accent-crimson': palette.accentDanger,
    '--ambient-glow': palette.ambientGlow,
    '--page-shadow': palette.pageShadow,
    '--popover-shadow': palette.popoverShadow,
    '--prose-bg-accent': palette.proseBgAccent,
    '--prose-quote-double': palette.proseQuoteDouble,
    '--prose-quote-corner': palette.proseQuoteCorner,
    '--font-sans': fonts.ui,
    '--font-serif': fonts.prose,
    '--font-mono': fonts.mono,
    '--prose-size': fonts.proseSize,
    '--prose-line-height': fonts.proseLineHeight,
    '--card-radius': preset.cardRadius,
  };
}
