import React from 'react';
import { Compass, Sliders } from 'lucide-react';
import type { ResolvedUiTheme } from '../../shared/themes.js';
import type {
  LiveWorldState,
  PipelineNotice,
  PresetDocument,
  TextTransformRule,
  UiColorMode,
  WorldPackMeta,
} from '../../shared/types.js';
import type { SaveListItem, WorldPackListItem } from '../api.js';
import { PresetsRulesWorkspace } from './PresetsRulesWorkspace.js';
import { WorldPackStudio } from './WorldPackStudio.js';

export type StudioSection = 'world' | 'presets';

interface Props {
  section: StudioSection;
  onSectionChange: (sec: StudioSection) => void;
  isMobile?: boolean;
  // WorldPackStudio props
  worldpacks: WorldPackListItem[];
  saves?: SaveListItem[];
  preferredWorldPackId?: string | null;
  preferredNonce?: number;
  activeWorldPackId?: string;
  activeSaveId?: string;
  liveState?: LiveWorldState;
  resolvedTheme: ResolvedUiTheme;
  colorMode: UiColorMode;
  onWorldPackChanged: () => Promise<void>;
  // PresetsRulesWorkspace props
  presets: PresetDocument[];
  activePresetId: string;
  worldPackMeta?: WorldPackMeta;
  globalTextRules: TextTransformRule[];
  onPresetsRefresh: () => Promise<void>;
  onSelectSavePreset: (presetId: string) => Promise<void>;
  onGlobalTextRulesSaved: (rules: TextTransformRule[]) => void;
  onNotice?: (notice: PipelineNotice) => void;
}

export const StudioWorkspace: React.FC<Props> = ({
  section,
  onSectionChange,
  isMobile = false,
  worldpacks,
  saves = [],
  preferredWorldPackId,
  preferredNonce,
  activeWorldPackId,
  activeSaveId,
  liveState,
  resolvedTheme,
  colorMode,
  onWorldPackChanged,
  presets,
  activePresetId,
  worldPackMeta,
  globalTextRules,
  onPresetsRefresh,
  onSelectSavePreset,
  onGlobalTextRulesSaved,
  onNotice,
}) => {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* 极简统一切换栏 */}
      <div
        className="df-glass flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2 sm:px-5 sm:py-2.5"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        {!isMobile && (
          <div className="flex items-center gap-2.5">
            <span
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
              style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
            >
              <Compass className="h-3.5 w-3.5" />
            </span>
            <h1 className="text-sm font-semibold" style={{ color: 'var(--text-main)' }}>
              创作工坊
            </h1>
          </div>
        )}

        <div className={`df-segmented text-xs ${isMobile ? 'w-full' : ''}`}>
          <button
            type="button"
            data-active={section === 'world' ? 'true' : 'false'}
            onClick={() => onSectionChange('world')}
            className={`df-segmented-item h-7 px-3 font-medium ${isMobile ? 'flex-1' : ''}`}
            style={{
              color: section === 'world' ? 'var(--accent-primary)' : 'var(--text-muted)',
            }}
          >
            <Compass className="h-3.5 w-3.5 shrink-0" />
            <span>世界设定</span>
          </button>
          <button
            type="button"
            data-active={section === 'presets' ? 'true' : 'false'}
            onClick={() => onSectionChange('presets')}
            className={`df-segmented-item h-7 px-3 font-medium ${isMobile ? 'flex-1' : ''}`}
            style={{
              color: section === 'presets' ? 'var(--accent-primary)' : 'var(--text-muted)',
            }}
          >
            <Sliders className="h-3.5 w-3.5 shrink-0" />
            <span>写作预设</span>
          </button>
        </div>
      </div>

      {section === 'world' ? (
        <WorldPackStudio
          isMobile={isMobile}
          worldpacks={worldpacks}
          saves={saves}
          preferredWorldPackId={preferredWorldPackId}
          preferredNonce={preferredNonce}
          activeWorldPackId={activeWorldPackId}
          activeSaveId={activeSaveId}
          liveState={liveState}
          resolvedTheme={resolvedTheme}
          colorMode={colorMode}
          onWorldPackChanged={onWorldPackChanged}
          onNotice={onNotice}
        />
      ) : (
        <PresetsRulesWorkspace
          isMobile={isMobile}
          presets={presets}
          activePresetId={activePresetId}
          worldPackMeta={worldPackMeta}
          globalTextRules={globalTextRules}
          colorMode={colorMode}
          onPresetsRefresh={onPresetsRefresh}
          onSelectSavePreset={onSelectSavePreset}
          onGlobalTextRulesSaved={onGlobalTextRulesSaved}
          onWorldPackChanged={onWorldPackChanged}
          onNotice={onNotice}
        />
      )}
    </div>
  );
};
