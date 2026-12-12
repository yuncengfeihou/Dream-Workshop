# HANDOFF（造梦工坊 · 当前会话交接面板）

> **更新时间**：2026-12-12 ｜ **当前版本**：`DreamForge v0.10.0`（`SAVE_SCHEMA_VERSION = 8` / `WORLDPACK_SCHEMA_VERSION = 3` / `CANON_SCHEMA_VERSION = 1` / `PRESET_SCHEMA_VERSION = 4`；**零 SQLite Schema 变更**）
> **服务状态**：已构建并在本机拉起最新版服务，`GET http://127.0.0.1:3789/api/health` 核验 HTTP 200、`ok: true`、`engine: "造梦工坊 DreamForge v0.10.0"`，控制台日志位于 `logs/server-console*.log`。
> **Git 状态**：分支 `main`；本轮记忆召回算法与精确检索升维改动尚未提交 Git；`data/` 与 `.env` 为本地忽略资产（严禁提交）。
> **激活阶段**：**记忆召回算法与精确检索升维方案（Batch 1–4 + T46–T49 + 千轮 `bench:r2` 消融）已全部验收并归档**；下一步可直接整理提交 Git，或评估启动核心大文件渐进拆分草案。
> **契约与方案同步**：`CONTEXT_AND_WORLDPACK_CONTRACT.md`（4.5 / 六 / 演进指针）、`docs/README.md` 已同步更新并收录 T1–T49 与新召回/逃生舱契约；`docs/design/archive/[已完成]造梦工坊记忆召回算法与精确检索升维方案.md` 全部 `[√]` 并已归档（`docs/design/` 一级目录仅余常驻契约与 `[未开工]` 拆分规划草案）。

---

## 1. 已完成清单

- [√] **Batch 1（原语与别名正交 FTS）**：新建 `recall-primitives.ts`（桶隔离别名组、安全 FTS 短语、实体剥离、补充 `AND→OR`、时间桶分散、`±3` 行聚焦、精确回溯正则）；接入 `save-store.ts` 与 `pass0-compiler.ts`。
- [√] **Batch 2（PMI + 2 步 PPR + 强单路保底 + 安全尾去重）**：新建 `recall-graph.ts`（`N>=6` 与 Hub 抑制、`RecallGraphCache` 4 槽键、`applySafeTailDiversity`）；接入第 5 路图扩散 RRF 与截断前 `singleFloor` 保底。
- [√] **Batch 3（1-Shot 工具补查逃生舱）**：扩展 `save-store.ts` 只读血统/窗外/非软删探测查询；新建 `recall-escape-hatch.ts`（6 重门控、禁思考模型、JSON 轻归一化+Zod、3 工具正文字段证据拉取、单批 Jev 终审）；同源接入 `pass0-compiler.ts`。
- [√] **Batch 4（开关、UI、T46–T49 与千轮消融验证）**：透出 `enableGraphPpr` 与 `enableAgenticEscapeHatch` 至服务端配置、API 校验（HTTP 400）、前端预设三档/复选框与透视镜徽章；补齐 `verify-invariants.ts` **T46–T49** 与 `verify-memory-v2.ts` 单测；修齐 `eval-p5-r2-matrix.ts` 消融测量口径后跑完真模型千轮对比。

---

## 2. 门禁与千轮实测证据

- **离线全量门禁 `pnpm run verify:all`**（退出码 `0`）：`tsc --noEmit`、`lint:worldpack`、`verify-invariants`（**T1–T49** 全过）、`verify-batch-d`（4/4）、`verify-lifecycle-hardening`、`verify-timeline-rollback`、`verify-memory-v2`、`verify-phase3`（4/4）、`verify-phase4`（5/5）及 `vite build` 全部通过；递归红线扫描 `src/` 与 `git diff --check` 零违规；`data/engine-settings.json` 已核验健康无残留。
- **千轮基准与 5 组消融 `pnpm run bench:r2 -- --ablation-only`**（输出 `data/benchmarks/p5-r2-ablation-latest.json`）：
  - **48 题真模型对比**：`pureR16 100.0%`、`arcRAll 100.0%`、`ndcg12 0.999`、D/A/M/C/`T_pure`/`T_arc`/`B_buried`/`I_multi` 全 `100.0%`、`T_latest 10/10`、`negFP 0/10`、`needleHit 38/38`、`chronoOk 48/48`、`p50Ms 7282ms`（基线 8117ms）、`p95Ms 13502ms`（基线 15087ms）。
  - **专项消融**：别名 `A1` `0→1`；隔离 `VACUUM INTO` 跨弧 `graph_off 0 → graph_on 1`（`graphHits=1`）；纯本地降级 `D4` `0→1`（8/8 全中）；精确回溯 `B1/B2` 自然无泄漏问句首轮已达 `1→1`（真实逃生舱降级/捞回/零 `logic` 回退/血统隔离由 **T49** 强校验）。
- **浏览器 UI 验收（`1440×900` & `390×844`）**：系统设置「模型与记忆」3 档快捷预设高亮联动、两项新增复选框切换与 `PATCH /api/settings` 持久化刷新保留均通过，已切回「均衡推荐」保存恢复；全程 0 控制台/网络报错。

---

## 3. 关键文件锚点

- [核心契约](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md) ｜ [文档总索引](./docs/README.md) ｜ [已归档升维方案](./docs/design/archive/[已完成]造梦工坊记忆召回算法与精确检索升维方案.md) ｜ [拆分规划草案](./docs/design/[未开工]造梦工坊核心大文件渐进式模块化拆分规划方案.md)
- 新增引擎模块：`src/server/engine/recall-primitives.ts`、`src/server/engine/recall-graph.ts`、`src/server/engine/recall-escape-hatch.ts`
- 主要改动：`src/shared/types.ts`、`src/server/config.ts`、`src/server/db/save-store.ts`、`src/server/engine/pass0-compiler.ts`、`src/server/llm/retrieval.ts`、`src/server/index.ts`、`src/web/api.ts`、`src/web/components/InspectorSettingsWorkspace.tsx`、`src/web/components/TurnInspectContent.tsx`、`scripts/suites/verify-invariants.ts`、`scripts/suites/verify-memory-v2.ts`、`scripts/benchmarks/eval-p5-r2-matrix.ts`

---

## 4. 新会话一键启动口令

> `接手会话：读取 AGENTS.md 与 HANDOFF.md。DreamForge v0.10.0 记忆召回算法与精确检索升维（Batch 1–4、T1–T49、千轮 bench:r2 消融与双端 UI 验证）已全部验收归档，契约与 HANDOFF 已同步。下一步请确认改动并整理提交 Git，或启动 docs/design/[未开工]造梦工坊核心大文件渐进式模块化拆分规划方案.md。`
