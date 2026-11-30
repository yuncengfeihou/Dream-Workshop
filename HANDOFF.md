# HANDOFF（造梦工坊 · 当前会话交接面板）

> **更新时间**：2026-12-01 ｜ **当前版本**：`DreamForge v0.7.0`（`SAVE_SCHEMA_VERSION = 8` / `WORLDPACK_SCHEMA_VERSION = 2` / `CANON_SCHEMA_VERSION = 1`）  
> **服务状态**：本地 `http://127.0.0.1:3789` 已运行新版，`GET /api/health` 返回 `v0.7.0` HTTP 200（`logic` 槽实测 `step-5` / `effort=max`）。  
> **契约同步状态**：`docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md` 已同步至 v0.7.0；**2026-12-01 模型定名与 effort 切换未触碰上下文/记忆/状态契约语义，契约文档无需更新**。  
> **当前阶段**：v0.7 Batch A + B + C + D 全量验收正式收口；**2026-12-01 完成 `step-5-preview → step-5` 全仓定名切换与深思默认档 `high → max`**。  
> **工作区状态**：源码、脚本与文档改动均未提交/未推送 Git；旧 v0.6.0 存档已备份在 `data/backups/v060/`。

---

## 1. 立即执行清单（Next Action）

- [√] **2026-12-01 模型定名与深思档切换（已交付并实测）**：`step-5-preview → step-5` 全仓统一改名（`config.ts` 默认、`.env`/`.env.example`、`data/engine-settings.json` 持久化 writer 模型、脚本标签与全部文档）；`ReasoningEffort` 类型、`parseEffort` 与设置台校验白名单新增 `max`，深思默认档 `LOGIC_EFFORT` 由 `high` 升至 `max`，设置台「深度推理强度」下拉新增 `max · 极限深思` 并默认选中；`typecheck`/`build`/`test:v2`（19/19）通过，服务已热重启实测 `/api/health` HTTP 200，`step-5` 模型名与 `effort=max` 均经真实 API 探针验证（HTTP 200 `end_turn`）。
- [ ] **按用户指示推进下一阶段**（v0.7 已全部收口，候选方向）：
  1. 整理 Git 提交与发布说明（提交前按 `AGENTS.md` 核验无隐私存档、密钥或第三方私有资产混入暂存区）；
  2. 若开启 **v0.8 规划**：评估独立可选能力模块 `diceChecks`（确定性掷骰/检定辅助）及 `StoryDirective` 确定性副作用（`effects`）；
  3. 或基于新落地的 5 套开局脚手架模板与百科工坊可视化配置器，开始实机体验/创作新作品。
- **待用户拍板**：无（v0.7 全部批次已闭环，等待用户确定下一方向）。

---

## 2. Batch D 已落地能力（创作工坊与游玩台体验闭环）

1. **D-1 五套声明式开局脚手架模板**：新增 `src/shared/worldpack-templates.ts`，提供「极简空白自由 / 恋爱养成多结局 / 自由群像权谋 / RPG 跑团冒险 / 规则怪谈与无限流副本」5 套开局模板（原创模板默认 `buckets: []` 避免与 `customModules` 重叠，全部 5 套 18 项体检 0 error / 0 warn）；新增 `GET /api/worldpacks/templates`，升级 `POST /api/worldpacks` 与 `LibraryWorkspace.tsx` 新建作品弹窗。
2. **D-2 游玩台按能力自适应状态抽屉**：服务端新增 `POST /api/saves/:id/state-events`（确定性 `user_edit` `layer = 2` 批量微调 + `until_resolved` 自动核销检查），`GET /api/saves/:id` 同源返回 `directiveEvaluations`、`activeModuleIds`、`staticEntityKeys`；改造 `SandboxDrawer.tsx` + 新增 `SandboxAdaptivePanels.tsx`，按 7 项 `capabilities` 动态裁剪顶栏（实龄/阶段/参考轨/大区/主角数值条），提供世界实体分组/微调/核销、自定义模块活跃展开/休眠折叠与微调、生效指令进度与一键核销，以及角色/势力数值条行内微调。
3. **D-3 动态实体与野生 NPC 一键固化升格**：新增 `POST /api/saves/:id/promote-entity` 与 `PromoteEntityModal.tsx`，支持 `save_only`（仅强化当前存档）与 `worldpack`（沉淀写回 WorldPack 百科库）；写回前强制经 `WorldEntityCanonicalizer` / `EntityCanonicalizer` 重名与别名校验（冲突默认 HTTP 409 拦截并支持显式 `merge` 合并，非角色词条严禁填人物主键入 `mvuNames`），写回后实时返回 `lintReport`。
4. **D-4 WorldPack 百科工坊可视化配置器与保存前实时 Lint**：新增 `POST /api/worldpacks/:id/lint`（无副作用草稿内存预检），新增 `ConditionSpecEditor.tsx`、`WorldPackCapabilitiesPanel.tsx`、`CustomModulesEditor.tsx`、`StoryDirectivesEditor.tsx`，在 `WorldPackStudio.tsx` 新增「能力与模块」「指令与结局」页签与顶栏实时体检胶囊，保存词条或配置前自动调用草稿预检并拦截契约 `error`（同步补齐词条 `'item'` 分类筛选，修复列表 `key` 改 ID 失焦与 1440px 页签间距）。

---

## 3. 完整验收成绩

| 验收项 | 结果 |
| :--- | :--- |
| `pnpm run typecheck` / `pnpm run build` | 通过（1642 modules + `tsc --noEmit`） |
| `pnpm run test:batch-d` | 通过（D-1 五模板 0 error/warn、D-2 微调/休眠/核销、D-3 升格/409 防重/merge、D-4 无副作用预检） |
| `pnpm run lint:worldpack` | 通过（18 项静态契约检查） |
| `pnpm run test:invariants` | 通过（T1–T30 全绿） |
| `pnpm run test:lifecycle` / `test:rollback` / `test:v2` | 全部通过（H-1–H-12 / R-T1–R-T9 / 19/19） |
| `pnpm run test:phase3` / `test:phase4` | 全部通过（85 源码文件 0 作品硬编码、沙盒安全审计全绿） |
| `pnpm run test:lifecycle-live -- --with-http` | 全部通过（Batch A–C 实跑 Live A–F + HTTP 段；Batch D 未改 LLM 管线） |
| Browser E2E（`http://127.0.0.1:3789`） | 通过（5/5 全步实机验真 + 0 控制台报错 + 测试作品清理干净） |
| `GET /api/health` | `DreamForge v0.7.0` HTTP 200 |

---

## 4. 关键决策与避坑

1. **确定性状态微调走 `state-events` 而非大模型**：游玩台抽屉的点按微调/核销直接发结构化事件入 `layer = 2`（`user_edit`），0ms 延迟、不耗模型费、支持与 `manual-event` 同源触发 `until_resolved` 自动核销（且兼顾修改前 `prevState` 已激活但本次顺手切离大区的连贯核销边界）。
2. **保存前实时 Lint 必须用草稿内存预检**：`POST /api/worldpacks/:id/lint` 在内存中合并未落盘草稿执行 `lintWorldPack`，确保拦截 `DUPLICATE_ID`/`ALWAYS_VOLATILE_CONDITION`/`DIRECTIVE_CYCLE` 时绝不脏写 SQLite。
3. **表单卡片列表严禁以可编辑 `id` 作 React `key`**：实机浏览器 E2E 发现改指令 ID 失焦，已将 `StoryDirectivesEditor` 与 `CustomModulesEditor` 统一改为稳定数组索引 `key`。
4. **Windows 本地守护服务**：用 `IsDaemon: true` 后台运行 `pnpm start`，避免非 daemon 子进程随 shell 退出被 Job Object 回收。

---

## 5. 关键文件锚点（File Pointers）

- [造梦工坊v0.7统一世界引擎与状态记忆演进方案.md](./docs/design/造梦工坊v0.7统一世界引擎与状态记忆演进方案.md) — `v0.7-rev4`，G1–G5 & Batch A–D 全量 `[√]`。
- [CONTEXT_AND_WORLDPACK_CONTRACT.md](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md) — 已同步 v0.7.0 全量核心契约。
- [worldpack-templates.ts](./src/shared/worldpack-templates.ts) — D-1 五套声明式开局脚手架模板。
- [index.ts](./src/server/index.ts) — `GET /api/worldpacks/templates`、`POST /api/worldpacks/:id/lint`、`POST /api/saves/:id/state-events`、`POST /api/saves/:id/promote-entity`。
- [SandboxDrawer.tsx](./src/web/components/SandboxDrawer.tsx) & [SandboxAdaptivePanels.tsx](./src/web/components/SandboxAdaptivePanels.tsx) — D-2 自适应状态抽屉、微调与一键核销。
- [PromoteEntityModal.tsx](./src/web/components/PromoteEntityModal.tsx) — D-3 实体/NPC 一键固化升格与 409 冲突合并弹窗。
- [WorldPackStudio.tsx](./src/web/components/WorldPackStudio.tsx) & [ConditionSpecEditor.tsx](./src/web/components/ConditionSpecEditor.tsx) & [WorldPackCapabilitiesPanel.tsx](./src/web/components/WorldPackCapabilitiesPanel.tsx) & [CustomModulesEditor.tsx](./src/web/components/CustomModulesEditor.tsx) & [StoryDirectivesEditor.tsx](./src/web/components/StoryDirectivesEditor.tsx) — D-4 百科工坊可视化配置器与实时 Lint 防错。
- [verify-batch-d.ts](./scripts/suites/verify-batch-d.ts) — Batch D 全栈自动化验收套件（`pnpm run test:batch-d`）。

---

## 6. 里程碑压缩表（Done Summary）

| 阶段 | 交付物 | 状态 |
| :--- | :--- | :--- |
| v0.4.x / v0.5.0 / v0.6.0 | 6 层 Harness、线性时间线、`SaveLifecycleService`、`layer` 分层、全链路同源渲染核 | [√] |
| v0.7 Batch A | `FACT_LEARNED` LRU、尾 24 保护、强弱词分层、`selectActiveOpenLoops` 四点保活 | [√] |
| v0.7 Batch B | 7 项能力、动态实体、三作用域指标、自定义模块、去偏置与多区闭环 | [√] |
| v0.7 Batch C | `ConditionSpec`、`StoryDirective`、`layer=0/1` 分界、Copilot 防剧透、18 项 Linter | [√] |
| v0.7 Batch D | 5 套模板、自适应状态抽屉与微调核销、实体/NPC 固化升格、百科工坊可视化配置与实时体检 | [√] |

---

## 7. 新会话一键启动口令

> `接手会话：v0.7 Batch A–D 已全量验收收口，请告诉我接下来的目标（如整理提交 Git、规划 v0.8 或定制新作品）。`
