# HANDOFF（浮生绘 · 跨会话交接面板）

> **更新时间**：2027-01-01 16:25 ｜ **当前发布基线**：`DreamForge v1.0.0`（产品名：**浮生绘 / Fusheng**；五项独立正式格式：`Save 1 / WorldPack 1 / Canon 1 / Preset 1 / JSON 1`；静态业务路由 `150` 条；`14` 份指南 + `12` 个项目技能）
> **Git 与工作区实况**：`HEAD` = 本轮 2.1 提交（紧接 `325d981` 阶段一维护提交，正式提交 6 个 2.1 文件：`scripts/suites/canon-wiki-lib.ts`、`scripts/suites/verify-canon-wiki.ts`、`docs/README.md`、`docs/guides/creation/原著事实提取与结构化Wiki构建规范.md`、`docs/design/[正在进行]造梦工坊创作体系与原著Wiki规范建设方案.md`、`HANDOFF.md`），工作区干净。
> **激活阶段**：主线为[创作体系与原著 Wiki 规范建设方案](./docs/design/%5B正在进行%5D造梦工坊创作体系与原著Wiki规范建设方案.md) **阶段二**——`2.1`（9 项缺陷修补 + T1–T20 + Codex 复核补修 + 统一 `visibleFacts`/`visibleFactIds` 关联可见性）已全部完工并在独立 hoisted 副本实测通过并提交，**正式进入 2.2 逐级增量 A/B/C 实际样章实验准备**。阶段三延后。[浮生绘 v1.1.0 产品体验升级与前后端优化方案](./docs/design/%5B未开工%5D浮生绘v1.1.0产品体验升级与前后端优化方案.md) 为后续独立产品优化方案，**当前暂不处理、未授权开工**。
> **契约与方案前缀同步（铁律 10 必检）**：
> - [CONTEXT_AND_WORLDPACK_CONTRACT.md](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md) 已对齐 `DreamForge v1.0.0`（五项正式格式 1 与健康检查 `releaseVersion`/`formats`），**本轮无需更新**；
> - `docs/design/` 一级目录状态准确：`[正在进行]造梦工坊创作体系与原著Wiki规范建设方案.md`（阶段一 `1.1–1.9` 与阶段二 `2.1` 均 `[√]`，`2.2`/`2.3`/阶段三 `[ ]`）、`[未开工]浮生绘v1.1.0产品体验升级与前后端优化方案.md`（A–H 全 `[ ]`，暂搁置）、常驻契约无前缀；已完成方案均归入 `docs/design/archive/`。

---

## 1. 立即执行清单（Next Action · 阶段二 2.2）

> **推进顺序铁律**：先修工具（2.1 已完成）→ 再做对照实验（2.2）→ 再跑真实样章试点（2.3）→ 最后整书提取与旗舰重制（阶段三）。当前**不启动**真实样章试点、整书提取或 v1.1.0 方案。

- [√] **阶段二 2.1 · 离线 Wiki 参考原型 9 项缺陷修补与脱敏回归**（`canon-wiki-lib.ts` / `verify-canon-wiki.ts`；已补全 T1–T20，独立 hoisted 副本三项实测全绿）：
  1. `[√]` JSONL 行序依赖 → 三视角切片与渲染全面行序无关（T13）；
  2. `[√]` 偏序并行分支汇合后状态恢复 → 拓扑排序 + 极大元判定，覆盖实体状态、伏笔生命周期与角色认知（T14）；
  3. `[√]` 阶段 1 缺失 JSONL 与跨章/悬空引用漏检 → 补 `STAGE1_FILE_MISSING`、`STAGE1_CROSS_CHAPTER_REF`、嵌套越权、阶段 1 章内引用完整性及 `DISCLOSURE_ORDER_INVALID`（T15）；
  4. `[√]` `blind_test_freeze` 完整性漏检 → 必填 4 文件哈希、额外文件、非法路径与未知章节校验（T16）；
  5. `[√]` `derived_from_fact_ids` 循环/自引用/无原文依据 → `INFERENCE_CYCLE_ERROR` + 递归原文支撑校验 + `superseded_by` 环检测（T17）；
  6. `[√]` `effective_time` / `between` 区间倒置 → `INVALID_TIME_RANGE`（T18）；
  7. `[√]` `reader` 读者视角防剧透 → 结构字段与摘要文本双防剧透，引入可选 `reader_summary` / `reader_title` 与原文短引兜底（T11 修正 + T19）；
  8. `[√]` `trace-impact` 间接依赖漏检 → `derived_from` / `superseded_by` / `supersedes` BFS 传导与间接风险警告（T20）；
  9. `[√]` 夹具 `F-0006` 语义错配 → 修正为 `ENT-002` 老周南岛养伤，同步对齐 `F-0007`/`F-0009`（T20）。
- [√] **Codex 独立复核 4 项补修 + 统一可见性收口**（已完成并随 2.1 提交）：
  1. `[√]` `reader` 防剧透全口径：统一 `visibleFacts` / `visibleFactIds` 关联可见性判断（`superseded_by` 与 `epistemic_change.target_fact_id` 均按目标事实是否就绪可见判定）；无 `reader_summary`/`reader_title` 时一律以已披露短引兜底；主 `evidence_type` 仅由已披露证据推导；归纳待双支撑/上游齐备后曝光；补入 C01 数据契约（T19 无字段负例与关联归纳事实回归）；
  2. `[√]` 同章同证据行三条生命周期变更（at T1 / at T2 / unknown）六种排列完全一致，改用偏序极大元，绝不凭 ID 伪造先后（T13 六排列回归）；
  3. `[√]` 无有效支撑归纳拦截：全 oppose、1 support+1 oppose、同引文仅改 `evidence_id` 重复两次均报 `UNGROUNDED_INFERENCE`，同步 C01 支撑口径（T17）；
  4. `[√]` `trace-impact` 排除查询起点回环（`F-0003 → F-0008 → F-0003`），保留双向替代传导（T20）。
- [ ] **阶段二 2.2 · 逐级增量 A/B/C 实际样章实验准备与执行**（方向已批准）：
  - 原则：数据规范严谨、制作流程极简；继续用平台原生子代理（不开发自定义调度系统、不接引擎运行时）；每批 1–3 章、每 5–10 章合并仅作试点推荐参数；子代理模型遵循铁律 11（`deepseek-v4.1-flash`，不可用则报告用户）；
  - 实验设计：复用同一份基础提取成果依次冻结 A/B/C 快照减少模型随机差异；独立复核者先独立阅读原文形成候选防锚定；明确区分 A 组常规整合（不额外做反向查漏）与 B 组新增独立复核（避免与模板 B 重叠）；C 组加题材裁剪专题研究与针对性反证；严格区分人工独立参考基线与 AI 生成基线；严禁简单多数投票；
  - 产出落于 `.gitignore` 忽略目录 `data/tmp/canon-wiki/exp-2.2/`；统计 C01 §9.2 七项质量指标 + 新增有效知识、耗时、Token 消耗与人工干预量；4 常规章后对独立盲测章按“干净上下文 → 最小输入集 → 先冻结 `blind_test_freeze` 再核查”执行。
- [ ] **阶段二 2.3 · 真实样章试点与规范回填**（2.2 结论定型后执行）：统计 7 项指标并回填 [B02](./docs/guides/creation/原著改编类设定集创作方法论与范式指南.md) §8 与 [D02](./docs/guides/creation/长篇原著改编设定集创作实战指南.md) 实证段。
- [ ] **阶段三（延后，阶段二闭环后再启动）**：全书 Wiki → 审计修订旧版白皮书 → 独立新 ID 隔离重制旗舰世界包（含同历史多视角离线派生 + 同历史差值校验）→ 按 [C04](./docs/guides/creation/设定集质量验证与实测规范.md) 执行隔离真模型短程/长程实测 → 回填 D02 实测复盘 → 总控方案 `git mv` 为 `[已完成]` 归档至 `docs/design/archive/`。

- **待用户拍板（启动 2.2 前确认）**：
  1. 样章范围与原文路径（4 常规章 + 1 独立盲测章）；
  2. 人工独立参考基线来源（严禁与 AI 生成基线混淆）；
  3. 实验所用模型与子代理模型指定（遵循铁律 11）。

---

## 2. 关键决策、验证边界与避坑备忘

### 2A. 正式版 v1.0.0、验收副本与本地数据状态
- **发布号与五项格式号独立演进**：`package.json` 维护 `1.0.0`；SQLite 以 `application_id` + `user_version` 双守卫（Save `DFSV=1` / WorldPack `DFWP=1` / Canon `DFCA=1`）；JSON 交换文件严格核对 `format` + 整数版本（WorldPack `dreamforge.worldpack` v1 / Preset `dreamforge.preset` v1）。开发期旧文件与旧 WAL **严禁直接放回正式数据目录**，旧升级命令已退役。
- **本机资产迁移与备份**：离线转换已完成，原始文件、热备、校验清单及退役工具归档于 Git 忽略目录 `data/backups/pre-formal-v1-20270101-042200/`（3 世界包、1 考据库、4 归属存档、8 预设已验；另 3 份无主样本测试档仅归档）。
- **千轮基准库状态**：本机 `data/benchmarks/` 三份旧库仍为开发期 Schema 9，当前要求 `DFSV` + Schema 1；跑 `test:quick` / Phase 5 / R2 评测前须先运行 `pnpm run check:bench` 并隔离重建（注意 `bench:build` 会强制覆盖）。
- **独立 hoisted 验收副本（方式 C）**：主工程为唯一源码真源；本机 Agent 终端无法遍历 Windows `<SYMLINKD>`，故验收前单向同步本轮修改文件至 `data/tmp/df-test-hoist-20270101/`（已配置 `nodeLinker: hoisted`，保留其独立 `pnpm-workspace.yaml` 与 `node_modules/`，严禁覆盖或提交）。不修改主工程依赖布局与全局 pnpm 配置。
- **已验证与未覆盖边界**：
  - *已实测*：阶段二 2.1（含 Codex 复核补修与统一可见性）在独立 hoisted 副本 `data/tmp/df-test-hoist-20270101/` 跑绿三项——`pnpm run test:canon-wiki`（T1–T20 全部通过）、`pnpm run typecheck`（0 错误）、`pnpm run test:docs`（`75 份文档 · 1242 处相对链接 · 14 份指南 · 12 个技能`）；更名与正式版阶段独立副本 `verify:all`、工坊 CLI/MCP、插件专项与 Wiki 基础夹具此前均已通过。
  - *未覆盖*：真实主笔全量、千轮新库评测、Wiki 真实样章试点、2.2 A/B/C 对照实验与人工独立参考基线。

### 2B. 创作共识、引擎边界与盲测红线
- **创作核心原则**：创作动力（剧情/局势/角色）与未来开放程度独立；核心理念与三档规则分级（强制/条件性/推荐经验）见 [A01 总纲](./docs/guides/creation/造梦工坊设定集创作总纲与标准流程.md) 开篇与 §1.4；已确认可复用共识走 `dreamforge-creation-principles` 维护，工程避坑走 `st-card-lessons` 沉淀（不把临时建议/单作选择/盲测答案升格为硬规则）。
- **Wiki 执行方式原则**：知识规范（C01）与执行方式解耦；优先使用主 Agent/子代理组织阅读、复核与整合，用 Skill 指导工作、C01 定义数据契约、本地脚本负责确定性校验/切片/渲染、本地文件与 manifest 管进度与断点续作；不开发自研多 Agent 调度系统、模型 API 批处理系统，不引入第三方多 Agent 框架，不将 Wiki 制作接入引擎运行时。
- **开局与主角边界（v0.17+）**：`WorldPackOpening` 仅改 `initialLocation` / `initialWeather`；`protagonistName / protagonistMode / defaultProtagonistProfile` 属 WorldPack 级元数据。同一时期需直接切换不同主控时，离线维护「时期历史底稿 + 视角配置 → 派生多个完整独立 `Scenario` + 同历史差值校验」。
- **盲测绝对隔离**：仅向盲测执行者提供 C01 规范、模板 A 与目标章原文，先冻结 `manifest.blind_test_freeze` 哈希再对照；**严禁**让盲测执行者读取 `HANDOFF.md`、历史讨论记录、旧白皮书、审阅答案或 `data/tmp/canon-wiki/pilot-audit-notes.md`。
- **操作防坑**：真实存档测试一律用 `VACUUM INTO` 热备副本 + 隔离临时 `data/`；PowerShell 读写含 `[...]` 路径必须用 `-LiteralPath`；外层只读参考目录 `../参考资料/` 与 `../SillyTavern资源归档/` 严禁修改。
- **暂搁置事项**：[浮生绘 v1.1.0 产品体验升级与前后端优化方案](./docs/design/%5B未开工%5D浮生绘v1.1.0产品体验升级与前后端优化方案.md)（A–H 八批覆盖可靠性/术语/首页与开局/游玩/设置/创作/性能/前端拆分）与原著 Wiki 阶段二完全独立，**当前未授权开工，勿主动启动**。

---

## 3. 关键文件锚点（File Pointers）

| 用途 | 路径锚点 |
| :--- | :--- |
| 创作体系总入口（14 指南 + 12 技能） | `docs/guides/creation/造梦工坊设定集创作总纲与标准流程.md`（A01，开篇理念 + §1.4 三档分级 + §8 全景表） |
| 专项方法论（原创 / 改编 / 旧卡重制） | `docs/guides/creation/原创设定集创作方法论与范式指南.md`（B01）、`原著改编类设定集创作方法论与范式指南.md`（B02）、`已有角色卡与世界书重制方法论.md`（B03） |
| 四大操作规范（Wiki / 白皮书 / 资产 / 验收） | `docs/guides/creation/原著事实提取与结构化Wiki构建规范.md`（C01）、`世界观白皮书编写与审阅规范.md`（C02）、`创作工坊资产Schema与开发规范.md`（C03）、`设定集质量验证与实测规范.md`（C04） |
| 两大脱敏实战教材 | `docs/guides/creation/长篇自由推演设定集创作实战指南.md`（D01）、`长篇原著改编设定集创作实战指南.md`（D02） |
| 产品、迁移与扩展配套指南 | `docs/guides/product/`（产品手册、ST 迁移）、`docs/guides/extensions/`（UI 面板 SDK、应用插件） |
| 文档与测试脚本总索引 | `docs/README.md` |
| 活跃方案（主线 / 暂搁置） | `docs/design/[正在进行]造梦工坊创作体系与原著Wiki规范建设方案.md`、`docs/design/[未开工]浮生绘v1.1.0产品体验升级与前后端优化方案.md` |
| 引擎核心运行契约 | `docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md` |
| Wiki 离线参考原型（2.1 已修补） | `scripts/suites/canon-wiki-lib.ts`、`canon-wiki-cli.ts`、`verify-canon-wiki.ts` |
| 独立 hoisted 验收副本（`.gitignore`，勿提交） | `data/tmp/df-test-hoist-20270101/` |
| 文档校验与基准预检脚本 | `scripts/suites/verify-docs.ts`、`scripts/suites/check-benchmarks.ts` |
| 12 个项目级技能目录 | `.agents/skills/`（`dreamforge-{creation-director,creation-principles,canon-wiki,whitepaper,quality-verify,worldpack,preset-rules,st-migrate,extensions,audit,exec-spec}` + `st-card-lessons`） |
| 私人核验备忘（`.gitignore`，盲测禁读） | `data/tmp/canon-wiki/pilot-audit-notes.md` |
| 正式格式版本与 SQLite 双守卫 | `src/server/db/schema-version.ts`、`src/shared/asset-formats.ts`、`src/shared/version.ts` |

---

## 4. 里程碑压缩表（Done Summary）

| 提交 / 阶段 | 交付物 | 状态 |
| :--- | :--- | :---: |
| `325d981` 阶段一维护提交 | 单独提交阶段一 `1.9` 文档/技能改动、`st-card-lessons` 技能与 `[未开工]v1.1.0` 方案草稿 | ✅ |
| 阶段二 `2.1` Wiki 原型修补 | `canon-wiki-lib.ts` 9 项缺陷修补 + Codex 复核 4 项补修 + 统一 `visibleFacts`/`visibleFactIds` 关联可见性 + `verify-canon-wiki.ts` T1–T20；独立 hoisted 副本三项全绿 | ✅ 本轮提交 |
| `40e8497` 更名浮生绘 | 产品更名为浮生绘（Fusheng），换用新品牌头像图标与 64px 小图标，验证通过并推送 `origin/main` | ✅ |
| `6876e8e` v1.0.0 发布 | 正式版发布号与五项格式 1 解耦、SQLite 双标识守卫、指南按任务分层、文档校验与基准预检入库 | ✅ |
| `3af438b` Wiki 参考原型 | `canon-wiki-{lib,cli}.ts` 与 `verify-canon-wiki.ts`（T1–T12 基础路径通过，9 项缺陷已于 2.1 修补） | ✅ |
| `ed16d90` 创作体系 v1.0 | 14 份指南 + 10 个初期 Skills 经 GPT 两轮审阅封板提交（后经维护扩至 12 个 Skills） | ✅ |
| `5f2b7eb` v0.17.0 Scenario | 共享世界 + 独立 `Scenario` + 局部 `Opening`、`scenarioIds` 隔离、150 路由、26 项 Linter | ✅ |
| 旧版白皮书初稿 Artifact | 早期草稿（待阶段二 Wiki 核实后于阶段三回审修订） | ⏸ 暂缓 |

---

## 5. 新会话一键启动口令

> `接手会话：只读 AGENTS.md 与 HANDOFF.md；本阶段先不管 [未开工]v1.1.0 产品优化方案，聚焦创作体系阶段二 2.2（逐级增量 A/B/C 实际样章实验准备与执行），沿用独立 hoisted 验收副本 data/tmp/df-test-hoist-20270101/ 进行测试验收。`
