# 造梦工坊（DreamForge）文档与测试索引

> **引擎版本**：`DreamForge v0.4.8`（`SAVE_SCHEMA_VERSION = 5`，服务端口 `127.0.0.1:3789`）  
> **当前状态**：`CONTEXT_AND_WORLDPACK_CONTRACT.md` 产品契约、WorldPack 静态契约体检器（`lint:worldpack`）、对抗不变量套件（`test:invariants` T1–T11）及 **v0.4.8 全量审查缺陷修复（Batch A1–A5、B1–B4、C1–C6、D1 共 16 项实修）已全部实施并验收**；含清洗空正文落库闸门、`user_deleted` 墓碑防 L2 重建复活、SQL CTE 血统前置 FTS、Copilot 悬空 user 隔离、`mvuNames` 限定角色防剧透、双向切档 `<window_bridge_summary>` 零缺口自愈、多区粘性回退、Embedding 异维守卫与 WorldPack 导入契约防线。  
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
    │   └── 造梦工坊v0.4.8全量审查缺陷修复精确方案.md # 【定稿·全部 [√]】基于 v0.4.7 统一审查终稿的零破档分批修复精确方案（Batch A1–A5、B1–B4、C1–C6、D1 共 16 项实修 + 4 项 YAGNI 拒做）
    └── reports/
        ├── v0.4.7全量源码审查与聊天上下文生命周期统一审查报告.md # 【唯一主报告】合并初版 33 项审查 → 13 项执行文档 → 最终复核 + 第二意见独立复核；以第二意见结论为准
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
| `pnpm run test:invariants` | [verify-invariants.ts](../scripts/suites/verify-invariants.ts) | ~3s / 无主笔费 | **v0.4.8 核心契约对抗测试 T1–T11**（空正文、墓碑防复活、200旁支FTS、Copilot隔离、`mvuNames`防剧透、全方向切档0缺口、区域粘性回退、异维Embedding等） |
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

### 3. 千轮基准建库与深度压测（`scripts/benchmarks/`）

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
