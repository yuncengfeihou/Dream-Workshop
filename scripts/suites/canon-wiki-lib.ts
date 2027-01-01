/**
 * 浮生绘（Fusheng）原著事实提取与结构化 Wiki 通用离线核心库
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

export const STAGE1_REQUIRED_FILES = [
  'entities.jsonl',
  'facts.jsonl',
  'state_changes.jsonl',
  'unresolved.jsonl',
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

export function countDistinctSupportEvidence(evidence: CanonicalEvidence[]): number {
  const supports = evidence
    .filter((ev) => ev.stance === 'support' && ev.quote.trim().length > 0)
    .sort(
      (a, b) =>
        a.chapter_id.localeCompare(b.chapter_id) ||
        a.line_start - b.line_start ||
        a.line_end - b.line_end ||
        a.quote.trim().localeCompare(b.quote.trim()) ||
        a.evidence_id.localeCompare(b.evidence_id),
    )
  const distinct: CanonicalEvidence[] = []
  for (const ev of supports) {
    const dup = distinct.some(
      (prev) =>
        prev.chapter_id === ev.chapter_id &&
        prev.quote.trim() === ev.quote.trim() &&
        prev.line_start <= ev.line_end &&
        ev.line_start <= prev.line_end,
    )
    if (!dup) distinct.push(ev)
  }
  return distinct.length
}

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
  reader_summary: z.string().min(1).optional(),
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
  reader_summary: z.string().min(1).optional(),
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
  reader_title: z.string().min(1).optional(),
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

export function isTemporalPointStrictlyBefore(
  a: TemporalPoint,
  b: TemporalPoint,
  graph: TimelineGraph,
): boolean {
  const upperBound = (pt: TemporalPoint): { anchor: string; strict: boolean } | null => {
    if (pt.kind === 'at' || pt.kind === 'concurrent') return { anchor: pt.anchor_id, strict: false }
    if (pt.kind === 'before') return { anchor: pt.anchor_id, strict: true }
    if (pt.kind === 'between') return { anchor: pt.end_anchor_id, strict: false }
    return null
  }
  const lowerBound = (pt: TemporalPoint): { anchor: string; strict: boolean } | null => {
    if (pt.kind === 'at' || pt.kind === 'concurrent') return { anchor: pt.anchor_id, strict: false }
    if (pt.kind === 'after') return { anchor: pt.anchor_id, strict: true }
    if (pt.kind === 'between') return { anchor: pt.start_anchor_id, strict: true }
    return null
  }
  const up = upperBound(a)
  const lo = lowerBound(b)
  if (!up || !lo) return false
  if (!graph.hasAnchor(up.anchor) || !graph.hasAnchor(lo.anchor)) return false
  const rel = graph.compare(up.anchor, lo.anchor)
  if (up.strict || lo.strict) {
    return rel === 'before' || rel === 'same_or_concurrent'
  }
  return rel === 'before'
}

export function compareTemporalPoints(
  a: TemporalPoint,
  b: TemporalPoint,
  graph: TimelineGraph,
): CompareResult {
  if (isTemporalPointStrictlyBefore(a, b, graph)) return 'before'
  if (isTemporalPointStrictlyBefore(b, a, graph)) return 'after'
  if (
    (a.kind === 'at' || a.kind === 'concurrent') &&
    (b.kind === 'at' || b.kind === 'concurrent') &&
    graph.compare(a.anchor_id, b.anchor_id) === 'same_or_concurrent'
  ) {
    return 'same_or_concurrent'
  }
  return 'incomparable'
}

export function sortChangesTopologically<
  T extends { change_id: string; occurred_at: TemporalPoint },
>(changes: T[], graph: TimelineGraph): T[] {
  const sorted = [...changes].sort((a, b) => a.change_id.localeCompare(b.change_id))
  const n = sorted.length
  if (n <= 1) return sorted
  const adj: number[][] = Array.from({ length: n }, () => [])
  const inDegree: number[] = new Array<number>(n).fill(0)
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i === j) continue
      if (isTemporalPointStrictlyBefore(sorted[i].occurred_at, sorted[j].occurred_at, graph)) {
        adj[i].push(j)
        inDegree[j]++
      }
    }
  }
  const ready: number[] = []
  for (let i = 0; i < n; i++) {
    if (inDegree[i] === 0) ready.push(i)
  }
  const result: T[] = []
  const used = new Set<number>()
  while (ready.length > 0) {
    ready.sort((a, b) => sorted[a].change_id.localeCompare(sorted[b].change_id))
    const cur = ready.shift()!
    if (used.has(cur)) continue
    used.add(cur)
    result.push(sorted[cur])
    for (const nxt of adj[cur]) {
      inDegree[nxt]--
      if (inDegree[nxt] === 0) ready.push(nxt)
    }
  }
  if (result.length < n) {
    for (let i = 0; i < n; i++) {
      if (!used.has(i)) result.push(sorted[i])
    }
  }
  return result
}

export function findMaximalChanges<
  T extends { change_id: string; occurred_at: TemporalPoint },
>(changes: T[], graph: TimelineGraph): T[] {
  const sorted = [...changes].sort((a, b) => a.change_id.localeCompare(b.change_id))
  return sorted.filter(
    (cand, idx) =>
      !sorted.some(
        (other, j) =>
          j !== idx && isTemporalPointStrictlyBefore(cand.occurred_at, other.occurred_at, graph),
      ),
  )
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
  const seenChapterIds = new Set<string>()
  const seenChapterOrders = new Set<number>()
  for (const ch of manifest.chapters) {
    if (seenChapterIds.has(ch.chapter_id)) {
      addError('DUPLICATE_ID', 'manifest.json', `重复 chapter_id: ${ch.chapter_id}`, undefined, ch.chapter_id)
    }
    seenChapterIds.add(ch.chapter_id)
    if (seenChapterOrders.has(ch.order)) {
      addError('SCHEMA_VALIDATION_ERROR', 'manifest.json', `重复章节 order: ${ch.order}`, undefined, ch.chapter_id)
    }
    seenChapterOrders.add(ch.order)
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

  if (manifest.stage1_completed) {
    for (const chId of manifest.stage1_completed) {
      if (!chapterOrderById.has(chId)) {
        addError(
          'CHAPTER_NOT_FOUND',
          'manifest.json',
          `stage1_completed 引用未知章节: ${chId}`,
          undefined,
          chId,
        )
      }
    }
  }

  const listFilesRecursive = (dir: string, base: string): string[] => {
    const out: string[] = []
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        out.push(...listFilesRecursive(abs, base))
      } else {
        out.push(path.relative(base, abs).replace(/\\/g, '/'))
      }
    }
    return out
  }

  // 7.2 Blind-test freeze hash verification
  if (manifest.blind_test_freeze) {
    for (const [chapterId, freeze] of Object.entries(manifest.blind_test_freeze)) {
      if (!chapterOrderById.has(chapterId)) {
        addError(
          'BLIND_FREEZE_INCOMPLETE',
          'manifest.json',
          `blind_test_freeze 引用了未在 manifest.chapters 登记的章节: ${chapterId}`,
          undefined,
          chapterId,
        )
      }
      if (Number.isNaN(Date.parse(freeze.frozen_at))) {
        addError(
          'SCHEMA_VALIDATION_ERROR',
          'manifest.json',
          `盲测冻结 ${chapterId} 的 frozen_at 不是有效时间: ${freeze.frozen_at}`,
          undefined,
          chapterId,
        )
      }
      const expectedPrefix = `stage1/${chapterId}/`
      const chapterStage1Abs = path.resolve(wikiDir, 'stage1', chapterId)
      for (const [fileRel, expectedHash] of Object.entries(freeze.files)) {
        const normalizedRel = fileRel.replace(/\\/g, '/')
        const abs = path.resolve(wikiDir, fileRel)
        const relToChapter = path.relative(chapterStage1Abs, abs)
        const isSafePath =
          !fileRel.includes('\\') &&
          !fileRel.startsWith('/') &&
          !fileRel.startsWith('./') &&
          !fileRel.split('/').includes('..') &&
          !path.isAbsolute(fileRel) &&
          normalizedRel.startsWith(expectedPrefix) &&
          !relToChapter.startsWith('..') &&
          !path.isAbsolute(relToChapter)
        if (!isSafePath) {
          addError(
            'BLIND_FREEZE_TAMPERED',
            'manifest.json',
            `盲测冻结 ${chapterId} 包含非法路径: ${fileRel}`,
            undefined,
            chapterId,
          )
          continue
        }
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
      for (const reqName of STAGE1_REQUIRED_FILES) {
        const reqRel = `stage1/${chapterId}/${reqName}`
        if (!(reqRel in freeze.files)) {
          addError(
            'BLIND_FREEZE_INCOMPLETE',
            'manifest.json',
            `盲测冻结 ${chapterId} 缺少必填阶段 1 文件哈希: ${reqRel}`,
            undefined,
            chapterId,
          )
        }
      }
      if (fs.existsSync(chapterStage1Abs) && fs.statSync(chapterStage1Abs).isDirectory()) {
        const diskFiles = listFilesRecursive(chapterStage1Abs, wikiDir)
        for (const diskRel of diskFiles) {
          if (!(diskRel in freeze.files)) {
            addError(
              'BLIND_FREEZE_INCOMPLETE',
              diskRel,
              `盲测冻结目录 ${chapterId} 存在未纳入冻结清单的额外文件: ${diskRel}`,
              undefined,
              chapterId,
            )
          }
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
          if (a.disclosed_in_chapter && !chapterOrderById.has(a.disclosed_in_chapter)) {
            addError(
              'CHAPTER_NOT_FOUND',
              'timeline_anchors.json',
              `锚点 ${a.anchor_id} 的 disclosed_in_chapter 未知: ${a.disclosed_in_chapter}`,
              undefined,
              a.anchor_id,
            )
          }
        }
        const seenEdgeIds = new Set<string>()
        for (const e of anchorDoc.edges) {
          if (seenEdgeIds.has(e.edge_id)) {
            addError('DUPLICATE_ID', 'timeline_anchors.json', `重复 edge_id: ${e.edge_id}`, undefined, e.edge_id)
          }
          seenEdgeIds.add(e.edge_id)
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
  const existingStage1Dirs = fs.existsSync(stage1Root)
    ? fs
        .readdirSync(stage1Root, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
    : []

  let targetDirs: string[]
  if (options.stage1OnlyChapter) {
    if (!chapterOrderById.has(options.stage1OnlyChapter)) {
      addError(
        'CHAPTER_NOT_FOUND',
        'manifest.json',
        `stage1 指定章节未在 manifest.chapters 登记: ${options.stage1OnlyChapter}`,
        undefined,
        options.stage1OnlyChapter,
      )
    }
    targetDirs = [options.stage1OnlyChapter]
  } else {
    const targetSet = new Set<string>([...existingStage1Dirs, ...(manifest.stage1_completed ?? [])])
    targetDirs = Array.from(targetSet).sort()
  }
  stats.stage1Chapters = targetDirs.length

  const filesSpecMap: Record<
    (typeof STAGE1_REQUIRED_FILES)[number],
    { schema: z.ZodTypeAny; idKey: string }
  > = {
    'entities.jsonl': { schema: Stage1EntitySchema, idKey: 'entity_id' },
    'facts.jsonl': { schema: Stage1FactSchema, idKey: 'fact_id' },
    'state_changes.jsonl': { schema: Stage1StateChangeSchema, idKey: 'change_id' },
    'unresolved.jsonl': { schema: Stage1UnresolvedSchema, idKey: 'unresolved_id' },
  }

  for (const chId of targetDirs) {
    if (!chapterOrderById.has(chId)) {
      addError(
        'CHAPTER_NOT_FOUND',
        'manifest.json',
        `阶段 1 章节未在 manifest.chapters 登记: ${chId}`,
        undefined,
        chId,
      )
    }
    const chDir = path.join(stage1Root, chId)
    if (!fs.existsSync(chDir) || !fs.statSync(chDir).isDirectory()) {
      addError('STAGE1_FILE_MISSING', `stage1/${chId}`, `缺少阶段 1 章节目录: stage1/${chId}`)
      continue
    }
    const s1EntityIds = new Set<string>()
    const s1FactIds = new Set<string>()
    const s1UnresolvedIds = new Set<string>()
    const s1EntityRecs: Array<{ line: number; data: z.infer<typeof Stage1EntitySchema>; id: string }> = []
    const s1FactRecs: Array<{ line: number; data: z.infer<typeof Stage1FactSchema>; id: string }> = []
    const s1ChangeRecs: Array<{ line: number; data: z.infer<typeof Stage1StateChangeSchema>; id: string }> = []
    const s1UnresolvedRecs: Array<{ line: number; data: z.infer<typeof Stage1UnresolvedSchema>; id: string }> = []

    for (const fileName of STAGE1_REQUIRED_FILES) {
      const spec = filesSpecMap[fileName]
      const fp = path.join(chDir, fileName)
      const label = relPath(fp)
      if (!fs.existsSync(fp)) {
        addError('STAGE1_FILE_MISSING', label, `阶段 1 缺少必填文件: ${fileName}`, undefined, chId)
        continue
      }
      const parsed = readJsonlLines(fp)
      if (!parsed.ok) {
        addError('JSONL_PARSE_ERROR', label, parsed.error)
        continue
      }
      const seenIds = new Set<string>()
      for (const rec of parsed.records) {
        const rid = typeof rec.raw[spec.idKey] === 'string' ? (rec.raw[spec.idKey] as string) : undefined
        if (rid) {
          if (seenIds.has(rid)) {
            addError('DUPLICATE_ID', label, `重复 ID: ${rid}`, rec.line, rid)
          }
          seenIds.add(rid)
        }
        // Permission check FIRST so violations surface clearly (top-level + nested evidence)
        const forbiddenFound = new Set<string>()
        for (const k of STAGE1_FORBIDDEN_KEYS) {
          if (k in rec.raw) forbiddenFound.add(k)
        }
        const rawEvidence = rec.raw.evidence
        if (rawEvidence !== null && typeof rawEvidence === 'object' && !Array.isArray(rawEvidence)) {
          const evObj = rawEvidence as Record<string, unknown>
          for (const k of STAGE1_FORBIDDEN_KEYS) {
            if (k in evObj) forbiddenFound.add(`evidence.${k}`)
          }
        }
        if (forbiddenFound.size > 0) {
          addError(
            'STAGE1_PERMISSION_VIOLATION',
            label,
            `阶段 1 记录禁止写入阶段 2 越权字段: ${Array.from(forbiddenFound).join(', ')}`,
            rec.line,
            rid,
          )
        }
        const schemaRes = spec.schema.safeParse(rec.raw)
        if (!schemaRes.success) {
          addError('SCHEMA_VALIDATION_ERROR', label, formatZodIssues(schemaRes.error), rec.line, rid)
          continue
        }
        const val = schemaRes.data as {
          disclosed_in_chapter: string
          evidence: {
            chapter_id: string
            line_start: number
            line_end: number
            quote: string
            speaker_entity_id?: string
            target_entity_id?: string
          }
        }
        if (val.disclosed_in_chapter !== chId) {
          addError(
            'STAGE1_CROSS_CHAPTER_REF',
            label,
            `阶段 1 记录 disclosed_in_chapter=${val.disclosed_in_chapter} 与所属章 ${chId} 不一致`,
            rec.line,
            rid,
          )
        }
        if (val.evidence.chapter_id !== chId) {
          addError(
            'STAGE1_CROSS_CHAPTER_REF',
            label,
            `阶段 1 记录 evidence.chapter_id=${val.evidence.chapter_id} 与所属章 ${chId} 不一致`,
            rec.line,
            rid,
          )
        }
        checkEvidenceQuote(label, rec.line, rid ?? 'stage1', val.evidence)
        if (fileName === 'entities.jsonl' && rid) {
          s1EntityIds.add(rid)
          s1EntityRecs.push({ line: rec.line, data: val as z.infer<typeof Stage1EntitySchema>, id: rid })
        } else if (fileName === 'facts.jsonl' && rid) {
          s1FactIds.add(rid)
          s1FactRecs.push({ line: rec.line, data: val as z.infer<typeof Stage1FactSchema>, id: rid })
        } else if (fileName === 'state_changes.jsonl' && rid) {
          s1ChangeRecs.push({ line: rec.line, data: val as z.infer<typeof Stage1StateChangeSchema>, id: rid })
        } else if (fileName === 'unresolved.jsonl' && rid) {
          s1UnresolvedIds.add(rid)
          s1UnresolvedRecs.push({ line: rec.line, data: val as z.infer<typeof Stage1UnresolvedSchema>, id: rid })
        }
      }
    }

    // Stage 1 intra-chapter reference integrity checks
    for (const { line, data, id } of s1EntityRecs) {
      if (data.evidence.speaker_entity_id && !s1EntityIds.has(data.evidence.speaker_entity_id)) {
        addError('DANGLING_REF', `stage1/${chId}/entities.jsonl`, `speaker_entity_id 不存在于本章阶段 1 实体: ${data.evidence.speaker_entity_id}`, line, id)
      }
      if (data.evidence.target_entity_id && !s1EntityIds.has(data.evidence.target_entity_id)) {
        addError('DANGLING_REF', `stage1/${chId}/entities.jsonl`, `target_entity_id 不存在于本章阶段 1 实体: ${data.evidence.target_entity_id}`, line, id)
      }
    }
    for (const { line, data, id } of s1FactRecs) {
      if (!s1EntityIds.has(data.subject_entity_id)) {
        addError('DANGLING_REF', `stage1/${chId}/facts.jsonl`, `subject_entity_id 不存在于本章阶段 1 实体: ${data.subject_entity_id}`, line, id)
      }
      if (data.evidence.speaker_entity_id && !s1EntityIds.has(data.evidence.speaker_entity_id)) {
        addError('DANGLING_REF', `stage1/${chId}/facts.jsonl`, `speaker_entity_id 不存在于本章阶段 1 实体: ${data.evidence.speaker_entity_id}`, line, id)
      }
      if (data.evidence.target_entity_id && !s1EntityIds.has(data.evidence.target_entity_id)) {
        addError('DANGLING_REF', `stage1/${chId}/facts.jsonl`, `target_entity_id 不存在于本章阶段 1 实体: ${data.evidence.target_entity_id}`, line, id)
      }
    }
    for (const { line, data, id } of s1ChangeRecs) {
      if (!s1EntityIds.has(data.subject_entity_id)) {
        addError('DANGLING_REF', `stage1/${chId}/state_changes.jsonl`, `subject_entity_id 不存在于本章阶段 1 实体: ${data.subject_entity_id}`, line, id)
      }
      if (data.object_entity_id && !s1EntityIds.has(data.object_entity_id)) {
        addError('DANGLING_REF', `stage1/${chId}/state_changes.jsonl`, `object_entity_id 不存在于本章阶段 1 实体: ${data.object_entity_id}`, line, id)
      }
      if (data.evidence.speaker_entity_id && !s1EntityIds.has(data.evidence.speaker_entity_id)) {
        addError('DANGLING_REF', `stage1/${chId}/state_changes.jsonl`, `speaker_entity_id 不存在于本章阶段 1 实体: ${data.evidence.speaker_entity_id}`, line, id)
      }
      if (data.evidence.target_entity_id && !s1EntityIds.has(data.evidence.target_entity_id)) {
        addError('DANGLING_REF', `stage1/${chId}/state_changes.jsonl`, `target_entity_id 不存在于本章阶段 1 实体: ${data.evidence.target_entity_id}`, line, id)
      }
      if (data.category === 'epistemic_change') {
        if (!data.target_fact_id || !s1FactIds.has(data.target_fact_id)) {
          addError('DANGLING_REF', `stage1/${chId}/state_changes.jsonl`, `epistemic_change 必须引用本章阶段 1 有效 target_fact_id（当前: ${data.target_fact_id ?? '<空>'}）`, line, id)
        }
        if (!data.epistemic_status) {
          addError('SCHEMA_VALIDATION_ERROR', `stage1/${chId}/state_changes.jsonl`, `epistemic_change 必须填写 epistemic_status`, line, id)
        }
      } else if (data.target_fact_id && !s1FactIds.has(data.target_fact_id)) {
        addError('DANGLING_REF', `stage1/${chId}/state_changes.jsonl`, `target_fact_id 不存在于本章阶段 1 事实: ${data.target_fact_id}`, line, id)
      }
      if (data.category === 'unresolved_lifecycle') {
        if (!data.unresolved_id || !s1UnresolvedIds.has(data.unresolved_id)) {
          addError('DANGLING_REF', `stage1/${chId}/state_changes.jsonl`, `unresolved_lifecycle 必须引用本章阶段 1 有效 unresolved_id`, line, id)
        }
        if (!data.lifecycle_status) {
          addError('SCHEMA_VALIDATION_ERROR', `stage1/${chId}/state_changes.jsonl`, `unresolved_lifecycle 必须填写 lifecycle_status`, line, id)
        }
      } else if (data.unresolved_id && !s1UnresolvedIds.has(data.unresolved_id)) {
        addError('DANGLING_REF', `stage1/${chId}/state_changes.jsonl`, `unresolved_id 不存在于本章阶段 1 未决: ${data.unresolved_id}`, line, id)
      }
    }
    for (const { line, data, id } of s1UnresolvedRecs) {
      for (const rid of data.related_entity_ids) {
        if (!s1EntityIds.has(rid)) {
          addError('DANGLING_REF', `stage1/${chId}/unresolved.jsonl`, `related_entity_ids 引用不存在于本章阶段 1 实体: ${rid}`, line, id)
        }
      }
      if (data.evidence.speaker_entity_id && !s1EntityIds.has(data.evidence.speaker_entity_id)) {
        addError('DANGLING_REF', `stage1/${chId}/unresolved.jsonl`, `speaker_entity_id 不存在于本章阶段 1 实体: ${data.evidence.speaker_entity_id}`, line, id)
      }
      if (data.evidence.target_entity_id && !s1EntityIds.has(data.evidence.target_entity_id)) {
        addError('DANGLING_REF', `stage1/${chId}/unresolved.jsonl`, `target_entity_id 不存在于本章阶段 1 实体: ${data.evidence.target_entity_id}`, line, id)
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

    const checkEvidenceEntityRefs = (
      fileLabel: string,
      line: number,
      id: string,
      evidence: CanonicalEvidence[],
    ): void => {
      for (const ev of evidence) {
        if (ev.speaker_entity_id && !entityIds.has(ev.speaker_entity_id)) {
          addError('DANGLING_REF', fileLabel, `evidence.speaker_entity_id 不存在: ${ev.speaker_entity_id}`, line, id)
        }
        if (ev.target_entity_id && !entityIds.has(ev.target_entity_id)) {
          addError('DANGLING_REF', fileLabel, `evidence.target_entity_id 不存在: ${ev.target_entity_id}`, line, id)
        }
      }
    }

    const checkDisclosureOrder = (
      fileLabel: string,
      line: number,
      id: string,
      disclosedChapter: string,
      evidence: CanonicalEvidence[],
    ): void => {
      if (evidence.length === 0) return
      const disclosedOrder = chapterOrderById.get(disclosedChapter)
      if (disclosedOrder === undefined) return
      const evOrders: number[] = []
      for (const ev of evidence) {
        const o = chapterOrderById.get(ev.chapter_id)
        if (o === undefined) return
        evOrders.push(o)
      }
      const minEvOrder = Math.min(...evOrders)
      if (minEvOrder > disclosedOrder) {
        addError(
          'DISCLOSURE_ORDER_INVALID',
          fileLabel,
          `${id}: 披露章节 ${disclosedChapter} (order=${disclosedOrder}) 早于全部证据所在章节最小 order=${minEvOrder}`,
          line,
          id,
        )
      }
    }

    // Detect cycles & self-references in derived_from_fact_ids
    const stateColor = new Map<string, 0 | 1 | 2>()
    const cycleReportedFacts = new Set<string>()
    const factRecById = new Map(factRecs.map((r) => [r.id, r]))
    const dfsDerived = (fid: string, stack: string[]): void => {
      stateColor.set(fid, 1)
      stack.push(fid)
      const fact = factMap.get(fid)
      for (const depId of fact?.derived_from_fact_ids ?? []) {
        if (!factMap.has(depId)) continue
        const color = stateColor.get(depId) ?? 0
        if (color === 0) {
          dfsDerived(depId, stack)
        } else if (color === 1) {
          const idx = stack.indexOf(depId)
          const cyclePath = [...stack.slice(idx), depId]
          for (const cycleFid of new Set(cyclePath)) {
            if (cycleReportedFacts.has(cycleFid)) continue
            cycleReportedFacts.add(cycleFid)
            const rec = factRecById.get(cycleFid)
            addError(
              'INFERENCE_CYCLE_ERROR',
              'canonical/facts.jsonl',
              `${cycleFid}: derived_from_fact_ids 存在自引用或循环依赖 (${cyclePath.join(' -> ')})`,
              rec?.line,
              cycleFid,
            )
          }
        }
      }
      stack.pop()
      stateColor.set(fid, 2)
    }
    for (const f of [...facts].sort((a, b) => a.fact_id.localeCompare(b.fact_id))) {
      if ((stateColor.get(f.fact_id) ?? 0) === 0) {
        dfsDerived(f.fact_id, [])
      }
    }

    const hasGroundedTextBasis = (fid: string, visiting: Set<string>): boolean => {
      const fact = factMap.get(fid)
      if (!fact || fact.verification === 'rejected') return false
      if (visiting.has(fid)) return false
      if (fact.derivation === 'explicit_text') {
        return fact.evidence.some((e) => e.stance === 'support')
      }
      if (countDistinctSupportEvidence(fact.evidence) >= 2) return true
      visiting.add(fid)
      let grounded = false
      for (const depId of fact.derived_from_fact_ids ?? []) {
        if (hasGroundedTextBasis(depId, visiting)) {
          grounded = true
          break
        }
      }
      visiting.delete(fid)
      return grounded
    }

    // Entities evidence checks
    for (const { line, data, id } of entityRecs) {
      for (const ev of data.evidence) {
        checkEvidenceQuote('canonical/entities.jsonl', line, id, ev)
      }
      checkEvidenceEntityRefs('canonical/entities.jsonl', line, id, data.evidence)
      checkDisclosureOrder('canonical/entities.jsonl', line, id, data.first_disclosed_chapter, data.evidence)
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
      checkEvidenceEntityRefs('canonical/facts.jsonl', line, id, data.evidence)
      checkDisclosureOrder('canonical/facts.jsonl', line, id, data.disclosed_in_chapter, data.evidence)

      // Derivation rules
      if (data.derivation === 'explicit_text') {
        if (!data.evidence.some((e) => e.stance === 'support')) {
          addError('SCHEMA_VALIDATION_ERROR', 'canonical/facts.jsonl', 'explicit_text 事实必须至少包含 1 条 support 证据', line, id)
        }
      } else {
        if (!hasGroundedTextBasis(id, new Set())) {
          addError(
            'UNGROUNDED_INFERENCE',
            'canonical/facts.jsonl',
            'cross_evidence_inference 必须由至少 2 条不重复的有效 support 原文证据或至少 1 条可反查的已支撑上游事实（经无环派生链）支撑，禁止无依据归纳',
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
        } else if (data.superseded_by === id) {
          addError('SCHEMA_VALIDATION_ERROR', 'canonical/facts.jsonl', `superseded_by 不得自引用自身: ${id}`, line, id)
        } else {
          const seenSup = new Set<string>([id])
          let cur: string | undefined = data.superseded_by
          while (cur) {
            if (seenSup.has(cur)) {
              addError('SCHEMA_VALIDATION_ERROR', 'canonical/facts.jsonl', `superseded_by 存在循环替代链: ${id} -> ${cur}`, line, id)
              break
            }
            seenSup.add(cur)
            const nextFact = factMap.get(cur)
            if (!nextFact || nextFact.verification !== 'superseded') break
            cur = nextFact.superseded_by
          }
        }
      }
      if (data.verification === 'disputed') {
        const hasOppose = data.evidence.some((e) => e.stance === 'oppose')
        const hasMultiEv = data.evidence.length >= 2 || (data.derived_from_fact_ids?.length ?? 0) >= 2
        if (!hasOppose && !hasMultiEv) {
          addError('SCHEMA_VALIDATION_ERROR', 'canonical/facts.jsonl', 'disputed 事实须保留至少 2 条证据或至少 1 条 oppose 证据', line, id)
        }
      }

      // Timeline anchor refs + interval order check
      if (graph) {
        const { valid_from: vf, valid_until: vu } = data.effective_time
        if ((vf.kind === 'at' || vf.kind === 'after') && !graph.hasAnchor(vf.anchor_id)) {
          addError('DANGLING_REF', 'canonical/facts.jsonl', `effective_time.valid_from 引用未知锚点: ${vf.anchor_id}`, line, id)
        }
        if ((vu.kind === 'at' || vu.kind === 'before') && !graph.hasAnchor(vu.anchor_id)) {
          addError('DANGLING_REF', 'canonical/facts.jsonl', `effective_time.valid_until 引用未知锚点: ${vu.anchor_id}`, line, id)
        }
        if (
          graph.cycleDetails.length === 0 &&
          (vf.kind === 'at' || vf.kind === 'after') &&
          (vu.kind === 'at' || vu.kind === 'before') &&
          graph.hasAnchor(vf.anchor_id) &&
          graph.hasAnchor(vu.anchor_id)
        ) {
          const rel = graph.compare(vf.anchor_id, vu.anchor_id)
          if (
            rel === 'after' ||
            (rel === 'same_or_concurrent' && (vf.kind === 'after' || vu.kind === 'before'))
          ) {
            addError(
              'INVALID_TIME_RANGE',
              'canonical/facts.jsonl',
              `effective_time 区间倒置或空区间: valid_from=${vf.kind}(${vf.anchor_id}) 与 valid_until=${vu.kind}(${vu.anchor_id}) 冲突`,
              line,
              id,
            )
          }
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
      checkEvidenceEntityRefs('canonical/state_changes.jsonl', line, id, data.evidence)
      checkDisclosureOrder('canonical/state_changes.jsonl', line, id, data.disclosed_in_chapter, data.evidence)
      if (graph) {
        const pt = data.occurred_at
        if (pt.kind === 'at' || pt.kind === 'before' || pt.kind === 'after' || pt.kind === 'concurrent') {
          if (!graph.hasAnchor(pt.anchor_id)) {
            addError('DANGLING_REF', 'canonical/state_changes.jsonl', `occurred_at 引用未知锚点: ${pt.anchor_id}`, line, id)
          }
        } else if (pt.kind === 'between') {
          if (!graph.hasAnchor(pt.start_anchor_id) || !graph.hasAnchor(pt.end_anchor_id)) {
            addError('DANGLING_REF', 'canonical/state_changes.jsonl', `occurred_at.between 引用未知锚点`, line, id)
          } else if (graph.cycleDetails.length === 0) {
            const rel = graph.compare(pt.start_anchor_id, pt.end_anchor_id)
            if (rel === 'after' || rel === 'same_or_concurrent') {
              addError(
                'INVALID_TIME_RANGE',
                'canonical/state_changes.jsonl',
                `occurred_at.between 区间倒置或空区间: ${pt.start_anchor_id} -> ${pt.end_anchor_id}`,
                line,
                id,
              )
            }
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
      checkEvidenceEntityRefs('canonical/unresolved.jsonl', line, id, data.evidence)
      checkDisclosureOrder('canonical/unresolved.jsonl', line, id, data.disclosed_in_chapter, data.evidence)
      if (graph) {
        const pt = data.introduced_at
        if (pt.kind === 'at' || pt.kind === 'before' || pt.kind === 'after' || pt.kind === 'concurrent') {
          if (!graph.hasAnchor(pt.anchor_id)) {
            addError('DANGLING_REF', 'canonical/unresolved.jsonl', `introduced_at 引用未知锚点: ${pt.anchor_id}`, line, id)
          }
        } else if (pt.kind === 'between') {
          if (!graph.hasAnchor(pt.start_anchor_id) || !graph.hasAnchor(pt.end_anchor_id)) {
            addError('DANGLING_REF', 'canonical/unresolved.jsonl', `introduced_at.between 引用未知锚点`, line, id)
          } else if (graph.cycleDetails.length === 0) {
            const rel = graph.compare(pt.start_anchor_id, pt.end_anchor_id)
            if (rel === 'after' || rel === 'same_or_concurrent') {
              addError(
                'INVALID_TIME_RANGE',
                'canonical/unresolved.jsonl',
                `introduced_at.between 区间倒置或空区间: ${pt.start_anchor_id} -> ${pt.end_anchor_id}`,
                line,
                id,
              )
            }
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
          const seenDesignIds = new Set<string>()
          for (const item of parsed.data.design_items) {
            if (seenDesignIds.has(item.design_id)) {
              addError('DUPLICATE_ID', 'asset-trace-map.json', `重复 design_id: ${item.design_id}`, undefined, item.design_id)
            }
            seenDesignIds.add(item.design_id)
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
            if (item.status === 'active') {
              const visited = new Set<string>()
              const queue: Array<{ fid: string; path: string[] }> = []
              for (const fid of [...item.fact_ids].sort((a, b) => a.localeCompare(b))) {
                visited.add(fid)
                queue.push({ fid, path: [fid] })
              }
              while (queue.length > 0) {
                const { fid, path } = queue.shift()!
                const fact = factMap.get(fid)
                if (!fact) continue
                for (const depId of [...(fact.derived_from_fact_ids ?? [])].sort((a, b) => a.localeCompare(b))) {
                  if (visited.has(depId)) continue
                  visited.add(depId)
                  const depFact = factMap.get(depId)
                  const nextPath = [...path, depId]
                  if (
                    depFact &&
                    (depFact.verification === 'disputed' ||
                      depFact.verification === 'superseded' ||
                      depFact.verification === 'rejected')
                  ) {
                    addWarning(
                      'TRACE_FACT_REQUIRES_REVIEW',
                      'asset-trace-map.json',
                      `活跃设计条目 ${item.design_id} 经由派生链 (${nextPath.join(' -> ')}) 间接依赖 ${depFact.verification} 事实 ${depId}，需复审`,
                      undefined,
                      item.design_id,
                    )
                  }
                  queue.push({ fid: depId, path: nextPath })
                }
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
    superseded_as_of_chapter: boolean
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
    lifecycle_status: LifecycleStatus | 'uncertain'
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

const EVIDENCE_TYPE_RANK: Record<EvidenceType, number> = {
  narrator_statement: 6,
  direct_event: 5,
  character_observation: 4,
  character_statement: 3,
  rumor_or_document: 2,
  character_speculation: 1,
}

export function queryReaderSlice(wiki: LoadedCanonWiki, chapterId: string): ReaderSliceResult {
  const chapter = wiki.manifest.chapters.find((c) => c.chapter_id === chapterId)
  if (!chapter) throw new Error(`未知章节: ${chapterId}`)
  const queryOrder = chapter.order
  const orderMap = new Map(wiki.manifest.chapters.map((c) => [c.chapter_id, c.order]))
  const orderOf = (cid: string): number => orderMap.get(cid) ?? Number.MAX_SAFE_INTEGER
  const factMap = new Map(wiki.facts.map((f) => [f.fact_id, f]))
  const unresolvedMap = new Map(wiki.unresolved.map((u) => [u.unresolved_id, u]))

  const earliestDisclosedLine = (
    evidence: CanonicalEvidence[],
    preferredChapter?: string,
  ): [number, number] => {
    let best: [number, number] | null = null
    if (preferredChapter) {
      for (const ev of evidence) {
        if (ev.chapter_id !== preferredChapter) continue
        if (!best || ev.line_start < best[0] || (ev.line_start === best[0] && ev.line_end < best[1])) {
          best = [ev.line_start, ev.line_end]
        }
      }
      if (best) return best
    }
    let bestFallback: { chapterOrder: number; start: number; end: number } | null = null
    for (const ev of evidence) {
      const co = orderOf(ev.chapter_id)
      if (co > queryOrder) continue
      if (
        !bestFallback ||
        co < bestFallback.chapterOrder ||
        (co === bestFallback.chapterOrder &&
          (ev.line_start < bestFallback.start ||
            (ev.line_start === bestFallback.start && ev.line_end < bestFallback.end)))
      ) {
        bestFallback = { chapterOrder: co, start: ev.line_start, end: ev.line_end }
      }
    }
    return bestFallback
      ? [bestFallback.start, bestFallback.end]
      : [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER]
  }

  const disclosedQuoteFallback = (evidence: CanonicalEvidence[], disclosedChapter: string): string => {
    const visible = evidence
      .filter((ev) => orderOf(ev.chapter_id) <= queryOrder)
      .sort(
        (a, b) =>
          orderOf(a.chapter_id) - orderOf(b.chapter_id) ||
          a.line_start - b.line_start ||
          a.line_end - b.line_end ||
          a.evidence_id.localeCompare(b.evidence_id),
      )
    const quotes: string[] = []
    const seen = new Set<string>()
    for (const ev of visible) {
      if (seen.has(ev.quote)) continue
      seen.add(ev.quote)
      quotes.push(ev.quote)
    }
    if (quotes.length === 0) return `截至 ${disclosedChapter} 披露记录`
    return `截至 ${disclosedChapter} 披露原文：「${quotes.join('；')}」`
  }

  const pickVisibleEvidenceType = (evidence: CanonicalEvidence[], fallback: EvidenceType): EvidenceType => {
    const visible = evidence.filter((ev) => orderOf(ev.chapter_id) <= queryOrder)
    if (visible.length === 0) return fallback
    const supports = visible.filter((ev) => ev.stance === 'support')
    const pool = supports.length > 0 ? supports : visible
    const sorted = [...pool].sort(
      (a, b) =>
        EVIDENCE_TYPE_RANK[b.evidence_type] - EVIDENCE_TYPE_RANK[a.evidence_type] ||
        a.evidence_type.localeCompare(b.evidence_type),
    )
    return sorted[0].evidence_type
  }

  const collectDisclosedEvidenceRecursive = (
    fact: CanonicalFact,
    visited: Set<string> = new Set(),
  ): CanonicalEvidence[] => {
    const directVisible = fact.evidence.filter((e) => orderOf(e.chapter_id) <= queryOrder)
    if (directVisible.length > 0) return directVisible
    if (visited.has(fact.fact_id)) return []
    visited.add(fact.fact_id)
    const collected: CanonicalEvidence[] = []
    for (const depId of fact.derived_from_fact_ids ?? []) {
      const dep = factMap.get(depId)
      if (!dep || dep.verification === 'rejected') continue
      collected.push(...collectDisclosedEvidenceRecursive(dep, visited))
    }
    visited.delete(fact.fact_id)
    return collected
  }

  const hasTransitiveFutureEvidence = (
    fact: CanonicalFact,
    visited: Set<string> = new Set(),
  ): boolean => {
    if (fact.evidence.some((e) => orderOf(e.chapter_id) > queryOrder)) return true
    if (visited.has(fact.fact_id)) return false
    visited.add(fact.fact_id)
    for (const depId of fact.derived_from_fact_ids ?? []) {
      const dep = factMap.get(depId)
      if (dep && hasTransitiveFutureEvidence(dep, visited)) {
        visited.delete(fact.fact_id)
        return true
      }
    }
    visited.delete(fact.fact_id)
    return false
  }

  const isInferenceReadyAtChapter = (
    fact: CanonicalFact,
    visited: Set<string> = new Set(),
  ): { ready: boolean; hasReadyUpstream: boolean } => {
    if (orderOf(fact.disclosed_in_chapter) > queryOrder) return { ready: false, hasReadyUpstream: false }
    const visibleEvidence = fact.evidence.filter((e) => orderOf(e.chapter_id) <= queryOrder)
    if (fact.derivation === 'explicit_text') {
      if (fact.evidence.length > 0 && !visibleEvidence.some((e) => e.stance === 'support')) {
        return { ready: false, hasReadyUpstream: false }
      }
      return { ready: true, hasReadyUpstream: true }
    }
    if (visited.has(fact.fact_id)) return { ready: false, hasReadyUpstream: false }
    visited.add(fact.fact_id)
    const deps = fact.derived_from_fact_ids ?? []
    let allDepsReady = true
    let hasReadyUpstream = false
    for (const depId of deps) {
      const dep = factMap.get(depId)
      if (!dep || dep.verification === 'rejected') {
        allDepsReady = false
        continue
      }
      const depRes = isInferenceReadyAtChapter(dep, visited)
      if (!depRes.ready) {
        allDepsReady = false
      } else {
        hasReadyUpstream = true
      }
    }
    visited.delete(fact.fact_id)
    const hasTwoVisibleSupports = countDistinctSupportEvidence(visibleEvidence) >= 2
    const ready = allDepsReady && (hasTwoVisibleSupports || hasReadyUpstream)
    return { ready, hasReadyUpstream: hasReadyUpstream || hasTwoVisibleSupports }
  }

  const visibleFacts = wiki.facts
    .filter((f) => f.verification !== 'rejected' && isInferenceReadyAtChapter(f).ready)
    .sort(
      (a, b) =>
        orderOf(a.disclosed_in_chapter) - orderOf(b.disclosed_in_chapter) ||
        a.fact_id.localeCompare(b.fact_id),
    )
  const visibleFactIds = new Set(visibleFacts.map((f) => f.fact_id))

  const disclosedFacts = visibleFacts.map((f) => {
    const disclosedEvidence = f.evidence.filter((e) => orderOf(e.chapter_id) <= queryOrder)
    const hasFutureEvidence = hasTransitiveFutureEvidence(f)
    const supersededVisible =
      f.verification === 'superseded' && Boolean(f.superseded_by && visibleFactIds.has(f.superseded_by))
    const supersededHidden = f.verification === 'superseded' && !supersededVisible
    const hasAnyOppose = f.evidence.some((e) => e.stance === 'oppose')
    const disputedVisible =
      f.verification === 'disputed' &&
      (hasAnyOppose
        ? disclosedEvidence.some((e) => e.stance === 'oppose')
        : countDistinctSupportEvidence(disclosedEvidence) >= 2 || disclosedEvidence.length >= 2)
    const disputedHidden = f.verification === 'disputed' && !disputedVisible
    const hideFullContent = supersededHidden || disputedHidden || hasFutureEvidence
    const evidenceSource = collectDisclosedEvidenceRecursive(f)

    const verification: Verification =
      supersededHidden || disputedHidden ? 'reviewed' : f.verification

    const summary = hideFullContent
      ? (f.reader_summary ?? disclosedQuoteFallback(evidenceSource, f.disclosed_in_chapter))
      : f.summary

    const evidence_type = hasFutureEvidence
      ? pickVisibleEvidenceType(evidenceSource, f.evidence_type)
      : f.evidence_type

    return {
      fact_id: f.fact_id,
      summary,
      subject_entity_id: f.subject_entity_id,
      derivation: f.derivation,
      evidence_type,
      verification,
      disclosed_in_chapter: f.disclosed_in_chapter,
      superseded_as_of_chapter: supersededVisible,
    }
  })

  const visibleStateChanges = wiki.stateChanges.filter((sc) => {
    if (orderOf(sc.disclosed_in_chapter) > queryOrder) return false
    if (sc.category === 'unresolved_lifecycle' && sc.unresolved_id) {
      const u = unresolvedMap.get(sc.unresolved_id)
      if (u && orderOf(u.disclosed_in_chapter) > queryOrder) return false
    }
    return true
  })

  const stateChangeWithPos = visibleStateChanges.map((sc) => {
    const [lineStart, lineEnd] = earliestDisclosedLine(sc.evidence, sc.disclosed_in_chapter)
    return {
      sc,
      chapterOrder: orderOf(sc.disclosed_in_chapter),
      lineStart,
      lineEnd,
    }
  })
  stateChangeWithPos.sort((a, b) => {
    if (a.chapterOrder !== b.chapterOrder) return a.chapterOrder - b.chapterOrder
    if (a.lineStart !== b.lineStart) return a.lineStart - b.lineStart
    if (a.lineEnd !== b.lineEnd) return a.lineEnd - b.lineEnd
    return 0
  })
  const orderedStateChanges: CanonicalStateChange[] = []
  for (let i = 0; i < stateChangeWithPos.length; ) {
    let j = i + 1
    while (
      j < stateChangeWithPos.length &&
      stateChangeWithPos[j].chapterOrder === stateChangeWithPos[i].chapterOrder &&
      stateChangeWithPos[j].lineStart === stateChangeWithPos[i].lineStart &&
      stateChangeWithPos[j].lineEnd === stateChangeWithPos[i].lineEnd
    ) {
      j++
    }
    const bucket = stateChangeWithPos.slice(i, j).map((x) => x.sc)
    orderedStateChanges.push(...sortChangesTopologically(bucket, wiki.graph))
    i = j
  }

  const disclosedStateChanges = orderedStateChanges.map((sc) => {
    const hasFutureEvidence = sc.evidence.some((e) => orderOf(e.chapter_id) > queryOrder)
    if (sc.category === 'epistemic_change') {
      const truthHidden = Boolean(sc.target_fact_id && !visibleFactIds.has(sc.target_fact_id))
      if (truthHidden || hasFutureEvidence) {
        return {
          change_id: sc.change_id,
          category: sc.category,
          subject_entity_id: sc.subject_entity_id,
          summary: sc.reader_summary ?? disclosedQuoteFallback(sc.evidence, sc.disclosed_in_chapter),
          epistemic_status: truthHidden ? undefined : sc.epistemic_status,
          lifecycle_status: sc.lifecycle_status,
          disclosed_in_chapter: sc.disclosed_in_chapter,
        }
      }
    }
    const summary = hasFutureEvidence
      ? (sc.reader_summary ?? disclosedQuoteFallback(sc.evidence, sc.disclosed_in_chapter))
      : sc.summary
    return {
      change_id: sc.change_id,
      category: sc.category,
      subject_entity_id: sc.subject_entity_id,
      summary,
      epistemic_status: sc.epistemic_status,
      lifecycle_status: sc.lifecycle_status,
      disclosed_in_chapter: sc.disclosed_in_chapter,
    }
  })

  const disclosedUnresolved = wiki.unresolved
    .filter((u) => orderOf(u.disclosed_in_chapter) <= queryOrder)
    .sort(
      (a, b) =>
        orderOf(a.disclosed_in_chapter) - orderOf(b.disclosed_in_chapter) ||
        a.unresolved_id.localeCompare(b.unresolved_id),
    )
    .map((u) => {
      let status: LifecycleStatus | 'uncertain' = u.initial_lifecycle_status
      const allLifecycleChanges = wiki.stateChanges.filter(
        (sc) =>
          sc.category === 'unresolved_lifecycle' &&
          sc.unresolved_id === u.unresolved_id &&
          sc.lifecycle_status !== undefined,
      )
      const visibleLifecycleChanges = allLifecycleChanges.filter(
        (sc) => orderOf(sc.disclosed_in_chapter) <= queryOrder,
      )
      if (visibleLifecycleChanges.length > 0) {
        const withPos = visibleLifecycleChanges.map((sc) => {
          const [lineStart, lineEnd] = earliestDisclosedLine(sc.evidence, sc.disclosed_in_chapter)
          return {
            sc,
            chapterOrder: orderOf(sc.disclosed_in_chapter),
            lineStart,
            lineEnd,
          }
        })
        let maxChapterOrder = -Infinity
        let maxLineStart = -Infinity
        let maxLineEnd = -Infinity
        for (const item of withPos) {
          if (
            item.chapterOrder > maxChapterOrder ||
            (item.chapterOrder === maxChapterOrder &&
              (item.lineStart > maxLineStart ||
                (item.lineStart === maxLineStart && item.lineEnd > maxLineEnd)))
          ) {
            maxChapterOrder = item.chapterOrder
            maxLineStart = item.lineStart
            maxLineEnd = item.lineEnd
          }
        }
        const latestBucket = withPos
          .filter(
            (item) =>
              item.chapterOrder === maxChapterOrder &&
              item.lineStart === maxLineStart &&
              item.lineEnd === maxLineEnd,
          )
          .map((item) => item.sc)
        const maximals = findMaximalChanges(latestBucket, wiki.graph)
        if (maximals.length === 1) {
          status = maximals[0].lifecycle_status ?? u.initial_lifecycle_status
        } else {
          status = 'uncertain'
        }
      }
      const hasFutureLifecycleChange = allLifecycleChanges.some(
        (sc) => orderOf(sc.disclosed_in_chapter) > queryOrder,
      )
      const hasFutureEvidence = u.evidence.some((e) => orderOf(e.chapter_id) > queryOrder)
      const hasFutureDisclosure = hasFutureLifecycleChange || hasFutureEvidence
      const title = hasFutureDisclosure
        ? (u.reader_title ?? disclosedQuoteFallback(u.evidence, u.disclosed_in_chapter))
        : u.title
      return {
        unresolved_id: u.unresolved_id,
        item_type: u.item_type,
        title,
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

  const sortedFacts = [...wiki.facts].sort((a, b) => a.fact_id.localeCompare(b.fact_id))
  for (const fact of sortedFacts) {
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
  const unresolvedOccurredChanges = new Map<string, CanonicalStateChange[]>()

  // Initialize unresolved entries (deterministic key order)
  const sortedUnresolved = [...wiki.unresolved].sort((a, b) =>
    a.unresolved_id.localeCompare(b.unresolved_id),
  )
  for (const u of sortedUnresolved) {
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
    unresolvedOccurredChanges.set(u.unresolved_id, [])
  }

  // Evaluate non-epistemic state changes (deterministic input order)
  const nonEpistemicChanges = wiki.stateChanges
    .filter((sc) => sc.category !== 'epistemic_change')
    .sort((a, b) => a.change_id.localeCompare(b.change_id))

  for (const sc of nonEpistemicChanges) {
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
        unresolvedOccurredChanges.get(sc.unresolved_id)!.push(sc)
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

  // Resolve latest deterministic state for each entity
  const orderedEntityStates: ObjectiveSliceResult['entityStates'] = {}
  for (const entityId of Object.keys(entityStates).sort((a, b) => a.localeCompare(b))) {
    const bucket = entityStates[entityId]
    bucket.uncertainChanges.sort((a, b) => a.change_id.localeCompare(b.change_id))
    if (bucket.history.length > 0) {
      bucket.history = sortChangesTopologically(bucket.history, wiki.graph)
      const maximals = findMaximalChanges(bucket.history, wiki.graph)
      if (bucket.uncertainChanges.length > 0 || maximals.length > 1) {
        bucket.concurrentConflict = true
        bucket.latestState = undefined
      } else if (maximals.length === 1) {
        const latest = maximals[0]
        bucket.latestState = {
          change_id: latest.change_id,
          category: latest.category,
          summary: latest.summary,
          to_value: latest.to_value,
          occurred_at: latest.occurred_at,
        }
      }
    }
    orderedEntityStates[entityId] = bucket
  }

  // Resolve lifecycle status per unresolved item (deterministic order)
  const orderedUnresolvedStates: ObjectiveSliceResult['unresolvedStates'] = {}
  for (const u of sortedUnresolved) {
    const uid = u.unresolved_id
    const bucket = unresolvedStates[uid]
    bucket.uncertainChanges.sort((a, b) => a.change_id.localeCompare(b.change_id))
    const occurred = unresolvedOccurredChanges.get(uid) ?? []
    if (occurred.length > 0) {
      const topoSorted = sortChangesTopologically(occurred, wiki.graph)
      bucket.history = topoSorted.map((sc) => ({
        change_id: sc.change_id,
        lifecycle_status: sc.lifecycle_status!,
        summary: sc.summary,
      }))
    }
    if (bucket.uncertainChanges.length > 0) {
      bucket.lifecycle_status = 'uncertain'
    } else if (occurred.length === 0) {
      if (bucket.lifecycle_status !== 'not_yet_introduced' && bucket.lifecycle_status !== 'uncertain') {
        bucket.lifecycle_status = u.initial_lifecycle_status
      }
    } else {
      const maximals = findMaximalChanges(occurred, wiki.graph)
      if (maximals.length === 1) {
        bucket.lifecycle_status = maximals[0].lifecycle_status ?? u.initial_lifecycle_status
      } else {
        bucket.lifecycle_status = 'uncertain'
      }
    }
    orderedUnresolvedStates[uid] = bucket
  }

  return {
    view: 'objective',
    anchorId,
    activeFacts,
    disputedFacts,
    uncertainFacts,
    entityStates: orderedEntityStates,
    unresolvedStates: orderedUnresolvedStates,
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

  const allTargets = Array.from(
    new Set([...byTargetOccurred.keys(), ...byTargetUncertain.keys()]),
  ).sort((a, b) => a.localeCompare(b))
  for (const fid of allTargets) {
    const occurred = byTargetOccurred.get(fid) ?? []
    const uncertain = byTargetUncertain.get(fid) ?? []

    if (occurred.length === 0) {
      uncertainBeliefs.push({
        target_fact_id: fid,
        candidates: [...uncertain]
          .sort((a, b) => a.change.change_id.localeCompare(b.change.change_id))
          .map((u) => ({
            change_id: u.change.change_id,
            epistemic_status: u.change.epistemic_status ?? 'unaware',
            summary: u.change.summary,
            reason: u.reason,
          })),
      })
      continue
    }

    const occurredSorted = sortChangesTopologically(occurred, wiki.graph)
    const maximals = findMaximalChanges(occurredSorted, wiki.graph)
    const uncertainSorted = [...uncertain].sort((a, b) =>
      a.change.change_id.localeCompare(b.change.change_id),
    )

    if (uncertainSorted.length > 0 || maximals.length > 1) {
      const candidates = [
        ...maximals.map((c) => ({
          change_id: c.change_id,
          epistemic_status: c.epistemic_status ?? 'unaware',
          summary: c.summary,
          reason: 'incomparable_belief_changes_at_anchor',
        })),
        ...uncertainSorted.map((u) => ({
          change_id: u.change.change_id,
          epistemic_status: u.change.epistemic_status ?? 'unaware',
          summary: u.change.summary,
          reason: u.reason,
        })),
      ].sort((a, b) => a.change_id.localeCompare(b.change_id))
      uncertainBeliefs.push({
        target_fact_id: fid,
        candidates,
      })
      continue
    }

    const latest = maximals[0]
    beliefs[fid] = {
      target_fact_id: fid,
      epistemic_status: latest.epistemic_status ?? 'unaware',
      belief_summary: latest.summary,
      from_value: latest.from_value,
      to_value: latest.to_value,
      evidence_change_id: latest.change_id,
      occurred_at: latest.occurred_at,
      history: occurredSorted.map((c) => ({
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

  const entities = [...wiki.entities].sort((a, b) => a.entity_id.localeCompare(b.entity_id))
  const facts = [...wiki.facts].sort((a, b) => a.fact_id.localeCompare(b.fact_id))
  const unresolved = [...wiki.unresolved].sort((a, b) =>
    a.unresolved_id.localeCompare(b.unresolved_id),
  )
  const stateChanges = sortChangesTopologically(wiki.stateChanges, wiki.graph)
  const anchors = [...wiki.anchorsDoc.anchors].sort((a, b) =>
    a.anchor_id.localeCompare(b.anchor_id),
  )
  const edges = [...wiki.anchorsDoc.edges].sort((a, b) => a.edge_id.localeCompare(b.edge_id))

  const entityName = new Map(entities.map((e) => [e.entity_id, e.canonical_name]))
  const headerBanner = (title: string): string =>
    `# ${title}\n\n> **本文件由离线脚本从 canonical/ 与 control JSON 单源渲染，严禁手工编辑。**\n> 作品：\`${wiki.manifest.title}\`（\`${wiki.manifest.work_id}\`）\n`

  // 1. README.md
  const reviewedCount = facts.filter((f) => f.verification === 'reviewed').length
  const disputedCount = facts.filter((f) => f.verification === 'disputed').length
  const supersededCount = facts.filter((f) => f.verification === 'superseded').length
  const inferenceCount = facts.filter((f) => f.derivation === 'cross_evidence_inference').length
  const readme = [
    headerBanner('原著事实 Wiki 总览'),
    '',
    '## 基本统计',
    '',
    '| 项目 | 数量 |',
    '| :--- | :---: |',
    `| 已登记章节 | ${wiki.manifest.chapters.length} |`,
    `| 时间锚点 / 偏序边 | ${anchors.length} / ${edges.length} |`,
    `| 实体 | ${entities.length} |`,
    `| 原子事实 | ${facts.length}（reviewed ${reviewedCount} / disputed ${disputedCount} / superseded ${supersededCount}） |`,
    `| 其中跨证据归纳（cross_evidence_inference） | ${inferenceCount} |`,
    `| 状态/认知/生命周期变迁 | ${stateChanges.length} |`,
    `| 未决事项与伏笔 | ${unresolved.length} |`,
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
  for (const ent of entities) {
    entLines.push(`## ${ent.canonical_name}（\`${ent.entity_id}\`）`)
    entLines.push('')
    entLines.push(`- **类型**：\`${ent.kind}\` ｜ **首次披露**：\`${ent.first_disclosed_chapter}\` ｜ **别名**：${ent.aliases.length > 0 ? ent.aliases.join('、') : '无'}`)
    entLines.push(`- **摘要**：${ent.summary}`)
    const entFacts = facts.filter((f) => f.subject_entity_id === ent.entity_id)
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
  for (const a of anchors) {
    tlLines.push(`| \`${a.anchor_id}\` | ${a.label} | ${a.disclosed_in_chapter ?? '-'} | ${a.summary} |`)
  }
  tlLines.push('')
  tlLines.push('## 偏序关系边')
  tlLines.push('')
  if (edges.length === 0) {
    tlLines.push('（无显式边）')
  } else {
    for (const e of edges) {
      tlLines.push(`- \`${e.edge_id}\`：\`${e.from_anchor_id}\` **${e.relation}** \`${e.to_anchor_id}\`${e.note ? `（${e.note}）` : ''}`)
    }
  }
  tlLines.push('')
  tlLines.push('## 状态 / 认知 / 生命周期变迁记录')
  tlLines.push('')
  for (const sc of stateChanges) {
    const subj = entityName.get(sc.subject_entity_id) ?? sc.subject_entity_id
    tlLines.push(`- \`${sc.change_id}\` [${sc.category}] ${subj}：${sc.summary}（披露：${sc.disclosed_in_chapter}）`)
  }
  tlLines.push('')
  const timelineMd = tlLines.join('\n')

  // 4. unresolved.md
  const unLines: string[] = [headerBanner('伏笔与未决事项生命周期'), '']
  for (const u of unresolved) {
    unLines.push(`## ${u.title}（\`${u.unresolved_id}\`）`)
    unLines.push('')
    unLines.push(`- **内容类型**：\`${u.item_type}\` ｜ **初始生命周期**：\`${u.initial_lifecycle_status}\` ｜ **披露章**：${u.disclosed_in_chapter}`)
    unLines.push(`- **详情**：${u.detail}`)
    const lcChanges = stateChanges.filter((sc) => sc.category === 'unresolved_lifecycle' && sc.unresolved_id === u.unresolved_id)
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
  const disputedFacts = facts.filter((f) => f.verification === 'disputed')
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
  const supersededFacts = facts.filter((f) => f.verification === 'superseded')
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
  const inferredFacts = facts.filter((f) => f.derivation === 'cross_evidence_inference')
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
  const doubts = unresolved.filter((u) => u.item_type === 'canon_doubt')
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
  expanded_fact_ids: string[]
  indirect_fact_links: Array<{
    fact_id: string
    from_fact_id: string
    via: 'derived_from' | 'superseded_by' | 'supersedes'
    path: string[]
  }>
  affected_design_items: Array<{
    design_id: string
    title: string
    status: string
    direct_fact_ids: string[]
    indirect_fact_ids: string[]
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
  const sortedFacts = [...wiki.facts].sort((a, b) => a.fact_id.localeCompare(b.fact_id))
  const factMap = new Map(sortedFacts.map((f) => [f.fact_id, f]))
  const queriedFacts = new Set([...(query.factIds ?? [])].sort((a, b) => a.localeCompare(b)))
  const queriedUnresolved = new Set(
    [...(query.unresolvedIds ?? [])].sort((a, b) => a.localeCompare(b)),
  )

  // Build fact impact graph
  const impactEdges = new Map<
    string,
    Array<{ to: string; via: 'derived_from' | 'superseded_by' | 'supersedes' }>
  >()
  const addEdge = (
    from: string,
    to: string,
    via: 'derived_from' | 'superseded_by' | 'supersedes',
  ): void => {
    const list = impactEdges.get(from) ?? []
    if (!list.some((e) => e.to === to && e.via === via)) {
      list.push({ to, via })
      impactEdges.set(from, list)
    }
  }
  for (const f of sortedFacts) {
    for (const depId of [...(f.derived_from_fact_ids ?? [])].sort((a, b) => a.localeCompare(b))) {
      addEdge(depId, f.fact_id, 'derived_from')
    }
    if (f.superseded_by) {
      addEdge(f.fact_id, f.superseded_by, 'superseded_by')
      addEdge(f.superseded_by, f.fact_id, 'supersedes')
    }
  }

  // BFS from queried facts to compute transitive impact
  const expandedFacts = new Set<string>(queriedFacts)
  const indirectLinksMap = new Map<
    string,
    {
      fact_id: string
      from_fact_id: string
      via: 'derived_from' | 'superseded_by' | 'supersedes'
      path: string[]
    }
  >()
  const queue: Array<{ fid: string; path: string[] }> = Array.from(queriedFacts).map((fid) => ({
    fid,
    path: [fid],
  }))
  const visited = new Set<string>(queriedFacts)
  while (queue.length > 0) {
    const { fid, path } = queue.shift()!
    const edges = [...(impactEdges.get(fid) ?? [])].sort(
      (a, b) => a.to.localeCompare(b.to) || a.via.localeCompare(b.via),
    )
    for (const edge of edges) {
      if (queriedFacts.has(edge.to)) continue
      if (visited.has(edge.to)) continue
      const nextPath = [...path, edge.to]
      visited.add(edge.to)
      expandedFacts.add(edge.to)
      indirectLinksMap.set(edge.to, {
        fact_id: edge.to,
        from_fact_id: fid,
        via: edge.via,
        path: nextPath,
      })
      queue.push({ fid: edge.to, path: nextPath })
    }
  }

  const indirectFactLinks = Array.from(indirectLinksMap.values()).sort((a, b) =>
    a.fact_id.localeCompare(b.fact_id),
  )

  const affected: TraceImpactResult['affected_design_items'] = []
  const atRisk: TraceImpactResult['at_risk_warnings'] = []

  if (wiki.traceMap) {
    const sortedDesignItems = [...wiki.traceMap.design_items].sort((a, b) =>
      a.design_id.localeCompare(b.design_id),
    )
    for (const item of sortedDesignItems) {
      const directFacts = [...item.fact_ids]
        .filter((id) => queriedFacts.has(id))
        .sort((a, b) => a.localeCompare(b))
      const matchedFacts = [...item.fact_ids]
        .filter((id) => expandedFacts.has(id))
        .sort((a, b) => a.localeCompare(b))
      const directFactSet = new Set(directFacts)
      const indirectFacts = matchedFacts.filter((id) => !directFactSet.has(id))
      const matchedUnresolved = [...item.unresolved_ids]
        .filter((id) => queriedUnresolved.has(id))
        .sort((a, b) => a.localeCompare(b))
      if (matchedFacts.length > 0 || matchedUnresolved.length > 0) {
        affected.push({
          design_id: item.design_id,
          title: item.title,
          status: item.status,
          direct_fact_ids: directFacts,
          indirect_fact_ids: indirectFacts,
          matched_fact_ids: matchedFacts,
          matched_unresolved_ids: matchedUnresolved,
          asset_refs: item.asset_refs,
        })
      }
      if (item.status === 'active') {
        for (const fid of [...item.fact_ids].sort((a, b) => a.localeCompare(b))) {
          const fact = factMap.get(fid)
          if (!fact) {
            atRisk.push({
              design_id: item.design_id,
              title: item.title,
              reason: `引用了不存在的事实 ID ${fid}`,
            })
          } else if (
            fact.verification === 'disputed' ||
            fact.verification === 'superseded' ||
            fact.verification === 'rejected'
          ) {
            atRisk.push({
              design_id: item.design_id,
              title: item.title,
              reason: `活跃设计引用了 ${fact.verification} 事实 ${fid}（${fact.summary}）`,
            })
          }
        }
        // Indirect upward risk check along derived_from_fact_ids
        const seenRisk = new Set<string>()
        const riskQueue: Array<{ fid: string; path: string[] }> = []
        for (const fid of [...item.fact_ids].sort((a, b) => a.localeCompare(b))) {
          seenRisk.add(fid)
          riskQueue.push({ fid, path: [fid] })
        }
        while (riskQueue.length > 0) {
          const { fid, path } = riskQueue.shift()!
          const fact = factMap.get(fid)
          if (!fact) continue
          for (const depId of [...(fact.derived_from_fact_ids ?? [])].sort((a, b) =>
            a.localeCompare(b),
          )) {
            if (seenRisk.has(depId)) continue
            seenRisk.add(depId)
            const depFact = factMap.get(depId)
            const nextPath = [...path, depId]
            if (
              depFact &&
              (depFact.verification === 'disputed' ||
                depFact.verification === 'superseded' ||
                depFact.verification === 'rejected')
            ) {
              atRisk.push({
                design_id: item.design_id,
                title: item.title,
                reason: `活跃设计经由派生链 (${nextPath.join(' -> ')}) 间接依赖 ${depFact.verification} 事实 ${depId}（${depFact.summary}）`,
              })
            }
            riskQueue.push({ fid: depId, path: nextPath })
          }
        }
      }
    }
  }

  return {
    work_id: wiki.manifest.work_id,
    queried_fact_ids: Array.from(queriedFacts),
    queried_unresolved_ids: Array.from(queriedUnresolved),
    expanded_fact_ids: Array.from(expandedFacts).sort((a, b) => a.localeCompare(b)),
    indirect_fact_links: indirectFactLinks,
    affected_design_items: affected,
    at_risk_warnings: atRisk,
  }
}
