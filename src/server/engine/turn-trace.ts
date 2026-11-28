import type { PipelineNotice, TurnSSEEvent, TurnTraceGroup, TurnTraceStep } from '../../shared/types.js';
import { log } from '../logger.js';

const MAX_LINES = 16;
const MAX_LINE_CHARS = 240;

function clipLines(lines?: string[]): string[] | undefined {
  if (!lines || lines.length === 0) return undefined;
  const clipped = lines
    .filter((l) => l && l.trim())
    .slice(0, MAX_LINES)
    .map((l) => (l.length > MAX_LINE_CHARS ? `${l.slice(0, MAX_LINE_CHARS)}…` : l));
  if (lines.length > MAX_LINES) clipped.push(`… 另有 ${lines.length - MAX_LINES} 条`);
  return clipped;
}

export interface TraceHandle {
  /** 仍在进行中，刷新摘要（例如“已出字 1200 字”） */
  update(summary: string, lines?: string[]): void;
  done(summary?: string, lines?: string[]): void;
  degraded(summary: string, detail?: string, lines?: string[]): void;
  skip(summary?: string, lines?: string[]): void;
  fail(err: unknown): void;
}

/**
 * 回合流水线步骤追踪器：每个步骤的开始/结束同时
 * ① 通过 SSE `step` / `notice` 事件实时推给前端；② 写入统一日志；③ 收集进 TurnInspectSnapshot 供事后回看。
 */
export class TurnTrace {
  private readonly steps: TurnTraceStep[] = [];
  private readonly notices: PipelineNotice[] = [];
  private readonly t0 = Date.now();
  private noticeSeq = 0;

  constructor(
    private readonly emit: (ev: TurnSSEEvent) => void,
    private readonly ctx: { saveId?: string } = {},
  ) {}

  /** 无前端订阅（脚本 / 单测）时使用，仍保留日志与快照 */
  static silent(ctx: { saveId?: string } = {}): TurnTrace {
    return new TurnTrace(() => undefined, ctx);
  }

  public addNotice(notice: Omit<PipelineNotice, 'id' | 'createdAt'>): PipelineNotice {
    this.noticeSeq += 1;
    const full: PipelineNotice = {
      ...notice,
      id: `ntc_${Date.now().toString(36)}_${this.noticeSeq}`,
      createdAt: Date.now(),
    };
    this.notices.push(full);
    if (full.level === 'error') {
      log.error('turn.notice', `[${full.stage}] ${full.title}${full.detail ? ` · ${full.detail}` : ''}`, {
        saveId: this.ctx.saveId,
      });
    } else {
      log.warn('turn.notice', `[${full.stage}] ${full.title}${full.detail ? ` · ${full.detail}` : ''}`, {
        saveId: this.ctx.saveId,
      });
    }
    this.emit({ event: 'notice', data: full });
    return full;
  }

  public getNotices(): PipelineNotice[] {
    return this.notices.map((n) => ({ ...n }));
  }

  begin(id: string, group: TurnTraceGroup, label: string, summary?: string): TraceHandle {
    const step: TurnTraceStep = {
      id,
      group,
      label,
      status: 'running',
      startMs: Date.now() - this.t0,
      summary,
    };
    this.steps.push(step);
    this.push(step);

    const finish = (
      status: 'done' | 'degraded' | 'skipped' | 'failed',
      text?: string,
      lines?: string[],
      errorDetail?: string,
    ): void => {
      if (step.status !== 'running') return;
      step.status = status;
      step.durationMs = Date.now() - this.t0 - step.startMs;
      if (text !== undefined) step.summary = text;
      if (errorDetail !== undefined) step.error = errorDetail;
      step.lines = clipLines(lines) ?? step.lines;
      this.push(step);
      if (status === 'degraded' || status === 'failed') {
        log.warn(
          'turn.step',
          `[${group}] ${label} ${status} ${step.durationMs}ms${step.summary ? ` · ${step.summary}` : ''}`,
          { saveId: this.ctx.saveId, id, status, durationMs: step.durationMs, error: errorDetail, lines: step.lines },
        );
      } else {
        log.info(
          'turn.step',
          `[${group}] ${label} ${status} ${step.durationMs}ms${step.summary ? ` · ${step.summary}` : ''}`,
          { saveId: this.ctx.saveId, id, status, durationMs: step.durationMs, lines: step.lines },
        );
      }
    };

    return {
      update: (text, lines) => {
        if (step.status !== 'running') return;
        step.summary = text;
        if (lines) step.lines = clipLines(lines);
        this.push(step);
      },
      done: (text, lines) => finish('done', text, lines),
      degraded: (summaryText, detail, lines) => {
        finish('degraded', summaryText, lines, detail);
        this.addNotice({
          level: 'warn',
          stage: `${group.toUpperCase()} · ${label}`,
          title: summaryText,
          detail,
        });
      },
      skip: (text, lines) => finish('skipped', text, lines),
      fail: (err) => {
        const msg = err instanceof Error ? err.message : String(err);
        finish('failed', msg, undefined, msg);
        this.addNotice({
          level: 'error',
          stage: `${group.toUpperCase()} · ${label}`,
          title: `${label}执行失败`,
          detail: msg,
        });
      },
    };
  }

  /** 直接记录一个被跳过的步骤（如：未开启深谋导演） */
  skipped(id: string, group: TurnTraceGroup, label: string, summary: string): void {
    this.begin(id, group, label).skip(summary);
  }

  /** 管线异常退出时，把仍在进行中的步骤标记为失败，前端能看出卡在哪一步 */
  failRunning(err: unknown): void {
    const msg = err instanceof Error ? err.message : String(err);
    for (const step of this.steps) {
      if (step.status !== 'running') continue;
      step.status = 'failed';
      step.durationMs = Date.now() - this.t0 - step.startMs;
      step.summary = msg;
      step.error = msg;
      this.push(step);
      this.addNotice({
        level: 'error',
        stage: `${step.group.toUpperCase()} · ${step.label}`,
        title: `${step.label}异常中断`,
        detail: msg,
      });
    }
  }

  list(): TurnTraceStep[] {
    return this.steps.map((s) => ({ ...s, lines: s.lines ? [...s.lines] : undefined }));
  }

  private push(step: TurnTraceStep): void {
    this.emit({ event: 'step', data: { ...step, lines: step.lines ? [...step.lines] : undefined } });
  }
}
