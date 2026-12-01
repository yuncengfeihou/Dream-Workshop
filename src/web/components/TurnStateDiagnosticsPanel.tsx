import React from 'react';
import { CheckCircle2, Compass, Filter, Sparkles, Tag, XCircle } from 'lucide-react';
import type {
  DirectiveEvaluationDetail,
  StateRelevanceDiagnostics,
  StoryDirectiveKind,
  StoryDirectiveLifecycle,
} from '../../shared/types.js';

interface Props {
  stateRelevanceDiagnostics?: StateRelevanceDiagnostics;
  directiveEvaluations?: DirectiveEvaluationDetail[];
}

const DIRECTIVE_KIND_LABELS: Record<StoryDirectiveKind, string> = {
  scheduled_event: '预定日程',
  stage_shift: '阶段跃迁',
  condition_rule: '规则阈值',
  ending: '分支结局',
  custom: '自定义指令',
};

const DIRECTIVE_LIFECYCLE_LABELS: Record<StoryDirectiveLifecycle, string> = {
  once: '一次性',
  until_resolved: '待核销',
  persistent: '持续生效',
};

const DIRECTIVE_STATUS_META: Record<
  DirectiveEvaluationDetail['status'],
  { label: string; bg: string; color: string }
> = {
  active: {
    label: '本回命中生效',
    bg: 'var(--accent-secondary-soft)',
    color: 'var(--accent-secondary)',
  },
  fired_once: {
    label: '已一次性触发',
    bg: 'var(--accent-primary-soft)',
    color: 'var(--accent-primary)',
  },
  resolved: {
    label: '已核销完结',
    bg: 'var(--bg-elevated)',
    color: 'var(--text-muted)',
  },
  blocked_exclusive: {
    label: '互斥组拦截',
    bg: 'rgba(245, 158, 11, 0.14)',
    color: '#f59e0b',
  },
  unmet: {
    label: '条件未满足',
    bg: 'var(--bg-page)',
    color: 'var(--text-muted)',
  },
};

export const TurnStateDiagnosticsPanel: React.FC<Props> = ({
  stateRelevanceDiagnostics: srd,
  directiveEvaluations = [],
}) => {
  const hasSrd = Boolean(srd);
  const hasDirectives = directiveEvaluations.length > 0;

  if (!hasSrd && !hasDirectives) {
    return (
      <div className="df-card py-10 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
        该历史回合未记录状态相关性或剧情指令诊断数据。
      </div>
    );
  }

  const activeDirCount = directiveEvaluations.filter((d) => d.status === 'active').length;

  return (
    <div className="space-y-5 text-xs">
      {/* A-5: 状态记忆相关性编译诊断 */}
      {srd && (
        <section className="df-card space-y-3.5 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold" style={{ color: 'var(--accent-primary)' }}>
              <Filter className="h-3.5 w-3.5 shrink-0" />
              <span>状态记忆相关性诊断（强/弱特征隔离）</span>
            </div>
            <div className="flex flex-wrap gap-1.5 font-mono text-[10px]">
              <span className="rounded px-2 py-0.5" style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}>
                强特征 {srd.strongTermCount}
              </span>
              <span className="rounded px-2 py-0.5" style={{ background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}>
                弱特征 {srd.weakTermCount}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
            <div className="df-surface p-2.5">
              <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>局部知情词命中</div>
              <div className="mt-1 font-mono text-sm font-bold">{srd.localFactsBoostedByTerms}</div>
            </div>
            <div className="df-surface p-2.5">
              <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>局部尾24保底</div>
              <div className="mt-1 font-mono text-sm font-bold">{srd.localFactsProtectedTail24}</div>
            </div>
            <div className="df-surface p-2.5">
              <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>公开知情词命中</div>
              <div className="mt-1 font-mono text-sm font-bold">{srd.publicFactsBoostedByTerms}</div>
            </div>
            <div className="df-surface p-2.5">
              <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>强词唤醒伏笔</div>
              <div className="mt-1 font-mono text-sm font-bold">{srd.openLoopsMatchedByStrongTerms}</div>
            </div>
            <div className="df-surface p-2.5">
              <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>到期伏笔保活</div>
              <div className="mt-1 font-mono text-sm font-bold">{srd.dueOpenLoopsRescued}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            <div className="df-surface space-y-1.5 p-3">
              <div className="flex items-center gap-1.5 text-[10.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                <Tag className="h-3 w-3" />
                <span>近两回事件弧（强特征）</span>
              </div>
              {srd.recentArcTagsUsed.length === 0 ? (
                <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>无</div>
              ) : (
                <div className="flex flex-wrap gap-1">
                  {srd.recentArcTagsUsed.map((tag) => (
                    <span
                      key={tag}
                      className="rounded px-1.5 py-0.5 text-[10.5px]"
                      style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="df-surface space-y-1.5 p-3">
              <div className="flex items-center gap-1.5 text-[10.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                <Sparkles className="h-3 w-3" />
                <span>远期召回补入事件弧 / 地点（弱特征）</span>
              </div>
              {srd.recalledArcTagsUsed.length === 0 && srd.recalledLocationsUsed.length === 0 ? (
                <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>无</div>
              ) : (
                <div className="flex flex-wrap gap-1">
                  {srd.recalledArcTagsUsed.map((tag) => (
                    <span
                      key={`arc_${tag}`}
                      className="rounded px-1.5 py-0.5 text-[10.5px]"
                      style={{ background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }}
                    >
                      弧:{tag}
                    </span>
                  ))}
                  {srd.recalledLocationsUsed.map((loc) => (
                    <span
                      key={`loc_${loc}`}
                      className="rounded px-1.5 py-0.5 text-[10.5px]"
                      style={{ background: 'var(--bg-page)', color: 'var(--text-secondary)' }}
                    >
                      地:{loc}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          {srd.weakRegionTerms.length > 0 && (
            <div className="df-surface flex flex-wrap items-center gap-1.5 px-3 py-2 text-[10.5px]">
              <span style={{ color: 'var(--text-muted)' }}>隔离弱大区词（仅作弱加权，防主城高频污染）：</span>
              {srd.weakRegionTerms.map((term) => (
                <span
                  key={term}
                  className="rounded px-1.5 py-0.5 font-mono text-[10px]"
                  style={{ background: 'var(--bg-page)', color: 'var(--text-secondary)' }}
                >
                  {term}
                </span>
              ))}
            </div>
          )}
        </section>
      )}

      {/* C-3: StoryDirective 逐条评估日志 */}
      {hasDirectives && (
        <section className="df-card space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold" style={{ color: 'var(--accent-primary)' }}>
              <Compass className="h-3.5 w-3.5 shrink-0" />
              <span>剧情指令与条件核判定（{activeDirCount} 生效 / 共 {directiveEvaluations.length} 条）</span>
            </div>
          </div>

          <div className="space-y-2">
            {directiveEvaluations.map((ev) => {
              const stMeta = DIRECTIVE_STATUS_META[ev.status] || DIRECTIVE_STATUS_META.unmet;
              const isActive = ev.status === 'active';
              return (
                <div
                  key={ev.id}
                  className="rounded-xl border p-3"
                  style={{
                    borderColor: isActive ? 'var(--accent-secondary)' : 'var(--border-subtle)',
                    background: isActive ? 'var(--accent-secondary-soft)' : 'var(--bg-elevated)',
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {isActive ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-secondary)' }} />
                      ) : (
                        <XCircle className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
                      )}
                      <span className="font-semibold">{ev.title}</span>
                      <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                        ({ev.id})
                      </span>
                      <span
                        className="rounded px-1.5 py-0.5 text-[10px]"
                        style={{ background: 'var(--bg-page)', color: 'var(--text-secondary)' }}
                      >
                        {DIRECTIVE_KIND_LABELS[ev.kind] || ev.kind} · {DIRECTIVE_LIFECYCLE_LABELS[ev.lifecycle] || ev.lifecycle}
                      </span>
                    </div>
                    <span
                      className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
                      style={{ background: stMeta.bg, color: stMeta.color }}
                    >
                      {stMeta.label}
                    </span>
                  </div>

                  {ev.failedChecks && ev.failedChecks.length > 0 && (
                    <div className="mt-2 space-y-1 border-t pt-2 text-[10.5px]" style={{ borderColor: 'var(--border-subtle)' }}>
                      <div style={{ color: 'var(--text-muted)' }}>未命中原因：</div>
                      <ul className="list-disc space-y-0.5 pl-4 font-mono" style={{ color: 'var(--text-secondary)' }}>
                        {ev.failedChecks.map((reason, idx) => (
                          <li key={idx}>{reason}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
