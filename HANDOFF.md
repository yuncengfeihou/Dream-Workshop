# HANDOFF（造梦工坊 · 当前会话交接面板）

> **更新时间**　2026-12-19 ｜ **当前版本**　`DreamForge v0.16.0`（SAVE 10 / WORLDPACK 6 / CANON 1 / PRESET 5 / 142 路由）｜ **放行状态**　**v0.16 应用插件系统工程化补完已完成，PL-01 ~ PL-25 全绿**
> **当前主线**　补齐服务端/前端对称 SDK、`plugin.state_updated` 广播、`prose_done.pluginStates`、持久化槽位原地更新句柄与插件子模块语法检查；下一步待第三方按 `[未开工]HYPNO-LINK应用插件移植施工方案.md` 施工。
> **工作区**　本轮修改 22 个源码/回归/文档文件并新增 HYPNO-LINK 待施工方案；仍位于 `main`，**未创建分支、未执行 git mv**，随当前 Git 提交交付。`data/` 为既有未跟踪运行数据，严禁暂存；`.env`、日志、截图、`dist/` 与插件运行期数据继续排除。
> **上次服务核验**　2026-12-19，`pnpm run server:restart` 已停止旧进程并拉起最新构建（PID 32756）；`GET http://127.0.0.1:3789/api/health` 返回 HTTP 200、`engine: "造梦工坊 DreamForge v0.16.0"`；日志位于 `logs/server-console*.log`。
> **契约与方案同步**　[CONTEXT_AND_WORLDPACK_CONTRACT.md](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md) 已同步新增 SDK、状态广播与启用集过滤合同；[docs/README.md](./docs/README.md)、[应用插件开发指南.md](./docs/guides/应用插件开发指南.md) 与 [plugins/README.md](./plugins/README.md) 已对齐；`docs/design/` 一级目录保留常驻核心契约与 `[未开工]` HYPNO-LINK 方案，方案内部 `[ ]` 状态同步。

---

## 1. 本轮交付清单：应用插件系统工程化补完

- [√] **服务端 SDK 闭环**：新增 `saves.getTurn` / `getPluginStates` / `getAttachments` / `kv.*` 与 `turn.deleteAttachment`，附件删除强制插件归属校验并在事务提交后清理媒体。
- [√] **状态广播与权威快照**：回合间状态操作成功后广播 `plugin.state_updated`；`prose_done` 推送权威 `pluginStates`；存档与插件状态查询默认按启用集过滤，保留 `includeDisabled=1` 审计入口。
- [√] **前端 Runtime SDK**：新增 `subscribeSnapshot`、`state.*`、`settings.*`、`attachments.*`、暂存胶囊读写、资产/媒体 URL 与悬浮面板程序化开关。
- [√] **持久化槽位原地刷新**：`PluginMountSlot` 支持 `{ update(ctx), unmount() }` 句柄，避免 HEAD/版本变化时整棵 Shadow DOM 重绘。
- [√] **静态检查增强**：`check-plugin` 覆盖插件目录内全部 `.js / .mjs / .cjs` 子模块语法与禁区扫描。
- [√] **回归扩展**：新增 PL-24（服务端 SDK、状态广播、权威快照、启用集过滤）与 PL-25（前端 Runtime SDK、原地句柄、子模块语法检查）。
- [√] **HYPNO-LINK 方案**：新增 [未开工] HYPNO-LINK 应用插件移植施工方案，锁定零引擎源码改动、零 Schema 变更与 6 批施工边界；本机绝对路径已从方案中移除。

## 2. 验证证据

- **V1 全量门禁**　`pnpm run verify:all` 退出码 `0`：`tsc --noEmit`、`lint:worldpack`、`test:text-llm`、`test:invariants` T1–T87、`test:batch-d`、`test:lifecycle`、`test:rollback`、`test:v2`、`test:plugins` PL-01–PL-25、`test:phase3` 4/4、`test:phase4` 5/5、`vite build` 全部通过。
- **V2 插件静态检查**　`pnpm run plugin:check scripts/fixtures/stress-test-plugin` 退出码 `0`。
- **V3 服务核验**　最终构建后已执行 `pnpm run server:restart`；`/api/health` 实测 HTTP 200，版本为 `DreamForge v0.16.0`。
- **V4 提交前扫描**　`git diff --check` 通过；新增行密钥/令牌/个人路径扫描仅命中 1 处测试掩码 `apiKey: '********'`，无真实敏感信息。

## 3. 交接备忘与已知边界

- **Git 状态**：本轮未改分支；提交状态以 Git 历史为准，并逐项排除 `data/`、`.env`、日志、截图、`dist/` 与插件运行期数据。
- **Schema 与路由**：`SAVE=10 / WORLDPACK=6 / CANON=1 / PRESET=5` 与 `142` 条静态路由均未变。
- **HYPNO-LINK 边界**：当前仅完成施工方案，尚未创建 `plugins/hypno-link/` 或专项回归；下一步须由第三方按方案分批施工。
- **真模型边界**：本轮回归使用隔离夹具与 Mock LLM；未执行真实收费 LLM 的 HYPNO-LINK 端到端流程。
