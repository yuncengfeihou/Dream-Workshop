# SillyTavern 资产迁移与造梦工坊格式转换指南

> **文档定位**：面向人类创作者及配备 `st-workshop` 技能的 AI Agent，速查如何将 SillyTavern 的**角色卡、世界书、MVU 变量、对话预设、正则脚本与内嵌前端 UI**，干净重构为造梦工坊（DreamForge）原生格式。
> **核心原则**：**“取其创作资产，舍其单 Pass 胶水”**——造梦工坊由多段管线 + SQLite 事件溯源接管状态、记忆与流式正文，迁移时切忌把 ST 里为了绕过单 Pass 缺陷写的补丁原样搬运。
> **版本注记**：标注 **`[v0.3 现行]`** 的字段当前可直接导入使用；标注 **`[v0.4 升级]`** 的字段将在 v0.4 Phase 2–4 落地，写卡/转换时可提前按此结构预留。

---

## 一、全局概念对应总表（ST → 造梦工坊）

| SillyTavern 资产 | 造梦工坊对应模块 | 转换核心动作 |
| :--- | :--- | :--- |
| **角色卡主体**（`description` / `first_mes` / `alternate_greetings`） | `WorldPackMeta` + `openings` 表 + 核心人物常驻卡 | 拆离故事总纲与人物静态基因；清空 `mes_example`；`{{user}}` 统一改为主角真名或 `{{protagonist}}`。 |
| **世界书蓝灯**（`constant: true`） | `activationPolicy: 'always'` **`[v0.4]`**（v0.3 为 `constant: true`） | **仅保留**世界公理/红线、主角团核心底卡、核心大本营/舞台总览；删除一切 `[mvu_update]`/`[initvar]`/`@@preprocessing` 蓝灯！ |
| **世界书绿灯**（关键词触发） | `entities`（`auto` / `semantic`）+ `entity_relations` | **拆散多人群像合辑为一实体一行**；静动剥离后期剧透至 `canonArcHints`；提取关系边与 `card`（80–140 字语义简卡）。 |
| **MVU / MVU Zod 变量系统** | `initialState` + `meters` / `buckets` / `lists` + `calendarConfig` + `explicitSkills` | 改为极简三原子声明式配置，删除好感数值、碎银、XML 输出规则与手写 JSONPatch 提示词。 |
| **对话预设**（Mirror / Ariadne 等 JSON） | `PresetDocument v3`（`data/presets/*.preset.json`） | 剥离 `setvar/getvar` 宏、JS 脚本与单 Pass 外壳，分流至极简字数 `spec` + 三段注入位（`before_history` / `after_history` / `post_action`）+ `thinkingCheck`；**严禁硬编码具体作品人名**。 |
| **正则脚本**（`regex_scripts`） | 三作用域文本管线 **`[v0.4]`**（`on_store` / `for_prompt` / `for_display`） | 淘汰隐藏 `<Thoughtchain>/<UpdateVariable>` 的旧正则；保留标签净化与富文本组件美化规则。 |
| **内嵌脚本 / HTML 状态栏 / 手机界面** | 90% 转 `uiConfig`（声明式皮肤+术语+组件）；10% 转 `uiExtensions` 沙盒微件 **`[v0.4]`** | 普通状态栏直接删代码、由引擎右侧沙盘自动渲染；仅手机/论坛/地图等强交互面板迁入沙盒 iframe SDK。 |

---

## 二、六类资产转换实操指南

### 1. 角色卡主体 → `WorldPackMeta` & `openings`
* **拆解静态真源**：
  * 故事背景、核心冲突、玩法边界 → `meta.storyFramework` & `meta.sandboxRules`；
  * 主角静态档案 → `meta.protagonistProfile`（及独立 `always` 实体）；核心伴侣/主角团 → `meta.companionProfile`（或 `always` 实体群）；
  * 如有脑内系统/金手指规范（如 `【】` 隔离、三短一冷）→ `meta.systemRules`；无则留空；
  * `first_mes` + `alternate_greetings` → `openings[]`（剥离 `<StatusPlaceHolderImpl/>` 等 ST 占位符，补充每条开场白的 `initialLocation`、`initialWeather`）。
* **断舍离**：ST 的 `mes_example`、`post_history_instructions`、`system_prompt` 中的破限/防截断壳全部丢弃。

### 2. 世界书 → 实体图谱与三层激活（`entities` + `entity_relations`）
按四步重构即可（历史作品专用导入器已于 v0.8 移除，请直接用 `POST /api/worldpacks`、五套 `worldpack-templates.ts` 开局模板与百科工坊手动/半自动录入）：

1. **先做减法（直接丢弃以下 ST 世界书条目）**：
   * `[initvar]`、`[mvu_update]`、`变量当前状态`、`变量输出格式`（已由事件溯源与 Pass 3 接管）；
   * `@@preprocessing` 滑窗脚本条目（已由 Pass 0 引擎原生接管）；
   * 内置文风条目（移交给叙事预设，仅在 `meta.styleFingerprint` 留题材建议值）。
2. **一实体一行 ＋ 静动剥离**：
   * 把 ST 里常见的“XX家族全员 / XX势力群像”拆成**单人独立实体**（`entityScope: 'single'`），让在场打分、死亡墓碑静默与 CSE 演变精准到个人；
   * 实体 `content` **只保留永不腐烂的基因层**（出身、外貌神韵、生理锚点 `physiologyAnchor`、性格因果链、说话腔调）；开局初始身份/官阶放 `initialState.characters`；原著后期剧透或跨卷轨迹剥离进 `canonArcHints: [{ minPhase, note }]`。
3. **归入三层激活策略与分域活体目录**：
   * **`always`（常驻锚点 · 永驻 L0）**：世界公理/红线规则、主角团成员静底卡、核心大本营/常驻舞台；
   * **`auto`（图谱/条件联动）** **`[v0.4]`**：填写 `region`（所属大区）、`attachedLocations`（驻地）与可选的 **4 项平铺 AND `triggers`**（`minElapsedDays / minPhase / requiredRegions / requiredBucketMatches`；无分卷原创卡直接省略 `minPhase`）；同时把人物间的血缘/师门/敌对/贴身主仆抽进 `entity_relations` 表（强绑定可标 `autoPull: true`）；
   * **`semantic`（语义精排）**：其余角色/地点/物品/制度/事件/秘辛，写好 **`shortHook`（15–25 字一句话钩子，由引擎与 `LiveWorldState` 实时合并编纂进 L2《当前大区分域活体目录》，自动同步状态、剔除亡者、无需再手工维护蓝灯总索引！）** 与 **`card`（60–120 字语义摘要 + 跨卷别名/尊号）**；若条目属隐藏反派/后期剧透秘辛，设 `directoryVisibility: 'hidden'` 阻止其进入活体目录；原 ST `key` 仅保留核心专名作为 `aliases` 供 FTS5 降级检索。
   * **原 ST 中的“蓝灯总索引条目”**：无需照搬原文本，直接把其中的角色/地点/物品简述拆回各自实体的 `shortHook` 与 `region`，由引擎在 L2 热区实时同步生成单一真源活体目录。
4. **原著小说原文（如有）**：仅作离线制卡考据原料，或编译为可选 `*.canon.sqlite` 供人类右侧栏手动查字典，**严禁配置进运行时自动 RAG**。

### 3. MVU / MVU Zod 变量 → 声明式状态与确定性规则
* **直接映射到 `WorldPackMeta` 与 `initialState`**：
  * 时间与年龄 → `calendarConfig`（年天数、基准人物精确实龄/区间、驻颜容龄规则、后辈出生锚点；非跨年代卡可极简配置）；
  * 需严格防 AI 擅自扣减的资源（积分、理智、体力、货币）→ `meters[]`（将 `allowChroniclerDecrease` 设为 `false`，再在 `explicitSkills[]` 声明扣费技能按钮与正则）；
  * 剧情分水岭、阵营、暗线、信物、线索 → `buckets[]`（标记 `isPlotLedger: true` 自动联动完结事件抬阈）；背包、装备、子嗣、对象列表 → **`[v0.4]`** 轻量对象列表 `lists[]`（`{ name, detail, tag?, count? }`）；
  * 世界观硬红线（称谓、生理、信息差、防 OOC）→ `guardrailRules[]`（交由 Pass 3 Jev 毫秒质检）；
  * 固定日程大事件（科举、祭典、既定剧情节点）→ `scheduledEvents[]` **`[v0.4]`**。
* **建议断舍离的常见旧变量**：
  * 冷冰冰的单一“好感度数值”（造梦工坊已有原生 **CSE 三层 + 单向态度演变史 `directedStances`**，活人感强得多）；
  * 琐碎的碎银零钱或纯展示用的衍生拼接字符串字段。

### 4. 对话预设（ST Preset JSON） → 造梦工坊原生三段预设（`PresetDocument v3`）
ST 预设中真正值钱的是**文风滤镜、去油腻校准卡、人物本心洞察、结尾留白与戏剧张力原则**；其余 60%+ 都是单 Pass 外壳与宏脚本：

1. **直接丢弃的 ST 预设条目**：
   * 装饰分隔栏（`╭──...──╮`）、`变量初始化`、`汇总注入`、`setvar/getvar/addvar` 宏脚本、内嵌 5MB JS 杂项脚本、`<UpdateVariable>`/`<mirror_options>` 格式模板、`防截断`、`落笔成真`、`破限越狱壳`。
2. **清理与动态化**：
   * 完整剥离 `{{setvar::k::v}}`、`{{getvar::k}}`、`{{//注释}}` 等 ST 专属宏；
   * **严禁把 `{{user}}` 静态写死为某张卡的主角名**！统一转为运行时变量 `{{protagonist}}`（`{{char}}` 转为 `{{companion}}` 或泛指“角色”）；
   * 若原预设里混入了具体作品的专属补丁（如某朝代/具体人名/具体势力），**请剥离回该作品的 `WorldPackMeta.sandboxRules`**，保持预设 100% 跨卡通用！
3. **归位极简篇幅规格与三段注入位（`schemaVersion: 3`）**：
   * **极简篇幅规格（`spec`）**：仅声明 `targetMinChars` 与可选 `targetMaxChars`；人称视角、镜头重心、主角行动边界与玩家输入承接全部作为可编辑 `radioGroup` 模块置于前置区；
   * **前置常驻（`placement: 'before_history'` · L0 极冷吃缓存）**：基础叙事协议、主文风与体裁、叙事节奏与氛围、戏剧与人物准则（`targetAgent: 'director'`，极速/深谋均驻留 L0 极冷前缀，绝不展开随机宏）；
   * **后置背景热区（`placement: 'after_history'` · L2 输入前）**：仅放含 `{{roll:...}}` / `{{random::...}}` 的动态戏剧熵源；
   * **后置临笔锚定区（`placement: 'post_action'` · L2 输入后紧贴落笔前）**：放精炼高权重的去 AI 味校准卡、结尾交互落点与含 `{{thinking_checklist}}` 的落笔自检模块（建议合计 ≤ 1,000 字），重要规则可附一句话 `thinkingCheck` 自动跨 `writer + director` 聚合。

> **实操提示（v0.9 生效）**：主程序已移除旧版 `st-importer.ts` 与 `/api/presets/import-st`；社区 ST 预设方言众多，请由 AI Agent 或独立转换工具语义提炼为标准 `PresetDocument v3` JSON 后，通过预设工坊「导入 JSON」（`POST /api/presets/import`）严格校验导入，并可使用「缝合模块」跨预设按需挑选单个模块复用。

### 5. 正则脚本（`regex_scripts`） → 三作用域文本管线 **`[v0.4]`**
拿到原卡的正则列表后，逐条归类为 3 档：

1. **直接删除（约占 50%）**：用于隐藏 `<Thoughtchain>`、`<UpdateVariable>`、`<StatusPlaceHolderImpl/>`、`<mirror_options>` 的正则（Multi-Pass 已从源头消灭）。
2. **迁入 `on_store` / `for_prompt`（清洗与对 AI 隐藏）**：
   * 剥离模型偶发吐出的 `<think>...</think>` 或字数统计尾注 → `on_store`；
   * 仅给玩家看、但不想让下一轮 AI 看到以免复读的装饰/手打面板 → `for_prompt`。
3. **迁入 `for_display`（前端富文本美化）**：
   * 时间地点定场条、系统 `【】` 提示、心声吃瓜卡、书信、短信气泡、报纸头条 → 优先匹配为引擎**内置语义组件**（`scene_banner` / `system_callout` / `info_card` / `chat_bubble` / `letter`），流式渲染零闪烁且完美适配暗亮主题；
   * 高度定制的 HTML/CSS 美化模板 → 迁入 `sandbox_html` 隔离模板渲染。

### 6. 内嵌脚本与专用前端 UI → 声明式皮肤 / 沙盒微件 SDK **`[v0.4]`**
1. **普通状态栏（如黑金 MVU 直读折叠面板、属性栏）**：**无需迁移任何 HTML/JS 代码**！直接把字段配进 `WorldPackMeta`（`meters` / `buckets` / `lists`）并在 `uiConfig` 选择配色皮肤与术语词典，由造梦工坊右侧沙盘自动响应式渲染（且 100% 跟随 DAG 分支回滚）。
2. **强交互专属界面（手机微信、论坛、地图、商城、抽卡面板）**：
   * 剥离 ST 专有的 `Mvu.getMvuData` / `TavernHelper` / `triggerSlash('/send ...')` 调用；
   * 封装为 `WorldPack.uiExtensions`（挂载于 `sidebar_tab` 或 `inline_widget` 沙盒 iframe），改调造梦工坊标准化 `DreamForgeUI` SDK：
     * 读状态：`const { state, turn, meta } = await DreamForgeUI.getSnapshot()`
     * 听更新：`DreamForgeUI.onStateChange((state) => render(state))`
     * 触发交互：`DreamForgeUI.fillInput(text)` / `DreamForgeUI.submitAction({ text, explicitSkill })`

---

## 三、用 AI Agent 一键辅助转换的推荐流程

已有 `st-workshop` 技能时，直接给 Agent 如下四步指令即可高效完成任意 ST 角色卡/预设迁移：

1. **读包拆解**：提供 ST 角色卡 PNG/JSON、绑定世界书 JSON 与（可选）ST 预设 JSON，让 Agent 按本文第一、二节自动分类清单（保留 / 拆分 / 剥离 / 丢弃）；
2. **静态提纯**：重点核对三项——① 多人群像是否全部拆成 `single` 单人实体；② `content` 是否已剥离后期剧透进 `canonArcHints`；③ 预设中是否残留具体作品人名或脏宏；
3. **生成原生产物**：输出独立导入/构建脚本（生成 `data/worldpacks/<id>.worldpack.sqlite` 与 `data/presets/<id>.preset.json`），零侵入原 ST 资产；
4. **验收自检**：在造梦工坊开新存档跑 **5 轮标准检验**（开场白呈现、常驻核心锚点不掉线、图谱/语义激活精准、护栏 0 误报、分支回溯状态原子归零）。
