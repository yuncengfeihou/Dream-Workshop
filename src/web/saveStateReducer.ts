import type {
  DirectiveEvaluationDetail,
  LiveWorldState,
  SaveMeta,
  StoredDomainEvent,
  TurnRecord,
} from '../shared/types.js';
import type { SaveUiStateRecord } from '../shared/ui-state.js';
import type { ProjectedPluginState, TurnAttachmentRecord } from '../shared/plugin-types.js';
import type { SaveDetailPayload, SaveTurnsPagePayload } from './api.js';

export type ActiveSaveMergeAction =
  | { type: 'CLEAR' }
  | {
      type: 'REPLACE_DETAIL';
      detail: SaveDetailPayload;
      force?: boolean;
      preserveWindow?: boolean;
    }
  | { type: 'MERGE_PAGE_BEFORE'; saveId: string; page: SaveTurnsPagePayload }
  | { type: 'MERGE_PAGE_AFTER'; saveId: string; page: SaveTurnsPagePayload }
  | { type: 'REPLACE_PAGE_WINDOW'; saveId: string; page: SaveTurnsPagePayload }
  | {
      type: 'APPLY_PROSE_DONE';
      saveId: string;
      turn: TurnRecord;
      isReplace?: boolean;
      removedTurnIds?: string[];
      state?: LiveWorldState;
      directiveEvaluations?: DirectiveEvaluationDetail[];
      activeModuleIds?: string[];
      uiState?: SaveUiStateRecord;
      timelineRevision?: number;
      contentRevision?: number;
      attachmentRevision?: number;
      pluginStates?: ProjectedPluginState[];
    }
  | {
      type: 'APPLY_TURN_UPDATE';
      saveId: string;
      turn: TurnRecord;
      expectedProseVersion?: number;
      contentRevision?: number;
    }
  | {
      type: 'APPLY_TURN_RESYNC';
      saveId: string;
      turn: TurnRecord;
      events: StoredDomainEvent[];
      state: LiveWorldState;
      expectedProseVersion?: number;
      contentRevision?: number;
    }
  | {
      type: 'TOGGLE_EVENT';
      saveId: string;
      eventId: string;
      enabled: boolean;
      state: LiveWorldState;
      contentRevision?: number;
    }
  | {
      type: 'PATCH_META';
      saveId: string;
      meta: SaveMeta;
    }
  | {
      type: 'PATCH_META_FIELDS';
      saveId: string;
      patch: Partial<SaveMeta>;
      resolvedPresetId?: string | null;
      presetFallback?: SaveDetailPayload['presetFallback'] | null;
    }
  | {
      type: 'PATCH_UI_STATE';
      saveId: string;
      uiState: SaveUiStateRecord;
    }
  | {
      type: 'APPLY_ATTACHMENTS';
      saveId: string;
      attachments?: TurnAttachmentRecord[];
      pluginStates?: ProjectedPluginState[];
      attachmentRevision?: number;
    }
  | {
      type: 'APPLY_ATTACHMENT_UPSERT';
      saveId: string;
      attachment: TurnAttachmentRecord;
      attachmentRevision?: number;
    }
  | {
      type: 'REMOVE_ATTACHMENT';
      saveId: string;
      attachmentId: string;
      attachmentRevision?: number;
    }
  | {
      type: 'REPLACE_PLUGIN_STATES';
      saveId: string;
      pluginStates: ProjectedPluginState[];
    }
  | {
      type: 'PATCH_ATTACHMENT_REVISION';
      saveId: string;
      attachmentRevision: number;
    };

function sortAndDedupTurns(turns: TurnRecord[]): TurnRecord[] {
  const byId = new Map<string, TurnRecord>();
  for (const t of turns) {
    byId.set(t.id, t);
  }
  return Array.from(byId.values()).sort((a, b) => a.turnIndex - b.turnIndex);
}

/**
 * DreamForge v0.6 前端单调 Revision 存档状态合入网关（闸门 4）：
 * 全部写入 `activeSave` 的路径（全量刷新、上下分页、跳章、SSE prose_done、原地编辑、切开篇）
 * 统一经此纯函数仲裁，强制守卫 saveId 与 timelineRevision / contentRevision 单调递增，杜绝慢请求覆盖新时间线。
 */
export function reduceActiveSave(
  current: SaveDetailPayload | null,
  action: ActiveSaveMergeAction,
): SaveDetailPayload | null {
  switch (action.type) {
    case 'CLEAR':
      return null;

    case 'REPLACE_DETAIL': {
      const next = action.detail;
      if (!action.force && current && current.meta.id === next.meta.id) {
        if (next.meta.timelineRevision < current.meta.timelineRevision) {
          return current;
        }
        if (
          next.meta.timelineRevision === current.meta.timelineRevision &&
          next.meta.contentRevision < current.meta.contentRevision
        ) {
          return current;
        }
        if (
          next.meta.timelineRevision === current.meta.timelineRevision &&
          next.meta.contentRevision === current.meta.contentRevision &&
          (next.meta.attachmentRevision ?? 0) < (current.meta.attachmentRevision ?? 0)
        ) {
          return current;
        }
        if (
          action.preserveWindow &&
          current.meta.timelineRevision === next.meta.timelineRevision &&
          current.hasMoreAfter &&
          current.newestLoadedTurnIndex < next.oldestLoadedTurnIndex
        ) {
          return {
            ...next,
            turns: current.turns,
            eventsByTurn: current.eventsByTurn,
            hasMoreBefore: current.hasMoreBefore,
            hasMoreAfter: current.hasMoreAfter,
            oldestLoadedTurnIndex: current.oldestLoadedTurnIndex,
            newestLoadedTurnIndex: current.newestLoadedTurnIndex,
          };
        }
        if (
          action.preserveWindow &&
          current.meta.timelineRevision === next.meta.timelineRevision &&
          current.oldestLoadedTurnIndex < next.oldestLoadedTurnIndex &&
          next.turns.length > 0
        ) {
          const detailIds = new Set(next.turns.map((t) => t.id));
          const olderTurns = current.turns.filter(
            (t) => t.turnIndex < next.oldestLoadedTurnIndex && !detailIds.has(t.id),
          );
          if (
            olderTurns.length > 0 &&
            olderTurns[olderTurns.length - 1].id === next.turns[0].parentId
          ) {
            return {
              ...next,
              turns: [...olderTurns, ...next.turns],
              eventsByTurn: { ...current.eventsByTurn, ...next.eventsByTurn },
              hasMoreBefore: current.hasMoreBefore,
              oldestLoadedTurnIndex: olderTurns[0].turnIndex,
            };
          }
        }
      }
      return next;
    }

    case 'MERGE_PAGE_BEFORE': {
      if (!current || current.meta.id !== action.saveId) return current;
      const { page } = action;
      if (page.timelineRevision !== current.meta.timelineRevision) {
        return current;
      }
      const existingIds = new Set(current.turns.map((t) => t.id));
      const prepended = page.turns.filter((t) => !existingIds.has(t.id));
      const mergedTurns = prepended.length > 0 ? sortAndDedupTurns([...prepended, ...current.turns]) : current.turns;
      return {
        ...current,
        meta: {
          ...current.meta,
          contentRevision: Math.max(current.meta.contentRevision, page.contentRevision),
        },
        turns: mergedTurns,
        eventsByTurn: { ...page.eventsByTurn, ...current.eventsByTurn },
        totalTurns: page.totalTurns,
        hasMoreBefore: page.hasMoreBefore,
        oldestLoadedTurnIndex:
          mergedTurns.length > 0 ? mergedTurns[0].turnIndex : page.oldestLoadedTurnIndex,
      };
    }

    case 'MERGE_PAGE_AFTER': {
      if (!current || current.meta.id !== action.saveId) return current;
      const { page } = action;
      if (page.timelineRevision !== current.meta.timelineRevision) {
        return current;
      }
      const existingIds = new Set(current.turns.map((t) => t.id));
      const appended = page.turns.filter((t) => !existingIds.has(t.id));
      const mergedTurns = appended.length > 0 ? sortAndDedupTurns([...current.turns, ...appended]) : current.turns;
      return {
        ...current,
        meta: {
          ...current.meta,
          contentRevision: Math.max(current.meta.contentRevision, page.contentRevision),
        },
        turns: mergedTurns,
        eventsByTurn: { ...current.eventsByTurn, ...page.eventsByTurn },
        totalTurns: page.totalTurns,
        hasMoreAfter: page.hasMoreAfter,
        newestLoadedTurnIndex:
          mergedTurns.length > 0
            ? mergedTurns[mergedTurns.length - 1].turnIndex
            : page.newestLoadedTurnIndex,
      };
    }

    case 'REPLACE_PAGE_WINDOW': {
      if (!current || current.meta.id !== action.saveId) return current;
      const { page } = action;
      if (page.timelineRevision !== current.meta.timelineRevision) {
        return current;
      }
      return {
        ...current,
        meta: {
          ...current.meta,
          contentRevision: Math.max(current.meta.contentRevision, page.contentRevision),
        },
        turns: page.turns,
        eventsByTurn: page.eventsByTurn,
        totalTurns: page.totalTurns,
        hasMoreBefore: page.hasMoreBefore,
        hasMoreAfter: page.hasMoreAfter,
        oldestLoadedTurnIndex: page.oldestLoadedTurnIndex,
        newestLoadedTurnIndex: page.newestLoadedTurnIndex,
      };
    }

    case 'APPLY_PROSE_DONE': {
      if (!current || current.meta.id !== action.saveId) return current;
      const incomingTlRev = action.timelineRevision ?? current.meta.timelineRevision + 1;
      if (incomingTlRev < current.meta.timelineRevision) {
        return current;
      }
      const incomingContentRev = action.contentRevision ?? current.meta.contentRevision + 1;
      const removedSet = new Set(action.removedTurnIds || []);
      const baseTurns = action.isReplace
        ? current.turns.filter((t) => t.turnIndex < action.turn.turnIndex && !removedSet.has(t.id))
        : current.turns;
      const filteredTurns = baseTurns.filter(
        (t) => t.id !== action.turn.id && t.turnIndex !== action.turn.turnIndex,
      );
      const nextTurns = sortAndDedupTurns([...filteredTurns, action.turn]);
      const nextEventsByTurn: SaveDetailPayload['eventsByTurn'] = {};
      for (const t of nextTurns) {
        nextEventsByTurn[t.id] = current.eventsByTurn[t.id] || [];
      }
      return {
        ...current,
        meta: {
          ...current.meta,
          headTurnId: action.turn.id,
          timelineRevision: Math.max(current.meta.timelineRevision, incomingTlRev),
          contentRevision: Math.max(current.meta.contentRevision, incomingContentRev),
          attachmentRevision: Math.max(
            current.meta.attachmentRevision ?? 0,
            action.attachmentRevision ?? current.meta.attachmentRevision ?? 0,
          ),
          updatedAt: action.turn.createdAt,
        },
        turns: nextTurns,
        eventsByTurn: nextEventsByTurn,
        l2Volumes: action.isReplace
          ? current.l2Volumes.filter((v) => v.toTurnIndex < action.turn.turnIndex)
          : current.l2Volumes,
        recentFloorMemories: action.isReplace
          ? current.recentFloorMemories.filter(
              (m) => m.turnIndex < action.turn.turnIndex && !removedSet.has(m.turnId),
            )
          : current.recentFloorMemories,
        degradedMemoryTurnIds: action.isReplace
          ? (current.degradedMemoryTurnIds || []).filter((id) => !removedSet.has(id))
          : current.degradedMemoryTurnIds,
        attachments: action.isReplace && current.attachments
          ? current.attachments.filter((att) => !removedSet.has(att.turnId))
          : current.attachments,
        pluginStates:
          action.pluginStates !== undefined
            ? action.pluginStates
            : action.isReplace && current.pluginStates
              ? current.pluginStates.filter((state) => !removedSet.has(state.sourceTurnId))
              : current.pluginStates,
        ...(action.isReplace && current.tree
          ? {
              tree: current.tree.filter(
                (n) => n.turnIndex < action.turn.turnIndex && !removedSet.has(n.id),
              ),
            }
          : {}),
        totalTurns: action.isReplace
          ? action.turn.turnIndex
          : Math.max(current.totalTurns, action.turn.turnIndex),
        newestLoadedTurnIndex:
          nextTurns.length > 0 ? nextTurns[nextTurns.length - 1].turnIndex : action.turn.turnIndex,
        hasMoreAfter: action.isReplace ? false : current.hasMoreAfter,
        state: action.state ?? current.state,
        ...(action.directiveEvaluations !== undefined
          ? { directiveEvaluations: action.directiveEvaluations }
          : {}),
        ...(action.activeModuleIds !== undefined
          ? { activeModuleIds: action.activeModuleIds }
          : {}),
        uiState: action.uiState ?? current.uiState,
      };
    }

    case 'APPLY_TURN_UPDATE': {
      if (!current || current.meta.id !== action.saveId) return current;
      const currentTurn = current.turns.find((turn) => turn.id === action.turn.id);
      if (!currentTurn) return current;
      if (
        action.expectedProseVersion !== undefined &&
        currentTurn.proseVersion !== action.expectedProseVersion
      ) {
        return current;
      }
      const nextTurns = current.turns.map((t) => (t.id === action.turn.id ? action.turn : t));
      const nextAttachments = current.attachments
        ? current.attachments.map((att) =>
            att.turnId === action.turn.id && att.invalidationPolicy === 'prose_bound'
              ? { ...att, stale: action.turn.proseVersion !== att.turnProseVersion }
              : att,
          )
        : current.attachments;
      return {
        ...current,
        meta: {
          ...current.meta,
          contentRevision:
            action.contentRevision !== undefined
              ? Math.max(current.meta.contentRevision, action.contentRevision)
              : current.meta.contentRevision + 1,
        },
        turns: nextTurns,
        ...(nextAttachments !== undefined ? { attachments: nextAttachments } : {}),
      };
    }

    case 'APPLY_TURN_RESYNC': {
      if (!current || current.meta.id !== action.saveId) return current;
      if (action.contentRevision !== undefined && action.contentRevision < current.meta.contentRevision) {
        return current;
      }
      const currentTurn = current.turns.find((turn) => turn.id === action.turn.id);
      if (!currentTurn || currentTurn.id !== action.turn.id) return current;
      if (
        action.expectedProseVersion !== undefined &&
        currentTurn.proseVersion !== action.expectedProseVersion
      ) {
        return current;
      }
      const nextTurns = current.turns.map((t) => (t.id === action.turn.id ? action.turn : t));
      const nextAttachments = current.attachments
        ? current.attachments.map((att) =>
            att.turnId === action.turn.id && att.invalidationPolicy === 'prose_bound'
              ? { ...att, stale: action.turn.proseVersion !== att.turnProseVersion }
              : att,
          )
        : current.attachments;
      return {
        ...current,
        meta: {
          ...current.meta,
          contentRevision:
            action.contentRevision !== undefined
              ? Math.max(current.meta.contentRevision, action.contentRevision)
              : current.meta.contentRevision + 1,
        },
        turns: nextTurns,
        eventsByTurn: {
          ...current.eventsByTurn,
          [action.turn.id]: action.events,
        },
        state: action.state,
        ...(nextAttachments !== undefined ? { attachments: nextAttachments } : {}),
      };
    }

    case 'TOGGLE_EVENT': {
      if (!current || current.meta.id !== action.saveId) return current;
      const nextEventsByTurn: Record<string, StoredDomainEvent[]> = { ...current.eventsByTurn };
      for (const tid of Object.keys(nextEventsByTurn)) {
        nextEventsByTurn[tid] = nextEventsByTurn[tid].map((e) =>
          e.id === action.eventId ? { ...e, enabled: action.enabled } : e,
        );
      }
      return {
        ...current,
        meta: {
          ...current.meta,
          contentRevision:
            action.contentRevision !== undefined
              ? Math.max(current.meta.contentRevision, action.contentRevision)
              : current.meta.contentRevision + 1,
        },
        eventsByTurn: nextEventsByTurn,
        state: action.state,
      };
    }

    case 'PATCH_META': {
      if (!current || current.meta.id !== action.saveId) return current;
      if (action.meta.timelineRevision < current.meta.timelineRevision) {
        return current;
      }
      if (
        action.meta.timelineRevision === current.meta.timelineRevision &&
        action.meta.contentRevision < current.meta.contentRevision
      ) {
        return current;
      }
      if (
        action.meta.timelineRevision === current.meta.timelineRevision &&
        action.meta.contentRevision === current.meta.contentRevision &&
        (action.meta.attachmentRevision ?? 0) < (current.meta.attachmentRevision ?? 0)
      ) {
        return current;
      }
      return { ...current, meta: action.meta };
    }

    case 'PATCH_META_FIELDS': {
      if (!current || current.meta.id !== action.saveId) return current;
      return {
        ...current,
        meta: {
          ...current.meta,
          ...action.patch,
        },
        ...(action.resolvedPresetId !== undefined ? { resolvedPresetId: action.resolvedPresetId } : {}),
        ...(action.presetFallback !== undefined
          ? action.presetFallback === null
            ? { presetFallback: undefined }
            : { presetFallback: action.presetFallback }
          : {}),
      };
    }

    case 'PATCH_UI_STATE': {
      if (!current || current.meta.id !== action.saveId) return current;
      return { ...current, uiState: action.uiState };
    }

    case 'APPLY_ATTACHMENTS': {
      if (!current || current.meta.id !== action.saveId) return current;
      return {
        ...current,
        meta: {
          ...current.meta,
          attachmentRevision:
            action.attachmentRevision !== undefined
              ? Math.max(current.meta.attachmentRevision ?? 0, action.attachmentRevision)
              : current.meta.attachmentRevision ?? 0,
        },
        ...(action.attachments !== undefined ? { attachments: action.attachments } : {}),
        ...(action.pluginStates !== undefined ? { pluginStates: action.pluginStates } : {}),
      };
    }

    case 'APPLY_ATTACHMENT_UPSERT': {
      if (!current || current.meta.id !== action.saveId) return current;
      const existing = current.attachments || [];
      const next = existing.filter((att) => {
        if (att.id === action.attachment.id) return false;
        if (
          action.attachment.slotKey !== null &&
          action.attachment.slotKey !== undefined &&
          att.pluginId === action.attachment.pluginId &&
          att.turnId === action.attachment.turnId &&
          att.slotKey === action.attachment.slotKey
        ) {
          return false;
        }
        return true;
      });
      next.push(action.attachment);
      next.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
      return {
        ...current,
        meta: {
          ...current.meta,
          attachmentRevision:
            action.attachmentRevision !== undefined
              ? Math.max(current.meta.attachmentRevision ?? 0, action.attachmentRevision)
              : current.meta.attachmentRevision ?? 0,
        },
        attachments: next,
      };
    }

    case 'REMOVE_ATTACHMENT': {
      if (!current || current.meta.id !== action.saveId) return current;
      return {
        ...current,
        meta: {
          ...current.meta,
          attachmentRevision:
            action.attachmentRevision !== undefined
              ? Math.max(current.meta.attachmentRevision ?? 0, action.attachmentRevision)
              : current.meta.attachmentRevision ?? 0,
        },
        attachments: (current.attachments || []).filter((att) => att.id !== action.attachmentId),
      };
    }

    case 'REPLACE_PLUGIN_STATES': {
      if (!current || current.meta.id !== action.saveId) return current;
      return { ...current, pluginStates: action.pluginStates };
    }

    case 'PATCH_ATTACHMENT_REVISION': {
      if (!current || current.meta.id !== action.saveId) return current;
      return {
        ...current,
        meta: {
          ...current.meta,
          attachmentRevision: Math.max(
            current.meta.attachmentRevision ?? 0,
            action.attachmentRevision,
          ),
        },
      };
    }

    default:
      return current;
  }
}
