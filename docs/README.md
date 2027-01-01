# 浮生绘 · 文档与测试入口

[使用手册](./guides/product/造梦工坊产品与创作手册.md) · [设定集创作总纲](./guides/creation/造梦工坊设定集创作总纲与标准流程.md) · [开发架构](../ARCHITECTURE.md) · [运行契约](./design/CONTEXT_AND_WORLDPACK_CONTRACT.md) · [当前交接](../HANDOFF.md)

**DreamForge v1.0.0** · [发布号与文件格式对照](../README.md#版本与文件格式) · [健康检查](http://127.0.0.1:3789/api/health)

应用图标　[浮生绘人物头像](../src/web/public/fusheng.png) · [侧栏与浏览器标签页小图标](../src/web/public/fusheng-64.png)

## 按任务选择资料

| 我要做什么 | 从哪里开始 | 按需使用的技能 |
|---|---|---|
| 游玩、设置、管理存档 | [产品手册](./guides/product/造梦工坊产品与创作手册.md) | 无需创作流程 |
| 立项、选择创作路径 | [A01 总纲](./guides/creation/造梦工坊设定集创作总纲与标准流程.md) §8 收录全部指南与技能 | [流程统筹](../.agents/skills/dreamforge-creation-director/SKILL.md) |
| 讨论取舍、复盘与更新共识 | 总纲开篇、B01、B02 | [创作共识](../.agents/skills/dreamforge-creation-principles/SKILL.md) |
| 核实原著、设计世界、验收作品 | [创作指南](./guides/creation/)中的 C01、C02、C04 | [原著考据](../.agents/skills/dreamforge-canon-wiki/SKILL.md) · [白皮书](../.agents/skills/dreamforge-whitepaper/SKILL.md) · [质量验证](../.agents/skills/dreamforge-quality-verify/SKILL.md) |
| 制作资产或迁入旧卡 | [资产规范](./guides/creation/创作工坊资产Schema与开发规范.md) · [迁移指南](./guides/product/ST资产迁移与造梦工坊格式转换指南.md) | [世界包](../.agents/skills/dreamforge-worldpack/SKILL.md) · [预设](../.agents/skills/dreamforge-preset-rules/SKILL.md) · [迁移](../.agents/skills/dreamforge-st-migrate/SKILL.md) |
| 开发扩展 | [微件 SDK](./guides/extensions/自定义UI面板SDK开发指南.md) · [应用插件](./guides/extensions/应用插件开发指南.md) · [插件源码](../plugins/README.md) | [扩展选型](../.agents/skills/dreamforge-extensions/SKILL.md) |
| 维护应用、审查方案 | [工程规则](../AGENTS.md) · [架构](../ARCHITECTURE.md) · [工程经验](../造梦工坊及小说改编角色卡开发经验文档.md) | [审查](../.agents/skills/dreamforge-audit/SKILL.md) · [施工方案](../.agents/skills/dreamforge-exec-spec/SKILL.md) · [经验沉淀](../.agents/skills/st-card-lessons/SKILL.md) |

### 创作阅读路线

| 我要做什么 | 推荐阅读顺序 |
| :--- | :--- |
| **纯原创设定集** | [总纲 A01](./guides/creation/造梦工坊设定集创作总纲与标准流程.md) → [原创方法论 B01](./guides/creation/原创设定集创作方法论与范式指南.md) → [白皮书规范 C02](./guides/creation/世界观白皮书编写与审阅规范.md) → [资产 Schema C03](./guides/creation/创作工坊资产Schema与开发规范.md) → [质量验证 C04](./guides/creation/设定集质量验证与实测规范.md) |
| **长篇小说改编** | [总纲 A01](./guides/creation/造梦工坊设定集创作总纲与标准流程.md) → [原著改编方法论 B02](./guides/creation/原著改编类设定集创作方法论与范式指南.md) → [原著 Wiki 规范 C01](./guides/creation/原著事实提取与结构化Wiki构建规范.md) → [白皮书规范 C02](./guides/creation/世界观白皮书编写与审阅规范.md) → [原著实战指南 D02](./guides/creation/长篇原著改编设定集创作实战指南.md) → [C03](./guides/creation/创作工坊资产Schema与开发规范.md) / [C04](./guides/creation/设定集质量验证与实测规范.md) |
| **旧卡 / 世界书重制** | [总纲 A01](./guides/creation/造梦工坊设定集创作总纲与标准流程.md) → [旧资产重制方法论 B03](./guides/creation/已有角色卡与世界书重制方法论.md) → [ST 迁移指南](./guides/product/ST资产迁移与造梦工坊格式转换指南.md) → [C02](./guides/creation/世界观白皮书编写与审阅规范.md) → [C03](./guides/creation/创作工坊资产Schema与开发规范.md) / [C04](./guides/creation/设定集质量验证与实测规范.md) |
| **阶段 4 引擎资产制作** | [白皮书交接包 C02 §6](./guides/creation/世界观白皮书编写与审阅规范.md) → [资产 Schema C03](./guides/creation/创作工坊资产Schema与开发规范.md) → [自由推演实战指南 D01](./guides/creation/长篇自由推演设定集创作实战指南.md) → Skills：dreamforge-worldpack / dreamforge-preset-rules |
| **阶段 5 验收与排障** | [质量验证规范 C04](./guides/creation/设定集质量验证与实测规范.md) → [原创方法论 B01 §9](./guides/creation/原创设定集创作方法论与范式指南.md) → Skill：dreamforge-quality-verify |

### 进度与历史

- [浮生绘 v1.1.0 产品体验升级与前后端优化方案](./design/%5B未开工%5D浮生绘v1.1.0产品体验升级与前后端优化方案.md)为 `[未开工]`。A–H 八批分别覆盖可靠性、术语、书架与开局、游玩、设置、创作、性能和前端拆分。当前发布版仍为 DreamForge v1.0.0。
- [创作体系与原著 Wiki 总控方案](./design/%5B正在进行%5D造梦工坊创作体系与原著Wiki规范建设方案.md)为当前活跃方案。阶段一已交付。Wiki 工具修补、试点与旗舰重制仍待决定。
- [已完成方案](./design/archive/) · [历次验收报告](./reports/archive/) · [版本沿革](./reports/archive/版本沿革.md) · [三范式实测基线](./reports/archive/v0.16.0原创三范式叙事基线实测报告.md)。归档中的旧版本、命令与成绩仅说明当时情况。当前有效行为查运行契约与源码。

## 测试与维护

从仓库根目录执行。完整脚本定义见 [package.json](../package.json)。开发启动用 `pnpm run dev`，构建后启动用 `pnpm run start`。离线考据库命令 `pnpm run build:canon` 与 Wiki 工具分开维护。

- **文档与技能**用 [`pnpm run test:docs`](../scripts/suites/verify-docs.ts)。变更 C03 模板还要跑 `test:studio-tools`，修改微件 SDK 示例再跑 `test:phase4`。
- **核心工程**用 `verify:all`。创作工具、插件清单、插件专项、Wiki 夹具和真实模型各有独立命令。Phase 1–5 需要本机样本世界包，部分测试在工程数据目录建临时资产、写入后恢复设置。使用独立工作副本和临时 data，真实存档只用 `VACUUM INTO` 副本。
- **千轮评测**先用 [`pnpm run check:bench`](../scripts/suites/check-benchmarks.ts)。`test:quick` 含 Phase 5，跳过真实主笔仍需压力库。缺库、缺样本或版本不符时先解决前置条件，不要用旧成绩判定当前质量。

### 1. 日常研发与快速回归

| 命令 | 脚本路径 | 耗时与消耗 | 用途 |
| :--- | :--- | :---: | :--- |
| `pnpm run verify:all` | `package.json` | 耗时随环境变化，含 Jev 探测 | **全量回归**　`tsc --noEmit` + `lint:worldpack` + `test:text-llm` + `invariants` + `batch-d` + `lifecycle` + `rollback` + `v2` + `test:plugins` + `phase3` + `phase4` + `vite build`。串行运行，隔离要求见上文 |
| `pnpm run plugin:check` | [check-plugin.ts](../scripts/suites/check-plugin.ts) | ~1s / 无 API | **应用插件静态检查**：目录与 `manifest.id` 大小写全等、Manifest Schema、入口存在性与安全相对路径、`node --check` 语法检查、禁区模式扫描（子进程/SQLite/浏览器存储/eval/allow-same-origin/宿主密钥）；可传 `plugins/<id>` 或 `plugins` 目录 |
| `pnpm run df` | [studio-cli.ts](../scripts/suites/studio-cli.ts) | 即时 / 无模型费 | **创作工坊本地 CLI**：复用 [studio-bridge.ts](../scripts/suites/studio-bridge.ts)，支持离线校验（WorldPack JSON v1 / Preset v1）、插件脚手架与体检，以及通过 HTTP API 增量管理场景/词条/关系/开场白、运行 26 项 `lint` 与 0 费 `simulate`（支持 `--scenario` / `--opening`，不直连 SQLite） |
| `pnpm run canon:wiki` | [canon-wiki-cli.ts](../scripts/suites/canon-wiki-cli.ts) | 即时 / 无模型费 | **原著 Wiki 通用离线 CLI**：复用 [canon-wiki-lib.ts](../scripts/suites/canon-wiki-lib.ts)，支持 `validate`（结构/权限隔离/原文短引逐字验真/偏序环检测/盲测冻结哈希）、`slice`（reader/objective/epistemic 三视角历史切片）、`render`（单源渲染 Markdown Wiki）与 `trace-impact`（离线溯源影响扫描） |
| `pnpm run test:canon-wiki` | [verify-canon-wiki.ts](../scripts/suites/verify-canon-wiki.ts) | ~3s / 无模型费 | **原著 Wiki 参考原型脱敏夹具回归（T1–T20，可选参考原型）**：覆盖基础三视角切片、原文验真、阶段 1/2 权限隔离、行序无关、偏序分支汇合恢复、阶段 1 缺失与跨章/悬空引用、盲测冻结完整性、循环/自引用归纳拦截、时间区间倒置、读者视角结构/摘要防剧透与间接溯源影响传导（阶段二 2.1 已修补全部 9 项缺陷） |
| `pnpm run mcp` | [studio-mcp.ts](../scripts/suites/studio-mcp.ts) | 常驻 stdio / 无模型费 | **零依赖 Stdio MCP Server**：暴露 17 个高内聚创作工坊工具（JSON-RPC 2.0 NDJSON，含 `df_worldpack_scenarios`），供 Claude Desktop / IDE Agent 安全操作创作工坊 |
| `pnpm run test:studio-tools` | [verify-studio-tools.ts](../scripts/suites/verify-studio-tools.ts) | ~6s / 无模型费 | **创作工坊工具链隔离回归**：T-Bridge 离线校验与插件脚手架、T-CLI 子进程端到端、T-MCP 真实 stdin/stdout NDJSON 协议交互与鉴权 401 验证 |
| `pnpm run test:plugins` | [verify-plugins.ts](../scripts/suites/verify-plugins.ts) | ~20s / 无真实模型费 | **v0.16 应用插件系统回归 PL-01 ~ PL-25**：事务 A 原子落盘、重放与到期、删回/重续/分叉/重抽场记/切开场白、媒体 Range 与孤儿清理、插件禁用/删除、心跳超时熔断、Copilot 并行附件、隔离与安全模式、两轮主审核补测（PL-23），以及工程化补完回归（PL-24 服务端 SDK 闭环/`plugin.state_updated`/`prose_done.pluginStates`/启用集过滤 与 PL-25 前端 Runtime SDK/`{ update, unmount }` 原地句柄/子模块语法检查）；全程隔离临时目录与本地 Mock LLM |
| `pnpm run test:hypno-link` | [verify-hypno-link.ts](../scripts/suites/verify-hypno-link.ts) | ~15s / 无真实模型费 | **HYPNO·LINK 应用插件专项回归（R1-A ~ R1-F）**：8 术式状态转换、预算裁剪与空闲 0 字节、隔离服务端配置/清空/心声附件/STALE_TASK_TOKEN/删回/重续/分叉/删除插件、前端视图与控制器运行时回归、`host_process` 子进程冒烟与前端静态契约；全程隔离临时目录与本地 Mock LLM |
| `pnpm run server:restart` | [restart-server.ts](../scripts/suites/restart-server.ts) | ~2s / 无 API | **统一服务重启与健康核验**：停止当前监听端口旧进程、后台启动新版 `src/server/index.ts`（控制台日志统一写 `logs/server-console*.log`）并轮询 `/api/health` HTTP 200 |
| `pnpm run typecheck` | — | ~2s / 无 API | 全量 TS 类型检查（覆盖 `src/` 与 `scripts/`） |
| `pnpm run build` | — | ~4s / 无 API | Vite 前端打包 + TS 校验 |
| `pnpm run test:quick` | `scripts/suites/*` | ~45s / 无主笔费 | **含千轮数据的回归**：H-1–H-12 加固对抗 + v2 记忆回归 + Phase 3 CRUD + Phase 4 沙盒/ST 零污染 + Phase 5 千轮检索与 0 硬编码（Phase 5 需要版本匹配的压力库，先查 `check:bench`） |
| `pnpm run test:lifecycle` | [verify-lifecycle-hardening.ts](../scripts/suites/verify-lifecycle-hardening.ts) | ~15s / 无模型费 | **v0.6.0 生命周期加固对抗套件 H-1–H-12**：HTTP 并发锁/分叉/回滚、受保护槽防 `setValue`、7 入口统一准入、Deep Cast 同步、`domain_events.layer`、L2 非空与 abort 截断、Turn-0 切开篇全清、前端单调 reducer 与无损单飞 `uiState` |
| `pnpm run test:v2` | [verify-memory-v2.ts](../scripts/suites/verify-memory-v2.ts) | ~5s / 无模型费 | 当前 Schema v1 守卫、`#1–#9`、隐患 `A–E`、Batch 6A/6B/6C + Batch 7 + v0.4.7 审查修复 + 互斥锁 **19/19** |
| `pnpm run test:rollback` | [verify-timeline-rollback.ts](../scripts/suites/verify-timeline-rollback.ts) | ~5s / 无模型费 | **v0.5.0 线性时间线与回滚对抗套件 R-T1–R-T9**（50 切点全表清零与前缀等价、1200 轮深链单句级联、重续零未来泄露、中止/失败/冲突无损、迟到 Pass 3/UI CAS/`SaveBusyError`、`VACUUM INTO` 物理分叉隔离、L2 防重/Abort/人工记忆锁、切开篇清 Copilot、Copilot Abort+Await 与状态清理） |
| `pnpm run test:lifecycle-live` | [verify-live-context-lifecycle.ts](../scripts/suites/verify-live-context-lifecycle.ts) | ~6m / 真实模型 | **v0.5.0 真模型上下文生命周期全链路（Live A–E）**：实跑 T1–T3 金丝雀→物理分叉推进→`deep` 重续零旧档/快照泄露→物理回滚状态等价+真 Copilot 零未来泄露+重开推进；加 `-- --with-http` 并发测 `127.0.0.1:3789` HTTP 400/409 `SAVE_BUSY`/`REVISION_CONFLICT` 与切开篇清理 |
| `pnpm run test:text-llm` | [verify-text-llm.ts](../scripts/suites/verify-text-llm.ts) | ~1s / 无模型费 | **v0.11 三协议文本 LLM 离线回归**：本机 Mock Server 验证 `anthropic_messages` / `openai_chat` / `openai_responses` 非流式与缓存 Usage、严格 JSON、SSE Thinking 隔离、`response.failed`、4xx 不重试、`AbortSignal` 与 `draftModels` 无副作用探测 |
| `pnpm run test:invariants` | [verify-invariants.ts](../scripts/suites/verify-invariants.ts) | ~15s / 无主笔费 | **核心契约对抗测试 T1–T105**（覆盖生命周期/WorldPack v1/Save v1/Preset v1 单一真源契约、PMI+PPR/逃生舱 T46–T49、剧情推进与双形态呼吸导演 T50–T55、场记严审重抽/动态主角持有/身份隔离/长档窗口外重抽 T56–T63、缓存诊断/卷宗锚点/多跳取证与畸形环境变量安全降级 T64–T68、v0.13 交互契约 T69–T73、v0.14 创作工坊重组/叙事模式真值表 T74–T77、v0.15 `{{user}}` 全链路/全状态对齐/L0 同源与面具冻结隔离 T78–T83、v0.16 插件 L2 隔离/确定性重放/附件版本解耦/分叉媒体隔离 T84–T87、全站缺陷修复与清空/封顶/收据序列化回归 T88、`OPEN_LOOP_UPSERTED` 局部更新保真与 `evaluateEntityAccess` 准入矩阵回归 T89，基线实测四项通用缺陷回归 T90：`pendingCue` 失效清理与 `breathe` 去火花、`currentFocus` 显式清空、跨区对齐与 Pass 3 JSON 单次重试，以及 v0.17 Scenario 架构回归 T91–T105：双场景零串线、`scenarioIds` 隔离与不压缩、第 0 回跨场景切换、`/simulate` 等价与 `baseSaveId` 守卫、删除场景 409/400 守卫、JSON v1 闭环与开发期文件拒收、分叉继承 `scenario_id`、26 项 Linter 新规则、原子创建与最后开场白保护、独占资产禁止自动共享、T102 三种数据库双标识与开发期同号文件拒读、升格默认隔离、同阶段金丝雀零泄露、极简最小能力包体检） |
| `pnpm run test:batch-d` | [verify-batch-d.ts](../scripts/suites/verify-batch-d.ts) | ~4s / 无模型费 | **v0.7 Batch D 全栈体验闭环验收**：5 套开局模板创建与 0 error/warn 体检、确定性 `state-events` 微调与模块休眠/指令核销、实体/NPC 固化升格与 409 重名防线/显式 `merge`、`POST /api/worldpacks/:id/lint` 无副作用草稿预检 |
| `pnpm run lint:worldpack` | [lint-worldpacks.ts](../scripts/suites/lint-worldpacks.ts) | ~1s / 无 API | WorldPack **26 项**静态契约体检门禁（v0.17 新增 `UNKNOWN_SCENARIO_REF` / `SCENARIO_WITHOUT_OPENING` / `SCENARIO_STATE_INVALID`；`error=0` 方可通过；严格零向后兼容，旧版结构直接抛出 `SchemaVersionError` 失败） |

### 2. 分阶段全量套件（含真实 LLM 主笔/场记调用）

| 命令 | 脚本路径 | 覆盖范围 |
| :--- | :--- | :--- |
| `pnpm run test:phase1` | [verify-phase1.ts](../scripts/suites/verify-phase1.ts) | P1.0–P1.5（`4→8`/`6→12` 分区、别名归一化、乐观锁、L2 归档、21 轮实跑 + 润色重场记；可加 `-- --skip-live-writer` 跳过主笔） |
| `pnpm run test:phase2` | [verify-phase2.ts](../scripts/suites/verify-phase2.ts) | WorldPack v1、核心文件 0 硬编码、Preset v1 七槽编译器、三作用域规则、RouterProvider、纯原创科幻卡实跑（`--skip-live-writer` 跳过第六项，前五项仍含 Jev 探测） |
| `pnpm run test:phase3` | [verify-phase3.ts](../scripts/suites/verify-phase3.ts) | 全源码 0 硬编码、M1-0 150 条独立静态路由清单（v0.17 移除 `PATCH /initial-state` 并新增 7 条 Scenario 路由）与双实例隔离、3 套核心主题皮肤切换、全套 REST CRUD、`PUT /presets/:id/default` / `409 PRESET_IN_USE` / `LAST_MODULE_PROTECTED` / JSON v1 `scenarios[]` / `bundledPreset` 导入导出与开发期文件拒收、Preset v1 CRUD/Preview、`tree?toc=1`/`search?matchIn`/收藏过滤、PATCH 批量草稿/场景初始态 `initialStatePatch`/`sidebarDefaultOpen`/模型连通体检端点，v0.16 `[3.6]` 缺陷修复全链路 HTTP 回归，以及工程化加固 R1（局域网无状态 Cookie 鉴权闭环与限流、预设强删回退、损坏存档 `unreadableSaves`、严格 Zod 与畸形 JSON 统一 400、500 脱敏 `requestId`、词条仅认 `activationPolicy`） |
| `pnpm run test:phase4` | [verify-phase4.ts](../scripts/suites/verify-phase4.ts) | 全源码 0 硬编码、iframe 沙盒审计、SDK 编译、7 种组件 React 渲染与 Markdown 降级、P4-R2/R4 三切片隔离与折叠、M2-0/M2-1 三切片/开场白同源预览/玩法开关合卡/叙事模式源码防线、DAG 投影、ST 原有资产零污染 |
| `pnpm run test:phase5` | [verify-phase5.ts](../scripts/suites/verify-phase5.ts) | 源码零作品硬编码 + `tiered_auto/adaptive` + 1000 轮三线高潮/隐喻/10 负例 + 千轮真主笔校准（可加 `-- --skip-live-writer`） |
| `pnpm run playtest` | [smoke-playtest.ts](../scripts/suites/smoke-playtest.ts) | 单轮隔离实机冒烟：真实存档只读 `VACUUM INTO` + 临时 `data/`，验证主笔流式与真实场记闭合，源存档零修改 |

### 3. AI 源码上下文导出

- **命令**：`pnpm run export:ai`，脚本 [export-source-for-ai.ts](../scripts/suites/export-source-for-ai.ts)，无 API 调用。
- **默认范围**：`src/` 运行时源码（不含 `src/server/importers/`）、构建配置、`.env.example`、工程总纲/架构/交接/文档索引、核心契约文档及导出脚本本身。
- **可选范围**：`--with-tests` 附加回归测试；`--with-importers` 附加通用考据导入器；`--all-docs` 附加全部历史设计/验收文档；`--output <路径>` 自定义输出。
- **安全边界**：永不读取 `.env`、运行设置、存档、数据库、日志、依赖、构建产物与基准数据；默认输出 `data/ai-context/dreamforge-source.txt`，已加入 `.gitignore`。

### 4. 千轮基准建库与深度压测（`scripts/benchmarks/`）

| 命令 | 脚本路径 | 用途 |
| :--- | :--- | :--- |
| `pnpm run bench:build` | `build-p5-datasets.ts` + `build-p5-r2-dataset.ts` | `--force` 重建三份 1,000 轮基准 SQLite（使用当前 `SaveStore` Schema v1，含 4096 维真实向量） |
| `pnpm run bench:exams` | [eval-p5-r2-writer-exams.ts](../scripts/benchmarks/eval-p5-r2-writer-exams.ts) | 200/500/999 轮 `6→12` Token 曲线 + 3 场千轮真主笔大考（输出 `p5-r2-writer-exams-latest.json`） |
| `pnpm run bench:r2` | [eval-p5-r2-matrix.ts](../scripts/benchmarks/eval-p5-r2-matrix.ts) | 48 题 8 维度单并发纯净消融矩阵（Exp 1–4；可加 `-- --skip-step5`） |

### 基准数据的保留与重建

`data/benchmarks/` 属于本地忽略区。三个千轮库的文件名与消费方见预检脚本。当前存档版本以 [schema-version.ts](../src/server/db/schema-version.ts) 为准。预检核对文件头的 application_id 和 user_version，不证明内容完整、模型可用或分数可比。

- `bench:build` 内含 `--force`，会替换现有数据库。先保存热备或在独立副本重建，确认具备对应世界包、原文目录和模型服务。不要手改 `user_version`。
- 保留带版本和模型名的 JSON 作为历史证据。`p5-r2-final-prod48-report.json` 仍被矩阵脚本用作对照。旧 `*-report.json` 与 `*-latest.json` 不代表现版通过；复跑前保留仍需对比的结果。新文档避免链接到仅本机存在的文件。
