/**
 * 浮生绘（Fusheng）原著 Wiki 通用离线工具链自动化回归套件
 *
 * 100% 脱敏原创虚构夹具《风帆港纪事》，在独立 os.tmpdir() 临时目录中覆盖 T1–T20：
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
 *   T13 缺陷 1：JSONL 行序无关性（四表乱序与同章多生命周期变更乱序）
 *   T14 缺陷 2：偏序并行分支汇合后的实体状态 / 伏笔生命周期 / 角色认知恢复
 *   T15 缺陷 3：阶段 1 缺失文件、跨章/悬空引用、嵌套越权与披露章晚于引文
 *   T16 缺陷 4：盲测冻结完整性（漏冻、额外文件、非法路径、未知章节）
 *   T17 缺陷 5：derived_from_fact_ids 自引用/循环推断与无原文依据拦截 + superseded_by 环
 *   T18 缺陷 6：effective_time 与 between 区间倒置拦截
 *   T19 缺陷 7：reader 读者视角结构字段与摘要文本防剧透
 *   T20 缺陷 8：trace-impact 间接派生/替代传导 + 缺陷 9：F-0006 夹具语义断言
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
      { anchor_id: 'T_branch_A', label: '并行支线甲', summary: '南岛养伤支线（与支线乙无先后边）', disclosed_in_chapter: 'ch10' },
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
      subject_entity_id: 'ENT-002',
      predicate: '南岛行踪',
      value: '在南岛养伤',
      domain: 'event',
      summary: '并行支线甲：老周在南岛养伤。',
      derivation: 'explicit_text',
      evidence_type: 'rumor_or_document',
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
      subject_entity_id: 'ENT-003',
      predicate: '旧档复核状态',
      value: '总督府旧档已查明东岬设立记录',
      domain: 'event',
      summary: '并行支线乙：总督府旧档查明东港税关东岬记录。',
      derivation: 'explicit_text',
      evidence_type: 'narrator_statement',
      evidence: [
        {
          evidence_id: 'EV-110',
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
      predicate: '铜牌交接归档流程',
      value: '待核实',
      domain: 'faction_institution',
      summary: '关于东港税关铜牌交接归档流程的候选事实（待核实）。',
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
        assert.equal(oldF?.superseded_as_of_chapter, false, 'Ch3 尚不知后文勘误，不得提前标 superseded')
        assert.equal(oldF?.verification, 'reviewed', 'Ch3 读者视角应呈现当时核实状态 reviewed')
        assert.ok(!oldF?.summary.includes('勘误') && !oldF?.summary.includes('替代'), 'Ch3 读者视角摘要不得泄露后文勘误')
      }
      const r10 = queryHistoricalSlice(baseDir, { view: 'reader', chapterId: 'ch10' })
      if (r10.view === 'reader') {
        const oldF10 = r10.disclosedFacts.find((f) => f.fact_id === 'F-0008')
        assert.ok(oldF10, 'Ch10 读者视角仍可见旧事实 F-0008 及其勘误状态')
        assert.equal(oldF10?.superseded_as_of_chapter, true)
        assert.equal(oldF10?.verification, 'superseded')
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

    // T13: 缺陷 1 - JSONL 行序无关性
    runTest('T13 缺陷 1：JSONL 行序无关性（四表乱序与同章多生命周期变更乱序）', () => {
      const dirA = path.join(rootTmp, 't13-a')
      const dirB = path.join(rootTmp, 't13-b')
      copyDir(baseDir, dirA)
      copyDir(baseDir, dirB)

      const extraLifecycle: CanonicalStateChange[] = [
        {
          change_id: 'SC-0010A',
          category: 'unresolved_lifecycle',
          subject_entity_id: 'ENT-001',
          unresolved_id: 'U-0001',
          summary: '第 10 章第 5 行出现关税共议疑问',
          from_value: 'open',
          to_value: 'disputed',
          lifecycle_status: 'disputed',
          disclosed_in_chapter: 'ch10',
          occurred_at: { kind: 'at', anchor_id: 'T2' },
          evidence: [
            {
              evidence_id: 'EV-210A',
              chapter_id: 'ch10',
              line_start: 5,
              line_end: 5,
              quote: '港口关税由各关监督与港务总督共议',
              evidence_type: 'narrator_statement',
              stance: 'support',
            },
          ],
        },
        {
          change_id: 'SC-0010B',
          category: 'unresolved_lifecycle',
          subject_entity_id: 'ENT-001',
          unresolved_id: 'U-0001',
          summary: '第 10 章第 6 行暗红印记有新进展',
          from_value: 'disputed',
          to_value: 'progressed',
          lifecycle_status: 'progressed',
          disclosed_in_chapter: 'ch10',
          occurred_at: { kind: 'at', anchor_id: 'T2' },
          evidence: [
            {
              evidence_id: 'EV-210B',
              chapter_id: 'ch10',
              line_start: 6,
              line_end: 6,
              quote: '旧船坞暗红印记旁新添了一行模糊小字。',
              evidence_type: 'character_observation',
              stance: 'support',
            },
          ],
        },
      ]

      const scA = fs
        .readFileSync(path.join(dirA, 'canonical', 'state_changes.jsonl'), 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as CanonicalStateChange)
        .filter((sc) => sc.change_id !== 'SC-0010' && sc.change_id !== 'SC-0011')
      const scB = fs
        .readFileSync(path.join(dirB, 'canonical', 'state_changes.jsonl'), 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as CanonicalStateChange)
        .filter((sc) => sc.change_id !== 'SC-0010' && sc.change_id !== 'SC-0011')
      writeJsonl(path.join(dirA, 'canonical', 'state_changes.jsonl'), [...scA, ...extraLifecycle])
      writeJsonl(path.join(dirB, 'canonical', 'state_changes.jsonl'), [
        ...scB,
        extraLifecycle[1],
        extraLifecycle[0],
      ])

      // 反转 dirB 全部四张主表行序
      for (const fname of ['entities.jsonl', 'facts.jsonl', 'state_changes.jsonl', 'unresolved.jsonl']) {
        const fp = path.join(dirB, 'canonical', fname)
        const lines = fs.readFileSync(fp, 'utf8').trim().split('\n')
        lines.reverse()
        fs.writeFileSync(fp, lines.join('\n') + '\n', 'utf8')
      }

      assert.equal(validateCanonWiki(dirA).ok, true)
      assert.equal(validateCanonWiki(dirB).ok, true)

      const queries = [
        { view: 'reader' as const, chapterId: 'ch03' },
        { view: 'reader' as const, chapterId: 'ch10' },
        { view: 'objective' as const, anchorId: 'T1' },
        { view: 'objective' as const, anchorId: 'T3' },
        { view: 'epistemic' as const, anchorId: 'T3', characterId: 'ENT-001' },
      ]
      for (const q of queries) {
        assert.equal(
          JSON.stringify(queryHistoricalSlice(dirA, q)),
          JSON.stringify(queryHistoricalSlice(dirB, q)),
          `行序变化不应影响切片结果: ${JSON.stringify(q)}`,
        )
      }
      assert.equal(
        JSON.stringify(scanTraceImpact(dirA, { factIds: ['F-0003'] })),
        JSON.stringify(scanTraceImpact(dirB, { factIds: ['F-0003'] })),
        '行序变化不应影响 trace-impact 结果',
      )

      const r10A = queryHistoricalSlice(dirA, { view: 'reader', chapterId: 'ch10' })
      const r10B = queryHistoricalSlice(dirB, { view: 'reader', chapterId: 'ch10' })
      if (r10A.view === 'reader' && r10B.view === 'reader') {
        assert.equal(
          r10A.disclosedUnresolved.find((u) => u.unresolved_id === 'U-0001')?.lifecycle_status,
          'progressed',
          '同章同锚点多条生命周期变更应按行号确定性排序（第 6 行在后）',
        )
        assert.equal(
          r10B.disclosedUnresolved.find((u) => u.unresolved_id === 'U-0001')?.lifecycle_status,
          'progressed',
        )
      }

      // 同章同证据行三条生命周期变更（at T1 / at T2 / unknown）六种排列必须完全一致
      const baseSc = fs
        .readFileSync(path.join(baseDir, 'canonical', 'state_changes.jsonl'), 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as CanonicalStateChange)
        .filter((sc) => sc.change_id !== 'SC-0010' && sc.change_id !== 'SC-0011')

      const mkSameLine = (
        changeId: string,
        evId: string,
        occurredAt: CanonicalStateChange['occurred_at'],
        status: CanonicalStateChange['lifecycle_status'],
      ): CanonicalStateChange => ({
        change_id: changeId,
        category: 'unresolved_lifecycle',
        subject_entity_id: 'ENT-001',
        unresolved_id: 'U-0001',
        summary: `同章同行测试 ${changeId}`,
        from_value: 'open',
        to_value: status!,
        lifecycle_status: status,
        disclosed_in_chapter: 'ch10',
        occurred_at: occurredAt,
        evidence: [
          {
            evidence_id: evId,
            chapter_id: 'ch10',
            line_start: 6,
            line_end: 6,
            quote: '旧船坞暗红印记旁新添了一行模糊小字。',
            evidence_type: 'character_observation',
            stance: 'support',
          },
        ],
      })

      const sameLineChanges: CanonicalStateChange[] = [
        mkSameLine('SC-0015', 'EV-210C', { kind: 'at', anchor_id: 'T1' }, 'progressed'),
        mkSameLine('SC-0013', 'EV-210D', { kind: 'at', anchor_id: 'T2' }, 'resolved'),
        mkSameLine('SC-0014', 'EV-210E', { kind: 'unknown' }, 'disputed'),
      ]
      const permutations = [
        [0, 1, 2],
        [0, 2, 1],
        [1, 0, 2],
        [1, 2, 0],
        [2, 0, 1],
        [2, 1, 0],
      ]
      const permOutputs: string[] = []
      for (let pi = 0; pi < permutations.length; pi++) {
        const dirPerm = path.join(rootTmp, `t13-perm-${pi}`)
        copyDir(baseDir, dirPerm)
        writeJsonl(
          path.join(dirPerm, 'canonical', 'state_changes.jsonl'),
          [...baseSc, ...permutations[pi].map((idx) => sameLineChanges[idx])],
        )
        const slice = queryHistoricalSlice(dirPerm, { view: 'reader', chapterId: 'ch10' })
        assert.equal(slice.view, 'reader')
        if (slice.view === 'reader') {
          assert.equal(
            slice.disclosedUnresolved.find((u) => u.unresolved_id === 'U-0001')?.lifecycle_status,
            'uncertain',
            `六种排列之一（${pi}）均应判定 uncertain，不得凭 ID 伪造时间先后`,
          )
        }
        permOutputs.push(JSON.stringify(slice))
      }
      for (let i = 1; i < permOutputs.length; i++) {
        assert.equal(permOutputs[i], permOutputs[0], `第 ${i + 1} 种排列输出与第 1 种不一致`)
      }

      // 同章同行两条变更（at T1 progressed vs at T2 resolved）：无论行序与 ID 序均恢复 resolved
      for (let pi = 0; pi < 2; pi++) {
        const dirPair = path.join(rootTmp, `t13-pair-${pi}`)
        copyDir(baseDir, dirPair)
        const pair =
          pi === 0 ? [sameLineChanges[0], sameLineChanges[1]] : [sameLineChanges[1], sameLineChanges[0]]
        writeJsonl(path.join(dirPair, 'canonical', 'state_changes.jsonl'), [...baseSc, ...pair])
        const slice = queryHistoricalSlice(dirPair, { view: 'reader', chapterId: 'ch10' })
        if (slice.view === 'reader') {
          assert.equal(
            slice.disclosedUnresolved.find((u) => u.unresolved_id === 'U-0001')?.lifecycle_status,
            'resolved',
            '两条同章同行变更应遵循 T1 < T2 偏序而非 ID 序',
          )
        }
      }
    })

    // T14: 缺陷 2 - 偏序时间线并行分支汇合后的状态恢复
    runTest('T14 缺陷 2：偏序并行分支汇合后的实体状态 / 伏笔生命周期 / 角色认知恢复', () => {
      const dir = path.join(rootTmp, 't14')
      copyDir(baseDir, dir)

      const entitiesPath = path.join(dir, 'canonical', 'entities.jsonl')
      const entities = fs
        .readFileSync(entitiesPath, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as CanonicalEntity)
      entities.push({
        entity_id: 'ENT-005',
        canonical_name: '测试信物',
        aliases: [],
        kind: 'item',
        summary: '用于验证偏序分支汇合的虚构信物。',
        first_disclosed_chapter: 'ch03',
        evidence: [
          {
            evidence_id: 'EV-005',
            chapter_id: 'ch03',
            line_start: 2,
            line_end: 2,
            quote: '手里攥着一块半旧的港务铜牌',
            evidence_type: 'direct_event',
            stance: 'support',
          },
        ],
      })
      writeJsonl(entitiesPath, entities)

      const factsPath = path.join(dir, 'canonical', 'facts.jsonl')
      const facts = fs
        .readFileSync(factsPath, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as CanonicalFact)
      facts.push({
        fact_id: 'F-0010',
        subject_entity_id: 'ENT-001',
        predicate: '汇合认知测试',
        value: '测试事实',
        domain: 'event',
        summary: '用于验证偏序汇合认知的虚构事实。',
        derivation: 'explicit_text',
        evidence_type: 'direct_event',
        evidence: [
          {
            evidence_id: 'EV-120',
            chapter_id: 'ch03',
            line_start: 2,
            line_end: 2,
            quote: '陆衡站在旧船坞门口',
            evidence_type: 'direct_event',
            stance: 'support',
          },
        ],
        verification: 'reviewed',
        disclosed_in_chapter: 'ch03',
        effective_time: { valid_from: { kind: 'before_story' }, valid_until: { kind: 'open' } },
        inclusion_reasons: ['state'],
      })
      writeJsonl(factsPath, facts)

      const unresolvedPath = path.join(dir, 'canonical', 'unresolved.jsonl')
      const unresolved = fs
        .readFileSync(unresolvedPath, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as CanonicalUnresolved)
      unresolved.push({
        unresolved_id: 'U-0003',
        item_type: 'suspected_hook',
        title: '汇合伏笔测试',
        detail: '用于验证偏序分支汇合的虚构伏笔。',
        related_entity_ids: ['ENT-001'],
        introduced_at: { kind: 'at', anchor_id: 'T1' },
        disclosed_in_chapter: 'ch03',
        initial_lifecycle_status: 'open',
        evidence: [
          {
            evidence_id: 'EV-303',
            chapter_id: 'ch03',
            line_start: 7,
            line_end: 7,
            quote: '箱角烙着一枚从未见过的暗红印记',
            evidence_type: 'character_observation',
            stance: 'support',
          },
        ],
      })
      writeJsonl(unresolvedPath, unresolved)

      const branchChanges: CanonicalStateChange[] = [
        {
          change_id: 'SC-0101',
          category: 'entity_state',
          subject_entity_id: 'ENT-005',
          summary: '支线甲信物状态变化',
          from_value: '初始',
          to_value: '甲态',
          disclosed_in_chapter: 'ch10',
          occurred_at: { kind: 'at', anchor_id: 'T_branch_A' },
          evidence: [
            {
              evidence_id: 'EV-401',
              chapter_id: 'ch10',
              line_start: 1,
              line_end: 1,
              quote: '港务铜牌在搬运时不慎落入水沟遗失',
              evidence_type: 'direct_event',
              stance: 'support',
            },
          ],
        },
        {
          change_id: 'SC-0102',
          category: 'entity_state',
          subject_entity_id: 'ENT-005',
          summary: '支线乙信物状态变化',
          from_value: '初始',
          to_value: '乙态',
          disclosed_in_chapter: 'ch18',
          occurred_at: { kind: 'at', anchor_id: 'T_branch_B' },
          evidence: [
            {
              evidence_id: 'EV-402',
              chapter_id: 'ch18',
              line_start: 4,
              line_end: 4,
              quote: '苏林在总督府偏厅整理港务铜牌交接记录。',
              evidence_type: 'direct_event',
              stance: 'support',
            },
          ],
        },
        {
          change_id: 'SC-0103',
          category: 'unresolved_lifecycle',
          subject_entity_id: 'ENT-001',
          unresolved_id: 'U-0003',
          summary: '支线甲推进伏笔',
          from_value: 'open',
          to_value: 'progressed',
          lifecycle_status: 'progressed',
          disclosed_in_chapter: 'ch10',
          occurred_at: { kind: 'at', anchor_id: 'T_branch_A' },
          evidence: [
            {
              evidence_id: 'EV-403',
              chapter_id: 'ch10',
              line_start: 1,
              line_end: 1,
              quote: '港务铜牌在搬运时不慎落入水沟遗失',
              evidence_type: 'direct_event',
              stance: 'support',
            },
          ],
        },
        {
          change_id: 'SC-0104',
          category: 'unresolved_lifecycle',
          subject_entity_id: 'ENT-001',
          unresolved_id: 'U-0003',
          summary: '支线乙质疑伏笔',
          from_value: 'open',
          to_value: 'disputed',
          lifecycle_status: 'disputed',
          disclosed_in_chapter: 'ch18',
          occurred_at: { kind: 'at', anchor_id: 'T_branch_B' },
          evidence: [
            {
              evidence_id: 'EV-404',
              chapter_id: 'ch18',
              line_start: 4,
              line_end: 4,
              quote: '苏林在总督府偏厅整理港务铜牌交接记录。',
              evidence_type: 'direct_event',
              stance: 'support',
            },
          ],
        },
        {
          change_id: 'SC-0105',
          category: 'epistemic_change',
          subject_entity_id: 'ENT-001',
          target_fact_id: 'F-0010',
          summary: '支线甲产生怀疑',
          from_value: '未知',
          to_value: 'suspects',
          epistemic_status: 'suspects',
          disclosed_in_chapter: 'ch10',
          occurred_at: { kind: 'at', anchor_id: 'T_branch_A' },
          evidence: [
            {
              evidence_id: 'EV-405',
              chapter_id: 'ch10',
              line_start: 1,
              line_end: 1,
              quote: '港务铜牌在搬运时不慎落入水沟遗失',
              evidence_type: 'direct_event',
              stance: 'support',
            },
          ],
        },
        {
          change_id: 'SC-0106',
          category: 'epistemic_change',
          subject_entity_id: 'ENT-001',
          target_fact_id: 'F-0010',
          summary: '支线乙确信',
          from_value: '未知',
          to_value: 'believes_true',
          epistemic_status: 'believes_true',
          disclosed_in_chapter: 'ch18',
          occurred_at: { kind: 'at', anchor_id: 'T_branch_B' },
          evidence: [
            {
              evidence_id: 'EV-406',
              chapter_id: 'ch18',
              line_start: 4,
              line_end: 4,
              quote: '苏林在总督府偏厅整理港务铜牌交接记录。',
              evidence_type: 'direct_event',
              stance: 'support',
            },
          ],
        },
      ]

      const stateChangesPath = path.join(dir, 'canonical', 'state_changes.jsonl')
      const baseChanges = fs
        .readFileSync(stateChangesPath, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as CanonicalStateChange)
      writeJsonl(stateChangesPath, [...baseChanges, ...branchChanges])
      assert.equal(validateCanonWiki(dir).ok, true)

      // 无汇合变更时：并行分支在 T_branch_A / T3 / T4 均应标记冲突或不确定
      for (const anchor of ['T_branch_A', 'T3', 'T4']) {
        const obj = queryHistoricalSlice(dir, { view: 'objective', anchorId: anchor })
        assert.equal(obj.view, 'objective')
        if (obj.view === 'objective') {
          const entState = obj.entityStates['ENT-005']
          assert.equal(entState?.concurrentConflict, true, `${anchor} 并行实体变更应标冲突`)
          assert.equal(entState?.latestState, undefined, `${anchor} 并行冲突时不得凭行序伪造唯一胜者`)
          assert.equal(obj.unresolvedStates['U-0003']?.lifecycle_status, 'uncertain', `${anchor} 并行伏笔应标 uncertain`)
        }
        const ep = queryHistoricalSlice(dir, { view: 'epistemic', anchorId: anchor, characterId: 'ENT-001' })
        assert.equal(ep.view, 'epistemic')
        if (ep.view === 'epistemic') {
          assert.equal(ep.beliefs['F-0010'], undefined, `${anchor} 并行认知冲突不得落入确定 beliefs`)
          assert.ok(
            ep.uncertainBeliefs.some((u) => u.target_fact_id === 'F-0010'),
            `${anchor} 并行认知冲突应落入 uncertainBeliefs`,
          )
        }
      }

      // 在 T3 增加汇合变更后：T3 / T4 三类状态均应正确恢复
      const mergeChanges: CanonicalStateChange[] = [
        {
          change_id: 'SC-0107',
          category: 'entity_state',
          subject_entity_id: 'ENT-005',
          summary: '汇合后统一状态',
          from_value: '冲突',
          to_value: '汇合定态',
          disclosed_in_chapter: 'ch17',
          occurred_at: { kind: 'at', anchor_id: 'T3' },
          evidence: [
            {
              evidence_id: 'EV-407',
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
          change_id: 'SC-0108',
          category: 'unresolved_lifecycle',
          subject_entity_id: 'ENT-001',
          unresolved_id: 'U-0003',
          summary: '汇合后解决伏笔',
          from_value: 'uncertain',
          to_value: 'resolved',
          lifecycle_status: 'resolved',
          disclosed_in_chapter: 'ch17',
          occurred_at: { kind: 'at', anchor_id: 'T3' },
          evidence: [
            {
              evidence_id: 'EV-408',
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
          change_id: 'SC-0109',
          category: 'epistemic_change',
          subject_entity_id: 'ENT-001',
          target_fact_id: 'F-0010',
          summary: '汇合后确认认知',
          from_value: 'uncertain',
          to_value: 'confirmed',
          epistemic_status: 'confirmed',
          disclosed_in_chapter: 'ch17',
          occurred_at: { kind: 'at', anchor_id: 'T3' },
          evidence: [
            {
              evidence_id: 'EV-409',
              chapter_id: 'ch17',
              line_start: 2,
              line_end: 2,
              quote: '他在水沟边找到了遗失的港务铜牌',
              evidence_type: 'direct_event',
              stance: 'support',
            },
          ],
        },
      ]
      writeJsonl(stateChangesPath, [...baseChanges, ...branchChanges, ...mergeChanges])
      assert.equal(validateCanonWiki(dir).ok, true)

      const checkMerged = (targetDir: string): void => {
        for (const anchor of ['T3', 'T4']) {
          const obj = queryHistoricalSlice(targetDir, { view: 'objective', anchorId: anchor })
          if (obj.view === 'objective') {
            const entState = obj.entityStates['ENT-005']
            assert.ok(!entState?.concurrentConflict, `${anchor} 汇合后不应再标冲突`)
            assert.equal(entState?.latestState?.to_value, '汇合定态', `${anchor} 汇合后实体状态应恢复`)
            assert.equal(obj.unresolvedStates['U-0003']?.lifecycle_status, 'resolved', `${anchor} 汇合后伏笔状态应恢复`)
          }
          const ep = queryHistoricalSlice(targetDir, {
            view: 'epistemic',
            anchorId: anchor,
            characterId: 'ENT-001',
          })
          if (ep.view === 'epistemic') {
            assert.equal(ep.beliefs['F-0010']?.epistemic_status, 'confirmed', `${anchor} 汇合后角色认知应恢复`)
            assert.ok(!ep.uncertainBeliefs.some((u) => u.target_fact_id === 'F-0010'))
          }
        }
      }
      checkMerged(dir)

      // 反转行序后汇合结果仍应一致
      const reversedLines = fs.readFileSync(stateChangesPath, 'utf8').trim().split('\n').reverse()
      fs.writeFileSync(stateChangesPath, reversedLines.join('\n') + '\n', 'utf8')
      checkMerged(dir)
    })

    // T15: 缺陷 3 - 阶段 1 缺失文件、跨章/悬空引用、嵌套越权与披露章晚于引文
    runTest('T15 缺陷 3：阶段 1 缺失文件、跨章/悬空引用、嵌套越权与披露顺序校验', () => {
      // 1. 缺少阶段 1 JSONL 文件
      const dirMissing = path.join(rootTmp, 't15-missing')
      copyDir(baseDir, dirMissing)
      fs.unlinkSync(path.join(dirMissing, 'stage1', 'ch03', 'unresolved.jsonl'))
      const repMissing = validateCanonWiki(dirMissing)
      assert.equal(repMissing.ok, false)
      assert.ok(
        repMissing.errors.some(
          (e) => e.code === 'STAGE1_FILE_MISSING' && e.file.includes('stage1/ch03/unresolved.jsonl'),
        ),
        `应报 STAGE1_FILE_MISSING，实际: ${JSON.stringify(repMissing.errors)}`,
      )

      // 2. stage1OnlyChapter 指向未知章节或缺失目录
      const repUnknown = validateCanonWiki(baseDir, { stage1OnlyChapter: 'ch99' })
      assert.equal(repUnknown.ok, false)
      assert.ok(repUnknown.errors.some((e) => e.code === 'CHAPTER_NOT_FOUND'))
      assert.ok(repUnknown.errors.some((e) => e.code === 'STAGE1_FILE_MISSING'))
      const repNoDir = validateCanonWiki(baseDir, { stage1OnlyChapter: 'ch10' })
      assert.equal(repNoDir.ok, false)
      assert.ok(repNoDir.errors.some((e) => e.code === 'STAGE1_FILE_MISSING'))

      // 3. 阶段 1 跨章引用、悬空实体/事实引用、嵌套越权
      const dirRefs = path.join(rootTmp, 't15-refs')
      copyDir(baseDir, dirRefs)
      const s1FactsPath = path.join(dirRefs, 'stage1', 'ch03', 'facts.jsonl')
      const s1Facts = JSON.parse(fs.readFileSync(s1FactsPath, 'utf8').trim()) as Record<string, any>
      s1Facts.disclosed_in_chapter = 'ch10'
      s1Facts.subject_entity_id = 'ENT-ch24-01'
      s1Facts.evidence.chapter_id = 'ch10'
      s1Facts.evidence.stance = 'support'
      fs.writeFileSync(s1FactsPath, JSON.stringify(s1Facts) + '\n', 'utf8')

      const s1ChangesPath = path.join(dirRefs, 'stage1', 'ch03', 'state_changes.jsonl')
      const s1Changes = JSON.parse(fs.readFileSync(s1ChangesPath, 'utf8').trim()) as Record<string, any>
      s1Changes.target_fact_id = 'F-ch24-01'
      fs.writeFileSync(s1ChangesPath, JSON.stringify(s1Changes) + '\n', 'utf8')

      const repRefs = validateCanonWiki(dirRefs)
      assert.equal(repRefs.ok, false)
      const refCodes = repRefs.errors.map((e) => e.code)
      assert.ok(refCodes.filter((c) => c === 'STAGE1_CROSS_CHAPTER_REF').length >= 2, `应报 STAGE1_CROSS_CHAPTER_REF: ${refCodes}`)
      assert.ok(repRefs.errors.some((e) => e.code === 'DANGLING_REF' && e.message.includes('ENT-ch24-01')))
      assert.ok(repRefs.errors.some((e) => e.code === 'DANGLING_REF' && e.message.includes('F-ch24-01')))
      assert.ok(
        repRefs.errors.some(
          (e) => e.code === 'STAGE1_PERMISSION_VIOLATION' && e.message.includes('evidence.stance'),
        ),
        '嵌套 evidence 中的阶段 2 越权字段必须拦截',
      )

      // 4. canonical 披露章早于全部引文所在章
      const dirOrder = path.join(rootTmp, 't15-order')
      copyDir(baseDir, dirOrder)
      const cFactsPath = path.join(dirOrder, 'canonical', 'facts.jsonl')
      const cFacts = fs
        .readFileSync(cFactsPath, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as CanonicalFact)
      cFacts[0].disclosed_in_chapter = 'ch03' // F-0001 引文全在 ch18
      writeJsonl(cFactsPath, cFacts)
      const repOrder = validateCanonWiki(dirOrder)
      assert.equal(repOrder.ok, false)
      assert.ok(repOrder.errors.some((e) => e.code === 'DISCLOSURE_ORDER_INVALID' && e.recordId === 'F-0001'))
    })

    // T16: 缺陷 4 - 盲测冻结完整性漏检
    runTest('T16 缺陷 4：盲测冻结完整性（漏冻、额外文件、非法路径、未知章节）', () => {
      const makeFreeze = (dir: string, chapterId = 'ch24'): Record<string, string> => {
        const files: Record<string, string> = {}
        for (const fname of ['entities.jsonl', 'facts.jsonl', 'state_changes.jsonl', 'unresolved.jsonl']) {
          const rel = `stage1/${chapterId}/${fname}`
          files[rel] = sha256Hex(fs.readFileSync(path.join(dir, rel)))
        }
        return files
      }

      // 1. 漏冻 1 个必填文件
      const dirMissFile = path.join(rootTmp, 't16-miss')
      copyDir(baseDir, dirMissFile)
      const m1Path = path.join(dirMissFile, 'manifest.json')
      const m1 = JSON.parse(fs.readFileSync(m1Path, 'utf8')) as ManifestDoc
      const f1 = makeFreeze(dirMissFile)
      delete f1['stage1/ch24/unresolved.jsonl']
      m1.blind_test_freeze = { ch24: { frozen_at: '2026-12-31T00:00:00Z', files: f1 } }
      fs.writeFileSync(m1Path, JSON.stringify(m1, null, 2), 'utf8')
      const rep1 = validateCanonWiki(dirMissFile)
      assert.equal(rep1.ok, false)
      assert.ok(rep1.errors.some((e) => e.code === 'BLIND_FREEZE_INCOMPLETE'))

      // 2. 空 files 清单
      const dirEmpty = path.join(rootTmp, 't16-empty')
      copyDir(baseDir, dirEmpty)
      const m2Path = path.join(dirEmpty, 'manifest.json')
      const m2 = JSON.parse(fs.readFileSync(m2Path, 'utf8')) as ManifestDoc
      m2.blind_test_freeze = { ch24: { frozen_at: '2026-12-31T00:00:00Z', files: {} } }
      fs.writeFileSync(m2Path, JSON.stringify(m2, null, 2), 'utf8')
      const rep2 = validateCanonWiki(dirEmpty)
      assert.equal(rep2.ok, false)
      assert.ok(rep2.errors.some((e) => e.code === 'BLIND_FREEZE_INCOMPLETE'))

      // 3. 冻结目录下存在未纳入清单的额外文件
      const dirExtra = path.join(rootTmp, 't16-extra')
      copyDir(baseDir, dirExtra)
      const m3Path = path.join(dirExtra, 'manifest.json')
      const m3 = JSON.parse(fs.readFileSync(m3Path, 'utf8')) as ManifestDoc
      m3.blind_test_freeze = {
        ch24: { frozen_at: '2026-12-31T00:00:00Z', files: makeFreeze(dirExtra) },
      }
      fs.writeFileSync(m3Path, JSON.stringify(m3, null, 2), 'utf8')
      fs.writeFileSync(path.join(dirExtra, 'stage1', 'ch24', 'extra.txt'), 'sneaky', 'utf8')
      const rep3 = validateCanonWiki(dirExtra)
      assert.equal(rep3.ok, false)
      assert.ok(rep3.errors.some((e) => e.code === 'BLIND_FREEZE_INCOMPLETE' && e.file.includes('extra.txt')))

      // 4. 非法路径（跨章文件或 .. 路径）
      const dirIllegal = path.join(rootTmp, 't16-illegal')
      copyDir(baseDir, dirIllegal)
      const m4Path = path.join(dirIllegal, 'manifest.json')
      const m4 = JSON.parse(fs.readFileSync(m4Path, 'utf8')) as ManifestDoc
      const f4 = makeFreeze(dirIllegal)
      f4['stage1/ch24/../ch03/facts.jsonl'] = sha256Hex(
        fs.readFileSync(path.join(dirIllegal, 'stage1', 'ch03', 'facts.jsonl')),
      )
      m4.blind_test_freeze = { ch24: { frozen_at: '2026-12-31T00:00:00Z', files: f4 } }
      fs.writeFileSync(m4Path, JSON.stringify(m4, null, 2), 'utf8')
      const rep4 = validateCanonWiki(dirIllegal)
      assert.equal(rep4.ok, false)
      assert.ok(rep4.errors.some((e) => e.code === 'BLIND_FREEZE_TAMPERED'))

      // 5. 冻结未知章节
      const dirUnknown = path.join(rootTmp, 't16-unknown')
      copyDir(baseDir, dirUnknown)
      const m5Path = path.join(dirUnknown, 'manifest.json')
      const m5 = JSON.parse(fs.readFileSync(m5Path, 'utf8')) as ManifestDoc
      m5.blind_test_freeze = {
        ch99: {
          frozen_at: '2026-12-31T00:00:00Z',
          files: { 'stage1/ch99/facts.jsonl': 'a'.repeat(64) },
        },
      }
      fs.writeFileSync(m5Path, JSON.stringify(m5, null, 2), 'utf8')
      const rep5 = validateCanonWiki(dirUnknown)
      assert.equal(rep5.ok, false)
      assert.ok(rep5.errors.some((e) => e.code === 'BLIND_FREEZE_INCOMPLETE' && e.recordId === 'ch99'))
    })

    // T17: 缺陷 5 - derived_from_fact_ids 循环/自引用与无原文依据拦截
    runTest('T17 缺陷 5：derived_from_fact_ids 循环/自引用/无原文依据与 superseded_by 环', () => {
      const dir = path.join(rootTmp, 't17-cycle')
      copyDir(baseDir, dir)
      const factsPath = path.join(dir, 'canonical', 'facts.jsonl')
      const facts = fs
        .readFileSync(factsPath, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as CanonicalFact)

      const mkInferFact = (
        fid: string,
        deps: string[],
        evidence: CanonicalFact['evidence'],
        verification: CanonicalFact['verification'] = 'reviewed',
        derivation: CanonicalFact['derivation'] = 'cross_evidence_inference',
      ): CanonicalFact => ({
        fact_id: fid,
        subject_entity_id: 'ENT-001',
        predicate: '推断测试',
        value: '测试值',
        domain: 'event',
        summary: `推断测试事实 ${fid}`,
        derivation,
        evidence_type: 'direct_event',
        evidence,
        derived_from_fact_ids: deps,
        verification,
        disclosed_in_chapter: 'ch17',
        effective_time: { valid_from: { kind: 'unknown' }, valid_until: { kind: 'unknown' } },
        inclusion_reasons: ['evidence'],
      })

      const evCh17: CanonicalFact['evidence'][number] = {
        evidence_id: 'EV-501',
        chapter_id: 'ch17',
        line_start: 1,
        line_end: 1,
        quote: '陆衡在退潮后的浮标旁捡到一只残破的铜扣',
        evidence_type: 'direct_event',
        stance: 'support',
      }
      const evCh17b: CanonicalFact['evidence'][number] = {
        evidence_id: 'EV-502',
        chapter_id: 'ch17',
        line_start: 2,
        line_end: 2,
        quote: '他在水沟边找到了遗失的港务铜牌',
        evidence_type: 'direct_event',
        stance: 'support',
      }

      facts.push(
        mkInferFact('F-0090', ['F-0090'], []), // 自引用
        mkInferFact('F-0091', ['F-0092'], []), // 互引用无证据
        mkInferFact('F-0092', ['F-0091'], []),
        mkInferFact('F-0093', ['F-0094'], [evCh17, evCh17b]), // 互引用但有 2 证据
        mkInferFact('F-0094', ['F-0093'], [evCh17, evCh17b]),
        mkInferFact('F-0095', [], [evCh17], 'rejected', 'explicit_text'),
        mkInferFact('F-0096', ['F-0095'], []), // 仅依赖 rejected 事实
      )
      writeJsonl(factsPath, facts)

      const report = validateCanonWiki(dir)
      assert.equal(report.ok, false)
      assert.ok(report.errors.some((e) => e.code === 'INFERENCE_CYCLE_ERROR' && e.recordId === 'F-0090'))
      assert.ok(report.errors.some((e) => e.code === 'UNGROUNDED_INFERENCE' && e.recordId === 'F-0090'))
      assert.ok(report.errors.some((e) => e.code === 'INFERENCE_CYCLE_ERROR' && e.recordId === 'F-0091'))
      assert.ok(report.errors.some((e) => e.code === 'INFERENCE_CYCLE_ERROR' && e.recordId === 'F-0092'))
      assert.ok(report.errors.some((e) => e.code === 'UNGROUNDED_INFERENCE' && e.recordId === 'F-0091'))
      assert.ok(report.errors.some((e) => e.code === 'UNGROUNDED_INFERENCE' && e.recordId === 'F-0092'))
      assert.ok(report.errors.some((e) => e.code === 'INFERENCE_CYCLE_ERROR' && e.recordId === 'F-0093'))
      assert.ok(report.errors.some((e) => e.code === 'INFERENCE_CYCLE_ERROR' && e.recordId === 'F-0094'))
      assert.ok(report.errors.some((e) => e.code === 'UNGROUNDED_INFERENCE' && e.recordId === 'F-0096'))

      // 合法两跳无环派生应通过
      const dirValid = path.join(rootTmp, 't17-valid')
      copyDir(baseDir, dirValid)
      const validFactsPath = path.join(dirValid, 'canonical', 'facts.jsonl')
      const validFacts = fs
        .readFileSync(validFactsPath, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as CanonicalFact)
      validFacts.push(
        mkInferFact('F-0097', [], [evCh17], 'reviewed', 'explicit_text'),
        mkInferFact('F-0098', ['F-0097'], []),
        mkInferFact('F-0099', ['F-0098'], []),
      )
      writeJsonl(validFactsPath, validFacts)
      assert.equal(validateCanonWiki(dirValid).ok, true)

      // 无 derived_from_fact_ids 时：全 oppose、重复同引文、1 support+1 oppose 均须拦截
      const dirUngrounded = path.join(rootTmp, 't17-ungrounded')
      copyDir(baseDir, dirUngrounded)
      const ungFactsPath = path.join(dirUngrounded, 'canonical', 'facts.jsonl')
      const ungFacts = fs
        .readFileSync(ungFactsPath, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as CanonicalFact)
      const evOpposeA: CanonicalFact['evidence'][number] = {
        evidence_id: 'EV-510',
        chapter_id: 'ch17',
        line_start: 1,
        line_end: 1,
        quote: '陆衡在退潮后的浮标旁捡到一只残破的铜扣',
        evidence_type: 'direct_event',
        stance: 'oppose',
      }
      const evOpposeB: CanonicalFact['evidence'][number] = {
        evidence_id: 'EV-511',
        chapter_id: 'ch17',
        line_start: 2,
        line_end: 2,
        quote: '他在水沟边找到了遗失的港务铜牌',
        evidence_type: 'direct_event',
        stance: 'oppose',
      }
      ungFacts.push(
        mkInferFact('F-0100', [], [evOpposeA, evOpposeB]), // 全 oppose
        mkInferFact('F-0101', [], [
          { ...evCh17, evidence_id: 'EV-512' },
          { ...evCh17, evidence_id: 'EV-513' },
        ]), // 同一条引文仅改 evidence_id 重复两次
        mkInferFact('F-0102', [], [evCh17, evOpposeB]), // 1 support + 1 oppose
      )
      writeJsonl(ungFactsPath, ungFacts)
      const repUng = validateCanonWiki(dirUngrounded)
      assert.equal(repUng.ok, false)
      assert.ok(repUng.errors.some((e) => e.code === 'UNGROUNDED_INFERENCE' && e.recordId === 'F-0100'))
      assert.ok(repUng.errors.some((e) => e.code === 'UNGROUNDED_INFERENCE' && e.recordId === 'F-0101'))
      assert.ok(repUng.errors.some((e) => e.code === 'UNGROUNDED_INFERENCE' && e.recordId === 'F-0102'))

      // 无 derived_from_fact_ids 但有 2 条不同 support 引文的正例应通过
      validFacts.push(mkInferFact('F-0103', [], [evCh17, evCh17b]))
      writeJsonl(validFactsPath, validFacts)
      assert.equal(validateCanonWiki(dirValid).ok, true)

      // superseded_by 循环替代链拦截
      const dirSupCycle = path.join(rootTmp, 't17-sup-cycle')
      copyDir(baseDir, dirSupCycle)
      const supFactsPath = path.join(dirSupCycle, 'canonical', 'facts.jsonl')
      const supFacts = fs
        .readFileSync(supFactsPath, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as CanonicalFact)
      supFacts.push(
        {
          ...mkInferFact('F-0080', [], [evCh17], 'superseded', 'explicit_text'),
          superseded_by: 'F-0081',
        },
        {
          ...mkInferFact('F-0081', [], [evCh17b], 'superseded', 'explicit_text'),
          superseded_by: 'F-0080',
        },
      )
      writeJsonl(supFactsPath, supFacts)
      const repSup = validateCanonWiki(dirSupCycle)
      assert.equal(repSup.ok, false)
      assert.ok(repSup.errors.some((e) => e.code === 'SCHEMA_VALIDATION_ERROR' && e.message.includes('循环替代链')))
    })

    // T18: 缺陷 6 - effective_time 与 between 区间倒置
    runTest('T18 缺陷 6：effective_time 与 between 区间倒置拦截', () => {
      const dirBad = path.join(rootTmp, 't18-bad')
      copyDir(baseDir, dirBad)
      const factsPath = path.join(dirBad, 'canonical', 'facts.jsonl')
      const facts = fs
        .readFileSync(factsPath, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as CanonicalFact)
      facts[0].effective_time = {
        valid_from: { kind: 'at', anchor_id: 'T3' },
        valid_until: { kind: 'at', anchor_id: 'T1' },
      }
      facts[1].effective_time = {
        valid_from: { kind: 'at', anchor_id: 'T2' },
        valid_until: { kind: 'before', anchor_id: 'T2' },
      }
      facts[2].effective_time = {
        valid_from: { kind: 'after', anchor_id: 'T2' },
        valid_until: { kind: 'at', anchor_id: 'T2' },
      }
      facts[3].effective_time = {
        valid_from: { kind: 'after', anchor_id: 'T2' },
        valid_until: { kind: 'before', anchor_id: 'T2' },
      }
      writeJsonl(factsPath, facts)

      const scPath = path.join(dirBad, 'canonical', 'state_changes.jsonl')
      const scs = fs
        .readFileSync(scPath, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as CanonicalStateChange)
      scs[0].occurred_at = { kind: 'between', start_anchor_id: 'T3', end_anchor_id: 'T1' }
      scs[1].occurred_at = { kind: 'between', start_anchor_id: 'T2', end_anchor_id: 'T2' }
      writeJsonl(scPath, scs)

      const unPath = path.join(dirBad, 'canonical', 'unresolved.jsonl')
      const uns = fs
        .readFileSync(unPath, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as CanonicalUnresolved)
      uns[0].introduced_at = { kind: 'between', start_anchor_id: 'T4', end_anchor_id: 'T2' }
      writeJsonl(unPath, uns)

      const repBad = validateCanonWiki(dirBad)
      assert.equal(repBad.ok, false)
      const rangeErrs = repBad.errors.filter((e) => e.code === 'INVALID_TIME_RANGE')
      assert.equal(rangeErrs.length, 7, `应精确报 7 处 INVALID_TIME_RANGE，实际: ${JSON.stringify(repBad.errors)}`)

      // 合法边界：同锚点 at..at 与严格先后 at(T1)..before(T3)、between(T1,T3)
      const dirGood = path.join(rootTmp, 't18-good')
      copyDir(baseDir, dirGood)
      const gFactsPath = path.join(dirGood, 'canonical', 'facts.jsonl')
      const gFacts = fs
        .readFileSync(gFactsPath, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as CanonicalFact)
      gFacts[0].effective_time = {
        valid_from: { kind: 'at', anchor_id: 'T2' },
        valid_until: { kind: 'at', anchor_id: 'T2' },
      }
      gFacts[1].effective_time = {
        valid_from: { kind: 'at', anchor_id: 'T1' },
        valid_until: { kind: 'before', anchor_id: 'T3' },
      }
      writeJsonl(gFactsPath, gFacts)
      const gScPath = path.join(dirGood, 'canonical', 'state_changes.jsonl')
      const gScs = fs
        .readFileSync(gScPath, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as CanonicalStateChange)
      gScs[0].occurred_at = { kind: 'between', start_anchor_id: 'T1', end_anchor_id: 'T3' }
      writeJsonl(gScPath, gScs)
      assert.equal(validateCanonWiki(dirGood).ok, true)
    })

    // T19: 缺陷 7 - reader 读者视角结构字段与摘要文本防剧透
    runTest('T19 缺陷 7：reader 读者视角结构字段与摘要文本防剧透', () => {
      const dir = path.join(rootTmp, 't19')
      copyDir(baseDir, dir)

      // 补充跨章 disputed 事实、依赖未来事实的归纳、reader_summary / reader_title
      const factsPath = path.join(dir, 'canonical', 'facts.jsonl')
      const facts = fs
        .readFileSync(factsPath, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as CanonicalFact)
      const f8 = facts.find((f) => f.fact_id === 'F-0008')!
      f8.reader_summary = '陆衡认为老周已葬身海底。'
      facts.push(
        {
          fact_id: 'F-0011',
          subject_entity_id: 'ENT-003',
          predicate: '位置争议测试',
          value: '南岸或东岬',
          domain: 'geography',
          summary: '东港税关位置存在冲突（后文揭示）。',
          derivation: 'explicit_text',
          evidence_type: 'rumor_or_document',
          evidence: [
            {
              evidence_id: 'EV-130',
              chapter_id: 'ch03',
              line_start: 5,
              line_end: 5,
              quote: '码头水手私下议论，东港税关一直设在南岸旧楼里。',
              evidence_type: 'rumor_or_document',
              stance: 'support',
            },
            {
              evidence_id: 'EV-131',
              chapter_id: 'ch18',
              line_start: 3,
              line_end: 3,
              quote: '另一本账册却写着东港税关设在南岸，两本旧档互相矛盾。',
              evidence_type: 'narrator_statement',
              stance: 'oppose',
            },
          ],
          verification: 'disputed',
          disclosed_in_chapter: 'ch03',
          effective_time: { valid_from: { kind: 'before_story' }, valid_until: { kind: 'open' } },
          inclusion_reasons: ['setting', 'evidence'],
        },
        {
          fact_id: 'F-0012',
          subject_entity_id: 'ENT-001',
          predicate: '未来依赖归纳',
          value: '测试',
          domain: 'event',
          summary: '依赖第 10 章事实的跨证据归纳。',
          derivation: 'cross_evidence_inference',
          evidence_type: 'direct_event',
          evidence: [],
          derived_from_fact_ids: ['F-0003'],
          verification: 'reviewed',
          disclosed_in_chapter: 'ch03',
          effective_time: { valid_from: { kind: 'before_story' }, valid_until: { kind: 'open' } },
          inclusion_reasons: ['evidence'],
        },
      )
      writeJsonl(factsPath, facts)

      const unPath = path.join(dir, 'canonical', 'unresolved.jsonl')
      const uns = fs
        .readFileSync(unPath, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as CanonicalUnresolved)
      uns[0].reader_title = '箱角暗红印记（待解）'
      writeJsonl(unPath, uns)

      assert.equal(validateCanonWiki(dir).ok, true)

      // Ch03 读者视角防剧透检查
      const r3 = queryHistoricalSlice(dir, { view: 'reader', chapterId: 'ch03' })
      assert.equal(r3.view, 'reader')
      if (r3.view === 'reader') {
        const f8r3 = r3.disclosedFacts.find((f) => f.fact_id === 'F-0008')
        assert.equal(f8r3?.superseded_as_of_chapter, false)
        assert.equal(f8r3?.verification, 'reviewed')
        assert.equal(f8r3?.summary, '陆衡认为老周已葬身海底。', '优先使用 reader_summary')
        assert.ok(!f8r3?.summary.includes('勘误') && !f8r3?.summary.includes('替代'))

        const sc1r3 = r3.disclosedStateChanges.find((s) => s.change_id === 'SC-0001')
        assert.equal(sc1r3?.epistemic_status, undefined, 'Ch3 尚未披露 F-0001 真相，不得泄露 epistemic_status')
        assert.ok(!sc1r3?.summary.includes('误解'), 'Ch3 摘要不得泄露后见之明“误解”')
        assert.ok(sc1r3?.summary.includes('码头水手私下议论'))

        const sc2r3 = r3.disclosedStateChanges.find((s) => s.change_id === 'SC-0002')
        assert.equal(sc2r3?.epistemic_status, undefined)
        assert.ok(!sc2r3?.summary.includes('误以为'))
        assert.ok(sc2r3?.summary.includes('老周当年葬身海底'))

        const f11r3 = r3.disclosedFacts.find((f) => f.fact_id === 'F-0011')
        assert.equal(f11r3?.verification, 'reviewed', '跨章反证未披露前不得提前标 disputed')
        assert.ok(!f11r3?.summary.includes('冲突') && !f11r3?.summary.includes('后文'))
        assert.ok(f11r3?.summary.includes('码头水手私下议论'))

        assert.ok(
          !r3.disclosedFacts.some((f) => f.fact_id === 'F-0012'),
          '依赖未披露上游事实的跨证据归纳不得提前曝光',
        )
        assert.equal(
          r3.disclosedUnresolved.find((u) => u.unresolved_id === 'U-0001')?.title,
          '箱角暗红印记（待解）',
        )
      }

      // Ch10 读者视角
      const r10 = queryHistoricalSlice(dir, { view: 'reader', chapterId: 'ch10' })
      if (r10.view === 'reader') {
        const f8r10 = r10.disclosedFacts.find((f) => f.fact_id === 'F-0008')
        assert.equal(f8r10?.superseded_as_of_chapter, true)
        assert.equal(f8r10?.verification, 'superseded')
        assert.ok(f8r10?.summary.includes('勘误'))

        const sc2r10 = r10.disclosedStateChanges.find((s) => s.change_id === 'SC-0002')
        assert.equal(sc2r10?.epistemic_status, 'believes_false')
        assert.ok(sc2r10?.summary.includes('误以为'))

        const sc1r10 = r10.disclosedStateChanges.find((s) => s.change_id === 'SC-0001')
        assert.equal(sc1r10?.epistemic_status, undefined, 'Ch10 F-0001 仍未披露，SC-0001 保持遮蔽')

        assert.ok(r10.disclosedFacts.some((f) => f.fact_id === 'F-0012'), '上游 F-0003 于 Ch10 披露后归纳可曝光')
        assert.equal(
          r10.disclosedUnresolved.find((u) => u.unresolved_id === 'U-0001')?.title,
          '箱角暗红印记（待解）',
        )
      }

      // Ch18 读者视角
      const r18 = queryHistoricalSlice(dir, { view: 'reader', chapterId: 'ch18' })
      if (r18.view === 'reader') {
        const sc1r18 = r18.disclosedStateChanges.find((s) => s.change_id === 'SC-0001')
        assert.equal(sc1r18?.epistemic_status, 'misunderstands')
        assert.ok(sc1r18?.summary.includes('误解'))
        const f11r18 = r18.disclosedFacts.find((f) => f.fact_id === 'F-0011')
        assert.equal(f11r18?.verification, 'disputed')
        assert.equal(f11r18?.summary, '东港税关位置存在冲突（后文揭示）。')
        assert.equal(
          r18.disclosedUnresolved.find((u) => u.unresolved_id === 'U-0001')?.title,
          '箱角暗红印记',
          'Ch18 后续变更披露后恢复完整 title',
        )
      }

      // 无 reader_summary / reader_title 时的四项 Codex 复现负例
      const dirNo = path.join(rootTmp, 't19-no-fields')
      copyDir(baseDir, dirNo)
      const noFactsPath = path.join(dirNo, 'canonical', 'facts.jsonl')
      const noFacts = fs
        .readFileSync(noFactsPath, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as CanonicalFact)
      const f3 = noFacts.find((f) => f.fact_id === 'F-0003')!
      f3.summary = '第25章陆衡在南岛与老周正式重逢，确认老周存活。'
      f3.evidence_type = 'narrator_statement'
      f3.evidence = [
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
      ]
      noFacts.push(
        {
          fact_id: 'F-0013',
          subject_entity_id: 'ENT-003',
          predicate: '跨章直接证据归纳',
          value: '测试',
          domain: 'geography',
          summary: '跨第 3 与第 17 章证据的归纳。',
          derivation: 'cross_evidence_inference',
          evidence_type: 'direct_event',
          evidence: [
            {
              evidence_id: 'EV-140',
              chapter_id: 'ch03',
              line_start: 5,
              line_end: 5,
              quote: '码头水手私下议论，东港税关一直设在南岸旧楼里。',
              evidence_type: 'rumor_or_document',
              stance: 'support',
            },
            {
              evidence_id: 'EV-141',
              chapter_id: 'ch17',
              line_start: 1,
              line_end: 1,
              quote: '陆衡在退潮后的浮标旁捡到一只残破的铜扣',
              evidence_type: 'direct_event',
              stance: 'support',
            },
          ],
          verification: 'reviewed',
          disclosed_in_chapter: 'ch03',
          effective_time: { valid_from: { kind: 'before_story' }, valid_until: { kind: 'open' } },
          inclusion_reasons: ['evidence'],
        },
        {
          fact_id: 'F-0015',
          subject_entity_id: 'ENT-003',
          predicate: '关联归纳被替代测试',
          value: '旧说法',
          domain: 'geography',
          summary: '旧说法后被跨章归纳替代。',
          derivation: 'explicit_text',
          evidence_type: 'rumor_or_document',
          evidence: [
            {
              evidence_id: 'EV-160',
              chapter_id: 'ch03',
              line_start: 5,
              line_end: 5,
              quote: '码头水手私下议论，东港税关一直设在南岸旧楼里。',
              evidence_type: 'rumor_or_document',
              stance: 'support',
            },
          ],
          verification: 'superseded',
          superseded_by: 'F-0013',
          disclosed_in_chapter: 'ch03',
          effective_time: { valid_from: { kind: 'unknown' }, valid_until: { kind: 'unknown' } },
          inclusion_reasons: ['evidence'],
        },
        {
          fact_id: 'F-0014',
          subject_entity_id: 'ENT-003',
          predicate: '跨章争议测试',
          value: '南岸与东岬',
          domain: 'geography',
          summary: '跨章争议测试（后文反驳）。',
          derivation: 'explicit_text',
          evidence_type: 'rumor_or_document',
          evidence: [
            {
              evidence_id: 'EV-150',
              chapter_id: 'ch03',
              line_start: 2,
              line_end: 2,
              quote: '陆衡站在旧船坞门口',
              evidence_type: 'direct_event',
              stance: 'support',
            },
            {
              evidence_id: 'EV-151',
              chapter_id: 'ch03',
              line_start: 5,
              line_end: 5,
              quote: '码头水手私下议论，东港税关一直设在南岸旧楼里。',
              evidence_type: 'rumor_or_document',
              stance: 'support',
            },
            {
              evidence_id: 'EV-152',
              chapter_id: 'ch18',
              line_start: 3,
              line_end: 3,
              quote: '另一本账册却写着东港税关设在南岸，两本旧档互相矛盾。',
              evidence_type: 'narrator_statement',
              stance: 'oppose',
            },
          ],
          verification: 'disputed',
          disclosed_in_chapter: 'ch03',
          effective_time: { valid_from: { kind: 'before_story' }, valid_until: { kind: 'open' } },
          inclusion_reasons: ['setting', 'evidence'],
        },
      )
      writeJsonl(noFactsPath, noFacts)

      const noScPath = path.join(dirNo, 'canonical', 'state_changes.jsonl')
      const noScs = fs
        .readFileSync(noScPath, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as CanonicalStateChange)
      noScs.push({
        change_id: 'SC-0110',
        category: 'entity_state',
        subject_entity_id: 'ENT-001',
        summary: '第25章陆衡与老周在南岛重逢。',
        from_value: '未知',
        to_value: '重逢',
        disclosed_in_chapter: 'ch10',
        occurred_at: { kind: 'at', anchor_id: 'T4' },
        evidence: [
          {
            evidence_id: 'EV-220',
            chapter_id: 'ch10',
            line_start: 2,
            line_end: 2,
            quote: '老周并未葬身海底，如今正在南岛养伤。',
            evidence_type: 'rumor_or_document',
            stance: 'support',
          },
          {
            evidence_id: 'EV-221',
            chapter_id: 'ch25',
            line_start: 1,
            line_end: 1,
            quote: '陆衡在南岛码头与老周正式重逢，确认老周一直存活。',
            evidence_type: 'narrator_statement',
            stance: 'support',
          },
        ],
      })
      writeJsonl(noScPath, noScs)

      // 关联未就绪归纳事实 F-0013 的认知变更 SC-0111（防剧透：不得仅凭披露章号提前解除遮蔽）
      const noScsWithLinked = fs
        .readFileSync(noScPath, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as CanonicalStateChange)
      noScsWithLinked.push({
        change_id: 'SC-0111',
        category: 'epistemic_change',
        subject_entity_id: 'ENT-001',
        target_fact_id: 'F-0013',
        summary: '陆衡误解跨章归纳结论。',
        from_value: '未知',
        to_value: 'misunderstands',
        epistemic_status: 'misunderstands',
        disclosed_in_chapter: 'ch03',
        occurred_at: { kind: 'at', anchor_id: 'T1' },
        evidence: [
          {
            evidence_id: 'EV-230',
            chapter_id: 'ch03',
            line_start: 4,
            line_end: 4,
            quote: '陆衡低声念道：“老周当年葬身海底，我亲眼看着那艘船沉下去。”',
            evidence_type: 'character_statement',
            stance: 'support',
          },
        ],
      })
      writeJsonl(noScPath, noScsWithLinked)

      const noUnPath = path.join(dirNo, 'canonical', 'unresolved.jsonl')
      const noUns = fs
        .readFileSync(noUnPath, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as CanonicalUnresolved)
      noUns[0].title = '箱角暗红印记（第18章揭晓为普通船行封蜡）'
      writeJsonl(noUnPath, noUns)

      assert.equal(validateCanonWiki(dirNo).ok, true)

      const n3 = queryHistoricalSlice(dirNo, { view: 'reader', chapterId: 'ch03' })
      if (n3.view === 'reader') {
        assert.ok(
          !n3.disclosedFacts.some((f) => f.fact_id === 'F-0013'),
          '两条直接证据分居第 3、17 章的归纳不得在第 3 章提前曝光',
        )
        const f15r3 = n3.disclosedFacts.find((f) => f.fact_id === 'F-0015')
        assert.ok(f15r3, 'Ch3 应见 F-0015')
        assert.equal(
          f15r3?.superseded_as_of_chapter,
          false,
          '替代事实 F-0013 尚未就绪可见时，F-0015 不得提前标 superseded',
        )
        assert.equal(f15r3?.verification, 'reviewed')
        assert.ok(!f15r3?.summary.includes('替代'), 'F-0015 摘要不得提前泄露“后被跨章归纳替代”')
        const sc111r3 = n3.disclosedStateChanges.find((s) => s.change_id === 'SC-0111')
        assert.ok(sc111r3, 'Ch3 应见 SC-0111')
        assert.equal(
          sc111r3?.epistemic_status,
          undefined,
          '关联归纳事实 F-0013 尚未可见时，SC-0111 不得提前泄露 epistemic_status',
        )
        assert.ok(!sc111r3?.summary.includes('误解'), 'SC-0111 摘要不得提前泄露“误解”')
        const u1r3 = n3.disclosedUnresolved.find((u) => u.unresolved_id === 'U-0001')
        assert.ok(u1r3 && !u1r3.title.includes('普通船行封蜡') && !u1r3.title.includes('第18章'))
        assert.ok(u1r3?.title.includes('箱角烙着一枚从未见过的暗红印记'))
        const f14r3 = n3.disclosedFacts.find((f) => f.fact_id === 'F-0014')
        assert.equal(f14r3?.verification, 'reviewed', 'Ch3 反证未披露且只有 support 证据，不得提前标 disputed')
        assert.ok(!f14r3?.summary.includes('争议') && !f14r3?.summary.includes('后文'))
      }

      const n10 = queryHistoricalSlice(dirNo, { view: 'reader', chapterId: 'ch10' })
      if (n10.view === 'reader') {
        const f3r10 = n10.disclosedFacts.find((f) => f.fact_id === 'F-0003')
        assert.ok(f3r10, 'Ch10 应见 F-0003')
        assert.ok(!f3r10?.summary.includes('第25章') && !f3r10?.summary.includes('重逢'), '缺少 reader_summary 时不得提前泄露第 25 章重逢摘要')
        assert.ok(f3r10?.summary.includes('老周并未葬身海底'))
        assert.equal(f3r10?.evidence_type, 'rumor_or_document', 'Ch10 不得提前显示第 25 章才出现的 narrator_statement 证据性质')

        const sc110r10 = n10.disclosedStateChanges.find((s) => s.change_id === 'SC-0110')
        assert.ok(sc110r10 && !sc110r10.summary.includes('第25章') && !sc110r10.summary.includes('重逢'))
        assert.ok(sc110r10?.summary.includes('老周并未葬身海底'))
      }

      const n17 = queryHistoricalSlice(dirNo, { view: 'reader', chapterId: 'ch17' })
      if (n17.view === 'reader') {
        assert.ok(n17.disclosedFacts.some((f) => f.fact_id === 'F-0013'), '第 17 章两条直接证据均披露后归纳可曝光')
        const f15r17 = n17.disclosedFacts.find((f) => f.fact_id === 'F-0015')
        assert.equal(f15r17?.superseded_as_of_chapter, true, 'F-0013 就绪可见后 F-0015 恢复 superseded 状态')
        assert.equal(f15r17?.verification, 'superseded')
        assert.ok(f15r17?.summary.includes('替代'))
        const sc111r17 = n17.disclosedStateChanges.find((s) => s.change_id === 'SC-0111')
        assert.equal(sc111r17?.epistemic_status, 'misunderstands', 'F-0013 可见后 SC-0111 恢复认知状态')
        assert.ok(sc111r17?.summary.includes('误解'))
      }

      const n18 = queryHistoricalSlice(dirNo, { view: 'reader', chapterId: 'ch18' })
      if (n18.view === 'reader') {
        assert.equal(
          n18.disclosedUnresolved.find((u) => u.unresolved_id === 'U-0001')?.title,
          '箱角暗红印记（第18章揭晓为普通船行封蜡）',
          'Ch18 后续变更披露后恢复完整 title',
        )
        const f14r18 = n18.disclosedFacts.find((f) => f.fact_id === 'F-0014')
        assert.equal(f14r18?.verification, 'disputed')
        assert.equal(f14r18?.summary, '跨章争议测试（后文反驳）。')
      }

      const n25 = queryHistoricalSlice(dirNo, { view: 'reader', chapterId: 'ch25' })
      if (n25.view === 'reader') {
        const f3r25 = n25.disclosedFacts.find((f) => f.fact_id === 'F-0003')
        assert.equal(f3r25?.summary, '第25章陆衡在南岛与老周正式重逢，确认老周存活。')
        assert.equal(f3r25?.evidence_type, 'narrator_statement')
        const sc110r25 = n25.disclosedStateChanges.find((s) => s.change_id === 'SC-0110')
        assert.ok(sc110r25?.summary.includes('重逢'))
      }
    })

    // T20: 缺陷 8 - trace-impact 间接依赖传导 + 缺陷 9 - 夹具 F-0006 语义断言
    runTest('T20 缺陷 8/9：trace-impact 间接派生/替代传导 + F-0006 夹具语义一致', () => {
      // 缺陷 9：直接验证 baseDir 中 F-0006 与原文引文语义一致
      const baseFacts = fs
        .readFileSync(path.join(baseDir, 'canonical', 'facts.jsonl'), 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as CanonicalFact)
      const f6 = baseFacts.find((f) => f.fact_id === 'F-0006')!
      assert.equal(f6.subject_entity_id, 'ENT-002')
      assert.equal(f6.summary, '并行支线甲：老周在南岛养伤。')
      assert.ok(!f6.summary.includes('陆衡在南岛追踪线索'))
      assert.equal(f6.evidence[0].quote, '老周并未葬身海底，如今正在南岛养伤。')
      assert.equal(f6.evidence_type, 'rumor_or_document')

      // 缺陷 8：间接派生与替代传导
      const dir = path.join(rootTmp, 't20')
      copyDir(baseDir, dir)
      const factsPath = path.join(dir, 'canonical', 'facts.jsonl')
      const facts = fs
        .readFileSync(factsPath, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as CanonicalFact)

      const evCh17a: CanonicalFact['evidence'][number] = {
        evidence_id: 'EV-601',
        chapter_id: 'ch17',
        line_start: 1,
        line_end: 1,
        quote: '陆衡在退潮后的浮标旁捡到一只残破的铜扣',
        evidence_type: 'direct_event',
        stance: 'support',
      }
      const evCh17b: CanonicalFact['evidence'][number] = {
        evidence_id: 'EV-602',
        chapter_id: 'ch17',
        line_start: 2,
        line_end: 2,
        quote: '他在水沟边找到了遗失的港务铜牌',
        evidence_type: 'direct_event',
        stance: 'support',
      }
      const evCh18Support: CanonicalFact['evidence'][number] = {
        evidence_id: 'EV-603',
        chapter_id: 'ch18',
        line_start: 1,
        line_end: 1,
        quote: '总督府旧档明文记载，东港税关早在故事开端之前便已设立于东岬。',
        evidence_type: 'narrator_statement',
        stance: 'support',
      }
      const evCh18Oppose: CanonicalFact['evidence'][number] = {
        evidence_id: 'EV-604',
        chapter_id: 'ch18',
        line_start: 3,
        line_end: 3,
        quote: '另一本账册却写着东港税关设在南岸，两本旧档互相矛盾。',
        evidence_type: 'narrator_statement',
        stance: 'oppose',
      }

      facts.push(
        {
          fact_id: 'F-0010',
          subject_entity_id: 'ENT-001',
          predicate: '二跳归纳',
          value: '二跳结论',
          domain: 'character_trait',
          summary: '二跳跨证据归纳测试。',
          derivation: 'cross_evidence_inference',
          evidence_type: 'direct_event',
          evidence: [],
          derived_from_fact_ids: ['F-0005'],
          verification: 'reviewed',
          disclosed_in_chapter: 'ch17',
          effective_time: { valid_from: { kind: 'at', anchor_id: 'T3' }, valid_until: { kind: 'open' } },
          inclusion_reasons: ['character'],
        },
        {
          fact_id: 'F-0011',
          subject_entity_id: 'ENT-003',
          predicate: '位置争议二',
          value: '东岬与南岸矛盾',
          domain: 'geography',
          summary: '位置争议测试事实。',
          derivation: 'explicit_text',
          evidence_type: 'narrator_statement',
          evidence: [evCh18Support, evCh18Oppose],
          verification: 'disputed',
          disclosed_in_chapter: 'ch18',
          effective_time: { valid_from: { kind: 'before_story' }, valid_until: { kind: 'open' } },
          inclusion_reasons: ['setting', 'evidence'],
        },
        {
          fact_id: 'F-0012',
          subject_entity_id: 'ENT-003',
          predicate: '依赖争议事实的归纳',
          value: '测试',
          domain: 'geography',
          summary: '依赖争议事实的跨证据归纳。',
          derivation: 'cross_evidence_inference',
          evidence_type: 'direct_event',
          evidence: [evCh17a, evCh17b],
          derived_from_fact_ids: ['F-0011'],
          verification: 'reviewed',
          disclosed_in_chapter: 'ch17',
          effective_time: { valid_from: { kind: 'unknown' }, valid_until: { kind: 'unknown' } },
          inclusion_reasons: ['evidence'],
        },
      )
      writeJsonl(factsPath, facts)

      const tracePath = path.join(dir, 'asset-trace-map.json')
      const traceMap = JSON.parse(fs.readFileSync(tracePath, 'utf8')) as AssetTraceMap
      traceMap.design_items.push(
        {
          design_id: 'D-0003',
          title: '直接引用派生事实 F-0005',
          fact_ids: ['F-0005'],
          unresolved_ids: [],
          asset_refs: [{ asset_type: 'entity', asset_id: 'ent_test_d3' }],
          status: 'active',
        },
        {
          design_id: 'D-0004',
          title: '引用两跳派生事实 F-0010',
          fact_ids: ['F-0010'],
          unresolved_ids: [],
          asset_refs: [{ asset_type: 'entity', asset_id: 'ent_test_d4' }],
          status: 'active',
        },
        {
          design_id: 'D-0005',
          title: '引用依赖争议事实 F-0011 的派生事实 F-0012',
          fact_ids: ['F-0012'],
          unresolved_ids: [],
          asset_refs: [{ asset_type: 'entity', asset_id: 'ent_test_d5' }],
          status: 'active',
        },
      )
      fs.writeFileSync(tracePath, JSON.stringify(traceMap, null, 2), 'utf8')

      const valReport = validateCanonWiki(dir)
      assert.equal(valReport.ok, true, `预期通过，实际错误: ${JSON.stringify(valReport.errors)}`)
      assert.ok(
        valReport.warnings.some(
          (w) =>
            w.code === 'TRACE_FACT_REQUIRES_REVIEW' &&
            w.recordId === 'D-0005' &&
            w.message.includes('派生链') &&
            w.message.includes('disputed'),
        ),
        `应对 D-0005 发出间接派生风险警告: ${JSON.stringify(valReport.warnings)}`,
      )

      // 查询 F-0003：应沿 derived_from 与 supersedes 同时捕获 D-0001 / D-0003 / D-0004
      const impact = scanTraceImpact(dir, { factIds: ['F-0003'] })
      assert.ok(impact.expanded_fact_ids.includes('F-0008'))
      assert.ok(impact.expanded_fact_ids.includes('F-0005'))
      assert.ok(impact.expanded_fact_ids.includes('F-0010'))
      assert.ok(
        !impact.indirect_fact_links.some((l) => l.fact_id === 'F-0003'),
        `indirect_fact_links 不得将查询起点 F-0003 重新登记为间接目标: ${JSON.stringify(impact.indirect_fact_links)}`,
      )
      assert.ok(
        impact.indirect_fact_links.some(
          (l) => l.fact_id === 'F-0008' && l.via === 'supersedes',
        ),
      )
      assert.ok(
        impact.indirect_fact_links.some(
          (l) => l.fact_id === 'F-0005' && l.via === 'derived_from',
        ),
      )
      assert.ok(
        impact.indirect_fact_links.some(
          (l) =>
            l.fact_id === 'F-0010' &&
            l.via === 'derived_from' &&
            JSON.stringify(l.path) === JSON.stringify(['F-0003', 'F-0005', 'F-0010']),
        ),
        `应记录两跳派生路径: ${JSON.stringify(impact.indirect_fact_links)}`,
      )

      // 反向查询 F-0008：仍应传导至 F-0003，且不得把起点 F-0008 回环登记
      const impactReverse = scanTraceImpact(dir, { factIds: ['F-0008'] })
      assert.ok(
        impactReverse.indirect_fact_links.some(
          (l) => l.fact_id === 'F-0003' && l.via === 'superseded_by',
        ),
      )
      assert.ok(
        !impactReverse.indirect_fact_links.some((l) => l.fact_id === 'F-0008'),
        '反向替代传导不得把查询起点 F-0008 回环登记',
      )

      const d1 = impact.affected_design_items.find((d) => d.design_id === 'D-0001')
      const d3 = impact.affected_design_items.find((d) => d.design_id === 'D-0003')
      const d4 = impact.affected_design_items.find((d) => d.design_id === 'D-0004')
      assert.ok(d1 && d1.indirect_fact_ids.includes('F-0008'))
      assert.ok(d3 && d3.indirect_fact_ids.includes('F-0005'))
      assert.ok(d4 && d4.direct_fact_ids.length === 0 && JSON.stringify(d4.indirect_fact_ids) === JSON.stringify(['F-0010']))

      // 查询 F-0011：应命中 D-0005 并给出间接风险警告
      const impactDisputed = scanTraceImpact(dir, { factIds: ['F-0011'] })
      assert.ok(
        impactDisputed.affected_design_items.some(
          (d) => d.design_id === 'D-0005' && d.indirect_fact_ids.includes('F-0012'),
        ),
      )
      assert.ok(
        impactDisputed.at_risk_warnings.some(
          (w) => w.design_id === 'D-0005' && w.reason.includes('间接依赖') && w.reason.includes('disputed'),
        ),
      )
    })

    console.log('\n🎉 verify-canon-wiki: T1–T20 全部通过！')
  } finally {
    fs.rmSync(rootTmp, { recursive: true, force: true })
  }
}

main()
