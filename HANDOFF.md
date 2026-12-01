# HANDOFF（造梦工坊 · 当前会话交接面板）

> **更新时间**：2026-12-01 19:05 ｜ **当前版本**：`DreamForge v0.8.0`（`SAVE_SCHEMA_VERSION = 8` / `WORLDPACK_SCHEMA_VERSION = 2` / `CANON_SCHEMA_VERSION = 1`，**本轮零 Schema 变更**）
> **服务状态**：本地 `http://127.0.0.1:3789` 保持新版 `pnpm start`，`GET /api/health` 返回 `v0.8.0` HTTP 200。
> **同步状态**：`v0.8-lite` 代码已在 `main` 提交（`2282585`）；本轮仅新增验收报告并更新交接/索引文档，尚未提交。
> **契约同步状态**：`CONTEXT_AND_WORLDPACK_CONTRACT.md` 已同步至 `v0.8.0`；本轮仅补验收，无运行真源或契约变更，已评估**无需更新契约正文**。
> **激活阶段**：v0.8-lite 离线门禁、Playwright 浏览器实机与 `step-5` 真模型回合冒烟**全部完成**。

---

## 1. 立即执行清单（Next Action）

- [√] **v0.8 浏览器实机验收**：扩展微件 / 规则试演台 / `StateEffectEditor` / `action_popover` / 暂存胶囊 / `TurnCard` 徽章均已实测通过。
- [√] **真模型回合冒烟**：隔离数据实跑 1 轮，覆盖 `stagedStateEvents` + `onFireEffects` + `world_extension_context` 分层与落盘；后台场记完成后无重复结算。
- [√] **测试数据清理**：隔离服务已停止，一次性工程副本、世界包、存档与日志已删除；正式 `3789` 服务与真实存档未写入。
- [ ] **（可选）沉淀经验**：用 `st-card-lessons` 把 v0.8 踩坑写入 `造梦工坊及小说改编角色卡开发经验文档.md`。
- [ ] **（可选）扩展回归**：`test:phase1` / `phase2` / `phase5` / `playtest` / `test:lifecycle-live` 不属于 v0.8-lite 收口门禁，本轮未重跑。

---

## 2. 本轮关键决策与踩坑（Decisions & Gotchas）

1. **减法红线（已落实）**：无内核骰子、无 `onResolveEffects`、无模拟器伪 FTS；已删 `widget-templates.ts`、`import-jiangdaren.ts`、`jiangdaren-decomposed.ts` 与 `import:jiangdaren` 脚本（保留 `worldpack-templates.ts`、`build-canon-rag.ts`）。
2. **`layer` 与 `source` 解耦**：`layer` = 生命周期，`source` = 投影权限；`stagedStateEvents` 以 `(layer=0, source='user_edit')` 落盘，`onFireEffects` 以 `(layer=0, source='system_rule')`。回合诞生四段序：`preTurnResolved` → `triggeredOnce`(+`onFireEffects`) → 显式技能扣费(`skillId`) → `stagedStateEvents`。`preTurnResolved` 绝不跑 `onFireEffects`。
3. **新增测试编号**：`verify-invariants.ts` 已有 T31，v0.8 为 **T32（8A）/ T33（8C）/ T34（8B-lite）**，共 T1–T34。
4. **测试写法坑**：`POST /api/saves` 成功返回 **200**（非 201）；`CompiledTurnContext` 夹具请复用 `makeMinimalCompiled()`；`SaveStore` 删回用 `deleteTurnAndDescendants({ turnId })`；`MemoryRerankMode` 无 `'off'`。
5. **Windows 坑**：对同一文件并行 `edit_file` 会触发 user-mapped section 文件锁，必须串行；文档批量替换改用 PowerShell 脚本并注意文件 CRLF。
6. **服务重启**：停 3789 监听进程 → `pnpm start`（`IsDaemon: true`）→ 核验 `/api/health`。
7. **UI 沙盒**：`DreamForgeUI` SDK v0.8 协议见 [自定义UI面板SDK开发指南.md](./docs/guides/自定义UI面板SDK开发指南.md)；`emitStateEvents` 遇后台场记忙碌返回 409 `AFTERMATH_BUSY`。
8. **真模型验收实测**：`step-5` 回合正文 2,041 字，Pass2 58.7s、Pass3 148.6s、0 护栏告警；L0/L1 无扩展上下文，L2 含微件标记与结算摘要；9 条 `layer=0` 事件在 aftermath 后序列不变，终态 MP57 / Merit15 / Phase2 / Token×1 / Badge 正确。

---

## 3. 关键文件锚点（File Pointers）

- [v0.8 方案文档](./docs/design/造梦工坊v0.8创作扩展接口与确定性结算演进方案.md) — 已全量 `[√]`。
- [v0.8.0 验收报告](./docs/reports/v0.8.0创作扩展接口与确定性结算验收报告.md) — 浏览器实机与真模型冒烟主报告。
- [CONTEXT_AND_WORLDPACK_CONTRACT.md](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md) — 契约真源（现行 `v0.8.0`）。
- 共享：[types.ts](./src/shared/types.ts)、[widget-sdk.ts](./src/shared/widget-sdk.ts)、[state-effects.ts](./src/shared/state-effects.ts)、[worldpack-linter.ts](./src/shared/worldpack-linter.ts)（21 项）。
- 服务端：[save-store.ts](./src/server/db/save-store.ts)、[state-projector.ts](./src/server/engine/state-projector.ts)、[orchestrator.ts](./src/server/engine/orchestrator.ts)、[pass1-director.ts](./src/server/engine/pass1-director.ts)、[pass2-writer.ts](./src/server/engine/pass2-writer.ts)、[pass3-aftermath.ts](./src/server/engine/pass3-aftermath.ts)、[user-state-validation.ts](./src/server/engine/context/user-state-validation.ts)、[live-diagnostics.ts](./src/server/engine/context/live-diagnostics.ts)、[condition-evaluator.ts](./src/server/engine/context/condition-evaluator.ts)、[index.ts](./src/server/index.ts)（`/state-events`、`/turns/stream`、`/simulate`、`ENGINE_VERSION = 'v0.8.0'`）。
- 前端：[App.tsx](./src/web/App.tsx)、[PlayWorkspace.tsx](./src/web/components/PlayWorkspace.tsx)、[ActionDock.tsx](./src/web/components/ActionDock.tsx)、[TurnCard.tsx](./src/web/components/TurnCard.tsx)、[SandboxWidgetFrame.tsx](./src/web/components/SandboxWidgetFrame.tsx)、[WorldPackStudio.tsx](./src/web/components/WorldPackStudio.tsx)、[WorldPackSimulatorPanel.tsx](./src/web/components/WorldPackSimulatorPanel.tsx)、[StateEffectEditor.tsx](./src/web/components/StateEffectEditor.tsx)、[StoryDirectivesEditor.tsx](./src/web/components/StoryDirectivesEditor.tsx)。
- 测试：[verify-invariants.ts](./scripts/suites/verify-invariants.ts)（T32–T34）、[verify-phase3.ts](./scripts/suites/verify-phase3.ts)（已迁 `/simulate`）、[verify-phase4.ts](./scripts/suites/verify-phase4.ts)（内联夹具）。

---

## 4. 里程碑压缩表（Done Summary）

| 阶段 | 交付物 | 状态 |
| :--- | :--- | :---: |
| v0.4.x / v0.5.0 / v0.6.0 | 6 层 Harness、线性时间线、`SaveLifecycleService`、`layer` 分层、同源渲染核 | [√] |
| v0.7.0 | 7 项能力、动态实体、自定义模块、`ConditionSpec/StoryDirective`、5 模板、自适应抽屉、实体升格、百科工坊 Lint | [√] |
| v0.8.0（8A + 8C + 8B-lite） | UI 面板 SDK v0.8 / `action_popover` / `countDelta` / 规则试演台 `/simulate` / `onFireEffects` / Linter 21 项；离线门禁全绿 | [√] |
| v0.8 浏览器实机验收 | Playwright 覆盖扩展微件、试演台、副作用编辑器、浮层/胶囊、徽章与回合后清理 | [√] |
| v0.8 真模型回合冒烟 | `step-5` 隔离实跑 1 轮；L2 分层、四段序、落盘与 aftermath 防重全部通过 | [√] |

---

## 5. 新会话一键启动口令

> `接手会话：v0.8.0 已完整交付，浏览器实机与真模型冒烟均已通过，测试数据已清理。等待用户新需求；如需继续扩展回归，可自行选择 phase1/2/5/playtest/lifecycle-live。`
