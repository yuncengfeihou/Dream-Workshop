import { z } from 'zod';
import { LifeStatusSchema, type CharacterLiveState, type LiveWorldState } from './types.js';

const finiteNumber = z.number().finite();
const nonNegativeNumber = finiteNumber.min(0);

export const CharacterLiveStateSchema = z.object({
  status: LifeStatusSchema,
  role: z.string(),
  attitude: z.string(),
  delta: z.string(),
  title: z.string().optional(),
  children: z.string().optional(),
  location: z.string().optional(),
  region: z.string().optional(),
  metrics: z.record(z.string(), finiteNumber).optional(),
  tier: z.enum(['core', 'vip', 'promoted', 'minor']),
  cse: z.object({
    core: z.string(),
    adaptive: z.string(),
    situational: z.string(),
    situationalUpdatedDay: nonNegativeNumber.optional(),
  }),
  directedStances: z.record(
    z.string(),
    z.object({
      toward: z.string().min(1),
      stance: z.string(),
      visibility: z.enum(['private', 'observable', 'expressed']),
      updatedTurnId: z.string(),
      quote: z.string().optional(),
    }),
  ),
  cseHistory: z.array(
    z.object({
      turnId: z.string(),
      layer: z.enum(['core', 'adaptive', 'situational', 'stance']),
      toward: z.string().optional(),
      visibility: z.enum(['private', 'observable', 'expressed']),
      before: z.string().optional(),
      after: z.string(),
      quote: z.string().optional(),
    }),
  ),
});

export const InitialStatePatchSchema = z
  .object({
    world: z
      .object({
        phase: z.number().int().min(1).max(20).optional(),
        phaseName: z.string().optional(),
        scriptState: z.string().optional(),
        eraDate: z.string().optional(),
        elapsedDays: nonNegativeNumber.optional(),
        elapsedYears: nonNegativeNumber.optional(),
        location: z.string().optional(),
        region: z.string().nullable().optional(),
        weather: z.string().optional(),
      })
      .partial()
      .optional(),
    protagonist: z
      .object({
        name: z.string().trim().min(1).optional(),
        baseAge: nonNegativeNumber.max(10000).optional(),
        age: nonNegativeNumber.max(10000).optional(),
        health: z.string().nullable().optional(),
        rankTitle: z.string().nullable().optional(),
        meters: z.record(z.string(), finiteNumber.nullable()).optional(),
        currentFocus: z.string().optional(),
      })
      .partial()
      .optional(),
    characters: z.record(z.string(), CharacterLiveStateSchema).optional(),
    worldEntities: z.record(z.string(), z.object({
      key: z.string().min(1),
      name: z.string().min(1),
      kind: z.enum(['place', 'faction', 'item', 'rule']),
      status: z.enum(['active', 'destroyed', 'consumed', 'lost', 'sealed', 'archived']),
      region: z.string().optional(),
      owner: z.string().optional(),
      count: z.number().int().min(0).optional(),
      tag: z.string().optional(),
      summary: z.string(),
      detail: z.string().optional(),
      metrics: z.record(z.string(), finiteNumber).optional(),
      createdTurnId: z.string(),
      updatedTurnId: z.string(),
    })).optional(),
  })
  .strict();

export type InitialStatePatch = z.infer<typeof InitialStatePatchSchema>;

export function mergeInitialStatePatch(current: LiveWorldState, patch: InitialStatePatch): LiveWorldState {
  const nextWorld: LiveWorldState['world'] = {
    ...current.world,
    ...(patch.world || {}),
    region: current.world.region,
  };
  if (patch.world && 'region' in patch.world) {
    const rawRegion = patch.world.region;
    const cleanRegion = rawRegion === null || rawRegion === undefined ? '' : String(rawRegion).trim();
    if (cleanRegion) nextWorld.region = cleanRegion;
    else delete nextWorld.region;
  }

  const nextMeters: Record<string, number> = {
    ...(current.protagonist.meters || {}),
  };
  if (patch.protagonist?.meters) {
    for (const [key, value] of Object.entries(patch.protagonist.meters)) {
      if (value === null) delete nextMeters[key];
      else nextMeters[key] = value;
    }
  }

  const nextProtagonist: LiveWorldState['protagonist'] = {
    ...current.protagonist,
    ...(patch.protagonist || {}),
    health: current.protagonist.health,
    rankTitle: current.protagonist.rankTitle,
    meters: nextMeters,
  };
  if (patch.protagonist) {
    for (const key of ['rankTitle', 'health'] as const) {
      if (key in patch.protagonist) {
        const raw = patch.protagonist[key];
        const clean = raw === null || raw === undefined ? '' : String(raw).trim();
        if (clean) nextProtagonist[key] = clean;
        else delete nextProtagonist[key];
      }
    }
  }

  return {
    ...current,
    world: nextWorld,
    protagonist: nextProtagonist,
    characters: patch.characters ? structuredClone(patch.characters) : current.characters,
    worldEntities: patch.worldEntities ? structuredClone(patch.worldEntities) : current.worldEntities,
  };
}

export function isCharacterLiveState(value: unknown): value is CharacterLiveState {
  return CharacterLiveStateSchema.safeParse(value).success;
}
