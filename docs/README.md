# 造梦工坊（DreamForge）文档与测试索引

> **引擎版本**：`DreamForge v0.9.0`（`SAVE_SCHEMA_VERSION = 8` / `WORLDPACK_SCHEMA_VERSION = 2` / `CANON_SCHEMA_VERSION = 1` / `PRESET_SCHEMA_VERSION = 3`，服务端口 `127.0.0.1:3789`）  
> **当前状态**：**`DreamForge v0.9.0` 全站缺陷修复（FIX-1–FIX-5）与世界包工坊减负升级（WP-1–WP-5）均已全量落地验收**——在 v0.9.0 全 XML 协议、场记流控、`PresetDocument v3` 与 22 项 Linter 基础上，世界包工坊已完成三色触发灯、人物关系双栏/SVG 星图、作品配置四卡与隐形上下文补全、初始状态编辑、机制扩展白话分层、体检一键定位、试演台能力自适应与 JSON 快捷导出；`T1–T44`、生命周期/回滚套件与桌面/移动端浏览器验收全绿，正式服务已重启，`/api/health` 返回 `v0.9.0` HTTP 200。
> **工程边界**：所有本地测试与基准脚本遵循 [AGENTS.md](../AGENTS.md)，严禁修改外层只读参考目录 `../参考资料/` 与历史归档 `../SillyTavern资源归档/`。

---

## 一、文档目录结构

```text
造梦工坊/
├── ARCHITECTURE.md                              # 核心 6 层上下文架构与五层解耦蓝图
├── 造梦工坊及小说改编角色卡开发经验文档.md         # 造梦工坊与小说改编卡避坑、调优与实战主库
└── docs/
    ├── README.md                                # [本文件] 文档与测试脚本总索引
    ├── guides/
    │   ├── ST资产迁移与造梦工坊格式转换指南.md   # ST 世界书/预设/MVU 转 WorldPack/Preset 指南
    │   └── 自定义UI面板SDK开发指南.md             # v0.8 沙盒微件 SDK：emitStateEvents / stageTurnPayload / action_popover / countDelta
    ├── design/
    │   ├── CONTEXT_AND_WORLDPACK_CONTRACT.md # 【核心契约】造梦工坊上下文生命周期 6 条数学不变量、状态转换矩阵与 WorldPack 正交契约（含修改前五问）
    │   ├── 造梦工坊v0.4改造实施路线图.md       # 【定稿·历史主路线图】v0.4 Phase 1–5 改造蓝图与阶段验收清单
    │   ├── 上下文与记忆架构优化方案与反过度设计审计.md # v0.4.3 方案拍板与 YAGNI 拒做清单
    │   ├── 造梦工坊v0.4.4全栈缺陷修复与体验升级精确方案.md # 【定稿·全部 [√]】v0.4.4 分批次全栈修复、性能分页、XML 上下文、书架氛围与 6C 外置大脑精确方案
    │   ├── 造梦工坊v0.4.5体验打磨与思维链全链路方案.md # 【定稿·全部 [√]】v0.4.5 Schema v5、ThinkingBlock、外置大脑简约化、移动端 Bottom Sheet、滚动模式与第 0 回切开场白
    │   ├── 造梦工坊v0.4.8全量审查缺陷修复精确方案.md # 【定稿·全部 [√]】基于 v0.4.7 统一审查终稿的零破档分批修复精确方案（Batch A1–A5、B1–B4、C1–C6、D1 共 16 项实修 + 4 项 YAGNI 拒做）
    │   ├── 造梦工坊v0.4.9复审缺陷精确修复方案.md     # 【定稿·全部 [√]】整合 v0.4.8 复审与源码交叉复核结论（R1–R5 零破档修复 + 过度审查驳回清单 + T1 扩展与 T12–T14 回归）
    │   ├── 造梦工坊v0.5线性时间线与回合聚合重构方案.md # 【定稿·v0.5.0】线性时间线 Schema v6、回合聚合级联、物理回滚/覆盖重续/独立分叉、SaveMutationCoordinator 与 UI State 入库方案
    │   ├── 造梦工坊v0.6上下文生命周期原子化工程加固方案.md # 【定稿·全部 [√]】v0.6.0 原子化工程加固蓝图（Schema v7 / SaveLifecycleService / 唯一实体准入渲染核 / 前端单调状态机 / H-1–H-12 对抗门禁）
    │   ├── 上下文状态记忆语义盲区讨论与最小改造方案.md # 【讨论稿·已被 v0.7 统一方案吸收修正】EpistemicFacts/OpenLoops 语义盲区、召回前 Agent 过度设计讨论与 Phase 0 0ms 相关性面方案
    │   ├── 造梦工坊v0.7统一世界引擎与状态记忆演进方案.md # 【三审定稿 v0.7-rev4 · Batch A–D 与复审收口全部完成】7 项能力插拔 + 动态实体/野生 NPC 大区隔离 + memory_l1.region + 动态 rule 展开 + layer=0/1 核销分界 + 无限流边界 + Batch A–D 路线图
    │   ├── 造梦工坊v0.8创作扩展接口与确定性结算演进方案.md # 【v0.8-lite · 已落地验收 · 浏览器与真模型验收见第十一节】彻底砍掉内置骰子/onResolveEffects/伪 FTS，并移除旧微件模板 `widget-templates.ts` 与历史导入器 `import-jiangdaren.ts / jiangdaren-decomposed.ts`（保留通用开局样板 `worldpack-templates.ts`）；聚焦三块独立轻量体验升级：Batch 8A 自定义 UI 面板 SDK 底座 + 清理历史包袱 + SDK 开发文档、Batch 8C 纯确定性规则试演台（`/simulate` 取代 `/directory-preview` 并同步迁移 `verify-phase3`）、Batch 8B-lite（可选：仅单点 `layer=0` 的 `onFireEffects`）
    │   ├── 造梦工坊UI布局与创作工坊信息架构改造方案.md # 【全部 [√] · 已验收】聊天顶栏专属化与悬浮胶囊收编、移动端混合导航、聊天主战场减负、创作工坊两行壳 5+2 无套娃重组、作品外观合流、系统设置主次折叠与 BUG-1~BUG-5 根治
    │   ├── 造梦工坊v0.9上下文协议净化、场记流控与三段式写作预设优化方案.md # 【全部 [√] · 已验收 · 零 SQLite Schema 变更】Batch 9A（去【】全 XML 化与透视镜保真）、Batch 9B（场记结算期禁发不禁写、刷新自愈、重续精准等待与导演纸条速填芯片）、Batch 9C（PresetDocument v3 仅留字数硬规格、删 layer/cotMode 与 st-importer、三段注入位、{{thinking_checklist}} 聚合、底层流式思考分流、跨预设缝合与原生 JSON 导入导出）、Batch 9D（预设工坊二级分组折叠、单选全关、缝合弹窗与 5 格三明治拓扑预览）
    │   ├── 造梦工坊世界包工坊减负、隐形上下文补全与交互升级方案.md # 【全部 [√] · 已验收 · 零 Schema 变更】Batch WP-1~WP-5：三色触发灯（蓝/紫/绿）与按能力隐藏无关项、双栏人物索引+纯 SVG 1-hop 关系星图、补齐隐形注入上下文（主角/同伴底稿、systemRules、开局初始状态与改名联动同步等）、移除与全局冲突的字体/明暗/大块皮肤、护栏卡降级并拆出可编辑显式技能、机制页全面去黑话与分层递进、体检一键跳转及清空不落盘 Bug 修复
    │   └── 造梦工坊全站缺陷修复精确方案（创作工坊、正则预设与上下文生命周期）.md # 【全部 [√] · 已全量实施并验收 · 零 Schema 变更】Batch FIX-1~FIX-5：17 项 P1 与 17 项 P2 全栈精准修复（auto_channel 统一门控与 /simulate 对齐、常驻卡别名透传、worldEntityChecks 排覆灭、短回合 repair 非空 502、Copilot 清洗与竞态守卫、SSE 断流校准、内嵌微件自闭合与命名捕获组防崩溃、流式控制标签边界、预设 v3 篇幅覆盖与单选互斥、世界包可空清空与导入安全、promote-entity 完整保留等）+ T39–T44 回归门禁
    └── reports/
        ├── v0.9.0上下文协议净化、场记流控与三段式写作预设验收报告.md # 【v0.9.0 主报告】Batch 9A–9D/9V 验收（9 项离线门禁含 T35–T38 + 隔离桌面/移动端 E2E + 隔离 step-5 真模型双轨冒烟与分级清单）
        ├── v0.8.0UI布局与创作工坊改造验收报告.md # 【v0.8.0 UI 改造主报告】Batch UI-1/2/3 与 BUG-1~BUG-5 验收（自动化门禁 + 隔离实机浏览器 46/46 E2E + 视觉截图目检）
        ├── v0.8.0创作扩展接口与确定性结算验收报告.md # 【v0.8.0 主报告】浏览器实机 + step-5 真模型回合冒烟，覆盖 8A / 8C / 8B-lite 剩余验收项
        ├── v0.6.0上下文生命周期原子化工程加固验收报告.md # 【v0.6.0 主报告】全量离线/千轮/真模型/实机浏览器 E2E 验收（含 H-1–H-12 对抗结果与已实测/未覆盖清单）
        ├── v0.5.0上下文生命周期二次复测与门禁盲区审查报告.md # 【v0.5.0 二次复测】turbo↔deep 模式切换、L2/回滚链路、P2-1 deep trigger 硬门控绕过、P2-2 头回合 user_edit 反序与门禁盲区审计（只读，未改源码）
        ├── v0.4.8源码复审与聊天上下文生命周期专项报告.md # 【v0.4.8 复审主报告】主笔链路无系统性污染；P2-1 复活墓碑孤岛、P2-2 非头重抽并发、P3-1~P3-6 边界项与回卷/删除语义核验
        ├── v0.4.7全量源码审查与聊天上下文生命周期统一审查报告.md # 【v0.4.7 唯一主报告】合并初版 33 项审查 → 13 项执行文档 → 最终复核 + 第二意见独立复核；以第二意见结论为准
        ├── v0.4.5体验打磨与思维链验收报告.md     # 【主报告】v0.4.5 Batch 7 全量离线回归与桌面/移动端实机浏览器验收
        ├── v0.4.4全栈修复与体验升级阶段验收报告.md # 【历史主报告】v0.4.4 Batch 1–6C 验收 + 千轮分页/XML A-B/书架与视觉氛围/外置大脑与体验补强实测
        ├── v0.4.3记忆架构升级与改造前后完整测试报告.md # 【历史主报告】v0.4.3 全量验收 + v0.4.2→v0.4.3 前后对比
        └── Phase5首轮压测报告与二轮记忆架构升维方案.md # 【历史基线】v0.4.2 Phase 5 首/二轮消融基线
```

---

## 二、测试与压测命令速查（`cd 造梦工坊` 后执行）

### 1. 日常研发与快速回归

| 命令 | 脚本路径 | 耗时与消耗 | 用途 |
| :--- | :--- | :---: | :--- |
| `pnpm run typecheck` | — | ~2s / 无 API | 全量 TS 类型检查（覆盖 `src/` 与 `scripts/`） |
| `pnpm run build` | — | ~4s / 无 API | Vite 前端打包 + TS 校验 |
| `pnpm run test:quick` | `scripts/suites/*` | ~45s / 无主笔费 | **推荐日常门禁**：H-1–H-12 加固对抗 + v2 记忆回归 + Phase 3 CRUD + Phase 4 沙盒/ST 零污染 + Phase 5 千轮检索与 0 硬编码（Phase 5 需先 `pnpm run bench:build` 重建基准库） |
| `pnpm run test:lifecycle` | [verify-lifecycle-hardening.ts](../scripts/suites/verify-lifecycle-hardening.ts) | ~15s / 无模型费 | **v0.6.0 生命周期加固对抗套件 H-1–H-12**：HTTP 并发锁/分叉/回滚、受保护槽防 `setValue`、7 入口统一准入、Deep Cast 同步、`domain_events.layer`、L2 非空与 abort 截断、Turn-0 切开篇全清、前端单调 reducer 与无损单飞 `uiState` |
| `pnpm run test:v2` | [verify-memory-v2.ts](../scripts/suites/verify-memory-v2.ts) | ~5s / 无模型费 | 当前 Schema v8 守卫、`#1–#9`、隐患 `A–E`、Batch 6A/6B/6C + Batch 7 + v0.4.7 审查修复 + 互斥锁 **19/19** |
| `pnpm run test:rollback` | [verify-timeline-rollback.ts](../scripts/suites/verify-timeline-rollback.ts) | ~5s / 无模型费 | **v0.5.0 线性时间线与回滚对抗套件 R-T1–R-T9**（50 切点全表清零与前缀等价、1200 轮深链单句级联、重续零未来泄露、中止/失败/冲突无损、迟到 Pass 3/UI CAS/`SaveBusyError`、`VACUUM INTO` 物理分叉隔离、L2 防重/Abort/人工记忆锁、切开篇清 Copilot、Copilot Abort+Await 与状态清理） |
| `pnpm run test:lifecycle-live` | [verify-live-context-lifecycle.ts](../scripts/suites/verify-live-context-lifecycle.ts) | ~6m / 真实模型 | **v0.5.0 真模型上下文生命周期全链路（Live A–E）**：实跑 T1–T3 金丝雀→物理分叉推进→`deep` 重续零旧档/快照泄露→物理回滚状态等价+真 Copilot 零未来泄露+重开推进；加 `-- --with-http` 并发测 `127.0.0.1:3789` HTTP 400/409 `SAVE_BUSY`/`REVISION_CONFLICT` 与切开篇清理 |
| `pnpm run test:invariants` | [verify-invariants.ts](../scripts/suites/verify-invariants.ts) | ~5s / 无主笔费 | **核心契约对抗测试 T1–T44**（v0.8 新增 T32–T34；v0.9 新增 T35–T38；全站缺陷修复新增 T39–T44：覆盖 `auto_channel`/Copilot 竞态与清洗/短回合 `repair`/小池与软删 FTS/内嵌微件自闭合与命名捕获组/流式控制标签边界/预设 v3 覆盖/世界包清空与导入安全/22 项 Linter） |
| `pnpm run test:batch-d` | [verify-batch-d.ts](../scripts/suites/verify-batch-d.ts) | ~4s / 无模型费 | **v0.7 Batch D 全栈体验闭环验收**：5 套开局模板创建与 0 error/warn 体检、确定性 `state-events` 微调与模块休眠/指令核销、实体/NPC 固化升格与 409 重名防线/显式 `merge`、`POST /api/worldpacks/:id/lint` 无副作用草稿预检 |
| `pnpm run lint:worldpack` | [lint-worldpacks.ts](../scripts/suites/lint-worldpacks.ts) | ~1s / 无 API | WorldPack **22 项**静态契约体检门禁（原有 8 项 + Batch C 新增 10 项 + v0.8 新增 3 项 `EFFECT_*` + FIX-1.1 新增 1 项 `UNREACHABLE_AUTO_ENTITY`；含能力配置矛盾、悬空指标/模块/指令、`always` 易变条件 error、`DIRECTIVE_CYCLE` DFS 检环；`error=0` 方可通过） |

### 2. 分阶段全量套件（含真实 LLM 主笔/场记调用）

| 命令 | 脚本路径 | 覆盖范围 |
| :--- | :--- | :--- |
| `pnpm run test:phase1` | [verify-phase1.ts](../scripts/suites/verify-phase1.ts) | P1.0–P1.5（`4→8`/`6→12` 分区、别名归一化、乐观锁、L2 归档、21 轮实跑 + 润色重场记；可加 `-- --skip-live-writer` 跳过主笔） |
| `pnpm run test:phase2` | [verify-phase2.ts](../scripts/suites/verify-phase2.ts) | WorldPack v3、32 核心文件 0 硬编码、NarrativeProfile v2、三作用域规则、RouterProvider、纯原创科幻卡实跑 |
| `pnpm run test:phase3` | [verify-phase3.ts](../scripts/suites/verify-phase3.ts) | 64 文件 0 硬编码、4 套主题皮肤切换、全套 REST CRUD、模型连通体检端点 |
| `pnpm run test:phase4` | [verify-phase4.ts](../scripts/suites/verify-phase4.ts) | 64 文件 0 硬编码、iframe 沙盒审计、SDK 编译、DAG 投影、ST 原有资产零污染 |
| `pnpm run test:phase5` | [verify-phase5.ts](../scripts/suites/verify-phase5.ts) | 64 文件 0 硬编码 + `tiered_auto/adaptive` + 1000 轮三线高潮/隐喻/10 负例 + 千轮真主笔校准（可加 `-- --skip-live-writer`） |
| `pnpm run playtest` | [smoke-playtest.ts](../scripts/suites/smoke-playtest.ts) | 5 轮端到端极速实机冒烟测试 |

### 3. AI 源码上下文导出

- [ ] **命令**：`pnpm run export:ai`，脚本 [export-source-for-ai.ts](../scripts/suites/export-source-for-ai.ts)，无 API 调用。
- [ ] **默认范围**：`src/` 运行时源码（不含 `src/server/importers/`）、构建配置、`.env.example`、工程总纲/架构/交接/文档索引、核心契约文档及导出脚本本身。
- [ ] **可选范围**：`--with-tests` 附加回归测试；`--with-importers` 附加作品专用导入器；`--all-docs` 附加全部历史设计/验收文档；`--output <路径>` 自定义输出。
- [ ] **安全边界**：永不读取 `.env`、运行设置、存档、数据库、日志、依赖、构建产物与基准数据；默认输出 `data/ai-context/dreamforge-source.txt`，已加入 `.gitignore`。

### 4. 千轮基准建库与深度压测（`scripts/benchmarks/`）

| 命令 | 脚本路径 | 用途 |
| :--- | :--- | :--- |
| `pnpm run bench:build` | `build-p5-datasets.ts` + `build-p5-r2-dataset.ts` | `--force` 重建三份 1,000 轮基准 SQLite（使用当前 `SaveStore` Schema v8，含 4096 维真实向量） |
| `pnpm run bench:exams` | [eval-p5-r2-writer-exams.ts](../scripts/benchmarks/eval-p5-r2-writer-exams.ts) | 200/500/999 轮 `6→12` Token 曲线 + 3 场千轮真主笔大考（输出 `p5-r2-writer-exams-latest.json`） |
| `pnpm run bench:r2` | [eval-p5-r2-matrix.ts](../scripts/benchmarks/eval-p5-r2-matrix.ts) | 48 题 8 维度单并发纯净消融矩阵（Exp 1–4；可加 `-- --skip-step5`） |

> **2026-11-30**：`bench:xml-ab` 已按用户拍板整体移除（脚本、`package.json` 入口与两份基线 JSON 一并删除）——粗粒度 XML 标签实测总开销仅数百 token（200/500/999 轮 +134/+348/+677 tok），0.5% 相对阈值门禁收益过低且造成 999 轮卡线误报；XML 标签结构断言仍由 `test:v2` 覆盖，历史实测数据保留在 [v0.4.4 验收报告](./reports/v0.4.4全栈修复与体验升级阶段验收报告.md)。

---

## 三、基准数据库与原始 JSON 归档清单（`data/benchmarks/`）

- **1,000 轮 SQLite 基准库**：历史 v2 归档已清理；需要重建当前 Schema v8 千轮基准库时执行 `pnpm run bench:build --force`（需本机配置可读小说原文目录）。
- **原始 JSON 评测存档**：
  - [p5-r2-writer-exams.v042-spark.json](../data/benchmarks/p5-r2-writer-exams.v042-spark.json)（v0.4.2 `spark-x2.6` 三场大考基线）
  - [p5-r2-writer-exams.v043-step5.json](../data/benchmarks/p5-r2-writer-exams.v043-step5.json) ｜ [p5-r2-writer-exams-latest.json](../data/benchmarks/p5-r2-writer-exams-latest.json)（v0.4.3 基线 vs v0.4.4 `step-5` 三场大考实测）
  - [p5-r2-final-prod48-report.json](../data/benchmarks/p5-r2-final-prod48-report.json) ｜ [p5-r2-eval-report.json](../data/benchmarks/p5-r2-eval-report.json) ｜ [p5-retrieval-matrix-report.json](../data/benchmarks/p5-retrieval-matrix-report.json)

---

## 四、v0.4.8 收尾状态（2026-11-28 契约工程化 + 全量缺陷修复验收）

- **契约与防线落地**：沉淀 [CONTEXT_AND_WORLDPACK_CONTRACT.md](./design/CONTEXT_AND_WORLDPACK_CONTRACT.md)（6 条数学不变量、8 态转换矩阵与 WorldPack 正交契约）并在根目录 `AGENTS.md` 确立 Rule 10 改动前门禁；落地通用 [worldpack-linter.ts](../src/shared/worldpack-linter.ts)（8 条契约规则）及 `GET /api/worldpacks/:id/lint` 端点。
- **方案进度**：[v0.4.8 全量审查缺陷修复精确方案](./design/造梦工坊v0.4.8全量审查缺陷修复精确方案.md)（Batch A1–A5、B1–B4、C1–C6、D1 共 **16 项实修**，全程零破档保持 `SAVE_SCHEMA_VERSION = 5`）全部实施并通过验收。
- **离线全量门禁（7/7 退出码 0）**：`typecheck`、`build`（1633 modules + tsc）、`test:v2`（19/19）、`test:invariants`（T1–T11）、`lint:worldpack`（《姜大人》0 error / 0 warn / 4 info）、`test:phase3`（4/4，70 源码文件 0 硬编码）、`test:phase4`（5/5，外部历史归档零污染）。
- **隔离沙盒真 API 冒烟（5/5 通过）**：基于 `$env:TEMP` + `VACUUM INTO` 热备副本与真实 `step-5` 验证 A2 墓碑重压 `RESURRECTED_RED_JADE=false`、B1 `6→12=>8→16` 桥接与第 24 回真压缩自愈、B3 深谋导演 `effort=high`、A4 Copilot 中止隔离、C5 精修/上帝指令；原存档零写入，临时目录已清理。
- **数据与运行态**：`data/saves` 保留最新 v5 存档；若 `127.0.0.1:3789` 尚运行旧版构建进程，按需重启即可切换为最新 `v0.4.8` 编译产物。默认滚动策略仍为 `lock_turn_start`，思维链物理不进上下文。

---

## 五、v0.4.8 源码复审（2026-11-28）

- **复审主报告**：[v0.4.8源码复审与聊天上下文生命周期专项报告.md](./reports/v0.4.8源码复审与聊天上下文生命周期专项报告.md)（只读复审，未改源码与原存档；临时夹具已删除）。
- **总体结论**：主笔 Pass 0–3 上下文没有旁支/未来/已删内容污染，6 条上下文不变量成立；未发现 P0/P1。v0.4.7 的 A1–D1 修复在 v0.4.8 代码中确认生效。
- **待决策修复**：
  - **P2-1**：`user_edit` 复活已故人物后未清理墓碑与死亡 CSE，形成“活人 + 永久墓碑 + CSE已故”持续矛盾（夹具复现）。
  - **P2-2**：重抽非头回合场记期间发送新回合，新回合的 `stateBefore` 可能读到重抽前旧状态（源码推断，条件性竞态）。
- **待拍板/边界项**：Copilot 话题历史未按分支/回卷过滤（P3-1）；序幕空正文占位缺口（P3-2）；切档 gap 桥接与召回重复（P3-3）；`scheduledEvents` 无消费态（P3-4）；单条记忆预算与玩家输入无上限（P3-5）；`EntityCanonicalizer` state 参数多数调用点传初始状态（P3-6）。
- **回卷/删除语义**：主笔状态回滚由事件溯源血统投影天然保证；当前缺少“删除回合”入口与旧未来物理清理，现有“重续”只保留旧版本于 DAG。详见报告第七节。
- **本轮已跑门禁**：`typecheck`、`test:invariants`（T1–T11）、`test:v2`（19/19）、`lint:worldpack`（0 error / 0 warn / 4 info）；真实 LLM/浏览器/多标签并发未覆盖。

---

## 六、v0.4.9 复审缺陷修复收尾（2026-11-28）

- **方案进度**：[v0.4.9 复审缺陷精确修复方案](./design/造梦工坊v0.4.9复审缺陷精确修复方案.md)（R1–R5）全部实施，维持 `SAVE_SCHEMA_VERSION = 5` / `WORLDPACK_SCHEMA_VERSION = 1` / `CANON_SCHEMA_VERSION = 1` 零破档。
- **实修清单**：R1 恢复默认 `adaptive` 模式长档（>36 归档记忆）快模型 Query Rewrite；R2 `user_edit` 复活同步清墓碑与死亡 CSE/delta，非人工复活墓碑彻底拦截；R3 第 0 回序幕空正文 Pass 2 / Copilot 同源安全占位；R4 非头回合重抽与发新回/Copilot 全档场记收敛等待（支持 `AbortSignal`）+ 编辑/重抽写接口 `turnPipelineGate` 守卫 + 重抽期前端禁发；R5 `/manual-event` 与深谋导演归一化回调复用当前 `state`。
- **回归门禁（6/6 退出码 0）**：`typecheck`、`test:invariants`（T1–T14 全绿）、`test:v2`（19/19）、`lint:worldpack`（《姜大人》0 error / 0 warn / 4 info）、`test:phase3`（4/4，70 源码文件 0 硬编码）、`test:phase4`（5/5，外部历史归档零污染）；`pnpm run build` 通过后已重启 `127.0.0.1:3789` 并核验 `GET /api/health` 返回 `v0.4.9`。
- **明确不做**：召回排除切档 `gapTurnIds`（P3-3）、回卷自动清空 Copilot 历史（P3-1）、`<due_events>` 剔除 `openLoops`（P3-4 后半）、单条记忆 160K 裁剪（P3-5）与其余 4 处 `projectStateAt` 前置构造（P3-6）均按方案驳回清单保持原状。

---

## 七、v0.5.0 线性时间线、物理回滚、覆盖重续与独立分叉重构（2026-11-29）

- **方案文档**：[v0.5 线性时间线与回合聚合重构方案](./design/造梦工坊v0.5线性时间线与回合聚合重构方案.md)（`SAVE_SCHEMA_VERSION = 6`，原 v5 存档已热备至 `data/backups/v049/`）。
- **核心架构演进**：
  1. **单根单链聚合根**：彻底移除 `branches` 表、`activeBranchId`、`branchId`、同库多分支与兄弟版本 `< 1/2 >` 切换；`turns` 经 `parent_id UNIQUE ON DELETE NO ACTION DEFERRABLE` + `uq_turns_single_root` 保障单线连续性，派生表全部外键 `ON DELETE CASCADE` 并由 `trg_turns_after_delete` 同时清理 `turns_prose_fts` 与 `memory_l1_fts`。
  2. **三项核心操作**：① **删除/回滚**（`DELETE /api/saves/:id/turns/:turnId`）硬删 `turn_index >= N` 并将 `userInput` / `directorNote` 同事务还原进 `ActionDock`；② **覆盖重续**（`POST /api/saves/:id/regenerate/stream`）先严格基于 `parent(N)` 生成，成功后再原子替换 `>= N`，失败/中止/冲突旧线无损保留；③ **独立分叉**（`POST /api/saves/:id/fork`）以 `VACUUM INTO` + `configureForkedClone` + WAL checkpoint 克隆为独立 `.sqlite` 并自动切入。
  3. **并发与 UI State CAS**：服务端统一 `SaveMutationCoordinator` 互斥锁返回 HTTP 409 `SAVE_BUSY`；`save_meta.timeline_revision` 守卫并发与 Copilot 上下文失效；存档级阅读锚点与草稿迁入 SQLite `save_ui_state (id=1)` 并由 `baseTimelineRevision` 防旧竞态覆盖。
- **全量门禁与真模型闭环验收（2026-11-29 深度审查收尾）**：验收结果已并入 [二次复测报告](./reports/v0.5.0上下文生命周期二次复测与门禁盲区审查报告.md)。完成 8 项边界并发实修（`BEGIN IMMEDIATE` 写事务、切开篇清 Turn 0 Copilot、`user`/`user_deleted` 人工记忆防覆写、L2 重叠/Abort 防线、Copilot `abortAndWait` 排空、写端点 `409 SAVE_BUSY` / `waitForSaveIdle`、前端同 revision 刷新与首问建题防覆盖），并通过全部 12 项自动化与全真模型套件（`typecheck`、`build`、`test:rollback` R-T1–R-T9、`test:invariants` T1–T14、`test:v2` 19/19、`lint:worldpack`、`test:phase1`–`phase5`、`playtest`、`test:lifecycle-live -- --with-http`）及 `http://127.0.0.1:3789` 真实回合浏览器 E2E。

---

## 八、v0.5.0 上下文生命周期二次复测与门禁盲区审查（2026-11-29）

- **二次复测报告**：[v0.5.0上下文生命周期二次复测与门禁盲区审查报告.md](./reports/v0.5.0上下文生命周期二次复测与门禁盲区审查报告.md)（只读审查，未改源码；临时夹具与临时存档已清理）。
- **补充实测**：`typecheck`、`build`、`test:rollback` R-T1–R-T9、`test:invariants` T1–T14、`test:v2` 19/19、`test:phase1`–`phase5`、`test:lifecycle-live`、`playtest`（R1 通过，R2 真模型空正文）、HTTP 现场 400/409/SAVE_BUSY 探针、专项 L2 + turbo↔deep live、`lint:worldpack`。
- **总体结论**：未发现 P0/P1；主链路无未来/删除回合泄露。新增 **2 个条件性 P2**：deep `presentCharacters` 绕过实体 `triggers` 硬门控；头回合“重场记”让手动 `user_edit` 事件被新 chronicler 事件反序覆盖。另有 L2 空摘要、Pass3 缺字段事件静默丢弃、deep cast 同步不完整、前端旧 revision 回写/草稿耐久性等 P3。
- **deep→turbo 补测（2026-11-29）**：真实 deep 正常追加 → turbo 在默认 6→12 边界（11 合成回 + L2[0..6]）通过；deep 增删 cast 的 Inspector/routing 缺口实测；trigger 门控角色在 deep 当回合真机泄密，turbo 续场仅在场名单残留、卡片/激活仍被 P0 挡住；deep 回合物理回滚状态等价。
- **门禁限制**：Live 仅 3 回合且无 L2；Turn 3 Pass3 超时降级仍全绿；deep JSON 失败回退未被断言；Phase1 为 20 合成 + 1 真、Phase5 为 1000 合成 + 1 真；Playtest R2 真实空正文；trigger/mode/L2 边界已由本轮补测覆盖，仍需补 12 回合真实自动归档、浏览器端长档与 deep 移除 cast 高分回拉。

---

## 九、v0.6.0 上下文生命周期原子化工程加固（已全量实施并封板验收）

- **方案与主报告**：[造梦工坊v0.6上下文生命周期原子化工程加固方案.md](./design/造梦工坊v0.6上下文生命周期原子化工程加固方案.md) ｜ [v0.6.0上下文生命周期原子化工程加固验收报告.md](./reports/v0.6.0上下文生命周期原子化工程加固验收报告.md)（线上运行 `DreamForge v0.6.0` / `SAVE_SCHEMA_VERSION = 7`）。
- **已落地 5 道工程闸门**：
  1. `SaveLifecycleService` 4 类封闭写策略内核（`appendOrReplaceTimeline` / `truncateTimeline` / `snapshotClone` / `mutateContentInPlace` + `deleteSaveCompletely`）与 `AftermathQueueManager` 闭环；
  2. 唯一实体准入/渲染/上下文帧核（`src/server/engine/context/`）+ `EntityCanonicalizer` 仅限角色；
  3. Schema v7（`domain_events.layer` 0/1/2 分层主键、`content_revision`、L2 非空 `CHECK`）+ 投影器受保护槽双层防线与 LLM 边界闸门；
  4. 前端单调 `saveStateReducer.ts` + 无损单飞 `uiState.ts` 刷盘状态机；
  5. 新增 H-1–H-12 离线 HTTP 并发与负例对抗套件（`test:lifecycle`）及 `test:lifecycle-live -- --with-http` / 实机浏览器全链路 E2E 验收通过。
- **后续演进**：[造梦工坊v0.7统一世界引擎与状态记忆演进方案.md](./design/造梦工坊v0.7统一世界引擎与状态记忆演进方案.md)（`v0.7-rev4`；Batch A+B+C 已正式验收并合入核心契约，当前 `SAVE=8 / WP=2 / CANON=1`，下一阶段 Batch D）。

---

## 十、v0.7.0 统一世界引擎（Batch A+B+C+D 全量验收收口）

- **正式契约**：[CONTEXT_AND_WORLDPACK_CONTRACT.md](./design/CONTEXT_AND_WORLDPACK_CONTRACT.md) 已同步至 `v0.7.0`（Batch A–D 全量契约正式转正）。
- **核心能力（Batch A–C）**：7 项 `WorldPackCapabilities` 正交开关与 `resolveWorldCapabilities`；短句优先、Pass 1 50 字下限与无伴侣中性插值；`WorldEntityLiveState` 复合主键、分域规范化与留存保护；三作用域 `METER_CHANGED`；`CustomModuleDef` 扁平模块；`ConditionSpec + StoryDirective`；`layer = 0/1` 原子落盘与重同步分界；`demotedAlwaysEntities` 缓存保护；多区/无限流与 `memory_l1.region` 温和同区召回；18 项静态 Linter。
- **创作与游玩体验闭环（Batch D）**：五套声明式开局脚手架模板（`src/shared/worldpack-templates.ts` + 书架选择器）；游玩台按能力自适应状态抽屉与确定性 `POST /api/saves/:id/state-events` 微调/一键核销；动态实体与野生 NPC 一键固化升格（`POST /api/saves/:id/promote-entity`，含 `WorldEntityCanonicalizer`/`EntityCanonicalizer` 409 重名拦截与显式 `merge`）；百科工坊「能力与模块」「指令与结局」可视化配置器、通用 `ConditionSpecEditor` 及 `POST /api/worldpacks/:id/lint` 保存前无副作用体检防错。
- **完整验收**：`typecheck`、`build`、`test:batch-d`、`lint:worldpack`、`test:lifecycle`（H-1–H-12）、`test:rollback`（R-T1–R-T9）、`test:invariants`（T1–T30）、`test:v2`（19/19）、`test:phase1`（21 回）、`test:phase2`、`test:phase3`（85 文件 0 硬编码）、`test:phase4`（85 文件 0 硬编码）、`test:phase5`、`playtest`、`test:lifecycle-live -- --with-http`（Live A–F + HTTP 段）与实机 Browser E2E 全绿；服务已重启并核验 `GET /api/health` 返回 `v0.7.0` HTTP 200。

---

## 十一、v0.8.0 创作扩展接口与确定性结算（Batch 8A + 8C + 8B-lite）

- **正式契约**：[CONTEXT_AND_WORLDPACK_CONTRACT.md](./design/CONTEXT_AND_WORLDPACK_CONTRACT.md) 已同步至 `v0.8.0`；**零 SQLite Schema 变更**（`SAVE=8 / WP=2 / CANON=1`）。
- **8A 自定义 UI 面板 SDK**：`emitStateEvents`（回合间写 `layer=2`，409 `AFTERMATH_BUSY` 快返）、`stageTurnPayload`（本回原子绑定 `layer=0`）、`action_popover` 槽位、`TurnCard` 只读徽章、`countDelta` / `consumeOnZero`、`METER_CHANGED.skillId` 幂等；开发指南见 [自定义UI面板SDK开发指南.md](./guides/自定义UI面板SDK开发指南.md)。已移除旧微件模板库与历史作品专用导入器。
- **8C 规则试演台**：`POST /api/worldpacks/:id/simulate`（0 模型调用，支持未保存草稿 + 同作品存档底板 + 覆写），取代 `GET /directory-preview`。
- **8B-lite**：`StoryDirective.onFireEffects`（5 类原子 `StateEffect`，仅 `once` / `until_resolved`，仅在 `triggeredOnce` 单点 `layer=0` 结算）；Linter 18 → 21 项。
- **已实测**：`typecheck`、`build`、`lint:worldpack`（0 error）、`test:invariants`（T1–T34）、`test:batch-d`、`test:lifecycle`、`test:rollback`、`test:v2`、`test:phase3`（含 `/simulate`、0 硬编码）、`test:phase4`；Playwright 浏览器实机覆盖扩展微件 / 规则试演台 / `StateEffectEditor` / `action_popover` / 暂存胶囊 / `TurnCard` 徽章；`step-5` 真模型回合冒烟通过；服务重启后 `GET /api/health` 返回 `v0.8.0` HTTP 200。详见 [v0.8.0 验收报告](./reports/v0.8.0创作扩展接口与确定性结算验收报告.md)。
- **夹具/离线复现**：`/state-events` 与 `/turns/stream` 的 400/409、`/simulate` 全分支均为进程内 Hono `app.request` 夹具；Pass 1/2/3 提示词注入另有离线组装断言（LLM stub）。
- **未覆盖**：`test:phase1` / `phase2` / `phase5` / `playtest` / `test:lifecycle-live` 本轮未重跑；多标签页并发未做。上述项目不属于 v0.8-lite 收口门禁，相关生命周期边界由既有离线套件覆盖。

---

## 十二、UI 布局与创作工坊信息架构改造（Batch UI-1 / UI-2 / UI-3 · 已全量落地验收）

- **方案与主报告**：[造梦工坊UI布局与创作工坊信息架构改造方案.md](./design/造梦工坊UI布局与创作工坊信息架构改造方案.md)（全部 `[√]`） ｜ [v0.8.0UI布局与创作工坊改造验收报告.md](./reports/v0.8.0UI布局与创作工坊改造验收报告.md)。
- **改造范围**：纯前端布局、信息架构、高频交互减负与 **BUG-1 ~ BUG-5** 根治（`src/web/` 13 处改动 + 新增 `WorldPackVisualAssetsSection.tsx`）；零后端 API、Schema、Pass 0–3、状态投影或 WorldPack 契约改动，零浏览器业务存储。
- **已验收落地**：聊天顶栏仅 `play` 显示并收编桌面端右上角悬浮胶囊；移动端混合导航（聊天沉浸隐藏、非聊天 4 页常驻且与吸底保存条零遮挡）；剧情档案与回合透视原地切档；`TurnCard` 悬停 3 键 + `⋯` 中文菜单、新建会话弹窗顶部选作品、`SandboxDrawer` 概览与 `AppearancePanel` 瘦身；创作工坊固定 2 行壳（世界包 5 页签 + 视觉资产合流 + 试演台/微件宽抽屉 + 统一吸底条与切片隔离；写作预设 2 页签 + 无存档禁用态 + 正文规则指定作品显式选择器 + 预览抽屉）；系统设置辅助 4 路模型折叠、统一吸底保存条与脏卡「保存并测连通」先落盘再探测；全局统一 `pushToast`；移除 `v0.4` 并修正体检文案 18→21 项。
- **验证证据**：`typecheck`、`build`、`test:phase3`（91 文件 0 硬编码）、`test:phase4` 全绿；隔离临时环境（`127.0.0.1:3791`）Playwright 桌面 `1440×900` + 移动端 `390×844` 全链路 E2E **46/46 项通过**（含 BUG-1~BUG-5、真模型 `PATCH → test-models` 顺序实测与 9 张暗夜/浅色视觉截图目检），0 控制台/页面报错；正式服务 `127.0.0.1:3789` 已重启并核验 `GET /api/health` 返回 `DreamForge v0.8.0` HTTP 200。
- **契约同步**：已复核五问，**无需更新 `CONTEXT_AND_WORLDPACK_CONTRACT.md`**。

---

## 十三、v0.9.0 上下文协议净化、场记流控与三段式写作预设升级（Batch 9A–9D / 9V · 已全量落地验收）

- **方案与主报告**：[造梦工坊v0.9上下文协议净化、场记流控与三段式写作预设优化方案.md](./design/造梦工坊v0.9上下文协议净化、场记流控与三段式写作预设优化方案.md)（全部 `[√]`） ｜ [v0.9.0上下文协议净化、场记流控与三段式写作预设验收报告.md](./reports/v0.9.0上下文协议净化、场记流控与三段式写作预设验收报告.md)。
- **正式契约**：[CONTEXT_AND_WORLDPACK_CONTRACT.md](./design/CONTEXT_AND_WORLDPACK_CONTRACT.md) 与 [ARCHITECTURE.md](../ARCHITECTURE.md) 均已同步至 `DreamForge v0.9.0`；**零 SQLite Schema 变更**（`SAVE=8 / WP=2 / CANON=1`，预设文档升级为 `PRESET_SCHEMA_VERSION = 3`）。
- **核心落地**：
  1. **Batch 9A（全 XML 协议与透视镜保真）**：第 0 回 `<session_start />`、历史 `<player_action turn="N">`、历史 `assistant` 纯净正文、Copilot `<turn>/<player_input>/<prose>`；透视镜 `L1_window` 按真实 `user/assistant` 拆分并展示角色徽章。
  2. **Batch 9B（场记流控与风味速填）**：`aftermathPending` 期间保持起草/纸条/技能/微件暂存可用，锁定发送与回车并隐藏旧建议选项展示占位；`loadBootstrap` 与 `refreshActiveSave` 双路刷新自愈；后端 `hasPendingAncestors` 防重续误报；`ActionDock` 导演纸条新增 5 颗一次性风味速填芯片。
  3. **Batch 9C/9D（`PresetDocument v3` 三段调音台与流式思考分流）**：`NarrativeSpec` 仅留字数硬规格；移除 `layer / cotMode / cacheTier / st-importer.ts`；三段注入位（`before_history` 绝不展开随机宏守 KV Cache、`after_history` → `<hot_perturbations>`、`post_action` → `<pre_write_checklist>`）+ `{{thinking_checklist}}` 跨 Agent 聚合 + 单选全关 + 旧 v2 预设无崩溃归一化；流式思考标签分流器与混合思考 `\n\n---\n\n` + `firstTextMs` 校准；原生 48 模块配方库（默认隐式 + 可选显式 `<Thoughtchain>`）；预设工坊 4 大区 + `group` 二级折叠、跨预设缝合弹窗、原生 JSON 严格导入导出与 5 格三明治拓扑预览。
- **验证证据**：9 项离线门禁全绿（`typecheck`、`build`、`lint:worldpack`、`test:invariants` **T1–T38**、`test:v2` 19/19、`test:lifecycle` H-1–H-12、`test:rollback` R-T1–R-T9、`test:phase3` 90 文件 0 硬编码、`test:phase4`）；隔离桌面/移动端 Playwright E2E-1~E2E-5 全通（抓出并根治 F5 冷启动漏锁与新增/缝合折叠隐藏 2 项真实问题）；隔离 `VACUUM INTO` 热备副本 + 真实 `step-5` 双轨冒烟实证隐式与显式 `<Thoughtchain>` 均 0 标签泄漏、0 下轮回灌、`streamed === stored` 字节精确对齐；正式服 `127.0.0.1:3789` 已重启并核验 `/api/health` 返回 `DreamForge v0.9.0` HTTP 200。

---

## 十四、世界包工坊减负、隐形上下文补全与交互升级（WP-1–WP-5 · 已全量落地验收）

- **方案**：[造梦工坊世界包工坊减负、隐形上下文补全与交互升级方案.md](./design/造梦工坊世界包工坊减负、隐形上下文补全与交互升级方案.md)（全部 `[√]`），验收证据并入 [v0.9.0 主报告](./reports/v0.9.0上下文协议净化、场记流控与三段式写作预设验收报告.md)。
- **核心交付**：词条三色触发灯与计数筛选、8 分类图标、能力自适应字段与关键词/参考轨编辑；关系页左角色索引 + 右聚焦卡片/纯 SVG 1-hop 星图 + 抽屉编辑 + 词条双向跳转；作品配置四卡重构、主角/同伴底稿与进阶写作引导、开局初始状态编辑与改名联动、外观区减负与护栏边界说明；机制扩展常用/进阶分层、`calendarConfig`/`buckets`/`explicitSkills` 可编辑、条件智能裁剪与结算中文下拉；体检一键定位、试演台白话与能力自适应、吸底保存来源细分、JSON 快捷导出。
- **新增端点**：`PATCH /api/worldpacks/:id/initial-state`（严格 Zod + lint，仅写世界包）、`PUT /api/worldpacks/:id/openings/reorder`（完整 ID 集合事务重排）、`GET /api/worldpacks/:id/export-json`（只读 JSON 备份）。契约正文已同步。
- **验证证据**：`typecheck`、`build`、`lint:worldpack`、`test:invariants` T1–T44、`test:batch-d`、`test:phase3`、`test:phase4`、`test:lifecycle` H-1–H-12、`test:rollback` R-T1–R-T9 全部通过；桌面 `1440×900` 与移动端 `390×844` 浏览器验收通过，并抓出/根治同伴名清空联动一致性问题；正式服务已重启，`/api/health` HTTP 200，JSON 导出返回 `application/json; charset=utf-8`。
