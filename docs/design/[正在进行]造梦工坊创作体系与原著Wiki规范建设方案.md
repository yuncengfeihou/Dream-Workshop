# 浮生绘（Fusheng）创作体系与原著 Wiki 规范建设方案

> **文档状态**：`[正在进行]`（阶段一 `1.1–1.9` 已全部完成；阶段二 `2.1` 已完成并通过独立 hoisted 副本实测，`2.2` 对照实验方案待拍板启动）
> **适用基线**：`DreamForge v1.0.0`（`SAVE=1 / WP=1 / CANON=1 / PRESET=1`，WorldPack JSON `version = 1`；**零引擎源码与 SQLite Schema 变更**）
> **核心定位与最新推进顺序**：按用户最新明确优先级，实行 **「先一次性完善全部创作规范、方法论、指南、实战教材与配套 Skills → 再研究 Wiki 内部实现/执行方式与工具链修补 → 最后正式重制作品并实测」** 三段式路线。
> **阶段一 v1.0 初次交付边界**：
> - 不改动 `src/` 引擎运行时与任何 SQLite Schema，不改 `CONTEXT_AND_WORLDPACK_CONTRACT.md`；
> - 阶段一交付不改动 `scripts/suites/canon-wiki-*.ts`、`verify-canon-wiki.ts` 与 `package.json`；阶段二 2.1 仅修补离线参考原型脚本与脱敏回归套件（零引擎运行时侵入）；
> - 暂不开展真实小说章节提取、自研多 Agent 调度系统或旗舰角色卡重制；
> - 含版权原文短引的离线产物与核验备忘统一存放于 `.gitignore` 忽略目录 `data/tmp/canon-wiki/`，严禁提交入通用仓库。

---

## 一、已封盘架构共识基线（6 条定案）

- [√] **1. 双支柱定位与文档治理原则**：明确「DreamForge 运行时引擎」与「DreamForge 创作体系」并重；取消人为压缩文档数量上限，按 `总纲 / 专项方法论 / 操作规范 / 实战教材 / Skills` 职责独立建档；坚持**概念可跨文提及，强制规则唯一权威定义（SSOT）**。
- [√] **2. 三条可组合来源路径与阶段 0 双轨解耦**：完全原创 / 原著改编 / 旧资产重制可组合汇合；阶段 0 拆分为「素材范围确定」（服务阶段 1–2，产出作品级公共资产 Wiki）与「作品创作立项」（服务阶段 3，产出单次改编白皮书）；确立阶段 0–5 交付物契约与三层硬边界（Wiki / 白皮书 / 世界包）。
- [√] **3. 原著 Wiki 知识规范（执行方式无关）**：
  - 4 张扁平 JSONL 主表（`entities / facts / state_changes / unresolved`）+ 2 个轻量控制文件（`manifest.json` + 偏序 `timeline_anchors.json`）；
  - **三正交证据维度**：① 6 类原著证据性质（`narrator_statement` 含限知/不可靠叙述者/自由间接引语例外、`direct_event`、`character_observation`、`character_statement`、`character_speculation`、`rumor_or_document`）；② 2 类主张形成方式（`explicit_text` vs `cross_evidence_inference`，严禁模型归纳独立充当原著证据且复核后仍保留推断性质）；③ 5 类核实状态（`candidate / reviewed / disputed / superseded / rejected`）；
  - 伏笔/未决事项拆分为**内容类型（6 类）× 生命周期状态（5 种）**，历史状态、资源、关系与角色认知变化全部追加记录，禁止末态覆写过去；
  - **执行方式无关原则**：由具备语义理解能力的模型/人工负责阅读与归纳，脚本负责精确校验与历史恢复；支持人工 / 单 Agent / 多 Agent 并行与专题考据、独立查漏/反证/语义审计，**严禁简单多数投票**，一切回归原文证据；不绑定特定调度平台或脚本实现。
- [√] **4. 世界观白皮书 0–9 十个灵活设计检查维度**：0 创作定位与裁决、1 世界基础与运行法则、2 世界空间与社会环境、3 人物与社会关系、4 势力生态与动态局势、5 核心机制与玩家体验、6 开局与历史设计、7 未来结构与推演空间、8 叙事与交互设计、9 资产映射与验收意图；按题材自由裁剪。
- [√] **5. 离线多对多双向溯源与零运行时侵入**：`原著 Fact (F-xxxx) ↔ 白皮书稳定设计条目 (D-xxxx) ↔ 世界包资产 ID` 维护于离线 `asset-trace-map.json`；纯原创设计独立编 `D-xxxx`；运行时 `WorldPack` 保持 100% 纯净。
- [√] **6. 独立盲测隔离与透明验收边界**：盲测执行者使用全新干净上下文，禁读 `HANDOFF.md`、历史记录、真实案例与 `data/tmp/canon-wiki/pilot-audit-notes.md`，先冻结哈希再比对；全体系文档严格区分「已验证事实 / 推荐规范 / 尚待实证」。
- [√] **7. 三档规则分级与跨题材创作者自由度**：全体系统一区分**强制规则 / 条件性要求 / 推荐经验**三类等级（[A01 总纲](../guides/creation/造梦工坊设定集创作总纲与标准流程.md) §1.4 唯一真源）；保留创作者决定故事未来预设程度的权利（剧情驱动型允许必经剧情约定，自由推演型检查开放弧线四自由度）；白皮书 20 项审阅与 S1–S7 压测均支持按题材显式标注 `N/A`。

---

## 二、全量文档与 Skills 权威职责对照表（现行导航 · 14 份指南 + 12 个 Skills）

| 编号 | 文档 / 技能 | 路径 | 类别 | 当前状态 | 唯一权威管辖范围（SSOT） |
| :---: | :--- | :--- | :---: | :---: | :--- |
| A01 | 浮生绘设定集创作总纲与标准流程 | [docs/guides/creation/造梦工坊设定集创作总纲与标准流程.md](../guides/creation/造梦工坊设定集创作总纲与标准流程.md) | 创作总纲 | ✅ v1.0 定稿 | 双支柱定位、五类文档职责、三档规则分级、三来源组合架构、阶段 0–5 交付契约、白皮书 0–9 模块定义、离线溯源总原则、按任务导航 |
| B01 | 原创设定集创作方法论与范式指南 | [docs/guides/creation/原创设定集创作方法论与范式指南.md](../guides/creation/原创设定集创作方法论与范式指南.md) | 专项方法论 | ✅ v1.0 定稿 | 纯原创 6 问、三路线、九步流、五层构建、12 维底座、四类确定性、未知三分法、六类信息归位、人物/势力/节点/开局设计、四层归因 |
| B02 | 原著改编类设定集创作方法论与范式指南 | [docs/guides/creation/原著改编类设定集创作方法论与范式指南.md](../guides/creation/原著改编类设定集创作方法论与范式指南.md) | 专项方法论 | ✅ v1.0 定稿 | 原著改编三层知识分离、六阶段流程、改编立项五维、三正交证据裁决心智、三条历史线与后期披露 4 情形、三视角切片用法、同历史多视角离线派生模式、追更增量流 |
| B03 | 已有角色卡与世界书重制方法论 | [docs/guides/creation/已有角色卡与世界书重制方法论.md](../guides/creation/已有角色卡与世界书重制方法论.md) | 专项方法论 | ✅ v1.0 定稿 | 旧资产六维审计、保留/提纯/补全/舍弃四分法、混合重制三方对账、独立新 ID 隔离重制与新旧对照五维验收 |
| C01 | 原著事实提取与结构化 Wiki 构建规范 | [docs/guides/creation/原著事实提取与结构化Wiki构建规范.md](../guides/creation/原著事实提取与结构化Wiki构建规范.md) | 操作规范 | ✅ v1.0 定稿 | 四主表两控制文件 Schema、三正交证据维度、阶段 1/2 写权限隔离、偏序时间锚点、三视角切片语义、执行方式无关多视角协作模式、盲测隔离与 7 指标口径（工具脚本降级为可选附录） |
| C02 | 世界观白皮书编写与审阅规范 | [docs/guides/creation/世界观白皮书编写与审阅规范.md](../guides/creation/世界观白皮书编写与审阅规范.md) | 操作规范 | ✅ v1.0 定稿 | 0–9 检查维度编写规格与跨题材裁剪矩阵、`D-xxxx` 稳定设计 ID、双轨标注唯一真源、冲突裁决表、玩家缺席运转测试、阶段 3→4 交接包与 20 项独立审阅清单（支持 `N/A`） |
| C03 | 创作工坊资产Schema与开发规范 | [docs/guides/creation/创作工坊资产Schema与开发规范.md](../guides/creation/创作工坊资产Schema与开发规范.md) | 操作规范 | ✅ v1.0 定稿 | `WorldPack JSON v1` / `PresetDocument v1` 精确字段、26 项 Linter、CLI/MCP 与 150 条 REST API 契约 |
| C04 | 设定集质量验证与实测规范 | [docs/guides/creation/设定集质量验证与实测规范.md](../guides/creation/设定集质量验证与实测规范.md) | 操作规范 | ✅ v1.0 定稿 | 五维验收标准、三层递进验证（含 `simulate` 与预览/建档边界）、`VACUUM INTO` 隔离实测、S1–S7 跨题材压测情景库（支持 `N/A`）、四层归因与五类阶段回退路由对照及透明验收报告模板 |
| D01 | 长篇自由推演设定集创作实战指南 | [docs/guides/creation/长篇自由推演设定集创作实战指南.md](../guides/creation/长篇自由推演设定集创作实战指南.md) | 实战教材 | ✅ v1.0 定稿 | 100% 原创脱敏《太虚双影录》8 大反例与改写对照教材（原创/自由推演线） |
| D02 | 长篇原著改编设定集创作实战指南 | [docs/guides/creation/长篇原著改编设定集创作实战指南.md](../guides/creation/长篇原著改编设定集创作实战指南.md) | 实战教材 | ✅ v1.0 定稿（教学版） | 100% 虚构脱敏《风帆港纪事》7 大原著改编全链反例与改写对照教材（后续补充真实实践复盘） |
| 配套 | 浮生绘产品与创作手册 | [docs/guides/product/造梦工坊产品与创作手册.md](../guides/product/造梦工坊产品与创作手册.md) | 产品手册 | ✅ 已对齐 | 产品全景、引擎机制科普、五工作区操作与《霜港雾灯》上手指南 |
| 配套 | ST资产迁移与浮生绘格式转换指南 | [docs/guides/product/ST资产迁移与造梦工坊格式转换指南.md](../guides/product/ST资产迁移与造梦工坊格式转换指南.md) | 迁移指南 | ✅ 已对齐 | SillyTavern 字段级提纯迁移细则（与 B03 审计方法论衔接） |
| 配套 | 自定义UI面板SDK开发指南 | [docs/guides/extensions/自定义UI面板SDK开发指南.md](../guides/extensions/自定义UI面板SDK开发指南.md) | 技术指南 | ✅ 已对齐 | `DreamForgeUI` 沙盒微件 SDK 与事件协议 |
| 配套 | 应用插件开发指南 | [docs/guides/extensions/应用插件开发指南.md](../guides/extensions/应用插件开发指南.md) | 技术指南 | ✅ 已对齐 | 全栈插件 `plugins/<id>/` 目录、Manifest、宿主与安全规范 |
| F00 | CONTEXT_AND_WORLDPACK_CONTRACT.md | [docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md](./CONTEXT_AND_WORLDPACK_CONTRACT.md) | 引擎硬契约 | ✅ 现行真源 | 6 条数学不变量、状态转换矩阵、并发写策略与 WorldPack 正交契约 |
| S01 | `dreamforge-creation-director` | [.agents/skills/dreamforge-creation-director/SKILL.md](../../.agents/skills/dreamforge-creation-director/SKILL.md) | 创作 Skill | ✅ v1.0 定稿 | 阶段 0–5 全流程统筹与来源组合路由 |
| S02 | `dreamforge-canon-wiki` | [.agents/skills/dreamforge-canon-wiki/SKILL.md](../../.agents/skills/dreamforge-canon-wiki/SKILL.md) | 创作 Skill | ✅ v1.0 定稿 | 阶段 1–2 原著知识提取、多视角审计与盲测隔离 |
| S03 | `dreamforge-whitepaper` | [.agents/skills/dreamforge-whitepaper/SKILL.md](../../.agents/skills/dreamforge-whitepaper/SKILL.md) | 创作 Skill | ✅ v1.0 定稿 | 阶段 3 世界观白皮书设计、裁决、交接与 20 项审阅 |
| S04 | `dreamforge-quality-verify` | [.agents/skills/dreamforge-quality-verify/SKILL.md](../../.agents/skills/dreamforge-quality-verify/SKILL.md) | 创作 Skill | ✅ v1.0 定稿 | 阶段 5 五维验收、三层递进实测与四层归因/五类回退路由 |
| S05 | `dreamforge-worldpack` | [.agents/skills/dreamforge-worldpack/SKILL.md](../../.agents/skills/dreamforge-worldpack/SKILL.md) | 制作 Skill | ✅ v1.0 定稿 | 阶段 4 WorldPack JSON v1 制作与验收闭环 |
| S06 | `dreamforge-preset-rules` | [.agents/skills/dreamforge-preset-rules/SKILL.md](../../.agents/skills/dreamforge-preset-rules/SKILL.md) | 制作 Skill | ✅ v1.0 定稿 | 阶段 4 Preset v1 七槽预设与三作用域文本规则 |
| S07 | `dreamforge-st-migrate` | [.agents/skills/dreamforge-st-migrate/SKILL.md](../../.agents/skills/dreamforge-st-migrate/SKILL.md) | 迁移 Skill | ✅ v1.0 定稿 | SillyTavern 资产提纯迁移 |
| S08 | `dreamforge-extensions` | [.agents/skills/dreamforge-extensions/SKILL.md](../../.agents/skills/dreamforge-extensions/SKILL.md) | 扩展 Skill | ✅ 已生效 | 声明式 / 沙盒微件 / 全栈应用插件选型与开发 |
| S09 | `dreamforge-audit` | [.agents/skills/dreamforge-audit/SKILL.md](../../.agents/skills/dreamforge-audit/SKILL.md) | 工程 Skill | ✅ 已生效 | 方案与源码/应用专项审查 |
| S10 | `dreamforge-exec-spec` | [.agents/skills/dreamforge-exec-spec/SKILL.md](../../.agents/skills/dreamforge-exec-spec/SKILL.md) | 工程 Skill | ✅ 已生效 | 第三方编程 Agent 精确施工方案编写 |
| S11 | `dreamforge-creation-principles` | [创作共识](../../.agents/skills/dreamforge-creation-principles/SKILL.md) | 创作 Skill | [√] 已补充 | 复盘与维护经确认的原则、取舍和反例 |
| S12 | `st-card-lessons` | [经验沉淀](../../.agents/skills/st-card-lessons/SKILL.md) | 工程 Skill | [√] 已补充 | 提炼、去重并双轨归档制卡与引擎调优踩坑经验 |

---

## 三、三阶段推进路线与进度总表

### 阶段一｜完整创作文档与 Skills 体系建设（✅ 已全部完成）
- [√] **1.1** 新建《世界观白皮书编写与审阅规范》（C02）
- [√] **1.2** 新建《设定集质量验证与实测规范》（C04）
- [√] **1.3** 新建《已有角色卡与世界书重制方法论》（B03）
- [√] **1.4** 新建《长篇原著改编设定集创作实战指南》（D02 教学版）
- [√] **1.5** 系统修订并统一既有 10 份指南（总纲 A01 升级完整导航与快速阅读表、C01 解耦知识规范与工具实现并增补执行方式无关多视角协作模式、B01 修正 2 处过时版本文字、B02 对齐实链与执行方式声明、D01/C03/产品手册/ST 迁移/UI SDK/应用插件全面对齐引用；顺手修复 ST 指南 `quote_block` 组件笔误与产品手册附录 C `SAVE 10 / WORLDPACK 6` 过时基线）
- [√] **1.6** 新建 4 个创作类 Skills（`dreamforge-creation-director`、`dreamforge-canon-wiki`、`dreamforge-whitepaper`、`dreamforge-quality-verify`）并对齐 3 个现有创作 Skills（`dreamforge-worldpack`、`dreamforge-preset-rules`、`dreamforge-st-migrate`）
- [√] **1.7** 同步更新 `docs/README.md`、`HANDOFF.md` 与本方案，验证 0 版权专名泄露、0 断链、0 HTML 换行标签、未触碰 `src/` 与 `scripts/`
- [√] **1.8** 响应 GPT 最终交叉审阅（18 项修订要求）执行集中式文档与 Skills 修订：确立三档规则分级与未来预设自由度（A01 §1.4）、统一《风帆港纪事》教学案例编号与历史事实、修正 D02 引擎字段/枚举/CLI/占位符边界错误、统一 C02 双轨标注 SSOT 与无原著溯源规则、拆分 C04 `simulate` 验收能力边界、区分四层问题归因与五类阶段回退路由、彻底解耦 C01 正文与可选 CLI 原型并移除过度背书表述、补齐 9 项延期 Wiki 工具缺陷台账、补充 `docs/README.md` 创作体系快捷导航，正式定稿为 **DreamForge 创作体系 v1.0**

- [√] **1.9** 阶段一后续维护，补充创作共识与案例，按读者任务分目录，增加 S11、文档校验与基准库预检。V1 保留初次交付时的范围与数量。

### 阶段二｜Wiki 执行方式研究、工具链修补与真实样章试点（🔨 进行中 · 2.1 已完工）
> 2.1 已按独立 hoisted 验收副本实测通过；2.2 对照实验与 2.3 真实样章试点待拍板启动。
- [√] **2.1 已有离线原型脚本人工复核与延期缺陷修补**：
  - [√] 1. JSONL 文件排列顺序影响历史切片还原结果（行序依赖）；
  - [√] 2. 偏序时间线并行分支汇合后的状态恢复错误（覆盖实体状态、伏笔生命周期与角色认知）；
  - [√] 3. 阶段 1 缺失 JSONL 文件及跨章悬空/越界引用漏检；
  - [√] 4. 盲测冻结（`blind_test_freeze`）完整性漏检；
  - [√] 5. 跨证据归纳 `derived_from_fact_ids` 未拦截无原文依据的循环/自引用推断；
  - [√] 6. 生效时间区间 `effective_time`（`valid_from` 晚于 `valid_until`）倒置未拦截；
  - [√] 7. `reader` 读者视角历史切片部分场景泄露未来信息（覆盖结构字段与摘要文本）；
  - [√] 8. `trace-impact` 漏检经由派生/替代关系传导的间接依赖条目；
  - [√] 9. `scripts/suites/verify-canon-wiki.ts` 夹具 `F-0006`（“陆衡在南岛追踪线索”）引文与语义错配。
  - [√] 已逐项补齐脱敏负例回归（T11 修正 + T13–T20），复核 `canon-wiki-*.ts` 全部逻辑并在独立 hoisted 副本跑绿 `test:canon-wiki`、`typecheck`、`test:docs`。
  - [√] 完成 Codex 独立复核 4 项补修：① `reader` 防剧透全口径（统一 `visibleFacts`/`visibleFactIds` 关联可见性，无 `reader_summary`/`reader_title` 时一律短引兜底、证据性质仅由已披露证据推导、归纳待双支撑/上游齐备后曝光，并补入 C01 契约）；② 同章同证据行 6 种排列行序无关（改用偏序极大元，不凭 ID 伪造先后）；③ `cross_evidence_inference` 有效支撑口径（拒绝全 oppose、1 support+1 oppose、重复同引文刷条数）；④ `trace-impact` 排除查询起点回环并保留双向替代传导。
- [ ] **2.2 Wiki 执行方式选择与多 Agent 对照实验设计**：遵循「数据规范严谨、制作流程极简」与反过度设计原则（主 Agent / 平台原生子代理 + Skill + C01 + 本地确定性脚本 + manifest 断点续作，不建自研调度框架、不接引擎运行时；每批 1–3 章、每 5–10 章合并仅作试点推荐参数，子代理模型遵循铁律 11）。复用同一份基础提取成果依次冻结 A/B/C 快照以减少模型随机差异，在相同样章、同一人工独立参考基线与 C01 §9.2 七项指标下逐级增量对比：**A 组**（逐章提取 + 脚本校验 + 常规整合，不额外做独立反向查漏）、**B 组**（A + 独立复核者先独立读原文形成候选再查漏与语义复核，明确与模板 B 区分防重叠）、**C 组**（B + 题材裁剪专题研究与针对性反证），同步统计新增有效知识、耗时、Token 消耗与人工干预量；严格区分人工独立参考基线与 AI 参考基线，严禁简单多数投票。
- [ ] **2.3 真实样章试点与规范回填**：在 `data/tmp/canon-wiki/` 执行试点（4 常规章 + 1 独立盲测章，先冻结 `blind_test_freeze` 再核查），统计 7 项指标并回填 B02/D02 实证段落。

### 阶段三｜以完整新方法论重制旗舰世界包并实测反哺（⏸ 延后待启动）
- [ ] **3.1** 全书 Wiki 提取与白皮书修订（按新 C01/C02/B03 规范执行）
- [ ] **3.2** 独立新 ID 隔离重制旗舰世界包与专属预设（含同历史多视角派生与差值校验）
- [ ] **3.3** 按 C04 执行静态校验、逐场景试演与隔离真模型短程/长程实测，回填 D02 真实实践复盘
- [ ] **3.4** 全部阶段完成后将本方案 `git mv` 为 `[已完成]` 并归档至 `docs/design/archive/`

---

## 四、契约影响五问自检（对照 `CONTEXT_AND_WORLDPACK_CONTRACT.md`）

- [√] **问 1｜是否影响 Pass 0–3 上下文编排与 6 条数学不变量？** 否，阶段一纯文档与 Skills 建设，零改动 `src/`。
- [√] **问 2｜是否改动 WorldPack / Preset / Save 数据结构与 SQLite Schema？** 否，`SAVE=1 / WP=1 / CANON=1 / PRESET=1` 与 JSON v1 为当前正式基线。创作规范未改变结构，版本重置属于独立发布工作。
- [√] **问 3｜是否新增/修改 REST 路由或插件边界？** 否，150 条静态业务路由不变。
- [√] **问 4｜是否改变历史记忆 / L0-L2 注入或状态投影？** 否，不向运行时注入原著原文或 Fact ID。
- [√] **问 5｜`CONTEXT_AND_WORLDPACK_CONTRACT.md` 是否需要更新？** 创作方案本身不改变运行契约。单独的正式格式重置已同步到契约，独立于阶段二、三。

---

## 五、验证清单

- [√] **V1（阶段一 · 完整创作文档与 Skills 体系 v1.0 定稿）**：14 份指南（10 份创作核心 + 4 份配套）+ 10 个 Skills 齐全有效；零版权专名与盲测答案泄露扫描 0 命中；全量相对 Markdown 链接 0 断链；新建/修订核心文档与 Skills 0 HTML 换行标签；全部 10 个 Skills YAML 有效；18 项集中修订定向回归断言全部通过；`HANDOFF.md <= 150` 行；`git diff --check` 退出码 0；未触碰 `src/`、`scripts/`、`package.json`。
- [ ] **V2（阶段二 · Wiki 工具修补与试点）**：夹具语义修补完成、多 Agent 对照实验与真实样章试点闭环。
- [ ] **V3（阶段三 · 旗舰重制）**：首部旗舰世界包按完整新体系端到端跑通并归档收口。
