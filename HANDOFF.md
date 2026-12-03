# HANDOFF（造梦工坊 · 当前会话交接面板）

> **更新时间**：2026-12-03 16:30 ｜ **当前版本**：`DreamForge v0.9.0`（`SAVE_SCHEMA_VERSION = 8` / `WORLDPACK_SCHEMA_VERSION = 2` / `CANON_SCHEMA_VERSION = 1` / `PRESET_SCHEMA_VERSION = 3`；**零 SQLite Schema 变更**）
> **服务状态**：本地 `http://127.0.0.1:3789` **已通过 `pnpm run server:restart` 停旧启新**（`GET /api/health` 返回 HTTP 200 `DreamForge v0.9.0`）。
> **Git 状态**：分支 `main`；已完成文档整理、日志清理、`verify:all` 与 `server:restart` 脚手架及拆分规划，待同步推送。
> **契约同步状态**：**已同步至最新版运行态**。[CONTEXT_AND_WORLDPACK_CONTRACT.md](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md) 已修正源码锚点、补全可空清空/`explicitSkills` 主角槽契约及 `archive/` 演进指针；[AGENTS.md](./AGENTS.md)、[docs/README.md](./docs/README.md) 与 [ARCHITECTURE.md](./ARCHITECTURE.md) 已全量对齐。
> **激活阶段**：**工程基建收口完成；下会话优先评审拍板「核心大文件渐进式模块化拆分规划」。**

---

## 1. 立即执行清单（Next Action）

- [ ] **核心大文件拆分规划评审（优先）：** 下会话评审 [\[未开工\]造梦工坊核心大文件渐进式模块化拆分规划方案.md](./docs/design/[未开工]造梦工坊核心大文件渐进式模块化拆分规划方案.md)，拍板试点顺序（S-1 / S-2）与外包分工边界后再动工。
- [ ] **真模型长链路抽检（按需）：** 本轮未跑真大模型 Live 对话 / Copilot 流式实机；可在 `127.0.0.1:3789` 对短回合护栏 `repair`、Copilot 思考分流与异名思考闭合做补充实测。
- [ ] **主题视觉全量回归（按需）：** 本轮未做 4 套主题 × 明暗 8 组合全量截图回归。

---

## 2. 本轮关键交付（WP-1–WP-5）

1. **WP-1 词条与开场白：** 蓝/紫/绿三色触发灯、实时计数胶囊、8 分类 Lucide 图标、标题栏快捷切灯、按能力隐藏大区/阶段、大区快捷芯片、`keywords` 与 `canonArcHints` 编辑、人物词条内嵌关系；开场白上下移排序、默认开局徽章、即时大区校验与实时字数。
2. **WP-2 人物关系网：** 左侧角色索引（关联数排序、未入库标橙）+ 右侧聚焦关系卡片 / 纯 SVG 1-hop 交互星图；人物联想 ComboBox、右侧抽屉编辑、关系与词条双向跳转。
3. **WP-3 作品配置：** 四卡职责重构（直接注入上下文 / 开局初始状态 / 外观资产 / 事后质检护栏）；补齐主角/同伴底稿、`systemRules`、`companionArcGuidance`、`headerFormatHint`、`narrativeGuidance`、`styleFingerprint`；新增初始状态编辑与改名/清空同伴联动；移除冲突字体/明暗/大块皮肤控件；护栏卡明确「不进主笔上下文」并拆出可编辑技能。
4. **WP-4 机制与扩展：** 常用玩法 / 进阶开发者分层、全量白话文案、`calendarConfig` / `buckets` / `explicitSkills` 可编辑、`ConditionSpecEditor` 按能力动态裁剪与自然语言摘要、`StateEffectEditor` 中文下拉、开关自动联动与高级标识折叠。
5. **WP-5 工坊收口：** 体检报告一键定位、试演台白话与能力自适应、吸底保存来源细分、工坊 JSON 快捷导出。

---

## 3. 新增 / 强化接口

- `PATCH /api/worldpacks/:id/initial-state`：严格 Zod + `lintWorldPack` 预检；只写 `worldpack.sqlite` 的 `initial_state`，主角名变化时同事务同步 `meta.protagonistName`；**绝不修改任何 `save.sqlite`**。
- `PUT /api/worldpacks/:id/openings/reorder`：`orderedIds` 必须完整且不重复地覆盖当前开场白集合，事务内重写 `openings.seq`。
- `GET /api/worldpacks/:id/export-json`：只读 JSON 备份（`meta / initialState / openings / entities / relations`），既有 SQLite `/export` 保留。
- `WorldPackStore.updateInitialState(next, syncProtagonistName)` 与 `reorderOpenings(orderedIds)` 为唯一存储写入口。

---

## 4. 验证结果（全部通过）

- `pnpm run typecheck`
- `pnpm run build`（Vite 1,654 modules + `tsc --noEmit`）
- `pnpm run lint:worldpack`（22 项 Linter，0 error）
- `pnpm run test:invariants`（T1–T44）
- `pnpm run test:batch-d`（4/4）
- `pnpm run test:phase3`（4/4，100 源码文件 0 硬编码，含初始状态 / 排序回归）
- `pnpm run test:phase4`（5/5）
- `pnpm run test:lifecycle`（H-1–H-12）
- `pnpm run test:rollback`（R-T1–R-T9）
- Playwright 桌面 `1440×900` + 移动端 `390×844` 关键路径验收通过
- `GET /api/health` HTTP 200；`GET /api/worldpacks/:id/export-json` HTTP 200 `application/json; charset=utf-8`

### 浏览器与代码审查捕获并已根治

- **清空同伴名联动不一致：** 确认框承诺同步清空开局人物，但初版只清底稿；已补齐删除对应初始人物，重编重启并复验通过。
- **JSON 导出名实不符：** 方案要求 JSON，而既有 `/export` 返回 SQLite；新增独立 `/export-json`，保留旧端点行为。
- **二轮代码审查 6 P1 + 8 P2 全面收口：** 修复开局年龄未同步 `baseAge`、初始人物改名每键失焦、`styleFingerprint`/`calendarConfig`/`initialState` 可空字段清空无法落盘、主动技能误混入角色/势力指标、4 处高级标识编辑即折叠、改主角名取消同步反冲回滚，以及体检/移动端跳转被重置、`auto` 高亮错位、星图箭头被遮挡、正文规则直达作品专属、吸底来源细化与 23 处死代码清理。

### 清理与边界

- 临时验收世界包 `wp_mx6zv884_1f826e` 已通过 API 删除，无临时存档残留。
- 未触碰外层只读参考目录与 ST 历史归档。
- 未跑真模型 Live；本轮不改 Pass 0–3 编译内核，相关同源/生命周期由 T1–T44、H-1–H-12、R-T1–R-T9 覆盖。

---

## 5. 关键文件锚点

- [核心大文件拆分规划草案（未开工）](./docs/design/[未开工]造梦工坊核心大文件渐进式模块化拆分规划方案.md)
- [CONTEXT_AND_WORLDPACK_CONTRACT.md](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md)
- [WP-1–WP-5 归档方案](./docs/design/archive/[已完成]造梦工坊世界包工坊减负、隐形上下文补全与交互升级方案.md) ｜ [v0.9.0 归档主报告](./docs/reports/archive/v0.9.0上下文协议净化、场记流控与三段式写作预设验收报告.md)
- [第三方施工方案技能](./.agents/skills/dreamforge-exec-spec/SKILL.md) ｜ [独立验收技能](./.agents/skills/dreamforge-audit/SKILL.md)
- [一键全量离线门禁 `verify:all`](./package.json) ｜ [服务重启脚本 `server:restart`](./scripts/suites/restart-server.ts)
- 核心源码：`src/server/index.ts`、`src/server/db/worldpack.ts`、`src/shared/worldpack-initial-state.ts`、`src/web/api.ts`、`WorldPackStudio.tsx`、`WorldPackConfigPanel.tsx`、`WorldPackMechanicsPanel.tsx`、`WorldPackRelationGraph.tsx`、`RelationNameCombobox.tsx`、`WorldPackInitialStateEditor.tsx`、`WorldPackBucketsEditor.tsx`、`WorldPackCalendarConfigEditor.tsx`、`WorldPackExplicitSkillsEditor.tsx`、`ConditionSpecEditor.tsx`、`StateEffectEditor.tsx`、`StoryDirectivesEditor.tsx`、`CustomModulesEditor.tsx`、`WorldPackCapabilitiesPanel.tsx`、`WorldPackSimulatorPanel.tsx`。

---

## 6. 新会话一键启动口令

> `接手会话：请读取 AGENTS.md 与 HANDOFF.md，当前造梦工坊 v0.9.0 基线已稳定运行在 127.0.0.1:3789；请审阅 docs/design/[未开工]造梦工坊核心大文件渐进式模块化拆分规划方案.md 并与我确认试点批次（S-1/S-2）与外包策略。`
