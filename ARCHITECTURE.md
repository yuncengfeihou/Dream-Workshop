# 造梦工坊（DreamForge）核心架构设计书与演进蓝图

> **定位**：面向**长篇小说改编**与**纯原创设定集**的本地自用 AI 交互文游独立引擎（默认仅监听 `127.0.0.1` 回环，如需局域网移动端直连可显式设置 `DF_HOST=0.0.0.0`）。  
> **架构状态**：当前已实现 **`DreamForge v1.0.0`**（`SAVE_SCHEMA_VERSION = 1` / `WORLDPACK_SCHEMA_VERSION = 1` / `CANON_SCHEMA_VERSION = 1` / `PRESET_SCHEMA_VERSION = 1`；WorldPack JSON `version: 1`；静态业务路由 `150` 条；沿用 v0.17.0 引入的**共享世界设定与独立开局场景 Scenario 架构**：`WorldPackScenario` 完整独立初始态、`scenarioIds` 显式场景可见性、`save_meta.scenario_id`、`resolveScenarioOpeningState` 唯一开局解析入口与 26 项 Linter；历史里程碑包括 v0.16 应用插件系统：`plugins/<pluginId>/` 全栈插件目录、共享 Plugin Host 子进程（心跳超时重启 / 归因熔断 / 安全停机 / `DF_PLUGIN_RUNTIME_MODE=in_process`）、确定性重放 `plugin_turn_states` 仅入 L2 热区、`turn_attachments` 异步附件与写后不可变媒体库（硬链接优先跨盘自动复制）、`attachment_revision` 与正文/时间线版本三版本正交、安全模式 `?safeMode=1` 与 Shadow DOM / 只读沙盒前端运行时）。
> **体验第一性原理**：**`记忆力 > 生成速度（请求到正文落完，后台不算） >> 缓存率`**；千轮长会话总上下文控制在 **`≤ 300K tokens`** 均可接受（宁给高信号证据留足空间，绝不为省几千 Token 饿死记忆力）。

---

**发布版本**　应用、工坊 MCP 和微件 SDK 通过 [共享入口](./src/shared/version.ts) 读取包版本。五类正式数据格式从 1 独立递增，SQLite 核对 application_id 和 user_version，JSON 核对 format、版本和字段结构。实际读写仍以[运行契约](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md)中的格式号为准。

## 一、总体架构哲学与五层解耦

造梦工坊彻底告别 SillyTavern「单 Pass 混合生成 + 扁平关键词世界书 + 脆弱宏预设 + 裸 DOM 正则脚本」的底层束缚，确立五个正交解耦的子系统：

```mermaid
flowchart TB
    subgraph Assets["1. 资产层（创作者声明 · 0硬编码通用）"]
        WP["WorldPack v1 (.worldpack.sqlite / JSON v1)\n世界公理 + 默认主角模式/档案 + Scenarios 独立初始态 + 实体关系图谱(scenarioIds)\n7项 capabilities + ConditionSpec + StoryDirective + 自定义模块 + 技能/护栏 + 3套主题/微件"]
        PR["PresetDocument v1 (.preset.json)\n七槽写作预设 + NarrativeSpec 单一真源（字数/叙事形态与 cadencePrompts/动作防复读词表）+ 行动选项5风格单选组 + 可选 ownerWorldPackId"]
        PS["全局面具库 (data/personas.json + /api/personas)\nPlayerPersona（姓名/人设/personas 头像）· 建档冻结快照"]
        TR["TextTransformRules\n三作用域清洗与美化管线（落盘/回灌/展示 + 去重合并溯源 + 串联三段沙盒）"]
    end

    subgraph Runtime["2. 运行时编排层（Pass 0–3 管线 · 唯一准入渲染核 · 后台串行队列）"]
        P0["Pass 0 + context-frame 同源编译核\n7项能力动态裁剪 + ConditionSpec求值 + 4路记忆召回与精排 + 唯一实体准入/渲染"]
        P1["Pass 1 确定性裁决 / 双形态呼吸调度核 / 可选深谋导演\nstory-director.ts (novel/dialogue + 强意图让位) · 默认 turbo 0ms 直通；deep 同源消费节拍"]
        P2["Pass 2 纯文学流式主笔\n6层无重复上下文 Harness（6→12黄金滑窗 + L2分域活体目录 + <time_lapse_catchup>/<story_arc_compass> + <director_beats>）"]
        P3["Pass 3 独立后台串行任务队列（AftermathQueueManager + 乐观锁 + AbortController）\n规范名归一化 + FloorMemory + 动态实体/模块/指令 + DirectorCueProvider(nextDirectorCue) + layer(0/1/2)分层"]
    end

    subgraph Storage["3. 事件溯源与线性时间线存储层（SaveLifecycleService · 零向后兼容）"]
        DB["Save v1 (save_meta.scenario_id / persona_json / attachment_revision / plugin_turn_states / turn_attachments / plugin_save_kv) / WorldPack v1 / Canon v1 (.sqlite)\napplication_id + user_version 双重守卫（改表必升版本，旧档直接报错重建）\n单根单链 turns + VACUUM INTO 物理分叉 + domain_events.layer(0/1/2) + memory_l1(region)/l2"]
    end

    subgraph Studio["4. 全透视工作台前端（工坊4分区/作品5页签 + 单调状态机 + 3套主题）"]
        UI["Library 作品书架 | Play 游玩台 | Studio 创作工坊（作品5页签·预设·正则·1.5层上下文总览 + Ctrl+K搜索） | Memory & 档案室 | Settings（折叠6模型卡+3协议草稿探测·3层记忆与Diff重置）"]
        EXT["双层 UI：90% 声明式主题/术语/组件 + 10% 沙盒 iframe 微件槽 SDK + saveStateReducer"]
        PLG["应用插件运行时（v0.16）\nplugins/<pluginId>/ 全栈目录 · Plugin Host 子进程 · Shadow DOM 挂载槽 · ?safeMode=1"]
    end

    subgraph Plugins["5. 应用插件宿主与安全隔离层（v0.16）"]
        PH["PluginManager + PluginRegistry\nmanifest 严格校验 · _registry.json/settings.json 原子写盘 · 事件总线"]
        PW["共享 Plugin Host 子进程（白名单 env · IPC · 心跳 · SIGTERM→SIGKILL）\n0 启用服务端插件不启动子进程 · 首次异常重启 / 30s 内二次熔断"]
        PA["turn_attachments + .media 写后不可变媒体库\nattachment_revision 正交 · taskToken 四重校验 · 孤儿清理"]
    end

    Assets --> P0
    DB <--> P0
    P0 --> P1 --> P2 --> DB
    P2 -.->|"prose_done 即刻交付并解锁输入"| UI
    P2 -.->|"入队后台串行执行"| P3 --> DB
    DB --> UI
    UI --- EXT
    EXT --- PLG
    PLG <--> PH
    PH <--> PW
    PH --> PA
    PA --- DB
```

---

## 二、6 层上下文与记忆 Harness 架构（核心定案）

每一层拥有单一职责、严格避免“双真源互相打架”或“正文与摘要重复发送”，且关键边界全部纳入 A/B 实证检验：

| Harness 层级 | 注入区域 | 缓存特性 | 单一职责（Single Responsibility） | 关键防坑设计 |
| :--- | :---: | :---: | :--- | :--- |
| **Layer 0 · 不可变基座** | L0 极冷 | ~100% 命中 | 极简 `<writer_rules>` 输出红线 ＋ `<system_top_preset>`（预设 `system_top`） ＋ `<protagonist_persona>`（冻结面具） ＋ 世界公理/常驻底卡（`always`） ＋ `<narrative_spec_and_style>`（预设 `before_history`） | **纯静态基因铁律**：绝不写入易变官阶/生死/局势；`<protagonist_persona>` 在 Pass 1/2/Copilot 逐字节同源且仅注入存档冻结身份（绝不混入作品默认档案）；`system_top` 与 `before_history` 绝不展开随机宏；含易变条件的 `always` 由 `context-frame.ts` 统一收入 `demotedAlwaysEntities` 并降落 L2 热区。 |
| **Layer 1 · 宏观史纲** | L0 追加 | Append-Only 高命中 | 不可变 `L2` 阶段卷宗（含 `turnIndex=0` 开场白背景锚点），守住千轮主线连续性 | 与 Layer 2 共用单一真源纯函数 `computeMemoryPartition()`，杜绝 1 回错位与短期真空盲区。 |
| **Layer 2 · 近期高清窗** | L1 温区 | 批处理滑窗 | **默认 `6→12` 轮黄金区**（支持 `4→8 / 6→12 / 8→16` 切换；下限 6 篇完整罩住连续大戏，满 12 轮归档最老 6 轮进 L2） | **纯 XML 协议净化（v0.9）**：第 0 回虚拟占位统一 `<session_start />`，历史 `user` 包裹 `<player_action turn="N">`，历史 `assistant` 保持纯正文无外包壳；透视镜按真实 `user/assistant` 逐条拆分保真；窗内回合绝不重复发送 L1 摘要。 |
| **Layer 3 · 单一真源分域活体目录** | L2 热区顶 | 动态（极轻 ~1.5–3K） | **统一 `l2_live_scoped` 活体投影**：实时投影「当下时空/年龄/主角指标 ＋ 永久墓碑 ＋ **当前大区活体实体单行名录**」，并按 `WorldPackCapabilities` 裁剪角色/势力指标、动态 `worldEntities` 与活跃 `customModules` | ① 实时同步官职/立场/数值变化并吸纳野生晋升 NPC；② 已故/覆灭自动移出名录仅留墓碑区；③ 按当前大区/空间过滤，隐藏 `hidden` 秘密/远方实体/未触发事件；④ 未开启能力与休眠模块 0 字污染，不损前面 80% 的 L0+L2+L1 缓存。 |
| **Layer 4 · 按需详卡展开** | L2 热区中 | 动态 | **Graph-First + 语义分级 + `ConditionSpec`**：① 0ms 确定性联动（驻地挂载 `attachedLocations`、1-hop 强绑定 `autoPull`、活跃 `Open Loops`、**记忆召回实体 0ms 反哺补亮**、声明式条件）；② 可插拔 `RouterProvider`（默认 Jev）按分两级展开——高分（`≥2.2` 或 1 轮余温）注**完整底卡 + CSE + 1-hop 关系网**，中分（`1.4–2.19`）仅注 **`card` 摘要 + 1 行实时态**；③ 当前大区活跃动态 `rule` 免提及展开完整 `detail`，Top-32 按相对量纲归一化并预留 `rule/item/event` 席位 | 彻底告别“常驻+关键词”二元旧范式；`keywords` 降级为仅供 FTS5 降级检索用的 `aliases/tags`；静态与动态同域实体合并去重并附实时 Overlay，维持单人墓碑降权与已完结事件抬阈。 |
| **Layer 5 · 长程证据、因果锁与指令** | L2 热区底 | 动态（充裕预算） | ① 活跃 **`Open Loops`**（放宽至 **80 条**不轻易截断）；② 按在场/提及相关性过滤的 **`Epistemic Matrix`**；③ 精排 **`FloorMemory`（核心 Top-6 无损原稿直出＋富卡，总预算 `160K chars`，含 `arcTag` 跨轮事件弧串联与 `region` 大区标注）** ＋ 按需经段落 Bigram 模糊定位钻取的原文片段；④ 活跃 `StoryDirective` 与 `customModules` 叙事指引 | **先测后定**：通过 A/B 基准实测 `RRF→Reranker→Jev` vs `RRF→Jev` vs `≤36 池直投 Jev`，以及「原始 Query vs 0ms 规则补全 vs 亚秒级非推理快模型指代重写+检索闸门」，数据定默认策略并开放引擎设置开关。 |

> **千轮 `≤ 300K` 预算核算**：`L0 基座 (12–18K)` + `L2 卷宗 (~125 卷 ≈ 40–55K)` + `L1 6→12 轮滑窗 (15–28K)` + `L2 热区（活体分域目录 2–3K + 激活详卡/CSE 10–16K + Open Loops/Epistemic/FloorMemory 15–22K）` ≈ **`95K – 145K tokens`**，即便跑到第 1000 回距离 `300K` 红线仍有 **155K+ 安全余量**。

---

## 三、其余五大子系统目标设计（v0.4–v0.17 演进定案）

### 1. 七槽去固化写作预设（`PresetDocument v1` · v0.11 单一真源生效）
彻底放弃以 ST 85–156 条扁平开关为主模型与硬编码不可编辑死文案，专注「怎么写」（100% 跨卡复用，运行时动态插值 `{{user}}` / `{{protagonist}}`，历史 `{{companion}}` / `{{char}}` 中性化，编译采用统一 `<module name="...">` XML 边界）：
1. **单一真源篇幅与叙事规格（`spec`）**：统一由 `NarrativeSpec` 唯一承载 `targetMinChars`、可选 `targetMaxChars`、`narrativeCadence`（`novel | dialogue`）与高频动作防复读词表 `actionRepeatBlacklist`（彻底消除与 `WorldPackMeta` 的双轨优先级分叉）；人称视角、镜头重心、主角行动边界、玩家输入承接全部升格为可编辑 `radioGroup` 一等模块，且**所有单选组支持全关（交由世界包决定）**；可选 `ownerWorldPackId` 支持作品专属预设与 v1 JSON 随包导入导出。
2. **七维槽位（`slot`）**：
   - **`system_top`（L0 极冷系统最顶，`<system_top_preset>`）**：置于 `<writer_rules>` 之后、`<constant_lore>` 之前，适合核心创作定位、角色塑造总纲等最高基调设定，吃 L0 前缀缓存且绝不展开随机宏；
   - **`before_history`（L0 极冷规则，`<narrative_spec_and_style>`）**：置于 `<constant_lore>` 之后、`<story_volumes>` 之前，承载基础叙事协议、主文风与体裁、叙事节奏与氛围、人物准则，吃 L0 前缀缓存且绝不展开随机宏；
   - **`after_history`（L2 输入前背景热区，`<hot_perturbations>`）**：置于态势目录/档案/回忆之后、`<director_beats>` 之前，承载动态戏剧熵源等随机扰动（展开 `{{random::...}}` / `{{roll:1dN}}`）；
   - **`post_action`（L2 输入后临笔锚定区，`<pre_write_checklist>`）**：紧贴 `<player_action>` 之后，承载高权重去 AI 味校准卡、可编辑 `{{length_range_text}}` 单回篇幅模块、结尾交互落点与含 `{{thinking_checklist}}` 插槽的落笔自检模块；
   - **`director` / `options` / `critic`（独立流水线槽）**：分别发给 Pass 1 深谋导演、Pass 3 行动建议与成文终审模型，不污染主笔上下文；主笔四槽模块皆可显式 `syncToDirector` 同步给 Pass 1 深谋导演；
3. **统一三协议文本引擎与纯净生态**：`src/server/llm/text-llm.ts` 为 `writer / logic / fastRewrite` 统一提供 `anthropic_messages` / `openai_chat` / `openai_responses` 三协议调用与无副作用草稿分级探测；`createStreamingControlTagFilter({ onThinkingDelta })` 跨 chunk 实时将 `<think>/<Thoughtchain>` 等思考标签与原生推理分流至 `ThinkingBlock` 并洗净闭合后前导空行、校准 `firstTextMs`，思考内容物理永不回灌下轮上下文；彻底移除历史 `st-importer.ts` 及 `/api/presets/import-st`，全面转向**原生 v1 JSON 严格 Zod 导入导出 + 跨预设单/多模块缝合**。

### 2. 取消随机 `World Tick`，收编为「条件指令 ＋ 带倒计时 Open Loops」
* 删除每 4 轮独立调用 `step-5` 凭空生造远方危机的 `maybeRunWorldTick` 及独立暗线 Tab；
* 静态外部大事件由 `StoryDirective` 按 `ConditionSpec` 自然浮现并记录 `directiveStates`；动态幕外发酵由带可选 `triggerAfterDay` 的 `Open Loops` 承载，仅在大跨度跳日（`daysDelta ≥ 15`）或玩家主动打听风声时顺手推进已有因果。

### 3. 后台管线与状态树工程加固（拒绝过度复杂）
* **真·非阻塞 Pass 3 后台串行队列、重抽保护与断联恢复**：`prose_done` 交付正文后，后端 Pass 3 进入带 **`turnId + proseVersion` 乐观锁与 `AbortController`** 的串行队列；队列状态 `AftermathJobStatus` 与持久化回合列严格分离，手动重抽出现任何输出残缺或领域事件丢弃均整次拒绝（HTTP 502 `RESYNC_DEGRADED`）保留原结算；前端采用「**禁发不禁写**」流控与 `aftermath-watcher.ts` 单飞超时轮询（15s 单次超时、10 次连错或 300 次仍忙进入 `uncertain` 并提供行内「重新检查」），结算与待确认期允许起草、保存草稿与单独保存正文，统一拦截发送、微件直发（`clearDraft: false` 隔离编辑器草稿）与全部重抽入口；后端 `hasPendingAncestors(saveId, N)` 保障重续第 `N` 回绝不因自身场记在跑误报等待步骤；
* **规范名归一化（`EntityCanonicalizer`）与场记视力补齐**：写入/投影前按 WorldPack `mvuNames / aliases` 统一人物主键；场记输入补喂在场人物当前 CSE 与近期相关 `epistemicFacts`；润色正文后支持一键「按新正文重同步本回场记」；
* **行动建议固定随场记合并**：无独立轻量快模型时不强拆为两次重模型调用（规避 `step-5` 并发争抢与翻倍成本），Pass 3 始终单次合并产出并归一化 `nextOptions`，不再提供关闭开关；
* **克制的通用状态与条件模型**：`ConditionSpec` 统一承载时间、阶段、大区、账本、四作用域指标、模块键值/列表、角色状态、动态实体与前置指令条件，`anyOf` 深度仅 1；题材扩展状态收敛为 `worldEntities`（具名持久实体）、`customModules`（`kv_map / metric_map / item_list` 三种扁平原子容器）与宏观 `buckets`，全部经 Pass 3 后台场记或确定性系统规则写入，兼顾通用性与场记 99%+ 合法 JSON 落库率。

* **唯一生命周期写内核与线性时间线（v0.5/v0.6/v0.7）**：单个 `.sqlite` 仅维护一条单根单链线性时间线（`turns.parent_id UNIQUE` + `uq_turns_single_root`），全部派生表通过外键 `ON DELETE CASCADE` 与删除触发器级联清理；`SaveLifecycleService` 统一收口 4 类封闭写策略（`appendOrReplaceTimeline` / `truncateTimeline` / `snapshotClone` / `mutateContentInPlace` + `deleteSaveCompletely`），支撑物理回滚、原子覆盖重续、`VACUUM INTO` 物理分叉与第 0 回原地切换开场白；`domain_events.layer (0/1/2)` 中，回合诞生确定性事件原子落 `layer = 0`，正常后场只写 `layer = 1`，重同步仅替换 `layer = 1` 并保留 `layer = 0` 与用户禁用开关，`layer = 2` 的 `user_edit` 永不覆盖；`context-frame.ts` + `entity-gate.ts` + `entity-renderer.ts` 统一 Pass 0/1/2 与 Copilot 准入及渲染。
* **零向后兼容与 SQLite 双标识版本守卫**：自用迭代引擎不在代码内堆叠旧档/旧字段兼容分支（已清理 `branches` 多分支切换、`WORLD_TICK` 旧事件、无快照降级视图、`ALTER TABLE` 渐进补列、`styleFingerprint` 与旧目录 A/B 分支）；所有 `.sqlite` 由 [schema-version.ts](./src/server/db/schema-version.ts) 强校验 `application_id` 与 `user_version`（当前 `SAVE=1, WORLDPACK=1, CANON=1`，预设文档 `PRESET=1`），改表即递增版本常量并重建文件；正式资产还须匹配固定库类型标识或 JSON 格式标识，开发期迁移工具已退役。
* **v0.7 微内核与统一世界状态**：`WorldPackCapabilities` 提供 `referenceTimeline / storyPhases / calendarAging / regions / worldEntities / entityMetrics / directives` 七项正交开关，缺省全关；`resolveWorldCapabilities` 统一解析，`resolveTargetCharBounds` 保证短句优先与 Pass 1 最低 50 字，无伴侣名使用中性插值。
* **v0.7 动态实体、模块与指令**：`WorldEntityLiveState` 以 `${kind}:${canonicalName}` 为主键，由按 `kind` 分域的 `WorldEntityCanonicalizer` 归一化并在重放中注册；`CustomModuleDef` 仅承载 `kv_map / metric_map / item_list`，活跃模块只入 Pass 2 `L2_hot` 与 Pass 3 `user`；`ConditionSpec + StoryDirective` 以纯声明式条件驱动阶段、规则与结局，Copilot 未开天眼仅透出 `condition_rule`。
* **v0.7 持久化与区域闭环**：`appendTurn` / `replaceTurnSuffixAtomic` 原子写 `layer = 0` 的指令消费与技能扣费，正常后场写 `layer = 1`（未落盘正则技能仅作 `layer = 0` 幂等补录），`resyncTurnAftermath` 仅替换 `layer = 1`；`state.world.region`、`CharacterLiveState.region`、动态 `place.region` 与 `memory_l1.region` 闭环支持多区/无限流，同区记忆温和加权但不硬屏蔽跨区回忆。
* **客户端断连即时中止**：`POST /api/saves/:id/turns/stream` 绑定请求 `AbortSignal` 与 `stream.onAbort`，用户关页或手动点击「中止」立即停止后续阶段及主笔流式请求，避免浪费 token 或写入孤儿回合。

### 4. 三作用域声明式文本转换与美化管线（升维替代 ST 正则）
支持全局 / 预设 / WorldPack 三级叠加：
* **`on_store`**：落盘前净化模型偶发泄漏的 `<think>...</think>` 或尾注；
* **`for_prompt`**：回灌 L1 历史对话给 AI 前隐藏纯观赏块，不改动原存储正文；
* **`for_display`**：流式安全地将特定标签/正则映射为内置语义组件（`scene_banner` / `system_callout` / `info_card` / `chat_bubble` / `letter` / `collapsible`）或样式隔离的 `sandbox_html` 模板；导出 Markdown 自动优雅降级。v0.10 将 12 条防思考/控制标签规则固化为不可变 `SYSTEM_BUILTIN_CLEANUP_RULES`（全局层级默认折叠只读透视），`DEFAULT_GLOBAL_TEXT_RULES=[]`，常用组件与配套 `<df-ornament>` 防回灌隐藏规则保存为 `TEXT_RULE_COMPONENT_TEMPLATES`，支持单条新建或一键批量启用。

### 5. 全透视 6 工作区前端 ＋ 双层通用/专属 GUI
* **6 大工作区（左侧极窄可收起 Rail）**：作品书架（封面/存档/新建·克隆·导入·导出·删除，第 6 区） / 游玩台 / 世界百科工坊（实体/关系/开场白/规则在线查看与编辑） / 预设与规则台 / 记忆与分支档案室（全量 `FloorMemory` 搜索编辑、手动勾销 `Open Loops`） / 系统设置（「模型与记忆」「系统诊断」「插件扩展」三页：任意回合完整 L0/L1/L2 Prompt、路由打分与处理流程透视、运行日志、模型与检索策略配置、应用插件托管/设置/状态）；**`TurnTrace` 实时管线面板**在推演中逐项推送「输入改写 → 多路召回 → 精排终审 → 档案路由 → Prompt 组装 → 主笔写作」耗时与明细，并在 `context_ready` 到达后（主笔仍在出字时）即可实时弹窗查看完整组装 Prompt 与召回详情；
* **服务端与存档级 UI 状态 + 前端单调状态机**：`UiStateDocument v2` 的全局主题、氛围、输入偏好、书架状态与上次打开的存档 ID 存 `data/ui-state.json`（`/api/ui-state`，无损单飞 `uiState.ts` 队列；启动优先恢复有效 `activeSaveId`，失效时回退最近存档），已删除 `features` 与 `ambience.quoteHighlight` 旧字段；全文检索、整回收藏、灵感助手、引用双色与后台行动建议固定开启，ActionDock「灵感」仅临时折叠建议展示。存档级阅读锚点与输入草稿落盘 SQLite `save_ui_state` 并受 `baseTimelineRevision` CAS 保护；前端经 `saveStateReducer.ts` 强校验 `saveId` 与 `timelineRevision`/`contentRevision` 单调合入；游玩台挂载一次并在切工作区时保活；阅读位置用「回合锚点 + 卡片内偏移」记录，锚点落在窗口外时经 `?aroundTurnIndex=` 预载恢复；章节目录复用同一跳转链路并补齐 `?afterTurnIndex=` 向下分页。
* **本地视觉资产**：封面、作品默认背景与分大区背景存 `data/assets/<scope>/`（拒 SVG、≤10MB、白名单防穿越、`nosniff`）；`WorldPackMeta.uiConfig` 仅存资产 id，绝不把大图 base64 塞进 SQLite。
* **90% 声明式题材皮肤/术语/组件布局**（引擎默认中性现代风，`modern_neutral / classic_ink / cyber_terminal` 3 套核心主题随卡切换）＋ **10% 受控沙盒微件槽 `uiExtensions`**（`sidebar_tab` / `action_popover` / `inline_widget` 跑在 `sandbox="allow-scripts"` iframe + `DreamForgeUI` `postMessage` SDK）。

---

## 四、延伸文档索引

* **上下文生命周期与世界包核心契约（SSOT）**：[./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md)
* **v0.17 共享世界设定与独立开局场景 Scenario 架构**：WorldPack 由单初始态拆分为 `WorldPack → WorldPackScenario（完整独立 initialState）→ WorldPackOpening（必填 scenarioId，仅保留 initialLocation / initialWeather 局部落点）`，彻底移除 `initialStateOverrides` 与顶层 `kv_store.initial_state`；`WorldPackEntity` / `WorldPackRelation` / `StoryDirective` 支持可选 `scenarioIds`（省略或 `[]` = 永久全场景共享，非空仅限列出场景，严禁把用户手动全选压缩为 `[]`）；`SaveMeta.scenarioId` 落盘，第 0 回支持跨场景切开场白并同步更新 `scenario_id`（保留冻结 `persona` / `initialBaseAge`），`forkSave` 继承 `scenario_id`；`resolveScenarioOpeningState` 为建档 / `switchOpening` / `/simulate` / 前端预览唯一同源入口，Pass 0–3 与 Copilot 全链路按场景过滤；新增 7 条 Scenario REST 路由（总计 150 条）、删除场景 5 层保守守卫（`LAST_SCENARIO_PROTECTED` / `SCENARIO_IN_USE` / `SCENARIO_EXCLUSIVE_ASSETS_EXIST`）、每场景最后 1 条开场白保护；WorldPack JSON 保留 `scenarios[]`，正式格式见[版本表](./README.md#版本与文件格式)；Linter 扩至 26 项（`UNKNOWN_SCENARIO_REF` / `SCENARIO_WITHOUT_OPENING` / `SCENARIO_STATE_INVALID`）；施工方案（已验收归档）：[./docs/design/archive/[已完成]v0.17.0共享世界设定与独立开局场景Scenario架构设计方案.md](./docs/design/archive/[已完成]v0.17.0共享世界设定与独立开局场景Scenario架构设计方案.md)
* **v0.16 应用插件系统、回合附件与安全模式**：`plugins/<pluginId>/` 全栈插件、Plugin Host 子进程隔离与心跳熔断、确定性重放 `plugin_turn_states`（仅 L2 热区）、`turn_attachments` + `.media/` 硬链接媒体库、三版本正交与 `?safeMode=1`；开发指南：[./docs/guides/extensions/应用插件开发指南.md](./docs/guides/extensions/应用插件开发指南.md)；施工方案（已验收归档）：[./docs/design/archive/[已完成]造梦工坊v0.16应用插件系统架构与施工方案.md](./docs/design/archive/[已完成]造梦工坊v0.16应用插件系统架构与施工方案.md)；主审核复核与验收报告：[./docs/reports/archive/造梦工坊v0.16.0独立复核与验收报告.md](./docs/reports/archive/造梦工坊v0.16.0独立复核与验收报告.md)
* **v0.15 全局面具库、主角档案解耦与 `{{user}}` 全链路贯通**：[`protagonistMode` + `defaultProtagonistProfile`] 与 `ent_core_protagonist` 剥离，服务端全局面具库（`data/personas.json` + `/api/personas` 四路由 + `personas` 头像作用域）、建档四模式冻结快照（`save_meta.persona_json` + 可选 `initialBaseAge` 跨切开场白保留）、L0 `<protagonist_persona>` 三入口逐字节同源注入，以及 `{{user}}` / `{{protagonist}}` 7 链路全贯通；施工方案（Batch 1–6 & T78–T83 / V1–V3 已验收归档）：[./docs/design/archive/[已完成]造梦工坊v0.15全局面具库、主角档案解耦与User占位符全链路施工方案.md](./docs/design/archive/[已完成]造梦工坊v0.15全局面具库、主角档案解耦与User占位符全链路施工方案.md)
* **v0.14 创作工坊减负重组与叙事模式透明化**：作品五页签固定为「作品档案 → 主角与开局 → 设定词条 → 人物关系 → 玩法与规则」，拆除独立「外观与界面」页签并由 `config/opening/mechanics` 三切片精确隔离；玩法与规则采用「常用 4 卡 + 默认折叠进阶区」并支持停用保留草稿；开场白实时同源预览（v0.17 起改为 Scenario 独立初始态 + 开场白局部落点）；桌面侧栏默认展开偏好 `sidebarDefaultOpen` 迁入 `/api/ui-state`，作品 `sidebarLayout` 仅留 `hiddenSections` 四白名单；预设工坊「叙事模式」直显判定依据、导演节奏摘要与 `injectCadencePrompt` 显式开关。
* **v0.14 创作工坊减负重组、开场白覆盖与叙事模式透明化施工方案（Batch 1–6 & T74–T77 / V1–V3 已验收归档）**：[./docs/design/archive/[已完成]造梦工坊v0.14创作工坊减负重组、开场白覆盖与叙事模式透明化施工方案.md](./docs/design/archive/[已完成]造梦工坊v0.14创作工坊减负重组、开场白覆盖与叙事模式透明化施工方案.md)
* **v0.13 全站交互打磨、灵感提示词升维与预设工坊重构施工方案（Batch 1–6 & T69–T73 / 独立复核与返工复检已验收归档）**：[./docs/design/archive/[已完成]造梦工坊v0.13全站交互打磨、灵感提示词升维与预设工坊重构施工方案.md](./docs/design/archive/[已完成]造梦工坊v0.13全站交互打磨、灵感提示词升维与预设工坊重构施工方案.md)
* **v0.12 缓存诊断、可溯源卷宗与精准历史取证施工方案（含独立复核 01–09 / 补-01–04 / S1–S6 已验收归档）**：[./docs/design/archive/[已完成]造梦工坊v0.12缓存诊断、可溯源卷宗与精准历史取证施工方案.md](./docs/design/archive/[已完成]造梦工坊v0.12缓存诊断、可溯源卷宗与精准历史取证施工方案.md)
* **v0.11 创作体验、工坊架构与多协议引擎优化施工方案（Batch 1–6 & R1–R3 / V1–V3 已验收归档）**：[./docs/design/archive/[已完成]造梦工坊v0.11创作体验、工坊架构与多协议引擎优化施工方案.md](./docs/design/archive/[已完成]造梦工坊v0.11创作体验、工坊架构与多协议引擎优化施工方案.md)
* **v0.10 创作体验、上下文与架构优化方案（Batch 1–4 & T56–T62 已验收）**：[./docs/design/archive/[已完成]造梦工坊创作体验、上下文与架构优化施工方案.md](./docs/design/archive/[已完成]造梦工坊创作体验、上下文与架构优化施工方案.md)
* **核心大文件渐进式模块化拆分规划方案（M1–M3 已全部验收）**：[./docs/design/archive/[已完成]造梦工坊核心大文件渐进式模块化拆分规划方案.md](./docs/design/archive/[已完成]造梦工坊核心大文件渐进式模块化拆分规划方案.md)；v0.10 统一验收主报告：[./docs/reports/archive/造梦工坊创作体验与上下文优化验收报告.md](./docs/reports/archive/造梦工坊创作体验与上下文优化验收报告.md)
* **剧情推进与演绎演进方案（Batch P-1–P-5 & T50–T55 已验收）**：[./docs/design/archive/[已完成]造梦工坊剧情推进与演绎演进方案.md](./docs/design/archive/[已完成]造梦工坊剧情推进与演绎演进方案.md)
* **v0.10 创作工坊极简重构与上下文统一词条化方案（Batch 1–6 及独立主审已验收）**：[./docs/design/archive/[已完成]造梦工坊创作工坊极简重构与上下文统一词条化方案.md](./docs/design/archive/[已完成]造梦工坊创作工坊极简重构与上下文统一词条化方案.md)
* **v0.9 上下文协议净化、场记流控与三段式写作预设优化方案（Batch 9A–9D / 9V 已验收）**：[./docs/design/archive/[已完成]造梦工坊v0.9上下文协议净化、场记流控与三段式写作预设优化方案.md](./docs/design/archive/[已完成]造梦工坊v0.9上下文协议净化、场记流控与三段式写作预设优化方案.md)；主报告：[./docs/reports/archive/v0.9.0上下文协议净化、场记流控与三段式写作预设验收报告.md](./docs/reports/archive/v0.9.0上下文协议净化、场记流控与三段式写作预设验收报告.md)
* **v0.8 创作扩展接口与确定性结算演进方案（`v0.8-lite`，Batch 8A / 8C / 8B-lite 已落地验收）**：[./docs/design/archive/[已完成]造梦工坊v0.8创作扩展接口与确定性结算演进方案.md](./docs/design/archive/[已完成]造梦工坊v0.8创作扩展接口与确定性结算演进方案.md)；SDK 速查：[./docs/guides/extensions/自定义UI面板SDK开发指南.md](./docs/guides/extensions/自定义UI面板SDK开发指南.md)
* **v0.7 统一世界引擎与状态记忆演进方案（`v0.7-rev4`，Batch A–D 已验收）**：[./docs/design/archive/[已完成]造梦工坊v0.7统一世界引擎与状态记忆演进方案.md](./docs/design/archive/[已完成]造梦工坊v0.7统一世界引擎与状态记忆演进方案.md)
* **造梦工坊文档与测试命令总索引**：[./docs/README.md](./docs/README.md)
* **v0.6.0 上下文生命周期原子化验收报告**：[./docs/reports/archive/v0.6.0上下文生命周期原子化工程加固验收报告.md](./docs/reports/archive/v0.6.0上下文生命周期原子化工程加固验收报告.md)
* **ST 资产迁移与格式转换速查**：[./docs/guides/product/ST资产迁移与造梦工坊格式转换指南.md](./docs/guides/product/ST资产迁移与造梦工坊格式转换指南.md)
* **造梦工坊工程实证与踩坑主库**：[./造梦工坊及小说改编角色卡开发经验文档.md](./造梦工坊及小说改编角色卡开发经验文档.md)
