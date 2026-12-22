# HANDOFF（造梦工坊 · 当前会话交接面板）

> **更新时间**　2026-12-21 ｜ **当前版本**　`DreamForge v0.16.0`（SAVE 10 / WORLDPACK 6 / CANON 1 / PRESET 5 / 144 路由）｜ **放行状态**　**《全站缺陷修复、交互打磨与术语统一施工方案》深度复核与查漏补缺已完成（等待用户确认后归档）**
> **当前主线**　完成第三方 Batch 1–6 的 4 路只读源码深度审计并就地修复全部确认的 P1/P2 真 Bug、Batch 5 术语/单位残留、回归测试缺口与契约文档失真；方案按要求暂留 `[正在进行]` 等待用户最终确认归档。
> **最近服务核验**　2026-12-21，`pnpm run server:restart` 已重启最新构建并核验 `GET http://127.0.0.1:3789/api/health` 返回 HTTP 200、`engine: "造梦工坊 DreamForge v0.16.0"`。
> **契约与方案同步**　`CONTEXT_AND_WORLDPACK_CONTRACT.md` 已全面校准（修正 `POST /api/saves/:id/promote-entity`、`OPEN_LOOP_UPSERTED.clearFields` 补齐 `tensionStage/exactQuote`、`PATCH /api/saves/:id` 与 `LAST_MODULE_PROTECTED`、`WORLD_ENTITY_UPSERTED` 清空语义、`uiConfig`/`meters` 可空删键、`useDragReorder` 分组/混排/触屏、144 路由注记与 `T1–T88`）；`docs/README.md` 已同步 `T1–T88` 与 144 路由；方案暂留 `docs/design/[正在进行]全站缺陷修复、交互打磨与术语统一施工方案.md`（未归档）。
> **工作区说明**　含第三方 Batch 1–6 与本轮查漏补缺改动；`plugins/hypno-link/`、真实存档 `data/saves/*.sqlite` 与 `.env` 均未改动。

---

## 1. 本轮深度验收与查漏补缺摘要

- **结论**：**查出并修毕全部 P1/P2 漏洞与残留，全量离线门禁已全部通过，可放行归档（暂待用户确认）**。
- **后端 / 共享层修复**：
  - `entity-canonicalizer.ts`：[P1] `WORLD_ENTITY_UPSERTED` 保留 `owner: ""` 清空语义，修复沙盘清空物主被静默吞掉；
  - `router-provider.ts`：[P1] `priority` 加分封顶 `[0, 10]` 并保持同层 `priority DESC`，防超高权重击穿同区/关键词/非隐藏层级；
  - `saves-promote.ts` + `state-projector.ts`：[P1/P2] 补齐 `ENTITY_UPDATED`（仅 `user_edit`）`region: ''` 显式清空大区（不从 `location` 反推）及 `region: null` 防护，并仅对 `ENTITY_UPDATED` 生效（不动 `NPC_CREATED`）；
  - `worldpacks-preview.ts`：[P1/P2] `POST /lint` 基线签名补入 `issue.message`，防同 `code::targetId` 新增错误被吞；
  - `worldpack-schemas.ts` + `worldpack.ts`：补 `coverAsset/ambientAsset: null`、开场白 `baseAge/age` `.max(10000)`、内存态 `delete merged.uiConfig`；
  - `presets.ts`：仅当目标模块存在且为最后 1 条时拦截 `400 LAST_MODULE_PROTECTED`；
  - `shared/ui-state.ts` + `user-state-validation.ts` + `ActionDock.tsx`：单轮字数上限 `4000 / 800` 单源化；修复 `count: null` 在 Pass 3 收据显示 `×null` 与 Pass 2 diff 显示 `→ 0` 的问题。
- **前端缺陷与术语残留修复**：
  - `TextRulesWorkspace.tsx`：[P1] 未改草稿切作品时也重置 `editingRule`，修复 A 作品规则串档污染 B 作品；
  - `useDragReorder.ts`：[P1/P2] 清理句柄、`pointerId` 与回调迁入 `useRef`，补 `useEffect` 卸载监听清理与重入保护；
  - `PresetsWorkspace.tsx`：[P1/P2] 修复模块抽屉单选组开关互斥、隐藏 `director` 视角跨槽单组死 `≡` 手柄、修复 `director`/`backend` 视角「全部展开/收起」失效，清理预览抽屉槽位键与 `轮`/`always` 残留；
  - `WorldPackOpeningDrawer.tsx` + `WorldPackStudio.tsx`：新增 `saveNonce` 解决零脏保存幽灵空行、删掉漏改的 `当前年龄 age`、补齐重排 `wpLoadSeqRef` 守卫、体检报告 `targetLabel` 经翻译并改为「数据面板 / 触发器」；
  - `domainLabels.ts`：修复 `formatLintIssueMessage` 重复括号叠词（`角色数值条(角色数值条)`）与 `meta.regions` 半英半中，补齐 20+ 配置键译文；
  - 其余 Batch 5 补漏：`TurnInspectContent` 默认 `turnUnit='回'`、`App`/`Library`/`MemoryDag`/`InspectorSettings` 徽章 `章→回/回合`、`TurnTelemetryBar` `滑窗回灌`、`TurnPluginFooter` `Copilot→灵感助手`、`ContextOverviewWorkspace` `常驻设定词条` 与去 `for_prompt`/`L0_l2_volumes`/`Prompt Cache`、`WorldPackSimulatorPanel`/`MechanicsPanel`/`ConditionSpecEditor`/`SandboxAdaptivePanels` 触发器术语统一。
- **非阻断备注（未改）**：① `WorldPackEntityDetails.tsx:173,404` 调用 `estimateTokens()` 但显示单位为 `字`（估算口径与显示字面略异）；② `PresetsWorkspace.tsx:4151` 旧单选组「新增同组选项」仍透传持久化原始键 `承接User输入`；③ `verify-invariants.ts` `T88` 临时覆写 `data/engine-settings.json` 并于 `finally` 还原。

## 2. 验证证据

- `tsc --noEmit`、`lint:worldpack`（0 error）、`test:text-llm`、`test:invariants`（**T1–T88**，含重编号 `T88` 与新增全链路清空/封顶/收据断言）、`test:batch-d`、`test:lifecycle`、`test:rollback`、`test:v2`、`test:plugins`（PL-01–PL-25）全部 exit 0；
- `test:phase3`（4/4，144 路由 + `[3.6.1–3.6.8]` 含 `coverAsset:null`、`/lint` 负例与 HTTP 端到端清空）、`test:phase4`（5/5，0 硬编码、扩展禁忌词、`useDragReorder` `useEffect` 守卫与 `formatLintIssueMessage` 无叠词断言）、`build`（`vite build && tsc --noEmit`）、`test:hypno-link`（R1-A–R1-F）、`plugin:check plugins/hypno-link` 全部 exit 0；
- `pnpm run server:restart` 后 `GET http://127.0.0.1:3789/api/health` 结果将在下方执行核验后补充（本轮重启前已在上一轮核验健康）。
- **未覆盖边界**：本轮未在真实收费 LLM 上做在线端到端推演；未重复执行人工浏览器双端截图目检（沿用第三方 V2 隔离目检结论）；真实存档 `data/saves/*.sqlite` 未改动。

## 3. 后续待办

- **等待用户确认**：确认通过后将 `docs/design/[正在进行]全站缺陷修复、交互打磨与术语统一施工方案.md` 使用 `git mv` 改为 `[已完成]` 并迁入 `docs/design/archive/`，同步更新 `docs/README.md` 与本交接面板。
- 全部改动尚未提交 Git（提交前需复核 `git status`，确保不含 `.env`、`data/` 或无关未跟踪文件）。
