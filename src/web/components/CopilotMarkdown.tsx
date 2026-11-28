import React from 'react';

/**
 * 外置大脑回复的轻量 Markdown 渲染：
 * 仅支持标题/粗斜体/行内代码/代码块/列表/引用/分隔线/链接，绝不使用 dangerouslySetInnerHTML。
 * streaming=true 时容忍未闭合的粗体/斜体/代码/链接标记，避免流式出字时闪烁原文符号。
 */

function sanitizeUrl(raw: string): string | null {
  const url = raw.trim();
  return /^https?:\/\//i.test(url) ? url : null;
}

function cleanupStreamingMarkers(text: string): string {
  return text
    .replace(/\*\*([^*]*)$/, '$1')
    .replace(/(^|[^*])\*([^*\n]*)$/, '$1$2')
    .replace(/(^|[^_])_([^_\n]*)$/, '$1$2')
    .replace(/`([^`\n]*)$/, '$1')
    .replace(/\[([^\]]*)\]\([^)]*$/, '$1');
}

const INLINE_PATTERN =
  /(\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*|_[^_\n]+_|`[^`\n]+`|\[[^\]]+\]\((https?:\/\/[^)\s]+)\)|https?:\/\/[^\s<]+)/g;

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let last = 0;
  let idx = 0;
  let match: RegExpExecArray | null;
  const re = new RegExp(INLINE_PATTERN.source, 'g');
  while ((match = re.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const token = match[0];
    const key = `${keyPrefix}-${idx++}`;
    if (token.startsWith('**') || token.startsWith('__')) {
      nodes.push(<strong key={key}>{renderInline(token.slice(2, -2), key)}</strong>);
    } else if (token.startsWith('`')) {
      nodes.push(<code key={key}>{token.slice(1, -1)}</code>);
    } else if (token.startsWith('*') || token.startsWith('_')) {
      nodes.push(<em key={key}>{renderInline(token.slice(1, -1), key)}</em>);
    } else if (token.startsWith('[')) {
      const close = token.indexOf(']');
      const label = token.slice(1, close);
      const url = sanitizeUrl(match[2] || '');
      nodes.push(
        url ? (
          <a key={key} href={url} target="_blank" rel="noreferrer noopener">
            {label}
          </a>
        ) : (
          token
        ),
      );
    } else if (/^https?:\/\//i.test(token)) {
      nodes.push(
        <a key={key} href={token} target="_blank" rel="noreferrer noopener">
          {token}
        </a>,
      );
    } else {
      nodes.push(token);
    }
    last = match.index + token.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function isBlockStart(line: string): boolean {
  const t = line.trim();
  return (
    !t ||
    /^```/.test(t) ||
    /^#{1,4}\s+/.test(t) ||
    /^([-*_])\1{2,}\s*$/.test(t) ||
    /^>\s?/.test(t) ||
    /^[-*+]\s+/.test(t) ||
    /^\d+[.)]\s+/.test(t)
  );
}

function renderBlocks(text: string, keyPrefix: string): React.ReactNode[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }
    const blockKey = `${keyPrefix}-b${key++}`;

    if (/^```/.test(line.trim())) {
      const lang = line.trim().slice(3).trim();
      const code: string[] = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i].trim())) {
        code.push(lines[i]);
        i += 1;
      }
      i += 1;
      blocks.push(
        <pre key={blockKey}>
          <code className={lang ? `language-${lang}` : undefined}>{code.join('\n')}</code>
        </pre>,
      );
      continue;
    }

    const heading = line.match(/^(#{1,4})\s+(.*)$/);
    if (heading) {
      const tags = ['h2', 'h3', 'h4', 'h5'] as const;
      const Tag = tags[Math.min(tags.length - 1, heading[1].length - 1)];
      blocks.push(<Tag key={blockKey}>{renderInline(heading[2], blockKey)}</Tag>);
      i += 1;
      continue;
    }

    if (/^([-*_])\1{2,}\s*$/.test(line.trim())) {
      blocks.push(<hr key={blockKey} />);
      i += 1;
      continue;
    }

    if (/^>\s?/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quote.push(lines[i].replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push(<blockquote key={blockKey}>{renderBlocks(quote.join('\n'), blockKey)}</blockquote>);
      continue;
    }

    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*+]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul key={blockKey}>
          {items.map((item, j) => (
            <li key={`${blockKey}-li${j}`}>{renderInline(item, `${blockKey}-li${j}`)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ol key={blockKey}>
          {items.map((item, j) => (
            <li key={`${blockKey}-li${j}`}>{renderInline(item, `${blockKey}-li${j}`)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    const paragraph: string[] = [line];
    i += 1;
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) {
      paragraph.push(lines[i]);
      i += 1;
    }
    blocks.push(
      <p key={blockKey}>
        {paragraph.map((pl, j) => (
          <React.Fragment key={`${blockKey}-p${j}`}>
            {j > 0 && <br />}
            {renderInline(pl, `${blockKey}-p${j}`)}
          </React.Fragment>
        ))}
      </p>,
    );
  }
  return blocks;
}

export const CopilotMarkdown: React.FC<{ text: string; streaming?: boolean }> = React.memo(
  ({ text, streaming = false }) => {
    const source = streaming ? cleanupStreamingMarkers(text) : text;
    return <div className="df-copilot-md">{renderBlocks(source, 'md')}</div>;
  },
);

/** 导演纸条填入前压成纯文本：保留换行与列表层级，去掉 Markdown 装饰符 */
export function markdownToPlainText(text: string): string {
  return text
    .replace(/```[^\n]*\n?([\s\S]*?)```/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/__([^_\n]+)__/g, '$1')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1$2')
    .replace(/(^|[^_])_([^_\n]+)_/g, '$1$2')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '$1（$2）')
    .trim();
}