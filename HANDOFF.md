# HANDOFF（造梦工坊 · 当前会话交接面板）

> **更新时间**：2026-12-24 ｜ **当前版本**：`DreamForge v0.17.0`（SAVE 11 / WORLDPACK 7 / CANON 1 / PRESET 5 / JSON v6 / 150 路由）｜ **同步状态**：v0.17.0 Scenario 架构主审验收、查漏补缺、方案正式归档及 **3 个本机旧版 v6 世界包升级至 v7** 已全部完成（`wp_shuangti_xianzi` 已拆分为 2 个独立 Scenario，原 v6 文件备份于 `data/backups/pre-v017-worldpacks/`），临时 `SchemaVersionError` 跳过分支已全部清除、恢复严格零向后兼容门禁；**Git 未提交**；旧 `data/saves/` 与外层只读目录未改动。
> **激活阶段**：v0.17.0 Scenario 架构已正式封板归档（`docs/design/` 无活跃 `[正在进行]` 方案）；下一阶段进入**《修仙：圣宗仙子是我小号》WorldPack 与专属预设创作**（可按新 Scenario 架构设计多个跨时期开局场景）。
> **契约与方案同步**：`CONTEXT_AND_WORLDPACK_CONTRACT.md`、`ARCHITECTURE.md`、`docs/README.md`、`README.md`、`创作工坊资产Schema与开发规范.md`、`造梦工坊产品与创作手册.md`、`ST资产迁移与造梦工坊格式转换指南.md`、两份创作指南与 `.agents/skills/dreamforge-st-migrate/SKILL.md` **均已同步** v0.17.0 / WP=7 / SAVE=11 / JSON v6 / 26 项 Linter / 17 MCP 工具 / 150 路由 / `T1–T105`；**`[已完成]v0.17.0共享世界设定与独立开局场景Scenario架构设计方案.md`** 已迁入 `docs/design/archive/`。

## 1. 立即执行清单（Next Action）
- [ ] **读原著与确定长线骨架**：只读读取 `../参考资料/创作素材/小说原著/修仙：圣宗仙子是我小号`（56 章，仅提炼设定、人物、势力与文风，**绝不照搬原著剧情**）。
- [ ] **设计并编写原生 WorldPack JSON v6（非原著线）**：按已拍板设定构建——关闭 `referenceTimeline`、采用原著命名、核心机制 **`「一魂双体 · 单焦点随时切身」`**（原生 `customModules` `kv_map` + `epistemicFacts`）；跨时期多开局使用 `scenarios[]` 完整独立 `initialState` + `scenarioIds` 历史前提隔离。
- [ ] **蒸馏文风并编写专属写作预设（Preset v5）**：在 `dreamforge-native` 通用预设基础上派生专属预设，兼顾前期「轻松稳健修仙 + 错位轻喜剧」质感与中后期剧情/情感互动空间。
- [ ] **走通离线校验与 0 费试演闭环**：启用 `dreamforge-worldpack` 与 `dreamforge-preset-rules` 技能，用 `pnpm run df -- wp validate / import / lint / scenarios / simulate --scenario <id> --opening <id>` 完成导入、26 项体检 0 error 与每个场景/开场白的 0 费规则试演。
- **待用户拍板（仅开工前确认）**：
  - 开局时间点与切入场景（例如：初获双体/刚入宗门初期 vs 已有小号身份日常期），是否需要多个独立 Scenario；
  - 前期之外打算预埋几条中长期势力格局或核心感情/冲突弧线（建议沿用《原创设定集创作方法论与范式指南》的混合模式：少量硬骨架 + 局势/人物驱动留白）。

## 2. 本轮关键决策、避坑与环境真相（Decisions & Gotchas）
- **v0.17.0 三层开局模型**：`WorldPack → WorldPackScenario（完整独立 initialState）→ WorldPackOpening（必填 scenarioId，仅保留 initialLocation / initialWeather 局部落点）`；彻底移除 `initialStateOverrides` 与顶层 `kv_store.initial_state`，`WORLDPACK_SCHEMA_VERSION = 7`、`SAVE_SCHEMA_VERSION = 11`、WorldPack JSON `version: 6`。
- **场景可见性铁律**：实体 / 关系 / `storyDirectives` 的 `scenarioIds` 省略或 `[]` = 永久全场景共享（含未来新建场景）；非空仅限列出场景；**严禁把用户手动全选当前已有场景压缩成 `[]`**；`filterWorldPackForScenario` 在 Pass 0/2/3、Copilot、存档详情、导出、试演全链路裁剪。
- **唯一开局解析入口**：`resolveScenarioOpeningState({ scenario, opening, meta, allEntities })` 供建档、`PATCH /opening` 第 0 回跨场景切换、`/simulate` 与前端预览同源调用；`/simulate` 传 `baseSaveId` 时强制继承原存档 `scenarioId`，冲突返回 `400 SIMULATE_BASE_SAVE_SCENARIO_MISMATCH`。
- **删除场景 5 层保守守卫**：404 → `400 LAST_SCENARIO_PROTECTED` → `409 SCENARIO_IN_USE`（附 `referencingSaves`）→ `409 SCENARIO_EXCLUSIVE_ASSETS_EXIST`（附 `blockingAssets`，绝不自动剥离成共享 `[]`）→ 多共享资产安全剥离；每场景最后 1 条开场白受 `400 LAST_OPENING_IN_SCENARIO_PROTECTED` 保护。
- **升格默认隔离当前场景**：`POST /api/saves/:id/promote-entity` 新增 `scenarioScope`，默认 `'current_scenario'` 写 `scenarioIds: [meta.scenarioId]`，仅显式 `'all_scenarios'` 写 `[]`，并入共享词条返回 `scopeWarning`。
- **工具链**：`pnpm run df -- wp scenarios / upsert-scenario / delete-scenario / clone-scenario`、`simulate --scenario/--opening`；MCP 新增 `df_worldpack_scenarios`（工具总数 17）；`pnpm run upgrade:assets-v7` 离线升级（默认跳过含非空旧覆盖旧包并出报告，`--split-overrides` 输出独立新文件且不改原文件）。
- **验证证据（全部 exit 0）**：`npx tsc --noEmit --noUnusedLocals`、`pnpm run verify:all`（含 `tsc`、`lint:worldpack`（3 个真实 v7 世界包全量 `PASS` / `0 error` / `0 SKIP`）、`verify-text-llm`、`verify-invariants` **`T1–T105`**（含真实 v7 `jiang_daren` 的 T11 / T29①）、`verify-batch-d`、`verify-lifecycle-hardening`、`verify-timeline-rollback`、`verify-memory-v2`、`verify-plugins`、`verify-phase3`（150 路由 + 真实 v7 皮肤）、`verify-phase4`（真实 v7 微件）、`vite build`）；`pnpm run test:studio-tools`（17 工具含 Scenario）；`pnpm run test:hypno-link`（R1-A~R1-F）；`pnpm run plugin:check`（1 插件）。**V2 隔离双端目检（`127.0.0.1:3799`）**：桌面 `1440×900` + 移动 `390×844` 全项通过（0 控制台报错、0 横向溢出）。
- **二审修复要点**：修复 5 项 P0（`saves-promote.ts` 并入共享词条不劫持、`reconcileDeepDirectorCast` 补传 `scenarioId`、`/state-events` 与 `/manual-event` / `/repair` / `resyncTurnAftermath` / `rpcSavesGetState` / `GET /export` 统一走 `filterWorldPackForScenario`）与 P1/P2（`clone`/`POST /openings` ID 冲突 409、`scenarioIds: null` 清空、`storyDirectives[*].scenarioIds` 校验与保护、`SCENARIO_STATE_INVALID` 仅在 `storyPhases: true` 且 `phaseNames` 非空时校验成员、`upgrade-local-assets-v7.ts` `--out` 索引/禁原地覆盖/去重 ID/拆分同步地点大区天气、`studio-cli.ts` `--scenario`/`--opening`、`ScenarioScopeField` `useId()`、409 删除明细与本地剥离、建档自定义开场白场景选择、升格 `scenarioScope` UI、T92–T104 强化及 T93/T98/T104 断言对齐）。
- **测试环境备忘**：本机 `data/worldpacks/*.worldpack.sqlite` 3 个世界包（`jiang_daren` 1 场景、`wp_mx4li06x_1a7fc4` 1 场景、`wp_shuangti_xianzi` 2 场景）已全部升级为 v7，临时 `SchemaVersionError` 跳过分支已从 `lint-worldpacks.ts` / `verify-invariants.ts` / `verify-phase3.ts` / `verify-phase4.ts` 全部移除，保持严格零向后兼容；旧 `SAVE=10` 存档未改动，仍由引擎强守卫拒绝。Coding Agent 内优先走 `Skills + pnpm run df` CLI；`GET /api/worldpacks` 返回键名为 `worldpacks`（小写 `p`）；`POST /api/worldpacks/:id/simulate` 区域覆写键为 `overrides.currentRegion`，场景/开场白键为 `scenarioId` / `openingId`。

## 3. 关键文件锚点（File Pointers）
- `docs/design/archive/[已完成]v0.17.0共享世界设定与独立开局场景Scenario架构设计方案.md` — 本轮方案（Batch 1–6、T91–T105 与验收均已 `[√]`，已封板归档）
- `docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md` — 引擎 6 条数学不变量与契约 SSOT（已含 §4.14 Scenario 契约）
- `docs/guides/创作工坊资产Schema与开发规范.md` — WorldPack JSON v6 / Scenario / Preset v5 / 26 项 Linter / CLI 与 MCP 规范
- `docs/guides/原创设定集创作方法论与范式指南.md`、`docs/guides/长篇自由推演设定集创作实战指南.md` — 原创线创作总纲与跨时期 Scenario 拆法
- `.agents/skills/dreamforge-worldpack/SKILL.md` / `dreamforge-preset-rules/SKILL.md` — 世界包（含 Scenario）与七槽写作预设专项技能
- `src/shared/opening-state.ts`、`src/shared/worldpack-linter.ts`、`src/server/db/worldpack.ts`、`src/server/routes/worldpacks-editor.ts`、`src/web/components/WorldPackOpeningPanel.tsx` — 本轮核心落点
- `scripts/suites/verify-invariants.ts`（T91–T105）、`scripts/suites/upgrade-local-assets-v7.ts`、`scripts/suites/verify-phase3.ts`（150 路由） — 本轮新增/更新门禁
- `../参考资料/创作素材/小说原著/修仙：圣宗仙子是我小号` — 外部只读小说素材目录（严禁修改或提交入仓）

## 4. 里程碑压缩表（Done Summary）
| 阶段 | 交付物 | 状态 |
| :--- | :--- | :--- |
| v0.17.0 Scenario 架构 | 三层开局模型、`scenarioIds` 全链路过滤、150 路由、JSON v6、26 项 Linter、离线升级脚本、3 个本机包升 v7、前端 Scenario UI、T91–T105（已验收归档） | ✅ |
| v0.16.0 插件与全站缺陷修复 | 应用插件宿主、`hypno-link` 移植、Batch 1–6 缺陷修复与术语统一归档 | ✅ |
| 全仓工程化加固与局域网鉴权 | 日志死锁修复、`HttpOnly` Cookie 鉴权、Zod/500 脱敏、`constant` 移除、144 路由收口 | ✅ |
| 产品书、资产规范与创作工具链 | 产品手册、Schema 规范、4 个创作 Skills、`df` CLI、MCP、`test:studio-tools` | ✅ |
| 原创方法论、基线实测与四项修复 | 《原创方法论指南》v2、24 回合叙事基线报告、4 项通用引擎修复 + T90 | ✅ |

## 5. 新会话一键启动口令
> `接手会话：按 HANDOFF.md 开始创作《修仙：圣宗仙子是我小号》非原著线 WorldPack 与专属写作预设，先向我确认开局切入点/Scenario 数量和中长期弧线数量`
