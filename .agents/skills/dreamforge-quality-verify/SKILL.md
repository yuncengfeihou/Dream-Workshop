---
name: dreamforge-quality-verify
description: >-
  Guides five-dimension quality verification, three-tier validation (static lint,
  zero-cost simulate, isolated real-LLM playtest), defect root-cause routing, and
  transparent reporting for DreamForge (浮生绘 / Fusheng) worldpacks and presets. Use when
  validating, testing, or auditing a completed worldpack before delivery.
---

# DreamForge 设定集质量验证技能（dreamforge-quality-verify）

本技能负责 **阶段 5（静态验证与真模型实测）**：按五维标准与三层边界验收世界包与专属预设，定位缺陷归因并产出透明验收报告。

> **唯一权威真源**：[设定集质量验证与实测规范.md](../../../docs/guides/creation/设定集质量验证与实测规范.md)
> **字段与 26 项 Linter 真源**：[创作工坊资产Schema与开发规范.md](../../../docs/guides/creation/创作工坊资产Schema与开发规范.md) ｜ **问题归因**：[原创设定集创作方法论与范式指南.md](../../../docs/guides/creation/原创设定集创作方法论与范式指南.md) §9

---

## 一、核心铁律

1. **不可越级背书**：静态校验 ≠ 规则试演 ≠ 隔离真模型实玩；
2. **短程 ≠ 长程**：短程针对性实测（推荐经验区间如 6–16 回合，可按作品体量调整）只能证明核心骨架与短期闭环，严禁代替长程稳定性结论（参考区间如 50–300+ 轮）；
3. **绝不直写原存档**：真模型实测必须用 `VACUUM INTO` 热备副本 + 隔离临时 `data/`（参考 `scripts/suites/smoke-playtest.ts`）；
4. **透明边界**：报告必须拆列「已实测 / 夹具复现 / 仅源码或文档推断 / 未覆盖清单」，绝不编造实测数据。

---

## 二、三层递进验收步骤

### 第 1 层 · 静态契约校验（0 模型费）
```bash
pnpm run df -- wp validate ./worldpack.json
pnpm run df -- preset validate ./preset.json
pnpm run df -- wp lint <worldPackId>
```
- 确认 `errors = 0`，并逐条人工核对 `warning / info`；
- 若存在离线溯源映射，核对无引用 `disputed / superseded / rejected` 事实却未复审的条目。

### 第 2 层 · 逐场景试演与状态审查（0 模型费）
```bash
pnpm run df -- wp scenarios <worldPackId>
pnpm run df -- wp simulate <worldPackId> --scenario <场景ID> --opening <开场白ID>
```
- 对**每个对外 `Scenario` 与 `Opening`** 单独检查规则试演直接返回的 `effectiveState`（`characters[*].cse.situational`、`openLoops`、`epistemicFacts`、`worldEntities`、`modules`）、实体激活结果、模块/指令评估与 **`directoryText`（含活体目录占位符展开）**，确认零跨时期串线；同历史多视角派生场景须通过同历史一致差值校验；
- **能力边界**：`simulate` 不返回全部最终展开的开场白正文、词条详文与关系文本，因此 `{{user}}` / `{{protagonist}}` 在开场白、词条与关系文本中的展开及硬编码主角名排查，必须另行通过**对应预览接口/界面预览、隔离新建存档（第 0 回合）或真实上下文检查**配合静态扫描完成。

### 第 3 层 · 隔离真模型多回合实玩（核心硬门槛）
按题材适用性选用并覆盖 **S1–S7 压测情景**（不适用项可在报告显式标 `N/A` 并附理由）：
- **S1** 首幕与身份展开（非百科说明书、可自由行动）；
- **S2** 跨区/切焦点与留守防搬家（单场景密室可标 `N/A`）；
- **S3** 核心特殊机制高压边界（无特殊机制可标 `N/A`）；
- **S4** 信息差防火墙防泄密；
- **S5** 玩家缺席 / 拒绝配合 / 提前化解（自由推演型不得强按头，剧情驱动型允许必经剧情约定但须保障玩家应对自由）；
- **S6** 日常 / 危机 / 离别三场景的 5 项动态行动选项；
- **S7** 同阶段不同历史反事实测试（单时期开局可标 `N/A`）。

---

遇到选择是否生效、时间跳跃是否漏事等疑问，可在隔离副本同一节点分叉，只改一个因素，比较预期后果与实际状态。单开局也适用，见 [C04 §三](../../../docs/guides/creation/设定集质量验证与实测规范.md)。

## 三、四层问题归因与五类阶段回退路由对照

沿用 [B01 原创指南](../../../docs/guides/creation/原创设定集创作方法论与范式指南.md) §9 的**四层问题归因**定性问题性质，再映射到**五类阶段回退路由**决定修复出口（完整对照见 C04 §4）：

| 四层问题归因（性质定性） | 五类阶段回退路由（处置出口） | 处置动作 |
| :--- | :--- | :--- |
| 1. 创作资产问题 | ① 原著事实理解错误 | 回退阶段 1–2 修订 Wiki，再复审白皮书 |
| 1. 创作资产问题 | ② 白皮书设计错误 | 回退阶段 3 修订白皮书 |
| 1. 创作资产问题 | ③ 资产转译错误 | 直接回退阶段 4 修正 WorldPack / Scenario 资产并复测 |
| 2. 演绎质量问题 | ④ 写作预设与演绎问题 | 调整专属 `Preset v1` 七槽或导演强度档位 |
| 3. 通用逻辑问题 / 4. 架构能力缺口 | ⑤ 引擎通用缺陷或架构缺口 | 独立登记复现步骤与源码证据上报；**严禁借单卡私改引擎** |

---

## 四、交付物

按 [设定集质量验证与实测规范.md](../../../docs/guides/creation/设定集质量验证与实测规范.md) §5 模板输出标准验收报告：五维结论摘要、三层实测证据、缺陷清单（四层归因 → 五类回退路由）、透明未覆盖边界。
