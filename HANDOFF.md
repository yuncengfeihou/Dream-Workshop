# HANDOFF（造梦工坊 · 当前会话交接面板）

> **更新时间**　2026-12-13 ｜ **当前版本**　`DreamForge v0.10.0`（SAVE 8 / WORLDPACK 3 / CANON 1 / PRESET 4）
> **当前主线**　[造梦工坊创作体验、上下文与架构优化施工方案](./docs/design/[未开工]造梦工坊创作体验、上下文与架构优化施工方案.md) 为 `[未开工]`。先修结算与历史操作，再打通从空书架到单角色试玩。随后做多开局、变量与规则、记忆与等待、各页面简化。按功能单独验收对应模块拆分。跨作品插件、TTS、生图均不在本期。
> **工作区**　`main` 上已有前期源码、文档和本地数据改动待处理。本轮只更新原方案和导航，未改运行代码、未提交。不得批量暂存 `data/`、`.env` 或其他私人文件。
> **上次服务核验**　2026-12-12，`http://127.0.0.1:3789/api/health` 返回 HTTP 200、`ok: true`、`engine: "造梦工坊 DreamForge v0.10.0"`。本轮未重启、未复测。
> **契约与方案同步**　本轮没有生效行为变化，不把可选开局差异、变量引用等规划写入[核心契约](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md)或[架构](./ARCHITECTURE.md)。契约第 3.6 与 4.7 节的槽位数、3.7 节与运行版本的标注差异，列入主方案第十二节。两份方案均保持 `[未开工]`，主方案均为 `[ ]`，索引和优先级已同步。

---

## 1. 上阶段已完成清单（剧情推进与演绎演进 Batch P-1–P-5）

- [√] **Batch P-1（预设工艺 / 单轮数值限幅 / `options.hint`）**：`buildDefaultNativePreset()` 增 3 条 `before_history`（`syncToDirector`）控场模块、`syncBuiltinModules()` 幂等补齐 + UI；`CustomMeterDef.maxIncreasePerTurn/maxDecreasePerTurn` 累计限幅与 `user_edit/skillId` 豁免、可空清空 + 23 项 Linter；Pass 3 `options` 带入到期伏笔/指令与 `hint`（≤30 字）。
- [√] **Batch P-2（认知误解 / 伏笔四态 / 惰性时间演化）**：`EpistemicFact.visibleClue/misconceptions`（知情/升 `public` 自动清理）及 Pass 2/Copilot 同源「本场核心信息差焦点」置顶；`OpenLoopItem.tensionStage`（支持 `clearFields`）与 Pass 3 物理在场/提及 0 号铁律；`SaveStore.getTurnL1SnapshotsForCatchup` + `time-lapse-catchup.ts` `<time_lapse_catchup>`（≤600 字，无命中 0 字节）。
- [√] **Batch P-3（人机控场闭环 / 透视镜分通道 / 盲盒 `spoiler`）**：独立 `pinnedDirectorNote`（≤800 字，`regenerate` 继承、删回仅还单轮）、`saveDirectorPrefs` 与 `directorQuickChips` 全走 `/api/ui-state` 并随 `SaveLifecycleService.onSaveDeleted` 清理；TurnCard/Copilot 一键「写入下轮纠偏」；透视镜 `excludedEntityDiagnostics` 分通道且不误报已激活 `hidden`/`always`；`extensionBadges[].spoiler` 全链路翻牌盲盒。
- [√] **Batch P-4（双形态呼吸调度核 / Pass 3 cue / JSON 配平）**：新建 `story-director.ts`（`novel/dialogue` 自动推导、6 级调度优先、单轮强意图让位且忽略 `pinnedDirectorNote`、仅 `activeSpark` 附 3 行护栏、废除 `turbo` 旧 3 句官话）；`DIRECTOR_PACING_STEPPED`（`layer=0`）与 `DIRECTOR_CUE_RECORDED`（`layer=1` via `pass3BundledCueProvider`，畸形跳过零 `droppedEvents`、无 `spark` 保留顺延与原 `ageTurns`）三入口守卫；`anthropic.ts` 括号配平提取兜底。
- [√] **Batch P-5（现构火花 / 篇章指南针 / `T50–T55`）**：纯只读 `POST /api/saves/:id/director-sparks` 与 `ActionDock` 三行导演抽屉（0 新增顶层按钮）；`StoryArcCompass` + `STORY_ARC_UPDATED`（`layer=2 user_edit` 全权，`layer=1 chronicler` 单向标完成，仅剩 1 节点置顶 `costs`，`<copilot_arc_draft>` 共创与 `SandboxDrawer` 管理）；`verify-invariants.ts` 新增真实对抗回归 **T50–T55**。

---

## 2. 上阶段门禁、隔离真模型与双端浏览器证据

- **全量离线门禁 `pnpm run verify:all`**：退出码 `0` — `tsc --noEmit`、`lint-worldpacks`（0 error）、`verify-invariants`（**T1–T55** 全过）、`verify-batch-d`、`verify-lifecycle-hardening`、`verify-timeline-rollback`、`verify-memory-v2`、`verify-phase3`、`verify-phase4` 与 `vite build` 全部通过；递归红线扫描与 `git diff --check` 零违规，`src/web` 零新增浏览器业务存储。
- **隔离双形态真模型冒烟（`VACUUM INTO` + `$env:TEMP`，真 `data/` 零修改）**：
  - 长篇小说态（`jiang_daren`）：Pass 2 产出 2429 字、`<director_beats>` 动态聚焦无旧官话；Pass 3（`LOGIC_EFFORT=high`, `300s` 超时阈值，真实 `step-5` 188s）落盘 16 事件、0 丢弃、5 条 `hint` 与 `pendingCue`；`POST /director-sparks` HTTP 200（7.0s）返回 3 条具体火花。
  - 短句对话态（`wp_mx4li06x_1a7fc4` 临时副本设 `dialogue`）：Pass 2 产出 1568 字、`微节拍` 无三幕壳子；Pass 3（115.6s）落盘 8 事件、0 丢弃、`pendingCue` 守 6 轮间距；`POST /director-sparks` HTTP 200（3.0s）返回 3 条 1 拍短火花。
  - *实测附注*：`.env` 默认 `LOGIC_EFFORT=max` + `LOGIC_TIMEOUT_MS=180000` 时，`step-5` 非流式 Pass 3 在 `jiang_daren` 会触及 180s/300s 超时降级；`effort=high` + `300s` 可稳定全量落盘。
- **双端浏览器只读走查（`1440×900` & `390×844`）**：`ActionDock` 0 新增顶层按钮、三行抽屉换行列全显、发送钮无遮挡、无横向滚动条；`SandboxDrawer` 无 `arcCompass` 时 0 占位；`Presets` 更多菜单「补齐官方新增模块」与 `WorldPackStudio`「叙事粒度 / 单轮增减限」可见正常；`0` 控制台报错、`0` HTTP ≥ 400。

---

## 3. 关键文件锚点

- [核心契约](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md) ｜ [系统架构](./ARCHITECTURE.md) ｜ [文档总索引](./docs/README.md) ｜ [已归档剧情推进方案](./docs/design/archive/[已完成]造梦工坊剧情推进与演绎演进方案.md) ｜ [大文件拆分规划草案](./docs/design/[未开工]造梦工坊核心大文件渐进式模块化拆分规划方案.md)
- **上阶段新增模块**：`src/server/engine/context/story-director.ts`、`src/server/engine/context/time-lapse-catchup.ts`
- **主要改动**：`src/shared/{types,worldpack-schemas,worldpack-linter,ui-state,open-loops}.ts`、`src/server/{index,ui-state,db/save-store,db/worldpack,preset/preset-engine,llm/anthropic}.ts`、`src/server/engine/{orchestrator,pass0-compiler,pass1-director,pass2-writer,pass3-aftermath,state-projector,copilot-context,entity-canonicalizer,save-lifecycle}.ts`、`src/server/engine/context/user-state-validation.ts`、`src/web/{api,uiState,domainLabels}.ts`、`src/web/components/{ActionDock,PlayWorkspace,CopilotDrawer,SandboxDrawer,SandboxWidgetFrame,TurnCard,TurnInspectContent,PresetsRulesWorkspace,WorldPackConfigPanel,WorldPackCapabilitiesPanel,WorldPackStudio,MemoryDagWorkspace}.tsx`、`scripts/suites/verify-invariants.ts`

---

## 4. 下次开工

接手先读 `AGENTS.md`、本页、[施工方案](./docs/design/[未开工]造梦工坊创作体验、上下文与架构优化施工方案.md)与核心契约。按第一节切换状态，从 A1 重抽失败保护开始。第一阶段实用验收走完 A + B，使用方案里的单角色创作样例。G 按对应行为稳定后分批执行，原 v0.9 拆分草案仅供参考。每批通过后更新勾选，保留上阶段尚未提交的改动。
