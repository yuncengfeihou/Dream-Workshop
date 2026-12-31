/**
 * 造梦工坊（DreamForge）原著 Wiki 通用离线工具链自动化回归套件
 *
 * 100% 脱敏原创虚构夹具《风帆港纪事》，在独立 os.tmpdir() 临时目录中覆盖 T1–T12：
 *   T1  合法全库校验与原文精确验真
 *   T2  打假防线（虚构引文 + 行号越界）
 *   T3  阶段 1 写权限硬隔离（STAGE1_PERMISSION_VIOLATION）
 *   T4  跨证据归纳防伪装/防无据（UNGROUNDED_INFERENCE）
 *   T5  盲测冻结防篡改（BLIND_FREEZE_TAMPERED）
 *   T6  场景 1：后期披露的早期客观事实 + 早期误解
 *   T7  场景 2：人物误解→怀疑→确认 4 切点 × 3 视角连续变化
 *   T8  场景 3：物品获得→转移→遗失→重新获得
 *   T9  场景 4：伏笔出现→推进→解决 / 失效
 *   T10 场景 5（disputed 冲突）+ 场景 6（偏序不可比 + 环检测）
 *   T11 场景 7：新章勘误旧事实保留旧证据 + 离线溯源影响扫描
 *   T12 单源 Markdown 渲染 + CLI 子进程端到端冒烟
 */

import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import {
  queryHistoricalSlice,
  renderMarkdownWiki,
  scanTraceImpact,
  sha256Hex,
  validateCanonWiki,
  type AssetTraceMap,
  type CanonicalEntity,
  type CanonicalFact,
  type CanonicalStateChange,
  type CanonicalUnresolved,
  type ManifestDoc,
  type TimelineAnchorsDoc,
} from './canon-wiki-lib.js'

const PROJECT_ROOT = process.cwd()
const CLI_PATH = path.join(PROJECT_ROOT, 'scripts', 'suites', 'canon-wiki-cli.ts')

const CHAPTERS: Record<string, { order: number; title: string; lines: string[] }> = {
  ch03: {
    order: 3,
    title: '第三章 旧船坞传闻',
    lines: [
      '白帆港的清晨总有潮声。',
      '陆衡站在旧船坞门口，手里攥着一块半旧的港务铜牌。',
      '这块铜牌原属苏林，是他在旧船坞亲手交给陆衡的信物。',
      '陆衡低声念道：“老周当年葬身海底，我亲眼看着那艘船沉下去。”',
      '码头水手私下议论，东港税关一直设在南岸旧楼里。',
      '苏林现任东港税关监督，手持一枚总督亲颁的铜印。',
      '箱角烙着一枚从未见过的暗红印记，无人说得清来历。',
      '陆衡许诺，七日内必定归还这枚港务铜牌。',
    ],
  },
  ch10: {
    order: 10,
    title: '第十章 东港换牌',
    lines: [
      '十日后，陆衡在码头仓库整理旧箱，港务铜牌在搬运时不慎落入水沟遗失。',
      '同一日，海商写信回报：老周并未葬身海底，如今正在南岛养伤。',
      '陆衡仍以为老周早已遇难，并未查看那封海商来信。',
      '苏林在东港换牌当日，将税关公文重新归档。',
      '新规草案提到，港口关税由各关监督与港务总督共议。',
      '旧船坞暗红印记旁新添了一行模糊小字。',
    ],
  },
  ch17: {
    order: 17,
    title: '第十七章 浮标线索',
    lines: [
      '陆衡在退潮后的浮标旁捡到一只残破的铜扣，怀疑老周可能尚在人世。',
      '他在水沟边找到了遗失的港务铜牌，铜牌表面沾满淤泥。',
      '陆衡重新收起铜牌，没有再提归还之事。',
    ],
  },
  ch18: {
    order: 18,
    title: '第十八章 东岬旧档',
    lines: [
      '总督府旧档明文记载，东港税关早在故事开端之前便已设立于东岬。',
      '旧档附页提到，沉船货箱上的暗红印记其实只是普通船行封蜡，并非异象。',
      '另一本账册却写着东港税关设在南岸，两本旧档互相矛盾。',
      '苏林在总督府偏厅整理港务铜牌交接记录。',
    ],
  },
  ch24: {
    order: 24,
    title: '第二十四章 港务内档',
    lines: [
      '港务内档记明，东港税关隶属于总督直辖三关之一。',
      '值守官员周叔向访客介绍了内档室规矩。',
    ],
  },
  ch25: {
    order: 25,
    title: '第二十五章 码头重逢',
    lines: [
      '陆衡在南岛码头与老周正式重逢，确认老周一直存活。',
      '老周笑着指了指港口新立的航标。',
    ],
  },
}

function writeJsonl(filePath: string, records: unknown[]): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const content = records.map((r) => JSON.stringify(r)).join('\n') + '\n'
  fs.writeFileSync(filePath, content, 'utf8')
}

function buildBaseFixture(wikiDir: string): void {
  fs.mkdirSync(path.join(wikiDir, 'chapters'), { recursive: true })
  fs.mkdirSync(path.join(wikiDir, 'canonical'), { recursive: true })
  fs.mkdirSync(path.join(wikiDir, 'stage1', 'ch03'), { recursive: true })
  fs.mkdirSync(path.join(wikiDir, 'stage1', 'ch24'), { recursive: true })

  const chaptersManifest: ManifestDoc['chapters'] = []
  for (const [chId, ch] of Object.entries(CHAPTERS)) {
    const rel = `chapters/${chId}.txt`
    const abs = path.join(wikiDir, rel)
    const text = ch.lines.join('\n') + '\n'
    fs.writeFileSync(abs, text, 'utf8')
    chaptersManifest.push({
      chapter_id: chId,
      order: ch.order,
      title: ch.title,
      file: rel,
      sha256: sha256Hex(text),
    })
  }

  const manifest: ManifestDoc = {
    version: 1,
    work_id: 'demo_fleet_harbor',
    title: '风帆港纪事',
    chapters: chaptersManifest,
    stage1_completed: ['ch03', 'ch24'],
  }
  fs.writeFileSync(path.join(wikiDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8')

  const anchorsDoc: TimelineAnchorsDoc = {
    version: 1,
    anchors: [
      { anchor_id: 'T0', label: '故事开端前', summary: '开篇之前既已成立的背景状态', disclosed_in_chapter: 'ch03' },
      { anchor_id: 'T1', label: '旧船坞议事', summary: '第三回核心事件', disclosed_in_chapter: 'ch03' },
      { anchor_id: 'T2', label: '东港换牌', summary: '第十回事件', disclosed_in_chapter: 'ch10' },
      { anchor_id: 'T_branch_A', label: '并行支线甲', summary: '南岛追踪支线（与支线乙无先后边）', disclosed_in_chapter: 'ch10' },
      { anchor_id: 'T_branch_B', label: '并行支线乙', summary: '东岬查档支线（与支线甲无先后边）', disclosed_in_chapter: 'ch18' },
      { anchor_id: 'T3', label: '浮标线索', summary: '第十七回事件', disclosed_in_chapter: 'ch17' },
      { anchor_id: 'T4', label: '南岛重逢', summary: '第二十五回事件', disclosed_in_chapter: 'ch25' },
    ],
    edges: [
      { edge_id: 'EDGE-01', from_anchor_id: 'T0', to_anchor_id: 'T1', relation: 'before' },
      { edge_id: 'EDGE-02', from_anchor_id: 'T1', to_anchor_id: 'T2', relation: 'before' },
      { edge_id: 'EDGE-03', from_anchor_id: 'T2', to_anchor_id: 'T3', relation: 'before' },
      { edge_id: 'EDGE-04', from_anchor_id: 'T1', to_anchor_id: 'T_branch_A', relation: 'before' },
      { edge_id: 'EDGE-05', from_anchor_id: 'T_branch_A', to_anchor_id: 'T3', relation: 'before' },
      { edge_id: 'EDGE-06', from_anchor_id: 'T1', to_anchor_id: 'T_branch_B', relation: 'before' },
      { edge_id: 'EDGE-07', from_anchor_id: 'T_branch_B', to_anchor_id: 'T3', relation: 'before' },
      { edge_id: 'EDGE-08', from_anchor_id: 'T3', to_anchor_id: 'T4', relation: 'before' },
    ],
  }
  fs.writeFileSync(path.join(wikiDir, 'timeline_anchors.json'), JSON.stringify(anchorsDoc, null, 2), 'utf8')

  // Stage 1 ch03 records
  writeJsonl(path.join(wikiDir, 'stage1', 'ch03', 'entities.jsonl'), [
    {
      entity_id: 'ENT-ch03-01',
      canonical_name: '苏林',
      aliases: ['苏监督'],
      kind: 'character',
      summary: '东港税关监督，行事谨慎。',
      disclosed_in_chapter: 'ch03',
      evidence: {
        chapter_id: 'ch03',
        line_start: 6,
        line_end: 6,
        quote: '苏林现任东港税关监督',
        evidence_type: 'narrator_statement',
      },
    },
  ])
  writeJsonl(path.join(wikiDir, 'stage1', 'ch03', 'facts.jsonl'), [
    {
      fact_id: 'F-ch03-01',
      subject_entity_id: 'ENT-ch03-01',
      predicate: '职务',
      value: '东港税关监督',
      domain: 'faction_institution',
      summary: '苏林担任东港税关监督。',
      disclosed_in_chapter: 'ch03',
      evidence_type: 'narrator_statement',
      evidence: {
        chapter_id: 'ch03',
        line_start: 6,
        line_end: 6,
        quote: '苏林现任东港税关监督，手持一枚总督亲颁的铜印。',
        evidence_type: 'narrator_statement',
      },
      inclusion_reasons: ['setting', 'character'],
      time_hint: '本章未说明任职起始时间，待阶段2核定',
    },
  ])
  writeJsonl(path.join(wikiDir, 'stage1', 'ch03', 'state_changes.jsonl'), [
    {
      change_id: 'SC-ch03-01',
      category: 'epistemic_change',
      subject_entity_id: 'ENT-ch03-01',
      target_fact_id: 'F-ch03-01',
      summary: '陆衡误以为老周已葬身海底',
      epistemic_status: 'believes_false',
      disclosed_in_chapter: 'ch03',
      evidence: {
        chapter_id: 'ch03',
        line_start: 4,
        line_end: 4,
        quote: '老周当年葬身海底',
        evidence_type: 'character_speculation',
      },
    },
  ])
  writeJsonl(path.join(wikiDir, 'stage1', 'ch03', 'unresolved.jsonl'), [
    {
      unresolved_id: 'U-ch03-01',
      item_type: 'suspected_hook',
      title: '沉船货箱暗红印记',
      detail: '箱角留有未解释的暗红印记。',
      status: 'open',
      related_entity_ids: ['ENT-ch03-01'],
      disclosed_in_chapter: 'ch03',
      evidence: {
        chapter_id: 'ch03',
        line_start: 7,
        line_end: 7,
        quote: '箱角烙着一枚从未见过的暗红印记，无人说得清来历。',
        evidence_type: 'character_observation',
      },
      inclusion_reasons: ['causality', 'setting'],
    },
  ])

  // Stage 1 ch24 (blind test fixture)
  writeJsonl(path.join(wikiDir, 'stage1', 'ch24', 'entities.jsonl'), [
    {
      entity_id: 'ENT-ch24-01',
      canonical_name: '东港税关',
      aliases: [],
      kind: 'faction',
      summary: '隶属于总督直辖三关之一。',
      disclosed_in_chapter: 'ch24',
      evidence: {
        chapter_id: 'ch24',
        line_start: 1,
        line_end: 1,
        quote: '东港税关隶属于总督直辖三关之一。',
        evidence_type: 'narrator_statement',
      },
    },
  ])
  writeJsonl(path.join(wikiDir, 'stage1', 'ch24', 'facts.jsonl'), [
    {
      fact_id: 'F-ch24-01',
      subject_entity_id: 'ENT-ch24-01',
      predicate: '隶属体系',
      value: '总督直辖三关之一',
      domain: 'faction_institution',
      summary: '东港税关属于总督直辖三关。',
      disclosed_in_chapter: 'ch24',
      evidence_type: 'narrator_statement',
      evidence: {
        chapter_id: 'ch24',
        line_start: 1,
        line_end: 1,
        quote: '东港税关隶属于总督直辖三关之一。',
        evidence_type: 'narrator_statement',
      },
      inclusion_reasons: ['setting', 'evidence'],
    },
  ])
  writeJsonl(path.join(wikiDir, 'stage1', 'ch24', 'state_changes.jsonl'), [])
  writeJsonl(path.join(wikiDir, 'stage1', 'ch24', 'unresolved.jsonl'), [])

  // Canonical entities
  const entities: CanonicalEntity[] = [
    {
      entity_id: 'ENT-001',
      canonical_name: '陆衡',
      aliases: ['阿衡'],
      kind: 'character',
      summary: '旧船坞出身的年轻船工，重诺且执意查明同伴下落。',
      first_disclosed_chapter: 'ch03',
      evidence: [
        {
          evidence_id: 'EV-001',
          chapter_id: 'ch03',
          line_start: 2,
          line_end: 2,
          quote: '陆衡站在旧船坞门口',
          evidence_type: 'direct_event',
          stance: 'support',
        },
      ],
    },
    {
      entity_id: 'ENT-002',
      canonical_name: '老周',
      aliases: ['周叔'],
      kind: 'character',
      summary: '白帆港老船员，被陆衡一度误以为早已遇难。',
      first_disclosed_chapter: 'ch03',
      evidence: [
        {
          evidence_id: 'EV-002',
          chapter_id: 'ch03',
          line_start: 4,
          line_end: 4,
          quote: '老周当年葬身海底',
          evidence_type: 'character_statement',
          stance: 'support',
        },
      ],
    },
    {
      entity_id: 'ENT-003',
      canonical_name: '东港税关',
      aliases: ['东港关'],
      kind: 'faction',
      summary: '白帆港东侧税关机构。',
      first_disclosed_chapter: 'ch03',
      evidence: [
        {
          evidence_id: 'EV-003',
          chapter_id: 'ch03',
          line_start: 6,
          line_end: 6,
          quote: '苏林现任东港税关监督',
          evidence_type: 'narrator_statement',
          stance: 'support',
        },
      ],
    },
    {
      entity_id: 'ENT-004',
      canonical_name: '港务铜牌',
      aliases: ['旧铜牌'],
      kind: 'item',
      summary: '可交接的港务信物铜牌。',
      first_disclosed_chapter: 'ch03',
      evidence: [
        {
          evidence_id: 'EV-004',
          chapter_id: 'ch03',
          line_start: 2,
          line_end: 2,
          quote: '手里攥着一块半旧的港务铜牌',
          evidence_type: 'direct_event',
          stance: 'support',
        },
      ],
    },
  ]
  writeJsonl(path.join(wikiDir, 'canonical', 'entities.jsonl'), entities)

  // Canonical facts
  const facts: CanonicalFact[] = [
    {
      fact_id: 'F-0001',
      subject_entity_id: 'ENT-003',
      predicate: '实际设立位置',
      value: '东岬（故事开端前即已设立）',
      domain: 'geography',
      summary: '东港税关早在故事开端前便已设立于东岬。',
      derivation: 'explicit_text',
      evidence_type: 'narrator_statement',
      evidence: [
        {
          evidence_id: 'EV-101',
          chapter_id: 'ch18',
          line_start: 1,
          line_end: 1,
          quote: '总督府旧档明文记载，东港税关早在故事开端之前便已设立于东岬。',
          evidence_type: 'narrator_statement',
          stance: 'support',
        },
      ],
      verification: 'reviewed',
      disclosed_in_chapter: 'ch18',
      effective_time: { valid_from: { kind: 'before_story' }, valid_until: { kind: 'open' } },
      inclusion_reasons: ['setting', 'evidence'],
    },
    {
      fact_id: 'F-0002',
      subject_entity_id: 'ENT-003',
      predicate: '水手传闻位置',
      value: '南岸旧楼',
      domain: 'geography',
      summary: '码头水手私下议论东港税关设在南岸旧楼。',
      derivation: 'explicit_text',
      evidence_type: 'rumor_or_document',
      evidence: [
        {
          evidence_id: 'EV-102',
          chapter_id: 'ch03',
          line_start: 5,
          line_end: 5,
          quote: '码头水手私下议论，东港税关一直设在南岸旧楼里。',
          evidence_type: 'rumor_or_document',
          stance: 'support',
        },
      ],
      verification: 'reviewed',
      disclosed_in_chapter: 'ch03',
      effective_time: { valid_from: { kind: 'before_story' }, valid_until: { kind: 'open' } },
      inclusion_reasons: ['setting', 'evidence'],
    },
    {
      fact_id: 'F-0003',
      subject_entity_id: 'ENT-002',
      predicate: '存活状态',
      value: '存活（始终存活）',
      domain: 'character_profile',
      summary: '老周并未葬身海底，始终存活。',
      derivation: 'explicit_text',
      evidence_type: 'narrator_statement',
      evidence: [
        {
          evidence_id: 'EV-103',
          chapter_id: 'ch10',
          line_start: 2,
          line_end: 2,
          quote: '老周并未葬身海底，如今正在南岛养伤。',
          evidence_type: 'rumor_or_document',
          stance: 'support',
        },
        {
          evidence_id: 'EV-104',
          chapter_id: 'ch25',
          line_start: 1,
          line_end: 1,
          quote: '陆衡在南岛码头与老周正式重逢，确认老周一直存活。',
          evidence_type: 'narrator_statement',
          stance: 'support',
        },
      ],
      verification: 'reviewed',
      disclosed_in_chapter: 'ch10',
      effective_time: { valid_from: { kind: 'before_story' }, valid_until: { kind: 'open' } },
      inclusion_reasons: ['setting', 'state', 'evidence'],
    },
    {
      fact_id: 'F-0004',
      subject_entity_id: 'ENT-003',
      predicate: '旧档位置争议',
      value: '东岬与南岸两本旧档互相矛盾',
      domain: 'geography',
      summary: '东港税关位置在旧档与另一账册间存在冲突。',
      derivation: 'explicit_text',
      evidence_type: 'narrator_statement',
      evidence: [
        {
          evidence_id: 'EV-105',
          chapter_id: 'ch18',
          line_start: 1,
          line_end: 1,
          quote: '东港税关早在故事开端之前便已设立于东岬。',
          evidence_type: 'narrator_statement',
          stance: 'support',
        },
        {
          evidence_id: 'EV-106',
          chapter_id: 'ch18',
          line_start: 3,
          line_end: 3,
          quote: '另一本账册却写着东港税关设在南岸，两本旧档互相矛盾。',
          evidence_type: 'narrator_statement',
          stance: 'oppose',
        },
      ],
      verification: 'disputed',
      disclosed_in_chapter: 'ch18',
      effective_time: { valid_from: { kind: 'before_story' }, valid_until: { kind: 'open' } },
      inclusion_reasons: ['setting', 'evidence'],
    },
    {
      fact_id: 'F-0005',
      subject_entity_id: 'ENT-001',
      predicate: '追查执念',
      value: '持续追查老周生还线索',
      domain: 'character_trait',
      summary: '陆衡长期坚持追查老周下落（跨证据归纳）。',
      derivation: 'cross_evidence_inference',
      evidence_type: 'direct_event',
      derived_from_fact_ids: ['F-0003'],
      evidence: [
        {
          evidence_id: 'EV-107',
          chapter_id: 'ch03',
          line_start: 4,
          line_end: 4,
          quote: '陆衡低声念道：“老周当年葬身海底，我亲眼看着那艘船沉下去。”',
          evidence_type: 'character_statement',
          stance: 'support',
        },
        {
          evidence_id: 'EV-108',
          chapter_id: 'ch17',
          line_start: 1,
          line_end: 1,
          quote: '陆衡在退潮后的浮标旁捡到一只残破的铜扣，怀疑老周可能尚在人世。',
          evidence_type: 'direct_event',
          stance: 'support',
        },
      ],
      verification: 'reviewed',
      disclosed_in_chapter: 'ch17',
      effective_time: { valid_from: { kind: 'at', anchor_id: 'T3' }, valid_until: { kind: 'open' } },
      inclusion_reasons: ['character', 'causality'],
    },
    {
      fact_id: 'F-0006',
      subject_entity_id: 'ENT-001',
      predicate: '并行支线甲状态',
      value: '南岛追踪进行中',
      domain: 'event',
      summary: '并行支线甲：陆衡在南岛追踪线索。',
      derivation: 'explicit_text',
      evidence_type: 'direct_event',
      evidence: [
        {
          evidence_id: 'EV-109',
          chapter_id: 'ch10',
          line_start: 2,
          line_end: 2,
          quote: '老周并未葬身海底，如今正在南岛养伤。',
          evidence_type: 'rumor_or_document',
          stance: 'support',
        },
      ],
      verification: 'reviewed',
      disclosed_in_chapter: 'ch10',
      effective_time: { valid_from: { kind: 'at', anchor_id: 'T_branch_A' }, valid_until: { kind: 'open' } },
      inclusion_reasons: ['state', 'causality'],
    },
    {
      fact_id: 'F-0007',
      subject_entity_id: 'ENT-001',
      predicate: '并行支线乙状态',
      value: '东岬查档进行中',
      domain: 'event',
      summary: '并行支线乙：东岬查档进行中。',
      derivation: 'explicit_text',
      evidence_type: 'direct_event',
      evidence: [
        {
          evidence_id: 'EV-110',
          chapter_id: 'ch18',
          line_start: 1,
          line_end: 1,
          quote: '总督府旧档明文记载',
          evidence_type: 'narrator_statement',
          stance: 'support',
        },
      ],
      verification: 'reviewed',
      disclosed_in_chapter: 'ch18',
      effective_time: { valid_from: { kind: 'at', anchor_id: 'T_branch_B' }, valid_until: { kind: 'open' } },
      inclusion_reasons: ['state', 'causality'],
    },
    {
      fact_id: 'F-0008',
      subject_entity_id: 'ENT-002',
      predicate: '早期生死说法',
      value: '葬身海底',
      domain: 'event',
      summary: '陆衡早期认为老周葬身海底（后被新证据勘误替代）。',
      derivation: 'explicit_text',
      evidence_type: 'character_statement',
      evidence: [
        {
          evidence_id: 'EV-111',
          chapter_id: 'ch03',
          line_start: 4,
          line_end: 4,
          quote: '老周当年葬身海底',
          evidence_type: 'character_statement',
          stance: 'support',
        },
      ],
      verification: 'superseded',
      superseded_by: 'F-0003',
      disclosed_in_chapter: 'ch03',
      effective_time: { valid_from: { kind: 'unknown' }, valid_until: { kind: 'unknown' } },
      inclusion_reasons: ['evidence'],
    },
    {
      fact_id: 'F-0009',
      subject_entity_id: 'ENT-003',
      predicate: '值班轮换机制',
      value: '待核实',
      domain: 'faction_institution',
      summary: '关于东港税关值班轮换的候选事实（待核实）。',
      derivation: 'explicit_text',
      evidence_type: 'narrator_statement',
      evidence: [
        {
          evidence_id: 'EV-112',
          chapter_id: 'ch18',
          line_start: 4,
          line_end: 4,
          quote: '苏林在总督府偏厅整理港务铜牌交接记录。',
          evidence_type: 'narrator_statement',
          stance: 'support',
        },
      ],
      verification: 'candidate',
      disclosed_in_chapter: 'ch18',
      effective_time: { valid_from: { kind: 'before_story' }, valid_until: { kind: 'open' } },
      inclusion_reasons: ['setting'],
    },
  ]
  writeJsonl(path.join(wikiDir, 'canonical', 'facts.jsonl'), facts)

  // Canonical state changes
  const stateChanges: CanonicalStateChange[] = [
    {
      change_id: 'SC-0001',
      category: 'epistemic_change',
      subject_entity_id: 'ENT-001',
      target_fact_id: 'F-0001',
      summary: '陆衡起初听信水手传闻，误解东港税关位于南岸',
      from_value: '未知',
      to_value: 'misunderstands',
      epistemic_status: 'misunderstands',
      disclosed_in_chapter: 'ch03',
      occurred_at: { kind: 'at', anchor_id: 'T1' },
      evidence: [
        {
          evidence_id: 'EV-201',
          chapter_id: 'ch03',
          line_start: 5,
          line_end: 5,
          quote: '码头水手私下议论，东港税关一直设在南岸旧楼里。',
          evidence_type: 'rumor_or_document',
          stance: 'support',
        },
      ],
    },
    {
      change_id: 'SC-0002',
      category: 'epistemic_change',
      subject_entity_id: 'ENT-001',
      target_fact_id: 'F-0003',
      summary: '陆衡在旧船坞误以为老周葬身海底',
      from_value: '未知',
      to_value: 'believes_false',
      epistemic_status: 'believes_false',
      disclosed_in_chapter: 'ch03',
      occurred_at: { kind: 'at', anchor_id: 'T1' },
      evidence: [
        {
          evidence_id: 'EV-202',
          chapter_id: 'ch03',
          line_start: 4,
          line_end: 4,
          quote: '老周当年葬身海底',
          evidence_type: 'character_statement',
          stance: 'support',
        },
      ],
    },
    {
      change_id: 'SC-0003',
      category: 'epistemic_change',
      subject_entity_id: 'ENT-001',
      target_fact_id: 'F-0003',
      summary: '第十回陆衡仍未查看来信，继续认为老周遇难',
      from_value: 'believes_false',
      to_value: 'believes_false',
      epistemic_status: 'believes_false',
      disclosed_in_chapter: 'ch10',
      occurred_at: { kind: 'at', anchor_id: 'T2' },
      evidence: [
        {
          evidence_id: 'EV-203',
          chapter_id: 'ch10',
          line_start: 3,
          line_end: 3,
          quote: '陆衡仍以为老周早已遇难，并未查看那封海商来信。',
          evidence_type: 'character_observation',
          stance: 'support',
        },
      ],
    },
    {
      change_id: 'SC-0004',
      category: 'epistemic_change',
      subject_entity_id: 'ENT-001',
      target_fact_id: 'F-0003',
      summary: '第十七回陆衡发现铜扣后开始怀疑老周尚在人世',
      from_value: 'believes_false',
      to_value: 'suspects',
      epistemic_status: 'suspects',
      disclosed_in_chapter: 'ch17',
      occurred_at: { kind: 'at', anchor_id: 'T3' },
      evidence: [
        {
          evidence_id: 'EV-204',
          chapter_id: 'ch17',
          line_start: 1,
          line_end: 1,
          quote: '怀疑老周可能尚在人世。',
          evidence_type: 'character_observation',
          stance: 'support',
        },
      ],
    },
    {
      change_id: 'SC-0005',
      category: 'epistemic_change',
      subject_entity_id: 'ENT-001',
      target_fact_id: 'F-0003',
      summary: '第二十五回陆衡与老周重逢并确认其存活',
      from_value: 'suspects',
      to_value: 'confirmed',
      epistemic_status: 'confirmed',
      disclosed_in_chapter: 'ch25',
      occurred_at: { kind: 'at', anchor_id: 'T4' },
      evidence: [
        {
          evidence_id: 'EV-205',
          chapter_id: 'ch25',
          line_start: 1,
          line_end: 1,
          quote: '陆衡在南岛码头与老周正式重逢，确认老周一直存活。',
          evidence_type: 'narrator_statement',
          stance: 'support',
        },
      ],
    },
    {
      change_id: 'SC-0006',
      category: 'resource_transfer',
      subject_entity_id: 'ENT-004',
      object_entity_id: 'ENT-001',
      summary: '港务铜牌原属苏林持有',
      from_value: '无',
      to_value: '苏林持有',
      disclosed_in_chapter: 'ch03',
      occurred_at: { kind: 'at', anchor_id: 'T0' },
      evidence: [
        {
          evidence_id: 'EV-206',
          chapter_id: 'ch03',
          line_start: 3,
          line_end: 3,
          quote: '这块铜牌原属苏林',
          evidence_type: 'narrator_statement',
          stance: 'support',
        },
      ],
    },
    {
      change_id: 'SC-0007',
      category: 'resource_transfer',
      subject_entity_id: 'ENT-004',
      object_entity_id: 'ENT-001',
      summary: '苏林在旧船坞将港务铜牌亲手交给陆衡',
      from_value: '苏林持有',
      to_value: '陆衡持有',
      disclosed_in_chapter: 'ch03',
      occurred_at: { kind: 'at', anchor_id: 'T1' },
      evidence: [
        {
          evidence_id: 'EV-207',
          chapter_id: 'ch03',
          line_start: 3,
          line_end: 3,
          quote: '是他在旧船坞亲手交给陆衡的信物。',
          evidence_type: 'narrator_statement',
          stance: 'support',
        },
      ],
    },
    {
      change_id: 'SC-0008',
      category: 'entity_state',
      subject_entity_id: 'ENT-004',
      summary: '陆衡搬运旧箱时港务铜牌落入水沟遗失',
      from_value: '陆衡持有',
      to_value: '遗失于水沟',
      disclosed_in_chapter: 'ch10',
      occurred_at: { kind: 'at', anchor_id: 'T2' },
      evidence: [
        {
          evidence_id: 'EV-208',
          chapter_id: 'ch10',
          line_start: 1,
          line_end: 1,
          quote: '港务铜牌在搬运时不慎落入水沟遗失。',
          evidence_type: 'direct_event',
          stance: 'support',
        },
      ],
    },
    {
      change_id: 'SC-0009',
      category: 'entity_state',
      subject_entity_id: 'ENT-004',
      summary: '陆衡在水沟边找回港务铜牌并重新收起',
      from_value: '遗失于水沟',
      to_value: '陆衡重新持有',
      disclosed_in_chapter: 'ch17',
      occurred_at: { kind: 'at', anchor_id: 'T3' },
      evidence: [
        {
          evidence_id: 'EV-209',
          chapter_id: 'ch17',
          line_start: 2,
          line_end: 2,
          quote: '他在水沟边找到了遗失的港务铜牌',
          evidence_type: 'direct_event',
          stance: 'support',
        },
      ],
    },
    {
      change_id: 'SC-0010',
      category: 'unresolved_lifecycle',
      subject_entity_id: 'ENT-001',
      unresolved_id: 'U-0001',
      summary: '暗红印记旁出现模糊小字，线索有进展',
      from_value: 'open',
      to_value: 'progressed',
      lifecycle_status: 'progressed',
      disclosed_in_chapter: 'ch10',
      occurred_at: { kind: 'at', anchor_id: 'T2' },
      evidence: [
        {
          evidence_id: 'EV-210',
          chapter_id: 'ch10',
          line_start: 6,
          line_end: 6,
          quote: '旧船坞暗红印记旁新添了一行模糊小字。',
          evidence_type: 'character_observation',
          stance: 'support',
        },
      ],
    },
    {
      change_id: 'SC-0011',
      category: 'unresolved_lifecycle',
      subject_entity_id: 'ENT-001',
      unresolved_id: 'U-0001',
      summary: '旧档附页证实暗红印记只是普通封蜡，伏笔已解决',
      from_value: 'progressed',
      to_value: 'resolved',
      lifecycle_status: 'resolved',
      disclosed_in_chapter: 'ch18',
      occurred_at: { kind: 'at', anchor_id: 'T4' },
      evidence: [
        {
          evidence_id: 'EV-211',
          chapter_id: 'ch18',
          line_start: 2,
          line_end: 2,
          quote: '沉船货箱上的暗红印记其实只是普通船行封蜡，并非异象。',
          evidence_type: 'narrator_statement',
          stance: 'support',
        },
      ],
    },
    {
      change_id: 'SC-0012',
      category: 'unresolved_lifecycle',
      subject_entity_id: 'ENT-001',
      unresolved_id: 'U-0002',
      summary: '铜牌遗失后又重拾，七日内归还承诺已失效',
      from_value: 'open',
      to_value: 'invalidated',
      lifecycle_status: 'invalidated',
      disclosed_in_chapter: 'ch17',
      occurred_at: { kind: 'at', anchor_id: 'T3' },
      evidence: [
        {
          evidence_id: 'EV-212',
          chapter_id: 'ch17',
          line_start: 3,
          line_end: 3,
          quote: '陆衡重新收起铜牌，没有再提归还之事。',
          evidence_type: 'character_observation',
          stance: 'support',
        },
      ],
    },
  ]
  writeJsonl(path.join(wikiDir, 'canonical', 'state_changes.jsonl'), stateChanges)

  // Canonical unresolved
  const unresolveds: CanonicalUnresolved[] = [
    {
      unresolved_id: 'U-0001',
      item_type: 'suspected_hook',
      title: '箱角暗红印记',
      detail: '旧船坞货箱角部存在神秘暗红印记，起初无人知晓来历。',
      related_entity_ids: ['ENT-001', 'ENT-003'],
      introduced_at: { kind: 'at', anchor_id: 'T1' },
      disclosed_in_chapter: 'ch03',
      initial_lifecycle_status: 'open',
      evidence: [
        {
          evidence_id: 'EV-301',
          chapter_id: 'ch03',
          line_start: 7,
          line_end: 7,
          quote: '箱角烙着一枚从未见过的暗红印记，无人说得清来历。',
          evidence_type: 'character_observation',
          stance: 'support',
        },
      ],
    },
    {
      unresolved_id: 'U-0002',
      item_type: 'promise_debt',
      title: '七日内归还铜牌承诺',
      detail: '陆衡承诺七日内归还港务铜牌。',
      related_entity_ids: ['ENT-001', 'ENT-004'],
      introduced_at: { kind: 'at', anchor_id: 'T1' },
      disclosed_in_chapter: 'ch03',
      initial_lifecycle_status: 'open',
      evidence: [
        {
          evidence_id: 'EV-302',
          chapter_id: 'ch03',
          line_start: 8,
          line_end: 8,
          quote: '陆衡许诺，七日内必定归还这枚港务铜牌。',
          evidence_type: 'character_statement',
          stance: 'support',
        },
      ],
    },
  ]
  writeJsonl(path.join(wikiDir, 'canonical', 'unresolved.jsonl'), unresolveds)

  // Asset trace map
  const traceMap: AssetTraceMap = {
    version: 1,
    work_id: 'demo_fleet_harbor',
    design_items: [
      {
        design_id: 'D-0001',
        title: '东港税关直辖归属与暗红印记伏笔',
        whitepaper_section: '模块 4 · 势力生态与动态局势',
        fact_ids: ['F-0001', 'F-0008'],
        unresolved_ids: ['U-0001'],
        asset_refs: [
          { asset_type: 'entity', asset_id: 'ent_east_customs', note: '共享设定词条' },
          { asset_type: 'test_case', asset_id: 'test_east_customs_authority', note: '定向回归测试' },
        ],
        status: 'active',
      },
      {
        design_id: 'D-0002',
        title: '纯原创港口潮汐民俗补充',
        whitepaper_section: '模块 2 · 世界空间与社会环境',
        fact_ids: [],
        unresolved_ids: [],
        asset_refs: [{ asset_type: 'entity', asset_id: 'ent_tide_folklore', note: '纯原创扩展' }],
        status: 'active',
      },
    ],
  }
  fs.writeFileSync(path.join(wikiDir, 'asset-trace-map.json'), JSON.stringify(traceMap, null, 2), 'utf8')
}

function copyDir(src: string, dst: string): void {
  fs.mkdirSync(dst, { recursive: true })
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name)
    const d = path.join(dst, entry.name)
    if (entry.isDirectory()) copyDir(s, d)
    else fs.copyFileSync(s, d)
  }
}

function runTest(name: string, fn: () => void): void {
  fn()
  console.log(`✅ ${name} PASSED`)
}

function main(): void {
  const rootTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'df-canon-wiki-test-'))
  const baseDir = path.join(rootTmp, 'base')
  buildBaseFixture(baseDir)

  try {
    // T1: 合法全库校验
    runTest('T1 合法全库结构校验与原文精确验真', () => {
      const report = validateCanonWiki(baseDir)
      assert.equal(report.ok, true, `预期通过，实际错误: ${JSON.stringify(report.errors)}`)
      assert.equal(report.errors.length, 0)
      assert.equal(report.stats.canonicalEntities, 4)
      assert.equal(report.stats.canonicalFacts, 9)
      assert.equal(report.stats.canonicalStateChanges, 12)
      assert.equal(report.stats.canonicalUnresolved, 2)
      assert.equal(report.stats.verificationCounts.disputed, 1)
      assert.equal(report.stats.verificationCounts.superseded, 1)
      assert.equal(report.stats.derivationCounts.cross_evidence_inference, 1)
    })

    // T2: 打假防线（虚构引文 + 行号越界）
    runTest('T2 打假防线（QUOTE_NOT_FOUND + LINE_OUT_OF_RANGE）', () => {
      const dir = path.join(rootTmp, 't2')
      copyDir(baseDir, dir)
      const factsPath = path.join(dir, 'canonical', 'facts.jsonl')
      const lines = fs.readFileSync(factsPath, 'utf8').trim().split('\n')
      const f1 = JSON.parse(lines[0]) as CanonicalFact
      f1.evidence[0].quote = '总督府旧档明文记载，东港税关早在故事开端之前便已设立于西岬。' // 篡改 1 字
      const f2 = JSON.parse(lines[1]) as CanonicalFact
      f2.evidence[0].line_start = 999
      f2.evidence[0].line_end = 999
      lines[0] = JSON.stringify(f1)
      lines[1] = JSON.stringify(f2)
      fs.writeFileSync(factsPath, lines.join('\n') + '\n', 'utf8')

      const report = validateCanonWiki(dir)
      assert.equal(report.ok, false)
      const codes = report.errors.map((e) => e.code)
      assert.ok(codes.includes('QUOTE_NOT_FOUND'), `应报 QUOTE_NOT_FOUND，实际: ${codes.join(',')}`)
      assert.ok(codes.includes('LINE_OUT_OF_RANGE'), `应报 LINE_OUT_OF_RANGE，实际: ${codes.join(',')}`)
    })

    // T3: 阶段 1 写权限硬隔离
    runTest('T3 阶段 1 写权限硬隔离（STAGE1_PERMISSION_VIOLATION）', () => {
      const dir = path.join(rootTmp, 't3')
      copyDir(baseDir, dir)
      const s1Facts = path.join(dir, 'stage1', 'ch03', 'facts.jsonl')
      const rec = JSON.parse(fs.readFileSync(s1Facts, 'utf8').trim()) as Record<string, unknown>
      rec.valid_from = 'before_story'
      rec.verification = 'reviewed'
      fs.writeFileSync(s1Facts, JSON.stringify(rec) + '\n', 'utf8')

      const report = validateCanonWiki(dir, { stage1OnlyChapter: 'ch03' })
      assert.equal(report.ok, false)
      const permErrs = report.errors.filter((e) => e.code === 'STAGE1_PERMISSION_VIOLATION')
      assert.equal(permErrs.length, 1)
      assert.ok(permErrs[0].message.includes('valid_from'))
      assert.ok(permErrs[0].message.includes('verification'))
    })

    // T4: 跨证据归纳防伪装/防无据
    runTest('T4 跨证据归纳防无据与保留推断性质（UNGROUNDED_INFERENCE）', () => {
      const dir = path.join(rootTmp, 't4')
      copyDir(baseDir, dir)
      const factsPath = path.join(dir, 'canonical', 'facts.jsonl')
      const lines = fs.readFileSync(factsPath, 'utf8').trim().split('\n')
      const f5 = JSON.parse(lines[4]) as CanonicalFact
      delete f5.derived_from_fact_ids
      f5.evidence = [f5.evidence[0]] // 仅剩 1 条证据且无 derived_from_fact_ids
      lines[4] = JSON.stringify(f5)
      fs.writeFileSync(factsPath, lines.join('\n') + '\n', 'utf8')

      const report = validateCanonWiki(dir)
      assert.equal(report.ok, false)
      assert.ok(report.errors.some((e) => e.code === 'UNGROUNDED_INFERENCE' && e.recordId === 'F-0005'))

      // 合法归纳即便 reviewed 仍保留 cross_evidence_inference
      const baseWiki = queryHistoricalSlice(baseDir, { view: 'objective', anchorId: 'T3' })
      assert.equal(baseWiki.view, 'objective')
      if (baseWiki.view === 'objective') {
        const inf = baseWiki.activeFacts.find((f) => f.fact_id === 'F-0005')
        assert.ok(inf, 'F-0005 应在 T3 生效')
        assert.equal(inf?.derivation, 'cross_evidence_inference')
      }
    })

    // T5: 盲测冻结防篡改
    runTest('T5 盲测冻结防篡改（BLIND_FREEZE_TAMPERED）', () => {
      const dir = path.join(rootTmp, 't5')
      copyDir(baseDir, dir)
      const manifestPath = path.join(dir, 'manifest.json')
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as ManifestDoc
      const freezeFiles: Record<string, string> = {}
      for (const fname of ['entities.jsonl', 'facts.jsonl', 'state_changes.jsonl', 'unresolved.jsonl']) {
        const rel = `stage1/ch24/${fname}`
        freezeFiles[rel] = sha256Hex(fs.readFileSync(path.join(dir, rel)))
      }
      manifest.blind_test_freeze = {
        ch24: { frozen_at: '2026-12-31T00:00:00Z', files: freezeFiles },
      }
      fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8')

      // 冻结后完整应通过
      assert.equal(validateCanonWiki(dir).ok, true)

      // 篡改 1 字节
      const target = path.join(dir, 'stage1', 'ch24', 'facts.jsonl')
      fs.appendFileSync(target, ' ', 'utf8')
      const report = validateCanonWiki(dir)
      assert.equal(report.ok, false)
      assert.ok(report.errors.some((e) => e.code === 'BLIND_FREEZE_TAMPERED'))
    })

    // T6: 场景 1（后期披露的早期客观事实）
    runTest('T6 场景 1：后期披露的早期客观事实（三视角分离）', () => {
      const readerCh03 = queryHistoricalSlice(baseDir, { view: 'reader', chapterId: 'ch03' })
      assert.equal(readerCh03.view, 'reader')
      if (readerCh03.view === 'reader') {
        assert.ok(!readerCh03.disclosedFacts.some((f) => f.fact_id === 'F-0001'), 'Ch3 读者视角不得提前泄露第 18 章披露的东岬真相')
        assert.ok(readerCh03.disclosedFacts.some((f) => f.fact_id === 'F-0002'), 'Ch3 读者视角应包含南岸传闻')
      }

      const objT1 = queryHistoricalSlice(baseDir, { view: 'objective', anchorId: 'T1' })
      assert.equal(objT1.view, 'objective')
      if (objT1.view === 'objective') {
        const f1 = objT1.activeFacts.find((f) => f.fact_id === 'F-0001')
        assert.ok(f1, 'T1 客观视角必须包含故事开端前已成立的第 18 章披露真相 F-0001')
      }

      const epT1 = queryHistoricalSlice(baseDir, { view: 'epistemic', anchorId: 'T1', characterId: 'ENT-001' })
      assert.equal(epT1.view, 'epistemic')
      if (epT1.view === 'epistemic') {
        assert.equal(epT1.beliefs['F-0001']?.epistemic_status, 'misunderstands')
      }
    })

    // T7: 场景 2（人物误解→怀疑→确认 4 切点 × 3 视角）
    runTest('T7 场景 2：人物误解→怀疑→确认 4 切点 × 3 视角连续变化', () => {
      // Ch3 / T1
      const r3 = queryHistoricalSlice(baseDir, { view: 'reader', chapterId: 'ch03' })
      assert.equal(r3.view, 'reader')
      if (r3.view === 'reader') {
        assert.ok(!r3.disclosedFacts.some((f) => f.fact_id === 'F-0003'), 'Ch3 读者尚未确认老周存活')
      }
      const o1 = queryHistoricalSlice(baseDir, { view: 'objective', anchorId: 'T1' })
      assert.equal(o1.view, 'objective')
      if (o1.view === 'objective') {
        assert.ok(o1.activeFacts.some((f) => f.fact_id === 'F-0003'), 'T1 客观世界老周始终存活')
      }
      const e1 = queryHistoricalSlice(baseDir, { view: 'epistemic', anchorId: 'T1', characterId: 'ENT-001' })
      if (e1.view === 'epistemic') assert.equal(e1.beliefs['F-0003']?.epistemic_status, 'believes_false')

      // Ch10 / T2
      const r10 = queryHistoricalSlice(baseDir, { view: 'reader', chapterId: 'ch10' })
      if (r10.view === 'reader') {
        assert.ok(r10.disclosedFacts.some((f) => f.fact_id === 'F-0003'), 'Ch10 读者已知晓老周存活')
      }
      const e2 = queryHistoricalSlice(baseDir, { view: 'epistemic', anchorId: 'T2', characterId: 'ENT-001' })
      if (e2.view === 'epistemic') assert.equal(e2.beliefs['F-0003']?.epistemic_status, 'believes_false')

      // Ch17 / T3
      const e3 = queryHistoricalSlice(baseDir, { view: 'epistemic', anchorId: 'T3', characterId: 'ENT-001' })
      if (e3.view === 'epistemic') assert.equal(e3.beliefs['F-0003']?.epistemic_status, 'suspects')

      // Ch25 / T4
      const e4 = queryHistoricalSlice(baseDir, { view: 'epistemic', anchorId: 'T4', characterId: 'ENT-001' })
      if (e4.view === 'epistemic') assert.equal(e4.beliefs['F-0003']?.epistemic_status, 'confirmed')
    })

    // T8: 场景 3（物品获得→转移→遗失→重新获得）
    runTest('T8 场景 3：物品获得→转移→遗失→重新获得（历史状态不覆写过去）', () => {
      const expected: Array<[string, string]> = [
        ['T0', '苏林持有'],
        ['T1', '陆衡持有'],
        ['T2', '遗失于水沟'],
        ['T3', '陆衡重新持有'],
        ['T4', '陆衡重新持有'],
      ]
      for (const [anchor, state] of expected) {
        const slice = queryHistoricalSlice(baseDir, { view: 'objective', anchorId: anchor })
        assert.equal(slice.view, 'objective')
        if (slice.view === 'objective') {
          const itemState = slice.entityStates['ENT-004']
          assert.ok(itemState?.latestState, `${anchor} 应存在港务铜牌状态`)
          assert.equal(itemState?.latestState?.to_value, state, `${anchor} 铜牌状态不匹配`)
        }
      }
    })

    // T9: 场景 4（伏笔出现→推进→解决 / 失效）
    runTest('T9 场景 4：伏笔出现→推进→解决 / 失效生命周期历史还原', () => {
      const check = (anchor: string, uid: string, expected: string): void => {
        const slice = queryHistoricalSlice(baseDir, { view: 'objective', anchorId: anchor })
        if (slice.view === 'objective') {
          assert.equal(slice.unresolvedStates[uid]?.lifecycle_status, expected, `${anchor} ${uid} 状态不符`)
        }
      }
      check('T1', 'U-0001', 'open')
      check('T2', 'U-0001', 'progressed')
      check('T3', 'U-0001', 'progressed')
      check('T4', 'U-0001', 'resolved')
      check('T1', 'U-0002', 'open')
      check('T3', 'U-0002', 'invalidated')
    })

    // T10: 场景 5（disputed 冲突）+ 场景 6（偏序不可比 + 环检测）
    runTest('T10 场景 5/6：disputed 冲突隔离 + 偏序不可比锚点 + 环检测', () => {
      const objT1 = queryHistoricalSlice(baseDir, { view: 'objective', anchorId: 'T1' })
      assert.equal(objT1.view, 'objective')
      if (objT1.view === 'objective') {
        assert.ok(objT1.disputedFacts.some((f) => f.fact_id === 'F-0004'), 'F-0004 应入 disputedFacts')
        assert.ok(!objT1.activeFacts.some((f) => f.fact_id === 'F-0004'), 'disputed 事实不得进入 activeFacts')
        assert.ok(objT1.uncertainFacts.some((f) => f.fact_id === 'F-0009'), 'candidate 事实应入 uncertainFacts')
      }

      const branchA = queryHistoricalSlice(baseDir, { view: 'objective', anchorId: 'T_branch_A' })
      if (branchA.view === 'objective') {
        assert.ok(branchA.activeFacts.some((f) => f.fact_id === 'F-0006'), 'T_branch_A 应激活 F-0006')
        assert.ok(!branchA.activeFacts.some((f) => f.fact_id === 'F-0007'), 'T_branch_A 不得提前激活不可比支线的 F-0007')
        assert.ok(branchA.uncertainFacts.some((f) => f.fact_id === 'F-0007'), '不可比支线 F-0007 应落入 uncertainFacts')
      }
      const objT4 = queryHistoricalSlice(baseDir, { view: 'objective', anchorId: 'T4' })
      if (objT4.view === 'objective') {
        assert.ok(objT4.activeFacts.some((f) => f.fact_id === 'F-0006'))
        assert.ok(objT4.activeFacts.some((f) => f.fact_id === 'F-0007'))
      }

      // 环检测
      const dir = path.join(rootTmp, 't10-cycle')
      copyDir(baseDir, dir)
      const anchorsPath = path.join(dir, 'timeline_anchors.json')
      const anchorsDoc = JSON.parse(fs.readFileSync(anchorsPath, 'utf8')) as TimelineAnchorsDoc
      anchorsDoc.edges.push({ edge_id: 'EDGE-BAD', from_anchor_id: 'T4', to_anchor_id: 'T1', relation: 'before' })
      fs.writeFileSync(anchorsPath, JSON.stringify(anchorsDoc, null, 2), 'utf8')
      const report = validateCanonWiki(dir)
      assert.equal(report.ok, false)
      assert.ok(report.errors.some((e) => e.code === 'TIMELINE_CYCLE_ERROR'))
    })

    // T11: 场景 7（勘误旧事实保留旧证 + 离线溯源影响扫描）
    runTest('T11 场景 7：新章勘误保留旧证据 + 离线溯源影响扫描', () => {
      const r3 = queryHistoricalSlice(baseDir, { view: 'reader', chapterId: 'ch03' })
      if (r3.view === 'reader') {
        const oldF = r3.disclosedFacts.find((f) => f.fact_id === 'F-0008')
        assert.ok(oldF, 'Ch3 读者视角仍应见早期旧事实 F-0008')
        assert.equal(oldF?.later_superseded, true)
      }
      const o1 = queryHistoricalSlice(baseDir, { view: 'objective', anchorId: 'T1' })
      if (o1.view === 'objective') {
        assert.ok(!o1.activeFacts.some((f) => f.fact_id === 'F-0008'), 'superseded 旧事实不得进入 activeFacts')
        assert.ok(o1.supersededHistory.some((f) => f.fact_id === 'F-0008' && f.superseded_by === 'F-0003'))
      }

      const impact = scanTraceImpact(baseDir, { factIds: ['F-0008'], unresolvedIds: ['U-0001'] })
      assert.equal(impact.affected_design_items.length, 1)
      assert.equal(impact.affected_design_items[0].design_id, 'D-0001')
      assert.ok(impact.affected_design_items[0].asset_refs.some((a) => a.asset_id === 'test_east_customs_authority'))
      assert.ok(impact.at_risk_warnings.some((w) => w.design_id === 'D-0001' && w.reason.includes('superseded')))
    })

    // T12: 单源 Markdown 渲染 + CLI 子进程端到端冒烟
    runTest('T12 单源 Markdown 渲染 + CLI 子进程端到端冒烟', () => {
      const outDir = path.join(rootTmp, 'rendered')
      const renderRes = renderMarkdownWiki(baseDir, outDir)
      assert.equal(renderRes.files.length, 5)
      for (const fname of ['README.md', 'entities.md', 'timeline.md', 'unresolved.md', 'audit-report.md']) {
        const fp = path.join(outDir, fname)
        assert.ok(fs.existsSync(fp), `缺少渲染文件 ${fname}`)
        const txt = fs.readFileSync(fp, 'utf8')
        assert.ok(txt.includes('严禁手工编辑'), `${fname} 应包含单源渲染警示头`)
      }
      const auditText = fs.readFileSync(path.join(outDir, 'audit-report.md'), 'utf8')
      assert.ok(auditText.includes('F-0004'), 'audit-report 应列出争议事实 F-0004')
      assert.ok(auditText.includes('F-0008'), 'audit-report 应列出被替代事实 F-0008')
      assert.ok(auditText.includes('F-0005'), 'audit-report 应列出跨证据归纳 F-0005')

      const runCli = (args: string[]): string => {
        const res = spawnSync(process.execPath, ['--import', 'tsx', CLI_PATH, ...args], {
          encoding: 'utf8',
        })
        assert.equal(res.status, 0, `CLI 失败 (${args.join(' ')}): stderr=${res.stderr} stdout=${res.stdout}`)
        return res.stdout
      }

      const valOut = runCli(['validate', '--dir', baseDir, '--json'])
      const valJson = JSON.parse(valOut) as { ok: boolean }
      assert.equal(valJson.ok, true)

      const sliceOut = runCli(['slice', '--dir', baseDir, '--view', 'epistemic', '--anchor', 'T3', '--character', 'ENT-001'])
      const sliceJson = JSON.parse(sliceOut) as { beliefs: Record<string, { epistemic_status: string }> }
      assert.equal(sliceJson.beliefs['F-0003']?.epistemic_status, 'suspects')

      const traceOut = runCli(['trace-impact', '--dir', baseDir, '--facts', 'F-0008', '--unresolved', 'U-0001'])
      const traceJson = JSON.parse(traceOut) as { affected_design_items: Array<{ design_id: string }> }
      assert.equal(traceJson.affected_design_items[0]?.design_id, 'D-0001')
    })

    console.log('\n🎉 verify-canon-wiki: T1–T12 全部通过！')
  } finally {
    fs.rmSync(rootTmp, { recursive: true, force: true })
  }
}

main()
