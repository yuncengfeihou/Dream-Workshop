# 造梦工坊（DreamForge）热状态交接档案（HANDOFF.md）

> **当前引擎版本**：`DreamForge v0.6.0`（服务运行于 `http://127.0.0.1:3789`，`GET /api/health` HTTP 200）  
> **Schema 版本守卫**：`SAVE_SCHEMA_VERSION = 7`、`WORLDPACK_SCHEMA_VERSION = 1`、`CANON_SCHEMA_VERSION = 1`  
> **交接日期**：`2026-11-29`  
> **冷规范真源**：根目录 [AGENTS.md](./AGENTS.md)、[ARCHITECTURE.md](./ARCHITECTURE.md)、[CONTEXT_AND_WORLDPACK_CONTRACT.md](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md)

---

## 一、刚刚完成的工作（v0.6.0 上下文生命周期原子化工程加固，Batch 0–6 全部 `[√]`）

1. **Schema v7 物理约束与事件分层**（[schema-version.ts](./src/server/db/schema-version.ts)、[save-store.ts](./src/server/db/save-store.ts)）：
   - `domain_events` 新增 `layer`（`0=system_rule / 1=chronicler / 2=user_edit`）与 `UNIQUE(turn_id, layer, seq)`，投影固定按 `(layer ASC, seq ASC)` 排序；`replaceTurnAftermathEventsNoTx` 仅替换 `layer IN (0, 1)`，重抽永不覆盖人工 `user_edit`（`previewState` 亦纳入同回 `layer=2`）。
   - 新增 `save_meta.content_revision`；`memory_l2_volumes` 增加非空 `CHECK` 与 `SaveStore` 断言；移除 `updateTurnAftermath.proseText`；`switchOpening` 同事务清理 Turn 0 事件/记忆/书签/Copilot/草稿。
2. **统一生命周期命令内核与队列闭环**（[save-lifecycle.ts](./src/server/engine/save-lifecycle.ts)、[aftermath-queue.ts](./src/server/engine/aftermath-queue.ts)、[index.ts](./src/server/index.ts)）：
   - 收口写端点为 `SaveLifecycleService` 四类模板（`appendOrReplaceTimeline` / `truncateTimeline` / `snapshotClone` / `mutateContentInPlace` + `deleteSaveCompletely`）；分叉等待而不误杀 Pass 3，回滚先校验 `expectedRevision` 并保留 `<N` 祖先。
   - `AftermathQueueManager` 保持 `activeByTurn` 直至 `finally`（**并根治了排队未开跑即取消跳出 `try...finally` 的死锁 Bug**）、新增 `cancelAndWaitForTurn`、修复 `waitForAncestorsIdle` 监听泄漏；[copilot-chat.ts](./src/server/engine/copilot-chat.ts) 注册 `donePromise`。
   - [index.ts](./src/server/index.ts) 导出 `createAppContext` / `createApp` / `startServer`；`GET /api/saves/:id/turns` 返回 `timelineRevision` 与 `contentRevision`。
3. **唯一实体准入渲染核与 LLM/投影守卫**（[entity-gate.ts](./src/server/engine/context/entity-gate.ts)、[entity-renderer.ts](./src/server/engine/context/entity-renderer.ts)、[context-frame.ts](./src/server/engine/context/context-frame.ts)）：
   - 全量收口 7 处实体准入判断，移除 `supplementLiveEntitiesForPresentNames`，重写 `reconcileDeepDirectorCast` 与 `normalizeDeepDirectorPresentCharacters`；`EntityCanonicalizer` 仅限 `category === 'character'`；`state-projector` 与 `pass3-aftermath` 双层拦截受保护数值槽向下 `setValue`；补全 `OPEN_LOOP_UPSERTED` 兜底、`droppedEvents` `onNotice` 与 L2 空摘要/abort 防线。
4. **前端单调合入与无损 UI 刷盘**（[saveStateReducer.ts](./src/web/saveStateReducer.ts)、[App.tsx](./src/web/App.tsx)、[uiState.ts](./src/web/uiState.ts)）：
   - 全部 `setActiveSave` 改走 `reduceActiveSave` 单调校验；`uiState.ts` 单飞保留 `inFlightPatch` 并在失败时合并重试/409 同步/飞行中续发。

---

## 二、当前环境、数据与全量门禁状态

| 项目 | 当前实测状态 |
| :--- | :--- |
| 运行服务 | `DreamForge v0.6.0` 运行于 `http://127.0.0.1:3789`（`/api/health` HTTP 200） |
| 离线门禁 | `typecheck`、`build`、`lint:worldpack`、`test:lifecycle`（H-1–H-12 12/12）、`test:rollback`（R-T1–R-T9）、`test:invariants`（T1–T14）、`test:v2`（19/19）、`test:phase3`（4/4）、`test:phase4`（5/5）、`test:quick` **全部通过** |
| 千轮基准库 | `bench:build` 已重建 Schema v7 三份 1000 轮数据库 |
| 真模型全套 | `playtest`、`test:lifecycle-live -- --with-http`（Live A–F + HTTP）、`test:phase1`、`test:phase2`、`test:phase5` **全部通过** |
| 实机浏览器 E2E | `http://127.0.0.1:3789` 全流程 8 步走通（新建/推进/外置大脑/重续/分叉/回滚还原草稿/清理），0 console error，0 HTTP 5xx |
| 本地存档目录 | `data/saves/` 已清理仅保留单个初始化净档；`data/backups/v049/` 历史备份原封未动 |

---

## 三、验收报告与下一步参考

- 详尽对比与实测记录见 [v0.6.0 上下文生命周期原子化工程加固验收报告](./docs/reports/v0.6.0上下文生命周期原子化工程加固验收报告.md)。
- 后续可选动作：如需提交 Git，请注意审阅当前工作区变更（`git status`），切勿提交 `.env`、`data/engine-settings.json` 或个人存档；如需将经验沉淀至经验库，可按 `/st-card-lessons` 归档本次“Queued job early return outside `try...finally` 死锁”等实战经验。
