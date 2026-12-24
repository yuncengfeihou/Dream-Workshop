---
name: dreamforge-worldpack
description: >-
  Guides creation, refinement, and validation of DreamForge (造梦工坊) WorldPack JSON v5
  assets (original worlds or novel adaptations). Use when asked to design a WorldPack,
  create entities/relations/openings/directives/custom modules, or run lint/simulate
  verification via df CLI or MCP.
---

# DreamForge 世界包创作技能（dreamforge-worldpack）

本技能负责把创意或小说设定转化为高质量、可直接导入运行的 **WorldPack JSON v5**（`format: "dreamforge-worldpack-json"`, `version: 5`）。

> **构思与设计方法真源**：[原创设定集创作方法论与范式指南.md](../../../docs/guides/原创设定集创作方法论与范式指南.md)（确定三类路线、五层构建、留白边界与正反例）
> **唯一字段真源**：[创作工坊资产Schema与开发规范.md](../../../docs/guides/创作工坊资产Schema与开发规范.md)（编写任何 JSON 字段前以此为准，切勿凭记忆猜字段名）

---

## 一、标准创作工作流（按顺序执行，不要跳过减法步骤）

1. **选题与能力开关减法（能不开就不开）**：
   - 先按《原创设定集创作方法论与范式指南》确定故事主动力（剧情驱动 / 局势驱动 / 角色驱动，允许自由混合）与四类内容确定性，再决定 `workKind`（`"original"` 或 `"adaptation"`）与起点模板（`blank / romance_multi_ending / ensemble_intrigue / rpg_tabletop / anomaly_infinite`）。
   - `capabilities` 缺省全关，未启用能力占 0 字：仅当作品真需要对应机制时才打开 `referenceTimeline / storyPhases / calendarAging / regions / worldEntities / entityMetrics / directives`。
   - 默认主角设定放在 `meta.protagonistMode` + `meta.defaultProtagonistProfile`，**不要再建 `ent_core_protagonist` 词条**。
2. **设定词条拆解（一实体一行 + 静动剥离）**：
   - 人物严格拆为 `entityScope: "single"`，只有 `category: "character"` 允许填 `mvuNames` 主键。
   - **三层激活分工**：
     - `always`：仅放永不腐烂的世界公理、硬规则、核心舞台总览，**严禁挂载易变 `triggers`**（保护 L0 前缀缓存）。
     - `auto`：必须配置 `attachedLocations` 或 `triggers` 至少一项（否则体检报 `UNREACHABLE_AUTO_ENTITY`）。
     - `semantic`（默认）：配好 `shortHook`（15–25 字，供实时生成 L2 活体目录）、`card`（60–140 字语义摘要）、`content`（基因层详卡）。
   - 后期剧透与跨卷发展剥离至 `canonArcHints: [{ minPhase, note }]`；幕后真凶/秘密设 `directoryVisibility: "hidden"`（若为 ≤2 字短名，补 `triggers` 或 ≥3 字专属称号防 FTS 撞车）。
3. **关系图谱与多开场白**：
   - `relations` 中强绑定组合设 `autoPull: true`，指向玩家主角的端点直接写 `{{user}}`。
   - `openings` 至少 1 条（第 1 条为默认开局），正文支持 `{{user}}`；分支开局使用 `initialStateOverrides` 做稀疏局部覆盖（切勿复制修改全局 `initialState`）。
4. **轻量玩法机制**：
   - 自定义模块 `customModules` 仅选 3 种扁平容器：`kv_map` / `metric_map` / `item_list`；无 `activeWhen` 且 `showInPrompt !== false` 的常驻模块控制在 **≤ 4 个**。
   - `storyDirectives` 中 `exclusiveGroup` 仅用于 `once`；`onFireEffects` 仅用于 `once` / `until_resolved`（`persistent` 严禁挂载）。
   - 在 `ConditionSpec.worldEntityChecks` 匹配主角物品时用 `ownerRole: "protagonist"`（与字面 `owner` 互斥）。
   - 若含小说改编原著正文，仅作离线制卡考据原料（或 `pnpm run build:canon` 编译只读考据库），严禁试图注入运行时自动 RAG。

---

## 二、验收闭环（CLI / MCP）

优先使用仓库薄工具链完成闭环（绝不直连 SQLite）：

```bash
# 1. 离线校验 Zod + 23 项 Linter（无需启动服务端）
pnpm run df -- wp validate ./worldpack.json

# 2. 导入并查看体检结果（确认 error = 0，并逐项排查 warn）
pnpm run df -- wp import ./worldpack.json --json
pnpm run df -- wp lint <worldPackId>

# 3. 0 模型费规则试演（至少覆盖开局、跨区与关键阈值态）
pnpm run df -- wp simulate <worldPackId>
pnpm run df -- wp simulate <worldPackId> --phase 2 --region <大区名>

# 4. 增量修改单条/批量词条（无需重传全量文件）
pnpm run df -- wp upsert-entity <worldPackId> ./entities.json
```

若通过 MCP 接入，依次调用：`df_worldpack_validate_json` → `df_worldpack_import_json` → `df_worldpack_lint` → `df_worldpack_simulate`（增量修改用 `df_worldpack_patch` / `df_worldpack_entities` / `df_worldpack_relations` / `df_worldpack_openings`）。

---

## 三、交付前快速自查

- [ ] `df wp validate` 返回 `valid: true` 且 `errors = 0`；
- [ ] `always` 词条全部无易变条件；`auto` 词条至少有 `attachedLocations` 或 `triggers`；
- [ ] 所有主角自指文本已用 `{{user}}` / `{{protagonist}}`；
- [ ] `df wp simulate` 验证关键阶段/大区下的活体目录、模块与指令状态符合预期。
