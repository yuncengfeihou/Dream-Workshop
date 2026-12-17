# HANDOFF（造梦工坊 · 当前会话交接面板）

> **更新时间**　2026-12-17 ｜ **当前版本**　`DreamForge v0.13.0`（SAVE 8 / WORLDPACK 4 / CANON 1 / PRESET 5）｜ **放行状态**　**v0.13.0 已封板归档；v0.14 / v0.15 施工方案已定稿待第三方开工**
> **当前主线**　`docs/design/` 已落盘两份 `[未开工]` 串联规格文档，交由第三方 Agent 分两期执行并由主审核代理验收：① [[未开工]v0.14 创作工坊减负重组、开场白覆盖与叙事模式透明化施工方案](./docs/design/%5B未开工%5D造梦工坊v0.14创作工坊减负重组、开场白覆盖与叙事模式透明化施工方案.md)（WP 4→5）；② [[未开工]v0.15 全局面具库、主角档案解耦与 User 占位符全链路施工方案](./docs/design/%5B未开工%5D造梦工坊v0.15全局面具库、主角档案解耦与User占位符全链路施工方案.md)（WP 5→6 / SAVE 8→9）。
> **工作区**　`main` 保留未提交的 v0.13.0 源码、回归测试、归档后文档及上述两份 v0.14/v0.15 `[未开工]` 施工方案；`data/` 与 `.env` 已被忽略，提交前核验严禁暂存 `data/`、`.env`、日志与本地截图。
> **上次服务核验**　2026-12-16，`pnpm run server:restart` 已重启最新构建，`http://127.0.0.1:3789/api/health` 返回 HTTP 200、`ok: true`、`engine: "造梦工坊 DreamForge v0.13.0"`（监听 PID 19752）；日志位于 `logs/server-console*.log`。
> **契约与方案同步**　[CONTEXT_AND_WORLDPACK_CONTRACT.md](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md) §4.9、[ARCHITECTURE.md](./ARCHITECTURE.md) 与 [docs/README.md](./docs/README.md) 均已同步；v0.14 / v0.15 契约增量保留在各自方案文档中，待对应批次验收通过后再正式合入核心契约正文。

---

## 1. v0.13.0 已封板交付概览（Batch 1–6 + 验收返工闭环）

- [√] **Batch 1｜目录/收藏/检索三合一与顶栏切换器**：新增 `SaveTocEntry`、`getLineageTocEntries`、`searchProse` 的 `matchIn`/`bookmarkedOnly`、`user_deleted` 脱敏防泄密及长档候选直通保护；`GET /tree?toc=1`、`GET /search` 扩展；`DirectoryDrawerPanel` 统一入口（检索跳转不关抽屉），顶栏支持「当前作品 / 全部作品」及 `N 档 ▾`。
- [√] **Batch 2｜Copilot 三人格与动作草稿**：`src/shared/copilot-personas.ts`（`companion / playful / archivist` + 不可覆盖核心护栏）；`copilotPrefs` 走 `/api/ui-state`（空串/null 删键、`personaRef` 防竞态）；`<copilot_action_draft>` 一键填入行动框且流式剥离半截标签。
- [√] **Batch 3｜导演纸条、遥测与透视镜**：导演纸条首屏置顶、「自动加戏与节奏控制」默认折叠并白话化；遥测直显缓存率与标题徽章；透视镜删副顶栏、`全屏诊断` 移入 `headerActions`、单一纵向滚动、概览 2 行降噪 + 第 6 页签「缓存诊断」（直接展开四格与断层 Diff）。
- [√] **Batch 4｜术语统一与正则页**：全站统一 `预设 / 正则 / 正文主笔 / 剧情规划 / 后台辅助`；正则页仅 4 页签，删除「系统内置」独立页签与「新增写入目标」，内置组在全部/全局底部默认折叠（0 条自动隐藏，搜索/跳转自动展开）。
- [√] **Batch 5｜预设透明化与手动保存**：`cadence-prompts.ts` 与 `NarrativeSpec.cadencePrompts`（L0 注入/预览透出）；行动选项 5 风格 `radioGroup`（`syncBuiltinModules` 防双开）与放宽 Pass 3 上限至 3000 字；`native_post_no_motif_loop` 独立条目与抽屉多行黑名单草稿；`PATCH /api/presets/:id` 批量原子草稿；`useDragReorder` 拖拽/键盘排序；预设与开场白排序统一吸底保存条及未保存确认弹窗。
- [√] **Batch 6 & 独立复核收口**：`package.json` 0.13.0、`ENGINE_VERSION = v0.13.0`；T69–T73、Phase 3 新接口/负例、Phase 4 S4 与术语/源码防线断言；首轮审查 6 P1 / 5 P2 / 4 细节与文档收口全部返工验证通过，临时清单已清理并完成 V3 归档。

## 2. 独立验收与验证证据

- **V1 离线全量门禁**　主审核代理独立复跑 `pnpm run verify:all`（54s，退出码 `0`，11/11 全绿：`tsc --noEmit`、`lint:worldpack` 0 error、`test:text-llm`、`test:invariants` T1–T73、`test:batch-d`、`test:lifecycle`、`test:rollback`、`test:v2`、`test:phase3` 120 路由 / 148 文件 0 硬编码、`test:phase4` S4 与术语/存储防线、`vite build`）；`git diff --check` 退出码 `0`。
- **V2 隔离实例实机核验**　隔离临时副本 + Chrome CDP 覆盖桌面 `1440×900` 与移动 `390×844`：首轮 68 项与返工复测 `19/19` 全部通过（`0` failed / `0` console/page/HTTP ≥400 错误，`0px` 横向溢出；证据位于 `data/playwright-v013-recheck/`）。
- **服务与文档核验**　`pnpm run server:restart` 后 `GET http://127.0.0.1:3789/api/health` 返回 HTTP 200、`DreamForge v0.13.0`（监听 PID `19752`），`GET /api/presets/dreamforge-native/preview` 实测 `cadencePromptInjected=false`；全仓 Markdown 递归死链扫描 0 命中。

## 3. 交接备忘与已知边界

- **未覆盖项（透明声明）**　本轮未消耗真实收费 LLM API 做在线端到端流式生成；HTML5 原生鼠标拖拽未以真实指针逐帧在 CDP 复现（键盘 `Alt+Arrow` 与 `dataTransfer` 逻辑已通过）。
- **本地运行数据提示**　本机 `.gitignore` 下的 3 份原生系预设（`dreamforge-native`、`preset_02095692`、`preset_wp_mx4li06x_1a7fc4_v5`）已按零向后兼容原则删除旧副本并重建为全新 v0.13.0 70 模块预设（`mirror-daan` 84 模块完整保留）；用户提交 Git 前请用 `git status` 确认无隐私数据/日志混入。
