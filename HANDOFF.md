# HANDOFF（造梦工坊 · 当前会话交接面板）

> **更新时间**：2026-12-02 12:15 ｜ **当前版本**：`DreamForge v0.9.0`（`SAVE_SCHEMA_VERSION = 8` / `WORLDPACK_SCHEMA_VERSION = 2` / `CANON_SCHEMA_VERSION = 1` / `PRESET_SCHEMA_VERSION = 3`；**零 SQLite Schema 变更**）
> **服务状态**：本地 `http://127.0.0.1:3789` **已运行最新版 `DreamForge v0.9.0`**（`GET /api/health` 返回 HTTP 200；`GET /api/presets` 正常返回 3 套 v3 预设含自动创建的 `dreamforge-native` 与无损归一化的旧预设）。
> **同步状态**：`v0.8-lite` 已提交 `main`（`2282585`）；其后的 **v0.8 UI 布局与创作工坊改造（已验收）** 与本轮 **v0.9.0 全量实现、验收报告及契约同步** 均已落盘本地工作区，尚未提交 Git。
> **契约同步状态**：**已同步至 `v0.9.0`**。[CONTEXT_AND_WORLDPACK_CONTRACT.md](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md)、[ARCHITECTURE.md](./ARCHITECTURE.md) 与 [docs/README.md](./docs/README.md) 均已合入全 XML 上下文协议、流式思考标签分流、场记期流控、`hasPendingAncestors`、`PresetDocument v3` 三段契约与 `T1–T38` 门禁。
> **激活阶段**：**`DreamForge v0.9.0` 全批次（9A / 9B / 9C / 9D / 9V）已全量落地并验收通过，等待用户实机把玩反馈或整理提交 Git。**

---

## 1. 立即执行清单（Next Action）

- [ ] **Git 整理与提交（待用户拍板）**：核对工作区改动（含 v0.8 UI 改造 + v0.9.0 全部源码与文档，确认零 `.env` / 个人存档混入，留意 `data/presets/dreamforge-native-v2.preset.json` 是否需还原）后按需提交推送。
- [ ] **实机把玩与预设调优（按需）**：在 `http://127.0.0.1:3789` 体验原生 v3 预设（48 模块调音台、隐式 vs 显式 `<Thoughtchain>` 切换、跨预设模块缝合、场记期起草锁定与导演纸条 5 颗风味速填芯片），如需新增原生配方模块或微调权重可直接增量迭代。
- **待用户拍板**：是否将本地已验收的 v0.8 UI 改造 + v0.9.0 改动整理提交至 Git 仓库。

---

## 2. 本轮关键决策与避坑（Decisions & Gotchas）

1. **全 XML 上下文净化 & 透视镜保真（Batch 9A）**：Pass 2 第 0 回占位改为 `<session_start />`，历史 `user` 改 `<player_action turn="N">`，历史 `assistant` 保纯净正文；透视镜 `L1_window` 拆分为真实 `user/assistant` 段并附角色徽章；Copilot `<recent_story_window>` 全面改 `<turn>/<player_input>/<prose>` XML。
2. **场记期禁发不禁写 & F5 自愈（Batch 9B）**：前端 `aftermathPending` 期间保持起草/纸条/微件暂存可用，仅锁定发送与回车并隐藏旧选项占位；`App.tsx` 的 **`loadBootstrap` 与 `refreshActiveSave` 两条路径**均须按 `aftermathStatus?.busy` 自动接续轮询（E2E 实机抓出并根治了 F5 冷启动漏锁 Bug）；后端 `runRegenerateTurnPipeline` 查 `hasPendingAncestors(id, N)` 避免重续第 `N` 回因自身场记误报等待。
3. **`PresetDocument v3` 彻底去固化与思考分流（Batch 9C/9D）**：`NarrativeSpec` 仅留 `targetMinChars / targetMaxChars`；彻底移除 `layer` / `cotMode` / `cacheTier` / `st-importer.ts` 及 `/api/presets/import-st`；`before_history` 绝不展开随机宏守 KV Cache，`after_history` / `post_action` 正常展开且支持 `{{thinking_checklist}}` 跨 `writer+director` 聚合；`createStreamingControlTagFilter({ onThinkingDelta })` 经真实 `step-5` 双轨验证可将 `<Thoughtchain>` 无缝分流至 `ThinkingBlock`（混合分隔符 `\n\n---\n\n`、0 正文残留、0 下轮回灌）。
4. **旧预设无缝兼容**：`PresetEngine` 自动创建 `dreamforge-native.preset.json`（48 模块），并对既有磁盘旧预设（`dreamforge-native-v2` / `mirror-daan`）执行无崩溃内存归一化；新导入入口 `POST /api/presets/import` 执行严格 v3 Zod 校验并显式拒绝 ST 原始格式。
5. **实机体验防呆修正**：预设工坊新增/跨预设缝合模块时自动展开目标大区与子分组，防止新模块落入折叠区不可见。

---

## 3. 关键文件锚点（File Pointers）

- [v0.9.0 验收主报告](./docs/reports/v0.9.0上下文协议净化、场记流控与三段式写作预设验收报告.md) — 9 项离线门禁、桌面/移动端 E2E-1~E2E-5、`step-5` 真模型双轨数据与分级清单。
- [v0.9 优化方案](./docs/design/造梦工坊v0.9上下文协议净化、场记流控与三段式写作预设优化方案.md) — 全部 `[√]` 封盘归档。
- [CONTEXT_AND_WORLDPACK_CONTRACT.md](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md) — `v0.9.0` 生效核心契约真源（SSOT）。
- 共享/服务端：[types.ts](./src/shared/types.ts)、[text-rules.ts](./src/shared/text-rules.ts)、[preset-engine.ts](./src/server/preset/preset-engine.ts)、[pass1-director.ts](./src/server/engine/pass1-director.ts)、[pass2-writer.ts](./src/server/engine/pass2-writer.ts)、[pass3-aftermath.ts](./src/server/engine/pass3-aftermath.ts)、[copilot-context.ts](./src/server/engine/copilot-context.ts)、[aftermath-queue.ts](./src/server/engine/aftermath-queue.ts)、[orchestrator.ts](./src/server/engine/orchestrator.ts)、[index.ts](./src/server/index.ts)。
- 前端：[App.tsx](./src/web/App.tsx)、[PlayWorkspace.tsx](./src/web/components/PlayWorkspace.tsx)、[ActionDock.tsx](./src/web/components/ActionDock.tsx)、[TurnInspectModal.tsx](./src/web/components/TurnInspectModal.tsx)、[PresetsRulesWorkspace.tsx](./src/web/components/PresetsRulesWorkspace.tsx)、[api.ts](./src/web/api.ts)。

---

## 4. 里程碑压缩表（Done Summary）

| 阶段 | 交付物 | 状态 |
| :--- | :--- | :---: |
| v0.4.x – v0.6.0 | 6 层 Harness、线性时间线、`SaveLifecycleService`、`layer` 分层、同源渲染核 | [√] |
| v0.7.0 | 7 项能力、动态实体、自定义模块、`ConditionSpec/StoryDirective`、5 模板、实体升格、Linter | [√] |
| v0.8.0（功能 + UI） | 扩展微件 SDK / `/simulate` / `onFireEffects` / Linter 21 项 + 聊天顶栏/工坊 5+2 信息架构改造与 BUG-1~5 根治 | [√] |
| **v0.9.0（本轮）** | 全 XML 协议与透视镜拆分、场记流控与风味速填芯片、`PresetDocument v3` 三段调音台与流式思考分流、T35–T38 + E2E + `step-5` 双轨验收上线 | [√] |

---

## 5. 新会话一键启动口令

> `接手会话：请读取 AGENTS.md 与 HANDOFF.md，当前造梦工坊 v0.9.0 已上线运行在 127.0.0.1:3789，请待命处理后续提交或新需求。`
