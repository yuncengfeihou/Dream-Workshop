# 造梦工坊（DreamForge）核心架构设计书与演进蓝图

> **定位**：面向**长篇小说改编**与**纯原创设定集**的本地自用 AI 交互文游独立引擎（默认仅监听 `127.0.0.1` 回环，如需局域网移动端直连可显式设置 `DF_HOST=0.0.0.0`）。  
> **架构状态**：当前已实现并验收 **`DreamForge v0.8.0`**（`SAVE_SCHEMA_VERSION = 8` / `WORLDPACK_SCHEMA_VERSION = 2` / `CANON_SCHEMA_VERSION = 1`；单根单链线性时间线 + `VACUUM INTO` 物理分叉、`SaveLifecycleService` 4 类封闭写策略内核、唯一实体准入/渲染/同源上下文帧核 `src/server/engine/context/`、`domain_events.layer` 0/1/2 分层防覆盖、前端单调 `saveStateReducer` 与无损单飞 `uiState`，以及 v0.7 Batch A+B+C 的状态记忆精度、7 项能力裁剪、统一动态实体、自定义模块与声明式条件指令；Batch D 创作工坊体验闭环；以及 v0.8-lite 创作扩展：自定义 UI 面板 SDK v0.8（`emitStateEvents` 回合间写 `layer = 2` / `stageTurnPayload` 本回原子绑定 `layer = 0` / `action_popover` 槽位 / `TurnCard` 只读徽章 / `countDelta`）、纯确定性规则试演台 `POST /api/worldpacks/:id/simulate`、单点 `StoryDirective.onFireEffects`（5 类原子 `StateEffect`）与 21 项 Linter；零 SQLite Schema 变更）。  
> **体验第一性原理**：**`记忆力 > 生成速度（请求到正文落完，后台不算） >> 缓存率`**；千轮长会话总上下文控制在 **`≤ 300K tokens`** 均可接受（宁给高信号证据留足空间，绝不为省几千 Token 饿死记忆力）。

---

## 一、总体架构哲学与五层解耦

造梦工坊彻底告别 SillyTavern「单 Pass 混合生成 + 扁平关键词世界书 + 脆弱宏预设 + 裸 DOM 正则脚本」的底层束缚，确立五个正交解耦的子系统：

```mermaid
flowchart TB
    subgraph Assets["1. 资产层（创作者声明 · 0硬编码通用）"]
        WP["WorldPack v3 (.worldpack.sqlite)\n世界公理 + 常驻主角团/核心据点 + 实体关系图谱\n7项 capabilities + ConditionSpec + StoryDirective + 自定义模块 + 技能/护栏 + 主题/微件"]
        PR["NarrativeProfile v2 (.preset.json)\n原生四层叙事预设（规格/L0文风/L0戏剧公理/热熵）"]
        TR["TextTransformRules\n三作用域清洗与美化管线（落盘/回灌/展示）"]
    end

    subgraph Runtime["2. 运行时编排层（Pass 0–3 管线 · 唯一准入渲染核 · 后台串行队列）"]
        P0["Pass 0 + context-frame 同源编译核\n7项能力动态裁剪 + ConditionSpec求值 + 4路记忆召回与精排 + 唯一实体准入/渲染"]
        P1["Pass 1 确定性裁决 / 可选深谋导演\n默认 turbo 0ms 直通；高潮一键 deep 三幕分镜 + Deep Cast 同步"]
        P2["Pass 2 纯文学流式主笔\n6层无重复上下文 Harness（6→12黄金滑窗 + L2分域活体目录 + 无损原稿记忆）"]
        P3["Pass 3 独立后台串行任务队列（AftermathQueueManager + 乐观锁 + AbortController）\n规范名归一化 + FloorMemory(含arcTag/region) + 动态实体/模块/指令 + layer(0/1/2)分层"]
    end

    subgraph Storage["3. 事件溯源与线性时间线存储层（SaveLifecycleService · 零向后兼容）"]
        DB["Save v8 / WorldPack v2 / Canon v1 (.sqlite)\nPRAGMA user_version 版本守卫（改表必升版本，旧档直接报错重建）\n单根单链 turns + VACUUM INTO 物理分叉 + domain_events.layer(0/1/2) + memory_l1(region)/l2"]
    end

    subgraph Studio["4. 全透视工作台前端（6 工作区 + 单调状态机 + 题材自适应）"]
        UI["Library 作品书架 | Play 游玩台 | WorldPack 百科工坊 | Presets & Rules | Memory & 档案室 | Inspector 透视镜"]
        EXT["双层 UI：90% 声明式主题/术语/组件 + 10% 沙盒 iframe 微件槽 SDK + saveStateReducer"]
    end

    Assets --> P0
    DB <--> P0
    P0 --> P1 --> P2 --> DB
    P2 -.->|"prose_done 即刻交付并解锁输入"| UI
    P2 -.->|"入队后台串行执行"| P3 --> DB
    DB --> UI
    UI --- EXT
```

---

## 二、6 层上下文与记忆 Harness 架构（核心定案）

每一层拥有单一职责、严格避免“双真源互相打架”或“正文与摘要重复发送”，且关键边界全部纳入 A/B 实证检验：

| Harness 层级 | 注入区域 | 缓存特性 | 单一职责（Single Responsibility） | 关键防坑设计 |
| :--- | :---: | :---: | :--- | :--- |
| **Layer 0 · 不可变基座** | L0 极冷 | ~100% 命中 | 世界公理/红线规则 ＋ **主角团与核心据点静态基因底卡（`always`）** ＋ 原生预设 L0（文风＋戏剧心理公理） | **纯静态基因铁律**：绝不写入易变官阶/生死/局势；含易变条件的 `always` 由 `context-frame.ts` 统一收入 `demotedAlwaysEntities` 并降落 L2 热区，动态 CSE 仅在热区覆盖。 |
| **Layer 1 · 宏观史纲** | L0 追加 | Append-Only 高命中 | 不可变 `L2` 阶段卷宗（含 `turnIndex=0` 开场白背景锚点），守住千轮主线连续性 | 与 Layer 2 共用单一真源纯函数 `computeMemoryPartition()`，杜绝 1 回错位与短期真空盲区。 |
| **Layer 2 · 近期高清窗** | L1 温区 | 批处理滑窗 | **默认 `6→12` 轮黄金区**（支持 `4→8 / 6→12 / 8→16` 切换；下限 6 篇完整罩住连续大戏，满 12 轮归档最老 6 轮进 L2） | **保留历史 `userInput`**（仅占正文 1–2%，承接玩家潜台词/假意答应等真实意图且符合交替协议）；窗内回合绝不重复发送 L1 摘要。 |
| **Layer 3 · 单一真源分域活体目录** | L2 热区顶 | 动态（极轻 ~1.5–3K） | **统一 `l2_live_scoped` 活体投影**：实时投影「当下时空/年龄/主角指标 ＋ 永久墓碑 ＋ **当前大区活体实体单行名录**」，并按 `WorldPackCapabilities` 裁剪角色/势力指标、动态 `worldEntities` 与活跃 `customModules` | ① 实时同步官职/立场/数值变化并吸纳野生晋升 NPC；② 已故/覆灭自动移出名录仅留墓碑区；③ 按当前大区/空间过滤，隐藏 `hidden` 秘密/远方实体/未触发事件；④ 未开启能力与休眠模块 0 字污染，不损前面 80% 的 L0+L2+L1 缓存。 |
| **Layer 4 · 按需详卡展开** | L2 热区中 | 动态 | **Graph-First + 语义分级 + `ConditionSpec`**：① 0ms 确定性联动（驻地挂载 `attachedLocations`、1-hop 强绑定 `autoPull`、活跃 `Open Loops`、**记忆召回实体 0ms 反哺补亮**、声明式条件）；② 可插拔 `RouterProvider`（默认 Jev）按分两级展开——高分（`≥2.2` 或 1 轮余温）注**完整底卡 + CSE + 1-hop 关系网**，中分（`1.4–2.19`）仅注 **`card` 摘要 + 1 行实时态**；③ 当前大区活跃动态 `rule` 免提及展开完整 `detail`，Top-32 按相对量纲归一化并预留 `rule/item/event` 席位 | 彻底告别“常驻+关键词”二元旧范式；`keywords` 降级为仅供 FTS5 降级检索用的 `aliases/tags`；静态与动态同域实体合并去重并附实时 Overlay，维持单人墓碑降权与已完结事件抬阈。 |
| **Layer 5 · 长程证据、因果锁与指令** | L2 热区底 | 动态（充裕预算） | ① 活跃 **`Open Loops`**（放宽至 **80 条**不轻易截断）；② 按在场/提及相关性过滤的 **`Epistemic Matrix`**；③ 精排 **`FloorMemory`（核心 Top-6 无损原稿直出＋富卡，总预算 `160K chars`，含 `arcTag` 跨轮事件弧串联与 `region` 大区标注）** ＋ 按需经段落 Bigram 模糊定位钻取的原文片段；④ 活跃 `StoryDirective` 与 `customModules` 叙事指引 | **先测后定**：通过 A/B 基准实测 `RRF→Reranker→Jev` vs `RRF→Jev` vs `≤36 池直投 Jev`，以及「原始 Query vs 0ms 规则补全 vs 亚秒级非推理快模型指代重写+检索闸门」，数据定默认策略并开放引擎设置开关。 |

> **千轮 `≤ 300K` 预算核算**：`L0 基座 (12–18K)` + `L2 卷宗 (~125 卷 ≈ 40–55K)` + `L1 4→8 轮滑窗 (15–28K)` + `L2 热区（活体分域目录 2–3K + 激活详卡/CSE 10–16K + Open Loops/Epistemic/FloorMemory 15–22K）` ≈ **`95K – 145K tokens`**，即便跑到第 1000 回距离 `300K` 红线仍有 **155K+ 安全余量**。

---

## 三、其余五大子系统目标设计（v0.4 定案 + v0.5/v0.6 生命周期加固 + v0.7 世界引擎）

### 1. 原生四层叙事预设（`NarrativeProfile v2`）
彻底放弃以 ST 85–156 条扁平开关为主模型，专注「怎么写」（100% 跨卡复用，运行时动态插值 `{{protagonist}}` / `{{companion}}`）：
1. **结构化叙事规格（`spec`）**：人称、镜头焦点、抢话边界、目标字数区间、对话短句/去冒号偏好、可选模型采样参数（引擎 Prompt 彻底抽离番茄网文硬编码）；
2. **文风与笔法模块（`writerCraft` · L0 极冷）**：主文风单选 + 可叠加笔法开关；
3. **戏剧与人物心理公理（`dramaPrinciples` · L0 极冷）**：本心洞察、反恋爱脑、禁无端发情、留住棱角、日常不硬塞危机——**全部归位 L0 极冷缓存**；
4. **热区扰动与后台偏好（`hotEntropy` & `backendGuidance`）**：仅真随机戏剧熵源入 L2 热区，外加 Options / Critic 指导。
* ST 预设导入器（`st-importer.ts`）保留为离线/一键转换器，升级为**栈平衡大括号解析器**（根治嵌套 `{{setvar::...{{user}}...}}` 截断脏宏与硬编码人名）。

### 2. 取消随机 `World Tick`，收编为「条件指令 ＋ 带倒计时 Open Loops」
* 删除每 4 轮独立调用 `step-5` 凭空生造远方危机的 `maybeRunWorldTick` 及独立暗线 Tab；
* 静态外部大事件由 `StoryDirective` 按 `ConditionSpec` 自然浮现并记录 `directiveStates`；动态幕外发酵由带可选 `triggerAfterDay` 的 `Open Loops` 承载，仅在大跨度跳日（`daysDelta ≥ 15`）或玩家主动打听风声时顺手推进已有因果。

### 3. 后台管线与状态树工程加固（拒绝过度复杂）
* **真·非阻塞 Pass 3 后台串行队列**：`prose_done` 即刻结束流式写入并解锁前端输入与编辑；队列绑定 **`turnId + proseVersion` 乐观锁与 `AbortController`**，润色/重续/切分支自动作废过期后场任务，仅在同一父节点连续发送时优雅 `await` 上轮收敛；
* **规范名归一化（`EntityCanonicalizer`）与场记视力补齐**：写入/投影前按 WorldPack `mvuNames / aliases` 统一人物主键；场记输入补喂在场人物当前 CSE 与近期相关 `epistemicFacts`；润色正文后支持一键「按新正文重同步本回场记」；
* **策略选项按开关合并**：无独立轻量快模型时不强拆为两次重模型调用（规避 `step-5` 并发争抢与翻倍成本），开启则随场记单次合并产出，关闭则从 JSON Schema 省略；
* **克制的通用状态与条件模型**：`ConditionSpec` 统一承载时间、阶段、大区、账本、四作用域指标、模块键值/列表、角色状态、动态实体与前置指令条件，`anyOf` 深度仅 1；题材扩展状态收敛为 `worldEntities`（具名持久实体）、`customModules`（`kv_map / metric_map / item_list` 三种扁平原子容器）与宏观 `buckets`，全部经 Pass 3 后台场记或确定性系统规则写入，兼顾通用性与场记 99%+ 合法 JSON 落库率。

* **唯一生命周期写内核与线性时间线（v0.5/v0.6/v0.7）**：单个 `.sqlite` 仅维护一条单根单链线性时间线（`turns.parent_id UNIQUE` + `uq_turns_single_root`），全部派生表通过外键 `ON DELETE CASCADE` 与删除触发器级联清理；`SaveLifecycleService` 统一收口 4 类封闭写策略（`appendOrReplaceTimeline` / `truncateTimeline` / `snapshotClone` / `mutateContentInPlace` + `deleteSaveCompletely`），支撑物理回滚、原子覆盖重续、`VACUUM INTO` 物理分叉与第 0 回原地切换开场白；`domain_events.layer (0/1/2)` 中，回合诞生确定性事件原子落 `layer = 0`，正常后场只写 `layer = 1`，重同步仅替换 `layer = 1` 并保留 `layer = 0` 与用户禁用开关，`layer = 2` 的 `user_edit` 永不覆盖；`context-frame.ts` + `entity-gate.ts` + `entity-renderer.ts` 统一 Pass 0/1/2 与 Copilot 准入及渲染。
* **零向后兼容与 `PRAGMA user_version` 版本守卫**：自用迭代引擎不在代码内堆叠旧档/旧字段兼容分支（已清理 `branches` 多分支切换、`WORLD_TICK` 旧事件、无快照降级视图、`ALTER TABLE` 渐进补列与旧目录 A/B 分支）；所有 `.sqlite` 由 [schema-version.ts](./src/server/db/schema-version.ts) 强校验 `user_version`（当前 `SAVE=8, WORLDPACK=2, CANON=1`），改表即递增版本常量并重建文件。
* **v0.7 微内核与统一世界状态**：`WorldPackCapabilities` 提供 `referenceTimeline / storyPhases / calendarAging / regions / worldEntities / entityMetrics / directives` 七项正交开关，缺省全关；`resolveWorldCapabilities` 统一解析，`resolveTargetCharBounds` 保证短句优先与 Pass 1 最低 50 字，无伴侣名使用中性插值。
* **v0.7 动态实体、模块与指令**：`WorldEntityLiveState` 以 `${kind}:${canonicalName}` 为主键，由按 `kind` 分域的 `WorldEntityCanonicalizer` 归一化并在重放中注册；`CustomModuleDef` 仅承载 `kv_map / metric_map / item_list`，活跃模块只入 Pass 2 `L2_hot` 与 Pass 3 `user`；`ConditionSpec + StoryDirective` 以纯声明式条件驱动阶段、规则与结局，Copilot 未开天眼仅透出 `condition_rule`。
* **v0.7 持久化与区域闭环**：`appendTurn` / `replaceTurnSuffixAtomic` 原子写 `layer = 0` 的指令消费与技能扣费，正常后场写 `layer = 1`（未落盘正则技能仅作 `layer = 0` 幂等补录），`resyncTurnAftermath` 仅替换 `layer = 1`；`state.world.region`、`CharacterLiveState.region`、动态 `place.region` 与 `memory_l1.region` 闭环支持多区/无限流，同区记忆温和加权但不硬屏蔽跨区回忆。
* **客户端断连即时中止**：`POST /api/saves/:id/turns/stream` 绑定请求 `AbortSignal` 与 `stream.onAbort`，用户关页或手动点击「中止」立即停止后续阶段及主笔流式请求，避免浪费 token 或写入孤儿回合。

### 4. 三作用域声明式文本转换与美化管线（升维替代 ST 正则）
支持全局 / 预设 / WorldPack 三级叠加：
* **`on_store`**：落盘前净化模型偶发泄漏的 `<think>...</think>` 或尾注；
* **`for_prompt`**：回灌 L1 历史对话给 AI 前隐藏纯观赏块，不改动原存储正文；
* **`for_display`**：流式安全地将特定标签/正则映射为内置语义组件（`scene_banner` / `system_callout` / `info_card` / `chat_bubble` / `letter` / `collapsible`）或样式隔离的 `sandbox_html` 模板；导出 Markdown 自动优雅降级。

### 5. 全透视 6 工作区前端 ＋ 双层通用/专属 GUI
* **6 大工作区（左侧极窄可收起 Rail）**：作品书架（封面/存档/新建·克隆·导入·导出·删除，第 6 区） / 游玩台 / 世界百科工坊（实体/关系/开场白/规则在线查看与编辑） / 预设与规则台 / 记忆与分支档案室（全量 `FloorMemory` 搜索编辑、手动勾销 `Open Loops`） / 透视镜与引擎设置（任意回合完整 L0/L1/L2 Prompt、路由打分与处理流程透视、存档删改、模型与检索策略配置）；**`TurnTrace` 实时管线面板**在推演中逐项推送「输入改写 → 多路召回 → 精排终审 → 档案路由 → Prompt 组装 → 主笔写作」耗时与明细，并在 `context_ready` 到达后（主笔仍在出字时）即可实时弹窗查看完整组装 Prompt 与召回详情；
* **服务端与存档级 UI 状态 + 前端单调状态机**：全局主题/氛围滑块/发送键偏好存 `data/ui-state.json`（`/api/ui-state`，无损单飞 `uiState.ts` 队列），存档级阅读锚点与输入草稿落盘 SQLite `save_ui_state` 并受 `baseTimelineRevision` CAS 保护；前端经 `saveStateReducer.ts` 强校验 `saveId` 与 `timelineRevision`/`contentRevision` 单调合入；游玩台挂载一次并在切工作区时保活；阅读位置用「回合锚点 + 卡片内偏移」记录，锚点落在窗口外时经 `?aroundTurnIndex=` 预载恢复；章节目录复用同一跳转链路并补齐 `?afterTurnIndex=` 向下分页。
* **本地视觉资产**：封面、作品默认背景与分大区背景存 `data/assets/<scope>/`（拒 SVG、≤10MB、白名单防穿越、`nosniff`）；`WorldPackMeta.uiConfig` 仅存资产 id，绝不把大图 base64 塞进 SQLite。
* **90% 声明式题材皮肤/术语/组件布局**（引擎默认中性现代风，`modern_neutral / classic_ink / cyber_terminal / parchment_fantasy` 随卡切换）＋ **10% 受控沙盒微件槽 `uiExtensions`**（`sidebar_tab` & `inline_widget` 跑在 `sandbox="allow-scripts"` iframe + `DreamForgeUI` `postMessage` SDK）。

---

## 四、延伸文档索引

* **上下文生命周期与世界包核心契约（SSOT）**：[./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md)
* **v0.8 创作扩展接口与确定性结算演进方案（`v0.8-lite`，Batch 8A / 8C / 8B-lite 已落地验收）**：[./docs/design/造梦工坊v0.8创作扩展接口与确定性结算演进方案.md](./docs/design/造梦工坊v0.8创作扩展接口与确定性结算演进方案.md)；SDK 速查：[./docs/guides/自定义UI面板SDK开发指南.md](./docs/guides/自定义UI面板SDK开发指南.md)
* **v0.7 统一世界引擎与状态记忆演进方案（`v0.7-rev4`，Batch A–D 已验收）**：[./docs/design/造梦工坊v0.7统一世界引擎与状态记忆演进方案.md](./docs/design/造梦工坊v0.7统一世界引擎与状态记忆演进方案.md)
* **造梦工坊文档与测试命令总索引**：[./docs/README.md](./docs/README.md)
* **v0.6.0 上下文生命周期原子化验收报告**：[./docs/reports/v0.6.0上下文生命周期原子化工程加固验收报告.md](./docs/reports/v0.6.0上下文生命周期原子化工程加固验收报告.md)
* **ST 资产迁移与格式转换速查**：[./docs/guides/ST资产迁移与造梦工坊格式转换指南.md](./docs/guides/ST资产迁移与造梦工坊格式转换指南.md)
* **造梦工坊工程实证与踩坑主库**：[./造梦工坊及小说改编角色卡开发经验文档.md](./造梦工坊及小说改编角色卡开发经验文档.md)
