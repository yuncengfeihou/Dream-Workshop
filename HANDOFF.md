# HANDOFF（当前会话交接面板）

> **更新时间**：2026-11-28 ｜ **当前版本**：`造梦工坊 DreamForge v0.4.9`（`SAVE_SCHEMA_VERSION = 5`，`127.0.0.1:3789` 已由新版 `v0.4.9` 独立进程 `PID 3732` 接管，`GET /api/health` = HTTP 200；由 PowerShell `Start-Process` 拉起，不受会话/终端超时影响）  
> **同步状态**：`v0.4.9` 复审缺陷修复 R1–R5 与 T1 扩展 / T12–T14 回归均已完工并通过全量门禁；文档索引、修复方案进度标记（全部 `[√]`）与交接档已同步，**未提交/推送 GitHub**。  
> **激活阶段**：本轮交付完成；下轮可进入 `v0.4.9` 实机游玩观察或规划下一轮产品/ Schema 演进（见第 4 节遗留项）。

---

## 1. 立即执行清单（Next Action）

- [x] **Batch 1（R1–R3）**：长档 `adaptive` 改写、`user_edit` 复活墓碑/CSE 清理、第 0 回序幕空正文同源占位 —— 全部落地。
- [x] **Batch 2（R4–R5）**：全档场记收敛等待（含 `AbortSignal`）、写接口 `turnPipelineGate` 守卫、重抽期前端禁发、归一化器复用当前 `state` —— 全部落地。
- [x] **回归与交付**：`typecheck` / `test:invariants`（T1–T14）/ `test:v2`（19/19）/ `lint:worldpack` / `test:phase3`（4/4）/ `test:phase4`（5/5）/ `build` 全绿；旧 `3789` 已停、新版已拉起并核验健康。
- [ ] **可选下一步**：实机游玩一轮长档（>36 回）验证 `adaptive` 快模型改写与重抽期输入锁定手感；或按第 4 节推进 `scheduledEvents` 消费态设计。

---

## 2. 本轮关键决策、避坑与环境真相（Decisions & Gotchas）

1. **R1 根因**：`pass0-compiler.ts` 大池（>36）不水合 `eligibleMemoriesAll`，原实现误传 `.length` 给 `shouldTriggerAdaptiveRewrite` 致恒为 `false`；已改为 `eligibleMemoryCount`，T13 以「trace 首步摘要含『快模型』」作为回归防线。
2. **R2 语义**：`ENTITY_UPDATED` 仅在 `user_edit` + 非「已故」状态时视为复活，复活的同一事件内清墓碑、重置 `cse.situational='常态'`（留 `cseHistory` 证据链）与 `delta='暂无偏离'`；非人工 `ENTITY_UPDATED` / `NPC_CREATED` 对已故或墓碑人物一律 `break`。用户显式传入的 `cseSituational` / `delta` 优先，不被默认值覆盖。
3. **红线**：`POST /api/saves/:id/turns/stream` 绝不因 `aftermathQueue.busy` 返回 409；服务端统一用 `waitForSaveIdle(saveId, signal)` 优雅等待整档在途场记（含非头回合重抽），客户端断流即 `AbortError` 释放，不挂死 SSE。
4. **前端语义**：`ActionDock.resyncing` 只轻禁输入/发送并替换占位文案「正在重抽场记，请稍候…」，不接管 `streaming` 流式渲染态；`App.handleSubmitTurn` 同步拦截 `resyncingTurnIdRef`。
5. **R5 边界**：仅改 `/manual-event`（`state: curState`）与深谋导演 `runtimeCanonicalizer`（基于 `stateBefore`）；其余 4 处 `projectStateAt` 前置构造属因果前提，保持不动。
6. **测试离线化**：T13 通过临时 stub `globalThis.fetch` 抛错模拟断网，确定性触发「快模型改写→降级规则改写」路径，不产生任何外部 API 请求与费用。

---

## 3. 关键文件锚点（File Pointers）

- **方案与索引**：[v0.4.9复审缺陷精确修复方案](./docs/design/造梦工坊v0.4.9复审缺陷精确修复方案.md)（全部 `[√]`）｜ [docs/README.md](./docs/README.md#L107) 第六节收尾 ｜ [v0.4.8源码复审报告](./docs/reports/v0.4.8源码复审与聊天上下文生命周期专项报告.md)
- **R1**：[pass0-compiler.ts:878-885](./src/server/engine/pass0-compiler.ts#L878-L885)
- **R2**：[state-projector.ts:31-34](./src/server/engine/state-projector.ts#L31-L34)、[state-projector.ts:122-259](./src/server/engine/state-projector.ts#L122-L259)、[state-projector.ts:289-314](./src/server/engine/state-projector.ts#L289-L314)
- **R3**：[pass2-writer.ts:221](./src/server/engine/pass2-writer.ts#L221)、[pass2-writer.ts:407](./src/server/engine/pass2-writer.ts#L407)、[copilot-context.ts:188](./src/server/engine/copilot-context.ts#L188)
- **R4**：[aftermath-queue.ts:167-205](./src/server/engine/aftermath-queue.ts#L167-L205)、[orchestrator.ts:237-246](./src/server/engine/orchestrator.ts#L237-L246)、[copilot-chat.ts:69-70](./src/server/engine/copilot-chat.ts#L69-L70)、[index.ts:2282-2312](./src/server/index.ts#L2282-L2312)、[App.tsx:1038](./src/web/App.tsx#L1038)、[ActionDock.tsx:57-84](./src/web/components/ActionDock.tsx#L57-L84)
- **R5**：[index.ts:2451-2468](./src/server/index.ts#L2451-L2468)、[orchestrator.ts:254-260](./src/server/engine/orchestrator.ts#L254-L260)、[orchestrator.ts:311](./src/server/engine/orchestrator.ts#L311)
- **回归门禁**：[verify-invariants.ts](./scripts/suites/verify-invariants.ts)（T1–T14）｜ 服务日志：`data/server-restart.log`

---

## 4. 里程碑压缩表（Done Summary）

| 阶段 | 交付物 | 状态 |
| :--- | :--- | :---: |
| Batch 1–7 (v0.4.4–v0.4.5) | 千轮分页、XML 上下文、服务端 `ui-state.json`、外置大脑、Schema v5 思维链隔离 | ✅ |
| v0.4.6 – v0.4.8 | 极简书架、契约与 Linter、T1–T11、16 项零破档全量修复、独立工程上云 | ✅ |
| v0.4.9 | R1–R5 复审缺陷修复 + T1 扩展 / T12–T14 + 全量门禁 + 构建重启交付 | ✅ |

**暂缓演进项（下轮候选）**：`scheduledEvents` 过期/已消费态（涉及 WorldPack/Schema 演进）；Copilot 顶部回卷双向提示（纯 UI）；回合硬删除（须补 `turns_prose_fts` 与 Copilot `anchor_turn_id` 清理）。

---

## 5. 新会话一键启动口令

> `接手会话：读取 HANDOFF.md 确认 v0.4.9 已交付，检查 3789 健康状态后按需进入实机观察或下一轮演进`
