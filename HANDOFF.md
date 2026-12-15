# HANDOFF（造梦工坊 · 当前会话交接面板）

> **更新时间**　2026-12-15 ｜ **当前版本**　`DreamForge v0.11.0`（SAVE 8 / WORLDPACK 4 / CANON 1 / PRESET 5）｜ **放行状态**　**已验收并完成独立复核闭环放行**
> **当前主线**　[[已完成]造梦工坊v0.11创作体验、工坊架构与多协议引擎优化施工方案.md](./docs/design/archive/[已完成]造梦工坊v0.11创作体验、工坊架构与多协议引擎优化施工方案.md) 全部 `[√]` 归档；[独立复核与验收报告](./docs/reports/造梦工坊v0.11.0独立复核与验收报告.md) 所列 15 项（2 P0 + 7 P1 + 6 P2）及 7 项连带/走查细节全部修复并复验闭环。
> **工作区**　`main` 保留未提交的 `v0.11.0` 代码、复核修复补丁与文档变更，以及本地升级后运行数据。严禁暂存 `data/`、`.env` 或外层只读参考目录。
> **上次服务核验**　2026-12-15，`pnpm run server:restart` 已重启最新构建，`http://127.0.0.1:3789/api/health` 返回 HTTP 200、`ok: true`、`造梦工坊 DreamForge v0.11.0`，`/api/settings` 6 路模型与 6 条全局规则完整；日志写于 `logs/server-console*.log`。
> **契约与方案同步**　[CONTEXT_AND_WORLDPACK_CONTRACT.md](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md)、[ARCHITECTURE.md](./ARCHITECTURE.md) 与 [docs/README.md](./docs/README.md) 均已同步评估并保持与现行基线 `DreamForge v0.11.0` 一致（未新增或变更表版本与 120 路由清单）；`docs/design/` 一级目录当前**仅保留**常驻契约 `CONTEXT_AND_WORLDPACK_CONTRACT.md`（无遗留 `[未开工]`/`[正在进行]` 方案）。

---

## 1. v0.11.0 已落地并验收的核心改动

- [√] **Batch 1｜全站交互底座、3 主题收敛与术语校准**：`styles.css` 统一交互手型/悬停/按下/`:focus-visible`；收敛为 3 套高辨识度主题（`modern_neutral` / `classic_ink` / `cyber_terminal`，彻底移除 `parchment_fantasy` / `fantasy_serif` / `parchment_grain`）；校准 `domainLabels.ts`、`config.ts` 与前端检索黑话为直观中文。
- [√] **Batch 2｜统一三协议文本 LLM 与设置页降噪重构**：新增 [`text-llm.ts`](./src/server/llm/text-llm.ts) 统一支持 `anthropic_messages` / `openai_chat` / `openai_responses`（SSE Thinking 严禁回灌、20s Keep-Alive 保护、HTTP 4xx/拒答禁重试、`response.failed` 透传）并迁移全部运行期调用方；`config.ts` + `system.ts` 支持三协议持久化、`copyKeyFrom` 全槽位复用与 `draftModels` 无副作用分级探测（`basic` / `full`）；`InspectorSettingsWorkspace.tsx` 统一默认折叠 6 路模型卡片并收拢 3 层记忆检索推荐值 Diff 与一键重置；`TurnInspectSnapshot` + `TurnInspectContent.tsx` 新增 `presetId / presetName / writerModel / writerProtocol / timings.pass3Ms` 与耗时分布条。
- [√] **Batch 3｜单一真源、预设归属权与 v3 便携资产闭环（WP v4 / Preset v5）**：剔除 `WorldPackMeta.styleFingerprint` 与 `narrativeGuidance.narrativeCadence`，篇幅上下限/叙事形态/`actionRepeatBlacklist` 唯一归口 `PresetDocument.spec`（`resolveTargetCharBounds` 与 Pass 3 精修同源，修正 `minChars<=0 && maxChars>0` 钳位边界）；落地 `WorldPackMeta.defaultPresetId`、`PresetDocument.ownerWorldPackId`、`GET /api/presets` `usage`、`409 PRESET_IN_USE` + `?force=true`、删作品专属预设级联清理/脱钩、v3 JSON 随包打包重建与原子清理、`POST /api/saves` 默认继承预设；通过 `upgrade-local-assets-v4.ts` 先热备再升级本地资产至 WP v4 / Preset v5。
- [√] **Batch 4｜工坊四分区、M3 拆分与独立文本规则台**：顶栏升级为 `作品 | 写作预设 | 文本规则 | 上下文总览`；物理拆解原 `PresetsRulesWorkspace.tsx` 为 [`PresetsWorkspace.tsx`](./src/web/components/PresetsWorkspace.tsx) 与 [`TextRulesWorkspace.tsx`](./src/web/components/TextRulesWorkspace.tsx)；`inspectMergedTextRules()` 修复三层规则数量简单相加缺陷并显式标注覆盖/禁用；落地双维筛选与串联式三段测试沙箱。
- [√] **Batch 5｜作品 5 正交页签、三切片与开场白抽屉**：开场白收编入「作品档案」下半区与独立 Portal 抽屉 [`WorldPackOpeningDrawer.tsx`](./src/web/components/WorldPackOpeningDrawer.tsx)，共用 [`opening-state.ts`](./src/shared/opening-state.ts) `resolveEffectiveOpeningPreview` 实时标注继承/覆盖来源并打通 `OPENING_REGION_UNMATCHED` 体检自动开抽屉；`worldpack-studio-slices.ts` 重整为 `config / mechanics / appearance` 严格三切片；「玩法与规则」收纳 6 子面板（含导演/场记/质检规则与大区背景快捷维护）；新增 [`WorldPackAppearancePanel.tsx`](./src/web/components/WorldPackAppearancePanel.tsx) 收口主题、资产、侧栏与微件直达跳转。
- [√] **Batch 6｜1.5 层上下文管线总览与跨模块快捷搜索**：新增 [`ContextOverviewWorkspace.tsx`](./src/web/components/ContextOverviewWorkspace.tsx)（`作品 × 预设 × 4 视角 × 静态/试演/真实回合` + 按 `L0_cold → L0_l2_volumes → L1_window → L2_hot` 展开与「前往源头编辑 ↗」）与 [`StudioQuickSearchModal.tsx`](./src/web/components/StudioQuickSearchModal.tsx)（`Ctrl+K` 5 组跨模块直达跳转）。

## 2. 全量验证证据（V1–V3）

- **V1（离线全量门禁 & 新增回归 R1–R3）**：`pnpm run verify:all`（11/11：`tsc --noEmit`、`lint:worldpack` 0 error、`verify-text-llm.ts` 3 协议/Thinking 隔离/无副作用草稿探测、`verify-invariants.ts` T1–T63、`verify-batch-d`、`verify-lifecycle-hardening`、`verify-timeline-rollback`、`verify-memory-v2` 19/19、`verify-phase3.ts` 120 路由 + R2 断言、`verify-phase4.ts` 三切片/同源开局预览/规则合并去重、`vite build`）与 `git diff --check` **全部退出码 `0`**。
- **V2（双视口浏览器 E2E，`1440×900` & `390×844`）**：经全链路走查及 4 项响应式细节修复复测通过（桌面双侧栏开启作曲条零重叠、移动 390px 设置 6 折叠模型卡零撞车、工坊 4 短标签零裁切、开场抽屉字数徽标单行、0 console error、0 HTTP ≥ 400、0px 页面横向溢出）。
- **V3（隔离 `VACUUM INTO` 热备副本真模型冒烟）**：基于 `save_mx36vcuu_1bcb84` + `jiang_daren` + `dreamforge-native` 在隔离临时目录与端口跑通 1 轮真流式推演（`step-5` / `anthropic_messages` 吐出 1,454 chunks / 3,528 chars）与 Pass 3 收口（注：该轮 Pass 3 在 180s 超时后命中 `fallback_degraded` 保护落盘），`TurnInspectSnapshot` 完整回显 `presetId`、`presetName`、`writerModel`、`writerProtocol` 与 `timings.pass3Ms = 182068`，原用户存档零写入。
- **V4（2026-12-15 独立复核 15+7 项闭环复验）**：修复全部 2 P0 + 7 P1 + 6 P2 及 7 项连带/走查细节（含规则切换重置、空密钥槽 `clearApiKey` 与零外发 400 拦截、书架 JSON v3 导入、SQLite 重导/强删 `PresetEngine.resolveForSave` 统一解析、同分区 `Ctrl+K` 跳转守卫及直接 `Enter` 对话框焦点竞态、总览真实回合 4 视角、Responses 多段合并与流式粘性拒答等）；补充 `verify-text-llm.ts`、`verify-phase3.ts`、`verify-phase4.ts` 自动化回归断言后复跑 `pnpm run verify:all`（11/11 全绿）与 `git diff --check` 退出码 0；隔离端口 `3799` Chrome 实机 `1280×900` 全量复测（含 5/5 直接 `Enter` 未保存拦截与预设顶栏 8px 间距零重叠，0 console error / 0 pageerror / 0 HTTP ≥ 400），详情见 [独立复核与验收报告第六节](./docs/reports/造梦工坊v0.11.0独立复核与验收报告.md)。

## 3. 待办与后续备忘

- **Git 提交前清理**：检查 `git status` 可见未跟踪图片产物目录 `data/playwright-v010-recheck/`；`data/` 已被 `.gitignore` 忽略，审阅源码与文档变更后即可按需提交，切勿暂存 `data/` 或 `.env`。
