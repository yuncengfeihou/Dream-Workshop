import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Copy, Sparkles } from 'lucide-react';
import { estimateTokens, formatTokens } from '../../shared/tokens.js';
import { MarkdownContent } from './CopilotMarkdown.js';

interface Props {
  text: string;
  streaming?: boolean;
  isThinking?: boolean;
  thinkingStartedAt?: number | null;
  durationMs?: number;
  variant?: 'main' | 'copilot';
  className?: string;
}

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}m${String(s).padStart(2, '0')}s`;
}

/**
 * 统一思维链展示组件（正文主笔 & 外置大脑共用）：
 * - 思考进行中：呼吸圆点 + 实时计时 + 限高渐隐预览窗（4–5 行，自动贴底）
 * - 首字吐出后：若未手动全展开，智能自动折叠为极简书页眉批
 * - 完成后展开态：无厚框，左侧 2px 竖线 + 较小无衬线灰字，与正文形成清晰层级
 */
export const ThinkingBlock: React.FC<Props> = ({
  text,
  streaming = false,
  isThinking = false,
  thinkingStartedAt = null,
  durationMs,
  variant = 'main',
  className = '',
}) => {
  const [userMode, setUserMode] = useState<'auto' | 'expanded' | 'collapsed'>('auto');
  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);
  const previewRef = useRef<HTMLDivElement>(null);
  const stickPreviewBottomRef = useRef(true);
  const prevStreamingRef = useRef(streaming);

  useEffect(() => {
    if (streaming && !prevStreamingRef.current) {
      setUserMode('auto');
      stickPreviewBottomRef.current = true;
    }
    prevStreamingRef.current = streaming;
  }, [streaming]);

  useEffect(() => {
    if (!streaming || !isThinking) return;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [streaming, isThinking]);

  const cleanText = text.trim();
  const activelyThinking = streaming && isThinking;

  // 决定当前视觉模式：preview（思考中限高窗）/ expanded（全展开）/ collapsed（眉批折叠）
  const visualMode: 'preview' | 'expanded' | 'collapsed' = activelyThinking
    ? userMode === 'collapsed'
      ? 'collapsed'
      : userMode === 'expanded'
        ? 'expanded'
        : 'preview'
    : userMode === 'expanded'
      ? 'expanded'
      : 'collapsed';

  useEffect(() => {
    if (visualMode !== 'preview') return;
    const el = previewRef.current;
    if (!el || !stickPreviewBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [text, visualMode]);

  if (!cleanText && !activelyThinking) return null;

  const liveElapsedMs =
    activelyThinking && thinkingStartedAt ? Math.max(0, now - thinkingStartedAt) : 0;
  const displayMs =
    typeof durationMs === 'number' && durationMs > 0
      ? durationMs
      : liveElapsedMs > 0
        ? liveElapsedMs
        : 0;
  const durLabel = formatDuration(displayMs);
  const estTokens = estimateTokens(cleanText);

  const headerLabel = activelyThinking
    ? variant === 'copilot'
      ? '灵感助手推演中…'
      : '主笔构思中…'
    : '思考过程';

  const handleToggle = () => {
    if (activelyThinking) {
      if (visualMode === 'preview') setUserMode('expanded');
      else if (visualMode === 'expanded') setUserMode('collapsed');
      else setUserMode('expanded');
      return;
    }
    setUserMode(visualMode === 'expanded' ? 'collapsed' : 'expanded');
  };

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!cleanText) return;
    try {
      await navigator.clipboard.writeText(cleanText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore clipboard error in non-secure context
    }
  };

  return (
    <div className={`select-text ${className}`}>
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={handleToggle}
          className="inline-flex min-w-0 items-center gap-1.5 rounded-lg px-1.5 py-1 text-left text-[11.5px] transition-colors hover:bg-[var(--bg-elevated)]"
          style={{ color: activelyThinking ? 'var(--accent-primary)' : 'var(--text-muted)' }}
          title={visualMode === 'collapsed' ? '展开思考过程' : '收起思考过程'}
        >
          {activelyThinking ? (
            <span
              className="inline-block h-1.5 w-1.5 shrink-0 animate-pulse rounded-full"
              style={{ background: 'var(--accent-primary)' }}
            />
          ) : visualMode === 'collapsed' ? (
            <ChevronRight className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5 shrink-0" />
          )}

          {!activelyThinking && (
            <Sparkles className="h-3 w-3 shrink-0 opacity-75" style={{ color: 'var(--accent-primary)' }} />
          )}

          <span className="truncate font-medium">{headerLabel}</span>

          {(durLabel || estTokens > 0) && (
            <span className="df-tabular shrink-0 font-mono text-[10.5px] opacity-80">
              {[durLabel, estTokens > 0 ? `约 ${formatTokens(estTokens)} 字` : '']
                .filter(Boolean)
                .join(' · ')}
            </span>
          )}
        </button>

        {visualMode !== 'collapsed' && cleanText && (
          <button
            type="button"
            onClick={(e) => void handleCopy(e)}
            className="df-btn-ghost h-6 gap-1 px-1.5 text-[10.5px]"
            style={{ color: 'var(--text-muted)' }}
            title="复制思考内容"
          >
            {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
            <span>{copied ? '已复制' : '复制'}</span>
          </button>
        )}
      </div>

      {visualMode === 'preview' && (
        <div
          ref={previewRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            stickPreviewBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 28;
          }}
          className={`mt-1.5 ml-2 max-h-[124px] overflow-y-auto border-l-2 pl-3.5 text-[12px] leading-[1.68] ${
            cleanText.length > 160 ? 'df-thinking-preview-mask' : ''
          }`}
          style={{
            borderColor: 'color-mix(in srgb, var(--accent-primary) 42%, transparent)',
            color: 'var(--text-secondary)',
          }}
        >
          {cleanText ? (
            <MarkdownContent text={cleanText} streaming={activelyThinking} variant="thinking" />
          ) : (
            <span>正在酝酿思路…</span>
          )}
        </div>
      )}

      {visualMode === 'expanded' && (
        <div
          className="df-fade-in mt-1.5 ml-2 max-h-[340px] overflow-y-auto border-l-2 pl-3.5 text-[12px] leading-[1.68]"
          style={{
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          {cleanText ? (
            <MarkdownContent text={cleanText} streaming={activelyThinking} variant="thinking" />
          ) : (
            <span>（暂无思考文本）</span>
          )}
        </div>
      )}
    </div>
  );
};
