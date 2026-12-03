# HANDOFF（造梦工坊 · 当前会话交接面板）

> **更新时间**：2026-12-03 02:03 ｜ **当前版本**：`DreamForge v0.9.0`（`SAVE_SCHEMA_VERSION = 8` / `WORLDPACK_SCHEMA_VERSION = 2` / `CANON_SCHEMA_VERSION = 1` / `PRESET_SCHEMA_VERSION = 3`；**零 SQLite Schema 变更**）
> **服务状态**：本地 `http://127.0.0.1:3789` **已停止旧进程并启动最新版构建产物**（`GET /api/health` 返回 HTTP 200 `DreamForge v0.9.0`）。
> **同步状态**：`v0.8-lite` 已提交 `main`（`2282585`）；其后的 **v0.8 UI 改造**、**v0.9.0 主体升级** 与本轮 **全站缺陷修复（FIX-1–FIX-5）全部源码及文档** 均已落盘本地工作区，尚未提交 Git。
> **契约同步状态**：**已同步至最新版运行态**。[CONTEXT_AND_WORLDPACK_CONTRACT.md](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md) 与 [docs/README.md](./docs/README.md) 均已合入 `auto_channel` 统一门控与 `/simulate` SSOT、`allEntities` 全量透传、`worldEntityChecks` 排覆灭、短回合 `repair` 502、Copilot 清洗/思考落盘/`contentRevision` 竞态与 409 删锁、`T1–T44` 及 **22 项 Linter**（含 `UNREACHABLE_AUTO_ENTITY`）；`ARCHITECTURE.md` 无结构分层变更无需改写。
> **激活阶段**：**全站缺陷修复方案（`FIX-1–FIX-5`，17 P1 + 17 P2）已全部 `[√]` 验收上线，等待按需推进「世界包工坊减负与交互升级方案（WP-1–WP-5）」或 Git 整理提交。**

---

## 1. 立即执行清单（Next Action）

- [ ] **按需开工世界包工坊 UI 减负方案（`WP-1–WP-5`）**：[世界包工坊减负、隐形上下文补全与交互升级方案](./docs/design/造梦工坊世界包工坊减负、隐形上下文补全与交互升级方案.md)（其中 `WP-3.2` 清空落盘、`WP-2.2` 关系联想池与 `StateEffectEditor` 残留清理已在 `FIX-3/4` 提前落地）。
- [ ] **Git 整理与提交（待用户拍板）**：核对本地工作区改动（确认零 `.env` / 个人存档混入，留意 `data/` 基准文件）后按需提交。
- [ ] **真模型长链路抽检（按需）**：本次验收 10 项构建/自动化门禁与 5 项隔离浏览器交互全绿，未跑真大模型 Live 对话（`test:lifecycle-live` / Copilot 流式实机 `/copilot/chat` 依赖外部模型调用）；可随时在 `127.0.0.1:3789` 对短回合护栏 `repair`、Copilot 标签思考分流与异名思考闭合实测抽检。

---

## 2. 本轮关键交付与避坑（FIX-1 – FIX-5）

1. **上下文门控 & 同源性（FIX-1）**：`entity-gate.ts` 统一 `auto_channel`（归一化静态 `region`、放行 `hidden`、阻断非活跃/跨区/覆灭/已结）并抽离 SSOT `evaluateAutoEntityActivation`，打通 Pass 0 通道 2、`/simulate` 与 `anomaly_infinite` 模板（新增 Linter 第 22 项 `UNREACHABLE_AUTO_ENTITY`）；`Pass 2` 与 `Copilot` 均透传全量 `allEntities`；`worldEntityChecks` 默认排除覆灭/消耗/遗失/归档；短回合 `repair` 空结果拦截 HTTP 502 不清告警；Copilot 接入流式控制/思考过滤、`on_store` + 非空拦截、`contentRevision`/`signal.aborted` 竞态守卫、`<system_rules>`/`<volume title>` 与流式中 `DELETE` 409；前端 SSE 提前干净 EOF 静默校准、历史旧窗 `/resync-aftermath` 原地刷新完整 `layer=0/1/2`；记忆小池支持至 `60` 且留最新、`user_deleted` 不占 FTS 槽位、`FACT_LEARNED` 人工 edit 可降回 `private`。
2. **正则引擎、流式过滤器与预设工坊（FIX-2）**：`buildInlineWidgetTagRegex` 修复自闭合贪婪吞正文；`degradeProseToMarkdown` 修复命名捕获组 `TypeError`；`text-rules.ts` 新增尾部未闭合静默控制标签规则，并以 **首个闭合思考块偏移 `firstClosedThinkIndex` 位置判定**区分“前置未闭合思考头（`B1-2`）”与“闭合后孤立 `</think>`（`T42`）”；`createStreamingControlTagFilter` 修复带属性跨块等待、末尾标志时序与异名跨块闭合（17 字符尾缓冲）；`ProseRenderer` 内嵌微件补传 `onEmitStateEvents`/`onStageTurnPayload`；`PresetEngine v3` 保留 `speakerTemplate`、修复短篇无上限不回退预设、`<120` 极短上限不被抬高、改组单选互斥；`PresetsRulesWorkspace` 切包即清旧元信息防写串、切 `for_display` 自动建 `component`、同步开关状态、统一 `compileRegexSafe` 与补全模板字段。
3. **世界包持久化、`promote-entity` 与工坊编辑器（FIX-3 / FIX-4）**：`updateMeta`/`PUT entities` 支持 `companionName`/`terminology`/`region`/`physiologyAnchor`/`triggers` 显式清空不回弹；`updateInitialState` 与 `alignInitialStateWithMeta` 在修改主角名/阶段名时同事务联动 `initial_state`、试演台与新开档；`promote-entity` 保留角色 `region` 与 `group`、可清空 `owner`/`tag`、不产孤儿 `auto` 规则并做 preLint 拦截；世界包导出支持 RFC 5987 中文文件名，导入探活 `initial_state` 并严格校验/清除恶意资产路径；前端抽离复用 `CsvTextInput` 不吞中英文逗号空格；`StateEffectEditor`/`CustomModulesEditor`/`ConditionSpecEditor` 消除切换残留与伪真 OR 分支；`WorldPackStudio` 修复预览内置规则融合、刷新保选态、切包序号防串写、删包防白屏、微件重名拦截、精确墓碑匹配与纯角色关系联想池。

---

## 3. 关键文件锚点（File Pointers）

- [全站缺陷修复精确方案（FIX-1~FIX-5 全 `[√]`）](./docs/design/造梦工坊全站缺陷修复精确方案（创作工坊、正则预设与上下文生命周期）.md)
- [CONTEXT_AND_WORLDPACK_CONTRACT.md](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md) — 已同步 `auto_channel`、Copilot 守卫、`repair` 502、**Linter 22 项**与 **`T1–T44`** 契约真源（SSOT）。
- [verify-invariants.ts](./scripts/suites/verify-invariants.ts) — 包含 `T1–T44` 核心契约与本轮回归对抗用例。
- 核心修改：`text-rules.ts`、`entity-gate.ts`、`pass0-compiler.ts`、`pass2-writer.ts`、`pass3-aftermath.ts`、`copilot-context.ts`、`copilot-chat.ts`、`condition-evaluator.ts`、`state-projector.ts`、`retrieval.ts`、`save-store.ts`、`worldpack.ts`、`preset-engine.ts`、`world-capabilities.ts`、`worldpack-linter.ts`、`index.ts`、`ProseRenderer.tsx`、`PresetsRulesWorkspace.tsx`、`WorldPackStudio.tsx`、`CsvTextInput.tsx`、`StateEffectEditor.tsx`、`ConditionSpecEditor.tsx`、`App.tsx`。

---

## 4. 里程碑压缩表（Done Summary）

| 阶段 | 交付物 | 状态 |
| :--- | :--- | :---: |
| v0.4 – v0.8 UI | 6 层 Harness、线性时间线、7 项能力/Linter 21 项、SDK / `/simulate`、`onFireEffects` + UI 5+2 改造 | [√] |
| v0.9.0 | 全 XML 协议、场记防误锁流控与风味速填芯片、`PresetDocument v3` 三段调音台与流式思考分流 | [√] |
| **全站缺陷修复（本轮）** | `FIX-1`~`FIX-5` 共 17 P1 + 17 P2 精准根治、`T39–T44`、22 项 Linter、10 项门禁 + 5 项隔离浏览器冒烟全绿 | [√] |

---

## 5. 新会话一键启动口令

> `接手会话：请读取 AGENTS.md 与 HANDOFF.md，当前造梦工坊全站缺陷修复（FIX-1–FIX-5）已验收上线在 127.0.0.1:3789，请待命推进 WP-1–WP-5 或 Git 整理。`
