import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Code2, Compass, Layers, Search, Sliders } from 'lucide-react';
import type { ResolvedUiTheme } from '../../shared/themes.js';
import type {
  LiveWorldState,
  PipelineNotice,
  PresetDocument,
  TextTransformRule,
  UiColorMode,
} from '../../shared/types.js';
import type { PresetUsageInfo, SaveListItem, WorldPackListItem } from '../api.js';
import { PresetsWorkspace, type PresetsWorkspaceJumpIntent } from './PresetsWorkspace.js';
import {
  TextRulesWorkspace,
  type TextRuleFilterTier,
  type TextRulesJumpIntent,
} from './TextRulesWorkspace.js';
import { WorldPackStudio, type WorldPackJumpIntent, type WorldPackStudioTab } from './WorldPackStudio.js';
import { ContextOverviewWorkspace } from './ContextOverviewWorkspace.js';
import { StudioQuickSearchModal } from './StudioQuickSearchModal.js';
import { useConfirmDialog } from './DialogModal.js';

export type StudioSection = 'world' | 'presets' | 'rules' | 'context';
export type { WorldPackStudioTab, TextRuleFilterTier };

export type StudioJumpRequest =
  | {
      section: 'world';
      worldPackId?: string;
      worldTab: WorldPackStudioTab;
      entityId?: string;
      openingId?: string;
      mechanicsSub?: 'metrics' | 'time_world' | 'world_entities' | 'directives' | 'skills' | 'modules' | 'rules' | 'widgets';
      configExpand?: 'appearance';
    }
  | {
      section: 'presets';
      presetId?: string;
      moduleId?: string;
    }
  | {
      section: 'rules';
      tier?: TextRuleFilterTier;
      ruleId?: string;
      presetId?: string;
      worldPackId?: string;
    }
  | {
      section: 'context';
      worldPackId?: string;
      presetId?: string;
    };

interface Props {
  section: StudioSection;
  onSectionChange: (sec: StudioSection) => void;
  worldTab: WorldPackStudioTab;
  onWorldTabChange: (tab: WorldPackStudioTab) => void;
  registerDirtyGuard?: (fn: (() => string | null) | null) => void;
  isMobile?: boolean;
  onMobileSubViewChange?: (active: boolean) => void;
  worldpacks: WorldPackListItem[];
  saves?: SaveListItem[];
  preferredWorldPackId?: string | null;
  preferredNonce?: number;
  onSelectedWorldPackChange?: (worldPackId: string) => void;
  activeWorldPackId?: string;
  activeSaveId?: string;
  activeSaveTitle?: string;
  liveState?: LiveWorldState;
  resolvedTheme: ResolvedUiTheme;
  colorMode: UiColorMode;
  onWorldPackChanged: () => Promise<void>;
  presets: PresetDocument[];
  presetUsage?: Record<string, PresetUsageInfo>;
  defaultGeneralPresetId?: string | null;
  preferredPresetId?: string | null;
  onSelectedPresetChange?: (presetId: string) => void;
  activePresetId: string;
  hasActiveSave: boolean;
  globalTextRules: TextTransformRule[];
  onPresetsRefresh: () => Promise<void>;
  onSelectSavePreset: (presetId: string) => Promise<boolean>;
  onGlobalTextRulesSaved: (rules: TextTransformRule[]) => void;
  onNotice?: (notice: PipelineNotice) => void;
  onToast?: (msg: string) => void;
}

export const StudioWorkspace: React.FC<Props> = ({
  section,
  onSectionChange,
  worldTab,
  onWorldTabChange,
  registerDirtyGuard,
  isMobile = false,
  onMobileSubViewChange,
  worldpacks,
  saves = [],
  preferredWorldPackId,
  preferredNonce,
  onSelectedWorldPackChange,
  activeWorldPackId,
  activeSaveId,
  activeSaveTitle,
  liveState,
  resolvedTheme,
  colorMode,
  onWorldPackChanged,
  presets,
  presetUsage = {},
  defaultGeneralPresetId = null,
  preferredPresetId,
  onSelectedPresetChange,
  activePresetId,
  hasActiveSave,
  globalTextRules,
  onPresetsRefresh,
  onSelectSavePreset,
  onGlobalTextRulesSaved,
  onNotice,
  onToast,
}) => {
  const { confirm, confirmDialog } = useConfirmDialog();
  const childDirtyRef = useRef<(() => string | null) | null>(null);
  const childJumpGuardRef = useRef<((req: StudioJumpRequest) => Promise<boolean>) | null>(null);
  const jumpNonceRef = useRef(0);

  const [worldJumpIntent, setWorldJumpIntent] = useState<WorldPackJumpIntent | null>(null);
  const [presetJumpIntent, setPresetJumpIntent] = useState<PresetsWorkspaceJumpIntent | null>(null);
  const [ruleJumpIntent, setRuleJumpIntent] = useState<TextRulesJumpIntent | null>(null);
  const [contextSelection, setContextSelection] = useState<{
    worldPackId?: string;
    presetId?: string;
    nonce: number;
  }>({ nonce: 0 });
  const [quickSearchOpen, setQuickSearchOpen] = useState(false);

  const registerChildDirty = useCallback((fn: (() => string | null) | null) => {
    childDirtyRef.current = fn;
  }, []);

  const registerChildJumpGuard = useCallback(
    (fn: ((req: StudioJumpRequest) => Promise<boolean>) | null) => {
      childJumpGuardRef.current = fn;
    },
    [],
  );

  useEffect(() => {
    registerDirtyGuard?.(() => childDirtyRef.current?.() ?? null);
    return () => registerDirtyGuard?.(null);
  }, [registerDirtyGuard]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setQuickSearchOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const confirmLeaveIfDirty = useCallback(
    async (actionLabel: string): Promise<boolean> => {
      const dirtyLabel = childDirtyRef.current?.();
      if (!dirtyLabel) return true;
      return confirm({
        title: '放弃未保存修改？',
        description: `当前「${dirtyLabel}」有未保存修改，确认放弃并${actionLabel}？`,
        confirmText: `放弃并${actionLabel}`,
        tone: 'danger',
      });
    },
    [confirm],
  );

  const handleSwitchSection = async (next: StudioSection) => {
    if (next === section) return;
    if (!(await confirmLeaveIfDirty('切换工坊分区'))) return;
    onSectionChange(next);
  };

  const handleStudioJump = useCallback(
    async (req: StudioJumpRequest) => {
      if (req.section !== section) {
        if (!(await confirmLeaveIfDirty('跳转'))) return;
      } else if (childJumpGuardRef.current) {
        if (!(await childJumpGuardRef.current(req))) return;
      }
      const nonce = ++jumpNonceRef.current;
      if (req.section === 'world') {
        if (req.worldPackId) onSelectedWorldPackChange?.(req.worldPackId);
        onWorldTabChange(req.worldTab);
        setWorldJumpIntent({
          worldPackId: req.worldPackId,
          worldTab: req.worldTab,
          entityId: req.entityId,
          openingId: req.openingId,
          mechanicsSub: req.mechanicsSub,
          configExpand: req.configExpand,
          nonce,
        });
        onSectionChange('world');
        return;
      }
      if (req.section === 'presets') {
        if (req.presetId) onSelectedPresetChange?.(req.presetId);
        setPresetJumpIntent({ presetId: req.presetId, moduleId: req.moduleId, nonce });
        onSectionChange('presets');
        return;
      }
      if (req.section === 'rules') {
        if (req.presetId) onSelectedPresetChange?.(req.presetId);
        if (req.worldPackId) onSelectedWorldPackChange?.(req.worldPackId);
        setRuleJumpIntent({
          tier: req.tier,
          ruleId: req.ruleId,
          presetId: req.presetId,
          worldPackId: req.worldPackId,
          nonce,
        });
        onSectionChange('rules');
        return;
      }
      if (req.worldPackId) onSelectedWorldPackChange?.(req.worldPackId);
      if (req.presetId) onSelectedPresetChange?.(req.presetId);
      setContextSelection({
        worldPackId: req.worldPackId,
        presetId: req.presetId,
        nonce,
      });
      onSectionChange('context');
    },
    [section, confirmLeaveIfDirty, onSelectedWorldPackChange, onWorldTabChange, onSectionChange, onSelectedPresetChange],
  );

  const headerLeading = (
    <div
      className="df-segmented max-w-full shrink-0 text-xs"
      role="tablist"
      aria-label="创作工坊分区"
    >
      {(
        [
          ['world', Compass, '作品', '作品'],
          ['presets', Sliders, '预设', '预设'],
          ['rules', Code2, '正则', '正则'],
          ['context', Layers, '上下文总览', '总览'],
        ] as const
      ).map(([key, Icon, label, shortLabel]) => {
        const active = section === key;
        return (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={active}
            data-active={active ? 'true' : 'false'}
            onClick={() => void handleSwitchSection(key)}
            className="df-segmented-item h-7 whitespace-nowrap px-1.5 font-medium sm:px-2.5"
            style={{
              color: active ? 'var(--accent-primary)' : 'var(--text-muted)',
            }}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" />
            <span className="hidden sm:inline">{label}</span>
            <span className="sm:hidden">{shortLabel}</span>
          </button>
        );
      })}
    </div>
  );

  const quickSearchButton = (
    <button
      type="button"
      data-testid="studio-quick-search-btn"
      onClick={() => setQuickSearchOpen(true)}
      className="df-btn h-8 shrink-0 gap-1.5 px-2.5 text-xs"
      title="跨模块快捷搜索（Ctrl+K）"
      aria-label="跨模块快捷搜索"
    >
      <Search className="h-3.5 w-3.5" />
      {!isMobile && (
        <>
          <span className="hidden lg:inline">搜索</span>
          <kbd
            className="hidden rounded border px-1 py-0.5 font-mono text-[10px] xl:inline"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
          >
            Ctrl+K
          </kbd>
        </>
      )}
    </button>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {section === 'world' ? (
        <WorldPackStudio
          headerLeading={headerLeading}
          headerTrailing={quickSearchButton}
          activeTab={worldTab}
          onTabChange={onWorldTabChange}
          registerDirtyCheck={registerChildDirty}
          registerJumpGuard={registerChildJumpGuard}
          isMobile={isMobile}
          onMobileSubViewChange={onMobileSubViewChange}
          worldpacks={worldpacks}
          presets={presets}
          defaultGeneralPresetId={defaultGeneralPresetId}
          saves={saves}
          preferredWorldPackId={preferredWorldPackId}
          preferredNonce={preferredNonce}
          jumpIntent={worldJumpIntent}
          onSelectedWorldPackChange={onSelectedWorldPackChange}
          activeWorldPackId={activeWorldPackId}
          activeSaveId={activeSaveId}
          liveState={liveState}
          resolvedTheme={resolvedTheme}
          colorMode={colorMode}
          globalTextRules={globalTextRules}
          onWorldPackChanged={onWorldPackChanged}
          onPresetsRefresh={onPresetsRefresh}
          onEditPreset={(presetId) => void handleStudioJump({ section: 'presets', presetId })}
          onNotice={onNotice}
          onToast={onToast}
          onOpenTextRules={() =>
            void handleStudioJump({
              section: 'rules',
              tier: 'worldpack',
              worldPackId: preferredWorldPackId || activeWorldPackId || undefined,
            })
          }
        />
      ) : section === 'presets' ? (
        <PresetsWorkspace
          headerLeading={headerLeading}
          headerTrailing={quickSearchButton}
          registerDirtyCheck={registerChildDirty}
          registerJumpGuard={registerChildJumpGuard}
          isMobile={isMobile}
          onMobileSubViewChange={onMobileSubViewChange}
          presets={presets}
          presetUsage={presetUsage}
          defaultGeneralPresetId={defaultGeneralPresetId}
          preferredPresetId={preferredPresetId}
          onSelectedPresetChange={onSelectedPresetChange}
          activePresetId={activePresetId}
          activeWorldPackId={activeWorldPackId}
          hasActiveSave={hasActiveSave}
          activeSaveTitle={activeSaveTitle}
          worldpacks={worldpacks}
          preferredWorldPackId={preferredWorldPackId || activeWorldPackId || null}
          jumpIntent={presetJumpIntent}
          onPresetsRefresh={onPresetsRefresh}
          onWorldPackChanged={onWorldPackChanged}
          onSelectSavePreset={onSelectSavePreset}
          onOpenContextOverview={(wpId, presetId) =>
            void handleStudioJump({ section: 'context', worldPackId: wpId, presetId })
          }
          onNotice={onNotice}
          onToast={onToast}
        />
      ) : section === 'rules' ? (
        <TextRulesWorkspace
          headerLeading={headerLeading}
          headerTrailing={quickSearchButton}
          registerDirtyCheck={registerChildDirty}
          registerJumpGuard={registerChildJumpGuard}
          isMobile={isMobile}
          onMobileSubViewChange={onMobileSubViewChange}
          presets={presets}
          defaultGeneralPresetId={defaultGeneralPresetId}
          preferredPresetId={preferredPresetId}
          onSelectedPresetChange={onSelectedPresetChange}
          worldpacks={worldpacks}
          preferredWorldPackId={preferredWorldPackId || activeWorldPackId || null}
          onSelectedWorldPackChange={onSelectedWorldPackChange}
          globalTextRules={globalTextRules}
          colorMode={colorMode}
          jumpIntent={ruleJumpIntent}
          onPresetsRefresh={onPresetsRefresh}
          onGlobalTextRulesSaved={onGlobalTextRulesSaved}
          onWorldPackChanged={onWorldPackChanged}
          onNotice={onNotice}
          onToast={onToast}
        />
      ) : (
        <ContextOverviewWorkspace
          headerLeading={headerLeading}
          headerTrailing={quickSearchButton}
          isMobile={isMobile}
          worldpacks={worldpacks}
          presets={presets}
          defaultGeneralPresetId={defaultGeneralPresetId}
          saves={saves}
          preferredWorldPackId={preferredWorldPackId || activeWorldPackId}
          preferredPresetId={preferredPresetId || activePresetId}
          onSelectedWorldPackChange={onSelectedWorldPackChange}
          onSelectedPresetChange={onSelectedPresetChange}
          activeSaveId={activeSaveId}
          activeWorldPackId={activeWorldPackId}
          activePresetId={activePresetId}
          jumpIntent={contextSelection}
          globalTextRules={globalTextRules}
          onStudioJump={(req) => void handleStudioJump(req)}
        />
      )}
      <StudioQuickSearchModal
        open={quickSearchOpen}
        onClose={() => setQuickSearchOpen(false)}
        worldPackId={preferredWorldPackId || activeWorldPackId || worldpacks[0]?.id}
        worldPackTitle={
          worldpacks.find((w) => w.id === (preferredWorldPackId || activeWorldPackId || worldpacks[0]?.id))?.title
        }
        preset={
          presets.find((p) => p.id === (preferredPresetId || activePresetId)) ||
          presets.find((p) => !p.ownerWorldPackId && p.id === defaultGeneralPresetId) ||
          presets.find((p) => !p.ownerWorldPackId) ||
          presets[0] ||
          null
        }
        globalTextRules={globalTextRules}
        onSelectJump={(req) => void handleStudioJump(req)}
      />
      {confirmDialog}
    </div>
  );
};
