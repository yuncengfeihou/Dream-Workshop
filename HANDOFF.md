# HANDOFF（造梦工坊 · 当前会话交接面板）

> **更新时间**　2026-12-17 ｜ **当前版本**　`DreamForge v0.14.0`（SAVE 8 / WORLDPACK 5 / CANON 1 / PRESET 5）｜ **放行状态**　**v0.14.0 已封板归档；可立即放行第三方 Agent 启动 `v0.15.0` 施工**
> **当前主线**　v0.14.0 已通过主审核代理独立复核、查漏补缺与 V1/V2/V3 全量验收并迁入归档；下一阶段交由第三方 Agent 执行 `[[未开工]造梦工坊v0.15全局面具库、主角档案解耦与User占位符全链路施工方案](./docs/design/%5B未开工%5D造梦工坊v0.15全局面具库、主角档案解耦与User占位符全链路施工方案.md)`（`WP 5→6` / `SAVE 8→9` / `120→124` 路由）。
> **工作区**　`main` 保留已验收的 v0.13.0–v0.14.0 源码、测试套件、归档文档及待施工的 v0.15 方案；`data/` 与 `.env` 已被 `.gitignore` 忽略，提交前核验严禁暂存 `data/`、`.env`、日志与本地截图。
> **上次服务核验**　2026-12-17，`pnpm run server:restart` 已重启最新构建，`http://127.0.0.1:3789/api/health` 返回 HTTP 200、`ok: true`、`engine: "造梦工坊 DreamForge v0.14.0"`；日志位于 `logs/server-console*.log`。
> **契约与方案同步**　[CONTEXT_AND_WORLDPACK_CONTRACT.md](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md) §4.10、[ARCHITECTURE.md](./ARCHITECTURE.md) 与 [docs/README.md](./docs/README.md) 均已同步至 `v0.14.0`；`v0.14` 方案已翻转为 `[已完成]` 并迁入 `docs/design/archive/`，`v0.15` 保持 `[未开工]` 且前置依赖已更新指向归档链接。

---

## 1. v0.14.0 已封板交付概览（Batch 1–6 + 主审查漏补缺收口）

- [√] **Batch 1｜WP v5、字段瘦身与开场白稀疏覆盖**：`WORLDPACK_SCHEMA_VERSION = 5`、JSON `version: 4`；移除 `subtitle` / `genre` 改可选 `description`（≤2000 字，不发 AI）；移除 `antiComplianceDefault` / `safetyNailsDefault` / `optionDimensions`；`WorldPackOpening.initialStateOverrides` 与 `opening-state.ts` 归一化/同源预览；`sidebarLayout` 仅留 `hiddenSections` 四白名单；5 套模板与大区删改自动清理 `regionAssets` 孤儿键。
- [√] **Batch 2｜Critic 红线合流、叙事模式与侧栏偏好**：`repairProseWithCritic` 经 `collectAdmittedCriticConstantEntities` + `extractCriticRuleReference` 读取当回准入 `always` + `rule` 词条（≤1200 字）；`cadence-prompts.ts` 新增 `shouldInjectCadencePrompt` 与 `describeCadenceDecision`；`NarrativeSpec.injectCadencePrompt` 支持显式开关；`UiInputSettings.sidebarDefaultOpen` 迁入 `/api/ui-state`。
- [√] **Batch 3–4｜五页签三切片、玩法开关合卡与书架/沙盘适配**：彻底删除 `WorldPackAppearancePanel.tsx`；重组为 `config | opening | entities | relations | mechanics` 五页签与 `config/opening/mechanics` 三切片；新增 `WorldPackOpeningPanel.tsx` 并将 `initialStateOverrides` 编辑器接入 `WorldPackOpeningDrawer.tsx`；玩法重构为常用 4 卡 + 默认折叠进阶 4 项；书架改简介展示、沙盘移除旧布局字段依赖。
- [√] **Batch 5–6｜叙事模式透明化 UI 与门禁**：预设页更名「叙事模式」并直显判定依据/导演摘要/注入开关与默认文案恢复；`ENGINE_VERSION = 'v0.14.0'`、新增 `T74–T77` 与 Phase 3/4 断言。
- [√] **主审复核查漏补缺收口**：修复开场白草稿输入 `.trim()` 吞空格（拆出 `pruneEmptyOpeningOverridesDraft` 仅在保存前归一化）、停用「动态世界追踪」展开保留子类勾选态误读空 `Set`、大区背景错误 `onError` 漏透传及未保存删/改区草稿提前写盘串扰；补齐开场白 `phase` 越界告警与体检跳转定位、`ContextOverviewWorkspace` 旧标签与跳转目标、`PresetsWorkspace` 显式关闭预览提示，并追加 `T74` / `verify-phase4` 源码防线。

## 2. 独立验收与验证证据

- **V1 离线全量门禁**　最终运行 `pnpm run verify:all`（退出码 `0`，11/11 全绿：`tsc --noEmit`、`lint:worldpack` 0 error、`test:text-llm`、`test:invariants` T1–T77、`test:batch-d`、`test:lifecycle`、`test:rollback`、`test:v2`、`test:phase3` 120 路由/0 硬编码、`test:phase4`、`vite build`）；`git diff --check` 退出码 `0`。
- **V2 隔离实例双端实机核验**　隔离临时目录 + `127.0.0.1:3799` 覆盖桌面 `1440×900` 与移动 `390×844`：书架简介/新建弹窗、五页签三切片脏态隔离、开场白空格保留与同源预览/恢复默认、动态世界停用保留勾选态与不反冲、大区回车改名、进阶折叠、叙事模式判定/恢复默认全项通过；0 console/pageerror、核心操作 0 HTTP ≥400、0px 横向溢出（测试后已停服并恢复原 `data/ui-state.json`）。
- **V3 服务与文档核验**　`pnpm run server:restart` 后 `GET http://127.0.0.1:3789/api/health` 返回 HTTP 200、`DreamForge v0.14.0`；全仓 Markdown 相对路径链接递归扫描 0 断链。

## 3. 交接备忘与已知边界

- **未覆盖项（透明声明）**　本轮未消耗真实收费 LLM API 做在线端到端流式生成；本地隔离实例未复制 `data/assets/jiang_daren/` 导致该非测试作品封面在隔离浏览中出现 404（目标测试作品与全部核心接口均正常）；HTML5 鼠标拖拽开场白排序未在浏览器逐帧实测（已由 `useDragReorder` 与 `PUT /openings/reorder` 覆盖）。
- **v0.15.0 启动前提**　`WORLDPACK_SCHEMA_VERSION = 5`、`SAVE_SCHEMA_VERSION = 8`、`WorldPackOpeningPanel.tsx` 与 `extractOpeningMetaSlice` 已全部就绪，第三方 Agent 可直接按 `docs/design/[未开工]造梦工坊v0.15全局面具库、主角档案解耦与User占位符全链路施工方案.md` 启动施工（开工第一步先用 `git mv` 将其重命名为 `[正在进行]...`）。
