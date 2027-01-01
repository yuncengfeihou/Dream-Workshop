# 浮生绘（Fusheng）原著事实提取与结构化 Wiki 构建规范

> **适用引擎基线**：`DreamForge v1.0.0`（离线创作规范，**零运行时侵入**）
> **文档版本**：`v1.0.0 定稿（完整创作体系版；知识规范与具体工具实现已解耦，现有脚本仅作可选参考原型）`
> **文档定位**：浮生绘创作体系第三层**操作规范（C01）**——覆盖原著改编流水线的**阶段 1（逐章事实提取）**与**阶段 2（Wiki 合并、消歧、校验、历史切片与增量维护）**。本规范可直接脱离浮生绘引擎独立使用，服务于人类创作者、低成本提取 Agent、复核模型及本地离线校验脚本。
> **单一规则真源（SSOT）分工**：全局流程与阶段交付契约见 [浮生绘设定集创作总纲与标准流程](./造梦工坊设定集创作总纲与标准流程.md)；原著改编专项方法论与创作裁决心智见 [原著改编类设定集创作方法论与范式指南.md](./原著改编类设定集创作方法论与范式指南.md)；本规范是原著 Wiki 的 JSONL/JSON Schema、阶段 1/2 权限边界、偏序时间锚点、三视角切片语义、提示词模板与盲测/评估口径的唯一权威定义。

---

## 一、规范定位、适用范围与工程硬边界

1. **输入与产出**：输入为阶段 0A 确定的原著版本正文与章节范围；产出为可溯源、可查询、可增量维护的**作品级公共知识资产（原著 Wiki）**，严禁在此阶段混入单次改编的视角偏好、玩法取舍或原创设定扩展。
2. **纯离线轻量数据层**：全部结构化数据采用扁平 UTF-8 JSON / JSONL，配套可确定性单源生成的只读 Markdown 视图（具体工具实现可选，仓库现有参考原型见附录），**绝不接入引擎 Pass 0–3 运行时检索、不新增 SQLite 数据库或向量库、不向主笔 Prompt 注入原文**。
3. **版权隔离硬红线**：本规范、提示词模板与通用脚本留在通用仓库（零作品硬编码）；含版权原文短引的提取产物、Wiki 数据、人工参考基线与溯源映射文件必须存放于 `.gitignore` 忽略目录（如 `data/tmp/canon-wiki/<work_id>/`），严禁提交入公开仓库。
4. **历史可还原原则**：Wiki 必须保留状态与认知的变化历史（资源转移、关系变化、角色认知变迁、伏笔生命周期与旧证据），**严禁仅用最终状态覆写过去**。

---

## 二、标准工作区目录结构与文件契约

```text
<wikiDir>/                               # 建议置于 data/tmp/canon-wiki/<work_id>/（已 .gitignore）
├── manifest.json                        # 控制文件 1：版本、章节清单与 sha256、阶段 1 进度、盲测冻结哈希
├── timeline_anchors.json                # 控制文件 2：偏序时间锚点表与先后/同期边
├── asset-trace-map.json                 # 离线多对多溯源映射（F-xxxx ↔ D-xxxx ↔ 资产 ID，可选）
├── chapters/                            # 原始章节纯文本（或指向只读原著相对路径）
│   ├── ch03.txt
│   └── ch10.txt
├── stage1/                              # 阶段 1 逐章候选产出（低成本模型写，只读冻结）
│   └── ch03/
│       ├── entities.jsonl
│       ├── facts.jsonl
│       ├── state_changes.jsonl
│       └── unresolved.jsonl
├── canonical/                           # 阶段 2 核实汇总产出（高能力模型 + 脚本 + 人工复核写）
│   ├── entities.jsonl
│   ├── facts.jsonl
│   ├── state_changes.jsonl
│   └── unresolved.jsonl
└── rendered/                            # 100% 由脚本单源渲染的可读 Markdown Wiki（严禁手工编辑）
    ├── README.md
    ├── entities.md
    ├── timeline.md
    ├── unresolved.md
    └── audit-report.md
```

> **单源真源红线**：`canonical/*.jsonl` 与两份控制文件是唯一结构化真源；`rendered/*.md` 必须能够由结构化真源确定性地重新生成（参考原型命令见附录），严禁手工编辑渲染产物以免被下次生成覆盖。

---

## 三、三正交证据维度与阶段 1 / 阶段 2 写权限硬隔离

### 3.1 三个必须分开记录的正交维度

过去容易把“信息来源”和“模型归纳加工”混在一起。本规范强制将每条事实的三个维度拆开建模：

| 维度 | 字段名 | 允许枚举 | 含义与裁决纪律 |
| :--- | :--- | :--- | :--- |
| **① 原著证据性质**（原著以什么方式提供信息） | `evidence_type` | `narrator_statement` / `direct_event` / `character_observation` / `character_statement` / `character_speculation` / `rumor_or_document` | 描述原著中的信息来源。**注意**：`narrator_statement` 在限知叙事、不可靠叙述者或自由间接引语中也可能带有认知局限或刻意误导，不可在悬疑/第一人称等题材中无条件当成全知真理 |
| **② 主张形成方式**（结论如何得到） | `derivation` | `explicit_text`（原文明示）/ `cross_evidence_inference`（跨证据归纳推断） | 模型基于多条线索归纳出的结论**绝不能独立充当原著证据**，必须可反查 `derived_from_fact_ids` 或至少 2 条不重复的有效 `support` 原文证据（`oppose`/`context` 或仅改 `evidence_id` 的重复引文不计入）；即使经高能力模型/人工复核认可，仍保留 `cross_evidence_inference` 属性，进入白皮书须显式裁决 |
| **③ 核实状态**（当前可信度） | `verification` | `candidate`（待核实）/ `reviewed`（已核实）/ `disputed`（存在争议）/ `superseded`（已被勘误替代）/ `rejected`（已驳回） | 仅 `reviewed` 可进入客观世界视角 `activeFacts`；`disputed` 必须双证并存；`superseded` 必须指向 `superseded_by` 且保留旧证据 |

### 3.2 阶段 1 / 阶段 2 写权限与模型分工隔离

| 阶段与执行者 | 允许写入位置 | 禁止越权字段 / 行为 | 核心职责 |
| :--- | :--- | :--- | :--- |
| **阶段 1 · 逐章候选提取**（低成本模型，单章独立执行） | `stage1/<chapterId>/*.jsonl` | **严禁写入** `valid_from / valid_until / effective_time / verification / derivation / canonical_id / superseded_by / stance / derived_from_fact_ids`（校验环节必须拦截报错，参考原型错误码 `STAGE1_PERMISSION_VIOLATION`）；**严禁跨章推断 `valid_from: before_story`**；**严禁脑补设定** | 单章内实体/原子事实/状态与认知变化/未决事项扁平提取；逐字原文短引；标明 5 条纳入判据；客观生效时间只写原文时间线索 `time_hint` |
| **阶段 2 · 汇总复核与校验**（确定性脚本 + 高能力模型/人工复核） | `canonical/*.jsonl`、`timeline_anchors.json`、`asset-trace-map.json` | 严禁静默抹除旧证据或把角色推测升级为客观陈述；重要冲突、跨章归纳与复杂消歧必须经高能力模型或人工复核 | 跨章实体消歧合并；合并多证据数组（`support / oppose / context`）；核定偏序 `effective_time`（允许 `unknown`）；登记矛盾/笔误；跨证据归纳复核（保持 `cross_evidence_inference`）；独立反向查漏；运行 `validate` 与三视角切片校验 |

---

## 四、精确数据结构（4 张主表 + 2 个控制文件 + 离线溯源映射）

### 4.1 ID 与枚举约定

- **ID 前缀规范**：实体 `ENT-[A-Za-z0-9_-]+`、事实 `F-[A-Za-z0-9_-]+`、状态/认知变迁 `SC-[A-Za-z0-9_-]+`、未决/伏笔 `U-[A-Za-z0-9_-]+`、时间锚点 `T[A-Za-z0-9_-]*`（如 `T0`、`T1`、`T_branch_a`）、证据 `EV-[A-Za-z0-9_-]+`、白皮书设计条目 `D-[A-Za-z0-9_-]+`。
- **13 类 `domain` 枚举**：`world_rule | power_system | geography | economy_resource | faction_institution | character_profile | character_trait | relationship | history_background | event | item_artifact | secret_info | culture_terminology`。
- **5 类 `inclusion_reasons` 纳入判据枚举**：`setting | state | character | causality | evidence`。
- **证据立场 `stance`（仅阶段 2 多证据数组）**：`support | oppose | context`。

### 4.2 控制文件 1：`manifest.json`

```json
{
  "version": 1,
  "work_id": "demo_fleet_harbor",
  "title": "风帆港纪事",
  "chapters": [
    {
      "chapter_id": "ch03",
      "order": 3,
      "title": "第三章 旧船坞风声",
      "file": "chapters/ch03.txt",
      "sha256": "<64位小写十六进制原文SHA-256，可选但试点建议必填>"
    }
  ],
  "stage1_completed": ["ch03"],
  "blind_test_freeze": {
    "ch24": {
      "frozen_at": "2026-12-31T00:00:00Z",
      "files": {
        "stage1/ch24/entities.jsonl": "<sha256>",
        "stage1/ch24/facts.jsonl": "<sha256>",
        "stage1/ch24/state_changes.jsonl": "<sha256>",
        "stage1/ch24/unresolved.jsonl": "<sha256>"
      }
    }
  }
}
```

### 4.3 控制文件 2：`timeline_anchors.json`（偏序时间锚点）

- `anchors[]`：每个锚点具有稳定 `anchor_id`、`label`、`summary` 及可选 `disclosed_in_chapter`。只对具有跨事件/跨人物/跨切片价值的时间节点建锚点，不为普通日常动作建锚。
- `edges[]`：`{ edge_id, from_anchor_id, to_anchor_id, relation: "before" | "concurrent", note? }`。`before` 表示严格偏序 `from < to`；`concurrent` 表示同期等价（合并为同一时间等价类）。**无路径连通的锚点在偏序图上严格视为 `incomparable`，严禁强行线性化排序**；校验环节必须执行偏序环检测（参考原型错误码 `TIMELINE_CYCLE_ERROR`）。

```json
{
  "version": 1,
  "anchors": [
    { "anchor_id": "T0", "label": "故事开端前", "summary": "开篇之前既已成立的背景状态", "disclosed_in_chapter": "ch01" },
    { "anchor_id": "T1", "label": "旧船坞议事", "summary": "第三回核心事件", "disclosed_in_chapter": "ch03" },
    { "anchor_id": "T2", "label": "东港换牌", "summary": "第十回事件", "disclosed_in_chapter": "ch10" }
  ],
  "edges": [
    { "edge_id": "EDGE-01", "from_anchor_id": "T0", "to_anchor_id": "T1", "relation": "before" },
    { "edge_id": "EDGE-02", "from_anchor_id": "T1", "to_anchor_id": "T2", "relation": "before" }
  ]
}
```

### 4.4 阶段 1 四张扁平 JSONL（`stage1/<chapterId>/*.jsonl`）

每行一条紧凑 JSON 对象，字段极简，面向低成本模型稳定输出：

**① `entities.jsonl`（阶段 1）**
```json
{"entity_id":"ENT-ch03-01","canonical_name":"苏林","aliases":["苏监督"],"kind":"character","summary":"东港税关监督，行事谨慎。","disclosed_in_chapter":"ch03","evidence":{"chapter_id":"ch03","line_start":3,"line_end":3,"quote":"苏林站在码头边核对货单","evidence_type":"direct_event"}}
```

**② `facts.jsonl`（阶段 1，单证据扁平结构，禁填阶段 2 核定字段）**
```json
{"fact_id":"F-ch03-01","subject_entity_id":"ENT-ch03-01","predicate":"职务","value":"东港税关监督","domain":"faction_institution","summary":"苏林担任东港税关监督。","disclosed_in_chapter":"ch03","evidence_type":"narrator_statement","evidence":{"chapter_id":"ch03","line_start":4,"line_end":4,"quote":"苏林现任东港税关监督","evidence_type":"narrator_statement"},"inclusion_reasons":["setting","character"],"time_hint":"本章未说明任职起始时间，待阶段2核定"}
```

**③ `state_changes.jsonl`（阶段 1）**
```json
{"change_id":"SC-ch03-01","category":"epistemic_change","subject_entity_id":"ENT-ch03-02","target_fact_id":"F-ch03-03","summary":"陆衡误以为同伴已遇难","from_value":"未知","to_value":"believes_false","epistemic_status":"believes_false","disclosed_in_chapter":"ch03","evidence":{"chapter_id":"ch03","line_start":18,"line_end":18,"quote":"陆衡攥紧衣角，认定老周早已葬身海底。","evidence_type":"character_speculation"}}
```

**④ `unresolved.jsonl`（阶段 1）**
```json
{"unresolved_id":"U-ch03-01","item_type":"suspected_hook","title":"沉船货箱上的暗红印记","detail":"货箱底部留有与港务印章不同的暗红印记，本章未解释。","status":"open","related_entity_ids":["ENT-ch03-01"],"disclosed_in_chapter":"ch03","evidence":{"chapter_id":"ch03","line_start":25,"line_end":25,"quote":"箱角烙着一枚从未见过的暗红印记","evidence_type":"character_observation"},"inclusion_reasons":["causality","setting"]}
```

### 4.5 阶段 2 核实四张主表（`canonical/*.jsonl`）

#### ① `canonical/entities.jsonl`
| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `entity_id` | `ENT-*` | 全局唯一主 ID（阶段 2 合并跨章局部 ID 时记入 `merged_from_ids`） |
| `canonical_name` | string | 标准名 |
| `aliases` | string[] | 别名、尊号、曾用误称 |
| `kind` | enum | `character \| faction \| location \| item \| rule \| concept` |
| `summary` | string | 实体中立摘要 |
| `first_disclosed_chapter` | string | 首次披露章节 ID |
| `merged_from_ids` | string[]? | 被并入的阶段 1 局部 ID 列表 |
| `evidence` | CanonicalEvidence[] | 至少 1 条证据（含 `stance`） |

#### ② `canonical/facts.jsonl`（事实与多证据分离）
| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `fact_id` | `F-*` | 全局唯一事实 ID |
| `subject_entity_id` | `ENT-*` | 主体实体 |
| `predicate` / `value` / `summary` | string | 原子谓词、取值与完整中文主张 |
| `domain` | enum | 13 类之一 |
| `derivation` | enum | `explicit_text` 或 `cross_evidence_inference` |
| `evidence_type` | enum | 6 类原著证据性质（主证据性质；单条证据各自也带 `evidence_type`） |
| `evidence` | CanonicalEvidence[] | 证据数组（`explicit_text` 至少 1 条 `support`；`cross_evidence_inference` 若 `derived_from_fact_ids` 为空则至少 2 条不重复的有效 `support` 原文证据，`oppose`/`context` 及仅改 `evidence_id` 的重复引文不计入） |
| `derived_from_fact_ids` | `F-*[]`? | 跨证据归纳所依赖的原始事实 ID 列表（强制可反查） |
| `verification` | enum | `candidate \| reviewed \| disputed \| superseded \| rejected` |
| `superseded_by` | `F-*`? | `verification === "superseded"` 时必填，指向新事实 ID |
| `disclosed_in_chapter` | string | 首次向读者披露的章节 ID |
| `effective_time` | object | `{ "valid_from": ..., "valid_until": ... }` 偏序生效区间（见 §6.1；允许 `unknown`） |
| `inclusion_reasons` | enum[] | 5 条纳入判据，至少 1 项 |
| `notes` | string? | 复核备注 |
| `reader_summary` | string? | 可选：读者披露视角无剧透摘要（存在未披露后文证据、勘误或争议时优先使用；缺省时脚本以已披露原文短引兜底） |

#### ③ `canonical/state_changes.jsonl`
记录一切随时间演化的状态、关系、资源、位置、角色认知与伏笔生命周期变迁（**追加式历史，绝不覆写过去**）：

| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `change_id` | `SC-*` | 唯一 ID |
| `category` | enum | `entity_state \| resource_transfer \| relationship_change \| location_change \| epistemic_change \| unresolved_lifecycle` |
| `subject_entity_id` | `ENT-*` | 变化主体（如角色、物品或势力；认知变化时为知情角色） |
| `object_entity_id` | `ENT-*`? | 变化对象（如物品接收者、关系另一端） |
| `target_fact_id` | `F-*`? | `epistemic_change` 必填：角色认知针对哪条客观事实 |
| `unresolved_id` | `U-*`? | `unresolved_lifecycle` 必填：推进哪条未决事项/伏笔 |
| `summary` / `from_value` / `to_value` | string | 变化摘要与前后值 |
| `epistemic_status` | enum? | `epistemic_change` 必填：`believes_true \| believes_false \| misunderstands \| suspects \| unaware \| confirmed` |
| `lifecycle_status` | enum? | `unresolved_lifecycle` 必填：`open \| progressed \| resolved \| invalidated \| disputed` |
| `disclosed_in_chapter` | string | 文本披露章节 |
| `occurred_at` | TemporalPoint | 偏序发生点（见 §6.1） |
| `evidence` | CanonicalEvidence[] | 至少 1 条证据 |
| `reader_summary` | string? | 可选：读者披露视角无剧透摘要（缺省时脚本以已披露原文短引兜底） |

#### ④ `canonical/unresolved.jsonl`
伏笔与未决事项严格拆分 **内容类型（6 类）** 与 **生命周期状态（5 种）**：

- `item_type`（6 类）：`unresolved_event`（未决事件）/ `promise_debt`（承诺与债务）/ `anomaly`（异常现象）/ `future_foreshadow`（未来预告）/ `suspected_hook`（疑似伏笔）/ `canon_doubt`（原著疑点或笔误）
- `initial_lifecycle_status` 及后续变迁（5 种）：`open`（未解决）/ `progressed`（有进展）/ `resolved`（已解决）/ `invalidated`（已失效）/ `disputed`（存疑）；后续每次状态转变追加一条 `category: "unresolved_lifecycle"` 的 `state_changes` 记录，供历史切片还原任意时期状态。
- 字段：`unresolved_id`、`item_type`、`title`、`detail`、`related_entity_ids`、`introduced_at`（`TemporalPoint`）、`disclosed_in_chapter`、`initial_lifecycle_status`、`evidence[]`；可选 `reader_title`（读者披露视角无剧透标题，存在未披露后文变更或证据时优先使用，缺省时脚本以已披露原文短引兜底）。

### 4.6 离线多对多溯源映射：`asset-trace-map.json`

```json
{
  "version": 1,
  "work_id": "demo_fleet_harbor",
  "design_items": [
    {
      "design_id": "D-0001",
      "title": "东港税关实际设立位置裁决",
      "whitepaper_section": "模块 0 · 创作定位与裁决",
      "fact_ids": ["F-0001", "F-0004"],
      "unresolved_ids": ["U-0001"],
      "asset_refs": [
        { "asset_type": "entity", "asset_id": "ent_east_customs", "note": "共享世界法则词条" },
        { "asset_type": "test_case", "asset_id": "test_east_customs_location", "note": "回归核验项" }
      ],
      "status": "active"
    },
    {
      "design_id": "D-0002",
      "title": "东港税关隶属总督直辖三关之一",
      "whitepaper_section": "模块 4 · 势力生态与动态局势",
      "fact_ids": ["F-0010"],
      "unresolved_ids": [],
      "asset_refs": [
        { "asset_type": "entity", "asset_id": "ent_east_customs", "note": "共享世界法则词条" }
      ],
      "status": "active"
    }
  ]
}
```

纯原创设计可设 `fact_ids: []` 独立编号 `D-xxxx`，无需强行挂原著依据。

> 注：`D-0002` 对应第 24 章港务内档“东港税关隶属总督直辖三关之一”的独立事实 `F-0010`，与第 18 章位置事实 `F-0001` 分开记录，避免将“位于何处”与“隶属关系”混为一谈。

---

## 五、阶段 1 提取粒度红线（5 条纳入判据 + 禁表面行为排除 + 去重）

只要满足以下 **5 条纳入判据中的任意一条**（`inclusion_reasons` 至少填 1 项），即应考虑提取：

| 判据枚举 | 自检问题 | 虚构示例 |
| :--- | :--- | :--- |
| `setting`（设定价值） | 是否揭示具有复用价值的规则、结构、地理、制度或限制？ | 东港潮汐每隔七日封航半日 |
| `state`（状态价值） | 是否改变人物、资源、身份、位置、关系或知情状态？ | 陆衡接领港务铜牌 |
| `character`（人物价值） | 是否体现可辨识的性格、习惯、价值观或行为动机？ | 苏林先垫付货款却不向同僚声张 |
| `causality`（因果价值） | 是否影响后续事件，形成承诺、债务、矛盾或行动条件？ | 陆衡许诺七日内归还铜牌 |
| `evidence`（证据价值） | 是否能支持、修正、限制或推翻已有判断？ | 旧账本印证东港税关受总督直辖 |

### 禁按表面行为类型一刀切排除（对照表）

| 原文行为 | 是否提取 | 理由 |
| :--- | :---: | :--- |
| 主角早起洗脸 | 通常不提取 | 无长期意义的普通过程 |
| 主角每天洗脸时都会核验脸上的易容膏 | 提取 | 身份秘密与防备习惯（`character`） |
| 两人坐下喝茶 | 通常不提取 | 普通过场 |
| 某人从不喝他人倒的茶 | 提取 | 人物戒备心理与习惯（`character`） |
| 主角吃了一顿简餐 | 通常不提取 | 缺少长期影响 |
| 一碗粗粮饭要花半个月工钱 | 提取 | 经济购买力参照（`setting`） |
| 同伴借出五枚银币作为路费 | 提取 | 资源转移、关系分量与未来旧债（`state`/`causality`/`character`） |

**一次也值得保留。** 具体行为只出现一次，只要揭示了性格、动机、关系分量、世界规则或特殊机制，就应保留支撑判断的必要语境。拆分事实后仍应能沿证据定位还原谁先行动、谁回应、谁知情。

假设旅伴刚领到十枚银币，先递出五枚，对方推辞后才改口说「算借你的」。只留「欠五枚」会丢掉交付方式与两人的互动。可分别提取有证据的收支、推辞、改口与承诺，用同一场景的证据相互印证。「她想给对方留面子」若无明示，仍属推断。删减前试问，后来重逢时，哪些反应还找得到依据？

### 稳定特征去重原则
同一稳定人物特征或世界规则可以挂多条代表性证据，但**不必为每一次重复表现新建一条独立事实**（例如“习惯性节省开支”出现十次时，合并为 1 条事实并关联 2–3 条代表性证据）。

---

## 六、偏序时间锚点与三视角历史切片算法

### 6.1 偏序时间表达（严禁虚构原著未给出的先后）

- **事实生效边界 `effective_time`**：
  - `valid_from`（含起始条件）：`{ "kind": "before_story" }` | `{ "kind": "at", "anchor_id": "T*" }` | `{ "kind": "after", "anchor_id": "T*" }` | `{ "kind": "unknown" }`
  - `valid_until`（截止条件）：`{ "kind": "open" }` | `{ "kind": "at", "anchor_id": "T*" }`（含锚点当时仍有效）| `{ "kind": "before", "anchor_id": "T*" }`（严格早于锚点失效）| `{ "kind": "unknown" }`
- **状态/认知/伏笔事件发生点 `occurred_at`**：
  - `{ "kind": "at" | "concurrent" | "before" | "after", "anchor_id": "T*" }`
  - `{ "kind": "between", "start_anchor_id": "T*", "end_anchor_id": "T*" }`
  - `{ "kind": "unknown" }`

**偏序求值规则**：
- 若偏序图能证明锚点 `A` 与查询点 `Q` 的关系（`before` / `same_or_concurrent` / `after`），则得出确定结论 `active`（或 `occurred`）或 `not_active`（或 `not_yet`）；
- 若 `A` 与 `Q` 在偏序图中不可比（`incomparable`）或边界为 `unknown`，**严禁强行二选一**，一律归入 `uncertain` / `uncertainFacts` 并附带原因；
- 锚点存在并行分支时，同一主体在查询点之前若存在两条互不可比的并发变更，同样如实标为 `uncertain`，直到后续汇合锚点存在明确先后。

### 6.2 三种查询视角的语义

| 视角 | 必填参数 | 判定规则 |
| :--- | :--- | :--- |
| **原著披露视角 (`reader`)** | `chapterId` | 仅看 `chapter.order <= queryOrder` 已向读者披露的内容：返回当时已知的 `disclosedFacts`（即使该事实在后文被 `superseded`，在披露当时仍如实呈现）、`disclosedStateChanges` 与当时已披露的 `disclosedUnresolved` 状态。防剧透边界：未披露替代事实前不暴露 `superseded`，反证证据未披露前不暴露 `disputed`；真相未披露前遮蔽 `epistemic_change.epistemic_status`；主 `evidence_type` 仅由已披露证据推导；跨证据归纳须待全部上游或双支撑证据披露后才曝光；存在未披露后文/争议时摘要与标题优先使用 `reader_summary`/`reader_title`，缺省一律以已披露原文短引兜底（严禁回落全知 `summary`/`title`）；同章同证据行多条生命周期变更按偏序极大元判定，不可比时标 `uncertain`，绝不按 ID 伪造先后 |
| **客观世界视角 (`objective`)** | `anchorId` | 在偏序图上评估 `effective_time` 与状态变迁：`reviewed` 且确定生效 → `activeFacts`；`disputed` → `disputedFacts`；不可比/未知/`candidate` → `uncertainFacts`；按主体聚合截至 `anchorId` 的资源/关系/位置确定状态 `entityStates` 与 `unresolvedStates`；`superseded` 旧事实仅入 `supersededHistory` 不污染活跃态 |
| **角色认知视角 (`epistemic`)** | `anchorId` + `characterId` | 按偏序回放该角色截至 `anchorId` 的 `epistemic_change` 历史，按 `target_fact_id` 输出其最新认知状态（`believes_true / believes_false / misunderstands / suspects / unaware / confirmed`）与依据 `change_id`；不可比并行认知放入 `uncertainBeliefs`；从未出现该角色认知记录的 `target_fact_id` 视为尚未获知（`unaware`/未记录） |

> **例：乙生死 4 切点 × 3 视角验证模型（纯虚构）**
> 若第 3 章甲误以为乙已死、第 10 章读者得知乙活着、第 17 章甲发现生还线索、第 25 章甲与乙重逢，则正确 Wiki 必须能在 4 个切点分别恢复：读者在 Ch3 尚未确认乙存活、Ch10 已知；客观世界全程乙存活（`valid_from: before_story`）；甲在 Ch3–Ch10 为 `believes_false`、Ch17 为 `suspects`、Ch25 为 `confirmed`。

---

## 七、执行方式无关原则与多视角协作阅读模式

本规范正文第一至六节与第九节定义的是**原著知识工程的质量与数据契约**，不绑定任何特定模型、单/多 Agent 调度架构或自动化脚本实现：

1. **人机分工原则**：理解人物动机、识别隐晦暗示、判断叙述者是否可靠、跨章语义归纳与发现制度矛盾由具备语义理解能力的模型或人工负责；精确匹配原文与行号、检查 ID 与悬空引用、偏序时间环检测、按确定规则恢复历史状态、单源渲染 Markdown 与盲测冻结哈希校验由确定性脚本负责。
2. **多视角协作阅读模式（可选组织方式）**：长篇原著天然存在横向碎片化风险，允许根据项目规模与资源自由组合以下阅读职责，而非固化为唯一调度流程：
   - **独立逐章提取（横向覆盖）**：按任务分组并行阅读，但每章保持独立提取，避免已知后文影响早期记录；追求重要事实召回率，允许一定冗余交阶段 2 合并；
   - **专题研究阅读（纵向贯通）**：按作品题材裁剪专题（如世界规则、地理与社会、经济与资源、组织与势力、人物、人际关系、时间线、秘密与认知、伏笔与未决事项、作品核心特殊机制），跨章通读后汇总专题结论；
   - **独立查漏与反证**：**先让复核者独立阅读原文形成自己的候选结论，再与已有提取结果比对**，防止先入为主的锚定效应；细分查漏（寻找遗漏重要事实）、反证（寻找推翻/限制既有结论的证据）与语义审计（核查“引文真实但语义不支撑主张”的脚本盲区）；
   - **高能力整合与全局审阅**：综合逐章/专题/反证成果完成实体消歧、多证据挂载、偏序锚点核定、冲突双证保留与全局可用性审阅。
3. **严禁简单多数投票**：多个 Agent 意见一致**不能**直接证明某结论属于原著事实；即使多个 Agent 推断一致，缺少直接原文依据时也必须保留 `cross_evidence_inference` 推断属性并回溯原文证据。
4. **执行方式兼容声明**：人工精读、单 Agent 分批处理、或多 Agent 并行提取与交叉审计均可，但必须遵循同一套四主表两控制文件结构、三正交证据维度、历史还原原则与 7 项验收指标。

---

## 八、第三方 Agent 分阶段执行提示词模板（可选参考模板）

### 模板 A｜阶段 1 低成本模型单章提取提示词（盲测可用版）

```text
你是原著事实候选提取助手，只处理当前这一章原文，严禁参考其他章节，严禁脑补原文未写的内容。

【输入】
- chapter_id：{{chapter_id}}
- 本章原文（带行号）：
{{numbered_chapter_text}}

【输出要求】
严格输出 4 个 JSONL 区块（每行一个合法 JSON 对象，不要输出 Markdown 代码块以外的多余解释）：
1. entities.jsonl：本章出现的实体（entity_id 以 ENT-{{chapter_id}}- 开头，含 canonical_name / aliases / kind / summary / disclosed_in_chapter / evidence）。
2. facts.jsonl：原子事实（fact_id 以 F-{{chapter_id}}- 开头，含 subject_entity_id / predicate / value / domain / summary / disclosed_in_chapter / evidence_type / evidence / inclusion_reasons / time_hint）。
3. state_changes.jsonl：状态/资源/关系/位置/角色认知/未决生命周期变化（change_id 以 SC-{{chapter_id}}- 开头，含 category / subject_entity_id / object_entity_id? / target_fact_id? / unresolved_id? / summary / from_value? / to_value? / epistemic_status? / lifecycle_status? / disclosed_in_chapter / evidence / time_hint?）。
4. unresolved.jsonl：未决事项与伏笔（unresolved_id 以 U-{{chapter_id}}- 开头，含 item_type / title / detail / status / related_entity_ids / disclosed_in_chapter / evidence / inclusion_reasons）。

【硬红线】
1. 原文短引 quote 必须从本章指定 line_start..line_end 逐字复制，禁止改写标点、禁止用省略号拼接、禁止编造引文。
2. 每行 facts 与 unresolved 必须填 inclusion_reasons（setting / state / character / causality / evidence 至少 1 项）；禁止按表面行为一刀切漏掉关键习惯、经济参照或旧债。
3. evidence_type 只能选：narrator_statement / direct_event / character_observation / character_statement / character_speculation / rumor_or_document。
4. 严禁填写以下阶段 2 越权字段：valid_from、valid_until、effective_time、verification、derivation、canonical_id、superseded_by、stance、derived_from_fact_ids。
5. 本章提到的时间只写 time_hint（例如“原文称数年前，具体起点未知”），绝不擅自断言 before_story。
6. 人物猜测、误解与传闻必须保留其主观性质，禁止写成客观世界真相。
```

### 模板 B｜阶段 2 高能力模型跨章复核、消歧与反向查漏提示词

```text
你是原著 Wiki 阶段 2 复核与合并专家。输入为已通过原文验真校验的阶段 1 候选包与现有 canonical 核实库，你的任务是整合与复核，严禁凭空引入原文未出现的设定，也严禁静默删除已有旧证据。

【任务清单】
1. 实体消歧：合并同一实体的跨章 ID（记入 merged_from_ids），保留全部别名；发现疑似同名异人时单独拆分并说明依据。
2. 事实聚合与多证据：合并同一原子主张的 `evidence[]`，为每条证据标明 stance（support / oppose / context）。
3. 三维度核定：
   - 区分 evidence_type（6 类原著信息来源）与 derivation（explicit_text / cross_evidence_inference）；
   - 若生成跨证据归纳，必须填写 derived_from_fact_ids（或至少 2 条证据），且即使确认可信也必须保持 derivation="cross_evidence_inference" 与 verification="reviewed"，不得伪装为原文明示；
   - 依据偏序时间锚点表（timeline_anchors.json）核定 effective_time 与 occurred_at；证据不足时填 unknown，不得编造线性顺序。
4. 冲突与笔误登记：发现前后矛盾、代词/数字笔误或主观陈述冲突时，标记 verification="disputed" 并同时保留 support 与 oppose 证据；新章勘误旧事实时将旧事实标为 verification="superseded" 并填 superseded_by，旧 evidence 必须保留。
5. 历史变迁补全：确认资源转移、关系变化、角色认知变化（epistemic_change 挂 target_fact_id）与伏笔生命周期（unresolved_lifecycle）均以追加事件记录，不得用最终状态覆写前文。
6. 反向查漏：逐段对照原文，检查是否遗漏了满足任一纳入判据的重要设定、人物特征、旧债承诺或时间线索。
```

---

## 附录：现有离线参考原型工具链（可选实现，当前暂停扩展）

> 本节所列 `pnpm run canon:wiki` 为当前仓库已有的通用离线参考原型脚本，仅用于验证数据结构、原文短引验真、偏序时间与三视角切片语义；**知识规范与任何具体脚本实现解耦**，后续可根据需要选用或重构不同技术实现。

离线工具链源码位于 `scripts/suites/canon-wiki-lib.ts` 与 `scripts/suites/canon-wiki-cli.ts`，零作品硬编码，提供 4 个子命令：

```bash
# 1. 全库或单章阶段 1 校验（结构 + 权限隔离 + 原文短引精确验真 + 引用完整性 + 偏序环检测 + 盲测冻结哈希）
pnpm run canon:wiki -- validate --dir <wikiDir>
pnpm run canon:wiki -- validate --dir <wikiDir> --stage1 ch03 --json

# 2. 三视角历史切片查询
pnpm run canon:wiki -- slice --dir <wikiDir> --view reader --chapter ch03 --json
pnpm run canon:wiki -- slice --dir <wikiDir> --view objective --anchor T1 --json
pnpm run canon:wiki -- slice --dir <wikiDir> --view epistemic --anchor T2 --character ENT-001 --json

# 3. 从 canonical/ 单源渲染 5 份可读 Markdown Wiki
pnpm run canon:wiki -- render --dir <wikiDir> [--out <outDir>]

# 4. 离线溯源影响扫描（查受影响白皮书设计条目与资产项）
pnpm run canon:wiki -- trace-impact --dir <wikiDir> --facts F-0001,F-0002 --unresolved U-0001 --json
```

### 常见校验错误码对照

| 错误码 | 级别 | 含义 |
| :--- | :---: | :--- |
| `STAGE1_PERMISSION_VIOLATION` | error | 阶段 1 文件出现阶段 2 越权字段（含嵌套 `evidence` 内字段，如 `valid_from / verification / derivation / stance`） |
| `STAGE1_FILE_MISSING` | error | 阶段 1 章节目录或四张必填 JSONL 文件缺失 |
| `STAGE1_CROSS_CHAPTER_REF` | error | 阶段 1 记录的 `disclosed_in_chapter` 或 `evidence.chapter_id` 指向非所属章 |
| `QUOTE_NOT_FOUND` | error | 原文短引不是 `line_start..line_end` 切片内的精确连续子串 |
| `LINE_OUT_OF_RANGE` | error | `line_start` 或 `line_end` 越界或 `line_start > line_end` |
| `CHAPTER_HASH_MISMATCH` | error | 章节原文文件内容与 `manifest.json` 登记的 `sha256` 不一致 |
| `BLIND_FREEZE_TAMPERED` | error | 盲测冻结后的阶段 1 文件被修改、缺失、非法路径或哈希与 `blind_test_freeze` 不一致 |
| `BLIND_FREEZE_INCOMPLETE` | error | 盲测冻结缺少必填文件哈希、目录内存在未冻结额外文件或引用了未知章节 |
| `TIMELINE_CYCLE_ERROR` | error | `timeline_anchors.json` 偏序边存在环路或 `before` 指向同期等价类 |
| `INFERENCE_CYCLE_ERROR` | error | `derived_from_fact_ids` 存在自引用或循环依赖链 |
| `INVALID_TIME_RANGE` | error | `effective_time`（`valid_from` 晚于/等于严格截止 `valid_until`）或 `between` 区间倒置/空区间 |
| `DISCLOSURE_ORDER_INVALID` | error | 事实/实体/变更/未决的披露章节早于全部引文所在章节 |
| `SCHEMA_VALIDATION_ERROR` | error | 记录不满足 Zod Schema 或业务约束（如归纳无依据、悬空引用、重复 ID、`superseded_by` 环） |
| `TRACE_FACT_REQUIRES_REVIEW` | warning | 活跃设计条目直接或经派生链间接引用了 `disputed / superseded / rejected` 事实或缺失 ID |

仓库附带脱敏夹具脚本 `pnpm run test:canon-wiki`（`scripts/suites/verify-canon-wiki.ts`）覆盖 T1–T20：既有 12 组基础路径与 8 组缺陷回归（行序无关、偏序汇合恢复、阶段 1 缺失与跨章引用、盲测冻结完整性、循环归纳、时间区间倒置、读者视角结构/摘要防剧透、间接影响传导），独立审阅登记的 9 项原型缺陷已于阶段二 2.1 逐项修补；真实样章试点与多 Agent 对照实验仍待阶段二 2.2–2.3 实证。

---

## 九、独立盲测隔离规程与 7 项评估指标统计口径

### 9.1 独立盲测 5 条隔离铁律（正式试点必须严格执行）

1. **独立干净上下文**：执行盲测章（第 24 章）的 Agent 必须启动全新空白上下文，不得复用讨论过预期答案的会话。
2. **最小输入集**：仅向盲测执行者提供本规范、模板 A 提示词与待提取章节原文。
3. **禁读清单**：**严禁**让盲测执行者读取 `HANDOFF.md`、历史聊天记录、旧版白皮书、人工参考答案及 `data/tmp/canon-wiki/pilot-audit-notes.md`。
4. **先冻结再比对**：原始提取结果落盘 `stage1/<盲测章>/` 后，必须先完成原文逐字验真、结构与权限校验，并将该章全部原始产出文件的 SHA-256 哈希固化写入 `manifest.json` 的 `blind_test_freeze` 完成不可篡改冻结（具体校验与哈希计算可使用附录参考原型或等价实现）。
5. **冻结后核查**：仅当 `blind_test_freeze` 落盘且哈希校验通过后，才允许把冻结结果与人工参考答案及其他章节做交叉核查，防止事后无痕修补污染盲测结论。

### 9.2 七项验收指标统计口径（暂不预设人为百分比合格线，待真实样章试点后定型）

| 指标 | 分子 | 分母 | 关键统计纪律与误区警示 |
| :--- | :--- | :--- | :--- |
| **1. 引文真实性** | 通过原文精确匹配校验的证据条数 | 提取总证据条数 | **引文真实 ≠ 语义正确**：引文对得上不代表结论被原文支持 |
| **2. 语义准确性** | 经人工复核被其原文证据充分支持的事实数 | 引文真实的事实总数 | 专门抓“引用真实但断章取义/张冠李戴” |
| **3. 重要事实召回率** | 提取命中人工参考基线的重要事实数 | 人工独立建立的参考重要事实总数 | **章节/字段覆盖率 ≠ 重要事实召回率**：40/40 全对也可能漏掉 60 条关键事实 |
| **4. 主观认知误判率** | 把角色推测/误解/传闻错标为客观陈述或无条件升格为客观事实的条数 | 涉及角色主观认知与传闻的提取总条数 | 衡量信息差与不可靠陈述防污染能力 |
| **5. 时间归属准确性** | 阶段 2 核定的生效区间/变迁锚点与原文一致的条数 | 带时间归属标注的记录总数 | 单列误提前回填（如把后期变化塞进开局前）次数 |
| **6. 实体消歧准确性** | 正确的实体归并/拆分决策数 | 全部实体归并与拆分决策数（无相关决策时标 `N/A`） | 分别单列“误合并”与“误拆分”数量 |
| **7. 冗余率** | 不满足 5 条纳入判据的流水账 + 重复稳定特征冗余条数 | 提取总记录数 | 衡量是否退化为结构化流水账或千章膨胀 |

---

## 实证与实现边界声明

- **已验证事实**：本规范定义的离线参考原型脚本（`scripts/suites/canon-wiki-*.ts`）已在独立 hoisted 验收副本通过 `typecheck` 与 20 组脱敏夹具回归（T1–T20）：既有基础路径外，已修补独立审阅登记的 9 项缺陷（行序无关、偏序汇合恢复、阶段 1 缺失/跨章引用、盲测冻结完整性、循环归纳、时间区间倒置、读者视角结构/摘要防剧透、间接影响传导与夹具语义对齐），证明数据结构与切片算法可机械执行。
- **推荐方法论与操作规范**：四主表两控制文件 Schema、三正交证据维度、执行方式无关的多视角阅读模式与 7 项指标口径。
- **尚待实证内容**：真实长篇小说样章试点、不同执行方式（逐级增量 A/B/C 对照）的质量增益，以及规范回填 B02/D02，均留待阶段二 2.2–2.3 实测推进。
