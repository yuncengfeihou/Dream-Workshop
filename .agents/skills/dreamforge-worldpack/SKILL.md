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

> **构思与设计方法真源**：[原创设定集创作方法论与范式指南.md](../../../docs/guides/原创设定集创作方法论与范式指南.md)（确定三类路线、五层构建、12 维底层完备性与留白边界）
> **对照式实战教材**：[长篇自由推演设定集创作实战指南.md](../../../docs/guides/长篇自由推演设定集创作实战指南.md)（8 个脱敏反例拆解，避免偷薄设定、势力静态化、多开局串线与伪弧线）
> **唯一字段真源**：[创作工坊资产Schema与开发规范.md](../../../docs/guides/创作工坊资产Schema与开发规范.md)（编写任何 JSON 字段前以此为准，切勿凭记忆猜字段名）

---

## 一、标准创作工作流（按顺序执行，不要跳过减法步骤）

1. **选题、世界底层完备性与能力开关减法（设定要厚，开关要少）**：
   - 先按《原创设定集创作方法论与范式指南》确定故事主动力（剧情/局势/角色驱动）、**12 维基础设定完备性**与**核心特殊机制高阶交互边界**（如力量上限、突破/死亡/搜魂/跨区规则），切勿把“留白”误做成“只写新手村”——世界总设定量与每回合注入量是两回事。
   - 借用既有小说做非原著自由推演时，须显式区分已知事实/合理推断/原创扩展/刻意未知，**不得只关 `referenceTimeline` 却只复刻原著末尾桥段**。
   - `capabilities` 缺省全关，未启用能力占 0 字：仅当作品真需要对应机制时才打开 `referenceTimeline / storyPhases / calendarAging / regions / worldEntities / entityMetrics / directives`。
   - 默认主角设定放在 `meta.protagonistMode` + `meta.defaultProtagonistProfile`，**不要再建 `ent_core_protagonist` 词条**。
2. **设定词条拆解（一实体一行 + 静动剥离）**：
   - 人物严格拆为 `entityScope: "single"`，只有 `category: "character"` 允许填 `mvuNames` 主键。
   - **三层激活分工**：
     - `always`：仅放永不腐烂的世界公理、硬规则、核心舞台总览，**严禁挂载易变 `triggers`**（保护 L0 前缀缓存）。
     - `auto`：必须配置 `attachedLocations` 或 `triggers` 至少一项（否则体检报 `UNREACHABLE_AUTO_ENTITY`）。
     - `semantic`（默认）：配好 `shortHook`（15–25 字，供实时生成 L2 活体目录）、`card`（60–140 字语义摘要）、`content`（基因层详卡）。
   - **严禁把跨时间点易腐烂的未来经历写进共享静态词条正文**；严格区分**共享稳定基因**、**特定开局既成历史**（进对应开局初始状态）、**原著参考发展**（放 `canonArcHints`，仅供参考，**绝不自动等于当前存档事实**）与**当前存档实际经历**（交动态状态与历史记忆）。记住：**`minPhase` 仅证明阶段推进，绝不能证明某件具体历史已发生。**幕后真凶/秘密设 `directoryVisibility: "hidden"`（若为 ≤2 字短名，补 `triggers` 或 ≥3 字专属称号防 FTS 撞车）。
3. **关系图谱、势力运转、弧线骨架与多开场白（按题材分级适用）**：
   - *【长篇/群像/经营题材适用，双人日常或密室短篇可标记不适用】*：势力一势力一词条并满足「主角闭关半年仍能推进」测试（核心诉求/正在行动/利益冲突）；`relations` 保留配角彼此独立关系与现实两难；具象往事/人情旧债优先落为 `openLoops`（`dormant` 静置）；中长期弧线须含多步可查入口、多方立场分化与冷处理/绕路分支，而非一条定时触发提示。**严禁为凑检查表对轻题材硬塞无关势力、配角或旧债。**
   - 强绑定组合在 `relations` 设 `autoPull: true`，主角端点直接写 `{{user}}`。
   - `openings` 至少 1 条（第 1 条为默认开局），正文支持 `{{user}}`；现行 `v0.16.0` 的 `initialStateOverrides` **仅适合同一时间点换切入点**，跨时间段多起点须慎防 `cse.situational / openLoops / epistemicFacts` 串线污染（`v0.17.0` 独立 `Scenario` 机制上线前切勿强行用补丁硬拼）。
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

## 三、交付前分级自查清单

**一级｜引擎契约与数据安全（所有作品强制）**
- [ ] `df wp validate` 返回 `valid: true` 且 `errors = 0`；
- [ ] `always` 词条全部无易变条件；`auto` 词条至少有 `attachedLocations` 或 `triggers`；
- [ ] 共享静态词条不含跨时间点既成历史（严格区分共享基因 / 开局历史 / `canonArcHints` 参考 / 存档实际经历）；
- [ ] 所有主角自指文本已用 `{{user}}` / `{{protagonist}}`。

**二级｜世界观一致性与开局隔离（所有相关作品强制）**
- [ ] 已按题材完成基础设定底座核对（含力量上限、特殊机制高阶交互边界与「远处定框架，近处写细节」）；
- [ ] `df wp simulate` 验证关键阶段/大区，且**对每个对外开场白单独核验真实建档状态防污染**（明确标注：0 费试演不等同于真模型多回合实玩验收）。

**三级｜长篇 / 群像 / 势力经营创作经验（按题材适用，不适用项可显式标 `N/A`）**
- [ ] 势力满足“闭关半年运转测试”，关系网含独立于主角的配角互连边，具体人情旧债已入 `openLoops`，中长期弧线具备多步骨架。
