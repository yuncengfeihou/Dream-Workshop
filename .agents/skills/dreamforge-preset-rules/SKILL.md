---
name: dreamforge-preset-rules
description: >-
  Guides creation and tuning of DreamForge (浮生绘 / Fusheng) PresetDocument v1 seven-slot writing
  presets and three-scope TextTransformRule regex/display rules. Use when asked to author
  a writing preset, adjust NarrativeSpec/options style/anti-repeat blacklist, or build
  on_store/for_prompt/for_display rules via df CLI or MCP.
---

# DreamForge 写作预设与文本规则技能（dreamforge-preset-rules）

本技能负责创作与调优跨作品复用的 **七槽写作预设（`PresetDocument v1`）** 与 **三作用域正则美化规则（`TextTransformRule`）**。

> **唯一字段真源**：以 [创作工坊资产Schema与开发规范.md](../../../docs/guides/creation/创作工坊资产Schema与开发规范.md) 第五节为准。\
> **流程与白皮书衔接**：整体创作阶段见 [浮生绘设定集创作总纲与标准流程](../../../docs/guides/creation/造梦工坊设定集创作总纲与标准流程.md)；模块 8 叙事与交互设计交接见 [世界观白皮书编写与审阅规范.md](../../../docs/guides/creation/世界观白皮书编写与审阅规范.md)。\
> **文风蒸馏反例参考**：[长篇自由推演设定集创作实战指南.md](../../../docs/guides/creation/长篇自由推演设定集创作实战指南.md)（实战七）。

---

独立与随包预设都须带 `format: "dreamforge.preset"` 和整数 `schemaVersion: 1`。`sourceFormat` 不能替代 `format`。 先按 [C03](../../../docs/guides/creation/创作工坊资产Schema与开发规范.md) 核对模板，不得给开发期文件直接换标。

## 一、预设创作铁律（`PresetDocument v1`）

1. **通用 vs 作品专属隔离**：
   - 通用预设（无 `ownerWorldPackId`）必须保持 100% 跨作品通用，**严禁硬编码具体作品人名、朝代或专属势力**；名称在通用池内须唯一。
   - 若确需与某部作品强绑定，导入为专属预设（每部作品最多 1 套，名称强制跟随作品 `title`）。
2. **单一真源 `spec`（`NarrativeSpec`）**：
   - 统一维护 `targetMinChars`（50..50000）、可选 `targetMaxChars`（≥ `targetMinChars`）、`narrativeCadence`（`"novel" | "dialogue"`）、`cadencePrompts`、`injectCadencePrompt`、`actionRepeatBlacklist`。
   - 篇幅要求直接在模块正文消费 `{{length_range_text}}` 宏，不要写死死板字数。
3. **七槽分工与 L0 缓存红线**：
   - **L0 极冷前缀（严禁写 `{{roll:...}}` / `{{random::...}}` 随机宏）**：
     - `system_top`（最高基调）
     - `before_history`（叙事协议、主文风、体裁、节奏）
   - **L2 热区（允许展开随机宏）**：
     - `after_history`（动态戏剧熵源）
     - `post_action`（临笔去 AI 味校准、篇幅锚定、写前自查清单）
   - **独立后台流水线槽（禁止设 `syncToDirector: true`）**：
     - `director`（Pass 1 深谋导演）、`options`（Pass 3 行动建议，上限 3000 字）、`critic`（成文质检）。
4. **文风蒸馏、视角优先级与动态行动选项（防“合规但没内味”）**：
   - **视角优先级规则**：若预设明确启用**严格单人限知视角**，旁观者反应须严格通过可观察的神态、语言、停顿与行动表现，绝不直写他人内心；**仅当作品明确允许短暂叙事切镜时**，才可在错位喜剧/群像节拍穿插极短旁观者反应特写（同时仍严守主角认知防火墙），避免写入互相冲突的视角指令。
   - `options` 槽位须要求模型**按当前场景氛围动态生成 5 个行动方向**（日常/经营、生死危机、离别情感各有侧重），**严禁把固定业务项（如每轮必出经营/切视角）写死进每回合**。
5. **宏白名单**：仅使用 `{{user}}`、`{{protagonist}}`、`{{target_min_chars}}`、`{{target_max_chars}}`、`{{length_range_text}}`、`{{action_repeat_blacklist}}`（热区另允许 `{{roll:1dN}}` 与 `{{random::A::B}}`）。

---

## 二、文本规则设计准则（`TextTransformRule`）

- 引擎已内置 **12 条不可变清理规则**（自动清除 `<think>/<thinking>/<thought>/<Thoughtchain>/<reasoning>`、未闭合思考头尾、旧单 Pass 控制标签与 `<content>/<StatusPlaceHolderImpl/>`），**无需重复编写同类规则**。
- 三作用域分工：
  - `on_store`：落盘前清洗模型偶发的额外尾注。
  - `for_prompt`：回灌 L1 历史对话前隐藏纯观赏装饰块（保留数据库原正文）。
  - `for_display`：优先选用 6 种内置语义组件（`scene_banner / system_callout / info_card / chat_bubble / letter / collapsible`），高度定制界面再用 `sandbox_html`；所有展示组件都应配好 `markdownFallback` 以便导出降级。
- 需要给纯观赏块配防回灌规则时，成对编写一条 `for_display` + 一条同标签的 `for_prompt` 隐藏规则。

---

## 三、验收闭环（CLI / MCP）

```bash
# 离线校验 PresetDocument v1 JSON
pnpm run df -- preset validate ./preset.json

# 导入与查看编译后各槽位预览
pnpm run df -- preset import ./preset.json --json
pnpm run df -- preset preview <presetId>

# 增量更新规格或单条模块
pnpm run df -- preset patch <presetId> ./patch.json
pnpm run df -- preset upsert-module <presetId> ./module.json
```

若通过 MCP 接入，使用：`df_preset_list`、`df_preset_get_or_preview`、`df_preset_mutate`（`validate / import / patch / upsert_module`）。
