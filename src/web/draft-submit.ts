import type { ActionIntent } from '../shared/types.js';
import type { SaveUiStateRecord, UiStateDocument } from '../shared/ui-state.js';
import type { ExtensionSource } from '../shared/plugin-types.js';

export type TurnSubmitSource = 'ui' | 'widget_action' | 'widget_skill' | 'plugin_action' | 'regenerate';

/** 暂存载荷隔离槽键：`${source}:${extensionId}`，微件与应用插件同名时互不覆盖。 */
export function stagedPayloadSlotKey(payload: {
  source?: ExtensionSource;
  extensionId: string;
}): string {
  return `${payload.source || 'worldpack_widget'}:${payload.extensionId}`;
}

/**
 * 禁用/删除/熔断插件时仅清理该插件的未发暂存胶囊；
 * 绝不误删同名世界包微件或其它插件的暂存载荷。
 */
export function filterEnabledPluginStagedPayloads<T extends { source?: ExtensionSource; extensionId: string }>(
  payloads: Record<string, T>,
  enabledPluginIds: Set<string>,
): Record<string, T> {
  let changed = false;
  const next: Record<string, T> = {};
  for (const [key, slot] of Object.entries(payloads)) {
    if (
      (slot.source || 'worldpack_widget') === 'application_plugin' &&
      !enabledPluginIds.has(slot.extensionId)
    ) {
      changed = true;
      continue;
    }
    next[key] = slot;
  }
  return changed ? next : payloads;
}

export interface PluginDirectIntentInput {
  text: string;
  directorMode?: ActionIntent['directorMode'];
  directorNote?: string;
  pinnedDirectorNote?: string;
  directorIntensity?: ActionIntent['directorIntensity'];
  explicitSkill?: ActionIntent['explicitSkill'];
  extensionContext?: string | { title?: string; content: string } | null;
  extensionBadge?:
    | string
    | { text: string; tone?: 'neutral' | 'success' | 'warn' | 'danger'; spoiler?: boolean }
    | null;
  extensionContexts?: ActionIntent['extensionContexts'];
  extensionBadges?: ActionIntent['extensionBadges'];
  pluginStateOps?: Array<{
    stateKey: string;
    op: 'set' | 'remove';
    value?: unknown;
    promptText?: string;
    expiresAfterTurnIndex?: number | null;
  }>;
}

/** 将前端插件 SDK 的直发入参转换为带真实 pluginId 与 source=application_plugin 的 ActionIntent。 */
export function buildPluginIntentFromSdkInput(pluginId: string, input: PluginDirectIntentInput): ActionIntent {
  const extensionContexts: NonNullable<ActionIntent['extensionContexts']> = [];
  if (input.extensionContexts) {
    for (const item of input.extensionContexts) {
      if (!item || !item.content?.trim()) continue;
      extensionContexts.push({
        extensionId: pluginId,
        ...(item.title ? { title: item.title } : {}),
        content: item.content,
        source: 'application_plugin',
      });
    }
  }
  if (input.extensionContext) {
    const raw = input.extensionContext;
    const content = typeof raw === 'string' ? raw.trim() : raw?.content?.trim();
    if (content) {
      extensionContexts.push({
        extensionId: pluginId,
        ...(typeof raw !== 'string' && raw?.title?.trim() ? { title: raw.title.trim() } : {}),
        content,
        source: 'application_plugin',
      });
    }
  }
  const extensionBadges: NonNullable<ActionIntent['extensionBadges']> = [];
  if (input.extensionBadges) {
    for (const badge of input.extensionBadges) {
      if (!badge || !badge.text?.trim()) continue;
      extensionBadges.push({
        extensionId: pluginId,
        text: badge.text,
        ...(badge.tone ? { tone: badge.tone } : {}),
        ...(badge.spoiler ? { spoiler: true } : {}),
        source: 'application_plugin',
      });
    }
  }
  if (input.extensionBadge) {
    const raw = input.extensionBadge;
    const text = typeof raw === 'string' ? raw.trim() : raw?.text?.trim();
    if (text) {
      extensionBadges.push({
        extensionId: pluginId,
        text,
        ...(typeof raw !== 'string' && raw?.tone ? { tone: raw.tone } : {}),
        ...(typeof raw !== 'string' && raw?.spoiler ? { spoiler: true } : {}),
        source: 'application_plugin',
      });
    }
  }
  const pluginStateOps = (input.pluginStateOps || []).slice(0, 20).map((op) => ({
    pluginId,
    stateKey: op.stateKey,
    op: op.op,
    ...(op.op === 'set' && op.value !== undefined ? { value: op.value } : {}),
    ...(op.op === 'set' && op.promptText !== undefined ? { promptText: op.promptText } : {}),
    expiresAfterTurnIndex: op.op === 'set' ? (op.expiresAfterTurnIndex ?? null) : null,
  }));
  return {
    text: input.text,
    ...(input.directorMode !== undefined ? { directorMode: input.directorMode } : {}),
    ...(input.directorNote !== undefined ? { directorNote: input.directorNote } : {}),
    ...(input.pinnedDirectorNote !== undefined ? { pinnedDirectorNote: input.pinnedDirectorNote } : {}),
    ...(input.directorIntensity !== undefined ? { directorIntensity: input.directorIntensity } : {}),
    ...(input.explicitSkill !== undefined ? { explicitSkill: input.explicitSkill } : {}),
    ...(extensionContexts.length > 0 ? { extensionContexts } : {}),
    ...(extensionBadges.length > 0 ? { extensionBadges } : {}),
    ...(pluginStateOps.length > 0 ? { pluginStateOps } : {}),
  };
}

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
  const widgetContexts = (intent.extensionContexts || []).filter(
    (item) => (item.source ?? 'worldpack_widget') === 'worldpack_widget',
  );
  const widgetBadges = (intent.extensionBadges || []).filter(
    (item) => (item.source ?? 'worldpack_widget') === 'worldpack_widget',
  );
  const ownPayload: ActionIntent = {
    text: intent.text,
    ...(intent.directorMode !== undefined ? { directorMode: intent.directorMode } : {}),
    ...(intent.directorNote !== undefined ? { directorNote: intent.directorNote } : {}),
    ...(intent.pinnedDirectorNote !== undefined ? { pinnedDirectorNote: intent.pinnedDirectorNote } : {}),
    ...(intent.directorIntensity !== undefined ? { directorIntensity: intent.directorIntensity } : {}),
    ...(intent.explicitSkill !== undefined ? { explicitSkill: intent.explicitSkill } : {}),
    ...(widgetContexts.length > 0 ? { extensionContexts: widgetContexts } : {}),
    ...(widgetBadges.length > 0 ? { extensionBadges: widgetBadges } : {}),
    ...(intent.stagedStateEvents !== undefined ? { stagedStateEvents: intent.stagedStateEvents } : {}),
  };
  return applyPersistentDirectorPrefs(ownPayload, saveId, doc);
}

/**
 * 应用插件专用直发入口：仅保留 source === 'application_plugin' 且真实 pluginId 匹配的
 * 上下文/徽章/pluginStateOps，绝不吞并或串入同名世界包微件或其它插件的暂存载荷。
 */
export function buildPluginDirectIntent(
  intent: ActionIntent,
  pluginId: string,
  saveId: string,
  doc: UiStateDocument | null,
): ActionIntent {
  const pluginContexts = (intent.extensionContexts || [])
    .filter(
      (item) =>
        item &&
        item.extensionId === pluginId &&
        item.source === 'application_plugin',
    )
    .map((item) => ({ ...item, extensionId: pluginId, source: 'application_plugin' as const }));
  const pluginBadges = (intent.extensionBadges || [])
    .filter(
      (item) =>
        item &&
        item.extensionId === pluginId &&
        item.source === 'application_plugin',
    )
    .map((item) => ({ ...item, extensionId: pluginId, source: 'application_plugin' as const }));
  const pluginStateOps = (intent.pluginStateOps || [])
    .filter((op) => op && op.pluginId === pluginId)
    .slice(0, 20);
  const ownPayload: ActionIntent = {
    text: intent.text,
    ...(intent.directorMode !== undefined ? { directorMode: intent.directorMode } : {}),
    ...(intent.directorNote !== undefined ? { directorNote: intent.directorNote } : {}),
    ...(intent.pinnedDirectorNote !== undefined ? { pinnedDirectorNote: intent.pinnedDirectorNote } : {}),
    ...(intent.directorIntensity !== undefined ? { directorIntensity: intent.directorIntensity } : {}),
    ...(intent.explicitSkill !== undefined ? { explicitSkill: intent.explicitSkill } : {}),
    ...(pluginContexts.length > 0 ? { extensionContexts: pluginContexts } : {}),
    ...(pluginBadges.length > 0 ? { extensionBadges: pluginBadges } : {}),
    ...(pluginStateOps.length > 0 ? { pluginStateOps } : {}),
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
