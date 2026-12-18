# HANDOFF（造梦工坊 · 当前会话交接面板）

> **更新时间**　2026-12-18 ｜ **当前版本**　`DreamForge v0.16.0`（SAVE 10 / WORLDPACK 6 / CANON 1 / PRESET 5 / 142 路由）｜ **放行状态**　**v0.16 应用插件系统已完成两轮独立复核查漏补缺（R-01 ~ R-38）、PL-01 ~ PL-23 回归与 V1/V3 验收，方案已正式落盘归档**
> **当前主线**　v0.16.0 已封板；主审核代理按 `docs/design/archive/[已完成]造梦工坊v0.16应用插件系统架构与施工方案.md` 复核第三方施工成果并完成查漏补缺与验收收口，无活跃施工方案。
> **工作区**　v0.16.0 主体已提交（`8ac1e3a`），本次同步修订全仓契约/工程规范/指南/索引与 `.gitignore`（补入 `data/personas.json`）并将 v0.10–v0.12 验收报告迁入 `docs/reports/archive/`；`data/`、`.env`、`logs/`、`data/plugins/` 与临时隔离文件均被 `.gitignore` 忽略；提交前核验严禁暂存 `data/`、`.env`、日志、本地截图、`dist/` 或 `plugins/` 下的运行期数据。
> **上次服务核验**　2026-12-18，`pnpm run server:restart` 已重启最新构建，`GET http://127.0.0.1:3789/api/health` 返回 HTTP 200、`ok: true`、`engine: "造梦工坊 DreamForge v0.16.0"`；日志位于 `logs/server-console*.log`。
> **契约与方案同步**　[CONTEXT_AND_WORLDPACK_CONTRACT.md](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md)（头部基线 + §4.12 + 转换矩阵 + 五问门禁 + 演进指针）、[AGENTS.md](./AGENTS.md)、[README.md](./README.md)、[ARCHITECTURE.md](./ARCHITECTURE.md)、[docs/README.md](./docs/README.md)、三大开发/迁移指南、工作区 `.agents/skills/` 与 `.env.example` 均已全量对齐 `v0.16.0`；`docs/design/` 一级目录仅保留常驻核心契约，`docs/reports/` 一级目录仅保留 `造梦工坊v0.16.0独立复核与验收报告.md`。

---

## 1. v0.16 交付清单（Batch 1–6 + 主审核复核）

- [√] **Batch 1｜共享类型、Save Schema v10、方案 B 媒体与 SaveLifecycle 原子底座**：`src/shared/plugin-types.ts`；`SAVE_SCHEMA_VERSION: 9 → 10` 新增 `save_meta.attachment_revision`、`plugin_turn_states`、`turn_attachments`（`uq_turn_attachments_slot` 部分唯一）与 `plugin_save_kv`；`src/server/db/save-media.ts`；全生命周期接入插件状态、附件、媒体与令牌清理/继承。
- [√] **Batch 2｜插件注册表、事件总线、Task Epoch 与共享 Plugin Host 子进程**：`src/server/plugins/{event-bus,task-epoch,plugin-registry,plugin-host-worker,plugin-manager}.ts`；幂等扫描与 `data/plugins/<id>/{settings.json}`/`_registry.json` 原子写盘、password 掩码；白名单子进程 env；0 启用服务端插件不启动子进程；心跳 5s×3 超时重启、`SIGTERM→2s→SIGKILL`、30s 内二次异常归因熔断或 `hostSafeStopped`；支持 `DF_PLUGIN_RUNTIME_MODE=in_process | host_process`。
- [√] **Batch 3｜引擎上下文投影、状态操作校验与 Pass 3 守卫**：`projectPluginStatesAt` 按 `turns.turn_index ASC, plugin_id ASC, seq ASC` 重放；仅渲染 L2 热区 `<world_extension_context>` 并写入 `TurnInspectSnapshot.pluginContexts`；`ActionIntent.pluginStateOps` 校验与继承清洗；`plugin_save_kv` 与回合间 `state-ops`（409 `REVISION_CONFLICT` / `AFTERMATH_BUSY`）；附件四重校验与 `attachment_revision` 解耦。
- [√] **Batch 4｜18 条 API 路由与工程隔离**：`GET /api/events/stream`、插件管理 10 条、存档插件/附件/媒体 7 条；静态业务路由 `124 → 142`；`CreateAppOptions` 注入隔离路径；媒体支持 `200` / `Range 206` / `416` / `404 MEDIA_MISSING`。
- [√] **Batch 5｜前端运行时、管理面与 UI 接入**：`src/web/plugins/plugin-runtime.tsx`（`?safeMode=1`、SSE、Shadow DOM 槽位、只读沙盒 iframe）；`PluginManagerPanel`、`PluginFloatingHost`、`TurnPluginFooter`、`ActionDock` / `PlayWorkspace` / `TurnInspectContent` / `TurnCard` / `App.tsx` 接入。
- [√] **Batch 6｜开发者工具包、压测夹具与回归套件**：`plugins/dreamforge-plugin.d.ts`、`plugins/README.md`、`docs/guides/应用插件开发指南.md`；`pnpm run plugin:check`；`scripts/fixtures/stress-test-plugin/`；`verify-plugins.ts`（PL-01 ~ PL-23）；`test:invariants` 扩展 T84–T87；`verify:all` 并入 `test:plugins`。
- [√] **主审核独立复核 R-01 ~ R-15**：详见验收报告第二节，核心修复包括：
  - Pass 0 叠加本回冻结 `pluginStateOps`（`applyPluginStateOpsToProjection`）并对插件状态注入实施 6000 字共享预算（`budgetPluginStatesForInjection`）；
  - 宿主 RPC 两模式统一激活/停用守卫、`in_process` 停机死锁修复、并发启动合并与超时清理、`reload` 熔断/安全停机一致性、激活超时取消幽灵插件、重启 RPC 代次隔离；
  - `rpcTurnAttach` 强制 `slotKey` 与令牌认领一致、`invalidationPolicy` 以令牌签发为准；客户端资源/入口 realpath 隔离与 `serverEntry` 防读取；扫描瞬时错误不清空注册表；
  - 前端全局 SSE 无条件订阅（纯服务端插件可用）、槽位挂载稳定性与上下文 `contextKey`、并发加载去重；
  - 场记全部中止路径统一发布 `aftermath.aborted`（含队列预取消/运行中中止）。
- [√] **复核后顺手加固 R-16 ~ R-27**：`turn.aborted` 与 `turn.failed` 语义区分；宿主停止/禁用即时拒绝在途动作与 `enablePlugin` 启动失败回滚；worker `activate()` 清理函数执行与通道断开抛错；客户端 `activate` 抛错清理孤儿槽位/监听；媒体 `COPYFILE_EXCL` 独占创建与 `.tmp_` 清理正则；KV `__proto__` 安全与真实 `deleted`；SSE 中止清理；暂存载荷对象校验与 `expiresAfterTurnIndex` 规范化；Windows `manifest.json` 精确大小写；压测夹具 `ctx` 扁平字段；`preservedUserMemory` 真实上报。
- [√] **回归补测**：PL-02b（当回注入 + 过期失效 + 注入预算）、PL-07 补跨槽/策略降级断言、PL-22（激活/停用 RPC、静态资源隔离、扫描守卫、场记早期中止事件）、PL-23（磁盘配置零污染、`rpcTurnAttach` 前置校验与 `null` 数值解析、`reduceActiveSave` 单调性与即时 `stale`、同文件入口拦截、宿主边界）。
- [√] **第二轮复核查漏补缺 R-28 ~ R-38**：`verify-plugins.ts` 仅内存 mock 模型配置（零写盘）；`PlayWorkspace.tsx` `stagedPayloadsRef` 修复 React 19 `stageTurnPayload` 返回值失真；`plugin-manager.ts` 重排 `rpcTurnAttach` 前置校验并修复 `Number(null)===0`、定时器清理、熔断重置计数、失败 reload 停空闲宿主、`hostSafeStopped` 返回 409；`saveStateReducer.ts` 补齐 `attachmentRevision` 单调守卫与 `prose_bound` 即时标旧；`plugin-runtime.tsx` 补齐加载取消清理、`deactivate` 拒绝吞错、`settings_changed` 与安全遍历；`save-lifecycle.ts` 收紧 `forkSave` 媒体克隆窗口；`plugin-registry.ts` 扫描期拦截同文件入口；`.d.ts` 移除无效 `'jev'`；`PluginFloatingHost` 生效 `defaultOpen` 与 `App.tsx` 流式后补刷；恢复归档方案消除死链。

## 2. 验证证据

- **V1 离线全量门禁**　第二轮修复后跑绿 `pnpm run plugin:check scripts/fixtures/stress-test-plugin`（退出码 `0`）、`pnpm run test:plugins`（PL-01 ~ PL-23 全通过，退出码 `0`）与 `pnpm run verify:all`（退出码 `0`，涵盖 `tsc --noEmit`、`lint:worldpack`、`test:text-llm`、`test:invariants` T1–T87、`test:batch-d`、`test:lifecycle`、`test:rollback`、`test:v2`、`test:plugins`、`test:phase3` 142 路由 / 4/4、`test:phase4` 5/5、`vite build`）。
- **V2 双端页面**　沿用第三方施工阶段隔离副本与临时端口 3799 的桌面 `1440×900` / 移动 `390×844` / `?safeMode=1` 实测结果（临时副本已清理）；本轮前端改动经 `tsc`、`vite build`、PL-21/PL-22 断言与源码核验把关，未重新执行浏览器实测。
- **V3 服务与文档核验**　`pnpm run server:restart` 已重启最新构建；`GET http://127.0.0.1:3789/api/health` 返回 HTTP `200`、`engine: "造梦工坊 DreamForge v0.16.0"`。

## 3. 交接备忘与已知边界

- **透明未覆盖项**　本轮未消耗真实收费 LLM API 执行在线端到端流式生成（PL-01 ~ PL-23 使用本地 Mock LLM 与隔离临时目录）；V2 页面实测沿用施工阶段隔离副本结果。
- **本地旧数据注意**　`SAVE_SCHEMA_VERSION = 10` 零向后兼容：旧 v9 存档不匹配时由 `PRAGMA user_version` 报错拒绝加载，需按仓库规则重建/离线处理；本次未改动真实 `data/saves/`。
- **后续建议**　可在下一次提交前按 `git status` 复核并提交 v0.16 全量改动（注意排除 `data/`、`.env`、`logs/`、`dist/`、`plugins/` 运行期数据）；若后续引入 v0.17 方案，按三态前缀在 `docs/design/` 新建并同步契约与索引。
