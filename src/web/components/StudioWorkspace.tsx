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

export type StudioSection = 'world' | 'presets';
export type { WorldPackStudioTab, PresetStudioTab };

interface Props {
  section: StudioSection;
  onSectionChange: (sec: StudioSection) => void;
  worldTab: WorldPackStudioTab;
  onWorldTabChange: (tab: WorldPackStudioTab) => void;
  presetTab: PresetStudioTab;
  onPresetTabChange: (tab: PresetStudioTab) => void;
  registerDirtyGuard?: (fn: (() => boolean) | null) => void;
  isMobile?: boolean;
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
  const childDirtyRef = useRef<(() => boolean) | null>(null);
  const [ruleTierIntent, setRuleTierIntent] = useState<{ tier: 'global' | 'preset' | 'worldpack'; nonce: number }>({
    tier: 'global',
    nonce: 0,
  });

  const registerChildDirty = useCallback((fn: (() => boolean) | null) => {
    childDirtyRef.current = fn;
  }, []);

  useEffect(() => {
    registerDirtyGuard?.(() => Boolean(childDirtyRef.current?.()));
    return () => registerDirtyGuard?.(null);
  }, [registerDirtyGuard]);

  const handleSwitchSection = (next: StudioSection) => {
    if (next === section) return;
    if (childDirtyRef.current?.()) {
      if (!window.confirm('当前工坊分区存在未保存的编辑草稿，确认放弃并切换？')) return;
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
        <span>世界包</span>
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
          onOpenTextRules={() => {
            if (childDirtyRef.current?.() && !window.confirm('当前工坊存在未保存草稿，确认放弃并前往正文规则？')) {
              return;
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
    </div>
  );
};
