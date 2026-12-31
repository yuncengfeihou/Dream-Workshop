# HANDOFF（造梦工坊 · 当前会话交接面板）

> **更新时间**：2026-12-31 13:55 ｜ **当前版本**：`DreamForge v0.17.0`（SAVE 11 / WORLDPACK 7 / CANON 1 / PRESET 5 / JSON v6 / 150 路由）｜ **同步状态**：Git 基线 `5f2b7eb`；本地已完成并选择性提交 **DreamForge 创作体系 v1.0（14 份指南 + 10 个 Skills + 总控方案 + 索引）**（含 GPT 两轮交叉审阅全部修订闭环；`AGENTS.md`、`package.json`、3 个 Wiki 参考原型脚本、`CHATGPT会话交接文档.md` 未混入提交，保留工作区供阶段二处理）。
> **激活阶段**：**阶段一「DreamForge 创作体系 v1.0」已通过 GPT 复审并完成最终校订提交封板，等待用户决定下一阶段工作**。Wiki 内部工具修补、多 Agent 实验、真实小说试点与旗舰卡重制**全部延后**，待用户拍板后再启动。
> **契约与方案同步（铁律 10 必检）**：`CONTEXT_AND_WORLDPACK_CONTRACT.md` **无需更新**（零引擎与通用契约改动，与 `v0.17.0` 一致）；`docs/design/` 一级目录含 1 份 `[正在进行]` 方案（`[正在进行]造梦工坊创作体系与原著Wiki规范建设方案.md`，阶段一 `[√]` 定稿、阶段二 9 项延期缺陷已逐项 `[ ]` 登记）与常驻契约/`archive/`。

## 1. 立即执行清单（Next Action）
- [√] **阶段一 · DreamForge 创作体系 v1.0 文档与 Skills 最终定稿与封板提交**：
  - **开篇核心理念与自由度**：在 A01 开篇置顶两条核心创作理念与三个锚点问题（世界是什么样的 / 哪些未来已决定 / 哪些未来由玩家与世界共同决定），并在 §1.4 确立全体系唯一规则分级（强制规则 / 条件性要求 / 推荐经验），白皮书 20 项审阅与 S1–S7 压测均支持合理标注 `N/A`。
  - **统一虚构教学案例《风帆港纪事》**：跨 B02 / C01 / C02 / D02 统一章号（第 3 / 10 / 18 / 24 / 25 章）、三层次证据区分（文献记载事实 / 原著争议 / 白皮书裁决）与 `D-0001..D-0004` 编号；为第 24 章税关隶属关系分配独立事实 `F-0010` 并跨 C01/C02 对齐；D02 实战二严格区分原著双证冲突与白皮书 `D-0001` 裁决后的改编世界，实战三 `F-0005` 补齐追查行为证据（`EV-107` / `EV-108`）；修正 C01 模板 B 第 6 条反义笔误与实体消歧准确率分母（含归并与拆分，无决策标 `N/A`）。
  - **修正引擎字段与能力边界**：D02 与 Skills 修正 `openLoops(kind: "clue")`、`activationPolicy` 与 `directoryVisibility` 区分、`wp simulate` 补齐 `<worldPackId>`、`initialStateOverrides` 实测表述、`active_body` 改指 `modules` 自定义视角键；C04 明确拆分 `simulate` 直接证明项与开场白/词条/关系最终占位符展开须走预览或隔离建档核验；C02 §3.2 确立双轨标注唯一真源并明确纯原创/无原著旧卡重制无需虚构 `F-xxxx`/`U-xxxx`；区分 B01 四层问题归因与 C04 五类阶段回退路由。
  - **Wiki 规范彻底执行方式无关**：C01 正文移除对具体 CLI 的强制绑定并删除“覆盖全部负例”过度背书表述，现有脚本降级为可选参考附录；`dreamforge-creation-director` 明确四类来源前置成果表与 `N/A` 规则。
  - **文档与导航同步**：`docs/README.md` 顶部新增「创作体系快捷导航（DreamForge Creation System v1.0）」，选择性提交仅含 v1.0 创作体系相关文件。
- [ ] **阶段二 · 延后待办（等待用户拍板启动，本轮未动代码）**：
  1. 已有离线参考原型 9 项已确认缺陷复核修补（完整台账见总控方案 §三 2.1：行序依赖、偏序汇合、阶段 1 缺失与跨章漏检、盲测冻结完整性、循环推断、时间区间倒置、读者视角泄露、间接溯源漏检、`F-0006` 夹具语义错配）；
  2. 多 Agent 协作执行方式（逐章 + 专题 + 独立反证/语义审计）与单 Agent 对照实验设计；
  3. 真实样章试点（含干净上下文盲测冻结与 7 项指标统计，产物放 `data/tmp/canon-wiki/`）。
- [ ] **阶段三 · 延后待办**：全书 Wiki → 白皮书修订 → 独立新 ID 隔离重制旗舰世界包 → 隔离真模型实测 → 回填实战教材真实复盘 → 归档总控方案。
- **待用户拍板**：无阻塞项；请用户决定下一阶段工作（是否启动阶段二 Wiki 工具修补与试点，或转入其他任务）。

## 2. 关键决策、盲测隔离红线与避坑备忘

### 2A. 三阶段推进纪律与核心架构共识（详见总控方案）
- **三阶段顺序铁律**：先一次性完善创作规范/指南/教材/Skills → 再研究 Wiki 实现与执行方式 → 最后制卡并实测。禁止在文档体系定稿前穿插写代码、跑真实小说提取或重制角色卡。
- **双支柱与 SSOT**：DreamForge 运行时引擎与创作体系并重；14 份指南 + 10 个 Skills 按 `总纲 / 专项方法论 / 操作规范 / 实战教材 / Skills` 分工，概念可跨文提及，强制规则唯一权威定义。
- **三来源可组合 + 阶段 0 双轨解耦**：完全原创 / 原著改编 / 旧资产重制可组合汇合；`素材范围确定`（交阶段 1–2 产作品级公共 Wiki）与 `作品创作立项`（交阶段 3 产单次白皮书）互不污染。
- **跨题材通用性与三档分级**：A01 §1.4 统一区分强制规则 / 条件性要求 / 推荐经验；统一“玩家缺席时的世界自主运转测试”；白皮书 0–9 维度与 20 项审阅按题材裁剪并允许显式 `N/A`；`protagonistMode` 与原著角色身份正交，且属 WorldPack 级元数据（切 `Scenario` 不能自动替换整套固定主角档案）。
- **Wiki 执行方式无关**：语义理解由模型/人工负责，脚本负责精确校验；支持人工/单 Agent/多 Agent 并行与专题/反证/语义审计，严禁简单多数投票，一切回归原文证据；知识规范与具体脚本实现解耦。
- **离线溯源与零运行时侵入**：`F-xxxx ↔ D-xxxx ↔ 资产 ID` 存离线 `asset-trace-map.json`；运行时 `WorldPack` 100% 纯净。

### 2B. 盲测隔离红线与已验证工程边界
- **盲测防泄密规则**：本交接档已彻底清空具体原著核验结论与预期答案；真实作品核验备忘与人工参考素材存放于 `.gitignore` 忽略目录 `data/tmp/canon-wiki/pilot-audit-notes.md`，**盲测执行者严禁读取**。
- **两项前置源码核查真相（v0.17.0）**：① `WorldPackOpening`（`src/shared/types.ts:201-217`）仅含 `initialLocation? / initialWeather?`；`protagonistName / protagonistMode / defaultProtagonistProfile` 属 WorldPack 级元数据；② Pass 3 `nextOptions` 要求 5 项、解析宽容 `.slice(0, 6)`（`pass3-aftermath.ts:655,687-689,789,1227-1237`）。
- **已顺手修正的既有文档笔误**：B01 两处过时版本号（`WorldPack v5`、`v0.16`）；ST 迁移指南误写 `quote_block`（源码 `TextRuleDisplayComponent` 实际为 6 种语义组件 + `sandbox_html`）；产品手册附录 C 旧基线 `SAVE 10 / WORLDPACK 6`。
- **环境备忘**：PowerShell 操作含 `[...]` 路径必须用 `-LiteralPath`；外部只读原著目录严禁修改。

## 3. 关键文件锚点（File Pointers）
- `docs/guides/造梦工坊设定集创作总纲与标准流程.md` — 总纲（A01，含 §1.4 三档规则分级与第八章 14 份指南 + 10 个 Skills 全景导航）
- `docs/guides/原创设定集创作方法论与范式指南.md`、`docs/guides/原著改编类设定集创作方法论与范式指南.md`、`docs/guides/已有角色卡与世界书重制方法论.md` — 三大专项方法论（B01 / B02 / B03）
- `docs/guides/原著事实提取与结构化Wiki构建规范.md`、`docs/guides/世界观白皮书编写与审阅规范.md`、`docs/guides/创作工坊资产Schema与开发规范.md`、`docs/guides/设定集质量验证与实测规范.md` — 四大操作规范（C01 / C02 / C03 / C04）
- `docs/guides/长篇自由推演设定集创作实战指南.md`、`docs/guides/长篇原著改编设定集创作实战指南.md` — 两大脱敏实战教材（D01 / D02）
- `docs/guides/造梦工坊产品与创作手册.md`、`docs/guides/ST资产迁移与造梦工坊格式转换指南.md`、`docs/guides/自定义UI面板SDK开发指南.md`、`docs/guides/应用插件开发指南.md` — 4 份配套指南
- `.agents/skills/` — 10 个项目级 Skills（4 个创作 Skill + 3 个制作/迁移 Skill + 3 个扩展/工程 Skill）
- `docs/README.md` — 顶部含「创作体系快捷导航（DreamForge Creation System v1.0）」
- `docs/design/[正在进行]造梦工坊创作体系与原著Wiki规范建设方案.md` — 三阶段总控方案、SSOT 职责总账与阶段二 9 项延期缺陷台账
- `scripts/suites/canon-wiki-lib.ts`、`canon-wiki-cli.ts`、`verify-canon-wiki.ts` — 既有离线参考原型（阶段二前保持不动）
- `data/tmp/canon-wiki/pilot-audit-notes.md` — `.gitignore` 忽略目录下的核验备忘（**盲测执行者禁读**）
- `docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md` — 引擎核心硬契约

## 4. 里程碑压缩表（Done Summary）
| 阶段 | 交付物 | 状态 |
| :--- | :--- | :---: |
| 阶段一 · DreamForge 创作体系 v1.0 定稿 | 14 份指南 + 10 个 Skills + 总控/索引/交接同步 + GPT 审阅 18 项修订闭环 | ✅ 已定稿 |
| Batch 1/2 前期成果 | 总纲、原著改编方法论、Wiki 规范与离线原型脚本（保留成果，工具链延后修补） | ✅ |
| 第 3 步A · 白皮书初稿 | 旧版白皮书 Artifact（暂缓定稿，待后续 Wiki 审计修订） | ⏸ 暂缓 |
| 第 2 步 · v0.17.0 Scenario 架构 | 三层开局模型、`scenarioIds` 过滤、150 路由、JSON v6、26 项 Linter、T91–T105（`5f2b7eb`） | ✅ |
| 第 1 步 · 方法论与实战教材 | 原创方法论升级、脱敏对照实战教材、Skills 修订（`dcffc75`） | ✅ |

## 5. 新会话一键启动口令
> `接手会话：只读 AGENTS.md 与 HANDOFF.md；本会话优先由用户决定是否启动阶段二（Wiki 工具修补与真实样章试点）或开展其他任务，先不直接改正式资产`"
