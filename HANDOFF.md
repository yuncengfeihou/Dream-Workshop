# HANDOFF（造梦工坊 · 当前会话交接面板）

> **更新时间**　2026-12-14 ｜ **当前版本**　`DreamForge v0.10.0`（SAVE 8 / WORLDPACK 3 / CANON 1 / PRESET 4）｜ **放行状态**　**已放行（独立复核 14 项缺陷已全部闭环）**
> **当前主线**　两份规划方案（[施工方案](./docs/design/archive/[已完成]造梦工坊创作体验、上下文与架构优化施工方案.md) Batch 1–4 + [拆分方案](./docs/design/archive/[已完成]造梦工坊核心大文件渐进式模块化拆分规划方案.md) M1/M2，M3 暂缓）及[独立复核缺陷清单](./docs/reports/造梦工坊v0.10.0独立复核与缺陷清单.md)全部 **14 项修复（`R-01~R-13 + T41`）** 已三批闭环并通过复验，**准予整体放行**。
> **工作区**　`main` 保留未提交的 Plan 1 + Plan 2 + 缺陷闭环修复改动与本地运行数据。严禁暂存 `data/`、`.env` 或外层只读参考目录。
> **上次服务核验**　2026-12-14，主工作区 `pnpm run build` 与 `git diff --check` 退出码 `0`；`pnpm run server:restart` 及常驻服务核验 `http://127.0.0.1:3789/api/health` 返回 HTTP 200、`ok: true`、`DreamForge v0.10.0`。
> **契约与方案同步**　[CONTEXT_AND_WORLDPACK_CONTRACT.md](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md) 已同步至现行基线 `v0.10.0`（`T1–T63`）；`docs/design/` 一级目录新增 1 份定稿待动工方案 [[未开工]造梦工坊v0.11创作体验、工坊架构与多协议引擎优化施工方案.md](./docs/design/[未开工]造梦工坊v0.11创作体验、工坊架构与多协议引擎优化施工方案.md)（待验收后再合入契约正文），[docs/README.md](./docs/README.md) 已同步更新。

---

## 1. 本轮已完成并归档内容

- [√] **Plan 1（创作体验、上下文与架构优化 Batch 1–4）**：
  - **Batch 1**：场记严格校验与手动重抽整次拒绝（502 `RESYNC_DEGRADED`、队列/持久化状态分离）、`turn-selection.ts` 真实进度与窗口分离、`draft-submit.ts` + `clearDraft` 事务隔离与 `uiState.ts` 单飞收敛（T56–T60、R1b-A2/A5）。
  - **Batch 2**：`opening-state.ts` 开场继承、`ownerRole: 'protagonist'` 动态持有与 `protagonist-rename.ts` 双路径改名提示、新旧存档主角身份全链路隔离、显式建档与 `quick-entity.ts` 120 码点摘要/三级校验（T61–T62、P4-R2）。
  - **Batch 3**：人工校订全模式保留与实际注入快照、透视镜四分组、卷宗重建二次确认、序幕墓碑防复活与 1,200 码点桥接、`aftermath-watcher.ts` 15s 超时/10 连错/300 次边界待确认恢复与全入口拦截、`entity` 精确匹配（R3a/R3b/R3c）。
  - **Batch 4**：`domainLabels.ts` 术语统一、四项 `sidebarLayout` 归口「界面与显示」切片、`SandboxDrawer` 隐藏页签与可恢复空态、冷启动 `defaultDrawerOpen`、低频 `<details>` 收纳与 SDK 七类容器选型指南（R4）。
- [√] **Plan 2（核心大文件渐进式模块化拆分 M1 + M2）**：
  - **M1（服务端路由拆分）**：`src/server/index.ts` 由 5,013 行收敛至 **781 行**（0 残留业务路由）；120 条 API 按 12 个域模块 + `route-deps.ts` 迁入 `src/server/routes/`，0 反向导入，公开入口与返回值不变；`verify-phase3.ts` 固化 120 条独立静态路由清单、顺序断言与同进程双实例隔离（M1-0a/b）。
  - **M2（创作工坊拆分）**：`WorldPackStudio.tsx` 由 5,064 行降至 **3,138 行**；抽出 `worldpack-studio-slices.ts`（纯净 0 React/DOM/网络）、`worldpack-studio-constants.ts` 与 6 个无状态受控子组件（含独立 `document.body` Portal `WorldPackRelationDrawer.tsx`），父组件唯一持有状态与吸底保存条；`verify-phase4.ts` 补齐四项侧栏全链路、双向切片与逐函数不可变性基线（M2-0/M2-1）。
  - **双端走查顺手根治的排版缺陷**：`1280×800` 开场白地点/天气输入溢卡，以及移动端 `390×844` 下 `WorldPackCapabilitiesPanel.tsx`（152.8px）与 `WorldPackCalendarConfigEditor.tsx`（17.6px）窄屏溢出，复测全部归零 `0px`。

- [√] **独立复核三批闭环修复（R-01~R-13 + T41）**：
  - **第一批（数据写入防线）**：`WorldPackStudio.tsx` + `worldpack-studio-slices.ts` 切换清空旧表单/状态锁定、全工坊写入口绑定并强校验 `detail.meta.id === selectedWpId`、`syncInitialStateProtagonist` 对齐同时改名与初始状态物主（`R-01`/`R-04`）；`PlayWorkspace.tsx`、`TurnCard.tsx`、`App.tsx` 显式绑定 `saveId` 复合 key 与保存目标（`R-02`/`R-06`）；`pass3-aftermath.ts` 与 `anthropic.ts` 守住非幂等二次净化与 `[` 截断数组兜底（`R-05`/`R-07`）。
  - **第二批（交互闭环）**：`ConditionSpecEditor.tsx` 编辑态保留 `draftRoot` 打通根条件「指定姓名持有」稳定输入（`R-11`）；`WorldPackStudio.tsx` 路由桌面机制页「放弃更改」至 `handleDiscardMechanics` 并为 `handleSaveMeta` 增加 `scope` 切片隔离（`R-08`/`R-09`）；`App.tsx` 与 `MemoryDagWorkspace.tsx` 打通长档窗口外「重新提取」与显式提示（`R-03`）。
  - **第三批（文档与隔离门禁）**：修正 [自定义UI面板SDK开发指南.md](./docs/guides/自定义UI面板SDK开发指南.md) 容器读写路径与章节号（`R-12`）；对齐 `WORLDPACK_LINT_RULE_COUNT`（23 项）+ `INVALID_METER_TURN_LIMIT` 跳转 + 3 处 `!preLint` 阻断 + `SandboxDrawer.tsx` 术语（`R-10`/`R-13`）；`verify-invariants.ts` 固定并还原 T41 基线、补强 T58/T63。

## 2. 验收证据与关键锚点

- **零配置隔离全量门禁**：全新空配置隔离镜像目录（仅含只读 `VACUUM INTO` WorldPack 副本）串行跑通 `pnpm run verify:all`（10/10 退出码 `0`：含 `T1–T63`、`lint-worldpacks` 2 份 WorldPack 0 error、`verify-phase3` 120 路由基线 + 137 源码 0 硬编码、`verify-phase4` `M2-0/M2-1` + `R-01~R-13` 全断言、`vite build`）；静态红线与 `git diff --check` 退出码 `0`。
- **双端浏览器只读冒烟（`1440×900` & `390×844`）**：已核验 `23 项`体检弹窗、根条件 `"John Doe"` 稳定输入、档案/机制双向独立「放弃更改」、`0px` 横向溢出、`0` 控制台报错、`0` HTTP ≥ 400、`0` 主动写盘；早期隔离真实 `step-5` API 冒烟证据见主验收报告。
- **核心报告**：[独立复核与缺陷清单](./docs/reports/造梦工坊v0.10.0独立复核与缺陷清单.md) ｜ [验收主报告](./docs/reports/造梦工坊创作体验与上下文优化验收报告.md)。

## 3. 待办与后续备忘

- **下一主线（已定稿待动工）**：[[未开工]造梦工坊v0.11创作体验、工坊架构与多协议引擎优化施工方案.md](./docs/design/[未开工]造梦工坊v0.11创作体验、工坊架构与多协议引擎优化施工方案.md)（Batch 1–6，含原 M3 `PresetsRulesWorkspace.tsx` 拆解、3 套主题、三协议文本模型、单一真源与 1.5 层上下文总览）。
- **Git 提交**：v0.10.0 代码与文档均已放行就绪，审阅 `git status` 后可提交变更（切勿暂存 `data/` 或 `.env`）。
