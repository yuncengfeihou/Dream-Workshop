import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Compass, Sliders } from 'lucide-react';
import type { ResolvedUiTheme } from '../../shared/themes.js';
import type {
  LiveWorldState,
  PipelineNotice,
  PresetDocument,
  TextTransformRule,
  UiColorMode,
} from '../../shared/types.js';
import type { SaveListItem, WorldPackListItem } from '../api.js';
import { PresetsRulesWorkspace, type PresetStudioTab } from './PresetsRulesWorkspace.js';
import { WorldPackStudio, type WorldPackStudioTab } from './WorldPackStudio.js';
import { useConfirmDialog } from './DialogModal.js';

export type StudioSection = 'world' | 'presets';
export type { WorldPackStudioTab, PresetStudioTab };

interface Props {
  section: StudioSection;
  onSectionChange: (sec: StudioSection) => void;
  worldTab: WorldPackStudioTab;
  onWorldTabChange: (tab: WorldPackStudioTab) => void;
  presetTab: PresetStudioTab;
  onPresetTabChange: (tab: PresetStudioTab) => void;
  registerDirtyGuard?: (fn: (() => string | null) | null) => void;
  isMobile?: boolean;
  onMobileSubViewChange?: (active: boolean) => void;
  // WorldPackStudio props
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
  // PresetsRulesWorkspace props
  presets: PresetDocument[];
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
  presetTab,
  onPresetTabChange,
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
  const [ruleTierIntent, setRuleTierIntent] = useState<{ tier: 'global' | 'preset' | 'worldpack'; nonce: number }>({
    tier: 'global',
    nonce: 0,
  });

  const registerChildDirty = useCallback((fn: (() => string | null) | null) => {
    childDirtyRef.current = fn;
  }, []);

  useEffect(() => {
    registerDirtyGuard?.(() => childDirtyRef.current?.() ?? null);
    return () => registerDirtyGuard?.(null);
  }, [registerDirtyGuard]);

  const handleSwitchSection = async (next: StudioSection) => {
    if (next === section) return;
    const dirtyLabel = childDirtyRef.current?.();
    if (dirtyLabel) {
      const confirmed = await confirm({
        title: '放弃未保存修改？',
        description: `当前「${dirtyLabel}」有未保存修改，确认放弃并切换工坊分区？`,
        confirmText: '放弃并切换',
        tone: 'danger',
      });
      if (!confirmed) return;
    }
    onSectionChange(next);
  };

  const headerLeading = (
    <div
      className="df-segmented shrink-0 text-xs"
      role="tablist"
      aria-label="创作工坊分区"
    >
      <button
        type="button"
        role="tab"
        aria-selected={section === 'world'}
        data-active={section === 'world' ? 'true' : 'false'}
        onClick={() => handleSwitchSection('world')}
        className="df-segmented-item h-7 px-2.5 font-medium sm:px-3"
        style={{
          color: section === 'world' ? 'var(--accent-primary)' : 'var(--text-muted)',
        }}
      >
        <Compass className="h-3.5 w-3.5 shrink-0" />
        <span>作品</span>
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={section === 'presets'}
        data-active={section === 'presets' ? 'true' : 'false'}
        onClick={() => handleSwitchSection('presets')}
        className="df-segmented-item h-7 px-2.5 font-medium sm:px-3"
        style={{
          color: section === 'presets' ? 'var(--accent-primary)' : 'var(--text-muted)',
        }}
      >
        <Sliders className="h-3.5 w-3.5 shrink-0" />
        <span>写作预设</span>
      </button>
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {section === 'world' ? (
        <WorldPackStudio
          headerLeading={headerLeading}
          activeTab={worldTab}
          onTabChange={onWorldTabChange}
          registerDirtyCheck={registerChildDirty}
          isMobile={isMobile}
          onMobileSubViewChange={onMobileSubViewChange}
          worldpacks={worldpacks}
          saves={saves}
          preferredWorldPackId={preferredWorldPackId}
          preferredNonce={preferredNonce}
          onSelectedWorldPackChange={onSelectedWorldPackChange}
          activeWorldPackId={activeWorldPackId}
          activeSaveId={activeSaveId}
          liveState={liveState}
          resolvedTheme={resolvedTheme}
          colorMode={colorMode}
          globalTextRules={globalTextRules}
          onWorldPackChanged={onWorldPackChanged}
          onNotice={onNotice}
          onToast={onToast}
          onOpenTextRules={async () => {
            const dirtyLabel = childDirtyRef.current?.();
            if (dirtyLabel) {
              const confirmed = await confirm({
                title: '放弃未保存修改？',
                description: `当前「${dirtyLabel}」有未保存修改，确认放弃并前往正文排版与净化？`,
                confirmText: '放弃并前往',
                tone: 'danger',
              });
              if (!confirmed) return;
            }
            setRuleTierIntent((prev) => ({ tier: 'worldpack', nonce: prev.nonce + 1 }));
            onPresetTabChange('rules');
            onSectionChange('presets');
          }}
        />
      ) : (
        <PresetsRulesWorkspace
          headerLeading={headerLeading}
          activeTab={presetTab}
          onTabChange={onPresetTabChange}
          registerDirtyCheck={registerChildDirty}
          isMobile={isMobile}
          onMobileSubViewChange={onMobileSubViewChange}
          presets={presets}
          preferredPresetId={preferredPresetId}
          onSelectedPresetChange={onSelectedPresetChange}
          activePresetId={activePresetId}
          hasActiveSave={hasActiveSave}
          activeSaveTitle={activeSaveTitle}
          worldpacks={worldpacks}
          preferredWorldPackId={preferredWorldPackId || activeWorldPackId || null}
          preferredRuleTier={ruleTierIntent.tier}
          preferredRuleTierNonce={ruleTierIntent.nonce}
          globalTextRules={globalTextRules}
          colorMode={colorMode}
          onPresetsRefresh={onPresetsRefresh}
          onSelectSavePreset={onSelectSavePreset}
          onGlobalTextRulesSaved={onGlobalTextRulesSaved}
          onWorldPackChanged={onWorldPackChanged}
          onNotice={onNotice}
          onToast={onToast}
        />
      )}
      {confirmDialog}
    </div>
  );
};
