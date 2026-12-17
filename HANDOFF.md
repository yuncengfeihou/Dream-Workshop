# HANDOFF（造梦工坊 · 当前会话交接面板）

> **更新时间**　2026-12-18 ｜ **当前版本**　`DreamForge v0.15.0`（SAVE 9 / WORLDPACK 6 / CANON 1 / PRESET 5 / 124 路由）｜ **放行状态**　**v0.15.0 已通过独立复核查漏补缺与 V1/V2/V3 全量验收并封板归档**
> **当前主线**　第三方 Agent 交付的 `v0.15.0`（全局面具库、主角档案解耦与 `{{user}}` 全链路贯通）已完成主审核代理模式 B 源码复核、查漏补缺、回归加固与文档归档，现行基线稳定。
> **工作区**　`main` 包含已验收的 `v0.15.0` 全量代码、测试套件与归档文档（尚未提交 Git）；`data/` 与 `.env` 已被 `.gitignore` 忽略，提交前核验严禁暂存 `data/`、`.env`、日志与本地截图。
> **上次服务核验**　2026-12-18，`pnpm run server:restart` 已重启最新构建，`http://127.0.0.1:3789/api/health` 返回 HTTP 200、`ok: true`、`engine: "造梦工坊 DreamForge v0.15.0"`；日志位于 `logs/server-console*.log`。
> **契约与方案同步**　[CONTEXT_AND_WORLDPACK_CONTRACT.md](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md) §4.11、[ARCHITECTURE.md](./ARCHITECTURE.md) 与 [docs/README.md](./docs/README.md) 均已同步至 `v0.15.0`；`v0.15` 方案已翻转为 `[已完成]` 并迁入 `docs/design/archive/`，`docs/design/` 一级目录仅留常驻核心契约。

---

## 1. v0.15.0 已封板交付概览（Batch 1–6 + 主审查漏补缺收口）

- [√] **Batch 1｜占位符内核、WP v6 / Save v9 与全状态对齐**：新建 `src/shared/protagonist-placeholders.ts`；递增 `WORLDPACK_SCHEMA_VERSION = 6`（JSON `version: 5`）与 `SAVE_SCHEMA_VERSION = 9`；升级 `alignInitialStateProtagonist` 全量对齐 `owner / directedStances / openLoops / epistemicFacts`；`scanProtagonistRenameReferences` 覆盖 `defaultProtagonistProfile` 与全类别词条；5 套模板移除 `ent_core_protagonist` 改写为 `protagonistMode: 'customizable'` + `defaultProtagonistProfile`；`WorldPackLinter` 放行关系占位符。
- [√] **Batch 2｜全局面具库、关系展开与快照冻结**：新建 `PersonaStore`（`CreateAppOptions.personasPath` 隔离注入、原子写盘、`scope === 'personas'` 校验、更新/删除不删磁盘图）与 `/api/personas` 四路由（`120 → 124`）；`save_meta.persona_json` 建档冻结四模式身份（`fixed` 拦截非默认 400、`calendarAging` 可选 `initialBaseAge` 跨切开场白保留），`forkSave` 与 `switchOpening` 完整继承；`WorldPackStore` 关系查询/拉取支持运行时展开占位符。
- [√] **Batch 3｜L0 `<protagonist_persona>` 同源与上下文贯通**：Pass 1 Deep、Pass 2 Writer 与 Copilot 三入口在 L0 `<constant_lore>` 之前逐字节同源注入 `<protagonist_persona>`；常驻/动态词条、活体目录、`ConditionSpec`、`StateEffect` 与 `renderConstantLore` 全面展开 `{{user}}` / `{{protagonist}}`。
- [√] **Batch 4–6｜前端工作台与门禁**：书架「我的面具」与建档叠层 `PersonaManagerModal`、工坊 Tab 2 主角模式/档案与开场白预览、关系 `{{user}}` 推荐、建档四模式与开局年龄、沙盘只读面具卡与上下文总览 L0 展示；`ENGINE_VERSION = 'v0.15.0'`、新增 `T78–T83` 与 124 路由回归。
- [√] **主审复核查漏补缺收口**：修复 Linter `onFireEffects` 角色/物主占位符误报、`summarizeStateEffects` / 指令 / 自定义模块 / Pass 3 / `/simulate` 占位符展开、`PUT /api/personas/:id` 畸形 JSON 400、`worldpack_renamed` 旧默认名同步替换与 `PersonaValidationError` 400、`getMeta()` 重复查库优化、`directedStances` 1 字假阳性消除、预设空白占位符匹配；补齐新建弹窗/切开场白占位符预览、预设 L0 主角档案锚点、简介 `maxLength={8000}`、保存条文案及沙盘展开态重置，并追加自动化断言。

## 2. 独立验收与验证证据

- **V1 离线全量门禁**　主审补修后运行 `pnpm run verify:all`（退出码 `0`，11/11 全绿：`tsc --noEmit`、`lint:worldpack` 0 error、`test:text-llm`、`test:invariants` T1–T83、`test:batch-d`、`test:lifecycle`、`test:rollback`、`test:v2`、`test:phase3` 124 路由/0 硬编码、`test:phase4`、`vite build`）；`git diff --check` 退出码 `0`。
- **V2 双端页面与交互核验**　第三方 Agent 在隔离临时副本与端口下覆盖桌面 `1440×900` 与移动 `390×844` 全项通过；主审补修后的 3 处纯前端预览微调由 `tsc` + `vite build` 与源码核验把关。
- **V3 服务与文档核验**　`pnpm run server:restart` 后 `GET http://127.0.0.1:3789/api/health` 返回 HTTP 200、`DreamForge v0.15.0`；全仓 Markdown 相对路径链接递归扫描 0 断链。

## 3. 交接备忘与已知边界

- **未覆盖项（透明声明）**　本轮未消耗真实收费 LLM API 做在线端到端流式生成；主审阶段未重跑第三方 Agent 的独立浏览器 E2E（已由第三方 V2 隔离副本全量通过 + 主审 `vite build` 复核）。
- **现行数据契约版本**　`SAVE_SCHEMA_VERSION = 9`、`WORLDPACK_SCHEMA_VERSION = 6`、`CANON_SCHEMA_VERSION = 1`、`PRESET_SCHEMA_VERSION = 5`，本地个人旧 v8 存档 / v5 世界包需按零向后兼容规则重建或离线转换后再使用。
