/**
 * 造梦工坊（DreamForge）原著事实提取与结构化 Wiki 通用离线核心库
 *
 * 纯离线文本工具链（JSON / JSONL / Markdown），零作品硬编码、零引擎运行时侵入。
 * 支撑：
 * 1. 四主表 + 两控制文件 + 离线溯源映射 Zod 校验
 * 2. 阶段 1 / 阶段 2 写权限硬隔离校验
 * 3. 原文短引逐字精确验真打假（按章行切片）
 * 4. 偏序时间锚点图（环检测、不可比判定、三视角历史切片）
 * 5. 单源 Markdown Wiki 渲染与离线溯源影响扫描
 */

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { z } from 'zod'

// ==================== 1. 枚举与基础正则 ====================

export const EntityIdSchema = z.string().regex(/^ENT-[A-Za-z0-9_-]+$/, 'entity_id 必须匹配 ENT-[A-Za-z0-9_-]+')
export const FactIdSchema = z.string().regex(/^F-[A-Za-z0-9_-]+$/, 'fact_id 必须匹配 F-[A-Za-z0-9_-]+')
export const ChangeIdSchema = z.string().regex(/^SC-[A-Za-z0-9_-]+$/, 'change_id 必须匹配 SC-[A-Za-z0-9_-]+')
export const UnresolvedIdSchema = z.string().regex(/^U-[A-Za-z0-9_-]+$/, 'unresolved_id 必须匹配 U-[A-Za-z0-9_-]+')
export const AnchorIdSchema = z.string().regex(/^T[A-Za-z0-9_-]*$/, 'anchor_id 必须匹配 T[A-Za-z0-9_-]*')
export const EvidenceIdSchema = z.string().regex(/^EV-[A-Za-z0-9_-]+$/, 'evidence_id 必须匹配 EV-[A-Za-z0-9_-]+')
export const DesignIdSchema = z.string().regex(/^D-[A-Za-z0-9_-]+$/, 'design_id 必须匹配 D-[A-Za-z0-9_-]+')

export const EvidenceTypeSchema = z.enum([
  'narrator_statement',
  'direct_event',
  'character_observation',
  'character_statement',
  'character_speculation',
  'rumor_or_document',
])
export type EvidenceType = z.infer<typeof EvidenceTypeSchema>

export const DerivationSchema = z.enum(['explicit_text', 'cross_evidence_inference'])
export type Derivation = z.infer<typeof DerivationSchema>

export const VerificationSchema = z.enum(['candidate', 'reviewed', 'disputed', 'superseded', 'rejected'])
export type Verification = z.infer<typeof VerificationSchema>

export const DomainSchema = z.enum([
  'world_rule',
  'power_system',
  'geography',
  'economy_resource',
  'faction_institution',
  'character_profile',
  'character_trait',
  'relationship',
  'history_background',
  'event',
  'item_artifact',
  'secret_info',
  'culture_terminology',
])
export type Domain = z.infer<typeof DomainSchema>

export const InclusionReasonSchema = z.enum(['setting', 'state', 'character', 'causality', 'evidence'])
export type InclusionReason = z.infer<typeof InclusionReasonSchema>

export const EntityKindSchema = z.enum(['character', 'faction', 'location', 'item', 'rule', 'concept'])
export type EntityKind = z.infer<typeof EntityKindSchema>

export const StateChangeCategorySchema = z.enum([
  'entity_state',
  'resource_transfer',
  'relationship_change',
  'location_change',
  'epistemic_change',
  'unresolved_lifecycle',
])
export type StateChangeCategory = z.infer<typeof StateChangeCategorySchema>

export const EpistemicStatusSchema = z.enum([
  'believes_true',
  'believes_false',
  'misunderstands',
  'suspects',
  'unaware',
  'confirmed',
])
export type EpistemicStatus = z.infer<typeof EpistemicStatusSchema>

export const UnresolvedTypeSchema = z.enum([
  'unresolved_event',
  'promise_debt',
  'anomaly',
  'future_foreshadow',
  'suspected_hook',
  'canon_doubt',
])
export type UnresolvedType = z.infer<typeof UnresolvedTypeSchema>

export const LifecycleStatusSchema = z.enum(['open', 'progressed', 'resolved', 'invalidated', 'disputed'])
export type LifecycleStatus = z.infer<typeof LifecycleStatusSchema>

export const EvidenceStanceSchema = z.enum(['support', 'oppose', 'context'])
export type EvidenceStance = z.infer<typeof EvidenceStanceSchema>

export const STAGE1_FORBIDDEN_KEYS = [
  'valid_from',
  'valid_until',
  'effective_time',
  'verification',
  'derivation',
  'canonical_id',
  'superseded_by',
  'stance',
  'derived_from_fact_ids',
] as const

// ==================== 2. 控制文件与时间 Schema ====================

export const ManifestSchema = z.object({
  version: z.literal(1),
  work_id: z.string().min(1),
  title: z.string().min(1),
  chapters: z
    .array(
      z.object({
        chapter_id: z.string().min(1),
        order: z.number().int().positive(),
        title: z.string().min(1),
        file: z.string().min(1),
        sha256: z
          .string()
          .regex(/^[a-f0-9]{64}$/, 'sha256 必须为 64 位小写十六进制')
          .optional(),
      }),
    )
    .min(1),
  stage1_completed: z.array(z.string()).optional(),
  blind_test_freeze: z
    .record(
      z.object({
        frozen_at: z.string().min(1),
        files: z.record(z.string().regex(/^[a-f0-9]{64}$/)),
      }),
    )
    .optional(),
})
export type ManifestDoc = z.infer<typeof ManifestSchema>

export const TimelineAnchorSchema = z.object({
  anchor_id: AnchorIdSchema,
  label: z.string().min(1),
  summary: z.string().min(1),
  disclosed_in_chapter: z.string().min(1).optional(),
})
export type TimelineAnchor = z.infer<typeof TimelineAnchorSchema>

export const TimelineOrderEdgeSchema = z.object({
  edge_id: z.string().min(1),
  from_anchor_id: AnchorIdSchema,
  to_anchor_id: AnchorIdSchema,
  relation: z.enum(['before', 'concurrent']),
  note: z.string().optional(),
})
export type TimelineOrderEdge = z.infer<typeof TimelineOrderEdgeSchema>

export const TimelineAnchorsDocSchema = z.object({
  version: z.literal(1),
  anchors: z.array(TimelineAnchorSchema).min(1),
  edges: z.array(TimelineOrderEdgeSchema),
})
export type TimelineAnchorsDoc = z.infer<typeof TimelineAnchorsDocSchema>

export const ValidFromSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('before_story') }),
  z.object({ kind: z.literal('at'), anchor_id: AnchorIdSchema }),
  z.object({ kind: z.literal('after'), anchor_id: AnchorIdSchema }),
  z.object({ kind: z.literal('unknown') }),
])
export type ValidFrom = z.infer<typeof ValidFromSchema>

export const ValidUntilSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('open') }),
  z.object({ kind: z.literal('at'), anchor_id: AnchorIdSchema }),
  z.object({ kind: z.literal('before'), anchor_id: AnchorIdSchema }),
  z.object({ kind: z.literal('unknown') }),
])
export type ValidUntil = z.infer<typeof ValidUntilSchema>

export const EffectiveTimeSchema = z.object({
  valid_from: ValidFromSchema,
  valid_until: ValidUntilSchema,
})
export type EffectiveTime = z.infer<typeof EffectiveTimeSchema>

export const TemporalPointSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('at'), anchor_id: AnchorIdSchema }),
  z.object({ kind: z.literal('before'), anchor_id: AnchorIdSchema }),
  z.object({ kind: z.literal('after'), anchor_id: AnchorIdSchema }),
  z.object({ kind: z.literal('between'), start_anchor_id: AnchorIdSchema, end_anchor_id: AnchorIdSchema }),
  z.object({ kind: z.literal('concurrent'), anchor_id: AnchorIdSchema }),
  z.object({ kind: z.literal('unknown') }),
])
export type TemporalPoint = z.infer<typeof TemporalPointSchema>

// ==================== 3. 阶段 1 与阶段 2 记录 Schema ====================

export const Stage1EvidenceSchema = z.object({
  chapter_id: z.string().min(1),
  line_start: z.number().int().positive(),
  line_end: z.number().int().positive(),
  quote: z.string().min(1),
  evidence_type: EvidenceTypeSchema,
  speaker_entity_id: EntityIdSchema.optional(),
  target_entity_id: EntityIdSchema.optional(),
  note: z.string().optional(),
})

export const Stage1EntitySchema = z.object({
  entity_id: EntityIdSchema,
  canonical_name: z.string().min(1),
  aliases: z.array(z.string()).default([]),
  kind: EntityKindSchema,
  summary: z.string().min(1),
  disclosed_in_chapter: z.string().min(1),
  evidence: Stage1EvidenceSchema,
})

export const Stage1FactSchema = z.object({
  fact_id: FactIdSchema,
  subject_entity_id: EntityIdSchema,
  predicate: z.string().min(1),
  value: z.string().min(1),
  domain: DomainSchema,
  summary: z.string().min(1),
  disclosed_in_chapter: z.string().min(1),
  evidence_type: EvidenceTypeSchema,
  evidence: Stage1EvidenceSchema,
  inclusion_reasons: z.array(InclusionReasonSchema).min(1),
  time_hint: z.string().optional(),
})

export const Stage1StateChangeSchema = z.object({
  change_id: ChangeIdSchema,
  category: StateChangeCategorySchema,
  subject_entity_id: EntityIdSchema,
  object_entity_id: EntityIdSchema.optional(),
  target_fact_id: FactIdSchema.optional(),
  unresolved_id: UnresolvedIdSchema.optional(),
  summary: z.string().min(1),
  from_value: z.string().optional(),
  to_value: z.string().optional(),
  epistemic_status: EpistemicStatusSchema.optional(),
  lifecycle_status: LifecycleStatusSchema.optional(),
  disclosed_in_chapter: z.string().min(1),
  evidence: Stage1EvidenceSchema,
  time_hint: z.string().optional(),
})

export const Stage1UnresolvedSchema = z.object({
  unresolved_id: UnresolvedIdSchema,
  item_type: UnresolvedTypeSchema,
  title: z.string().min(1),
  detail: z.string().min(1),
  status: LifecycleStatusSchema.default('open'),
  related_entity_ids: z.array(EntityIdSchema).default([]),
  disclosed_in_chapter: z.string().min(1),
  evidence: Stage1EvidenceSchema,
  inclusion_reasons: z.array(InclusionReasonSchema).min(1),
})

export const CanonicalEvidenceSchema = z.object({
  evidence_id: EvidenceIdSchema,
  chapter_id: z.string().min(1),
  line_start: z.number().int().positive(),
  line_end: z.number().int().positive(),
  quote: z.string().min(1),
  evidence_type: EvidenceTypeSchema,
  stance: EvidenceStanceSchema,
  speaker_entity_id: EntityIdSchema.optional(),
  target_entity_id: EntityIdSchema.optional(),
  note: z.string().optional(),
})
export type CanonicalEvidence = z.infer<typeof CanonicalEvidenceSchema>

export const CanonicalEntitySchema = z.object({
  entity_id: EntityIdSchema,
  canonical_name: z.string().min(1),
  aliases: z.array(z.string()),
  kind: EntityKindSchema,
  summary: z.string().min(1),
  first_disclosed_chapter: z.string().min(1),
  merged_from_ids: z.array(z.string()).optional(),
  evidence: z.array(CanonicalEvidenceSchema).min(1),
})
export type CanonicalEntity = z.infer<typeof CanonicalEntitySchema>

export const CanonicalFactSchema = z.object({
  fact_id: FactIdSchema,
  subject_entity_id: EntityIdSchema,
  predicate: z.string().min(1),
  value: z.string().min(1),
  domain: DomainSchema,
  summary: z.string().min(1),
  derivation: DerivationSchema,
  evidence_type: EvidenceTypeSchema,
  evidence: z.array(CanonicalEvidenceSchema),
  derived_from_fact_ids: z.array(FactIdSchema).optional(),
  verification: VerificationSchema,
  superseded_by: FactIdSchema.optional(),
  disclosed_in_chapter: z.string().min(1),
  effective_time: EffectiveTimeSchema,
  inclusion_reasons: z.array(InclusionReasonSchema).min(1),
  notes: z.string().optional(),
})
export type CanonicalFact = z.infer<typeof CanonicalFactSchema>

export const CanonicalStateChangeSchema = z.object({
  change_id: ChangeIdSchema,
  category: StateChangeCategorySchema,
  subject_entity_id: EntityIdSchema,
  object_entity_id: EntityIdSchema.optional(),
  target_fact_id: FactIdSchema.optional(),
  unresolved_id: UnresolvedIdSchema.optional(),
  summary: z.string().min(1),
  from_value: z.string().optional(),
  to_value: z.string().optional(),
  epistemic_status: EpistemicStatusSchema.optional(),
  lifecycle_status: LifecycleStatusSchema.optional(),
  disclosed_in_chapter: z.string().min(1),
  occurred_at: TemporalPointSchema,
  evidence: z.array(CanonicalEvidenceSchema).min(1),
})
export type CanonicalStateChange = z.infer<typeof CanonicalStateChangeSchema>

export const CanonicalUnresolvedSchema = z.object({
  unresolved_id: UnresolvedIdSchema,
  item_type: UnresolvedTypeSchema,
  title: z.string().min(1),
  detail: z.string().min(1),
  related_entity_ids: z.array(EntityIdSchema),
  introduced_at: TemporalPointSchema,
  disclosed_in_chapter: z.string().min(1),
  initial_lifecycle_status: LifecycleStatusSchema,
  evidence: z.array(CanonicalEvidenceSchema).min(1),
})
export type CanonicalUnresolved = z.infer<typeof CanonicalUnresolvedSchema>

export const AssetTraceMapSchema = z.object({
  version: z.literal(1),
  work_id: z.string().min(1),
  design_items: z.array(
    z.object({
      design_id: DesignIdSchema,
      title: z.string().min(1),
      whitepaper_section: z.string().optional(),
      fact_ids: z.array(FactIdSchema).default([]),
      unresolved_ids: z.array(UnresolvedIdSchema).default([]),
      asset_refs: z
        .array(
          z.object({
            asset_type: z.enum([
              'entity',
              'relation',
              'scenario',
              'opening',
              'directive',
              'open_loop',
              'preset',
              'custom_module',
              'test_case',
            ]),
            asset_id: z.string().min(1),
            note: z.string().optional(),
          }),
        )
        .default([]),
      status: z.enum(['active', 'draft', 'archived']).default('active'),
    }),
  ),
})
export type AssetTraceMap = z.infer<typeof AssetTraceMapSchema>

// ==================== 4. 校验结果与统计类型 ====================

export interface ValidationIssue {
  code: string
  severity: 'error' | 'warning'
  file: string
  line?: number
  recordId?: string
  message: string
}

export interface WikiStats {
  chapters: number
  stage1Chapters: number
  canonicalEntities: number
  canonicalFacts: number
  canonicalStateChanges: number
  canonicalUnresolved: number
  anchors: number
  edges: number
  verificationCounts: Record<Verification, number>
  derivationCounts: Record<Derivation, number>
  evidenceCounts: Record<EvidenceType, number>
}

export interface ValidationReport {
  ok: boolean
  errors: ValidationIssue[]
  warnings: ValidationIssue[]
  stats: WikiStats
}

// ==================== 5. 基础文件读取与原文哈希/验真工具 ====================

export function sha256Hex(content: string | Buffer): string {
  return crypto.createHash('sha256').update(content).digest('hex')
}

export function splitChapterLines(text: string): string[] {
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const lines = normalized.split('\n')
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop()
  }
  return lines
}

export function verifyQuoteInChapter(
  chapterText: string,
  lineStart: number,
  lineEnd: number,
  quote: string,
): { ok: true } | { ok: false; code: 'LINE_OUT_OF_RANGE' | 'QUOTE_NOT_FOUND'; message: string } {
  const lines = splitChapterLines(chapterText)
  if (lineStart < 1 || lineEnd < lineStart || lineEnd > lines.length) {
    return {
      ok: false,
      code: 'LINE_OUT_OF_RANGE',
      message: `行号范围 ${lineStart}..${lineEnd} 越界（章节总行数 ${lines.length}）`,
    }
  }
  if (quote.trim().length === 0) {
    return { ok: false, code: 'QUOTE_NOT_FOUND', message: '原文短引不得为空或纯空白' }
  }
  const slice = lines.slice(lineStart - 1, lineEnd).join('\n')
  if (!slice.includes(quote)) {
    return {
      ok: false,
      code: 'QUOTE_NOT_FOUND',
      message: `原文短引未在行 ${lineStart}..${lineEnd} 中精确匹配: ${JSON.stringify(quote)}`,
    }
  }
  return { ok: true }
}

function readJsonFile(filePath: string): { ok: true; data: unknown } | { ok: false; error: string } {
  try {
    const raw = fs.readFileSync(filePath, 'utf8')
    return { ok: true, data: JSON.parse(raw) as unknown }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

function readJsonlLines(
  filePath: string,
): { ok: true; records: Array<{ line: number; raw: Record<string, unknown> }> } | { ok: false; error: string } {
  try {
    const raw = fs.readFileSync(filePath, 'utf8')
    const normalized = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
    const lines = normalized.split('\n')
    const records: Array<{ line: number; raw: Record<string, unknown> }> = []
    for (let i = 0; i < lines.length; i++) {
      const trimmed = lines[i].trim()
      if (!trimmed) continue
      const parsed: unknown = JSON.parse(trimmed)
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { ok: false, error: `第 ${i + 1} 行不是 JSON 对象` }
      }
      records.push({ line: i + 1, raw: parsed as Record<string, unknown> })
    }
    return { ok: true, records }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

function formatZodIssues(err: z.ZodError): string {
  return err.issues.map((i) => `${i.path.join('.') || '<root>'}: ${i.message}`).join('; ')
}

// ==================== 6. 偏序时间图（Partial-Order Timeline Graph） ====================

export type CompareResult = 'before' | 'same_or_concurrent' | 'after' | 'incomparable'

export interface TimelineGraph {
  anchorMap: Map<string, TimelineAnchor>
  classOf: Map<string, string>
  classes: string[][]
  reach: Map<string, Set<string>>
  cycleDetails: string[]
  compare(a: string, b: string): CompareResult
  hasAnchor(id: string): boolean
}

export function buildTimelineGraph(doc: TimelineAnchorsDoc): TimelineGraph {
  const anchorMap = new Map<string, TimelineAnchor>()
  const parent = new Map<string, string>()

  const find = (x: string): string => {
    let cur = x
    while (parent.get(cur) !== cur) {
      cur = parent.get(cur) ?? cur
    }
    let node = x
    while (parent.get(node) !== cur) {
      const next = parent.get(node) ?? cur
      parent.set(node, cur)
      node = next
    }
    return cur
  }
  const union = (a: string, b: string): void => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) {
      if (ra < rb) parent.set(rb, ra)
      else parent.set(ra, rb)
    }
  }

  for (const a of doc.anchors) {
    anchorMap.set(a.anchor_id, a)
    parent.set(a.anchor_id, a.anchor_id)
  }

  for (const e of doc.edges) {
    if (anchorMap.has(e.from_anchor_id) && anchorMap.has(e.to_anchor_id) && e.relation === 'concurrent') {
      union(e.from_anchor_id, e.to_anchor_id)
    }
  }

  const classOf = new Map<string, string>()
  const classMembers = new Map<string, string[]>()
  for (const a of doc.anchors) {
    const cls = find(a.anchor_id)
    classOf.set(a.anchor_id, cls)
    const list = classMembers.get(cls) ?? []
    list.push(a.anchor_id)
    classMembers.set(cls, list)
  }

  const adj = new Map<string, Set<string>>()
  for (const cls of classMembers.keys()) {
    adj.set(cls, new Set<string>())
  }

  const cycleDetails: string[] = []
  for (const e of doc.edges) {
    if (!anchorMap.has(e.from_anchor_id) || !anchorMap.has(e.to_anchor_id)) continue
    if (e.relation !== 'before') continue
    const fromCls = classOf.get(e.from_anchor_id)!
    const toCls = classOf.get(e.to_anchor_id)!
    if (fromCls === toCls) {
      cycleDetails.push(`边 ${e.edge_id}: ${e.from_anchor_id} 与 ${e.to_anchor_id} 属于同期等价类，却声明了 before 关系`)
      continue
    }
    adj.get(fromCls)!.add(toCls)
  }

  // Transitive closure via DFS
  const reach = new Map<string, Set<string>>()
  for (const start of classMembers.keys()) {
    const visited = new Set<string>()
    const stack = Array.from(adj.get(start) ?? [])
    while (stack.length > 0) {
      const cur = stack.pop()!
      if (visited.has(cur)) continue
      visited.add(cur)
      for (const nxt of adj.get(cur) ?? []) {
        if (!visited.has(nxt)) stack.push(nxt)
      }
    }
    if (visited.has(start)) {
      cycleDetails.push(`偏序环涉及锚点等价类 ${start}（成员: ${(classMembers.get(start) ?? []).join(', ')}）`)
    }
    reach.set(start, visited)
  }

  const compare = (a: string, b: string): CompareResult => {
    const ca = classOf.get(a)
    const cb = classOf.get(b)
    if (!ca || !cb) {
      throw new Error(`未知时间锚点：${!ca ? a : b}`)
    }
    if (ca === cb) return 'same_or_concurrent'
    if (reach.get(ca)?.has(cb)) return 'before'
    if (reach.get(cb)?.has(ca)) return 'after'
    return 'incomparable'
  }

  return {
    anchorMap,
    classOf,
    classes: Array.from(classMembers.values()),
    reach,
    cycleDetails,
    compare,
    hasAnchor: (id: string) => anchorMap.has(id),
  }
}

export function evaluateFactAtAnchor(
  fact: CanonicalFact,
  graph: TimelineGraph,
  queryAnchor: string,
): { status: 'active' | 'not_active' | 'uncertain'; reason: string } {
  const { valid_from: vf, valid_until: vu } = fact.effective_time

  const evalFrom = (): 'active' | 'not_active' | 'uncertain' => {
    if (vf.kind === 'before_story') return 'active'
    if (vf.kind === 'unknown') return 'uncertain'
    if (vf.kind === 'at') {
      const rel = graph.compare(vf.anchor_id, queryAnchor)
      if (rel === 'before' || rel === 'same_or_concurrent') return 'active'
      if (rel === 'after') return 'not_active'
      return 'uncertain'
    }
    // after(anchor_id): strictly after anchor
    const rel = graph.compare(vf.anchor_id, queryAnchor)
    if (rel === 'before') return 'active'
    if (rel === 'same_or_concurrent' || rel === 'after') return 'not_active'
    return 'uncertain'
  }

  const evalUntil = (): 'active' | 'not_active' | 'uncertain' => {
    if (vu.kind === 'open') return 'active'
    if (vu.kind === 'unknown') return 'uncertain'
    if (vu.kind === 'at') {
      // valid up to and including anchor
      const rel = graph.compare(queryAnchor, vu.anchor_id)
      if (rel === 'before' || rel === 'same_or_concurrent') return 'active'
      if (rel === 'after') return 'not_active'
      return 'uncertain'
    }
    // before(anchor_id): ceased strictly before anchor
    const rel = graph.compare(queryAnchor, vu.anchor_id)
    if (rel === 'before') return 'active'
    if (rel === 'same_or_concurrent' || rel === 'after') return 'not_active'
    return 'uncertain'
  }

  const fromRes = evalFrom()
  const untilRes = evalUntil()

  if (fromRes === 'not_active') return { status: 'not_active', reason: 'not_yet_effective' }
  if (untilRes === 'not_active') return { status: 'not_active', reason: 'expired' }
  if (fromRes === 'uncertain' && untilRes === 'uncertain') {
    return { status: 'uncertain', reason: 'effective_time_incomparable_or_unknown' }
  }
  if (fromRes === 'uncertain') {
    return { status: 'uncertain', reason: 'valid_from_incomparable_or_unknown' }
  }
  if (untilRes === 'uncertain') {
    return { status: 'uncertain', reason: 'valid_until_incomparable_or_unknown' }
  }
  return { status: 'active', reason: 'effective_at_anchor' }
}

export function evaluatePointAtAnchor(
  point: TemporalPoint,
  graph: TimelineGraph,
  queryAnchor: string,
): { status: 'occurred' | 'not_yet' | 'uncertain'; reason: string } {
  if (point.kind === 'unknown') {
    return { status: 'uncertain', reason: 'occurred_at_unknown' }
  }
  if (point.kind === 'at' || point.kind === 'concurrent') {
    const rel = graph.compare(point.anchor_id, queryAnchor)
    if (rel === 'before' || rel === 'same_or_concurrent') return { status: 'occurred', reason: 'at_or_before_anchor' }
    if (rel === 'after') return { status: 'not_yet', reason: 'after_anchor' }
    return { status: 'uncertain', reason: 'anchor_incomparable' }
  }
  if (point.kind === 'before') {
    const rel = graph.compare(point.anchor_id, queryAnchor)
    if (rel === 'before' || rel === 'same_or_concurrent') return { status: 'occurred', reason: 'bounded_before_anchor' }
    return { status: 'uncertain', reason: 'before_anchor_incomparable_or_undetermined' }
  }
  if (point.kind === 'after') {
    const rel = graph.compare(point.anchor_id, queryAnchor)
    if (rel === 'same_or_concurrent' || rel === 'after') return { status: 'not_yet', reason: 'after_query_anchor' }
    return { status: 'uncertain', reason: 'after_anchor_incomparable_or_undetermined' }
  }
  // between(start, end)
  const endRel = graph.compare(point.end_anchor_id, queryAnchor)
  if (endRel === 'before' || endRel === 'same_or_concurrent') return { status: 'occurred', reason: 'between_range_completed' }
  const startRel = graph.compare(queryAnchor, point.start_anchor_id)
  if (startRel === 'before' || startRel === 'same_or_concurrent') return { status: 'not_yet', reason: 'between_range_not_started' }
  return { status: 'uncertain', reason: 'between_range_incomparable' }
}

// ==================== 7. 全库校验引擎 ====================

export interface ValidateOptions {
  /** 若指定，仅校验指定 chapter_id 的 stage1 文件（仍会检查 manifest 与 canonical 若存在） */
  stage1OnlyChapter?: string
}

function createEmptyStats(): WikiStats {
  return {
    chapters: 0,
    stage1Chapters: 0,
    canonicalEntities: 0,
    canonicalFacts: 0,
    canonicalStateChanges: 0,
    canonicalUnresolved: 0,
    anchors: 0,
    edges: 0,
    verificationCounts: { candidate: 0, reviewed: 0, disputed: 0, superseded: 0, rejected: 0 },
    derivationCounts: { explicit_text: 0, cross_evidence_inference: 0 },
    evidenceCounts: {
      narrator_statement: 0,
      direct_event: 0,
      character_observation: 0,
      character_statement: 0,
      character_speculation: 0,
      rumor_or_document: 0,
    },
  }
}

export function validateCanonWiki(wikiDir: string, options: ValidateOptions = {}): ValidationReport {
  const errors: ValidationIssue[] = []
  const warnings: ValidationIssue[] = []
  const stats = createEmptyStats()
  const relPath = (p: string): string => path.relative(wikiDir, p).replace(/\\/g, '/')

  const addError = (code: string, file: string, message: string, line?: number, recordId?: string): void => {
    errors.push({ code, severity: 'error', file, line, recordId, message })
  }
  const addWarning = (code: string, file: string, message: string, line?: number, recordId?: string): void => {
    warnings.push({ code, severity: 'warning', file, line, recordId, message })
  }

  // 7.1 Manifest
  const manifestPath = path.join(wikiDir, 'manifest.json')
  const manifestRes = readJsonFile(manifestPath)
  if (!manifestRes.ok) {
    addError('MANIFEST_INVALID', 'manifest.json', `无法读取或解析 manifest.json: ${manifestRes.error}`)
    return { ok: false, errors, warnings, stats }
  }
  const manifestParsed = ManifestSchema.safeParse(manifestRes.data)
  if (!manifestParsed.success) {
    addError('SCHEMA_VALIDATION_ERROR', 'manifest.json', formatZodIssues(manifestParsed.error))
    return { ok: false, errors, warnings, stats }
  }
  const manifest = manifestParsed.data
  stats.chapters = manifest.chapters.length

  const chapterTextById = new Map<string, string>()
  const chapterOrderById = new Map<string, number>()
  for (const ch of manifest.chapters) {
    chapterOrderById.set(ch.chapter_id, ch.order)
    const absCh = path.resolve(wikiDir, ch.file)
    if (!fs.existsSync(absCh)) {
      addError('CHAPTER_FILE_MISSING', 'manifest.json', `章节文件不存在: ${ch.file}`, undefined, ch.chapter_id)
      continue
    }
    const text = fs.readFileSync(absCh, 'utf8')
    chapterTextById.set(ch.chapter_id, text)
    if (ch.sha256) {
      const actualHash = sha256Hex(fs.readFileSync(absCh))
      if (actualHash !== ch.sha256) {
        addError(
          'CHAPTER_HASH_MISMATCH',
          'manifest.json',
          `章节 ${ch.chapter_id} (${ch.file}) 的 sha256 不匹配（期望 ${ch.sha256}，实际 ${actualHash}）`,
          undefined,
          ch.chapter_id,
        )
      }
    }
  }

  // 7.2 Blind-test freeze hash verification
  if (manifest.blind_test_freeze) {
    for (const [chapterId, freeze] of Object.entries(manifest.blind_test_freeze)) {
      for (const [fileRel, expectedHash] of Object.entries(freeze.files)) {
        const abs = path.resolve(wikiDir, fileRel)
        if (!fs.existsSync(abs)) {
          addError('BLIND_FREEZE_TAMPERED', 'manifest.json', `盲测冻结文件缺失: ${fileRel}`, undefined, chapterId)
          continue
        }
        const actual = sha256Hex(fs.readFileSync(abs))
        if (actual !== expectedHash) {
          addError(
            'BLIND_FREEZE_TAMPERED',
            fileRel,
            `盲测冻结文件已被修改（${chapterId}）：期望 ${expectedHash}，实际 ${actual}`,
            undefined,
            chapterId,
          )
        }
      }
    }
  }

  // 7.3 Timeline Anchors
  const anchorsPath = path.join(wikiDir, 'timeline_anchors.json')
  let graph: TimelineGraph | null = null
  if (!fs.existsSync(anchorsPath)) {
    if (!options.stage1OnlyChapter) {
      addError('TIMELINE_MISSING', 'timeline_anchors.json', '缺少 timeline_anchors.json')
    }
  } else {
    const rawRes = readJsonFile(anchorsPath)
    if (!rawRes.ok) {
      addError('SCHEMA_VALIDATION_ERROR', 'timeline_anchors.json', `JSON 解析失败: ${rawRes.error}`)
    } else {
      const parsed = TimelineAnchorsDocSchema.safeParse(rawRes.data)
      if (!parsed.success) {
        addError('SCHEMA_VALIDATION_ERROR', 'timeline_anchors.json', formatZodIssues(parsed.error))
      } else {
        const anchorDoc = parsed.data
        stats.anchors = anchorDoc.anchors.length
        stats.edges = anchorDoc.edges.length
        const seenAnchors = new Set<string>()
        for (const a of anchorDoc.anchors) {
          if (seenAnchors.has(a.anchor_id)) {
            addError('DUPLICATE_ID', 'timeline_anchors.json', `重复 anchor_id: ${a.anchor_id}`, undefined, a.anchor_id)
          }
          seenAnchors.add(a.anchor_id)
        }
        for (const e of anchorDoc.edges) {
          if (!seenAnchors.has(e.from_anchor_id) || !seenAnchors.has(e.to_anchor_id)) {
            addError(
              'SCHEMA_VALIDATION_ERROR',
              'timeline_anchors.json',
              `边 ${e.edge_id} 引用了不存在的锚点（${e.from_anchor_id} -> ${e.to_anchor_id}）`,
              undefined,
              e.edge_id,
            )
          }
        }
        graph = buildTimelineGraph(anchorDoc)
        for (const detail of graph.cycleDetails) {
          addError('TIMELINE_CYCLE_ERROR', 'timeline_anchors.json', detail)
        }
      }
    }
  }

  const checkEvidenceQuote = (
    fileLabel: string,
    line: number | undefined,
    recordId: string,
    ev: { chapter_id: string; line_start: number; line_end: number; quote: string },
  ): void => {
    const text = chapterTextById.get(ev.chapter_id)
    if (text === undefined) {
      addError('CHAPTER_NOT_FOUND', fileLabel, `引文引用未知章节 ${ev.chapter_id}`, line, recordId)
      return
    }
    const check = verifyQuoteInChapter(text, ev.line_start, ev.line_end, ev.quote)
    if (!check.ok) {
      addError(check.code, fileLabel, `${recordId}: ${check.message}`, line, recordId)
    }
  }

  // 7.4 Stage 1 validation
  const stage1Root = path.join(wikiDir, 'stage1')
  if (fs.existsSync(stage1Root)) {
    const chapterDirs = fs
      .readdirSync(stage1Root, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort()
    const targetDirs = options.stage1OnlyChapter
      ? chapterDirs.filter((d) => d === options.stage1OnlyChapter)
      : chapterDirs
    stats.stage1Chapters = targetDirs.length

    for (const chId of targetDirs) {
      const chDir = path.join(stage1Root, chId)
      const filesSpec: Array<{ name: string; schema: z.ZodTypeAny; idKey: string }> = [
        { name: 'entities.jsonl', schema: Stage1EntitySchema, idKey: 'entity_id' },
        { name: 'facts.jsonl', schema: Stage1FactSchema, idKey: 'fact_id' },
        { name: 'state_changes.jsonl', schema: Stage1StateChangeSchema, idKey: 'change_id' },
        { name: 'unresolved.jsonl', schema: Stage1UnresolvedSchema, idKey: 'unresolved_id' },
      ]
      for (const spec of filesSpec) {
        const fp = path.join(chDir, spec.name)
        if (!fs.existsSync(fp)) continue
        const label = relPath(fp)
        const parsed = readJsonlLines(fp)
        if (!parsed.ok) {
          addError('JSONL_PARSE_ERROR', label, parsed.error)
          continue
        }
        for (const rec of parsed.records) {
          const rid = typeof rec.raw[spec.idKey] === 'string' ? (rec.raw[spec.idKey] as string) : undefined
          // Permission check FIRST so violations surface clearly
          const forbiddenFound = STAGE1_FORBIDDEN_KEYS.filter((k) => k in rec.raw)
          if (forbiddenFound.length > 0) {
            addError(
              'STAGE1_PERMISSION_VIOLATION',
              label,
              `阶段 1 记录禁止写入阶段 2 越权字段: ${forbiddenFound.join(', ')}`,
              rec.line,
              rid,
            )
          }
          const schemaRes = spec.schema.safeParse(rec.raw)
          if (!schemaRes.success) {
            addError('SCHEMA_VALIDATION_ERROR', label, formatZodIssues(schemaRes.error), rec.line, rid)
            continue
          }
          const val = schemaRes.data as { evidence?: { chapter_id: string; line_start: number; line_end: number; quote: string } }
          if (val.evidence) {
            checkEvidenceQuote(label, rec.line, rid ?? 'stage1', val.evidence)
          }
        }
      }
    }
  }

  // 7.5 Canonical validation
  const canonDir = path.join(wikiDir, 'canonical')
  if (!fs.existsSync(canonDir)) {
    if (!options.stage1OnlyChapter) {
      addError('CANONICAL_MISSING', 'canonical', '缺少 canonical/ 目录')
    }
  } else {
    const entities: CanonicalEntity[] = []
    const facts: CanonicalFact[] = []
    const stateChanges: CanonicalStateChange[] = []
    const unresolveds: CanonicalUnresolved[] = []

    const loadCanonical = <T>(
      fileName: string,
      schema: z.ZodType<T>,
      idKey: string,
      target: T[],
    ): Array<{ line: number; data: T; id: string }> => {
      const fp = path.join(canonDir, fileName)
      if (!fs.existsSync(fp)) return []
      const label = `canonical/${fileName}`
      const parsed = readJsonlLines(fp)
      if (!parsed.ok) {
        addError('JSONL_PARSE_ERROR', label, parsed.error)
        return []
      }
      const out: Array<{ line: number; data: T; id: string }> = []
      const seen = new Set<string>()
      for (const rec of parsed.records) {
        const id = typeof rec.raw[idKey] === 'string' ? (rec.raw[idKey] as string) : `<line-${rec.line}>`
        if (seen.has(id)) {
          addError('DUPLICATE_ID', label, `重复 ID: ${id}`, rec.line, id)
        }
        seen.add(id)
        const res = schema.safeParse(rec.raw)
        if (!res.success) {
          addError('SCHEMA_VALIDATION_ERROR', label, formatZodIssues(res.error), rec.line, id)
          continue
        }
        target.push(res.data)
        out.push({ line: rec.line, data: res.data, id })
      }
      return out
    }

    const entityRecs = loadCanonical('entities.jsonl', CanonicalEntitySchema, 'entity_id', entities)
    const factRecs = loadCanonical('facts.jsonl', CanonicalFactSchema, 'fact_id', facts)
    const changeRecs = loadCanonical('state_changes.jsonl', CanonicalStateChangeSchema, 'change_id', stateChanges)
    const unresolvedRecs = loadCanonical('unresolved.jsonl', CanonicalUnresolvedSchema, 'unresolved_id', unresolveds)

    stats.canonicalEntities = entities.length
    stats.canonicalFacts = facts.length
    stats.canonicalStateChanges = stateChanges.length
    stats.canonicalUnresolved = unresolveds.length

    const entityIds = new Set(entities.map((e) => e.entity_id))
    const factMap = new Map(facts.map((f) => [f.fact_id, f]))
    const unresolvedIds = new Set(unresolveds.map((u) => u.unresolved_id))

    // Entities evidence checks
    for (const { line, data, id } of entityRecs) {
      for (const ev of data.evidence) {
        checkEvidenceQuote('canonical/entities.jsonl', line, id, ev)
      }
      if (!chapterOrderById.has(data.first_disclosed_chapter)) {
        addError('CHAPTER_NOT_FOUND', 'canonical/entities.jsonl', `未知披露章节: ${data.first_disclosed_chapter}`, line, id)
      }
    }

    // Facts evidence + semantic/derivation/business rules
    for (const { line, data, id } of factRecs) {
      stats.verificationCounts[data.verification]++
      stats.derivationCounts[data.derivation]++
      stats.evidenceCounts[data.evidence_type]++

      if (!entityIds.has(data.subject_entity_id)) {
        addError('DANGLING_REF', 'canonical/facts.jsonl', `subject_entity_id 不存在: ${data.subject_entity_id}`, line, id)
      }
      if (!chapterOrderById.has(data.disclosed_in_chapter)) {
        addError('CHAPTER_NOT_FOUND', 'canonical/facts.jsonl', `未知披露章节: ${data.disclosed_in_chapter}`, line, id)
      }
      for (const ev of data.evidence) {
        checkEvidenceQuote('canonical/facts.jsonl', line, id, ev)
      }

      // Derivation rules
      if (data.derivation === 'explicit_text') {
        if (!data.evidence.some((e) => e.stance === 'support')) {
          addError('SCHEMA_VALIDATION_ERROR', 'canonical/facts.jsonl', 'explicit_text 事实必须至少包含 1 条 support 证据', line, id)
        }
      } else {
        // cross_evidence_inference cannot masquerade as explicit text and must be grounded
        const hasDerivedIds = (data.derived_from_fact_ids?.length ?? 0) >= 1
        const hasMultiEvidence = data.evidence.length >= 2
        if (!hasDerivedIds && !hasMultiEvidence) {
          addError(
            'UNGROUNDED_INFERENCE',
            'canonical/facts.jsonl',
            'cross_evidence_inference 必须提供 derived_from_fact_ids 或至少 2 条原始证据，禁止无依据归纳',
            line,
            id,
          )
        }
      }
      if (data.derived_from_fact_ids) {
        for (const depId of data.derived_from_fact_ids) {
          if (!factMap.has(depId)) {
            addError('DANGLING_REF', 'canonical/facts.jsonl', `derived_from_fact_ids 引用不存在: ${depId}`, line, id)
          }
        }
      }

      if (data.verification === 'superseded') {
        if (!data.superseded_by) {
          addError('SCHEMA_VALIDATION_ERROR', 'canonical/facts.jsonl', 'verification=superseded 必须填写 superseded_by', line, id)
        } else if (!factMap.has(data.superseded_by)) {
          addError('DANGLING_REF', 'canonical/facts.jsonl', `superseded_by 引用不存在: ${data.superseded_by}`, line, id)
        }
      }
      if (data.verification === 'disputed') {
        const hasOppose = data.evidence.some((e) => e.stance === 'oppose')
        const hasMultiEv = data.evidence.length >= 2 || (data.derived_from_fact_ids?.length ?? 0) >= 2
        if (!hasOppose && !hasMultiEv) {
          addError('SCHEMA_VALIDATION_ERROR', 'canonical/facts.jsonl', 'disputed 事实须保留至少 2 条证据或至少 1 条 oppose 证据', line, id)
        }
      }

      // Timeline anchor refs
      if (graph) {
        const { valid_from: vf, valid_until: vu } = data.effective_time
        if ((vf.kind === 'at' || vf.kind === 'after') && !graph.hasAnchor(vf.anchor_id)) {
          addError('DANGLING_REF', 'canonical/facts.jsonl', `effective_time.valid_from 引用未知锚点: ${vf.anchor_id}`, line, id)
        }
        if ((vu.kind === 'at' || vu.kind === 'before') && !graph.hasAnchor(vu.anchor_id)) {
          addError('DANGLING_REF', 'canonical/facts.jsonl', `effective_time.valid_until 引用未知锚点: ${vu.anchor_id}`, line, id)
        }
      }
    }

    // State changes validation
    for (const { line, data, id } of changeRecs) {
      if (!entityIds.has(data.subject_entity_id)) {
        addError('DANGLING_REF', 'canonical/state_changes.jsonl', `subject_entity_id 不存在: ${data.subject_entity_id}`, line, id)
      }
      if (data.object_entity_id && !entityIds.has(data.object_entity_id)) {
        addError('DANGLING_REF', 'canonical/state_changes.jsonl', `object_entity_id 不存在: ${data.object_entity_id}`, line, id)
      }
      if (data.category === 'epistemic_change') {
        if (!data.target_fact_id || !factMap.has(data.target_fact_id)) {
          addError('DANGLING_REF', 'canonical/state_changes.jsonl', 'epistemic_change 必须引用有效 target_fact_id', line, id)
        }
        if (!data.epistemic_status) {
          addError('SCHEMA_VALIDATION_ERROR', 'canonical/state_changes.jsonl', 'epistemic_change 必须填写 epistemic_status', line, id)
        }
      }
      if (data.category === 'unresolved_lifecycle') {
        if (!data.unresolved_id || !unresolvedIds.has(data.unresolved_id)) {
          addError('DANGLING_REF', 'canonical/state_changes.jsonl', 'unresolved_lifecycle 必须引用有效 unresolved_id', line, id)
        }
        if (!data.lifecycle_status) {
          addError('SCHEMA_VALIDATION_ERROR', 'canonical/state_changes.jsonl', 'unresolved_lifecycle 必须填写 lifecycle_status', line, id)
        }
      }
      if (!chapterOrderById.has(data.disclosed_in_chapter)) {
        addError('CHAPTER_NOT_FOUND', 'canonical/state_changes.jsonl', `未知披露章节: ${data.disclosed_in_chapter}`, line, id)
      }
      for (const ev of data.evidence) {
        checkEvidenceQuote('canonical/state_changes.jsonl', line, id, ev)
      }
      if (graph) {
        const pt = data.occurred_at
        if (pt.kind === 'at' || pt.kind === 'before' || pt.kind === 'after' || pt.kind === 'concurrent') {
          if (!graph.hasAnchor(pt.anchor_id)) {
            addError('DANGLING_REF', 'canonical/state_changes.jsonl', `occurred_at 引用未知锚点: ${pt.anchor_id}`, line, id)
          }
        } else if (pt.kind === 'between') {
          if (!graph.hasAnchor(pt.start_anchor_id) || !graph.hasAnchor(pt.end_anchor_id)) {
            addError('DANGLING_REF', 'canonical/state_changes.jsonl', `occurred_at.between 引用未知锚点`, line, id)
          }
        }
      }
    }

    // Unresolved validation
    for (const { line, data, id } of unresolvedRecs) {
      for (const rid of data.related_entity_ids) {
        if (!entityIds.has(rid)) {
          addError('DANGLING_REF', 'canonical/unresolved.jsonl', `related_entity_ids 引用不存在: ${rid}`, line, id)
        }
      }
      if (!chapterOrderById.has(data.disclosed_in_chapter)) {
        addError('CHAPTER_NOT_FOUND', 'canonical/unresolved.jsonl', `未知披露章节: ${data.disclosed_in_chapter}`, line, id)
      }
      for (const ev of data.evidence) {
        checkEvidenceQuote('canonical/unresolved.jsonl', line, id, ev)
      }
      if (graph) {
        const pt = data.introduced_at
        if (pt.kind === 'at' || pt.kind === 'before' || pt.kind === 'after' || pt.kind === 'concurrent') {
          if (!graph.hasAnchor(pt.anchor_id)) {
            addError('DANGLING_REF', 'canonical/unresolved.jsonl', `introduced_at 引用未知锚点: ${pt.anchor_id}`, line, id)
          }
        } else if (pt.kind === 'between') {
          if (!graph.hasAnchor(pt.start_anchor_id) || !graph.hasAnchor(pt.end_anchor_id)) {
            addError('DANGLING_REF', 'canonical/unresolved.jsonl', `introduced_at.between 引用未知锚点`, line, id)
          }
        }
      }
    }

    // Asset trace map validation (optional)
    const tracePath = path.join(wikiDir, 'asset-trace-map.json')
    if (fs.existsSync(tracePath)) {
      const rawRes = readJsonFile(tracePath)
      if (!rawRes.ok) {
        addError('SCHEMA_VALIDATION_ERROR', 'asset-trace-map.json', `JSON 解析失败: ${rawRes.error}`)
      } else {
        const parsed = AssetTraceMapSchema.safeParse(rawRes.data)
        if (!parsed.success) {
          addError('SCHEMA_VALIDATION_ERROR', 'asset-trace-map.json', formatZodIssues(parsed.error))
        } else {
          for (const item of parsed.data.design_items) {
            for (const fid of item.fact_ids) {
              const fact = factMap.get(fid)
              if (!fact) {
                addError('DANGLING_REF', 'asset-trace-map.json', `设计条目 ${item.design_id} 引用了不存在事实 ${fid}`, undefined, item.design_id)
              } else if (item.status === 'active' && (fact.verification === 'disputed' || fact.verification === 'superseded' || fact.verification === 'rejected')) {
                addWarning(
                  'TRACE_FACT_REQUIRES_REVIEW',
                  'asset-trace-map.json',
                  `活跃设计条目 ${item.design_id} 引用了 ${fact.verification} 事实 ${fid}，需复审`,
                  undefined,
                  item.design_id,
                )
              }
            }
            for (const uid of item.unresolved_ids) {
              if (!unresolvedIds.has(uid)) {
                addError('DANGLING_REF', 'asset-trace-map.json', `设计条目 ${item.design_id} 引用了不存在未决事项 ${uid}`, undefined, item.design_id)
              }
            }
          }
        }
      }
    }
  }

  return { ok: errors.length === 0, errors, warnings, stats }
}

// ==================== 8. 工作区加载器 ====================

export interface LoadedCanonWiki {
  wikiDir: string
  manifest: ManifestDoc
  anchorsDoc: TimelineAnchorsDoc
  graph: TimelineGraph
  entities: CanonicalEntity[]
  facts: CanonicalFact[]
  stateChanges: CanonicalStateChange[]
  unresolved: CanonicalUnresolved[]
  traceMap: AssetTraceMap | null
}

export function loadCanonWiki(wikiDir: string): LoadedCanonWiki {
  const manifestRes = readJsonFile(path.join(wikiDir, 'manifest.json'))
  if (!manifestRes.ok) throw new Error(`无法读取 manifest.json: ${manifestRes.error}`)
  const manifest = ManifestSchema.parse(manifestRes.data)

  const anchorsRes = readJsonFile(path.join(wikiDir, 'timeline_anchors.json'))
  if (!anchorsRes.ok) throw new Error(`无法读取 timeline_anchors.json: ${anchorsRes.error}`)
  const anchorsDoc = TimelineAnchorsDocSchema.parse(anchorsRes.data)
  const graph = buildTimelineGraph(anchorsDoc)

  const loadJsonl = <T>(rel: string, schema: z.ZodType<T>): T[] => {
    const fp = path.join(wikiDir, rel)
    if (!fs.existsSync(fp)) return []
    const parsed = readJsonlLines(fp)
    if (!parsed.ok) throw new Error(`读取 ${rel} 失败: ${parsed.error}`)
    return parsed.records.map((r) => schema.parse(r.raw))
  }

  const entities = loadJsonl('canonical/entities.jsonl', CanonicalEntitySchema)
  const facts = loadJsonl('canonical/facts.jsonl', CanonicalFactSchema)
  const stateChanges = loadJsonl('canonical/state_changes.jsonl', CanonicalStateChangeSchema)
  const unresolved = loadJsonl('canonical/unresolved.jsonl', CanonicalUnresolvedSchema)

  let traceMap: AssetTraceMap | null = null
  const tracePath = path.join(wikiDir, 'asset-trace-map.json')
  if (fs.existsSync(tracePath)) {
    const tRes = readJsonFile(tracePath)
    if (tRes.ok) {
      traceMap = AssetTraceMapSchema.parse(tRes.data)
    }
  }

  return { wikiDir, manifest, anchorsDoc, graph, entities, facts, stateChanges, unresolved, traceMap }
}

// ==================== 9. 三视角历史切片引擎 ====================

export interface ReaderSliceResult {
  view: 'reader'
  chapterId: string
  chapterOrder: number
  disclosedFacts: Array<{
    fact_id: string
    summary: string
    subject_entity_id: string
    derivation: Derivation
    evidence_type: EvidenceType
    verification: Verification
    disclosed_in_chapter: string
    later_superseded: boolean
  }>
  disclosedStateChanges: Array<{
    change_id: string
    category: StateChangeCategory
    subject_entity_id: string
    summary: string
    epistemic_status?: EpistemicStatus
    lifecycle_status?: LifecycleStatus
    disclosed_in_chapter: string
  }>
  disclosedUnresolved: Array<{
    unresolved_id: string
    item_type: UnresolvedType
    title: string
    lifecycle_status: LifecycleStatus
    disclosed_in_chapter: string
  }>
}

export interface ObjectiveSliceResult {
  view: 'objective'
  anchorId: string
  activeFacts: Array<{
    fact_id: string
    subject_entity_id: string
    predicate: string
    value: string
    domain: Domain
    summary: string
    derivation: Derivation
    evidence_type: EvidenceType
    disclosed_in_chapter: string
  }>
  disputedFacts: Array<{
    fact_id: string
    summary: string
    temporal_status: 'active' | 'uncertain'
    reason: string
  }>
  uncertainFacts: Array<{
    fact_id: string
    summary: string
    verification: Verification
    reason: string
  }>
  entityStates: Record<
    string,
    {
      latestState?: {
        change_id: string
        category: StateChangeCategory
        summary: string
        to_value?: string
        occurred_at: TemporalPoint
      }
      history: Array<{
        change_id: string
        category: StateChangeCategory
        summary: string
        from_value?: string
        to_value?: string
        occurred_at: TemporalPoint
      }>
      uncertainChanges: Array<{
        change_id: string
        category: StateChangeCategory
        summary: string
        reason: string
      }>
      concurrentConflict?: boolean
    }
  >
  unresolvedStates: Record<
    string,
    {
      title: string
      item_type: UnresolvedType
      lifecycle_status: LifecycleStatus | 'not_yet_introduced' | 'uncertain'
      history: Array<{
        change_id: string
        lifecycle_status: LifecycleStatus
        summary: string
      }>
      uncertainChanges: Array<{
        change_id: string
        lifecycle_status: LifecycleStatus
        summary: string
        reason: string
      }>
    }
  >
  supersededHistory: Array<{
    fact_id: string
    summary: string
    superseded_by: string
  }>
}

export interface EpistemicSliceResult {
  view: 'epistemic'
  anchorId: string
  characterId: string
  beliefs: Record<
    string,
    {
      target_fact_id: string
      epistemic_status: EpistemicStatus
      belief_summary: string
      from_value?: string
      to_value?: string
      evidence_change_id: string
      occurred_at: TemporalPoint
      history: Array<{
        change_id: string
        epistemic_status: EpistemicStatus
        summary: string
      }>
    }
  >
  uncertainBeliefs: Array<{
    target_fact_id: string
    candidates: Array<{
      change_id: string
      epistemic_status: EpistemicStatus
      summary: string
      reason: string
    }>
  }>
}

export function queryReaderSlice(wiki: LoadedCanonWiki, chapterId: string): ReaderSliceResult {
  const chapter = wiki.manifest.chapters.find((c) => c.chapter_id === chapterId)
  if (!chapter) throw new Error(`未知章节: ${chapterId}`)
  const queryOrder = chapter.order
  const orderMap = new Map(wiki.manifest.chapters.map((c) => [c.chapter_id, c.order]))
  const orderOf = (cid: string): number => orderMap.get(cid) ?? Number.MAX_SAFE_INTEGER

  const disclosedFacts = wiki.facts
    .filter((f) => orderOf(f.disclosed_in_chapter) <= queryOrder && f.verification !== 'rejected')
    .map((f) => ({
      fact_id: f.fact_id,
      summary: f.summary,
      subject_entity_id: f.subject_entity_id,
      derivation: f.derivation,
      evidence_type: f.evidence_type,
      verification: f.verification,
      disclosed_in_chapter: f.disclosed_in_chapter,
      later_superseded: f.verification === 'superseded',
    }))

  const disclosedStateChanges = wiki.stateChanges
    .filter((sc) => orderOf(sc.disclosed_in_chapter) <= queryOrder)
    .map((sc) => ({
      change_id: sc.change_id,
      category: sc.category,
      subject_entity_id: sc.subject_entity_id,
      summary: sc.summary,
      epistemic_status: sc.epistemic_status,
      lifecycle_status: sc.lifecycle_status,
      disclosed_in_chapter: sc.disclosed_in_chapter,
    }))

  const disclosedUnresolved = wiki.unresolved
    .filter((u) => orderOf(u.disclosed_in_chapter) <= queryOrder)
    .map((u) => {
      let status: LifecycleStatus = u.initial_lifecycle_status
      const lifecycleChanges = wiki.stateChanges
        .filter(
          (sc) =>
            sc.category === 'unresolved_lifecycle' &&
            sc.unresolved_id === u.unresolved_id &&
            sc.lifecycle_status !== undefined &&
            orderOf(sc.disclosed_in_chapter) <= queryOrder,
        )
        .sort((a, b) => orderOf(a.disclosed_in_chapter) - orderOf(b.disclosed_in_chapter))
      for (const sc of lifecycleChanges) {
        if (sc.lifecycle_status) status = sc.lifecycle_status
      }
      return {
        unresolved_id: u.unresolved_id,
        item_type: u.item_type,
        title: u.title,
        lifecycle_status: status,
        disclosed_in_chapter: u.disclosed_in_chapter,
      }
    })

  return {
    view: 'reader',
    chapterId,
    chapterOrder: queryOrder,
    disclosedFacts,
    disclosedStateChanges,
    disclosedUnresolved,
  }
}

export function queryObjectiveSlice(wiki: LoadedCanonWiki, anchorId: string): ObjectiveSliceResult {
  if (!wiki.graph.hasAnchor(anchorId)) {
    throw new Error(`未知时间锚点: ${anchorId}`)
  }

  const activeFacts: ObjectiveSliceResult['activeFacts'] = []
  const disputedFacts: ObjectiveSliceResult['disputedFacts'] = []
  const uncertainFacts: ObjectiveSliceResult['uncertainFacts'] = []
  const supersededHistory: ObjectiveSliceResult['supersededHistory'] = []

  for (const fact of wiki.facts) {
    if (fact.verification === 'rejected') continue
    if (fact.verification === 'superseded') {
      supersededHistory.push({
        fact_id: fact.fact_id,
        summary: fact.summary,
        superseded_by: fact.superseded_by ?? '',
      })
      continue
    }
    const evalRes = evaluateFactAtAnchor(fact, wiki.graph, anchorId)
    if (fact.verification === 'disputed') {
      if (evalRes.status !== 'not_active') {
        disputedFacts.push({
          fact_id: fact.fact_id,
          summary: fact.summary,
          temporal_status: evalRes.status,
          reason: evalRes.reason,
        })
      }
      continue
    }
    if (fact.verification === 'candidate') {
      if (evalRes.status !== 'not_active') {
        uncertainFacts.push({
          fact_id: fact.fact_id,
          summary: fact.summary,
          verification: fact.verification,
          reason: `verification_candidate:${evalRes.reason}`,
        })
      }
      continue
    }
    if (evalRes.status === 'active') {
      activeFacts.push({
        fact_id: fact.fact_id,
        subject_entity_id: fact.subject_entity_id,
        predicate: fact.predicate,
        value: fact.value,
        domain: fact.domain,
        summary: fact.summary,
        derivation: fact.derivation,
        evidence_type: fact.evidence_type,
        disclosed_in_chapter: fact.disclosed_in_chapter,
      })
    } else if (evalRes.status === 'uncertain') {
      uncertainFacts.push({
        fact_id: fact.fact_id,
        summary: fact.summary,
        verification: fact.verification,
        reason: evalRes.reason,
      })
    }
  }

  const entityStates: ObjectiveSliceResult['entityStates'] = {}
  const unresolvedStates: ObjectiveSliceResult['unresolvedStates'] = {}

  // Initialize unresolved entries
  for (const u of wiki.unresolved) {
    const introEval = evaluatePointAtAnchor(u.introduced_at, wiki.graph, anchorId)
    unresolvedStates[u.unresolved_id] = {
      title: u.title,
      item_type: u.item_type,
      lifecycle_status:
        introEval.status === 'not_yet'
          ? 'not_yet_introduced'
          : introEval.status === 'uncertain'
            ? 'uncertain'
            : u.initial_lifecycle_status,
      history: [],
      uncertainChanges: [],
    }
  }

  // Evaluate non-epistemic state changes
  for (const sc of wiki.stateChanges) {
    if (sc.category === 'epistemic_change') continue
    const evalRes = evaluatePointAtAnchor(sc.occurred_at, wiki.graph, anchorId)
    if (evalRes.status === 'not_yet') continue

    if (sc.category === 'unresolved_lifecycle' && sc.unresolved_id && sc.lifecycle_status) {
      const bucket = unresolvedStates[sc.unresolved_id]
      if (!bucket) continue
      if (evalRes.status === 'uncertain') {
        bucket.uncertainChanges.push({
          change_id: sc.change_id,
          lifecycle_status: sc.lifecycle_status,
          summary: sc.summary,
          reason: evalRes.reason,
        })
      } else {
        bucket.history.push({
          change_id: sc.change_id,
          lifecycle_status: sc.lifecycle_status,
          summary: sc.summary,
        })
      }
      continue
    }

    const bucket = entityStates[sc.subject_entity_id] ?? {
      history: [],
      uncertainChanges: [],
    }
    entityStates[sc.subject_entity_id] = bucket
    if (evalRes.status === 'uncertain') {
      bucket.uncertainChanges.push({
        change_id: sc.change_id,
        category: sc.category,
        summary: sc.summary,
        reason: evalRes.reason,
      })
    } else {
      bucket.history.push({
        change_id: sc.change_id,
        category: sc.category,
        summary: sc.summary,
        from_value: sc.from_value,
        to_value: sc.to_value,
        occurred_at: sc.occurred_at,
      })
    }
  }

  // Resolve latest deterministic state for each entity & unresolved
  const pointAnchorOf = (pt: TemporalPoint): string | null => {
    if (pt.kind === 'at' || pt.kind === 'concurrent' || pt.kind === 'before' || pt.kind === 'after') {
      return pt.anchor_id
    }
    return null
  }

  for (const bucket of Object.values(entityStates)) {
    if (bucket.history.length === 0) continue
    // Check pairwise comparability among occurred changes
    let hasIncomparable = false
    for (let i = 0; i < bucket.history.length; i++) {
      for (let j = i + 1; j < bucket.history.length; j++) {
        const ai = pointAnchorOf(bucket.history[i].occurred_at)
        const aj = pointAnchorOf(bucket.history[j].occurred_at)
        if (!ai || !aj || wiki.graph.compare(ai, aj) === 'incomparable') {
          hasIncomparable = true
        }
      }
    }
    if (hasIncomparable) {
      bucket.concurrentConflict = true
      // Still pick a deterministic fallback sorted by change_id, but flag conflict
      const sorted = [...bucket.history].sort((a, b) => a.change_id.localeCompare(b.change_id))
      const last = sorted[sorted.length - 1]
      bucket.latestState = {
        change_id: last.change_id,
        category: last.category,
        summary: last.summary,
        to_value: last.to_value,
        occurred_at: last.occurred_at,
      }
    } else {
      // Topological pick: find element that is after all others
      let latest = bucket.history[0]
      for (let i = 1; i < bucket.history.length; i++) {
        const cand = bucket.history[i]
        const aLatest = pointAnchorOf(latest.occurred_at)
        const aCand = pointAnchorOf(cand.occurred_at)
        if (aLatest && aCand) {
          const cmp = wiki.graph.compare(aLatest, aCand)
          if (cmp === 'before') latest = cand
        }
      }
      bucket.latestState = {
        change_id: latest.change_id,
        category: latest.category,
        summary: latest.summary,
        to_value: latest.to_value,
        occurred_at: latest.occurred_at,
      }
    }
  }

  // Resolve lifecycle status per unresolved item using state_changes occurred_at order
  for (const [uid, bucket] of Object.entries(unresolvedStates)) {
    const u = wiki.unresolved.find((item) => item.unresolved_id === uid)
    if (!u) continue
    // Collect all occurred lifecycle changes directly from stateChanges for order comparison
    const rawOccurred = wiki.stateChanges.filter(
      (sc) =>
        sc.category === 'unresolved_lifecycle' &&
        sc.unresolved_id === uid &&
        sc.lifecycle_status !== undefined &&
        evaluatePointAtAnchor(sc.occurred_at, wiki.graph, anchorId).status === 'occurred',
    )
    if (rawOccurred.length === 0) {
      if (bucket.lifecycle_status !== 'not_yet_introduced' && bucket.lifecycle_status !== 'uncertain') {
        bucket.lifecycle_status = u.initial_lifecycle_status
      }
      continue
    }
    let hasIncomparable = false
    for (let i = 0; i < rawOccurred.length; i++) {
      for (let j = i + 1; j < rawOccurred.length; j++) {
        const ai = pointAnchorOf(rawOccurred[i].occurred_at)
        const aj = pointAnchorOf(rawOccurred[j].occurred_at)
        if (!ai || !aj || wiki.graph.compare(ai, aj) === 'incomparable') {
          hasIncomparable = true
        }
      }
    }
    if (hasIncomparable) {
      bucket.lifecycle_status = 'uncertain'
    } else {
      let latest = rawOccurred[0]
      for (let i = 1; i < rawOccurred.length; i++) {
        const cand = rawOccurred[i]
        const aLatest = pointAnchorOf(latest.occurred_at)
        const aCand = pointAnchorOf(cand.occurred_at)
        if (aLatest && aCand) {
          if (wiki.graph.compare(aLatest, aCand) === 'before') latest = cand
        }
      }
      bucket.lifecycle_status = latest.lifecycle_status ?? u.initial_lifecycle_status
    }
  }

  return {
    view: 'objective',
    anchorId,
    activeFacts,
    disputedFacts,
    uncertainFacts,
    entityStates,
    unresolvedStates,
    supersededHistory,
  }
}

export function queryEpistemicSlice(
  wiki: LoadedCanonWiki,
  anchorId: string,
  characterId: string,
): EpistemicSliceResult {
  if (!wiki.graph.hasAnchor(anchorId)) {
    throw new Error(`未知时间锚点: ${anchorId}`)
  }
  if (!wiki.entities.some((e) => e.entity_id === characterId)) {
    throw new Error(`未知实体: ${characterId}`)
  }

  const epistemicChanges = wiki.stateChanges.filter(
    (sc) => sc.category === 'epistemic_change' && sc.subject_entity_id === characterId && sc.target_fact_id,
  )

  const byTargetOccurred = new Map<string, CanonicalStateChange[]>()
  const byTargetUncertain = new Map<string, Array<{ change: CanonicalStateChange; reason: string }>>()

  for (const sc of epistemicChanges) {
    const fid = sc.target_fact_id!
    const evalRes = evaluatePointAtAnchor(sc.occurred_at, wiki.graph, anchorId)
    if (evalRes.status === 'not_yet') continue
    if (evalRes.status === 'uncertain') {
      const list = byTargetUncertain.get(fid) ?? []
      list.push({ change: sc, reason: evalRes.reason })
      byTargetUncertain.set(fid, list)
    } else {
      const list = byTargetOccurred.get(fid) ?? []
      list.push(sc)
      byTargetOccurred.set(fid, list)
    }
  }

  const beliefs: EpistemicSliceResult['beliefs'] = {}
  const uncertainBeliefs: EpistemicSliceResult['uncertainBeliefs'] = []

  const allTargets = new Set([...byTargetOccurred.keys(), ...byTargetUncertain.keys()])
  for (const fid of allTargets) {
    const occurred = byTargetOccurred.get(fid) ?? []
    const uncertain = byTargetUncertain.get(fid) ?? []

    if (occurred.length === 0) {
      uncertainBeliefs.push({
        target_fact_id: fid,
        candidates: uncertain.map((u) => ({
          change_id: u.change.change_id,
          epistemic_status: u.change.epistemic_status ?? 'unaware',
          summary: u.change.summary,
          reason: u.reason,
        })),
      })
      continue
    }

    // Check pairwise comparability among occurred epistemic changes
    let hasIncomparable = false
    for (let i = 0; i < occurred.length; i++) {
      for (let j = i + 1; j < occurred.length; j++) {
        const pi = occurred[i].occurred_at
        const pj = occurred[j].occurred_at
        const ai = pi.kind === 'at' || pi.kind === 'concurrent' || pi.kind === 'before' || pi.kind === 'after' ? pi.anchor_id : null
        const aj = pj.kind === 'at' || pj.kind === 'concurrent' || pj.kind === 'before' || pj.kind === 'after' ? pj.anchor_id : null
        if (!ai || !aj || wiki.graph.compare(ai, aj) === 'incomparable') {
          hasIncomparable = true
        }
      }
    }

    if (hasIncomparable) {
      uncertainBeliefs.push({
        target_fact_id: fid,
        candidates: occurred.map((c) => ({
          change_id: c.change_id,
          epistemic_status: c.epistemic_status ?? 'unaware',
          summary: c.summary,
          reason: 'incomparable_belief_changes_at_anchor',
        })),
      })
      continue
    }

    // Pick latest
    let latest = occurred[0]
    for (let i = 1; i < occurred.length; i++) {
      const cand = occurred[i]
      const pLatest = latest.occurred_at
      const pCand = cand.occurred_at
      const aLatest = pLatest.kind === 'at' || pLatest.kind === 'concurrent' || pLatest.kind === 'before' || pLatest.kind === 'after' ? pLatest.anchor_id : null
      const aCand = pCand.kind === 'at' || pCand.kind === 'concurrent' || pCand.kind === 'before' || pCand.kind === 'after' ? pCand.anchor_id : null
      if (aLatest && aCand && wiki.graph.compare(aLatest, aCand) === 'before') {
        latest = cand
      }
    }

    beliefs[fid] = {
      target_fact_id: fid,
      epistemic_status: latest.epistemic_status ?? 'unaware',
      belief_summary: latest.summary,
      from_value: latest.from_value,
      to_value: latest.to_value,
      evidence_change_id: latest.change_id,
      occurred_at: latest.occurred_at,
      history: occurred.map((c) => ({
        change_id: c.change_id,
        epistemic_status: c.epistemic_status ?? 'unaware',
        summary: c.summary,
      })),
    }
  }

  return {
    view: 'epistemic',
    anchorId,
    characterId,
    beliefs,
    uncertainBeliefs,
  }
}

export function queryHistoricalSlice(
  wikiDir: string,
  query:
    | { view: 'reader'; chapterId: string }
    | { view: 'objective'; anchorId: string }
    | { view: 'epistemic'; anchorId: string; characterId: string },
): ReaderSliceResult | ObjectiveSliceResult | EpistemicSliceResult {
  const wiki = loadCanonWiki(wikiDir)
  if (query.view === 'reader') return queryReaderSlice(wiki, query.chapterId)
  if (query.view === 'objective') return queryObjectiveSlice(wiki, query.anchorId)
  return queryEpistemicSlice(wiki, query.anchorId, query.characterId)
}

// ==================== 10. 单源 Markdown Wiki 渲染 ====================

export interface RenderResult {
  outDir: string
  files: string[]
}

export function renderMarkdownWiki(wikiDir: string, outDir?: string): RenderResult {
  const wiki = loadCanonWiki(wikiDir)
  const targetDir = outDir ? path.resolve(outDir) : path.join(wikiDir, 'rendered')
  fs.mkdirSync(targetDir, { recursive: true })

  const entityName = new Map(wiki.entities.map((e) => [e.entity_id, e.canonical_name]))
  const headerBanner = (title: string): string =>
    `# ${title}\n\n> **本文件由离线脚本从 canonical/ 与 control JSON 单源渲染，严禁手工编辑。**\n> 作品：\`${wiki.manifest.title}\`（\`${wiki.manifest.work_id}\`）\n`

  // 1. README.md
  const reviewedCount = wiki.facts.filter((f) => f.verification === 'reviewed').length
  const disputedCount = wiki.facts.filter((f) => f.verification === 'disputed').length
  const supersededCount = wiki.facts.filter((f) => f.verification === 'superseded').length
  const inferenceCount = wiki.facts.filter((f) => f.derivation === 'cross_evidence_inference').length
  const readme = [
    headerBanner('原著事实 Wiki 总览'),
    '',
    '## 基本统计',
    '',
    '| 项目 | 数量 |',
    '| :--- | :---: |',
    `| 已登记章节 | ${wiki.manifest.chapters.length} |`,
    `| 时间锚点 / 偏序边 | ${wiki.anchorsDoc.anchors.length} / ${wiki.anchorsDoc.edges.length} |`,
    `| 实体 | ${wiki.entities.length} |`,
    `| 原子事实 | ${wiki.facts.length}（reviewed ${reviewedCount} / disputed ${disputedCount} / superseded ${supersededCount}） |`,
    `| 其中跨证据归纳（cross_evidence_inference） | ${inferenceCount} |`,
    `| 状态/认知/生命周期变迁 | ${wiki.stateChanges.length} |`,
    `| 未决事项与伏笔 | ${wiki.unresolved.length} |`,
    '',
    '## 子页面导航',
    '',
    '- [entities.md](./entities.md) — 实体与事实档案',
    '- [timeline.md](./timeline.md) — 偏序时间锚点与事件变迁',
    '- [unresolved.md](./unresolved.md) — 伏笔与未决事项生命周期',
    '- [audit-report.md](./audit-report.md) — 冲突、归纳与勘误审计清单',
    '',
  ].join('\n')

  // 2. entities.md
  const entLines: string[] = [headerBanner('实体与原子事实档案'), '']
  for (const ent of wiki.entities) {
    entLines.push(`## ${ent.canonical_name}（\`${ent.entity_id}\`）`)
    entLines.push('')
    entLines.push(`- **类型**：\`${ent.kind}\` ｜ **首次披露**：\`${ent.first_disclosed_chapter}\` ｜ **别名**：${ent.aliases.length > 0 ? ent.aliases.join('、') : '无'}`)
    entLines.push(`- **摘要**：${ent.summary}`)
    const entFacts = wiki.facts.filter((f) => f.subject_entity_id === ent.entity_id)
    if (entFacts.length > 0) {
      entLines.push('')
      entLines.push('| Fact ID | 谓词 | 取值 | 形成方式 | 核实状态 | 证据性质 | 披露章 |')
      entLines.push('| :--- | :--- | :--- | :---: | :---: | :--- | :---: |')
      for (const f of entFacts) {
        entLines.push(
          `| \`${f.fact_id}\` | ${f.predicate} | ${f.value.replace(/\|/g, '\\|')} | \`${f.derivation}\` | \`${f.verification}\` | \`${f.evidence_type}\` | ${f.disclosed_in_chapter} |`,
        )
      }
    }
    entLines.push('')
  }
  const entitiesMd = entLines.join('\n')

  // 3. timeline.md
  const tlLines: string[] = [headerBanner('偏序时间锚点与变迁时间线'), '']
  tlLines.push('## 时间锚点')
  tlLines.push('')
  tlLines.push('| 锚点 ID | 标签 | 披露章 | 摘要 |')
  tlLines.push('| :--- | :--- | :---: | :--- |')
  for (const a of wiki.anchorsDoc.anchors) {
    tlLines.push(`| \`${a.anchor_id}\` | ${a.label} | ${a.disclosed_in_chapter ?? '-'} | ${a.summary} |`)
  }
  tlLines.push('')
  tlLines.push('## 偏序关系边')
  tlLines.push('')
  if (wiki.anchorsDoc.edges.length === 0) {
    tlLines.push('（无显式边）')
  } else {
    for (const e of wiki.anchorsDoc.edges) {
      tlLines.push(`- \`${e.edge_id}\`：\`${e.from_anchor_id}\` **${e.relation}** \`${e.to_anchor_id}\`${e.note ? `（${e.note}）` : ''}`)
    }
  }
  tlLines.push('')
  tlLines.push('## 状态 / 认知 / 生命周期变迁记录')
  tlLines.push('')
  for (const sc of wiki.stateChanges) {
    const subj = entityName.get(sc.subject_entity_id) ?? sc.subject_entity_id
    tlLines.push(`- \`${sc.change_id}\` [${sc.category}] ${subj}：${sc.summary}（披露：${sc.disclosed_in_chapter}）`)
  }
  tlLines.push('')
  const timelineMd = tlLines.join('\n')

  // 4. unresolved.md
  const unLines: string[] = [headerBanner('伏笔与未决事项生命周期'), '']
  for (const u of wiki.unresolved) {
    unLines.push(`## ${u.title}（\`${u.unresolved_id}\`）`)
    unLines.push('')
    unLines.push(`- **内容类型**：\`${u.item_type}\` ｜ **初始生命周期**：\`${u.initial_lifecycle_status}\` ｜ **披露章**：${u.disclosed_in_chapter}`)
    unLines.push(`- **详情**：${u.detail}`)
    const lcChanges = wiki.stateChanges.filter((sc) => sc.category === 'unresolved_lifecycle' && sc.unresolved_id === u.unresolved_id)
    if (lcChanges.length > 0) {
      unLines.push('- **生命周期变迁历史**：')
      for (const sc of lcChanges) {
        unLines.push(`  - \`${sc.change_id}\` → \`${sc.lifecycle_status}\`：${sc.summary}（披露：${sc.disclosed_in_chapter}）`)
      }
    }
    unLines.push('')
  }
  const unresolvedMd = unLines.join('\n')

  // 5. audit-report.md
  const audLines: string[] = [headerBanner('Wiki 审计报告（冲突 / 归纳 / 勘误 / 疑点）'), '']
  audLines.push('## 1. 争议事实（disputed）')
  audLines.push('')
  const disputedFacts = wiki.facts.filter((f) => f.verification === 'disputed')
  if (disputedFacts.length === 0) {
    audLines.push('（无）')
  } else {
    for (const f of disputedFacts) {
      audLines.push(`- \`${f.fact_id}\`：${f.summary}（证据数：${f.evidence.length}）`)
      for (const ev of f.evidence) {
        audLines.push(`  - [${ev.stance}] ${ev.chapter_id}:L${ev.line_start}-L${ev.line_end}（${ev.evidence_type}）：${ev.quote}`)
      }
    }
  }
  audLines.push('')
  audLines.push('## 2. 已被勘误替代的旧事实（superseded）')
  audLines.push('')
  const supersededFacts = wiki.facts.filter((f) => f.verification === 'superseded')
  if (supersededFacts.length === 0) {
    audLines.push('（无）')
  } else {
    for (const f of supersededFacts) {
      audLines.push(`- \`${f.fact_id}\` → 替代为 \`${f.superseded_by ?? '未指定'}\`：${f.summary}`)
    }
  }
  audLines.push('')
  audLines.push('## 3. 跨证据归纳事实（cross_evidence_inference）')
  audLines.push('')
  const inferredFacts = wiki.facts.filter((f) => f.derivation === 'cross_evidence_inference')
  if (inferredFacts.length === 0) {
    audLines.push('（无）')
  } else {
    for (const f of inferredFacts) {
      audLines.push(`- \`${f.fact_id}\`（核实：${f.verification}）：${f.summary}（依赖事实：${(f.derived_from_fact_ids ?? []).join(', ') || '多证据'}）`)
    }
  }
  audLines.push('')
  audLines.push('## 4. 原著疑点与笔误（canon_doubt）')
  audLines.push('')
  const doubts = wiki.unresolved.filter((u) => u.item_type === 'canon_doubt')
  if (doubts.length === 0) {
    audLines.push('（无）')
  } else {
    for (const u of doubts) {
      audLines.push(`- \`${u.unresolved_id}\`：${u.title} — ${u.detail}`)
    }
  }
  audLines.push('')
  const auditMd = audLines.join('\n')

  const outputs: Array<[string, string]> = [
    ['README.md', readme],
    ['entities.md', entitiesMd],
    ['timeline.md', timelineMd],
    ['unresolved.md', unresolvedMd],
    ['audit-report.md', auditMd],
  ]
  const files: string[] = []
  for (const [name, content] of outputs) {
    const full = path.join(targetDir, name)
    fs.writeFileSync(full, content, 'utf8')
    files.push(full)
  }
  return { outDir: targetDir, files }
}

// ==================== 11. 离线溯源影响扫描 ====================

export interface TraceImpactQuery {
  factIds?: string[]
  unresolvedIds?: string[]
}

export interface TraceImpactResult {
  work_id: string
  queried_fact_ids: string[]
  queried_unresolved_ids: string[]
  affected_design_items: Array<{
    design_id: string
    title: string
    status: string
    matched_fact_ids: string[]
    matched_unresolved_ids: string[]
    asset_refs: Array<{ asset_type: string; asset_id: string; note?: string }>
  }>
  at_risk_warnings: Array<{
    design_id: string
    title: string
    reason: string
  }>
}

export function scanTraceImpact(wikiDir: string, query: TraceImpactQuery = {}): TraceImpactResult {
  const wiki = loadCanonWiki(wikiDir)
  const factMap = new Map(wiki.facts.map((f) => [f.fact_id, f]))
  const queriedFacts = new Set(query.factIds ?? [])
  const queriedUnresolved = new Set(query.unresolvedIds ?? [])

  const affected: TraceImpactResult['affected_design_items'] = []
  const atRisk: TraceImpactResult['at_risk_warnings'] = []

  if (wiki.traceMap) {
    for (const item of wiki.traceMap.design_items) {
      const matchedFacts = item.fact_ids.filter((id) => queriedFacts.has(id))
      const matchedUnresolved = item.unresolved_ids.filter((id) => queriedUnresolved.has(id))
      if (matchedFacts.length > 0 || matchedUnresolved.length > 0) {
        affected.push({
          design_id: item.design_id,
          title: item.title,
          status: item.status,
          matched_fact_ids: matchedFacts,
          matched_unresolved_ids: matchedUnresolved,
          asset_refs: item.asset_refs,
        })
      }
      if (item.status === 'active') {
        for (const fid of item.fact_ids) {
          const fact = factMap.get(fid)
          if (!fact) {
            atRisk.push({
              design_id: item.design_id,
              title: item.title,
              reason: `引用了不存在的事实 ID ${fid}`,
            })
          } else if (fact.verification === 'disputed' || fact.verification === 'superseded' || fact.verification === 'rejected') {
            atRisk.push({
              design_id: item.design_id,
              title: item.title,
              reason: `活跃设计引用了 ${fact.verification} 事实 ${fid}（${fact.summary}）`,
            })
          }
        }
      }
    }
  }

  return {
    work_id: wiki.manifest.work_id,
    queried_fact_ids: Array.from(queriedFacts),
    queried_unresolved_ids: Array.from(queriedUnresolved),
    affected_design_items: affected,
    at_risk_warnings: atRisk,
  }
}
