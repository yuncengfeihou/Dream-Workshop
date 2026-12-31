---
name: dreamforge-canon-wiki
description: >-
  Guides extraction, multi-perspective auditing, evidence grading, historical slicing,
  blind-test isolation, and incremental maintenance of a traceable original-novel Fact Wiki
  (Stage 1–2) for DreamForge (浮生绘 / Fusheng). Use when extracting canon facts from novels,
  auditing source reliability, or building historical slices before whitepaper design.
---

# DreamForge 原著知识提取与审计技能（dreamforge-canon-wiki）

本技能引导 Agent 与创作者完成原著改编 **阶段 1（逐章事实提取）** 与 **阶段 2（Wiki 合并、消歧、校验与三视角历史切片）**。执行方式无关：支持人工精校、单 Agent 分批处理，或多 Agent 并行提取 + 专题研究 + 独立反证/语义审计。

> **唯一权威真源**：[原著事实提取与结构化Wiki构建规范.md](../../../docs/guides/creation/原著事实提取与结构化Wiki构建规范.md)（数据 Schema、提示词模板与 7 指标口径以此为准）
> **方法论定位**：[原著改编类设定集创作方法论与范式指南.md](../../../docs/guides/creation/原著改编类设定集创作方法论与范式指南.md)

---

## 一、阶段 0A 准入检查

- 仅接收**素材范围确定**（原著版本、章节清单、正文来源、番外边界），**严禁混入单次改编的视角或玩法偏好**；
- 版权原文短引产物必须落于 `.gitignore` 忽略目录（如 `data/tmp/canon-wiki/<work_id>/`），严禁入仓。

---

## 二、阶段 1 · 候选事实提取（横向覆盖）

1. **逐章独立提取**：按章拆分任务可并行，但单章提取严禁参考后文，追求重要事实召回率；
2. **严守 5 条纳入判据**：`setting`（设定）/ `state`（状态）/ `character`（人物）/ `causality`（因果）/ `evidence`（证据）满足任意一条即提；**禁止按表面行为一刀切排除**（如习惯、经济参照、具象旧债）；同一稳定特征合并代表性证据防流水账；
3. **写权限红线**：阶段 1 只写 `stage1/<chapterId>/*.jsonl`，**严禁写入** `valid_from / valid_until / effective_time / verification / derivation / canonical_id / superseded_by / stance / derived_from_fact_ids`；客观生效时间只留 `time_hint`，绝不跨章断言 `before_story`；
4. **原文短引逐字复制**：必须为指定 `line_start..line_end` 的精确连续子串，严禁改写标点或拼接省略号。

---

## 三、阶段 2 · 多视角协作审计与核实整合（纵向贯通）

按需组织以下阅读职责（可人工或单/多 Agent 组合，均遵守统一质量标准）：

1. **专题研究阅读（纵向贯通）**：按作品题材裁剪专题（世界规则、地理社会、经济资源、组织势力、人物、人际、时间线、秘密认知、伏笔未决、核心特殊机制），跨章汇总；
2. **独立查漏与反证**：**先让复核者独立读原文形成候选结论，再与已有提取比对防锚定**；分别执行查漏、反证与语义审计（专抓“引文真实但语义不支撑”的脚本盲区）；
3. **高能力整合**：
   - 实体消歧与别名合并；多证据数组标注 `support / oppose / context`；
   - **三正交证据维度**：6 类原著证据性质（注意限知叙事、不可靠叙述者与自由间接引语例外）× 2 类形成方式（`explicit_text` vs `cross_evidence_inference`）× 5 类核实状态（`candidate / reviewed / disputed / superseded / rejected`）；
   - **严禁简单多数投票**：多 Agent 意见一致不能替代原文证据；模型归纳绝不能独立充当原著证据，复核后仍保留 `cross_evidence_inference`；
   - 偏序时间锚点核定（`at / before / after / between / concurrent / unknown`），禁止编造原著未给的线性先后；
   - 矛盾/笔误双证并存标 `disputed`；新章勘误旧事实标 `superseded` + `superseded_by` 并保留原 `evidence[]`；
   - 历史状态、资源转移、角色认知变化（挂 `target_fact_id`）与伏笔生命周期（6 内容类型 × 5 生命周期）全部追加记录，禁止末态覆写过去。

---

## 四、三视角切片与盲测隔离

- **三视角查询**：`reader`（按章披露顺序）、`objective`（按偏序锚点评估客观生效与历史状态）、`epistemic`（指定角色截至锚点的认知状态）。
- **盲测隔离铁律**：独立盲测执行者必须使用全新干净上下文，仅提供本规范、阶段 1 提示词与待测章节原文，**严禁读取 `HANDOFF.md`、历史讨论、旧白皮书或人工参考答案**；原始产出先冻结哈希（`manifest.blind_test_freeze`），再与参考基线交叉核查。

---

## 五、阶段 2 交付与准出检查

- [ ] 全部引文逐字可定位，无虚构引文与行号越界；
- [ ] 阶段 1/2 写权限严格隔离，偏序时间图无环路；
- [ ] 冲突双证并存，归纳可反查依据且未伪装原文明示；
- [ ] 三视角历史切片可还原关键时期状态与认知演化；
- [ ] 已明确说明哪些指标与结论为“待真实样章实测验证”。
