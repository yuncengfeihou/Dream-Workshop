---
name: dreamforge-creation-director
description: >-
  Guides creators and orchestrating agents through the full DreamForge (浮生绘 / Fusheng)
  creation pipeline from Stage 0 to Stage 5, routing between original creation,
  novel adaptation, legacy remastering, and their combinations. Use when starting,
  planning, or coordinating any worldpack creation project.
---

# DreamForge 创作流程统筹技能（dreamforge-creation-director）

本技能负责统筹整部设定集从立项到验收的全生命周期（阶段 0–5），根据作品来源组合把任务准确路由至对应的 SSOT 指南与专项 Skill，不代替各环节规范。

> **唯一权威真源**：[浮生绘设定集创作总纲与标准流程](../../../docs/guides/creation/造梦工坊设定集创作总纲与标准流程.md)

---

## 一、启动必做：阶段 0 立项与来源识别

在动笔前，先帮创作者回答并拆分两件事：

先问作者想写定什么、希望玩家亲自决定什么、哪些未知连作者也想保留。辨析取舍或维护既有共识时按需使用[创作共识](../dreamforge-creation-principles/SKILL.md)。剧情、局势、人物可以共同推动故事，开放程度另定。

1. **来源路径组合识别**（允许同时勾选多项）：
   - **完全原创**：是否有可复用的原创设定底稿？→ 路由 [原创指南（B01）](../../../docs/guides/creation/原创设定集创作方法论与范式指南.md)。
   - **原著改编**：原著版本与章节范围是什么？→ 拆出客观素材范围（交阶段 1–2）与改编目标（交阶段 3）。
   - **旧资产重制**：是 ST 旧卡迁入还是浮生绘早期原型重构？→ 路由旧资产重制方法论（B03）。
2. **双轨输入分离**：
   - **素材范围确定**：只写原著版本、章节边界与番外纳入规则，**严禁混入视角/玩法偏好**；
   - **作品创作立项**：明确玩家身份与 `protagonistMode` 正交关系、改编尺度（原著剧情线 / 借用设定自由推演 / AU）、游玩跨度、多开局与多视角需求。

---

## 二、阶段 0–5 路由地图

| 当前阶段 | 核心交付物 | 必读指南 / 专项 Skill |
| :--- | :--- | :--- |
| **阶段 0 · 范围与立项** | 素材范围清单 + 创作目标简表 | [A01 总纲](../../../docs/guides/creation/造梦工坊设定集创作总纲与标准流程.md) |
| **阶段 1–2 · 知识构建 / 审计** | 核实原著 Wiki（含三视角切片）或旧资产审计报告 | [C01 Wiki 规范](../../../docs/guides/creation/原著事实提取与结构化Wiki构建规范.md)、[B02 原著改编方法论](../../../docs/guides/creation/原著改编类设定集创作方法论与范式指南.md)、[B03 旧资产重制方法论](../../../docs/guides/creation/已有角色卡与世界书重制方法论.md) → Skill `dreamforge-canon-wiki` |
| **阶段 3 · 世界设计与白皮书** | 审定《世界观白皮书》（0–9 维度）+ `D-xxxx` 裁决总账 | [C02 白皮书规范](../../../docs/guides/creation/世界观白皮书编写与审阅规范.md)、[B01 原创指南](../../../docs/guides/creation/原创设定集创作方法论与范式指南.md)、[B02](../../../docs/guides/creation/原著改编类设定集创作方法论与范式指南.md)、[B03](../../../docs/guides/creation/已有角色卡与世界书重制方法论.md) → Skill `dreamforge-whitepaper` |
| **阶段 4 · 引擎资产制作** | WorldPack JSON v1（含 `scenarios[]`/`openings[]`）+ 可选专属 `Preset v1` | [C03 资产 Schema 规范](../../../docs/guides/creation/创作工坊资产Schema与开发规范.md) → Skill `dreamforge-worldpack` / `dreamforge-preset-rules`（ST 迁入先走 `dreamforge-st-migrate`） |
| **阶段 5 · 验证与实测** | 五维验收报告、缺陷清单与修订记录 | [C04 质量验证规范](../../../docs/guides/creation/设定集质量验证与实测规范.md) → Skill `dreamforge-quality-verify` |

### 进入白皮书（阶段 3）前的前置成果对照（按来源组合，不适用环节标 `N/A`）

| 来源路径 | 进入阶段 3 前需完成的前置成果 | 不适用环节 |
| :--- | :--- | :--- |
| **完全原创** | 原创设定底稿 | 原著 Wiki 提取（标 `N/A`，无需人为做原著提取）与旧资产审计（标 `N/A`） |
| **原著改编** | 经过核实的原著知识资产（原著 Wiki） | 旧资产审计（无旧卡/旧稿时标 `N/A`） |
| **旧资产重制** | 《旧资产审计报告》 | 无小说原著的旧卡重制：原著 Wiki 标 `N/A` |
| **混合来源** | 对应启用来源的前置成果组合 | 未启用路径标 `N/A` |

> **规则分级红线**：全流程遵守 [A01 总纲](../../../docs/guides/creation/造梦工坊设定集创作总纲与标准流程.md) §1.4 的**三档规则分级**（强制规则 / 条件性要求 / 推荐经验），保护跨题材与剧情驱动型创作自由；不适用阶段直接标 `N/A`，无需人为制造工作。

---

## 三、跨阶段交接与红线

1. **三层职责硬边界**：Wiki 只回答原著写了什么与证据强度；白皮书只回答怎么裁决、补全、切开局与玩法；世界包只负责让引擎执行白皮书。
2. **离线溯源与零运行时侵入**：`F-xxxx ↔ D-xxxx ↔ 资产 ID` 仅保存在离线映射（如 `asset-trace-map.json`），不向运行时 `WorldPack` 写 `factIds`，不向主笔注入原著原文。
3. **回退路由**：发现缺陷先按 [B01 原创指南](../../../docs/guides/creation/原创设定集创作方法论与范式指南.md) §9 做**四层问题归因**，再映射至**五类阶段回退路由**（原著事实错 → 阶段 1–2；白皮书设计错 → 阶段 3；资产转译错 → 阶段 4；文风/选项/演绎错 → 调 `Preset v1`；引擎通用缺陷或架构缺口 → 独立记录上报，严禁借单作品私改引擎）。
4. **版权隔离**：含版权原文短引的 Wiki、审计备忘与追溯文件严禁提交入通用仓库，统一放在 `.gitignore` 忽略目录。
5. **透明标注与不跳步**：适用阶段绝不跳过，不适用环节/审阅项显式标 `N/A`；向创作者汇报进度时明确区分「已验证事实 / 推荐设计 / 尚待实测项」，绝不编造实测结果。
