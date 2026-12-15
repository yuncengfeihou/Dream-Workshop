import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, BookOpen, Code2, Compass, FileText, Search, Sliders, X } from 'lucide-react';
import { inspectMergedTextRules } from '../../shared/text-rules.js';
import type { PresetDocument, TextTransformRule } from '../../shared/types.js';
import { api, type WorldPackDetailPayload } from '../api.js';
import type { StudioJumpRequest } from './StudioWorkspace.js';

interface Props {
  open: boolean;
  onClose: () => void;
  worldPackId?: string;
  worldPackTitle?: string;
  preset?: PresetDocument | null;
  globalTextRules?: TextTransformRule[];
  onSelectJump: (req: StudioJumpRequest) => void;
}

type SearchGroupKey = 'entities' | 'openings' | 'mechanics' | 'preset_modules' | 'text_rules';

interface QuickSearchEntry {
  key: string;
  group: SearchGroupKey;
  title: string;
  subtitle: string;
  badge?: string;
  searchText: string;
  jump: StudioJumpRequest;
}

const GROUP_META: Record<SearchGroupKey, { label: string; icon: React.ComponentType<{ className?: string }> }> = {
  entities: { label: '设定词条', icon: BookOpen },
  openings: { label: '开场白', icon: FileText },
  mechanics: { label: '玩法与后台规则', icon: Compass },
  preset_modules: { label: '写作预设模块', icon: Sliders },
  text_rules: { label: '文本规则（去重生效态）', icon: Code2 },
};

export const StudioQuickSearchModal: React.FC<Props> = ({
  open,
  onClose,
  worldPackId,
  worldPackTitle,
  preset,
  globalTextRules = [],
  onSelectJump,
}) => {
  const [query, setQuery] = useState('');
  const [wpDetail, setWpDetail] = useState<WorldPackDetailPayload | null>(null);
  const [loadingWp, setLoadingWp] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    window.requestAnimationFrame(() => inputRef.current?.focus());
    if (!worldPackId) {
      setWpDetail(null);
      return;
    }
    let cancelled = false;
    setLoadingWp(true);
    void api
      .getWorldPack(worldPackId)
      .then((res) => {
        if (!cancelled) setWpDetail(res);
      })
      .catch(() => {
        if (!cancelled) setWpDetail(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingWp(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, worldPackId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const allEntries = useMemo((): QuickSearchEntry[] => {
    const items: QuickSearchEntry[] = [];
    const wpId = wpDetail?.meta.id || worldPackId;

    if (wpDetail && wpId) {
      for (const entity of wpDetail.entities) {
        items.push({
          key: `entity:${entity.id}`,
          group: 'entities',
          title: entity.comment,
          subtitle: `${entity.category} · ${entity.content.slice(0, 72)}`,
          badge: entity.constant || entity.activationPolicy === 'always' ? '常驻' : entity.region || '条件',
          searchText: `${entity.comment} ${entity.id} ${entity.category} ${entity.keywords.join(' ')} ${entity.aliases.join(' ')} ${entity.content}`.toLowerCase(),
          jump: { section: 'world', worldPackId: wpId, worldTab: 'entities', entityId: entity.id },
        });
      }

      for (const opening of wpDetail.openings) {
        items.push({
          key: `opening:${opening.id}`,
          group: 'openings',
          title: opening.title,
          subtitle: opening.description || opening.content.slice(0, 72),
          badge: opening.initialLocation || opening.id,
          searchText: `${opening.title} ${opening.id} ${opening.description || ''} ${opening.initialLocation || ''} ${opening.content}`.toLowerCase(),
          jump: { section: 'world', worldPackId: wpId, worldTab: 'config', openingId: opening.id },
        });
      }

      for (const dir of wpDetail.meta.storyDirectives || []) {
        items.push({
          key: `dir:${dir.id}`,
          group: 'mechanics',
          title: dir.title,
          subtitle: `剧情触发器 · ${dir.instruction.slice(0, 68)}`,
          badge: dir.lifecycle,
          searchText: `${dir.title} ${dir.id} ${dir.kind} ${dir.instruction}`.toLowerCase(),
          jump: { section: 'world', worldPackId: wpId, worldTab: 'mechanics', mechanicsSub: 'directives' },
        });
      }

      for (const mod of wpDetail.meta.customModules || []) {
        items.push({
          key: `wpmod:${mod.id}`,
          group: 'mechanics',
          title: mod.label,
          subtitle: `自定义面板/账本 · ${mod.id} (${mod.schema})`,
          badge: mod.schema,
          searchText: `${mod.label} ${mod.id} ${mod.chroniclerRule} ${mod.writerRule || ''}`.toLowerCase(),
          jump: { section: 'world', worldPackId: wpId, worldTab: 'mechanics', mechanicsSub: 'modules' },
        });
      }

      for (const skill of wpDetail.meta.explicitSkills || []) {
        items.push({
          key: `skill:${skill.id}`,
          group: 'mechanics',
          title: skill.label,
          subtitle: `主动技能 · 消耗 ${skill.cost} ${skill.costMeterKey} · ${skill.writerInstruction.slice(0, 48)}`,
          badge: '技能',
          searchText: `${skill.label} ${skill.id} ${skill.costMeterKey} ${skill.writerInstruction}`.toLowerCase(),
          jump: { section: 'world', worldPackId: wpId, worldTab: 'mechanics', mechanicsSub: 'skills' },
        });
      }

      for (const rule of wpDetail.meta.guardrailRules || []) {
        items.push({
          key: `guardrail:${rule.key}`,
          group: 'mechanics',
          title: rule.label || rule.key,
          subtitle: `事后质检规则 · ${rule.instructions.slice(0, 68)}`,
          badge: rule.severity === 'error' ? '强质检' : '质检提示',
          searchText: `${rule.label || ''} ${rule.key} ${rule.instructions}`.toLowerCase(),
          jump: { section: 'world', worldPackId: wpId, worldTab: 'mechanics', mechanicsSub: 'rules' },
        });
      }

      for (const [idx, nail] of (wpDetail.meta.narrativeGuidance?.safetyNailsDefault || []).entries()) {
        items.push({
          key: `nail:${idx}`,
          group: 'mechanics',
          title: `常驻导演纸条 #${idx + 1}`,
          subtitle: nail.slice(0, 76),
          badge: '深谋导演',
          searchText: `常驻导演纸条 safetyNails ${nail}`.toLowerCase(),
          jump: { section: 'world', worldPackId: wpId, worldTab: 'mechanics', mechanicsSub: 'rules' },
        });
      }

      if (wpDetail.meta.narrativeGuidance?.chroniclerExtraRules?.trim()) {
        items.push({
          key: 'wp-rule:chronicler',
          group: 'mechanics',
          title: '后台场记补充抽取规则',
          subtitle: wpDetail.meta.narrativeGuidance.chroniclerExtraRules.slice(0, 72),
          badge: '后台场记',
          searchText: `场记 chronicler ${wpDetail.meta.narrativeGuidance.chroniclerExtraRules}`.toLowerCase(),
          jump: { section: 'world', worldPackId: wpId, worldTab: 'mechanics', mechanicsSub: 'rules' },
        });
      }

      if (wpDetail.meta.headerFormatHint?.trim()) {
        items.push({
          key: 'wp-rule:header',
          group: 'mechanics',
          title: '场景状态栏格式提示',
          subtitle: wpDetail.meta.headerFormatHint.slice(0, 72),
          badge: '场记 / 主笔',
          searchText: `headerFormatHint 场景状态栏 ${wpDetail.meta.headerFormatHint}`.toLowerCase(),
          jump: { section: 'world', worldPackId: wpId, worldTab: 'mechanics', mechanicsSub: 'rules' },
        });
      }
    }

    if (preset) {
      for (const mod of preset.modules) {
        items.push({
          key: `preset:${preset.id}:${mod.id}`,
          group: 'preset_modules',
          title: mod.name,
          subtitle: `${preset.name} · ${mod.slot} · ${mod.content.slice(0, 64)}`,
          badge: mod.enabled ? '启用' : '关闭',
          searchText: `${mod.name} ${mod.id} ${mod.group} ${mod.slot} ${mod.content}`.toLowerCase(),
          jump: { section: 'presets', presetId: preset.id, moduleId: mod.id },
        });
      }
    }

    const merged = inspectMergedTextRules(
      globalTextRules,
      preset?.textRules,
      wpDetail?.meta.textRules,
    );
    for (const entry of merged.tierEntries) {
      const rule = entry.rule;
      items.push({
        key: `textrule:${entry.tier}:${rule.id}`,
        group: 'text_rules',
        title: rule.name || rule.id,
        subtitle: `/${rule.pattern}/${rule.flags || ''} → "${rule.replacement || ''}"`,
        badge:
          entry.status === 'overridden'
            ? '被覆盖'
            : entry.status === 'disabled'
              ? '已停用'
              : entry.tier === 'global'
                ? '全局'
                : entry.tier === 'preset'
                  ? '写作预设'
                  : entry.tier === 'worldpack'
                    ? '当前作品'
                    : '系统内置',
        searchText: `${rule.name} ${rule.id} ${rule.pattern} ${rule.replacement || ''} ${rule.scope}`.toLowerCase(),
        jump: {
          section: 'rules',
          tier: entry.tier === 'builtin' ? 'builtin' : entry.tier,
          ruleId: rule.id,
          presetId: preset?.id,
          worldPackId: wpId,
        },
      });
    }

    return items;
  }, [globalTextRules, preset, worldPackId, wpDetail]);

  const filteredEntries = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matched = q
      ? allEntries.filter((item) => item.searchText.includes(q))
      : allEntries;
    const perGroupCount: Record<SearchGroupKey, number> = {
      entities: 0,
      openings: 0,
      mechanics: 0,
      preset_modules: 0,
      text_rules: 0,
    };
    const cap = q ? 12 : 5;
    const capped: QuickSearchEntry[] = [];
    for (const item of matched) {
      if (perGroupCount[item.group] >= cap) continue;
      perGroupCount[item.group] += 1;
      capped.push(item);
    }
    return { items: capped, totalMatched: matched.length };
  }, [allEntries, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  const grouped = useMemo(() => {
    const map = new Map<SearchGroupKey, QuickSearchEntry[]>();
    for (const item of filteredEntries.items) {
      const list = map.get(item.group) || [];
      list.push(item);
      map.set(item.group, list);
    }
    return map;
  }, [filteredEntries.items]);

  const triggerSelect = (item: QuickSearchEntry | undefined) => {
    if (!item) return;
    onClose();
    onSelectJump(item.jump);
  };

  if (!open) return null;

  return createPortal(
    <div
      data-testid="studio-quick-search-modal"
      className="fixed inset-0 z-[100] flex items-start justify-center bg-black/55 px-3 pt-14 pb-6 backdrop-blur-sm sm:pt-20"
      role="dialog"
      aria-modal="true"
      aria-label="工坊跨模块快捷搜索"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="df-card flex max-h-[78vh] w-full max-w-2xl flex-col overflow-hidden shadow-2xl"
        style={{ background: 'var(--bg-popover)', borderColor: 'var(--border-strong)' }}
      >
        {/* 搜索输入头 */}
        <div
          className="flex items-center gap-2 border-b px-3.5 py-2.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <Search className="h-4 w-4 shrink-0" style={{ color: 'var(--accent-primary)' }} />
          <input
            ref={inputRef}
            type="text"
            data-testid="studio-quick-search-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              const list = filteredEntries.items;
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (list.length > 0) setActiveIndex((prev) => (prev + 1) % list.length);
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (list.length > 0) setActiveIndex((prev) => (prev - 1 + list.length) % list.length);
              } else if (e.key === 'Enter') {
                if (e.nativeEvent.isComposing || e.keyCode === 229 || e.repeat) return;
                e.preventDefault();
                e.stopPropagation();
                const item = list[activeIndex] ?? list[0];
                triggerSelect(item);
              }
            }}
            placeholder={`搜索词条、开场白、触发器、后台规则、预设模块、文本规则…`}
            className="w-full bg-transparent text-sm outline-none"
            style={{ color: 'var(--text-main)' }}
          />
          {loadingWp && (
            <span className="shrink-0 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              加载中…
            </span>
          )}
          <button
            type="button"
            onClick={onClose}
            className="df-btn h-7 w-7 p-0"
            aria-label="关闭快捷搜索"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* 当前检索作用域提示 */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-b px-3.5 py-1.5 text-[11px]"
          style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
        >
          <span>
            检索范围：{worldPackTitle || wpDetail?.meta.title || '未选作品'}
            {preset ? ` · ${preset.name}` : ''}
          </span>
          <span>
            命中 {filteredEntries.totalMatched} 项 · ↑↓ 选择 · Enter 直达 · Esc 关闭
          </span>
        </div>

        {/* 分组结果列表 */}
        <div className="min-h-0 flex-1 overflow-y-auto p-2.5">
          {filteredEntries.items.length === 0 ? (
            <div className="py-10 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
              没有找到匹配「{query}」的工坊配置项
            </div>
          ) : (
            <div className="space-y-3">
              {(Object.keys(GROUP_META) as SearchGroupKey[]).map((groupKey) => {
                const list = grouped.get(groupKey);
                if (!list || list.length === 0) return null;
                const GroupIcon = GROUP_META[groupKey].icon;
                return (
                  <div key={groupKey} className="space-y-1">
                    <div
                      className="flex items-center gap-1.5 px-2 text-[11px] font-semibold"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      <GroupIcon className="h-3.5 w-3.5" />
                      <span>{GROUP_META[groupKey].label}</span>
                    </div>
                    <div className="space-y-1">
                      {list.map((entry) => {
                        const globalIdx = filteredEntries.items.indexOf(entry);
                        const selected = globalIdx === activeIndex;
                        return (
                          <button
                            key={entry.key}
                            type="button"
                            onMouseEnter={() => setActiveIndex(globalIdx)}
                            onClick={() => triggerSelect(entry)}
                            className="flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs transition-colors"
                            style={{
                              borderColor: selected ? 'var(--border-strong)' : 'transparent',
                              background: selected ? 'var(--bg-hover)' : 'transparent',
                            }}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="truncate font-medium" style={{ color: 'var(--text-main)' }}>
                                  {entry.title}
                                </span>
                                {entry.badge && (
                                  <span
                                    className="rounded px-1.5 py-0.5 text-[10px]"
                                    style={{
                                      background: 'var(--bg-elevated)',
                                      color: 'var(--text-secondary)',
                                    }}
                                  >
                                    {entry.badge}
                                  </span>
                                )}
                              </div>
                              <p className="mt-0.5 truncate text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                {entry.subtitle}
                              </p>
                            </div>
                            <ArrowRight
                              className="h-3.5 w-3.5 shrink-0"
                              style={{ color: selected ? 'var(--accent-primary)' : 'var(--text-muted)' }}
                            />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
};
