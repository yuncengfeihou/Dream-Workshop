# 造梦工坊（DreamForge）文档与测试索引

> **引擎版本**：`DreamForge v0.4.9`（`SAVE_SCHEMA_VERSION = 5`，服务端口 `127.0.0.1:3789`）  
> **当前状态**：`CONTEXT_AND_WORLDPACK_CONTRACT.md` 产品契约、WorldPack 静态契约体检器（`lint:worldpack`）、对抗不变量套件（`test:invariants` T1–T14）及 **v0.4.8 全量审查修复（16 项实修）+ v0.4.9 复审缺陷修复（R1–R5）已全部实施并验收**；新增长档 `adaptive` 快模型改写恢复、`user_edit` 复活清墓碑/死亡 CSE、第 0 回序幕空正文占位、非头回合重抽并发时序加固与归一化器当前态复用。  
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
    │   └── ST资产迁移与造梦工坊格式转换指南.md   # ST 世界书/预设/MVU 转 WorldPack/Preset 指南
    ├── design/
    │   ├── CONTEXT_AND_WORLDPACK_CONTRACT.md # 【核心契约】造梦工坊上下文生命周期 6 条数学不变量、状态转换矩阵与 WorldPack 正交契约（含修改前五问）
    │   ├── 造梦工坊v0.4改造实施路线图.md       # 【定稿·历史主路线图】v0.4 Phase 1–5 改造蓝图与阶段验收清单
    │   ├── 上下文与记忆架构优化方案与反过度设计审计.md # v0.4.3 方案拍板与 YAGNI 拒做清单
    │   ├── 造梦工坊v0.4.4全栈缺陷修复与体验升级精确方案.md # 【定稿·全部 [√]】v0.4.4 分批次全栈修复、性能分页、XML 上下文、书架氛围与 6C 外置大脑精确方案
    │   ├── 造梦工坊v0.4.5体验打磨与思维链全链路方案.md # 【定稿·全部 [√]】v0.4.5 Schema v5、ThinkingBlock、外置大脑简约化、移动端 Bottom Sheet、滚动模式与第 0 回切开场白
    │   ├── 造梦工坊v0.4.8全量审查缺陷修复精确方案.md # 【定稿·全部 [√]】基于 v0.4.7 统一审查终稿的零破档分批修复精确方案（Batch A1–A5、B1–B4、C1–C6、D1 共 16 项实修 + 4 项 YAGNI 拒做）
    │   └── 造梦工坊v0.4.9复审缺陷精确修复方案.md     # 【定稿·全部 [√]】整合 v0.4.8 复审与源码交叉复核结论（R1–R5 零破档修复 + 过度审查驳回清单 + T1 扩展与 T12–T14 回归）
    └── reports/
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
| `pnpm run test:quick` | `scripts/suites/*` | ~30s / 无主笔费 | **推荐日常门禁**：v2 记忆回归 + Phase 3 CRUD + Phase 4 沙盒/ST 零污染 + Phase 5 千轮检索与 0 硬编码（Phase 5 需先 `pnpm run bench:build` 重建基准库） |
| `pnpm run test:v2` | [verify-memory-v2.ts](../scripts/suites/verify-memory-v2.ts) | ~5s / 无模型费 | Schema v5 守卫、`#1–#9`、隐患 `A–E`、Batch 6A/6B/6C + Batch 7 + v0.4.7 审查修复 **19/19** |
| `pnpm run test:invariants` | [verify-invariants.ts](../scripts/suites/verify-invariants.ts) | ~4s / 无主笔费 | **v0.4.9 核心契约对抗测试 T1–T14**（空正文与第0回序幕占位、墓碑防复活与复活清墓碑/CSE、200旁支FTS、Copilot隔离、`mvuNames`防剧透、全方向切档0缺口、区域粘性回退、异维Embedding、长档adaptive改写、场记整档等待与中止等） |
| `pnpm run lint:worldpack` | [lint-worldpacks.ts](../scripts/suites/lint-worldpacks.ts) | ~1s / 无 API | WorldPack 8 项静态契约体检门禁（零硬编码检查现有与导入世界包；`error=0` 方可通过） |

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
| `pnpm run bench:build` | `build-p5-datasets.ts` + `build-p5-r2-dataset.ts` | `--force` 重建三份 1,000 轮基准 SQLite（使用当前 `SaveStore` schema v5，含 4096 维真实向量） |
| `pnpm run bench:exams` | [eval-p5-r2-writer-exams.ts](../scripts/benchmarks/eval-p5-r2-writer-exams.ts) | 200/500/999 轮 `6→12` Token 曲线 + 3 场千轮真主笔大考（输出 `p5-r2-writer-exams-latest.json`） |
| `pnpm run bench:xml-ab` | [eval-b4-xml-token-ab.ts](../scripts/benchmarks/eval-b4-xml-token-ab.ts) | Batch 4 冻结召回 200/500/999 轮 XML 前后确定性 Token A/B 验收（阈值 `<= +0.5%`） |
| `pnpm run bench:r2` | [eval-p5-r2-matrix.ts](../scripts/benchmarks/eval-p5-r2-matrix.ts) | 48 题 8 维度单并发纯净消融矩阵（Exp 1–4；可加 `-- --skip-step5`） |

---

## 三、基准数据库与原始 JSON 归档清单（`data/benchmarks/`）

- **1,000 轮 SQLite 基准库**：历史 v2 归档已清理；需要重建当前 schema v5 千轮基准库时执行 `pnpm run bench:build --force`（需本机配置可读小说原文目录）。
- **原始 JSON 评测存档**：
  - [p5-r2-writer-exams.v042-spark.json](../data/benchmarks/p5-r2-writer-exams.v042-spark.json)（v0.4.2 `spark-x2.6` 三场大考基线）
  - [b4-xml-token-ab.baseline.json](../data/benchmarks/b4-xml-token-ab.baseline.json) ｜ [b4-xml-token-ab-latest.json](../data/benchmarks/b4-xml-token-ab-latest.json)（Batch 4 冻结召回 XML Token A/B 基线与实测）
  - [p5-r2-writer-exams.v043-step5.json](../data/benchmarks/p5-r2-writer-exams.v043-step5.json) ｜ [p5-r2-writer-exams-latest.json](../data/benchmarks/p5-r2-writer-exams-latest.json)（v0.4.3 基线 vs v0.4.4 `step-5-preview` 三场大考实测）
  - [p5-r2-final-prod48-report.json](../data/benchmarks/p5-r2-final-prod48-report.json) ｜ [p5-r2-eval-report.json](../data/benchmarks/p5-r2-eval-report.json) ｜ [p5-retrieval-matrix-report.json](../data/benchmarks/p5-retrieval-matrix-report.json)

---

## 四、v0.4.8 收尾状态（2026-11-28 契约工程化 + 全量缺陷修复验收）

- **契约与防线落地**：沉淀 [CONTEXT_AND_WORLDPACK_CONTRACT.md](./design/CONTEXT_AND_WORLDPACK_CONTRACT.md)（6 条数学不变量、8 态转换矩阵与 WorldPack 正交契约）并在根目录 `AGENTS.md` 确立 Rule 10 改动前门禁；落地通用 [worldpack-linter.ts](../src/shared/worldpack-linter.ts)（8 条契约规则）及 `GET /api/worldpacks/:id/lint` 端点。
- **方案进度**：[v0.4.8 全量审查缺陷修复精确方案](./design/造梦工坊v0.4.8全量审查缺陷修复精确方案.md)（Batch A1–A5、B1–B4、C1–C6、D1 共 **16 项实修**，全程零破档保持 `SAVE_SCHEMA_VERSION = 5`）全部实施并通过验收。
- **离线全量门禁（7/7 退出码 0）**：`typecheck`、`build`（1633 modules + tsc）、`test:v2`（19/19）、`test:invariants`（T1–T11）、`lint:worldpack`（《姜大人》0 error / 0 warn / 4 info）、`test:phase3`（4/4，70 源码文件 0 硬编码）、`test:phase4`（5/5，外部历史归档零污染）。
- **隔离沙盒真 API 冒烟（5/5 通过）**：基于 `$env:TEMP` + `VACUUM INTO` 热备副本与真实 `step-5-preview` 验证 A2 墓碑重压 `RESURRECTED_RED_JADE=false`、B1 `6→12=>8→16` 桥接与第 24 回真压缩自愈、B3 深谋导演 `effort=high`、A4 Copilot 中止隔离、C5 精修/上帝指令；原存档零写入，临时目录已清理。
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
