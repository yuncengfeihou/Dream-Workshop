import crypto from 'node:crypto';
import { z } from 'zod';
import {
  LifeStatusSchema,
  WorldEntityKindSchema,
  WorldEntityStatusSchema,
  type ActivationPolicy,
  type DirectoryVisibility,
  type DomainEventPayload,
  type WorldPackEntity,
} from '../../shared/types.js';
import {
  cleanEntityDisplayName,
  hasAnyCondition,
  makeWorldEntityKey,
  resolveWorldCapabilities,
  WORLD_ENTITY_TO_STATIC_CATEGORY,
} from '../../shared/world-capabilities.js';
import { lintWorldPack } from '../../shared/worldpack-linter.js';
import { filterWorldPackForScenario, isVisibleInScenario } from '../../shared/opening-state.js';
import { normalizeRegionName } from '../engine/context/entity-gate.js';
import { EntityCanonicalizer, WorldEntityCanonicalizer } from '../engine/entity-canonicalizer.js';
import { getSaveRuntimeWorldPackMeta } from '../engine/opening-state.js';
import { readJsonBody } from './http-utils.js';
import type { SavePromoteRouteDeps } from './route-deps.js';

const PromoteCommonShape = {
  name: z.string().trim().min(1, '名称不能为空').max(200),
  mode: z.enum(['save_only', 'worldpack']).optional(),
  onConflict: z.enum(['reject', 'merge']).optional(),
  scenarioScope: z.enum(['current_scenario', 'all_scenarios']).optional(),
  comment: z.string().max(4000).optional(),
  aliases: z.array(z.string().max(200)).max(100).optional(),
  region: z.string().max(200).nullable().optional(),
  shortHook: z.string().max(1000).optional(),
  card: z.string().max(4000).optional(),
  content: z.string().max(40000).optional(),
  activationPolicy: z.enum(['always', 'auto', 'semantic']).optional(),
  directoryVisibility: z.enum(['auto', 'hidden', 'always']).optional(),
  physiologyAnchor: z.string().max(4000).optional(),
};

const PromoteEntityBodySchema = z.discriminatedUnion('targetType', [
  z
    .object({
      targetType: z.literal('world_entity'),
      ...PromoteCommonShape,
      kind: WorldEntityKindSchema,
      status: WorldEntityStatusSchema.optional(),
      owner: z.string().max(200).optional(),
      count: z.number().int().min(0).optional(),
      tag: z.string().max(200).optional(),
    })
    .strict(),
  z
    .object({
      targetType: z.literal('character'),
      ...PromoteCommonShape,
      role: z.string().max(200).optional(),
      tier: z.enum(['core', 'vip', 'promoted', 'minor']).optional(),
      lifeStatus: LifeStatusSchema.optional(),
      location: z.string().max(500).optional(),
      attitude: z.string().max(1000).optional(),
      cseCore: z.string().max(4000).optional(),
      cseAdaptive: z.string().max(4000).optional(),
      cseSituational: z.string().max(4000).optional(),
    })
    .strict(),
]);

export function registerSavePromoteRoutes(deps: SavePromoteRouteDeps): void {
  const { app, openWorldPack, lifecycle, projectCanonicalState } = deps;

app.post('/api/saves/:id/promote-entity', async (c) => {
  const parsedBody = PromoteEntityBodySchema.safeParse(await readJsonBody(c));
  if (!parsedBody.success) {
    return c.json(
      {
        error: parsedBody.error.issues[0]?.message || '固化参数不正确',
        issues: parsedBody.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
      400,
    );
  }
  const body = parsedBody.data;
  const targetType = body.targetType;
  const mode = body.mode === 'worldpack' ? 'worldpack' : 'save_only';
  const onConflict = body.onConflict === 'merge' ? 'merge' : 'reject';
  const scenarioScope = body.scenarioScope === 'all_scenarios' ? 'all_scenarios' : 'current_scenario';
  const rawName = body.name;

  return lifecycle.mutateContentInPlace({
    rawSaveId: c.req.param('id'),
    label: mode === 'worldpack' ? '固化实体并写回世界包' : '本档强化实体详卡',
    drain: { kind: 'save_idle' },
    abortCopilot: true,
    run: (store, meta) => {
      const wp = openWorldPack(meta.worldPackId);
      const rawWpMeta = wp.getMeta();
      const allEntities = wp.listEntities();
      const allScenarios = wp.listScenarios();
      const scopedWp = filterWorldPackForScenario(
        { meta: rawWpMeta, entities: allEntities },
        meta.scenarioId,
      );
      const wpMeta = getSaveRuntimeWorldPackMeta(store, scopedWp.meta, scopedWp.entities, meta.headTurnId);
      const curState = projectCanonicalState(store, wp, meta.headTurnId);
      const targetScenarioIds = scenarioScope === 'all_scenarios' ? [] : [meta.scenarioId];
      const resolveScopeWarning = (conflict: WorldPackEntity | null | undefined): string | undefined => {
        if (!conflict) return undefined;
        const existingIds = conflict.scenarioIds || [];
        if (existingIds.length === 1 && existingIds[0] === meta.scenarioId) return undefined;
        return existingIds.length === 0
          ? '合并目标为全场景共享词条，修改将同步影响所有场景（含未来新建场景）'
          : `合并目标限定于场景 ${existingIds.join('、')}，修改可能污染其他开局场景`;
      };
      const resolveMergedScenarioIds = (conflict: WorldPackEntity | null | undefined): string[] => {
        if (!conflict) return targetScenarioIds;
        if (isVisibleInScenario(conflict, meta.scenarioId)) {
          return conflict.scenarioIds ? [...conflict.scenarioIds] : [];
        }
        const existingIds = conflict.scenarioIds;
        if (!existingIds || existingIds.length === 0) return [];
        return Array.from(new Set([...existingIds, meta.scenarioId]));
      };
      const aliases = Array.isArray(body.aliases)
        ? Array.from(new Set(body.aliases.map((x) => String(x || '').trim()).filter(Boolean)))
        : [];
      const cleanRegion = typeof body.region === 'string' ? body.region.trim() || undefined : undefined;
      const cleanCard = String(body.card || '').trim();
      const cleanContent = String(body.content || '').trim();
      const cleanShortHook = String(body.shortHook || '').trim();

      const resolveSafePromoteRegion = (
        rawReg: string | null | undefined,
        fallback?: string,
      ): string | undefined => {
        if (rawReg === undefined) return fallback;
        if (rawReg === null) return undefined;
        const trimmed = rawReg.trim();
        if (!trimmed || trimmed === '通用') return undefined;
        const norm = normalizeRegionName(trimmed, wpMeta);
        const declaredRegions = new Set((wpMeta.regions || []).map((r) => r.name).filter(Boolean));
        if (declaredRegions.size === 0 || declaredRegions.has(norm)) return norm;
        return undefined;
      };
      const validatePromoteDraftLint = (
        draftEntity: WorldPackEntity,
        hasExistingConflict: boolean,
      ): ReturnType<typeof lintWorldPack> | Response => {
        const lintSig = (issue: { code: string; targetId: string; message: string }) =>
          `${issue.code}::${issue.targetId}::${issue.message}`;
        const baseLint = lintWorldPack({
          meta: rawWpMeta,
          scenarios: allScenarios,
          entities: allEntities,
          relations: wp.listRelations(),
          openings: wp.listOpenings(),
        });
        const baseSigs = new Set(baseLint.errors.map(lintSig));
        const draftEntities = hasExistingConflict
          ? allEntities.map((e) => (e.id === draftEntity.id ? draftEntity : e))
          : [...allEntities, draftEntity];
        const preLint = lintWorldPack({
          meta: rawWpMeta,
          scenarios: allScenarios,
          entities: draftEntities,
          relations: wp.listRelations(),
          openings: wp.listOpenings(),
        });
        const blocking = preLint.errors.filter(
          (err) => err.targetId === draftEntity.id || !baseSigs.has(lintSig(err)),
        );
        if (blocking.length > 0) {
          return c.json(
            {
              error: `固化实体未通过世界包契约校验：${blocking.map((e) => e.message).join('；')}`,
              code: 'WORLDPACK_LINT_ERROR',
              lintReport: preLint,
            },
            400,
          );
        }
        return preLint;
      };

      if (body.targetType === 'world_entity') {
        const kind = body.kind;
        if (!kind || !['place', 'faction', 'item', 'rule'].includes(kind)) {
          return c.json({ error: '动态世界实体必须指定有效 kind（place/faction/item/rule）' }, 400);
        }
        const scopedWeCanon = new WorldEntityCanonicalizer({ entities: scopedWp.entities });
        const allWeCanon = new WorldEntityCanonicalizer({ entities: allEntities });
        const weCanon = new WorldEntityCanonicalizer({ entities: scopedWp.entities, state: curState });
        const charCanon = new EntityCanonicalizer({ entities: scopedWp.entities, state: curState });
        const canonicalName = weCanon.canonicalizeName(kind, rawName) || rawName;
        const cleanComment = String(body.comment || '').trim() || canonicalName;
        const caps = resolveWorldCapabilities(wpMeta);

        let persistedEntity: WorldPackEntity | null = null;
        let lintReport: ReturnType<typeof lintWorldPack> | null = null;
        let scopeWarning: string | undefined;

        if (mode === 'worldpack') {
          if (!cleanCard || !cleanContent) {
            return c.json({ error: '写回 WorldPack 百科库时，摘要（card）与详卡正文（content）均不可为空' }, 400);
          }
          // 强制经 WorldEntityCanonicalizer 重名校验（含主名与全部别名）；current_scenario 仅在当前场景可见池查重，all_scenarios 优先本场景再查全池
          const findWeConflictIn = (canon: WorldEntityCanonicalizer): WorldPackEntity | null | undefined => {
            let hit = canon.findStaticEntity(kind, canonicalName) || canon.findStaticEntity(kind, cleanComment);
            if (!hit) {
              for (const al of aliases) {
                hit = canon.findStaticEntity(kind, al);
                if (hit) break;
              }
            }
            return hit;
          };
          let conflictEntity = findWeConflictIn(scopedWeCanon);
          if (!conflictEntity && scenarioScope === 'all_scenarios') {
            conflictEntity = findWeConflictIn(allWeCanon);
          }
          if (conflictEntity && onConflict !== 'merge') {
            return c.json(
              {
                error: `WorldPack 中已存在同类型实体「${conflictEntity.comment}」，为防止重名分裂已拦截写入；可修改名称或选择合并更新`,
                code: 'ENTITY_CONFLICT',
                conflict: {
                  id: conflictEntity.id,
                  comment: conflictEntity.comment,
                  canonicalName: cleanEntityDisplayName(conflictEntity),
                  category: conflictEntity.category,
                },
              },
              409,
            );
          }

          const staticCategory = WORLD_ENTITY_TO_STATIC_CATEGORY[kind];
          const safeRegion = resolveSafePromoteRegion(body.region, conflictEntity?.region);
          const mergedAliases = Array.from(
            new Set([
              ...(conflictEntity?.aliases || []),
              ...aliases,
              ...(cleanComment !== canonicalName ? [canonicalName] : []),
            ]),
          ).filter((al) => al !== cleanComment);
          let activationPolicy: ActivationPolicy =
            body.activationPolicy === 'always' || body.activationPolicy === 'auto' || body.activationPolicy === 'semantic'
              ? body.activationPolicy
              : conflictEntity?.activationPolicy || (kind === 'rule' ? 'auto' : 'semantic');
          let nextTriggers = conflictEntity?.triggers;
          const nextAttachedLocations = conflictEntity?.attachedLocations || [];
          if (
            kind === 'rule' &&
            activationPolicy === 'auto' &&
            !hasAnyCondition(nextTriggers) &&
            nextAttachedLocations.length === 0
          ) {
            if (caps.regions && safeRegion) {
              nextTriggers = { requiredRegions: [safeRegion] };
            } else {
              activationPolicy = 'always';
            }
          }
          const directoryVisibility: DirectoryVisibility =
            body.directoryVisibility === 'always' || body.directoryVisibility === 'hidden' || body.directoryVisibility === 'auto'
              ? body.directoryVisibility
              : conflictEntity?.directoryVisibility || 'auto';

          const draftEntity: WorldPackEntity = {
            id: conflictEntity?.id || `ent_${kind}_${crypto.randomBytes(4).toString('hex')}`,
            comment: conflictEntity ? conflictEntity.comment : cleanComment,
            category: staticCategory,
            scenarioIds: resolveMergedScenarioIds(conflictEntity),
            entityScope: conflictEntity?.entityScope || (kind === 'faction' ? 'group' : 'single'),
            minPhase: conflictEntity?.minPhase ?? 1,
            maxPhase: conflictEntity?.maxPhase ?? null,
            // 遵守契约 4.6：非角色实体严禁填人物主键入 mvuNames
            mvuNames: [],
            aliases: mergedAliases,
            keywords: Array.from(new Set([...(conflictEntity?.keywords || []), canonicalName, ...mergedAliases])),
            card: cleanCard,
            content: cleanContent,
            canonArcHints: conflictEntity?.canonArcHints || [],
            activationPolicy,
            directoryVisibility,
            shortHook: cleanShortHook || cleanCard.slice(0, 26),
            region: safeRegion,
            attachedLocations: nextAttachedLocations,
            triggers: nextTriggers,
            priority: conflictEntity?.priority ?? 60,
          };
          const lintOrResp = validatePromoteDraftLint(draftEntity, Boolean(conflictEntity));
          if (lintOrResp instanceof Response) return lintOrResp;
          persistedEntity = wp.upsertEntity(draftEntity);
          lintReport = lintOrResp;
          scopeWarning = resolveScopeWarning(conflictEntity);
        }

        const existingDyn = curState.worldEntities?.[makeWorldEntityKey(kind, canonicalName)];
        const upsertPayload: DomainEventPayload = {
          type: 'WORLD_ENTITY_UPSERTED',
          name: persistedEntity ? cleanEntityDisplayName(persistedEntity) : canonicalName,
          kind,
          status: body.status || existingDyn?.status || 'active',
          region: body.region === undefined ? existingDyn?.region : cleanRegion || '',
          owner:
            body.owner !== undefined
              ? body.owner.trim()
                ? charCanon.canonicalizeName(body.owner.trim())
                : ''
              : existingDyn?.owner,
          count: body.count !== undefined ? body.count : existingDyn?.count,
          tag: body.tag !== undefined ? body.tag.trim() : existingDyn?.tag,
          summary: cleanCard || existingDyn?.summary || canonicalName,
          detail: cleanContent || existingDyn?.detail,
        };
        const inserted = store.appendDomainEvents(meta.headTurnId, [
          { source: 'user_edit', payload: upsertPayload },
        ]);
        const nextState = projectCanonicalState(store, wp, meta.headTurnId);
        return c.json({
          ok: true,
          mode,
          targetType,
          persistedEntity,
          lintReport,
          ...(scopeWarning ? { scopeWarning } : {}),
          events: inserted,
          state: nextState,
        });
      }

      // targetType === 'character'
      const scopedCharCanon = new EntityCanonicalizer({ entities: scopedWp.entities });
      const allCharCanon = new EntityCanonicalizer({ entities: allEntities });
      const liveCharCanon = new EntityCanonicalizer({ entities: scopedWp.entities, state: curState });
      const canonicalName = liveCharCanon.canonicalizeName(rawName) || rawName;
      const existingChar = curState.characters[canonicalName];
      const cleanComment = String(body.comment || '').trim() || canonicalName;

      let persistedEntity: WorldPackEntity | null = null;
      let lintReport: ReturnType<typeof lintWorldPack> | null = null;
      let scopeWarning: string | undefined;

      if (mode === 'worldpack') {
        if (!cleanCard || !cleanContent) {
          return c.json({ error: '写回 WorldPack 百科库时，摘要（card）与详卡正文（content）均不可为空' }, 400);
        }
        const findCharConflictIn = (
          canon: EntityCanonicalizer,
          pool: WorldPackEntity[],
        ): WorldPackEntity | undefined => {
          const findOne = (candidate: string): WorldPackEntity | undefined => {
            if (!candidate.trim() || !canon.hasKnownCharacter(candidate)) return undefined;
            const resolved = canon.canonicalizeName(candidate);
            return pool.find(
              (e) =>
                e.category === 'character' &&
                (e.mvuNames.includes(resolved) ||
                  e.aliases.includes(resolved) ||
                  cleanEntityDisplayName(e) === resolved),
            );
          };
          let hit = findOne(canonicalName) || findOne(cleanComment);
          if (!hit) {
            for (const al of aliases) {
              hit = findOne(al);
              if (hit) break;
            }
          }
          return hit;
        };
        let conflictEntity = findCharConflictIn(scopedCharCanon, scopedWp.entities);
        if (!conflictEntity && scenarioScope === 'all_scenarios') {
          conflictEntity = findCharConflictIn(allCharCanon, allEntities);
        }
        if (conflictEntity && onConflict !== 'merge') {
          return c.json(
            {
              error: `WorldPack 中已存在同名/同别名角色「${conflictEntity.comment}」，为防止主键重复已拦截写入；可修改名称或选择合并更新`,
              code: 'ENTITY_CONFLICT',
              conflict: {
                id: conflictEntity.id,
                comment: conflictEntity.comment,
                canonicalName: conflictEntity.mvuNames[0] || cleanEntityDisplayName(conflictEntity),
                category: conflictEntity.category,
              },
            },
            409,
          );
        }

        const safeRegion = resolveSafePromoteRegion(body.region, conflictEntity?.region);
        const primaryMvuName = conflictEntity?.mvuNames[0] || canonicalName;
        const mergedAliases = Array.from(
          new Set([
            ...(conflictEntity?.aliases || []),
            ...aliases,
            ...(canonicalName !== primaryMvuName ? [canonicalName] : []),
          ]),
        ).filter((al) => al !== primaryMvuName);
        const activationPolicy: ActivationPolicy =
          body.activationPolicy === 'always' || body.activationPolicy === 'auto' || body.activationPolicy === 'semantic'
            ? body.activationPolicy
            : conflictEntity?.activationPolicy || 'semantic';
        const directoryVisibility: DirectoryVisibility =
          body.directoryVisibility === 'always' || body.directoryVisibility === 'hidden' || body.directoryVisibility === 'auto'
            ? body.directoryVisibility
            : conflictEntity?.directoryVisibility || 'auto';

        const draftEntity: WorldPackEntity = {
          id: conflictEntity?.id || `ent_char_${crypto.randomBytes(4).toString('hex')}`,
          comment: conflictEntity ? conflictEntity.comment : cleanComment,
          category: 'character',
          scenarioIds: resolveMergedScenarioIds(conflictEntity),
          entityScope: conflictEntity?.entityScope || 'single',
          minPhase: conflictEntity?.minPhase ?? 1,
          maxPhase: conflictEntity?.maxPhase ?? null,
          mvuNames: conflictEntity?.mvuNames.length ? conflictEntity.mvuNames : [primaryMvuName],
          aliases: mergedAliases,
          keywords: Array.from(new Set([...(conflictEntity?.keywords || []), primaryMvuName, ...mergedAliases])),
          card: cleanCard,
          content: cleanContent,
          canonArcHints: conflictEntity?.canonArcHints || [],
          activationPolicy,
          directoryVisibility,
          shortHook: cleanShortHook || cleanCard.slice(0, 26),
          region: safeRegion,
          attachedLocations: conflictEntity?.attachedLocations || [],
          triggers: conflictEntity?.triggers,
          priority: conflictEntity?.priority ?? 55,
          physiologyAnchor: conflictEntity?.physiologyAnchor,
        };
        const lintOrResp = validatePromoteDraftLint(draftEntity, Boolean(conflictEntity));
        if (lintOrResp instanceof Response) return lintOrResp;
        persistedEntity = wp.upsertEntity(draftEntity);
        lintReport = lintOrResp;
        scopeWarning = resolveScopeWarning(conflictEntity);
      }

      const nextTier =
        body.tier ||
        (existingChar?.tier === 'core' || existingChar?.tier === 'vip' ? existingChar.tier : 'promoted');
      const charEvent: DomainEventPayload = existingChar
        ? {
            type: 'ENTITY_UPDATED',
            name: canonicalName,
            tier: nextTier,
            status: body.lifeStatus || existingChar.status,
            role: body.role?.trim() || existingChar.role,
            attitude: body.attitude?.trim() || existingChar.attitude,
            location: body.location?.trim() || existingChar.location,
            ...(body.region === '' || body.region === null
              ? { region: '' }
              : cleanRegion
                ? { region: cleanRegion }
                : {}),
            cseCore: body.cseCore?.trim() || existingChar.cse?.core || cleanCard || undefined,
            cseAdaptive: body.cseAdaptive?.trim() || existingChar.cse?.adaptive || undefined,
            cseSituational: body.cseSituational?.trim() || existingChar.cse?.situational || undefined,
            delta: cleanShortHook || existingChar.delta,
          }
        : {
            type: 'NPC_CREATED',
            name: canonicalName,
            tier: nextTier === 'minor' ? 'minor' : 'promoted',
            role: body.role?.trim() || '重要人物',
            attitude: body.attitude?.trim() || '审慎观望',
            delta: cleanShortHook || '已固化建档',
            location: body.location?.trim() || curState.world.location,
            ...(cleanRegion ? { region: cleanRegion } : {}),
            cseCore: body.cseCore?.trim() || cleanCard || undefined,
            cseAdaptive: body.cseAdaptive?.trim() || undefined,
            cseSituational: body.cseSituational?.trim() || undefined,
          };

      const inserted = store.appendDomainEvents(meta.headTurnId, [
        { source: 'user_edit', payload: charEvent },
      ]);
      const nextState = projectCanonicalState(store, wp, meta.headTurnId);
      return c.json({
        ok: true,
        mode,
        targetType,
        persistedEntity,
        lintReport,
        ...(scopeWarning ? { scopeWarning } : {}),
        events: inserted,
        state: nextState,
      });
    },
  });
});
}
