# HANDOFF（浮生绘 · 跨会话交接面板）

> **更新时间**：2027-01-01 14:40 ｜ **当前发布基线**：`DreamForge v1.0.0`（产品名：**浮生绘 / Fusheng**；五项独立正式格式：`Save 1 / WorldPack 1 / Canon 1 / Preset 1 / JSON 1`；静态业务路由 `150` 条；`14` 份指南 + `12` 个项目技能）
> **Git 与工作区实况**：`HEAD` = `40e8497`（`main` 与 `origin/main` 同步，已推送 `ed16d90` 创作体系 v1.0、`3af438b` Wiki 参考原型、`6876e8e` v1.0.0 正式格式发布、`40e8497` 更名浮生绘与新图标）。**工作区仍有未提交变动**：`AGENTS.md`、`HANDOFF.md`、`docs/README.md`、`docs/guides/creation/造梦工坊设定集创作总纲与标准流程.md`、`造梦工坊及小说改编角色卡开发经验文档.md`，以及未跟踪的 `.agents/skills/st-card-lessons/` 与 `docs/design/[未开工]浮生绘v1.1.0产品体验升级与前后端优化方案.md`。
> **激活阶段**：主线为[创作体系与原著 Wiki 规范建设方案](./docs/design/%5B正在进行%5D造梦工坊创作体系与原著Wiki规范建设方案.md) **阶段二「原著 Wiki 参考原型修补、多 Agent 执行方式研究与真实样章试点」**（阶段一及维护项 `1.9` 已 `[√]`，阶段二/三待用户拍板启动）。[浮生绘 v1.1.0 产品体验升级与前后端优化方案](./docs/design/%5B未开工%5D浮生绘v1.1.0产品体验升级与前后端优化方案.md) 为后续独立产品优化方案，**当前暂不处理、未授权开工**。
> **契约与方案前缀同步（铁律 10 必检）**：
> - [CONTEXT_AND_WORLDPACK_CONTRACT.md](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md) 已对齐 `DreamForge v1.0.0`（五项正式格式 1 与健康检查 `releaseVersion`/`formats`），**本轮无需更新**；
> - `docs/design/` 一级目录状态准确：`[正在进行]造梦工坊创作体系与原著Wiki规范建设方案.md`（阶段一 1.1–1.9 `[√]`、阶段二/三 `[ ]`）、`[未开工]浮生绘v1.1.0产品体验升级与前后端优化方案.md`（A–H 全 `[ ]`，暂搁置）、常驻契约无前缀；已完成方案均归入 `docs/design/archive/`。

---

## 1. 立即执行清单（Next Action · 阶段二主线）

> **推进顺序铁律**：**先修工具 → 再做对照实验 → 再跑真实样章试点 → 最后整书提取与旗舰重制**，避免工具缺陷污染实验结论。当前**不启动**整书提取，也**不启动** v1.1.0 方案。

- [ ] **前置检查 · 恢复本机 `tsx` 依赖并确认待提交文件**：
  - 本机实测 `node_modules/tsx/dist/cli.mjs` 缺失，导致 `pnpm run test:docs` 暂报 `MODULE_NOT_FOUND`（`Node v26.8.2` 下直接 `node scripts/suites/verify-docs.ts` 可跑通）。阶段二跑 `test:canon-wiki` / `typecheck` 前先执行 `pnpm install` 恢复 `tsx`；
  - 确认是否先将工作区既有未提交的文档/技能变动（含 `st-card-lessons`、`AGENTS.md`、`HANDOFF.md`、`[未开工]v1.1.0方案` 等）单独提交。
- [ ] **阶段二 2.1 · 逐项复现并修补离线 Wiki 参考原型 9 项已知缺陷**（文件：`scripts/suites/canon-wiki-lib.ts`、`canon-wiki-cli.ts`、`verify-canon-wiki.ts`；每项补齐对应脱敏负例断言，跑绿 `pnpm run test:canon-wiki` 与 `pnpm run typecheck`）：
  1. JSONL 文件排列顺序影响历史切片还原结果（行序依赖）；
  2. 偏序时间线并行分支汇合后的状态恢复错误；
  3. 阶段 1 缺失 JSONL 文件及跨章悬空/越界引用漏检；
  4. 盲测冻结（`blind_test_freeze`）完整性漏检；
  5. 跨证据归纳 `derived_from_fact_ids` 未拦截无原文依据的循环/自引用推断；
  6. 生效时间区间 `effective_time`（`valid_from` 晚于 `valid_until`）倒置未拦截；
  7. `reader` 读者视角历史切片部分场景泄露未来信息；
  8. `trace-impact` 漏检经由派生/替代关系传导的间接依赖条目；
  9. `verify-canon-wiki.ts` 夹具 `F-0006`（“陆衡在南岛追踪线索”）引文与语义错配。
- [ ] **阶段二 2.2 · 设计并决策 Wiki 制作执行方式对照实验**：
  - 在相同样章、相同人工独立参考基线与 [C01 规范](./docs/guides/creation/原著事实提取与结构化Wiki构建规范.md) §9.2 七项指标下，对比：**A 组**（单 Agent 逐章 + 脚本验真 + 统一复核）、**B 组**（双独立 Agent 同章交叉查漏 + 统一复核）、**C 组**（多 Agent：横向逐章提取 + 纵向专题研究 + 独立查漏/反证/语义审计 + 高能力整合 + 确定性脚本校验）；
  - 重点比较重要事实召回率、真实引文支撑错误结论率、层级/认知准确度、新增有效知识比例与复核工作量；**严禁简单多数投票**，一切回归原文证据。
- [ ] **阶段二 2.3 · 真实样章试点与规范回填**：
  - 产物统一落于 `.gitignore` 忽略目录 `data/tmp/canon-wiki/`（严禁提交入仓）；
  - 推荐 4 常规章 + 1 独立盲测章（先完成 `manifest.blind_test_freeze` SHA-256 哈希固化冻结，再与人工参考基线交叉核查）；
  - 统计 7 项指标（含精确分子/分母定义）并回填 [B02](./docs/guides/creation/原著改编类设定集创作方法论与范式指南.md) §8 与 [D02](./docs/guides/creation/长篇原著改编设定集创作实战指南.md) 实证段。
- [ ] **阶段三（延后，阶段二闭环后再启动）**：全书 Wiki → 审计修订旧版白皮书 → 独立新 ID 隔离重制旗舰世界包（含同历史多视角离线派生 + 同历史差值校验）→ 按 [C04](./docs/guides/creation/设定集质量验证与实测规范.md) 执行隔离真模型短程/长程实测 → 回填 D02 实测复盘 → 总控方案 `git mv` 为 `[已完成]` 归档至 `docs/design/archive/`。

- **待用户拍板（开工前确认）**：
  1. 下一会话是否直接启动 **阶段二 2.1（修复 `tsx` 依赖并逐项修补 9 项 Wiki 原型缺陷 + 补负例回归）**？（推荐：是）
  2. 2.2 对照实验是否按 A/B/C 三组执行，以及具体样章范围与所用模型？
  3. 工作区当前未提交的文档/技能变动是否需要先单独提交？

---

## 2. 关键决策、验证边界与避坑备忘

### 2A. 正式版 v1.0.0 与本地数据状态
- **发布号与五项格式号独立演进**：`package.json` 维护 `1.0.0`；SQLite 以 `application_id` + `user_version` 双守卫（Save `DFSV=1` / WorldPack `DFWP=1` / Canon `DFCA=1`）；JSON 交换文件严格核对 `format` + 整数版本（WorldPack `dreamforge.worldpack` v1 / Preset `dreamforge.preset` v1）。开发期旧文件与旧 WAL **严禁直接放回正式数据目录**，旧升级命令已退役。
- **本机资产迁移与备份**：离线转换已完成，原始文件、热备、校验清单及退役工具归档于 Git 忽略目录 `data/backups/pre-formal-v1-20270101-042200/`（3 世界包、1 考据库、4 归属存档、8 预设已验；另 3 份无主样本测试档仅归档）。
- **千轮基准库状态**：本机 `data/benchmarks/` 三份旧库仍为开发期 Schema 9，当前要求 `DFSV` + Schema 1；跑 `test:quick` / Phase 5 / R2 评测前须先运行 `pnpm run check:bench` 并隔离重建（注意 `bench:build` 会强制覆盖）。
- **已验证与未覆盖边界**：
  - *已实测*：更名与正式版发布阶段的独立副本 `verify:all`（含 T1–T105、Phase 3/4、PL-01–25）、工坊 CLI/MCP、插件清单与专项、Wiki T1–T12 夹具、Chrome 深浅色/手机宽度/模拟锁屏目检均通过；Phase 2 前五项通过（Jev 缺密钥走 FTS 回退）；构建重启后 `GET /api/health` 返回 200 及五项格式 1；本轮文档校验 `node scripts/suites/verify-docs.ts` 通过（`75 份文档 · 1244 处相对链接 · 14 份指南 · 12 个技能`）。
  - *未覆盖*：真实主笔全量、千轮新库评测、Wiki 真实样章试点与多 Agent 对照实验；本机 `tsx` 缺失待 `pnpm install` 恢复。

### 2B. 创作共识、引擎边界与盲测红线
- **创作核心原则**：创作动力（剧情/局势/角色）与未来开放程度独立；核心理念与三档规则分级（强制/条件性/推荐经验）见 [A01 总纲](./docs/guides/creation/造梦工坊设定集创作总纲与标准流程.md) 开篇与 §1.4；已确认可复用共识走 `dreamforge-creation-principles` 维护，工程避坑走 `st-card-lessons` 沉淀（不把临时建议/单作选择/盲测答案升格为硬规则）。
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
| Wiki 离线参考原型（阶段二 2.1 目标） | `scripts/suites/canon-wiki-lib.ts`、`canon-wiki-cli.ts`、`verify-canon-wiki.ts` |
| 文档校验与基准预检脚本 | `scripts/suites/verify-docs.ts`、`scripts/suites/check-benchmarks.ts` |
| 12 个项目级技能目录 | `.agents/skills/`（`dreamforge-{creation-director,creation-principles,canon-wiki,whitepaper,quality-verify,worldpack,preset-rules,st-migrate,extensions,audit,exec-spec}` + `st-card-lessons`） |
| 私人核验备忘（`.gitignore`，盲测禁读） | `data/tmp/canon-wiki/pilot-audit-notes.md` |
| 正式格式版本与 SQLite 双守卫 | `src/server/db/schema-version.ts`、`src/shared/asset-formats.ts`、`src/shared/version.ts` |

---

## 4. 里程碑压缩表（Done Summary）

| 提交 / 阶段 | 交付物 | 状态 |
| :--- | :--- | :---: |
| `40e8497` 更名浮生绘 | 产品更名为浮生绘（Fusheng），换用新品牌头像图标与 64px 小图标，验证通过并推送 `origin/main` | ✅ |
| `6876e8e` v1.0.0 发布 | 正式版发布号与五项格式 1 解耦、SQLite 双标识守卫、指南按任务分层、文档校验与基准预检入库 | ✅ |
| `3af438b` Wiki 参考原型 | `canon-wiki-{lib,cli}.ts` 与 `verify-canon-wiki.ts`（T1–T12 基础路径通过，9 项缺陷待阶段二修补） | ✅ |
| `ed16d90` 创作体系 v1.0 | 14 份指南 + 10 个初期 Skills 经 GPT 两轮审阅封板提交（后经维护扩至 12 个 Skills） | ✅ |
| `5f2b7eb` v0.17.0 Scenario | 共享世界 + 独立 `Scenario` + 局部 `Opening`、`scenarioIds` 隔离、150 路由、26 项 Linter | ✅ |
| 阶段一后续维护 `1.9` | 补充 `dreamforge-creation-principles`、`st-card-lessons` 与创作共识回填，落盘 `[未开工]v1.1.0方案`（未提交） | 🟡 本地待提交 |
| 旧版白皮书初稿 Artifact | 早期草稿（待阶段二 Wiki 核实后于阶段三回审修订） | ⏸ 暂缓 |

---

## 5. 新会话一键启动口令

> `接手会话：只读 AGENTS.md 与 HANDOFF.md；本阶段先不管 [未开工]v1.1.0 产品优化方案，聚焦创作体系阶段二（原著 Wiki 参考原型 9 项缺陷修补与多 Agent 对照实验设计）。先向我简短确认 HANDOFF §1 的 3 个待拍板项，再开始修复 tsx 依赖和推进 2.1`
