# 浮生绘（Fusheng）工程总纲与 Agent 协作规范（AGENTS.md）

> **项目定位**：面向**长篇小说改编**与**纯原创设定集**的本地自研 AI 交互文游独立引擎（GitHub 仓库：`Dream-Workshop`）。本项目已完全独立于 SillyTavern，以当前 `造梦工坊/` 目录为唯一工程根目录运行与演进。

---

## 遇到问题先查哪里

| 文件或体系 | 负责回答的问题 |
|---|---|
| [AGENTS.md](./AGENTS.md) | 这个工程应该怎样协作和开发？ |
| [HANDOFF.md](./HANDOFF.md) | 当前做到哪里，接下来做什么？ |
| [ARCHITECTURE.md](./ARCHITECTURE.md) | 引擎整体是怎样设计的？ |
| [核心契约](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md) | 引擎有哪些不可破坏的运行规则？ |
| [创作共识 Skill](./.agents/skills/dreamforge-creation-principles/SKILL.md) | 我们为什么这样设计作品？ |
| [创作指南与规范](./docs/guides/creation/造梦工坊设定集创作总纲与标准流程.md) | 具体应该怎样创作和验收？ |
| [专项 Skills](./docs/README.md) | Agent 执行这项任务时应该遵循什么？ |
| [历史报告](./docs/reports/archive/) | 过去实际验证过什么、踩过什么坑？ |

第一次使用从 [README.md](./README.md) 开始。需要查测试命令或选择技能时，按[文档索引](./docs/README.md)进入对应任务。

## 一、工程目录结构

```text
造梦工坊/
├── AGENTS.md                                      # [本文件] 工程冷宪章、协作铁律与外部素材边界
├── HANDOFF.md                                     # [唯一热状态交接真源 SSOT] 当前版本、状态、待办与文件锚点（≤150行）
├── README.md                                      # 项目总览与快速上手指南
├── ARCHITECTURE.md                                # 核心 6 层上下文架构与五层解耦蓝图
├── 造梦工坊及小说改编角色卡开发经验文档.md          # 引擎调优、记忆边界与 WorldPack 实战避坑主库
├── .env / .env.example                            # 本地模型密钥与可选外部只读素材路径（.env 严禁提交 Git）
├── docs/                                          # 统一文档中心（README.md 总索引 + guides/{creation,product,extensions}/ + design/ + reports/）
├── plugins/                                       # 应用插件源码目录与唯一类型真源（dreamforge-plugin.d.ts）
├── .agents/skills/                                # 12 个项目技能（创作共识/流程/考据/白皮书/验收/制作/迁移/扩展/审查/施工/经验沉淀）
├── src/                                           # TypeScript 全栈源码（shared / server / web）
├── scripts/                                       # 自动化回归套件（suites/）与千轮评测（benchmarks/）
└── data/                                          # 本地运行数据（worldpacks / presets / saves / personas / plugins / assets）
```

---

## 二、外部参考资料与历史归档关系说明

本仓库保持 **100% 通用化与自包含**，不内置特定小说原文或早期 SillyTavern 资产。当本机外层同级目录存在以下只读资源时，仅供**离线制卡、考据建库与历史对照**按需读取：

1. **`../参考资料/`（创作素材与开发参考库，只读）**：
   - 包含长篇小说原著正文与核验 Wiki、题材创作规范、记忆机制研究资料；
   - 当后续需要基于新小说或现有素材编制新的 `WorldPack`、构建只读考据字典（`build-canon-rag.ts`）或运行千轮仿真数据集脚本时，由本机 `.env` 中的 `DF_REFERENCE_DIR`、`DF_NOVEL_SOURCES_DIR`、`DF_NOVEL_DIR` 指定路径读取；
   - **硬约束**：原著正文仅作离线制卡与手动考据原料，**严禁在引擎运行时（Pass 0–3）自动注入主笔上下文**，也严禁将外部版权素材提交到本仓库。
2. **`../SillyTavern资源归档/`（历史资产冻结库，只读）**：
   - 存放早期已封板的 SillyTavern v7.4.2 角色卡源码/成品包（`st_build/`）与历史制卡手册，由 `.env` 中的 `DF_ST_ARCHIVE_DIR`、`DF_ST_BUILD_DIR` 指向；
   - 仅在需要回溯迁移对照或手动离线转换时只读读取（引擎已不再内置任何作品专用导入器，`src/server/importers/` 仅保留通用 `build-canon-rag.ts`），**严禁修改或删除该归档目录内的任何文件**。

---

## 三、核心开发与交付铁律

1. **引擎 100% 通用化与统一微内核架构（零作品硬编码）**：
   - `src/shared/`、`src/server/`（不含 `importers/`）与 `src/web/` 严禁出现具体作品专名、硬编码题材字段或写死的篇幅/风格规则；所有测试门禁（`test:phase3` / `test:phase4`）持续审计。
   - **微内核一统与能力按需插拔**：小说改编与自定义设定集 100% 共用同一引擎内核（按 7 项正交能力开关按需组合，仅小说改编开启 `referenceTimeline` 原著参考轨），严禁拆分为双轨分支；内建能力与创作者扩展按世界包声明动态裁剪编译进上下文（未启用能力 0 字污染）。
2. **主笔纯净写作与状态边界红线**：
   - 全部状态变更唯一归口 Pass 3 后台场记与确定性系统规则（`layer = 0`），**严禁退回让 Pass 2 主笔在正文输出状态更新标签（如 `<UpdateVariable>` / JSONPatch），也严禁引入 EJS / 自由 JS 脚本直接读写状态树或拼装 Prompt**；纯视觉美化标签仅限 `for_display` 与沙盒 iframe 微件。
   - 创作者自定义状态模块严格锁定扁平原子容器（`kv_map` / `metric_map` / `item_list`），Pass 2/3 Prompt 按世界包已启用能力与活跃模块动态裁剪，守住场记单次严格 JSON 高成功率。
   - **应用插件边界（v0.16）**：插件严禁直连宿主 SQLite 或绕过引擎事务修改核心 `LiveWorldState`；剧情相关插件状态仅走 `plugin_turn_states`（仅入 L2 热区），异步回合附件走 `turn_attachments` + `taskToken` + `attachment_revision` 正交通道，非剧情存档级偏好走 `plugin_save_kv`；前端插件仅限 Shadow DOM 挂载槽与 `sandbox="allow-scripts"` 只读 iframe（严禁 `allow-same-origin` 或宿主写入桥）。
   - **开局场景隔离边界（v0.17）**：跨时期多开局统一走 `WorldPack → Scenario（完整独立 initialState）→ Opening（仅局部落点与天气）` 与 `scenarioIds` 全链路隔离；同一历史时期需多视角开局时，优先在离线资产生成层维护「时期历史底稿 + 视角配置 → 派生多个完整独立 Scenario 并做同历史一致差值校验」，**严禁恢复万能 `initialStateOverrides` 或为单一作品硬编码引擎逻辑**。
   - **小说改编三层知识分离、离线工具链与独立盲测红线**：小说改编创作遵循「原著事实 Wiki（可溯源原子事实与证据性质底座）→ 世界观白皮书（裁决与原创扩展）→ WorldPack/Scenario/Preset（引擎可执行资产）」三层解耦；事实提取阶段严禁补设定、脑补未知或静默消解原著矛盾。核心创作理念与三档规则分级（强制规则 / 条件性要求 / 推荐经验）以 [设定集创作总纲](./docs/guides/creation/造梦工坊设定集创作总纲与标准流程.md) 开篇与 §1.4 为唯一真源，保护跨题材自由度。
     - **知识规范与执行方式解耦**：原著 Wiki 数据契约以 [Wiki 构建规范](./docs/guides/creation/原著事实提取与结构化Wiki构建规范.md) 为真源，不绑定特定脚本或调度平台，支持人工、单 Agent 或多 Agent 协作（逐章提取 + 专题研究 + 独立查漏/反证/语义审计）；**严禁简单多数投票**，模型归纳不得独立充当原著证据（复核后仍保留推断性质）。原著 Wiki 现阶段定位于**离线创作工具链**（JSONL + 单源渲染 Markdown + 引文验真脚本），**严禁接入引擎运行时（Pass 0–3）检索或引入新数据库/向量服务**。
     - **离线溯源与零运行时侵入**：`F-xxxx ↔ D-xxxx ↔ 资产 ID` 多对多溯源映射仅保存在离线目录（如 `data/tmp/canon-wiki/`），严禁写入运行时 `WorldPack` 字段或注入主笔上下文。
     - **独立盲测隔离铁律**：盲测执行者必须在全新干净上下文运行，仅输入 C01 规范、模板 A 与目标章原文，**严禁读取 `HANDOFF.md`、历史讨论记录、旧白皮书、审阅答案或 `data/tmp/canon-wiki/` 下的核验备忘**；原始产出必须先固化 SHA-256 哈希至 `manifest.blind_test_freeze` 完成冻结后再做交叉比对。
3. **密钥安全与隐私隔离**：
   - 所有 API Key 仅存放在本地 `.env` 或服务端 `data/engine-settings.json`（连同 `data/personas.json`、`data/plugins/`、`data/saves/` 均已被 `.gitignore` 忽略），严禁硬编码写入源码、文档或终端日志；推送公开仓库前必须确认无个人存档、面具隐私状态或第三方私有资产混入暂存区。
4. **零向后兼容、不计 API 成本与数据库版本守卫**：
   - **正式版长期原则**　DreamForge v1.0.0 是正式产品与数据格式的初始基线。存档库、世界包库、原著考据库、世界包 JSON 和写作预设五项格式从整数 1 开始，各自独立、单调递增。以后即使产品升级到 v2.0.0 或 v3.0.0，也不得重置、跟随产品号同步递增或重复使用已分配的正式格式版本号。
   - **发布号与格式号**　产品发布号只在 [package.json](./package.json) 维护。SQLite 以固定的 `application_id` 区分库类型，配合 `user_version` 检查结构。交换文件必须同时核对正式 `format`、整数版本与完整结构。缺标、错类、开发期旧文件一律拒收。不得在运行时添加兼容分支或给旧库直接改号冒充新库。详见[运行契约](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md)和[版本表](./README.md#版本与文件格式)。
   - 本引擎为本地自用持续演进项目，**无需保留旧格式、旧字段、已淘汰开关的向后兼容分支或 `ALTER TABLE` 渐进迁移逻辑**，也不得为省模型费而跳过真模型验证或阉割召回精度。
   - 全部 SQLite 存储（`SaveStore` / `WorldPackStore` / `CanonRagStore`）统一受 [src/server/db/schema-version.ts](./src/server/db/schema-version.ts) 的 `PRAGMA application_id` 与 `PRAGMA user_version` 双重守卫：调整表结构或不兼容字段时**必须同步递增对应 `*_SCHEMA_VERSION`**；旧文件版本不匹配时直接报错拒绝加载，由用户删除重建。
5. **文档、方案三态命名、进度标记、测试报告与脚本归口**：
   - 根目录纳入版本管理的 Markdown 仅保留 `AGENTS.md`、`HANDOFF.md`、`README.md`、`ARCHITECTURE.md`、`造梦工坊及小说改编角色卡开发经验文档.md` 五份常驻文件，**严禁在根目录新增零散 `.md` 文件**；其余文档按用途归入 `docs/guides/`、`docs/design/`、`docs/reports/`（同一大版本的验收与对比合并为单一主报告），并同步更新 [docs/README.md](./docs/README.md)。
   - **方案三态前缀实时命名铁律与归档分区（`docs/design/`）**：所有设计/施工方案文件**必须**携带三态前缀之一——`[未开工]`（定稿待动工）、`[正在进行]`（已进入编码/调试/验收阶段）、`[已完成]`（全部子项 `[√]` 且验收通过）；**常驻核心契约 [CONTEXT_AND_WORLDPACK_CONTRACT.md](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md) 不加状态前缀**。任何方案一旦发生状态切换，**必须第一时间使用 `git mv` 重命名**；验收通过翻转为 `[已完成]` 后及时迁入 `docs/design/archive/`（对应验收主报告随大版本封板归入 `docs/reports/archive/`），保持 `docs/design/` 一级目录仅放 `CONTEXT_AND_WORLDPACK_CONTRACT.md` 与当前活跃的 `[未开工]` / `[正在进行]` 方案，并同步更新 `docs/README.md`、`HANDOFF.md` 及全仓跨文档链接（Windows PowerShell 操作含 `[...]` 文件名时必须用 `-LiteralPath` 防通配符误匹配）。
   - 凡落盘于 `docs/design/` 的改造/修复方案，**每个问题项、批次子项、路线表行与验证条目之前必须显式标明 `[ ]`（待完成）或 `[√]`（已完成）**，随施工即时更新。
   - 自动化脚本一律归入 `scripts/suites/` 或 `scripts/benchmarks/` 并注册到 `package.json` 及 [docs/README.md](./docs/README.md)；评测基准与 JSON 归档于 `data/benchmarks/`（基线文件以版本/模型后缀固定命名，日常复跑输出 `*-latest.json`）。
6. **数据存储全本地服务端化（严禁浏览器业务存储）**：
   - 全部持久化数据（存档、世界包、资产、主题偏好、草稿、阅读位置等）一律存储在本地服务端（SQLite 或 `data/`），**严禁使用 `localStorage` / `sessionStorage` / `IndexedDB` 存放业务数据**（唯一必要例外：服务端不可达时前端日志补传队列 `src/web/logger.ts` 的临时断网缓冲）。新增偏好/草稿类状态统一走 `/api/ui-state` 落盘 `data/ui-state.json`。
7. **上下文与世界包契约守卫（含架构/交接必审门禁）**：
   - 凡改动上下文编排（Pass 0–3 / Copilot）、历史记忆（L0/L1/L2/FTS/向量）、状态投影、路由、导演或 WorldPack 导入/校验相关代码，动工前必须先核对 [CONTEXT_AND_WORLDPACK_CONTRACT.md](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md) 中的 **数学不变量、状态转换矩阵、生命周期铁律、WorldPack 正交契约与「契约影响五问」**；改动后必须通过 `pnpm run test:invariants`、`pnpm run lint:worldpack`、`pnpm run test:plugins` / `pnpm run plugin:check`（核心回归推荐 `pnpm run verify:all`，不包含 `plugin:check`、`test:studio-tools` 等独立专项）。改动任何文档、技能或路径后必跑 `pnpm run test:docs`（若本机 `tsx` 缺失可先 `pnpm install` 或直接以 `node scripts/suites/verify-docs.ts` 校验）；涉及千轮基准评测前必跑 `pnpm run check:bench`；改动离线 Wiki 原型脚本必跑 `pnpm run test:canon-wiki`。
   - **契约文档同步铁律**：每次进行架构升级、数据结构/能力模型调整，或执行跨会话交接时，必须主动评估并按需更新 [CONTEXT_AND_WORLDPACK_CONTRACT.md](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md)（以及 [ARCHITECTURE.md](./ARCHITECTURE.md) / [docs/README.md](./docs/README.md)），保持契约正文 100% 反映当前已验收生效的运行真源（未实施规划保留在 `docs/design/` 各自方案中，待验收通过后再正式合入），杜绝文档滞后或内部自相矛盾。
8. **方案反过度设计、审查分级收口与源码级完备复核**：
   - **反过度设计红线**：引擎只交付通用底座与单点高杠杆原语，不内置具体玩法前端模板或历史专用兼容导入器；设计新特性前先审视是否会与 `layer = 0/1/2` 事件分层、异步 `backgroundAftermath` 及回滚/重续/重同步形成多入口交叉状态机——能用单点机制吃掉 80%+ 收益的，严禁铺开多层状态机。
   - **审查三层定级与反纸面死循环**：审查/复核结论必须拆成三层写明：①**代码事实**（路径、行号、能否稳定复现）；②**触发与生命周期**（单点快照、持续时长、是否自愈）；③**产品定级**（是否违背契约或缺少显式补救入口），并严格区分 **「架构/真实逻辑 Bug（必须改方案或必修）」**、**「5–10 行常规施工细节（开工顺手带过，严禁以此反复触发 `revN` 纸面重写）」** 与 **「极端低概率假设（直接略过，严禁鸡蛋里挑骨头）」**。同一设计方案经 1–2 轮源码级复核且无架构硬伤后即应强制封盘开工，杜绝脱离实操的纸面审查死循环。
   - **源码级完备复核纪律**：凡评估方案或删改路由/类型/符号，必须基于真实源码做证据核验，且全仓引用排查必须**递归扫描** `src/`、`scripts/`、`package.json` 与 `docs/`（Windows PowerShell 严禁用浅层 `src\**\*.ts` 漏检深层子目录，必须使用 `Get-ChildItem -Recurse` 或等价递归工具）。第三方施工方案编写遵循 `.agents/skills/dreamforge-exec-spec/SKILL.md`（外包改造推荐拆分为**单批 ≤ 500 行、单批跑绿 `pnpm run verify:all`**），专用审查验收流程遵循 `.agents/skills/dreamforge-audit/SKILL.md`。
   - **实机验证分层**：真实 API / 真实存档冒烟必须使用 `VACUUM INTO` 热备副本 + 隔离临时 `data/` 目录，**严禁直接写入原存档**；报告必须区分**已实测 / 夹具复现 / 仅源码推断**并列出未覆盖清单；严禁以短程针对性实测（如 12–16 回合）结论替代长程稳定性结论。作品卡重制与实测中若暴露涉及新增引擎能力、改变架构或扩大通用契约的问题，必须独立记录并汇报，严禁借单作品创作擅自扩大工程范围；具体版权作品的独立创作源文档与含原文短引的提取产物（如原著 Wiki、世界观白皮书）仅存放在 `.gitignore` 忽略目录（如 `data/tmp/`）或会话 Artifact，严禁提交入通用引擎仓库。
9. **阶段交付人话报告与编译后自动重启交付**：
   - 每次完成阶段性改造与测试验收后，主动向用户输出**不讲晦涩代码、直接说人话的改造与测试总结报告**（以前什么痛点 → 改成了什么样 → 实测成绩与抓出的坑 → 下一步）。
   - 每次完成前后端源码改动并通过 `pnpm run build`（或 `pnpm run verify:all`）后，**必须执行 `pnpm run server:restart` 停止旧版服务进程、后台拉起最新版并将控制台日志统一输出至 `logs/server-console*.log`，再核验 `GET /api/health` 返回最新版本号与 HTTP 200 后交付**。
10. **跨会话交接协议**：
   - 新会话默认先读根目录 `AGENTS.md` + `HANDOFF.md`，再按任务查[文档与测试索引](./docs/README.md)或对应真源。若环境提供 `session-handoff`，可配合使用。
   - `HANDOFF.md` 保持 `≤ 150` 行原位覆写。每次交接会话更新 `HANDOFF.md` 时，必须把**「是否需要更新产品契约文档 `CONTEXT_AND_WORLDPACK_CONTRACT.md`」**与**「`docs/design/` 方案状态前缀（`[未开工]`/`[正在进行]`/`[已完成]`）及内部 `[ ]`/`[√]` 是否实时同步」**作为必检项核验并在交接面板注明同步状态；同时核实磁盘与 Git 实况（区分已提交与工作区未提交变动）、确保页首前 12 行含当前发布基线（`DreamForge v<version>`）、所有相对链接有效且严禁泄露真实作品敏感词或盲测答案，并通过 `verify-docs.ts` 校验。
   - 工程避坑与调优经验归档至 `造梦工坊及小说改编角色卡开发经验文档.md`（按项目技能 [st-card-lessons](./.agents/skills/st-card-lessons/SKILL.md) 执行）。
   - 用户确认可复用的创作共识时，按 [dreamforge-creation-principles](./.agents/skills/dreamforge-creation-principles/SKILL.md) 回填对应指南与判断依据。讨论提议、单作选择、盲测答案不写进通用规则。创作流程仍由 [dreamforge-creation-director](./.agents/skills/dreamforge-creation-director/SKILL.md) 统筹。
   - 本机既有的 ChatGPT 会话交接文件仅供用户指定时回查，保持 Git 忽略，不作为工程进度依据。创作指南按 `docs/guides/creation/`、产品与迁移按 `product/`、扩展开发按 `extensions/` 归类。调整路径后递归检查文档、技能及测试里的文件读取点，运行 `pnpm run test:docs` 和受影响的专项套件。
11. **子代理模型指定铁律**：
    - 调用子代理时，**必须显式指定使用 `deepseek-v4.1-flash` 模型**（不得静默沿用默认 `inherit` 或擅自改用其他模型）。
    - 若当前运行环境的可用模型列表中**不存在 `deepseek-v4.1-flash`**（或调用不可用/报错），**严禁静默降级或自行切换其他模型**，必须立即向用户报告，待用户确认后再继续。
