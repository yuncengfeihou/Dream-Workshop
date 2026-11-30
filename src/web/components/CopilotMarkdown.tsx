import React from 'react';

export interface MarkdownContentProps {
  text: string;
  streaming?: boolean;
  variant?: 'copilot' | 'thinking';
  className?: string;
}

/**
 * 轻量安全 Markdown 渲染器（外置大脑 & 思维链共用）：
 * - 支持标题（h2–h6）、粗体、斜体、粗斜体、删除线、行内代码、代码块、嵌套列表、有序起始编号、任务列表、引用、分隔线、GFM 表格与 http(s) 链接
 * - 全程 React 节点渲染，绝不使用 dangerouslySetInnerHTML
 * - streaming=true 时仅剥离行尾真正未闭合的标记，避免已闭合格式闪烁
 */

function sanitizeUrl(raw: string): string | null {
  const url = raw.trim();
  return /^https?:\/\//i.test(url) ? url : null;
}

function getIndent(line: string): number {
  let count = 0;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === ' ') count += 1;
    else if (ch === '\t') count += 2;
    else break;
  }
  return count;
}

function stripIndent(line: string, spaces: number): string {
  let removed = 0;
  let idx = 0;
  while (idx < line.length && removed < spaces) {
    const ch = line[idx];
    if (ch === ' ') {
      removed += 1;
      idx += 1;
    } else if (ch === '\t') {
      removed += 2;
      idx += 1;
    } else {
      break;
    }
  }
  return line.slice(idx);
}

function isInCodeRange(pos: number, ranges: Array<[number, number]>): boolean {
  for (const [start, end] of ranges) {
    if (pos >= start && pos < end) return true;
  }
  return false;
}

function findInlineCodeRanges(line: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  const re = /`[^`\n]+`/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    ranges.push([m.index, m.index + m[0].length]);
  }
  return ranges;
}

export function cleanupStreamingMarkers(text: string): string {
  const normalized = text.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');

  // 处于未闭合代码围栏内部时，保留原样以免误删代码字符
  let fenceCount = 0;
  for (const line of lines) {
    if (/^\s*```/.test(line)) fenceCount += 1;
  }
  if (fenceCount % 2 === 1) return text;

  const lastIdx = lines.length - 1;
  let lastLine = lines[lastIdx];

  // 1. 剥离行尾未闭合链接 [label](http...
  lastLine = lastLine.replace(/\[([^\]]*)\]\([^)\n]*$/, '$1');

  // 2. 仅当行内反引号数量为奇数时移除最后一个未闭合反引号
  const backtickIndices: number[] = [];
  for (let i = 0; i < lastLine.length; i += 1) {
    if (lastLine[i] === '`') backtickIndices.push(i);
  }
  if (backtickIndices.length % 2 === 1) {
    const rmIdx = backtickIndices[backtickIndices.length - 1];
    lastLine = lastLine.slice(0, rmIdx) + lastLine.slice(rmIdx + 1);
  }

  // 3. 跳过已配对的行内代码后，清理奇数个删除线 ~~
  let codeRanges = findInlineCodeRanges(lastLine);
  const strikeIndices: number[] = [];
  for (let i = 0; i < lastLine.length - 1; i += 1) {
    if (isInCodeRange(i, codeRanges)) continue;
    if (lastLine[i] === '~' && lastLine[i + 1] === '~') {
      strikeIndices.push(i);
      i += 1;
    }
  }
  if (strikeIndices.length % 2 === 1) {
    const rmIdx = strikeIndices[strikeIndices.length - 1];
    lastLine = lastLine.slice(0, rmIdx) + lastLine.slice(rmIdx + 2);
    codeRanges = findInlineCodeRanges(lastLine);
  }

  // 4. 线性扫描未闭合的 * / ** / *** 强调标记（跳过列表首星号与两侧带空格的乘号）
  const listPrefix = lastLine.match(/^\s*\*\s+/);
  let scanStart = listPrefix ? listPrefix[0].length : 0;
  const openStack: Array<{ pos: number; count: number }> = [];

  for (let i = scanStart; i < lastLine.length; ) {
    if (isInCodeRange(i, codeRanges) || lastLine[i] !== '*') {
      i += 1;
      continue;
    }
    let j = i;
    while (j < lastLine.length && lastLine[j] === '*') j += 1;
    const runLen = j - i;
    const chBefore = i > 0 ? lastLine[i - 1] : '';
    const chAfter = j < lastLine.length ? lastLine[j] : '';
    const beforeSpace = i === 0 || /\s/.test(chBefore);
    const afterSpace = j === lastLine.length || /\s/.test(chAfter);

    if (beforeSpace && afterSpace) {
      i = j;
      continue;
    }

    let remaining = Math.min(runLen, 3);
    const canClose = !beforeSpace;
    const canOpen = !afterSpace;

    if (canClose && openStack.length > 0) {
      while (remaining > 0 && openStack.length > 0) {
        const top = openStack[openStack.length - 1];
        if (top.count <= remaining) {
          remaining -= top.count;
          openStack.pop();
        } else {
          top.count -= remaining;
          remaining = 0;
        }
      }
    }
    if (remaining > 0 && canOpen) {
      openStack.push({ pos: j - remaining, count: remaining });
    }
    i = j;
  }

  if (openStack.length > 0) {
    for (let k = openStack.length - 1; k >= 0; k -= 1) {
      const { pos, count } = openStack[k];
      lastLine = lastLine.slice(0, pos) + lastLine.slice(pos + count);
    }
  }

  lines[lastIdx] = lastLine;
  return lines.join('\n');
}

const INLINE_PATTERN =
  /(`[^`\n]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\)|\*\*\*[^*\n]+\*\*\*|\*\*(?:[^*\n]|\*(?!\*))+\*\*|(?<![A-Za-z0-9_])__[^_\n]+__(?![A-Za-z0-9_])|~~[^~\n]+~~|(?<!\*)\*(?!\s)(?:[^\s*]|[^\s*][^*\n]*[^\s*])\*(?!\*)|(?<![A-Za-z0-9_])_(?!\s)(?:[^\s_]|[^\s_][^_\n]*[^\s_])_(?![A-Za-z0-9_])|https?:\/\/[^\s<>]+)/g;

function splitTrailingUrlPunctuation(rawUrl: string): { url: string; trailing: string } {
  let url = rawUrl;
  let trailing = '';
  while (url.length > 0) {
    const last = url[url.length - 1];
    if (/[.,;:!?，。；：！？、】》」』"'>]/.test(last)) {
      trailing = last + trailing;
      url = url.slice(0, -1);
      continue;
    }
    if (last === ')') {
      const opens = (url.match(/\(/g) || []).length;
      const closes = (url.match(/\)/g) || []).length;
      if (closes > opens) {
        trailing = last + trailing;
        url = url.slice(0, -1);
        continue;
      }
    }
    break;
  }
  return { url, trailing };
}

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

    if (token.startsWith('`')) {
      nodes.push(<code key={key}>{token.slice(1, -1)}</code>);
    } else if (token.startsWith('[')) {
      const sep = token.lastIndexOf('](');
      const label = sep > 0 ? token.slice(1, sep) : '';
      const rawUrl = sep > 0 ? token.slice(sep + 2, -1) : '';
      const url = sanitizeUrl(rawUrl);
      nodes.push(
        url ? (
          <a key={key} href={url} target="_blank" rel="noreferrer noopener">
            {renderInline(label, key)}
          </a>
        ) : (
          token
        ),
      );
    } else if (token.startsWith('***') && token.endsWith('***') && token.length > 6) {
      nodes.push(
        <strong key={key}>
          <em>{renderInline(token.slice(3, -3), key)}</em>
        </strong>,
      );
    } else if (
      (token.startsWith('**') && token.endsWith('**')) ||
      (token.startsWith('__') && token.endsWith('__'))
    ) {
      nodes.push(<strong key={key}>{renderInline(token.slice(2, -2), key)}</strong>);
    } else if (token.startsWith('~~') && token.endsWith('~~')) {
      nodes.push(<del key={key}>{renderInline(token.slice(2, -2), key)}</del>);
    } else if (token.startsWith('*') || token.startsWith('_')) {
      nodes.push(<em key={key}>{renderInline(token.slice(1, -1), key)}</em>);
    } else if (/^https?:\/\//i.test(token)) {
      const { url: cleanRaw, trailing } = splitTrailingUrlPunctuation(token);
      const url = sanitizeUrl(cleanRaw);
      if (url) {
        nodes.push(
          <a key={key} href={url} target="_blank" rel="noreferrer noopener">
            {url}
          </a>,
        );
        if (trailing) nodes.push(trailing);
      } else {
        nodes.push(token);
      }
    } else {
      nodes.push(token);
    }

    last = match.index + token.length;
  }

  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

interface ParsedListMarker {
  indent: number;
  ordered: boolean;
  start?: number;
  content: string;
}

function parseListMarker(line: string): ParsedListMarker | null {
  const ul = line.match(/^(\s*)[-*+]\s+(.*)$/);
  if (ul) {
    return { indent: getIndent(ul[1]), ordered: false, content: ul[2] };
  }
  const ol = line.match(/^(\s*)(\d+)[.)]\s+(.*)$/);
  if (ol) {
    return {
      indent: getIndent(ol[1]),
      ordered: true,
      start: Number(ol[2]),
      content: ol[3],
    };
  }
  return null;
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim();
  const stripped = trimmed.replace(/^\|/, '').replace(/\|$/, '');
  return stripped.split('|').map((cell) => cell.trim());
}

function parseTableSeparator(line: string): Array<'left' | 'center' | 'right'> | null {
  if (!line.includes('|')) return null;
  const cells = splitTableRow(line);
  if (cells.length === 0) return null;
  const aligns: Array<'left' | 'center' | 'right'> = [];
  for (const cell of cells) {
    if (!/^:?-{3,}:?$/.test(cell)) return null;
    if (cell.startsWith(':') && cell.endsWith(':')) aligns.push('center');
    else if (cell.endsWith(':')) aligns.push('right');
    else aligns.push('left');
  }
  return aligns;
}

function isBlockStart(line: string): boolean {
  const t = line.trim();
  return (
    !t ||
    /^```/.test(t) ||
    /^#{1,6}\s+/.test(t) ||
    /^([-*_])(?:\s*\1){2,}\s*$/.test(t) ||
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

    // 1. 围栏代码块
    const fenceMatch = line.match(/^\s*```(\S*)/);
    if (fenceMatch) {
      const lang = fenceMatch[1].trim();
      const code: string[] = [];
      i += 1;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        code.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push(
        <pre key={blockKey}>
          <code className={lang ? `language-${lang}` : undefined}>{code.join('\n')}</code>
        </pre>,
      );
      continue;
    }

    // 2. 标题（h2–h6）
    const heading = line.match(/^\s*(#{1,6})\s+(.*)$/);
    if (heading) {
      const tags = ['h2', 'h3', 'h4', 'h5', 'h6'] as const;
      const Tag = tags[Math.min(tags.length - 1, heading[1].length - 1)];
      blocks.push(<Tag key={blockKey}>{renderInline(heading[2], blockKey)}</Tag>);
      i += 1;
      continue;
    }

    // 3. 分隔线
    if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      blocks.push(<hr key={blockKey} />);
      i += 1;
      continue;
    }

    // 4. 引用块
    if (/^\s*>\s?/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quote.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      blocks.push(<blockquote key={blockKey}>{renderBlocks(quote.join('\n'), blockKey)}</blockquote>);
      continue;
    }

    // 5. GFM 管道表格
    if (line.includes('|') && i + 1 < lines.length) {
      const aligns = parseTableSeparator(lines[i + 1]);
      if (aligns) {
        const headers = splitTableRow(line);
        if (headers.length === aligns.length || headers.length > 0) {
          const colCount = Math.max(headers.length, aligns.length);
          const rows: string[][] = [];
          i += 2;
          while (i < lines.length && lines[i].trim() && lines[i].includes('|') && !isBlockStart(lines[i])) {
            rows.push(splitTableRow(lines[i]));
            i += 1;
          }
          blocks.push(
            <div key={blockKey} className="df-md-table-wrap">
              <table>
                <thead>
                  <tr>
                    {Array.from({ length: colCount }, (_, colIdx) => (
                      <th key={`${blockKey}-th${colIdx}`} style={{ textAlign: aligns[colIdx] || 'left' }}>
                        {renderInline(headers[colIdx] ?? '', `${blockKey}-th${colIdx}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                {rows.length > 0 && (
                  <tbody>
                    {rows.map((row, rIdx) => (
                      <tr key={`${blockKey}-tr${rIdx}`}>
                        {Array.from({ length: colCount }, (_, colIdx) => (
                          <td
                            key={`${blockKey}-td${rIdx}-${colIdx}`}
                            style={{ textAlign: aligns[colIdx] || 'left' }}
                          >
                            {renderInline(row[colIdx] ?? '', `${blockKey}-td${rIdx}-${colIdx}`)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                )}
              </table>
            </div>,
          );
          continue;
        }
      }
    }

    // 6. 列表（支持缩进嵌套、有序起始编号、任务列表）
    const firstMarker = parseListMarker(line);
    if (firstMarker) {
      const baseIndent = firstMarker.indent;
      const isOrdered = firstMarker.ordered;
      const startNum = firstMarker.start ?? 1;
      const listItems: Array<{ content: string; taskChecked: boolean | null; subLines: string[] }> = [];

      while (i < lines.length) {
        if (!lines[i].trim()) {
          let lookahead = i + 1;
          while (lookahead < lines.length && !lines[lookahead].trim()) lookahead += 1;
          if (lookahead >= lines.length) {
            i = lookahead;
            break;
          }
          const nextMarker = parseListMarker(lines[lookahead]);
          if (nextMarker && nextMarker.indent === baseIndent && nextMarker.ordered === isOrdered) {
            i = lookahead;
            continue;
          }
          break;
        }

        const marker = parseListMarker(lines[i]);
        if (!marker || marker.indent < baseIndent || marker.ordered !== isOrdered) {
          break;
        }
        if (marker.indent > baseIndent) {
          break;
        }

        let content = marker.content;
        let taskChecked: boolean | null = null;
        if (!isOrdered) {
          const taskMatch = content.match(/^\[([ xX])\]\s+(.*)$/);
          if (taskMatch) {
            taskChecked = taskMatch[1].toLowerCase() === 'x';
            content = taskMatch[2];
          }
        }

        i += 1;
        const subLines: string[] = [];
        while (i < lines.length) {
          const cur = lines[i];
          if (!cur.trim()) {
            let lookahead = i + 1;
            while (lookahead < lines.length && !lines[lookahead].trim()) lookahead += 1;
            if (lookahead < lines.length && getIndent(lines[lookahead]) > baseIndent) {
              subLines.push('');
              i += 1;
              continue;
            }
            break;
          }
          const curIndent = getIndent(cur);
          if (curIndent > baseIndent) {
            subLines.push(cur);
            i += 1;
            continue;
          }
          break;
        }

        listItems.push({ content, taskChecked, subLines });
      }

      const renderListItem = (
        item: { content: string; taskChecked: boolean | null; subLines: string[] },
        itemIdx: number,
      ) => {
        const itemKey = `${blockKey}-li${itemIdx}`;
        let dedentedSub: string | null = null;
        if (item.subLines.length > 0) {
          let minIndent = Infinity;
          for (const sl of item.subLines) {
            if (sl.trim()) minIndent = Math.min(minIndent, getIndent(sl));
          }
          const cut = Number.isFinite(minIndent) ? minIndent : baseIndent + 2;
          dedentedSub = item.subLines.map((sl) => (sl.trim() ? stripIndent(sl, cut) : '')).join('\n');
        }

        return (
          <li key={itemKey} className={item.taskChecked !== null ? 'df-md-task-li' : undefined}>
            {item.taskChecked !== null && (
              <span
                className="df-md-task"
                data-checked={item.taskChecked ? 'true' : 'false'}
                aria-hidden="true"
              >
                {item.taskChecked ? '✓' : ''}
              </span>
            )}
            <span>{renderInline(item.content, itemKey)}</span>
            {dedentedSub && renderBlocks(dedentedSub, `${itemKey}-sub`)}
          </li>
        );
      };

      if (isOrdered) {
        blocks.push(
          <ol key={blockKey} start={startNum !== 1 ? startNum : undefined}>
            {listItems.map(renderListItem)}
          </ol>,
        );
      } else {
        blocks.push(<ul key={blockKey}>{listItems.map(renderListItem)}</ul>);
      }
      continue;
    }

    // 7. 普通段落（遇到块级起始或表格分隔线即止）
    const paragraph: string[] = [line];
    i += 1;
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) {
      if (lines[i].includes('|') && i + 1 < lines.length && parseTableSeparator(lines[i + 1])) {
        break;
      }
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

export const MarkdownContent: React.FC<MarkdownContentProps> = React.memo(
  ({ text, streaming = false, variant = 'copilot', className = '' }) => {
    const source = streaming ? cleanupStreamingMarkers(text) : text;
    const baseClass = variant === 'thinking' ? 'df-thinking-md' : 'df-copilot-md';
    const rootClass = className ? `${baseClass} ${className}` : baseClass;
    return <div className={rootClass}>{renderBlocks(source, 'md')}</div>;
  },
);

export const CopilotMarkdown: React.FC<MarkdownContentProps> = MarkdownContent;

/** 导演纸条填入前压成纯文本：保留换行与列表层级，去掉 Markdown 装饰符 */
export function markdownToPlainText(text: string): string {
  return text
    .replace(/```[^\n]*\n?([\s\S]*?)```/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/\*\*\*([^*\n]+)\*\*\*/g, '$1')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/__([^_\n]+)__/g, '$1')
    .replace(/~~([^~\n]+)~~/g, '$1')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1$2')
    .replace(/(^|[^_])_([^_\n]+)_/g, '$1$2')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '$1（$2）')
    .trim();
}
