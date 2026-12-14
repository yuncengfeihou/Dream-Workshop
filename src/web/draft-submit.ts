import type { ActionIntent } from '../shared/types.js';
import type { SaveUiStateRecord, UiStateDocument } from '../shared/ui-state.js';

export type TurnSubmitSource = 'ui' | 'widget_action' | 'widget_skill' | 'regenerate';

export interface TurnSubmissionIdentity {
  source: TurnSubmitSource;
  saveId: string;
  submitId: string;
  draftVersion: number;
  clearDraft: boolean;
}

export function applyPersistentDirectorPrefs(
  intent: ActionIntent,
  saveId: string,
  doc: UiStateDocument | null,
): ActionIntent {
  const prefs = doc?.saveDirectorPrefs?.[saveId];
  return {
    ...intent,
    ...(intent.directorIntensity === undefined && prefs?.intensity !== undefined
      ? { directorIntensity: prefs.intensity }
      : {}),
    ...(intent.pinnedDirectorNote === undefined && prefs?.pinnedNote !== undefined
      ? { pinnedDirectorNote: prefs.pinnedNote }
      : {}),
  };
}

export function buildWidgetDirectIntent(
  intent: ActionIntent,
  saveId: string,
  doc: UiStateDocument | null,
): ActionIntent {
  const ownPayload: ActionIntent = {
    text: intent.text,
    ...(intent.directorMode !== undefined ? { directorMode: intent.directorMode } : {}),
    ...(intent.directorNote !== undefined ? { directorNote: intent.directorNote } : {}),
    ...(intent.pinnedDirectorNote !== undefined ? { pinnedDirectorNote: intent.pinnedDirectorNote } : {}),
    ...(intent.directorIntensity !== undefined ? { directorIntensity: intent.directorIntensity } : {}),
    ...(intent.explicitSkill !== undefined ? { explicitSkill: intent.explicitSkill } : {}),
    ...(intent.extensionContexts !== undefined ? { extensionContexts: intent.extensionContexts } : {}),
    ...(intent.extensionBadges !== undefined ? { extensionBadges: intent.extensionBadges } : {}),
    ...(intent.stagedStateEvents !== undefined ? { stagedStateEvents: intent.stagedStateEvents } : {}),
  };
  return applyPersistentDirectorPrefs(ownPayload, saveId, doc);
}

export function buildWidgetSkillIntent(params: {
  text: string;
  directorMode?: ActionIntent['directorMode'];
  directorNote?: string;
  explicitSkill: NonNullable<ActionIntent['explicitSkill']>;
}, saveId: string, doc: UiStateDocument | null): ActionIntent {
  return buildWidgetDirectIntent({
    text: params.text,
    directorMode: params.directorMode,
    directorNote: params.directorNote,
    explicitSkill: params.explicitSkill,
  }, saveId, doc);
}

export function shouldConsumeSubmittedDraft(
  submission: TurnSubmissionIdentity,
  currentSaveId: string | null,
  currentDraftVersion: number,
): boolean {
  if (submission.saveId !== currentSaveId || !submission.clearDraft) return false;
  if (submission.source === 'regenerate') return true;
  return submission.draftVersion === currentDraftVersion;
}

export function resolveUiStateAfterSubmission(params: {
  base: SaveUiStateRecord;
  current: SaveUiStateRecord | null | undefined;
  submission: TurnSubmissionIdentity;
  currentSaveId: string | null;
  currentDraftVersion: number;
  turnId: string;
  timelineRevision: number;
  updatedAt: number;
}): { uiState: SaveUiStateRecord; clearLocal: boolean } {
  const clearLocal = shouldConsumeSubmittedDraft(
    params.submission,
    params.currentSaveId,
    params.currentDraftVersion,
  );
  const current = params.current ?? params.base;
  return {
    clearLocal,
    uiState: {
      ...params.base,
      readingTurnId: params.turnId,
      readingOffset: 0,
      readingAtBottom: true,
      draftText: clearLocal ? '' : current.draftText,
      draftDirectorNote: clearLocal ? '' : current.draftDirectorNote,
      timelineRevision: params.timelineRevision,
      updatedAt: params.updatedAt,
    },
  };
}
