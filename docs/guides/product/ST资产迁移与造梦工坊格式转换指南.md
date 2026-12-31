# SillyTavern 资产迁移与造梦工坊格式转换指南

> **文档定位**：面向人类创作者及配备 `st-workshop` / `dreamforge-st-migrate` 技能的 AI Agent，速查如何将 SillyTavern 的**角色卡、世界书、MVU 变量、对话预设、正则脚本与内嵌前端 UI**，干净重构为造梦工坊（DreamForge）原生格式。本指南对应 [造梦工坊设定集创作总纲与标准流程.md](../creation/造梦工坊设定集创作总纲与标准流程.md) 三来源路径中的**旧资产重制/迁移分支**；若需先做旧卡六维审计与保留/提纯/补全/舍弃取舍决策，请先阅读 [已有角色卡与世界书重制方法论.md](../creation/已有角色卡与世界书重制方法论.md)（本文负责 ST 字段级格式转换细则）。
> **核心原则**：**“取其创作资产，舍其单 Pass 胶水”**——造梦工坊由 Pass 0–3 多段管线 + SQLite Event Sourcing 接管状态、记忆与流式正文，迁移时切忌把 ST 里为了绕过单 Pass 缺陷写的补丁原样搬运。
> **适用基线**：`DreamForge v1.0.0`（`WorldPack v1` / `PresetDocument v1` / `Save v1`，支持 JSON 导入导出格式 `version: 1`）。

---

## 一、全局概念对应总表（ST → 造梦工坊）

| SillyTavern 资产 | 造梦工坊对应模块 | 转换核心动作 |
| :--- | :--- | :--- |
| **角色卡主体**（`description` / `first_mes` / `alternate_greetings`） | `WorldPackMeta`（`protagonistMode` + `defaultProtagonistProfile` + `description`）+ `openings` 表 + 核心常驻词条 | 拆离故事总纲与人物静态基因；清空 `mes_example`；保留或转为一等动态占位符 `{{user}}` / `{{protagonist}}`（v0.15 全链路 7 入口贯通，严禁硬编码主角名或引入 `{{companion}}`）。 |
| **世界书蓝灯**（`constant: true`） | `activationPolicy: 'always'` 词条（`WorldPackEntity`） | **仅保留**世界公理/红线、核心规则、非主角核心底卡、核心大本营/舞台总览；删除一切 `[mvu_update]`/`[initvar]`/`@@preprocessing` 蓝灯！`always` 词条严禁挂载易变条件。 |
| **世界书绿灯**（关键词触发） | `entities`（`auto` / `semantic`）+ `entity_relations` | **拆散多人群像合辑为一实体一行**；静动剥离后期剧透至 `canonArcHints`；提取关系边与 `card`（60–140 字语义简卡）。 |
| **MVU / MVU Zod 变量系统** | `WorldPackCapabilities`（7 项正交开关）+ `initialState` + 三作用域指标 / `customModules` / `worldEntities` / `buckets` / `ConditionSpec` + `StoryDirective` | 改为声明式状态与条件指令，彻底删除好感数值、碎银、XML 输出规则与手写 JSONPatch 提示词。 |
| **对话预设**（Mirror / Ariadne 等 JSON） | `PresetDocument v1`（`data/presets/*.preset.json`） | 剥离 `setvar/getvar` 宏、JS 脚本与单 Pass 外壳，分流至单一真源 `NarrativeSpec` + 七槽（`system_top` / `before_history` / `after_history` / `post_action` / `director` / `options` / `critic`）；**严禁硬编码具体作品人名**。 |
| **正则脚本**（`regex_scripts`） | 三作用域文本管线（`on_store` / `for_prompt` / `for_display`） | 淘汰隐藏 `<Thoughtchain>/<UpdateVariable>` 的旧正则（引擎已有 12 条不可变内置清理规则 `SYSTEM_BUILTIN_CLEANUP_RULES`）；保留标签净化与富文本组件美化规则。 |
| **内嵌脚本 / HTML 状态栏 / 手机界面** | 90% 转 `uiConfig`（3 套主题+术语+原生沙盘）；10% 转 `uiExtensions` 沙盒微件（需跨回合通用能力时用 `v0.16` 应用插件） | 普通状态栏直接删代码、由引擎右侧沙盘自动渲染；强交互作品内面板迁入 `DreamForgeUI` 沙盒微件，跨作品/服务端重逻辑（生图、语音、独立外部服务）改用 [应用插件开发指南](../extensions/应用插件开发指南.md)。 |

---

## 二、六类资产转换实操指南

### 1. 角色卡主体 → `WorldPackMeta`、`always` 词条与 `openings`

* **拆解静态真源（v0.10+ 统一词条化 & v0.15 主角解耦）**：
  * **作品简介**：简短介绍放 `meta.description`（≤2000 字，仅用于书架与工坊展示，不发给 AI）；
  * **主角默认档案**：配置 `meta.protagonistMode`（`'fixed' | 'customizable'`）与 `meta.defaultProtagonistProfile`（≤8000 字，支持 `{{user}}`）；**不要**再在词条中手建 `ent_core_protagonist` 重复塞入主角；
  * **世界公理 / 沙盒规则 / 脑内系统规范 / 核心同伴静底卡**：全部拆分为 `activationPolicy: 'always'` 的独立 `WorldPackEntity`（`category: 'rule' | 'character' | 'scene_geo' | ...`，`content` 非空；非人物 `always` 词条允许 `card: ''`）；
  * **开头格式化提醒**：如有硬性格式约束（如系统方括号），放进 presets 的 `before_history` / `post_action` 模块或常驻 `rule` 词条。
  * **开场白与多开局**：按时期/平行起点拆分为 `scenarios[]`（各持完整独立 `initialState`），`first_mes` + `alternate_greetings` → `openings[]`（绑 `scenarioId`，剥离 `<StatusPlaceHolderImpl/>` 等 ST 占位符，补充 `initialLocation`、`initialWeather`；特定时期的词条/关系/指令标 `scenarioIds`）。
* **断舍离**：ST 的 `mes_example`、`post_history_instructions`、`system_prompt` 中的破限/防截断壳全部丢弃；已淘汰的旧 `meta` 静态长文本字段（`storyFramework / sandboxRules / protagonistProfile / companionProfile / systemRules / styleFingerprint / subtitle / genre`）已彻底移除，勿再写入。

### 2. 世界书 → 实体图谱与三层激活（`entities` + `entity_relations`）

按四步重构即可（历史作品专用导入器已于 v0.8 移除，请直接用 `POST /api/worldpacks`、五套 `worldpack-templates.ts` 开局模板、`POST /api/worldpacks/import-json`（`version: 1`）或世界百科工坊录入）：

1. **先做减法（直接丢弃以下 ST 世界书条目）**：
   * `[initvar]`、`[mvu_update]`、`变量当前状态`、`变量输出格式`（已由 Event Sourcing 与 Pass 3 接管）；
   * `@@preprocessing` 滑窗脚本条目（已由 Pass 0 引擎原生接管）；
   * 全局性文风条目（移交给 `PresetDocument v1` 的七槽模块与 `NarrativeSpec`）。
2. **一实体一行 ＋ 静动剥离**：
   * 把 ST 里常见的“XX家族全员 / XX势力群像”拆成**单人独立实体**（`entityScope: 'single'`），让在场打分、死亡墓碑静默与 CSE 演变精准到个人；
   * 实体 `content` **只保留永不腐烂的基因层**（出身、外貌神韵、生理锚点 `physiologyAnchor`、性格因果链、说话腔调）；开局初始身份/官阶放对应 `Scenario.initialState.characters`；原著后期剧透或跨卷轨迹剥离进 `canonArcHints: [{ minPhase, note }]`。
3. **归入三层激活策略与分域活体目录**：
   * **`always`（常驻锚点 · 永驻 L0）**：世界公理/红线规则、核心非主角同伴静底卡、核心大本营/常驻舞台；**严禁挂载易变条件**（Linter `ALWAYS_VOLATILE_CONDITION` 会直接拦截报错）；
   * **`auto`（图谱/条件联动）**：填写 `region`（所属大区）、`attachedLocations`（驻地）与 `ConditionSpec` 声明式条件；同时把人物间的血缘/师门/敌对/贴身主仆抽进 `entity_relations` 表（强绑定可标 `autoPull: true`，关系端名支持 `{{user}}`）；
   * **`semantic`（语义精排）**：其余角色/地点/物品/制度/事件/秘辛，写好 **`shortHook`（15–25 字一句话钩子，由引擎与 `LiveWorldState` 实时合并编纂进 L2《当前大区分域活体目录》，自动同步状态、剔除亡者、无需再手工维护蓝灯总索引！）** 与 **`card`（60–140 字语义摘要 + 跨卷别名/尊号）**；若条目属隐藏反派/后期剧透秘辛，设 `directoryVisibility: 'hidden'` 阻止其进入活体目录；原 ST `key` 仅保留核心专名作为 `aliases` 供 FTS5 降级检索。
   * **原 ST 中的“蓝灯总索引条目”**：无需照搬原文本，直接把其中的角色/地点/物品简述拆回各自实体的 `shortHook` 与 `region`，由引擎在 L2 热区实时同步生成单一真源活体目录。
4. **原著小说原文（如有）**：仅作离线制卡考据原料，或通过 `pnpm run build:canon` 编译为可选只读 `*.canon.sqlite` 供人类右侧栏手动查字典，**严禁配置进运行时自动 RAG**。

### 3. MVU / MVU Zod 变量 → 7 项正交能力、通用状态容器与条件指令

先按需要勾选 `WorldPackMeta.capabilities` 的 7 项正交开关（缺省全关、未启用 0 字污染）：
`referenceTimeline` / `storyPhases` / `calendarAging` / `regions` / `worldEntities.{enabled,kinds}` / `entityMetrics.{protagonist,character,faction}` / `directives`。

* **状态与规则直接映射**：
  * **时间、历法与年龄** → 开启 `calendarAging` 并配置 `calendarConfig`（年天数、基准实龄、驻颜规则、后辈锚点）；
  * **跨区舞台** → 开启 `regions` 并配置 `regions[]` 与初始 `initialState.world.region`；
  * **三作用域数值指标** → 开启 `entityMetrics` 对应开关，声明 `meters[]`（主角）、`characterMetrics[]`（人物）与 `factionMetrics[]`（势力），支持 `allowChroniclerDecrease: false` 防扣减、单轮限幅 `maxIncreasePerTurn / maxDecreasePerTurn` 与 `explicitSkills[]` 显式扣费技能（技能仅绑定主角作用域 `meta.meters`）；
  * **具名世界对象（地点/势力/道具/规则）** → 开启 `worldEntities`（勾选对应 `place / faction / item / rule`）并在 `initialState.worldEntities` 初始化；
  * **模组专用数据结构** → `customModules[]` 仅选 3 种扁平原子容器：`kv_map`（键值）、`metric_map`（数值）、`item_list`（条目列表），支持 `activeWhen` 与 `showInPrompt`；
  * **既定大事件 / 条件触发规则 / 阶段切换 / 结局** → 开启 `directives` 并声明 `storyDirectives[]`（`once + exclusiveGroup`、`until_resolved + resolvedCondition`、`persistent`），`once / until_resolved` 可挂最多 5 类原子 `onFireEffects`；
  * **原著对照 / 宏观账本** → 仅在需要时配置 `buckets[]`（如原著分水岭或轻量附注）；
  * **世界观硬红线** → 拆分为 `activationPolicy: 'always'` 且 `category: 'rule'` 的实体词条（护栏精修会同源提取当回准入的 `always + rule` 词条作为红线参考）。
* **建议断舍离的常见旧变量**：
  * 冷冰冰的单一“好感度数值”（造梦工坊已有原生 **CSE 三层 + 单向态度演变史 `directedStances`**，活人感强得多；确实需要数值才用 `characterMetrics`）；
  * 琐碎的碎银零钱或纯展示用的衍生拼接字符串字段；
  * 废弃的 `lists[]` / `scheduledEvents[]`（已统一收编至 `customModules` / `worldEntities` / `storyDirectives` + `openLoops.triggerAfterDay`）。

### 4. 对话预设（ST Preset JSON） → 原生七槽写作预设（`PresetDocument v1`）

ST 预设中真正值钱的是**文风滤镜、去油腻校准卡、人物本心洞察、结尾留白与戏剧张力原则**；其余 60%+ 都是单 Pass 外壳与宏脚本：

1. **直接丢弃的 ST 预设条目**：
   * 装饰分隔栏（`╭──...──╮`）、`变量初始化`、`汇总注入`、`setvar/getvar/addvar` 宏脚本、内嵌 5MB JS 杂项脚本、`<UpdateVariable>`/`<mirror_options>` 格式模板、`防截断`、`落笔成真`、`破限越狱壳`。
2. **清理与动态化**：
   * 完整剥离 `{{setvar::k::v}}`、`{{getvar::k}}`、`{{//注释}}` 等 ST 专属宏；
   * **严禁把 `{{user}}` 静态写死为某张卡的主角名**！保留 `{{user}}` 或 `{{protagonist}}` 动态占位符（严禁残存 `{{companion}}`）；
   * 若原预设里混入了具体作品的专属补丁（如某朝代/具体人名/具体势力），**请剥离回该作品的 `always` 词条**，保持预设 100% 跨卡通用（也可绑可选 `ownerWorldPackId` 作为作品专属预设）。
3. **归位单一真源规格与七维槽位（`schemaVersion: 1`）**：
   * **单一真源 `spec`（`NarrativeSpec`）**：承接 `targetMinChars`、可选 `targetMaxChars`、`narrativeCadence`（`'novel' | 'dialogue'`）、可选 `cadencePrompts`、`injectCadencePrompt` 与 `actionRepeatBlacklist`；人称视角、镜头重心、主角行动边界、玩家输入承接与行动选项 5 风格作为可编辑 `radioGroup` 模块（均支持全关）；
   * **`system_top`（L0 极冷系统最顶，`<system_top_preset>`）**：核心创作定位与最高基调（**严禁**展开随机宏）；
   * **`before_history`（L0 极冷规则，`<narrative_spec_and_style>`）**：基础叙事协议、主文风与体裁、叙事节奏与氛围、戏剧控制与人物准则（**严禁**展开随机宏）；
   * **`after_history`（L2 输入前热区，`<hot_perturbations>`）**：仅放含 `{{roll:...}}` / `{{random::...}}` 的动态戏剧熵源；
   * **`post_action`（L2 输入后临笔锚定区，`<pre_write_checklist>`）**：去 AI 味校准卡、可编辑 `{{length_range_text}}` 篇幅模块、结尾交互落点与所见即所得落笔自检；
   * **`director` / `options` / `critic`（独立流水线槽）**：分别发给 Pass 1 深谋导演、Pass 3 行动建议与成文终审；主笔四槽模块皆可按需标记 `syncToDirector: true`。

> **实操提示**：主程序仅支持原生 `PresetDocument v1` JSON；请将提纯后的 JSON 通过预设工坊「导入 JSON」（`POST /api/presets/import`）严格校验导入，并可使用「缝合模块」（`copy-from`）跨预设按需挑选单个模块复用。

### 5. 正则脚本（`regex_scripts`） → 三作用域文本管线

拿到原卡的正则列表后，逐条归类为 3 档：

1. **直接删除（约占 50%）**：用于隐藏 `<Thoughtchain>`、`<UpdateVariable>`、`<StatusPlaceHolderImpl/>`、`<mirror_options>` 的正则（Multi-Pass 与 `SYSTEM_BUILTIN_CLEANUP_RULES` 已从源头消灭）。
2. **迁入 `on_store` / `for_prompt`（清洗与对 AI 隐藏）**：
   * 剥离模型偶发吐出的冗余尾注或残留标签 → `on_store`；
   * 仅给玩家看、但不想让下一轮 AI 看到以免复读的装饰/手打面板（如 `<df-ornament>`，可一键导入 `TEXT_RULE_COMPONENT_TEMPLATES`）→ `for_prompt`。
3. **迁入 `for_display`（前端富文本美化）**：
   * 时间地点定场条、系统 `【】` 提示、信息卡、聊天气泡、信件、折叠卡等 → 优先匹配为引擎 **6 种内置语义组件**（`scene_banner` / `system_callout` / `info_card` / `chat_bubble` / `letter` / `collapsible`），流式渲染零闪烁且完美适配 3 套明暗主题（加上隔离模板 `sandbox_html` 共 7 种 `TextRuleDisplayComponent`，详见 [创作工坊资产Schema与开发规范.md](../creation/创作工坊资产Schema与开发规范.md)）；
   * 高度定制的 HTML/CSS 美化模板 → 迁入 `sandbox_html` 隔离模板渲染。

### 6. 内嵌脚本与专用前端 UI → 声明式皮肤 / 沙盒微件 / 应用插件

1. **普通状态栏（如黑金 MVU 直读折叠面板、属性栏）**：**无需迁移任何 HTML/JS 代码**！直接把字段配进能力开关、三作用域指标、`customModules` 或 `worldEntities`，并在 `uiConfig` 选择 3 套核心主题（`modern_neutral / classic_ink / cyber_terminal`）与术语词典，由右侧沙盘自动响应式渲染（且 100% 跟随线性时间线物理回滚）。
2. **强交互作品专属界面（手机微信、论坛、地图、商城、抽卡面板）**：
   * 剥离 ST 专有的 `Mvu.getMvuData` / `TavernHelper` / `triggerSlash('/send ...')` 调用；
   * 封装为 `WorldPack.uiExtensions`（挂载于 `sidebar_tab` / `action_popover` / `inline_widget` 沙盒 iframe），改调标准化 `DreamForgeUI` SDK（完整规范见 [自定义UI面板SDK开发指南](../extensions/自定义UI面板SDK开发指南.md)）：
     * 读状态：`const snap = DreamForgeUI.getSnapshot()`（同步）
     * 听更新：`DreamForgeUI.onStateChange((snap) => render(snap))`
     * 写状态/交互：`DreamForgeUI.emitStateEvents(...)`、`DreamForgeUI.stageTurnPayload(...)`、`DreamForgeUI.submitAction(...)`、`DreamForgeUI.fillInput(text)`、`DreamForgeUI.triggerSkill(...)`
3. **跨作品通用工具 / 服务端能力（立绘生图、语音播报、BGM、外置工作流）**：不要硬塞进 WorldPack 微件，改按 [应用插件开发指南](../extensions/应用插件开发指南.md) 编写独立 `plugins/<pluginId>/` 应用插件（支持 `server.mjs` + `client.mjs` + 回合附件 + 写后不可变媒体库）。

---

## 三、用 AI Agent 一键辅助转换的推荐流程

已有 `st-workshop` 技能时，直接给 Agent 如下四步指令即可高效完成任意 ST 角色卡/预设迁移：

1. **读包拆解**：提供 ST 角色卡 PNG/JSON、绑定世界书 JSON 与（可选）ST 预设 JSON，让 Agent 按本文第一、二节自动分类清单（保留 / 拆分 / 剥离 / 丢弃）；
2. **静态提纯**：重点核对四项——① 多人群像是否全部拆成 `single` 单人实体；② `content` 是否已剥离后期剧透进 `canonArcHints`；③ 是否未滥用 `always` 挂载易变条件；④ 预设中是否残留具体作品人名或脏宏；
3. **生成原生产物**：输出标准化 JSON 并经 `POST /api/worldpacks/import-json`（`version: 1`）与 `POST /api/presets/import`（`schemaVersion: 1`）导入，零侵入原 ST 资产；
4. **验收自检**：运行 `pnpm run lint:worldpack` 确认 26 项体检 **0 error**，并在造梦工坊开新存档跑 **5 轮标准检验**（开场白呈现与占位符替换、常驻核心锚点不掉线、图谱/语义激活精准、护栏 0 误报、物理回滚状态原子归零）。
