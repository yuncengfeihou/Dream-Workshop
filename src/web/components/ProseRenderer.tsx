import React from 'react';
import { Mail, MessageSquare, Sparkles } from 'lucide-react';
import {
  DEFAULT_GLOBAL_TEXT_RULES,
  parseDisplayBlocks,
} from '../../shared/text-rules.js';
import { buildThemeCssVars, resolveUiTheme } from '../../shared/themes.js';
import type {
  DreamForgeWidgetSnapshot,
  ExplicitSkillDef,
  TextTransformRule,
  UiColorMode,
  WorldPackUiExtension,
} from '../../shared/types.js';
import { DREAMFORGE_WIDGET_SDK_VERSION } from '../../shared/widget-sdk.js';
import { SandboxWidgetFrame, type WidgetHostActions } from './SandboxWidgetFrame.js';

interface Props {
  prose: string;
  explicitSkills?: ExplicitSkillDef[];
  textRules?: TextTransformRule[];
  uiExtensions?: WorldPackUiExtension[];
  widgetSnapshotBase?: DreamForgeWidgetSnapshot;
  widgetHostActions?: WidgetHostActions;
  turnId?: string;
  isStreaming?: boolean;
  colorMode?: UiColorMode;
  quoteHighlight?: boolean;
}

const DOUBLE_QUOTE_OPEN = '“';
const DOUBLE_QUOTE_CLOSE = '”';
const CORNER_OPEN_SET = new Set(['「', '『']);
const CORNER_CLOSE_MAP: Record<string, string> = {
  '「': '」',
  '『': '』',
};

/**
 * 纯 React 节点引用高亮切分（流式安全、支持外双引号内嵌「」专名）
 */
function renderStyledInlineText(
  text: string,
  enabled: boolean,
  isStreaming: boolean,
  keyPrefix = 'q',
): React.ReactNode {
  if (!enabled || !text) return text;
  if (!/[“"「『]/.test(text)) return text;

  const nodes: React.ReactNode[] = [];
  let plainStart = 0;
  let i = 0;
  let seq = 0;

  const pushPlain = (endIdx: number) => {
    if (endIdx > plainStart) {
      nodes.push(text.slice(plainStart, endIdx));
    }
  };

  while (i < text.length) {
    const ch = text[i];

    // 1. 中文双引号 “...”
    if (ch === DOUBLE_QUOTE_OPEN) {
      const closeIdx = text.indexOf(DOUBLE_QUOTE_CLOSE, i + 1);
      if (closeIdx !== -1 || isStreaming) {
        pushPlain(i);
        const end = closeIdx !== -1 ? closeIdx + 1 : text.length;
        const inner = text.slice(i + 1, closeIdx !== -1 ? closeIdx : text.length);
        nodes.push(
          <span key={`${keyPrefix}_dq_${seq++}`} className="df-quote-double">
            {DOUBLE_QUOTE_OPEN}
            {renderStyledInlineText(inner, true, isStreaming && closeIdx === -1, `${keyPrefix}_${seq}`)}
            {closeIdx !== -1 ? DOUBLE_QUOTE_CLOSE : ''}
          </span>,
        );
        i = end;
        plainStart = end;
        continue;
      }
    }

    // 2. 直角引号 「...」 / 『...』
    if (CORNER_OPEN_SET.has(ch)) {
      const closeChar = CORNER_CLOSE_MAP[ch];
      const closeIdx = text.indexOf(closeChar, i + 1);
      if (closeIdx !== -1 || isStreaming) {
        pushPlain(i);
        const end = closeIdx !== -1 ? closeIdx + 1 : text.length;
        nodes.push(
          <span key={`${keyPrefix}_cq_${seq++}`} className="df-quote-corner">
            {text.slice(i, end)}
          </span>,
        );
        i = end;
        plainStart = end;
        continue;
      }
    }

    // 3. 英文直双引号 "..."（仅成对闭合且非空）
    if (ch === '"') {
      const closeIdx = text.indexOf('"', i + 1);
      if (closeIdx > i + 1) {
        pushPlain(i);
        const end = closeIdx + 1;
        const inner = text.slice(i + 1, closeIdx);
        nodes.push(
          <span key={`${keyPrefix}_aq_${seq++}`} className="df-quote-double">
            {'"'}
            {renderStyledInlineText(inner, true, false, `${keyPrefix}_${seq}`)}
            {'"'}
          </span>,
        );
        i = end;
        plainStart = end;
        continue;
      }
    }

    i += 1;
  }

  pushPlain(text.length);
  return nodes.length === 1 ? nodes[0] : nodes;
}

function createFallbackInlineSnapshot(colorMode: UiColorMode): DreamForgeWidgetSnapshot {
  const theme = resolveUiTheme(undefined, { colorMode });
  return {
    version: DREAMFORGE_WIDGET_SDK_VERSION,
    saveId: 'preview',
    saveTitle: '预览模式',
    headTurnId: 'preview',
    turnIndex: 0,
    streaming: false,
    aftermathPending: false,
    resyncing: false,
    activeModuleIds: [],
    stagedExtensionIds: [],
    directiveEvaluations: [],
    worldPack: {
      id: 'preview',
      title: '预览作品',
      description: '预览模式',
      protagonistName: '主角',
      protagonistMode: 'customizable',
      meters: [],
      buckets: [],
      explicitSkills: [],
      phaseNames: { 1: '阶段一' },
    },
    state: {
      world: {
        phase: 1,
        phaseName: '阶段一',
        scriptState: '自由推演',
        eraDate: '当前时间',
        elapsedDays: 0,
        elapsedYears: 0,
        location: '当前场景',
        weather: '晴',
      },
      protagonist: {
        name: '主角',
        baseAge: 20,
        age: 20,
        meters: {},
        currentFocus: '',
      },
      characters: {},
      buckets: {},
      worldEntities: {},
      modules: {},
      directiveStates: {},
      openLoops: [],
      tombstones: [],
      historyDeviations: [],
      epistemicFacts: [],
    },
    age: {
      protagonistAge: 20,
      elapsedDays: 0,
      elapsedYears: 0,
      benchmarksText: '',
      childAgeText: null,
    },
    latestTurn: null,
    latestEvents: [],
    theme: {
      presetId: theme.presetId,
      colorMode: theme.colorMode,
      cssVars: buildThemeCssVars(theme),
    },
  };
}

function buildIsolatedSandboxHtml(innerHtml: string, colorMode: UiColorMode): string {
  const fg = colorMode === 'light' ? '#1c2028' : '#e8edf5';
  const muted = colorMode === 'light' ? '#6c7589' : '#94a0b8';
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  html, body {
    margin: 0;
    padding: 12px 14px;
    background: transparent;
    color: ${fg};
    font-family: "Inter", "Noto Sans SC", "PingFang SC", sans-serif;
    font-size: 13px;
    line-height: 1.7;
  }
  a { color: inherit; }
  small { color: ${muted}; }
  * { box-sizing: border-box; }
</style>
</head>
<body>${innerHtml}</body>
</html>`;
}

const InlineWidgetBlock = React.memo<{
  extension: WorldPackUiExtension;
  baseSnap: DreamForgeWidgetSnapshot;
  tag: string;
  attributes: Record<string, string>;
  innerText: string;
  turnId?: string;
  widgetHostActions?: WidgetHostActions;
}>(({ extension, baseSnap, tag, attributes, innerText, turnId, widgetHostActions }) => {
  const inlineSnap = React.useMemo<DreamForgeWidgetSnapshot>(
    () => ({
      ...baseSnap,
      inlineContext: {
        tag,
        attributes,
        innerText,
        turnId,
      },
    }),
    [baseSnap, tag, attributes, innerText, turnId],
  );
  return (
    <div className="my-5 font-sans">
      <SandboxWidgetFrame
        extension={extension}
        snapshot={inlineSnap}
        showHeader
        onFillInput={widgetHostActions?.onFillInput}
        onSubmitAction={widgetHostActions?.onSubmitAction}
        onTriggerSkill={widgetHostActions?.onTriggerSkill}
        onEmitStateEvents={widgetHostActions?.onEmitStateEvents}
        onStageTurnPayload={widgetHostActions?.onStageTurnPayload}
      />
    </div>
  );
});

const SandboxHtmlBlock = React.memo<{
  title: string;
  html: string;
  colorMode: UiColorMode;
}>(({ title, html, colorMode }) => {
  const srcDoc = React.useMemo(() => buildIsolatedSandboxHtml(html, colorMode), [html, colorMode]);
  return (
    <div className="df-surface my-4 overflow-hidden">
      <div
        className="border-b px-3.5 py-1.5 font-sans text-[11px] font-medium"
        style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
      >
        {title}
      </div>
      <iframe sandbox="" title={title} srcDoc={srcDoc} className="h-36 w-full border-0" />
    </div>
  );
});

/**
 * 流式安全三作用域结构化排版渲染器（简约低噪排版 + 受控 inline_widget 作品微件槽）
 */
export const ProseRenderer: React.FC<Props> = React.memo(({
  prose,
  explicitSkills = [],
  textRules = DEFAULT_GLOBAL_TEXT_RULES,
  uiExtensions = [],
  widgetSnapshotBase,
  widgetHostActions,
  turnId,
  isStreaming = false,
  colorMode = 'dark',
  quoteHighlight = true,
}) => {
  const blocks = React.useMemo(
    () => parseDisplayBlocks(prose, textRules, explicitSkills, isStreaming, uiExtensions),
    [prose, textRules, explicitSkills, isStreaming, uiExtensions],
  );

  const extById = React.useMemo(() => {
    const map = new Map<string, WorldPackUiExtension>();
    for (const ext of uiExtensions || []) {
      if (ext && ext.id) map.set(ext.id, ext);
    }
    return map;
  }, [uiExtensions]);

  const fallbackSnapshot = React.useMemo(
    () => (widgetSnapshotBase ? null : createFallbackInlineSnapshot(colorMode)),
    [widgetSnapshotBase, colorMode],
  );

  return (
    <div className="novel-prose">
      {blocks.map((b, idx) => {
        if (b.type === 'scene_banner') {
          return (
            <div
              key={idx}
              className="mb-7 flex items-center gap-4 text-xs tracking-[0.14em]"
              style={{ color: 'var(--text-muted)' }}
            >
              <span
                className="h-px flex-1"
                style={{
                  background: 'linear-gradient(to right, transparent, var(--border-subtle))',
                }}
              />
              <span
                className="df-pill h-7 px-3.5 font-sans text-[11.5px] font-medium"
                style={{
                  background: 'var(--bg-elevated)',
                  color: 'var(--accent-primary)',
                }}
              >
                {b.text}
              </span>
              <span
                className="h-px flex-1"
                style={{
                  background: 'linear-gradient(to left, transparent, var(--border-subtle))',
                }}
              />
            </div>
          );
        }

        if (b.type === 'info_card') {
          return (
            <div
              key={idx}
              className="df-surface my-5 p-4 font-sans text-sm"
              style={{
                background: 'var(--accent-primary-soft)',
              }}
            >
              <div
                className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold tracking-wide"
                style={{ color: 'var(--accent-primary)' }}
              >
                <Sparkles className="h-3.5 w-3.5 shrink-0" />
                <span>{b.title}</span>
              </div>
              {b.subtitle && (
                <div className="mb-2 text-xs" style={{ color: 'var(--text-muted)' }}>
                  {b.subtitle}
                </div>
              )}
              {b.body && (
                <div
                  className="whitespace-pre-wrap text-[0.98rem] leading-relaxed"
                  style={{ color: 'var(--text-main)', fontFamily: 'var(--font-serif)' }}
                >
                  {renderStyledInlineText(b.body, quoteHighlight, isStreaming, `ic_${idx}`)}
                </div>
              )}
            </div>
          );
        }

        if (b.type === 'system_callout') {
          return (
            <p
              key={idx}
              className="no-indent my-4 rounded-r-lg border-l-2 py-2.5 pl-4 pr-3 font-sans text-[0.88rem] leading-relaxed"
              style={{
                background: 'var(--accent-secondary-soft)',
                borderColor: 'var(--accent-secondary)',
                color: 'var(--accent-secondary)',
              }}
            >
              {b.text}
            </p>
          );
        }

        if (b.type === 'chat_bubble') {
          return (
            <div
              key={idx}
              className="df-surface my-4 max-w-[88%] rounded-2xl px-4 py-3 font-sans text-sm"
            >
              <div
                className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold"
                style={{ color: 'var(--accent-secondary)' }}
              >
                <MessageSquare className="h-3 w-3 shrink-0" />
                <span>{b.speaker}</span>
              </div>
              <div className="whitespace-pre-wrap leading-relaxed" style={{ color: 'var(--text-main)' }}>
                {b.body}
              </div>
            </div>
          );
        }

        if (b.type === 'letter') {
          return (
            <div
              key={idx}
              className="my-5 rounded-xl px-5 py-4"
              style={{
                background: 'var(--prose-bg-accent)',
                fontFamily: 'var(--font-serif)',
              }}
            >
              <div
                className="mb-2.5 flex items-center gap-2 border-b pb-2 font-sans text-xs font-semibold tracking-wider"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--accent-primary)' }}
              >
                <Mail className="h-3.5 w-3.5 shrink-0" />
                <span>{b.title}</span>
              </div>
              <div className="whitespace-pre-wrap text-[0.98rem] leading-8" style={{ color: 'var(--text-main)' }}>
                {renderStyledInlineText(b.body, quoteHighlight, isStreaming, `lt_${idx}`)}
              </div>
            </div>
          );
        }

        if (b.type === 'collapsible') {
          return (
            <details
              key={idx}
              className="df-surface my-4 px-4 py-3 font-sans text-xs"
            >
              <summary className="cursor-pointer font-semibold" style={{ color: 'var(--accent-primary)' }}>
                {b.title}
              </summary>
              <div className="mt-2 whitespace-pre-wrap leading-relaxed" style={{ color: 'var(--text-main)' }}>
                {b.body}
              </div>
            </details>
          );
        }

        if (b.type === 'inline_widget') {
          const ext = extById.get(b.extensionId);
          if (!ext) {
            return <p key={idx}>{b.innerText || b.rawText}</p>;
          }
          const baseSnap = widgetSnapshotBase || fallbackSnapshot!;
          return (
            <InlineWidgetBlock
              key={`${b.extensionId}_${idx}`}
              extension={ext}
              baseSnap={baseSnap}
              tag={b.tag}
              attributes={b.attributes}
              innerText={b.innerText}
              turnId={turnId}
              widgetHostActions={widgetHostActions}
            />
          );
        }

        if (b.type === 'sandbox_html') {
          return (
            <SandboxHtmlBlock
              key={idx}
              title={b.title}
              html={b.html}
              colorMode={colorMode}
            />
          );
        }

        return <p key={idx}>{renderStyledInlineText(b.text, quoteHighlight, isStreaming, `p_${idx}`)}</p>;
      })}
    </div>
  );
});
