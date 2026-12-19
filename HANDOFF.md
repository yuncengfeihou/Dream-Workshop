# HANDOFF（造梦工坊 · 当前会话交接面板）

> **更新时间**　2026-12-19 ｜ **当前版本**　`DreamForge v0.16.0`（SAVE 10 / WORLDPACK 6 / CANON 1 / PRESET 5 / 142 路由）｜ **放行状态**　**v0.16 应用插件系统已封板；应用界面与阅读体验调整已完成并归档**
> **当前主线**　v0.16.0 保持为引擎基线；2026-12-19 完成用户确认的 7 项界面与阅读体验调整并归档，随后修复「阅读与行为」切换主题/字体时的 React 嵌套更新崩溃，当前无活跃施工方案。
> **工作区**　本轮修改 16 个源码/回归文件及文档索引、交接与本方案；仍位于 `main`，**未创建分支、未执行 git mv**，随当前 Git 提交交付。`data/` 为既有未跟踪运行数据，严禁暂存；`.env`、日志、截图、`dist/` 与插件运行期数据继续排除。
> **上次服务核验**　2026-12-19，`pnpm run server:restart` 已停止旧进程并拉起最新构建（PID 24108）；`GET http://127.0.0.1:3789/api/health` 返回 HTTP 200、`ok: true`、`engine: "造梦工坊 DreamForge v0.16.0"`；日志位于 `logs/server-console*.log`。
> **契约与方案同步**　[CONTEXT_AND_WORLDPACK_CONTRACT.md](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md) 已复核五问，本轮无需更新；[docs/README.md](./docs/README.md) 已同步归档入口与验收摘要；`docs/design/` 一级目录仅保留常驻核心契约，方案状态前缀与内部 `[√]` 已同步完成。

---

## 1. 本轮交付清单：应用界面与阅读体验调整

- [√] **模型与记忆**：标题改「模型配置」；最近正文保留轮数改下拉；移动端隐藏两处说明，模型操作组右对齐，记忆预设标签与标题同行靠右。
- [√] **运行日志**：刷新旁新增清除图标，点击立即清空全部日志并刷新，不弹二次确认；原设置抽屉入口保留确认逻辑。
- [√] **上下文总览**：移除折叠摘要预览、标题 XML 后缀与顶部 Layers/标题/副标题；移动端源头编辑仅保留图标。
- [√] **创作工坊**：作品、预设、正则、总览移动端顶栏统一，搜索固定最右且不换行。
- [√] **阅读与行为**：新增 `transparentBubble` 偏好，经 `/api/ui-state` 持久化；开启后普通/流式 AI 正文卡去除背景、边框、阴影与毛玻璃，用户气泡不变。
- [√] **正文主笔**：删除「汉字」后缀；「如何承接你的输入」统一显示为「承接User输入」并兼容旧预设；模块标题单行省略。
- [√] **作品书架**：网格删简介、列表删主角/进度行；存档管理四个次要按钮收紧并删说明；封面与移分组弹窗删说明和底部栏。
- [√] **通用下拉崩溃修复**：`DfSelect` 的 `onOpenChange` 改用 ref 保存最新回调，effect 仅依赖 `open`，避免内联回调反复触发顶栏状态重置造成 React #185；新增 UI-19 回归契约。
- [√] **文档归档**：方案全部 `[√]`，已迁入 [应用界面与阅读体验调整施工方案.md](./docs/design/archive/[已完成]应用界面与阅读体验调整施工方案.md)。

## 2. 验证证据

- **V1 全量门禁**　`pnpm run verify:all` 退出码 `0`：`tsc --noEmit`、`lint:worldpack`、`test:text-llm`、`test:invariants` T1–T87、`test:batch-d`、`test:lifecycle`、`test:rollback`、`test:v2`、`test:plugins` PL-01–PL-23、`test:phase3` 4/4、`test:phase4` 5/5、`vite build` 全部通过。
- **V2 双端目检**　Playwright 覆盖桌面 `1440×900` 与移动 `390×844`：设置、日志、上下文总览、创作工坊四子页、阅读外观、书架与三类弹窗；透明气泡计算样式核验为背景透明、边框透明、`box-shadow: none`、`backdrop-filter: none`。崩溃修复后在开发模式与正式生产包分别复验主题、字体及顶栏存档下拉，0 渲染崩溃，测试后偏好已恢复为 `modern_neutral / auto`。
- **V3 服务核验**　最终构建后已执行 `pnpm run server:restart`；`/api/health` 实测 HTTP 200，版本为 `DreamForge v0.16.0`。

## 3. 交接备忘与已知边界

- **Git 状态**：本轮未改分支；提交状态以 Git 历史为准，并逐项排除 `data/`、`.env`、日志、截图、`dist/` 与插件运行期数据。
- **Schema 与上下文**：`SAVE=10 / WORLDPACK=6 / CANON=1 / PRESET=5` 均未变；未修改 Pass 0–3、上下文编排、状态投影或真实存档。
- **真模型边界**：本轮为 UI 与偏好改造，未消耗真实收费 LLM；流式透明样式通过现有流式卡与浏览器计算样式核验。
- **后续建议**：若继续做 v0.17，先在 `docs/design/` 新建带三态前缀的方案，并按契约五问决定是否更新核心契约；提交前重新检查 `git status` 与 `git diff --check`。
