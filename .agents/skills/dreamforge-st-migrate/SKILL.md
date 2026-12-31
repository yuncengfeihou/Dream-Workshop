---
name: dreamforge-st-migrate
description: >-
  Guides clean migration of SillyTavern character cards, worldbooks, MVU variables,
  presets, regex scripts, and inline UI into native DreamForge (浮生绘 / Fusheng) WorldPack JSON v1
  and PresetDocument v1 assets. Use when asked to convert or import SillyTavern assets
  into DreamForge.
---

# SillyTavern 资产提纯迁移技能（dreamforge-st-migrate）

核心原则：**取其创作资产，舍其单 Pass 胶水**。切勿把 SillyTavern 中为绕过单 Pass 缺陷写的宏脚本与更新标签原样搬运到浮生绘。

> **必读参考**：
> - 总体流程与旧资产重制定位：[浮生绘设定集创作总纲与标准流程](../../../docs/guides/creation/造梦工坊设定集创作总纲与标准流程.md) ｜ [已有角色卡与世界书重制方法论.md](../../../docs/guides/creation/已有角色卡与世界书重制方法论.md)（先按 B03 做六维审计与保留/提纯/补全/舍弃取舍，再按本技能执行 ST 格式转换）
> - 映射规则与实操细节：[ST 资产迁移与浮生绘格式转换指南](../../../docs/guides/product/ST资产迁移与造梦工坊格式转换指南.md)
> - 目标格式唯一真源：[创作工坊资产Schema与开发规范.md](../../../docs/guides/creation/创作工坊资产Schema与开发规范.md)

---

迁入后只产出正式 `dreamforge.worldpack` 与 `dreamforge.preset` 文件，使用 C03 当前版本和完整结构。 先按 [C03](../../../docs/guides/creation/创作工坊资产Schema与开发规范.md) 核对模板，不得给开发期文件直接换标。

## 一、四步标准迁移流

1. **读包拆解（先做减法）**：
   - 直接丢弃：`[initvar]`、`[mvu_update]`、`变量当前状态`、`变量输出格式`、`@@preprocessing`、`setvar/getvar/addvar` 宏、破限/防截断壳、隐藏 `<Thoughtchain>/<UpdateVariable>/<mirror_options>` 的旧正则、普通纯展示状态栏 HTML/JS。
   - 严禁修改外层只读归档目录 `../SillyTavern资源归档/` 或 `../参考资料/`。
2. **静态提纯与结构重构**：
   - **角色主体**：简介放 `meta.description`；默认主角档案放 `meta.protagonistMode` + `meta.defaultProtagonistProfile`（使用 `{{user}}`）；开局状态按时代/设定拆为 `scenarios[].initialState`，开场白迁入 `openings[]`（绑 `scenarioId`）并剥离 `<StatusPlaceHolderImpl/>` 等占位符。
   - **世界书**：群像条目拆为单人 `entityScope: "single"`；正文静动剥离（基因层留 `content`，后期剧透进 `canonArcHints`）；蓝灯总索引拆回各自实体的 `shortHook` 与 `region`；`always` 词条严禁挂载易变条件。
   - **MVU 变量**：按需勾选 `capabilities` 的最小开关集合，映射至 `meters / characterMetrics / factionMetrics / worldEntities / customModules / storyDirectives`。
   - **预设**：文风与校准模块提纯进 `PresetDocument v1` 七槽（冷槽禁随机宏），剥离具体作品人名。
   - **正则**：保留纯展示标签并优先映射为 6 种内置语义组件（配 `markdownFallback`）或 `sandbox_html`。
   - **强交互 UI**：作品内专用面板迁入 `uiExtensions`（`DreamForgeUI` SDK）；跨作品服务端能力改按 `dreamforge-extensions` 写应用插件。
3. **生成原生 v1 JSON 并离线校验**：
   - 产出符合 `WorldPackJsonImportSchema` 的 `worldpack.json` 与可选 `preset.json`。
   - 跑 `pnpm run df -- wp validate ./worldpack.json` 与 `pnpm run df -- preset validate ./preset.json`，修复至 **0 error**。
4. **导入与试演验收**：
   - `pnpm run df -- wp import ./worldpack.json --json`
   - `pnpm run df -- wp lint <worldPackId>`（确认 `error = 0`）
   - `pnpm run df -- wp simulate <worldPackId>`（核对开局、跨区与条件激活无异常）
   - 若用户要求真机跑 5 轮体验，提示在界面开新存档检查 `{{user}}` 展开、常驻锚点、触发精准度与回滚效果。
