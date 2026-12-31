# 造梦工坊（DreamForge）创作工坊资产 Schema 与开发规范

> **适用版本**：`DreamForge v1.0.0`\
> **版本常量真源**：`SAVE_SCHEMA_VERSION = 1` / `WORLDPACK_SCHEMA_VERSION = 1` / `CANON_SCHEMA_VERSION = 1` / `PRESET_SCHEMA_VERSION = 1` / WorldPack 导入导出 JSON `version = 1` / 静态业务路由 `150` 条\
> **源码真源**：[`worldpack-schemas.ts`](../../../src/shared/worldpack-schemas.ts)、[`worldpack-initial-state.ts`](../../../src/shared/worldpack-initial-state.ts)、[`worldpack-linter.ts`](../../../src/shared/worldpack-linter.ts)、[`types.ts`](../../../src/shared/types.ts)、[`text-rules.ts`](../../../src/shared/text-rules.ts)、[`preset-engine.ts`](../../../src/server/preset/preset-engine.ts)\
> **文档定位**：面向**高级创作者与 AI Agent** 的精确字段契约、校验规则与 REST API 速查表（阶段 4 资产制作与转译唯一字段真源）。若需了解产品心智模型与交互流程，请先阅读 [造梦工坊产品与创作手册.md](../product/造梦工坊产品与创作手册.md)；总体创作架构与阶段契约见 [造梦工坊设定集创作总纲与标准流程.md](./造梦工坊设定集创作总纲与标准流程.md)；阶段 3 白皮书交接输入见 [世界观白皮书编写与审阅规范.md](./世界观白皮书编写与审阅规范.md)；阶段 5 验收规程见 [设定集质量验证与实测规范.md](./设定集质量验证与实测规范.md)。

---

## 零、核心设计铁律

编写或生成造梦工坊资产时，统一遵守以下 6 条现行原则：

1. **纯声明式资产与主笔纯净**：世界包与预设不承载运行时自由脚本；状态变更唯一归口 Pass 3 场记、确定性系统规则与受校验 `user_edit` 事件，正文主笔只输出纯净文学正文。
2. **七项能力正交裁剪**：`WorldPackMeta.capabilities` 缺省全关，未启用能力在主笔与场记上下文中占 0 字。
3. **常驻词条与静态基因**：`activationPolicy: "always"` 仅承载永不腐烂的世界公理与硬规则，严禁挂载易变条件；人物词条坚持一实体一行、静动剥离。
4. **冷热槽位缓存隔离**：预设 `system_top` / `before_history` 属 L0 极冷前缀，严禁使用随机宏；动态扰动与临笔自查放 `after_history` / `post_action`。
5. **占位符与身份解耦**：作品默认主角放 `protagonistMode` + `defaultProtagonistProfile`，文本与关系端点统一使用 `{{user}}` / `{{protagonist}}`。
6. **写前契约守卫**：所有 WorldPack 资产须通过 Zod 校验与 26 项 `WorldPackLinter`（`error = 0`）方可导入运行。

**正式文件身份**　交换文件使用 `format: "dreamforge.worldpack"` 和整数 `version: 1`，`meta.schemaVersion` 必须为 1。预设使用 `format: "dreamforge.preset"` 和整数 `schemaVersion: 1`，独立文件与随包 `bundledPreset` 要求一致。仅有 `sourceFormat` 或只有版本号都不合格。执行结构校验并拒绝未声明的根字段。开发期同号文件一律拒收，不得通过改号跳过转换。详见[版本表](../../../README.md#版本与文件格式)。

---

## 一、WorldPack JSON v1 整体结构树与最小合法模板

### 1.1 层级结构树

```text
worldpack.json (WorldPackJsonImportSchema)
├── format: "dreamforge.worldpack"         # 必填字面量
├── version: 1                                  # 必填字面量（对应内部 WORLDPACK_SCHEMA_VERSION = 1）
├── exportedAt?: number                         # 可选时间戳（毫秒）
├── meta (WorldPackMetaSchema, id 可选)          # 作品档案、7项能力开关、指标、模块、指令、技能、UI与质检
├── scenarios[] (≥1 条, WorldPackScenarioSchema)# 独立开局场景：id / title / description? / initialState 完整世界态
├── openings[] (≥1 条, WorldPackOpeningSchema)  # 必填 scenarioId 绑定所属场景；initialLocation / initialWeather 局部指定
├── entities[] (WorldPackEntitySchema)          # 设定词条；可选 scenarioIds 限定适用场景（省略或 [] = 全场景共享）
├── relations[] (WorldPackRelationSchema)       # 实体关系边（支持 autoPull、{{user}} 与 scenarioIds）
└── bundledPreset? (BundledPresetDocumentSchema)# 可选，随包绑定并导入为该作品专属 PresetDocument v1
```

> **导入行为**：`POST /api/worldpacks/import-json` 会执行严格 Zod 校验 + `lintWorldPack`（存在任何 `error` 返回 HTTP 400），并始终分配新作品 ID（绝不覆盖源作品）。若含 `bundledPreset`，自动创建专属预设且强制将其名称对齐 `meta.title`。

### 1.2 最小合法可导入 JSON v1 模板（0 error / 0 warn）

以下示例以原创虚构故事《霜港雾灯》构建，**可直接通过 `WorldPackJsonImportSchema.safeParse` 与 `lintWorldPack`（0 error / 0 warn）**：

```json
{
  "format": "dreamforge.worldpack",
  "version": 1,
  "meta": {
    "schemaVersion": 1,
    "id": "wp_frostharbor_demo",
    "title": "霜港雾灯",
    "description": "原创悬疑调查示例作品：围绕旧港区雾灯与失踪船日志展开。",
    "author": "DreamForge",
    "tags": [
      "悬疑",
      "调查"
    ],
    "workKind": "original",
    "capabilities": {
      "referenceTimeline": false,
      "storyPhases": true,
      "calendarAging": false,
      "regions": true,
      "worldEntities": {
        "enabled": true,
        "kinds": [
          "place",
          "item",
          "rule"
        ]
      },
      "entityMetrics": {
        "protagonist": true,
        "character": false,
        "faction": false
      },
      "directives": true
    },
    "protagonistName": "陆寻",
    "protagonistMode": "customizable",
    "defaultProtagonistProfile": "{{user}}是受雇于港口公会的自由调查员，习惯随身带一本防水小册子记录异常。",
    "calendarConfig": {
      "daysPerYear": 365,
      "benchmarks": [],
      "generationMilestones": []
    },
    "meters": [
      {
        "key": "clue",
        "label": "线索值",
        "unit": "点",
        "min": 0,
        "max": 20,
        "defaultValue": 1,
        "color": "gold",
        "allowChroniclerDecrease": false,
        "maxIncreasePerTurn": 2,
        "showInPrompt": true,
        "description": "已核实的关键物证与口供数量"
      }
    ],
    "buckets": [],
    "customModules": [
      {
        "id": "case_notes",
        "label": "调查笔记",
        "schema": "kv_map",
        "fields": [
          {
            "key": "lighthouse_log",
            "label": "灯塔日志",
            "chroniclerWrite": "full"
          },
          {
            "key": "suspect_note",
            "label": "嫌疑推断",
            "chroniclerWrite": "full"
          }
        ],
        "chroniclerRule": "仅记录本回已查明的客观线索，不得凭空猜测未揭晓真相。",
        "showInPrompt": true,
        "showInSidebar": true,
        "maxEntries": 12
      }
    ],
    "explicitSkills": [],
    "storyDirectives": [
      {
        "id": "dir_fog_curfew",
        "title": "灯塔戒严",
        "kind": "condition_rule",
        "lifecycle": "once",
        "condition": {
          "requiredRegions": [
            "旧港区"
          ],
          "metricChecks": [
            {
              "scope": "protagonist",
              "key": "clue",
              "op": "gte",
              "value": 3
            }
          ]
        },
        "instruction": "当调查逼近核心时，港口巡防宣布旧港区夜间戒严，灯塔入口增派暗哨。",
        "onFireEffects": [
          {
            "kind": "module",
            "moduleId": "case_notes",
            "op": "set",
            "key": "lighthouse_log",
            "value": "旧港区已进入夜间戒严"
          }
        ]
      }
    ],
    "regions": [
      {
        "id": "reg_harbor",
        "name": "旧港区",
        "aliases": [
          "码头",
          "灯塔"
        ],
        "description": "潮湿的货运旧码头与雾灯所在"
      },
      {
        "id": "reg_uptown",
        "name": "上城区",
        "aliases": [
          "钟楼",
          "档案局"
        ],
        "description": "报社与市政档案集中地"
      }
    ],
    "uiConfig": {
      "themePreset": "classic_ink",
      "defaultColorMode": "dark"
    },
    "narrativeGuidance": {},
    "phaseNames": {
      "1": "起雾初查",
      "2": "暗潮合围"
    },
    "sceneChoicesByPhase": {},
    "guardrailEnabled": false,
    "guardrailRules": []
  },
  "scenarios": [
    {
      "id": "scenario_default",
      "title": "默认开局",
      "description": "雾夜码头起步的完整初始世界态",
      "initialState": {
        "world": {
          "phase": 1,
          "phaseName": "起雾初查",
          "scriptState": "",
          "eraDate": "雾历 104 年 11 月 3 日",
          "elapsedDays": 0,
          "elapsedYears": 0,
          "location": "旧港区·雾灯码头",
          "region": "旧港区",
          "weather": "大雾微雨"
        },
        "protagonist": {
          "name": "陆寻",
          "baseAge": 26,
          "age": 26,
          "meters": {
            "clue": 1
          },
          "currentFocus": "查明昨晚雾灯短暂熄灭的原因"
        },
        "characters": {
          "沈砚": {
            "status": "活跃",
            "role": "旧港区守灯人",
            "attitude": "礼貌克制，对公会来人保持距离",
            "delta": "",
            "region": "旧港区",
            "tier": "core",
            "cse": {
              "core": "沉默寡言，极重规矩",
              "adaptive": "只在确认对方守信后才透出口风",
              "situational": "刚熬完夜班，眉宇间藏着疲惫"
            },
            "directedStances": {},
            "cseHistory": []
          }
        },
        "worldEntities": {},
        "buckets": {},
        "modules": {
          "case_notes": {
            "kind": "kv_map",
            "entries": {
              "lighthouse_log": "11 月 2 日夜雾灯熄灭 14 分钟"
            }
          }
        },
        "openLoops": [],
        "tombstones": [],
        "historyDeviations": [],
        "epistemicFacts": []
      }
    }
  ],
  "openings": [
    {
      "scenarioId": "scenario_default",
      "id": "opening_harbor_mist",
      "title": "雾夜码头",
      "description": "从旧港区码头开始调查灯塔异常。",
      "content": "海雾贴着湿冷的石堤漫过来，远处灯塔的黄光比昨夜弱了一截。沈砚拎着铜灯停在石阶下，看了一眼{{user}}胸前的公会徽章：「昨夜那十四分钟，你真想听实话？」",
      "initialLocation": "旧港区·雾灯码头",
      "initialWeather": "大雾微雨"
    }
  ],
  "entities": [
    {
      "id": "ent_rule_world",
      "comment": "世界公理·霜港雾规",
      "category": "rule",
      "entityScope": "single",
      "minPhase": 1,
      "maxPhase": null,
      "mvuNames": [],
      "aliases": [],
      "keywords": [],
      "card": "",
      "content": "霜港冬季每晚十一点后起大雾；若雾灯连续熄灭超过十分钟，所有未进港船只必须原地下锚。严禁在没有物证的前提下由角色凭空宣布凶手身份。",
      "activationPolicy": "always",
      "directoryVisibility": "hidden",
      "shortHook": "",
      "region": "通用",
      "attachedLocations": [],
      "triggers": null,
      "priority": 100
    },
    {
      "id": "ent_char_shenyan",
      "comment": "沈砚",
      "category": "character",
      "entityScope": "single",
      "minPhase": 1,
      "maxPhase": null,
      "mvuNames": [
        "沈砚"
      ],
      "aliases": [
        "老沈",
        "守灯人"
      ],
      "keywords": [
        "灯塔",
        "守灯"
      ],
      "card": "旧港区资深守灯人，说话言简意赅，握有近十年灯塔值守日志，对公会调查员心存戒备。",
      "content": "沈砚守了旧港区雾灯十六年，左手指节有陈年冻伤。说话多用短句，习惯把关键话埋在天气与潮汐提醒里。",
      "activationPolicy": "semantic",
      "directoryVisibility": "auto",
      "shortHook": "旧港区守灯人，握有值守日志",
      "region": "旧港区",
      "attachedLocations": [
        "雾灯码头"
      ],
      "triggers": null,
      "priority": 80
    },
    {
      "id": "ent_char_linwu",
      "comment": "林雾",
      "category": "character",
      "entityScope": "single",
      "minPhase": 1,
      "maxPhase": null,
      "mvuNames": [
        "林雾"
      ],
      "aliases": [
        "林编辑"
      ],
      "keywords": [
        "报社",
        "档案"
      ],
      "card": "上城区港闻报编辑，消息灵通，擅长从旧报纸版面与船期表里拼凑线索。",
      "content": "林雾掌管港闻报社会版，语速快、讲交换条件，愿意用档案室通行条换取一手现场消息。",
      "activationPolicy": "semantic",
      "directoryVisibility": "auto",
      "shortHook": "上城区报社编辑，情报交换者",
      "region": "上城区",
      "attachedLocations": [
        "港闻报社"
      ],
      "triggers": null,
      "priority": 60
    }
  ],
  "relations": [
    {
      "id": "rel_user_shenyan",
      "fromName": "{{user}}",
      "toName": "沈砚",
      "relationType": "委托核查",
      "description": "{{user}}奉命向沈砚核实昨夜雾灯异常。",
      "minPhase": 1,
      "autoPull": true
    }
  ]
}
```

### 1.3 `PATCH` 可空清空协议（重要）

在所有增量更新端点（`PATCH /api/worldpacks/:id/meta`、`PATCH /api/worldpacks/:id/scenarios/:scenarioId`、`PATCH /api/presets/:id`、`PATCH /api/saves/:id/open-loops/:loopId` 等）中：

- **JSON 会自动剥离 `undefined`**：想保留原值时省略该键；
- **想清空/删键回落默认时，必须显式传 `null` 或 `""`**（如 `description: null`、`defaultProtagonistProfile: null`、`uiConfig.coverAsset: null`、`uiConfig.ambientAsset: null`、`protagonist.meters[key]: null`、`targetMaxChars: null`、`narrativeCadence: "auto"` 或 `null`、`maxIncreasePerTurn: null`）。

---

## 二、`WorldPackMeta`（v1）全字段规格

### 2.1 基础信息与主角解耦

| 字段 | 类型 / 约束 | 必填 | 说明 |
| :--- | :--- | :---: | :--- |
| `schemaVersion` | 字面量 `1` | 是 | 当前内部表结构版本 |
| `id` | `string` (min 1) | 是（导入 JSON 可选） | 世界包唯一标识 |
| `title` | `string` (min 1) | 是 | 作品名；专属预设名称强制同步等于此值 |
| `description` | `string` (max 2000)，PATCH 支持 `null` | 否 | 仅书架与工坊展示，**不注入 AI 上下文** |
| `author` | `string` | 是 | 作者名 |
| `tags` | `string[]` | 否 | 显式传 `[]` 时前端不会再回填默认标签 |
| `workKind` | `"adaptation" \| "original"` | 是 | 小说改编 / 纯原创（共用同一引擎内核） |
| `protagonistName` | `string` (trim, min 1) | 是 | 默认主角名 |
| `protagonistMode` | `"fixed" \| "customizable"` | 是 | `fixed` 建档时禁止改名或套用全局面具（400） |
| `defaultProtagonistProfile` | `string` (max 8000)，PATCH 支持 `null` | 否 | 默认主角人设（支持 `{{user}}`）；勿再建主角词条 |

### 2.2 七项正交能力开关（`capabilities`）

`resolveWorldCapabilities` 对缺省字段**一律解析为关闭**，未启用能力在 Pass 2 / Pass 3 中占 0 字：

| 开关路径 | 类型 | 启用后生效内容 |
| :--- | :--- | :--- |
| `referenceTimeline` | `boolean` | 原著参考轨、`scriptState`、偏离提示（主要给小说改编用） |
| `storyPhases` | `boolean` | 阶段推进与 `phaseNames`（范围 `1..20`） |
| `calendarAging` | `boolean` | 历法流逝、年龄标尺、里程碑、后辈年龄、开局自定义 `initialBaseAge` |
| `regions` | `boolean` | 多大区隔离、`CLOCK_ADVANCED.region`、活体目录按区筛选、记忆同区温和加权 |
| `worldEntities` | `{ enabled: boolean, kinds: WorldEntityKind[] }` | 允许的动态实体类型子集：`"place" \| "faction" \| "item" \| "rule"` |
| `entityMetrics` | `{ protagonist?: boolean, character?: boolean, faction?: boolean }` | 三作用域数值槽开关，分别对应 `meters` / `characterMetrics` / `factionMetrics` |
| `directives` | `boolean` | `storyDirectives` 条件指令求值与 `onFireEffects` 结算 |

### 2.3 其余元数据字段

| 字段 | 类型 / 关键约束 | 说明 |
| :--- | :--- | :--- |
| `calendarConfig` | `{ daysPerYear (>0), protagonistAppearance?: { minAge, note }, benchmarks: [{ name, label?, baseAge, baseAgeHigh? }], fallbackRuleText?, generationMilestones: [{ minElapsedYears, prompt }], childTracker?: { characterName, label } }` | 必填（不用历法时 `benchmarks: []`, `generationMilestones: []`） |
| `regions` | `Array<{ id, name, aliases?, description? }>` | 大区注册表；一旦非空，实体与条件引用未注册 `region` 会触发 `UNKNOWN_REGION` error |
| `meters` / `characterMetrics` / `factionMetrics` | `CustomMeterDef[]`：`key`, `label`, `unit?`, `min?`, `max?`, `defaultValue?`, `color?: "gold"\|"jade"\|"crimson"\|"neutral"`, `allowChroniclerDecrease?`, `maxIncreasePerTurn?` (≥0), `maxDecreasePerTurn?` (≥0), `showInPrompt?`, `description?` | 默认值解析：优先 `defaultValue`，否则 `Math.max(0, min ?? 0)`；`allowChroniclerDecrease: false` 在 Pass 3 与投影器双层拦截向下扣减；单轮限幅豁免 `user_edit` 与带 `skillId` 的 `system_rule` |
| `buckets` | `Array<{ key, label, section?: "overview"\|"worldtick", emptyHint?, isPlotLedger? }>` | 轻量宏观账本桶（不推荐作微件主存储） |
| `explicitSkills` | `Array<{ id, label, costMeterKey, cost, requiresTarget?, targetPlaceholder?, triggerRegex?, proseMatchKeyword?, writerInstruction, forbidInstruction, cardRenderPattern? }>` | **仅允许绑定主角作用域 `meta.meters`** |
| `dramaticEntropyPool` | `string[]` | 可选戏剧熵池 |
| `textRules` | `TextTransformRule[]` | 作品级正则规则（见第五节） |
| `uiConfig` | `{ themePreset?: "modern_neutral"\|"classic_ink"\|"cyber_terminal", defaultColorMode?: "dark"\|"light", fontPreset?: "editorial_sans"\|"classic_serif"\|"mono_terminal", paletteOverrides?, sidebarLayout?: { hiddenSections?: ("overview"\|"characters"\|"memory"\|"canon")[] }, coverAsset?, ambientAsset?, regionAssets? }` | `sidebarLayout` 为 `.strict()`；资产仅存相对 `data/assets/` 的 ID |
| `uiExtensions` | `Array<{ id, slot: "sidebar_tab"\|"inline_widget"\|"action_popover", title, matchTag?, enabled?, description?, minHeight?, htmlBundle }>` | 作品内沙盒微件，SDK 见 [自定义UI面板SDK开发指南.md](../extensions/自定义UI面板SDK开发指南.md) |
| `narrativeGuidance` | `{ chroniclerExtraRules?, oocPlaceholder?, actionPlaceholder?, manualInstructionPlaceholder?, systemNoteLabel? }` | 必填对象（可空 `{}`） |
| `phaseNames` | `Record<string, string>` | 阶段编号 → 名称（如 `{ "1": "起雾初查" }`） |
| `sceneChoicesByPhase` | `Record<string, Record<string, { desc: string, entries: string[] }>>` | `entries` 须匹配真实 `entity.comment`（否则 `DANGLING_SCENE_ENTRY`） |
| `guardrailEnabled` / `guardrailRules` | `boolean?` / `Array<{ key, label, severity: "error"\|"warn", instructions }>` | 成文质检规则；精修时同时参考当回准入的 `always + rule` 词条 |

---

## 三、核心动态机制 Schema

### 3.1 `CustomModuleDef`（扁平原子容器）

| 字段 | 类型 | 约束与说明 |
| :--- | :--- | :--- |
| `id` / `label` | `string` (min 1) | 唯一模块 ID / 显示名 |
| `schema` | `"kv_map" \| "metric_map" \| "item_list"` | 仅允许 3 种扁平容器（分别对应 UI：文字记录表 / 多项数值组 / 自由条目清单） |
| `fields` | `CustomModuleFieldDef[]`（可选） | 字段白名单：`key`, `label`, `min?`, `max?`, `defaultValue?` (number\|string), `chroniclerWrite?: "full"\|"increase_only"\|"readonly"`, `description?`；`kv_map` 禁止 `increase_only` |
| `chroniclerRule` | `string` | 给 Pass 3 场记的更新规则（仅模块活跃时注入 Pass 3 `user`） |
| `writerRule` | `string?` | 给 Pass 2 主笔的展示/演绎提示（仅模块活跃时注入 Pass 2 `L2_hot`） |
| `activeWhen` | `ConditionSpec?` | 休眠模块在 Pass 2 / Pass 3 中占 0 字；无 `activeWhen` 且 `showInPrompt !== false` 的模块建议 **≤ 4 个** |
| `showInPrompt` / `showInSidebar` | `boolean?` | `showInPrompt: false` 时仅作面板持久化数据舱 |
| `maxEntries` | `int >= 1`（可选） | 条目上限 |

`MODULE_UPDATED` 允许操作匹配：
- `kv_map`：`set` / `remove`
- `metric_map`：`set`（用 `value`）/ `delta`（用 `delta`）/ `remove`（禁止 `countDelta`）
- `item_list`：`upsert`（支持 `count` 或 `countDelta`，绝对 `count` 优先；减至 `<= 0` 自动移除）/ `remove`

### 3.2 `ConditionSpec`（声明式条件核）

`ConditionSpec = ConditionBase & { anyOf?: ConditionBase[] }`（**`anyOf` 嵌套深度仅 1 层**；顶层全部非空字段为 AND，`anyOf` 内各分支为 OR）。

| 原子字段 | 结构 | 是否属“易变条件” | 说明 |
| :--- | :--- | :---: | :--- |
| `minElapsedDays` / `maxElapsedDays` | `number >= 0` | 是 | 已过天数区间 |
| `minPhase` / `maxPhase` | `int >= 1` | **否** | 阶段区间（唯一非易变条件） |
| `requiredRegions` / `excludedRegions` | `string[]` | 是 | 当前大区白/黑名单 |
| `requiredBucketMatches` / `excludedBucketMatches` | `Array<{ bucketKey, entryKey?, includes }>` | 是 | 账本子串匹配 |
| `metricChecks` | `Array<{ scope: "protagonist"\|"character"\|"faction"\|"module", target?, key, op: "gte"\|"gt"\|"lte"\|"lt"\|"eq"\|"neq", value }>` | 是 | 四作用域数值比较；非主角必须填 `target` |
| `moduleKvChecks` | `Array<{ moduleId, key, includes?, equals?, negate? }>` | 是 | 仅限 `kv_map` 模块 |
| `moduleListChecks` | `Array<{ moduleId, itemName, minCount?, absent? }>` | 是 | 仅限 `item_list` 模块 |
| `characterChecks` | `Array<{ name, status: LifeStatus, negate? }>` | 是 | 人物生死/在场状态 |
| `worldEntityChecks` | `Array<{ name, kind?, status?, owner?, ownerRole?: "protagonist", minCount?, absent? }>` | 是 | `!absent && status === undefined` 时默认排除终态（`destroyed/consumed/lost/archived`）；**`owner` 与 `ownerRole` 互斥** |
| `requiredDirectivesFired` / `excludedDirectivesFired` | `string[]` | 是 | **仅允许引用 `once` 或 `until_resolved` 指令** |

> **`hasVolatileCondition` 判定**：除 `minPhase` / `maxPhase` 外，只要存在上述任何字段（含非空 `anyOf` 分支）即判为易变条件；`always` 词条挂载易变条件会被 Linter 报错并由 `context-frame.ts` 降落 L2 热区。

### 3.3 `StoryDirective` 与 5 类原子 `onFireEffects`

| 字段 | 类型 / 枚举 | 约束 |
| :--- | :--- | :--- |
| `id` / `title` | `string` (min 1) | 唯一指令 ID / 标题 |
| `scenarioIds` | `string[]?` | 适用场景白名单：省略或 `[]` = 永久全场景共享（含未来新建场景）；非空仅对列出场景可见 |
| `kind` | `"scheduled_event" \| "stage_shift" \| "condition_rule" \| "ending" \| "custom"` | 未开天眼的灵感助手（Copilot）仅透出 `"condition_rule"` |
| `lifecycle` | `"once" \| "persistent" \| "until_resolved"` | `persistent` 不写入 `directiveStates` |
| `priority` | `number?` | 排序权重 |
| `exclusiveGroup` | `string?` | **仅 `lifecycle === "once"` 支持互斥组** |
| `condition` | `ConditionSpec` | 触发条件 |
| `resolvedCondition` | `ConditionSpec?` | `until_resolved` 自动核销条件 |
| `instruction` | `string` | 注入 Pass 0/1/2 `<story_directives>` 的指引文本 |
| `onFireEffects` | `StateEffect[]?` | **仅允许 `once` / `until_resolved`**（`persistent` 报错）；仅在首次触发回合 `layer = 0` 单点确定性结算 |

5 类 `StateEffect` 精确结构（`kind` 判别联合）：
```json
[
  { "kind": "meter", "scope": "protagonist", "meterKey": "clue", "op": "delta", "value": 1, "reason": "发现新证据" },
  { "kind": "module", "moduleId": "case_notes", "op": "set", "key": "lighthouse_log", "value": "已戒严" },
  { "kind": "phase", "phase": 2, "scriptState": "可选，仅 referenceTimeline 开启时保留" },
  { "kind": "world_entity", "entityKind": "item", "name": "铜钥匙", "owner": "{{user}}", "countDelta": 1, "consumeOnZero": true },
  { "kind": "bucket", "bucketKey": "timeline_notes", "entryKey": "day3", "value": "戒严令发布" }
]
```

---

## 四、实体、关系、开场白与初始状态 Schema

### 4.1 `WorldPackEntity`（设定词条）

| 字段 | 类型 / 枚举 | 要点 |
| :--- | :--- | :--- |
| `id` | `string` (min 1) | 唯一 ID |
| `comment` | `string` (trim, min 1) | 词条标题（`sceneChoicesByPhase` 通过此值引用） |
| `category` | `"character" \| "institution" \| "event" \| "secret" \| "scene_geo" \| "rule" \| "culture" \| "item"` | 8 类；静态→动态映射：`scene_geo↔place`, `institution↔faction`, `item↔item`, `rule↔rule` |
| `entityScope` | `"single" \| "group"` | 人物尽量一实体一行（`single`），便于墓碑与 CSE 精确追踪 |
| `minPhase` / `maxPhase` | `int >= 1` / `int >= 1 \| null` | 阶段可见范围 |
| `mvuNames` | `string[]` | **仅限 `category === "character"` 填人物状态树主键** |
| `aliases` / `keywords` | `string[]` | 别名（供规范化与 FTS 降级检索）/ 辅助检索词 |
| `shortHook` | `string?` | 15–25 字一句话钩子，用于实时生成 L2 分域活体目录 |
| `card` | `string` | 60–140 字语义摘要；**非 `always` 词条必填**（`always` 非人物允许 `""`） |
| `content` | `string` | **全部词条必填非空**；仅写永不腐烂的基因层 |
| `canonArcHints` | `Array<{ minPhase: int >= 1, note: string }>?` | 后期剧透/跨卷轨迹，按阶段解锁 |
| `activationPolicy` | `"always" \| "auto" \| "semantic"`（默认语义按需） | 常驻唯一真源 |
| `directoryVisibility` | `"auto" \| "hidden" \| "always"` | 未传时 Store 按分类默认（`secret` / `culture` 为 `"hidden"`） |
| `region` | `string \| null \| undefined` | 所属大区或 `"通用"` |
| `attachedLocations` | `string[]?` | 驻地列表（`auto` 词条确定性联动） |
| `triggers` | `ConditionSpec \| null \| undefined` | 硬防剧透门控条件 |
| `priority` | `number` | 越高越靠前（`listEntities()` 与 `renderConstantLore()` 均按 `priority DESC, id ASC`） |
| `physiologyAnchor` | `string \| null \| undefined` | 可选外貌/生理锚点 |
| `scenarioIds` | `string[]?` | 适用场景白名单：省略或 `[]` = 永久全场景共享（含未来新建场景）；非空仅对列出场景可见 |

### 4.2 `WorldPackRelation`（关系边）

- `id`、`fromName`、`toName`、`relationType`、`description`、`minPhase` (`int >= 1`)、`autoPull?: boolean`（为 `true` 时 1-hop 确定性自动跟进）、`scenarioIds?: string[]`（同实体可见性规则）。
- `fromName` / `toName` 允许填写 `{{user}}` 或 `{{protagonist}}`。

### 4.3 `WorldPackScenario` 与 `WorldPackOpening`

v0.17.0 起每个开局场景（`WorldPackScenario`）持有完整独立的 `initialState`（`world / protagonist / characters / worldEntities / modules / openLoops / tombstones / historyDeviations / epistemicFacts`），旧 `WorldPackOpening.initialStateOverrides` 已彻底移除。

```json
{
  "scenarios": [
    {
      "id": "scenario_default",
      "title": "默认开局",
      "description": "可选简介",
      "initialState": { "world": { "phase": 1, "...": "完整 LiveWorldState" } }
    }
  ],
  "openings": [
    {
      "id": "opening_alt",
      "scenarioId": "scenario_default",
      "title": "雾夜码头",
      "description": "可选简介",
      "content": "正文（非空，支持 {{user}} / {{protagonist}}）",
      "initialLocation": "旧港区·雾灯码头",
      "initialWeather": "大雾微雨"
    }
  ]
}
```

> 约束：`scenarioId` 必填且必须指向已存在场景；每个场景至少保留 1 条开场白（删除或跨场景 `PUT` 移走最后 1 条返回 `400 LAST_OPENING_IN_SCENARIO_PROTECTED`）；`scenarios` 初始 `phase` 须在 `1..20`（当 `capabilities.storyPhases: true` 且 `meta.phaseNames` 非空时须已在其中声明）；场景可见性由实体 / 关系 / `storyDirectives` 的 `scenarioIds` 控制（省略或 `[]` = 永久全场景共享，非空仅限列出场景；严禁将用户手动全选压缩为 `[]`）；建档、`switchOpening`、`/simulate` 与预览统一由 `resolveScenarioOpeningState` 组装。

### 4.4 `LiveWorldState` 核心枚举速查

- **人物生死 `LifeStatus`**：`"未登场" | "活跃" | "外放退场" | "已故"`
- **人物分层 `tier`**：`"core" | "vip" | "promoted" | "minor"`
- **CSE 可见性 `visibility`**：`"private" | "observable" | "expressed"`
- **动态世界实体 `WorldEntityKind`**：`"place" | "faction" | "item" | "rule"`；主键 `${kind}:${canonicalName}`
- **动态世界实体 `WorldEntityStatus`**：`"active" | "destroyed" | "consumed" | "lost" | "sealed" | "archived"`
- **伏笔 `OpenLoopKind`**：`"promise" | "appointment" | "clue" | "threat" | "secret_code" | "task"`
- **伏笔 `OpenLoopStatus`**：`"open" | "progressed" | "resolved" | "broken" | "abandoned"`
- **伏笔张力 `OpenLoopTensionStage`**：`"dormant" | "hinted" | "cracking" | "imminent"`
- **信息差 `EpistemicFact.visibility`**：`"private" | "local" | "public"`（误解 `misconceptions[].source`: `"hearsay" | "rumor" | "inferred"`）

---

## 五、`PresetDocument v1` 与 `TextTransformRule` 规范

### 5.1 预设结构与通用/专属分离约束

```json
{
  "format": "dreamforge.preset",
  "schemaVersion": 1,
  "name": "冷硬调查示例预设",
  "description": "通用悬疑叙事示例",
  "sourceFormat": "dreamforge",
  "spec": {
    "targetMinChars": 1200,
    "targetMaxChars": 2200,
    "narrativeCadence": "novel",
    "injectCadencePrompt": true,
    "actionRepeatBlacklist": ["深吸一口气", "眸色一沉"]
  },
  "modules": [
    {
      "id": "mod_voice",
      "name": "叙事基调",
      "group": "文风与体裁",
      "kind": "toggle",
      "enabled": true,
      "slot": "before_history",
      "syncToDirector": true,
      "order": 10,
      "content": "为{{user}}保持克制、重视感官细节的叙事笔调，每回合篇幅控制在{{length_range_text}}。"
    }
  ]
}
```

**关键约束与保护错误码**：
- **通用预设**（无 `ownerWorldPackId`）：通用池内名称严格唯一（trim + 忽略大小写），重复返回 `400 PRESET_NAME_DUPLICATE`；默认通用预设（初始 `dreamforge-native`）不可删除（`400 DEFAULT_PRESET_PROTECTED`）。
- **作品专属预设**（带 `ownerWorldPackId`）：每部作品最多 1 套（重复 `409 EXCLUSIVE_PRESET_EXISTS`），禁止改名（`400 EXCLUSIVE_PRESET_RENAME_FORBIDDEN`，名称强制等于所属作品 `title`），不可设为全局默认。
- 删预设若仍有存档引用 → `409 PRESET_IN_USE`（需 `?force=true`）；删最后 1 条模块 → `400 LAST_MODULE_PROTECTED`。
- `spec`：`targetMinChars` 范围 `50..50000`；`targetMaxChars` 范围 `50..100000` 且 `>= targetMinChars`；`cadencePrompts.{novel, dialogue}` 单段 ≤4000 字。

### 5.2 七维槽位（`PresetSlot`）与宏白名单

| `slot` | 注入区 / 包裹标签 | 允许随机宏 | 允许 `syncToDirector` |
| :--- | :--- | :---: | :---: |
| `system_top` | Pass 2 `L0_cold` / `<system_top_preset>` | **严禁** | 是 |
| `before_history` | Pass 2 `L0_cold` / `<narrative_spec_and_style>` | **严禁** | 是 |
| `after_history` | Pass 2 `L2_hot` / `<hot_perturbations>` | 允许 | 是 |
| `post_action` | Pass 2 玩家行动后 / `<pre_write_checklist>` | 允许 | 是 |
| `director` | Pass 1 深谋导演专属 | — | **否（400）** |
| `options` | Pass 3 行动建议（`<options_guidance>` 上限 3000 字） | — | **否（400）** |
| `critic` | 成文质检终审 | — | **否（400）** |

- **全槽位宏**：`{{user}}`、`{{protagonist}}`、`{{target_min_chars}}`、`{{target_max_chars}}`、`{{length_range_text}}`、`{{action_repeat_blacklist}}`（空时展开为 `（未额外限定）`）。
- **仅热区槽位宏（`after_history` / `post_action`）**：`{{roll:1dN}}`（`N >= 2`）、`{{random::选项A::选项B::...}}`。

### 5.3 `TextTransformRule` 三作用域与展示组件

字段：`id`, `name`, `enabled`, `scope`（`"on_store" | "for_prompt" | "for_display"`）, `pattern`（JS 正则）, `flags?`, `replacement?`, `component?`, `componentConfig?: { titleTemplate?, subtitleTemplate?, speakerTemplate?, bodyTemplate?, htmlTemplate?, markdownFallback? }`, `order?`, `source?: "global" | "preset" | "worldpack"`。

- **四层合并**：12 条不可变 `SYSTEM_BUILTIN_CLEANUP_RULES` 永远前置生效（严禁覆盖或禁用）；用户可写层按 `global` → `preset` → `worldpack` 叠加，同 `id` 后者覆盖前者，最终按 `order ASC` 排列。
- **7 种 `for_display` 组件**：`scene_banner`、`system_callout`、`info_card`、`chat_bubble`、`letter`、`collapsible`、`sandbox_html`。
- **6 条官方组件模板 ID**（`TEXT_RULE_COMPONENT_TEMPLATES`）：`global_prompt_hide_ornament`（`for_prompt`）、`global_display_ornament_tag`、`global_display_letter_tag`、`global_display_chat_tag`、`global_display_info_card_tag`、`global_display_collapsible_tag`。

---

## 六、`{{user}}` / `{{protagonist}}` 占位符生效矩阵

单一真源：[`protagonist-placeholders.ts`](../../../src/shared/protagonist-placeholders.ts)（大小写不敏感、花括号内允许空白）。

- **自动展开处**：`defaultProtagonistProfile`（建档冻结进 `<protagonist_persona>`）、预设模块文本（`interpolatePresetText`）、第 0 回开场白与切开场白正文、常驻词条与详/摘要卡、活体目录（含 `/simulate`）、`relations` 端点与 `auto_pull`（仅读取展开，不改数据库原行）、`ConditionSpec` 与 `StateEffect` 摘要/求值、`StoryDirective` / `CustomModuleDef` 运行时渲染、Pass 3 场记提示词、前端预览。
- **特别注意**：在 `ConditionSpec.worldEntityChecks` 里匹配主角名时，**应使用 `ownerRole: "protagonist"`**，不要写死默认名，且不要与字面 `owner` 同时出现。

---

## 七、26 项 `WorldPackLinter` 体检规则完整速查表

规则总数与 [`worldpack-linter.ts`](../../../src/shared/worldpack-linter.ts) 的 `WORLDPACK_LINT_RULE_CODES` 严格一致：

| # | 规则码（`code`） | 级别 | 触发条件 | 修复方式 |
| :-: | :--- | :---: | :--- | :--- |
| 1 | `EMPTY_ENTITY_TEXT` | `error` | 词条缺少 `content`，或非 `always` 词条缺少 `card` | 补齐 `content`；非 `always` 补 60–140 字 `card` |
| 2 | `DUPLICATE_CHAR_MVU_NAME` | `error` | ≥2 个 `character` 词条声明了相同的 `mvuNames` 主键 | 保持每个角色主键唯一，别名移至 `aliases` |
| 3 | `UNKNOWN_REGION` | `error` | `meta.regions` 非空时，实体或条件引用了未注册的 `region`（且非 `"通用"`） | 在 `meta.regions` 注册对应大区，或修正拼写 |
| 4 | `DANGLING_SCENE_ENTRY` | `error` | `sceneChoicesByPhase` 的 `entries` 引用了不存在的 `entity.comment` | 改为真实词条的 `comment` 或删除悬空引用 |
| 5 | `NON_CHAR_MVU_NAMES` | `warn` | 非 `character` 词条把已知角色主键填进 `mvuNames` | 清空其 `mvuNames`，改用 `keywords` 或 `relations` |
| 6 | `DANGLING_RELATION_NAME` | `warn` | 关系边端点未出现在 `protagonistName`、初始人物表、`mvuNames`/`aliases` 且非占位符 | 补建对应人物词条或修正端点拼写 |
| 7 | `OPENING_REGION_UNMATCHED` | `warn` | 多区世界下开场白的 `initialLocation` 匹配不到任何已定义大区或别名 | 补充大区 `aliases` 或让地点包含大区名 |
| 8 | `HIDDEN_SHORT_NAME_RISK` | `info` | `hidden` 角色含 ≤2 字短名且无 `triggers` / `attachedLocations` | 补 `triggers` 或 3 字以上专属称号，防 FTS 撞车 |
| 9 | `ALWAYS_VOLATILE_CONDITION` | `error` | `activationPolicy: "always"` 词条挂载了易变条件（见 §3.2） | 改为 `"auto"` 或移除易变条件 |
| 10 | `DANGLING_METRIC_KEY` | `error` | 条件引用未定义的指标键、非主角缺 `target`、对非 `metric_map` 做数值检查或白名单外字段 | 在对应作用域声明指标/字段或修正拼写 |
| 11 | `DANGLING_MODULE_ID` | `error` | 条件引用了不存在或类型不匹配的 `customModules` ID | 补建对应 `schema` 模块或修正 `moduleId` |
| 12 | `DANGLING_DIRECTIVE_ID` | `error` | `required/excludedDirectivesFired` 引用了不存在的指令 ID | 修正前置指令 ID |
| 13 | `INVALID_DIRECTIVE_LIFECYCLE_REF` | `error` | 条件引用了 `persistent` 指令，或非 `once` 指令设置了 `exclusiveGroup` | 前置引用与 `exclusiveGroup` 仅用于 `once`（前置也允许 `until_resolved`） |
| 14 | `DIRECTIVE_CYCLE` | `error` | 指令间存在前置条件循环依赖（DFS 检出） | 切断环路依赖 |
| 15 | `DUPLICATE_ID` | `error` | 指标/账本/模块/指令/实体中存在空 ID 或重复 ID | 填唯一非空标识 |
| 16 | `INVALID_MODULE_WRITE_POLICY` | `error` | `kv_map` 配置了 `increase_only`，或字段 `min > max` | 改用 `full`/`readonly` 并保证 `min <= max` |
| 17 | `INVALID_METER_TURN_LIMIT` | `error` | `maxIncreasePerTurn` / `maxDecreasePerTurn` 非有限数字或 `< 0` | 填 `>= 0` 的有限数字或删除/置 `null` |
| 18 | `CAPABILITY_CONFIG_MISMATCH` | `warn` | 配了大区/指标/指令但对应开关未开、同时开启 `item` 与 `item_list` | 开启对应开关或统一道具存储处 |
| 19 | `TOO_MANY_ALWAYS_ON_MODULES` | `warn` | 无 `activeWhen` 且 `showInPrompt !== false` 的常驻模块 `> 4` 个 | 为次要模块加 `activeWhen` 或设 `showInPrompt: false` |
| 20 | `EFFECT_FORBIDDEN_ON_PERSISTENT` | `error` | `persistent` 指令挂载了 `onFireEffects` | 移走 `onFireEffects` 或改为 `once`/`until_resolved` |
| 21 | `EFFECT_DANGLING_REF` | `error`/`warn` | 效果引用了未声明指标/模块/阶段/账本/不兼容 `op`/缺 `value`/同时写 `count` 与 `countDelta`（`error`）；未找到静态人物/势力/物主（`warn`） | 按报错逐项补声明、统一 `op` 或消除字段冲突 |
| 22 | `EFFECT_CAPABILITY_DISABLED` | `warn` | 效果操作的目标能力开关未开启（运行时将被裁剪跳过） | 开启对应 `capabilities` 开关或删掉无效效果 |
| 23 | `UNREACHABLE_AUTO_ENTITY` | `warn` | `activationPolicy: "auto"` 既无 `attachedLocations` 也无 `triggers` | 补关联地点/条件，或改设为 `"semantic"` |
| 24 | `UNKNOWN_SCENARIO_REF` | `error` | 开场白 `scenarioId` 或实体/关系/剧情指令 `scenarioIds` 指向不存在的开局场景 | 修正场景 ID 或在 `scenarios[]` 补建场景 |
| 25 | `SCENARIO_WITHOUT_OPENING` | `error` | 某个 `WorldPackScenario` 名下没有任何开场白 | 为该场景补建至少 1 条开场白 |
| 26 | `SCENARIO_STATE_INVALID` | `error` | 场景初始 `phase` 非 1..20，或 `storyPhases: true` 且 `phaseNames` 非空时未在其中声明，或引用了未注册大区 | 修正场景初始 `phase` / 大区或补声明 |

> v0.17 起 `DUPLICATE_CHAR_MVU_NAME` / `DANGLING_RELATION_NAME` / `DIRECTIVE_CYCLE` 亦按场景可见资产逐场景校验；开场白多区匹配 `OPENING_REGION_UNMATCHED` 以所属场景 `initialState.world.location` 作为回退地点。

---

## 八、创作工坊 HTTP API 与 Agent 自动化验收流

默认地址 `http://127.0.0.1:3789`。若服务端设置了 `DF_ACCESS_TOKEN`，所有非鉴权请求需携带请求头 `Authorization: Bearer <DF_ACCESS_TOKEN>`（浏览器端使用 `/api/auth/session` 的 `HttpOnly` Cookie）。

### 8.1 高频创作工坊 REST API 速查

| 领域 | 方法与路径 | 用途 / 关键契约 |
| :--- | :--- | :--- |
| **世界包读写** | `GET /api/worldpacks`、`GET /api/worldpacks/templates`、`POST /api/worldpacks`、`GET /api/worldpacks/:id`、`DELETE /api/worldpacks/:id` | 列表（含 `tagsExplicit`）、5 套模板、创建、详情、删除（返回 `deleted: boolean`） |
| **JSON v1 导入导出** | `GET /api/worldpacks/:id/export-json`、`POST /api/worldpacks/import-json` | 无损导出/导入 `version: 1` + `scenarios[]` + `scenarioIds`（含可选 `bundledPreset`；严格拒收开发期格式，返回 400；导入做 Zod + 26 项 lint） |
| **元信息与开局场景** | `PATCH /api/worldpacks/:id/meta`、`GET/POST /api/worldpacks/:id/scenarios`、`PUT .../scenarios/reorder`、`PATCH/DELETE /api/worldpacks/:id/scenarios/:scenarioId`、`POST .../scenarios/:scenarioId/clone`、`GET .../scenarios/:scenarioId/initial-state` | 场景 CRUD / 排序 / 复制（原子绑定 `firstOpening`）；`PATCH` 用 `initialStatePatch`（与 `initialState` 互斥）并支持 `null`/`""` 删键；旧 `PATCH /initial-state` 已移除 |
| **词条/关系/开场白** | `/api/worldpacks/:id/{entities,relations,openings}`（`GET`/`POST`/`PUT /:itemId`/`DELETE /:itemId`）＋ `PUT .../entities/reorder`、`PUT .../openings/reorder` | 完整 CRUD 与保序事务重排；开场白必填 `scenarioId`；每场景最后 1 条开场白受 `400 LAST_OPENING_IN_SCENARIO_PROTECTED` 保护；词条/关系/剧情指令支持可选 `scenarioIds` |
| **体检与 0 费试演** | `GET /api/worldpacks/:id/lint`、`POST /api/worldpacks/:id/lint`、`POST /api/worldpacks/:id/simulate` | `POST /lint` 传 `{ meta?, entity?, opening?, relation? }` 做无副作用预检并返回 **`report` 与 `blockingErrors`**（仅含相对基线新增 `error` 或命中当前修改对象的 `error`）；`POST /simulate` 传 `{ draftMeta?, baseSaveId?, scenarioId?, openingId?, overrides? }`（`baseSaveId` 必须同作品且强制继承原存档场景，冲突返回 `400 SIMULATE_BASE_SAVE_SCENARIO_MISMATCH`；省略场景取首场景）零模型调用实时模拟激活结果 |
| **写作预设** | `GET /api/presets`、`POST /api/presets`、`POST /api/presets/import`、`GET /api/presets/:id/export`、`PATCH /api/presets/:id`、`DELETE /api/presets/:id`、`PUT /api/presets/:id/default`、`GET /api/presets/:id/preview`、`POST /api/presets/:id/modules/{reorder,copy-from}`、`POST /api/presets/:id/sync-builtin-modules` | `GET /api/presets` 为纯只读；`PATCH` 支持原子批量草稿（`name/description/textRules/spec/moduleStates/orderedModuleIds`） |
| **系统与面具** | `GET /api/health`、`GET/PATCH /api/settings`、`POST /api/settings/test-models`、`GET/POST/PUT/DELETE /api/personas`、`GET/POST/DELETE /api/assets/:scope` | `test-models` 支持 `draftModels` 无副作用探测 |
| **应用插件** | `GET /api/plugins`、`POST /api/plugins/rescan`、`POST /api/plugins/host/restart`、`POST /api/plugins/:pluginId/{enable,disable,reload,actions/:actionName}`、`PUT /api/plugins/:pluginId/settings` | 静态检查用 CLI：`pnpm run plugin:check plugins/<id>` |

### 8.2 Agent 生成资产的推荐 4 步闭环

1. **规划与拆解**：依据题材选定 1 套模板与最小必要的 `capabilities`（能不开就不开）；人物严格一实体一行、静动剥离、`always` 禁易变条件。
2. **产出合规产物**：按本规范生成 `worldpack.json`（`format: "dreamforge.worldpack"`, `version: 1`, `scenarios[]`）及可选 `PresetDocument v1` JSON。
3. **体检与导入**：调用 `POST /api/worldpacks/import-json`（或先 `POST /api/worldpacks/:id/lint`）；确认 **`report.ok === true` 且 `error = 0`**，并逐项核验 `warn`。若改动的是磁盘世界包，可额外跑 `pnpm run lint:worldpack`。
4. **0 费试演验收**：调用 `POST /api/worldpacks/:id/simulate` 分别覆盖初始态、跨区切换、高阶段/指标阈值等关键场景，核对活体目录、`entities` 激活列表、`customModules` 与 `storyDirectives` 状态符合预期。

### 8.3 CLI 与 Stdio MCP 快捷接入

仓库内置基于 HTTP API 与离线纯函数的薄适配层（零直连 SQLite、不暴露删档或写 API Key 能力）：

- **本地 CLI（`pnpm run df`）**：适合人类与 Coding Agent 在命令行直接校验、导入、增量更新、试演与生成插件脚手架：

```bash
pnpm run df -- health
pnpm run df -- wp validate ./worldpack.json
pnpm run df -- wp import ./worldpack.json --json
pnpm run df -- wp lint <worldPackId>
pnpm run df -- wp scenarios <worldPackId>
pnpm run df -- wp simulate <worldPackId> --scenario scenario_default --opening opening_1 --phase 2 --region 旧港区
pnpm run df -- preset validate ./preset.json
pnpm run df -- plugin scaffold my-plugin --name "示例插件" --mode fullstack
pnpm run df -- plugin check plugins/my-plugin
```

> 若服务端开启了 `DF_ACCESS_TOKEN` 或监听在其他地址，可传 `--url` / `--token` 或设置环境变量 `DF_API_URL` / `DF_ACCESS_TOKEN`。

- **零依赖 Stdio MCP Server（`pnpm run mcp`）**：暴露 17 个高内聚创作工坊工具（含 `df_worldpack_scenarios` 场景管理），支持标准 MCP 客户端（如 Claude Desktop / IDE Agent）挂载：

```json
{
  "mcpServers": {
    "dreamforge-studio": {
      "command": "pnpm",
      "args": ["--dir", "<造梦工坊仓库绝对路径>", "run", "--silent", "mcp"],
      "env": {
        "DF_API_URL": "http://127.0.0.1:3789",
        "DF_ACCESS_TOKEN": ""
      }
    }
  }
}
```

---

## 关联指南

- [造梦工坊设定集创作总纲与标准流程.md](./造梦工坊设定集创作总纲与标准流程.md) — 总体创作架构、阶段 0–5 交付契约与来源路径
- [世界观白皮书编写与审阅规范.md](./世界观白皮书编写与审阅规范.md) — 阶段 3→4 标准交接包与 0–9 检查维度
- [设定集质量验证与实测规范.md](./设定集质量验证与实测规范.md) — 阶段 4→5 三层验收与隔离真模型实测规范
- [原创设定集创作方法论与范式指南.md](./原创设定集创作方法论与范式指南.md) — 面向创作者与 Agent 的三类创作路线、五层构建法、正反例与问题归因
- [造梦工坊产品与创作手册.md](../product/造梦工坊产品与创作手册.md) — 面向人类创作者与玩家的产品全景与控场说明
- [自定义UI面板SDK开发指南.md](../extensions/自定义UI面板SDK开发指南.md) — `uiExtensions` 沙盒微件与 `DreamForgeUI` SDK
- [应用插件开发指南.md](../extensions/应用插件开发指南.md) — `plugins/<id>/` 全栈应用插件与 `dreamforge-plugin.d.ts`
- [ST资产迁移与造梦工坊格式转换指南.md](../product/ST资产迁移与造梦工坊格式转换指南.md) — 外部资产提纯与格式转换
- [CONTEXT_AND_WORLDPACK_CONTRACT.md](../../design/CONTEXT_AND_WORLDPACK_CONTRACT.md) — 6 条上下文数学不变量与工程最高契约（SSOT）
