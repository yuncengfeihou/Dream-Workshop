import type { StoredDomainEvent, TurnOptionsItem, TurnRecord } from '../shared/types.js';
import type { SaveDetailPayload } from './api.js';

const EMPTY_EVENTS: StoredDomainEvent[] = [];
const EMPTY_OPTIONS: TurnOptionsItem[] = [];

export function selectHeadTurn(
  turns: readonly TurnRecord[],
  headTurnId: string | null | undefined,
): TurnRecord | null {
  if (!headTurnId) return null;
  return turns.find((turn) => turn.id === headTurnId) ?? null;
}

export function resolveHeadContext(
  activeSave: Pick<SaveDetailPayload, 'turns' | 'meta' | 'eventsByTurn'>,
): {
  headTurnId: string | null;
  headTurn: TurnRecord | null;
  latestOptions: TurnOptionsItem[];
  latestEvents: StoredDomainEvent[];
} {
  const headTurnId = activeSave.meta.headTurnId || null;
  const headTurn = selectHeadTurn(activeSave.turns, headTurnId);
  return {
    headTurnId,
    headTurn,
    latestOptions: headTurn?.options ?? EMPTY_OPTIONS,
    latestEvents: headTurn ? activeSave.eventsByTurn[headTurn.id] ?? EMPTY_EVENTS : EMPTY_EVENTS,
  };
}

export function selectStreamBaselineTurnId(
  activeSave: Pick<SaveDetailPayload, 'meta'>,
): string | null {
  return activeSave.meta.headTurnId || null;
}
