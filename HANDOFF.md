# HANDOFF（造梦工坊 · 当前会话交接面板）

> **更新时间**：2026-12-01 18:25 ｜ **当前版本**：`DreamForge v0.8.0`（`SAVE_SCHEMA_VERSION = 8` / `WORLDPACK_SCHEMA_VERSION = 2` / `CANON_SCHEMA_VERSION = 1`，**本轮零 Schema 变更**）  
> **服务状态**：本地 `http://127.0.0.1:3789` 已用新版 `pnpm start` 重启，`GET /api/health` 返回 `v0.8.0` HTTP 200。  
> **同步状态**：`v0.8-lite` 全部改动仍在工作区，**尚未提交 Git、未推送远端**（用户未要求）。  
> **契约同步状态**：`docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md` 已同步至 `v0.8.0`（新增 §三.5 v0.8 写入口与确定性结算、§4.4 `onFireEffects`、Linter 21 项、`test:invariants` T1–T34）；`ARCHITECTURE.md`、`AGENTS.md`、`README.md`、`docs/README.md`、方案文档 `[√]` 均已同步。**无待补契约项。**  
> **激活阶段**：v0.8-lite 已落地并通过离线全量门禁；**浏览器实机验收未覆盖**（见 §1）。

---

## 1. 立即执行清单（Next Action）

- [ ] **（可选）补做 v0.8 浏览器实机验收**：上轮 browser 子代理（flash）因额度耗尽未能执行，用户拍板跳过。建议用一次性测试世界包/存档（验收后删除，勿动真实存档）核对：
  - 世界包工坊「扩展微件」无内置模板列表且支持 `action_popover`；「规则试演台」能载入同作品存档并覆写 phase/指标；「指令与结局」`once` / `until_resolved` 显示 `StateEffectEditor`，切 `persistent` 自动清空。
  - 游玩台 `ActionDock` 的 `action_popover` 浮层、`emitStateEvents` 落盘、`stageTurnPayload` 胶囊（可删、`overwriteText:false`）、`TurnCard` 轻徽章（需一次真回合）。
- [ ] **（可选）提交 Git**：当前 v0.8 全部改动未提交；提交前确认暂存区无个人存档/密钥。
- [ ] **（可选）真模型回合冒烟**：用 `VACUUM INTO` 热备副本 + 隔离 `data/` 实跑一轮带 `stagedStateEvents` + `onFireEffects` 的回合，核对 `<world_extension_context>` 仅入 L2 热区（目前仅夹具/离线 stub 验证）。
- [ ] **（可选）沉淀经验**：用 `st-card-lessons` 把 v0.8 踩坑写入 `造梦工坊及小说改编角色卡开发经验文档.md`。

---

## 2. 本轮关键决策与踩坑（Decisions & Gotchas）

1. **减法红线（已落实）**：无内核骰子、无 `onResolveEffects`、无模拟器伪 FTS；已删 `widget-templates.ts`、`import-jiangdaren.ts`、`jiangdaren-decomposed.ts` 与 `import:jiangdaren` 脚本（保留 `worldpack-templates.ts`、`build-canon-rag.ts`）。
2. **`layer` 与 `source` 解耦**：`layer` = 生命周期，`source` = 投影权限；`stagedStateEvents` 以 `(layer=0, source='user_edit')` 落盘，`onFireEffects` 以 `(layer=0, source='system_rule')`。回合诞生四段序：`preTurnResolved` → `triggeredOnce`(+`onFireEffects`) → 显式技能扣费(`skillId`) → `stagedStateEvents`。`preTurnResolved` 绝不跑 `onFireEffects`。
3. **新增测试编号**：`verify-invariants.ts` 已有 T31，v0.8 为 **T32（8A）/ T33（8C）/ T34（8B-lite）**，共 T1–T34。
4. **测试写法坑**：`POST /api/saves` 成功返回 **200**（非 201）；`CompiledTurnContext` 夹具请复用 `makeMinimalCompiled()`；`SaveStore` 删回用 `deleteTurnAndDescendants({ turnId })`；`MemoryRerankMode` 无 `'off'`。
5. **Windows 坑**：对同一文件并行 `edit_file` 会触发 user-mapped section 文件锁，必须串行；文档批量替换改用 PowerShell 脚本并注意文件 CRLF。
6. **服务重启**：停 3789 监听进程 → `pnpm start`（`IsDaemon: true`）→ 核验 `/api/health`。
7. **UI 沙盒**：`DreamForgeUI` SDK v0.8 协议见 [自定义UI面板SDK开发指南.md](./docs/guides/自定义UI面板SDK开发指南.md)；`emitStateEvents` 遇后台场记忙碌返回 409 `AFTERMATH_BUSY`。

---

## 3. 关键文件锚点（File Pointers）

- [v0.8 方案文档](./docs/design/造梦工坊v0.8创作扩展接口与确定性结算演进方案.md) — 已全量 `[√]`（8V-3 注明浏览器实机未覆盖）。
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
| v0.8.0（8A + 8C + 8B-lite） | UI 面板 SDK v0.8 / `action_popover` / `countDelta` / 规则试演台 `/simulate` / `onFireEffects` / Linter 21 项；`typecheck`、`build`、`lint:worldpack`、`test:invariants`(T1–T34)、`batch-d`、`lifecycle`、`rollback`、`v2`、`phase3`、`phase4` 全绿；服务 `v0.8.0` HTTP 200 | [√] |
| v0.8 浏览器实机验收 | 因 browser 子代理额度耗尽，用户拍板跳过 | [ ] 未覆盖 |

---

## 5. 新会话一键启动口令

> `接手会话：v0.8.0 已交付。如需，请用一次性测试数据补做 v0.8 浏览器实机验收（扩展微件 / 规则试演台 / onFireEffects 编辑器 / action_popover 与暂存胶囊），验收后清理测试数据；否则等待用户新需求。`
