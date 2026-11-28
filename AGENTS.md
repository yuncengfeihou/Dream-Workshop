# 造梦工坊（DreamForge）工程总纲与 Agent 协作规范（AGENTS.md）

> **项目定位**：面向**长篇小说改编**与**纯原创设定集**的本地自研 AI 交互文游独立引擎（GitHub 仓库：`Dream-Workshop`）。本项目已完全独立于 SillyTavern，以当前 `造梦工坊/` 目录为唯一工程根目录运行与演进。

---

## 一、工程目录结构

```text
造梦工坊/
├── AGENTS.md                                      # [本文件] 工程冷宪章、协作铁律与外部素材边界
├── HANDOFF.md                                     # [唯一热状态交接真源 SSOT] 当前版本、状态、待办与文件锚点（≤150行）
├── README.md                                      # 项目总览与快速上手指南
├── ARCHITECTURE.md                                # 核心 6 层上下文架构与五层解耦蓝图
├── 造梦工坊及小说改编角色卡开发经验文档.md          # 引擎调优、记忆边界与 WorldPack 实战避坑主库
├── .env / .env.example                            # 本地模型密钥与可选外部只读素材路径（.env 严禁提交 Git）
├── docs/                                          # 统一文档中心（README.md 总索引 + guides/ + design/ + reports/）
├── src/                                           # TypeScript 全栈源码（shared / server / web）
├── scripts/                                       # 自动化回归套件（suites/）与千轮评测（benchmarks/）
└── data/                                          # 本地运行数据（worldpacks / presets / saves / benchmarks / assets）
```

---

## 二、外部参考资料与历史归档关系说明

本仓库保持 **100% 通用化与自包含**，不内置特定小说原文或早期 SillyTavern 资产。当本机外层同级目录存在以下只读资源时，仅供**离线制卡、考据建库与历史对照**按需读取：

1. **`../参考资料/`（创作素材与开发参考库，只读）**：
   - 包含长篇小说原著正文与核验 Wiki、题材创作规范、记忆机制研究资料；
   - 当后续需要基于新小说或现有素材编制新的 `WorldPack`、构建只读考据字典（`build-canon-rag.ts`）或运行千轮仿真数据集脚本时，由本机 `.env` 中的 `DF_REFERENCE_DIR`、`DF_NOVEL_SOURCES_DIR`、`DF_NOVEL_DIR` 指定路径读取；
   - **硬约束**：原著正文仅作离线制卡与手动考据原料，**严禁在引擎运行时（Pass 0–3）自动注入主笔上下文**，也严禁将外部版权素材提交到本仓库。
2. **`../SillyTavern资源归档/`（历史资产冻结库，只读）**：
   - 存放早期已封板的 SillyTavern v7.4.2 角色卡源码/成品包（`st_build/`）与历史制卡手册，由 `.env` 中的 `DF_ST_ARCHIVE_DIR`、`DF_ST_BUILD_DIR` 指向；
   - 仅在需要重跑历史迁移导入器（如 `src/server/importers/import-jiangdaren.ts`）或回溯迁移对照时只读读取，**严禁修改或删除该归档目录内的任何文件**。

---

## 三、核心开发与交付铁律

1. **引擎 100% 通用化（零作品硬编码）**：
   - `src/shared/`、`src/server/`（不含 `importers/`）与 `src/web/` 严禁出现具体作品专名、硬编码题材字段或写死的篇幅/风格规则；所有测试门禁（`test:phase3` / `test:phase4`）持续审计。
2. **密钥安全与隐私隔离**：
   - 所有 API Key 仅存放在本地 `.env` 或服务端 `data/engine-settings.json`（均已被 `.gitignore` 忽略），严禁硬编码写入源码、文档或终端日志；推送公开仓库前必须确认无个人存档、隐私状态或第三方私有资产混入暂存区。
3. **零向后兼容、不计 API 成本与数据库版本守卫**：
   - 本引擎为本地自用持续演进项目，**无需保留旧格式、旧字段、已淘汰开关的向后兼容分支或 `ALTER TABLE` 渐进迁移逻辑**，也不得为省模型费而跳过真模型验证或阉割召回精度。
   - 全部 SQLite 存储（`SaveStore` / `WorldPackStore` / `CanonRagStore`）统一受 [src/server/db/schema-version.ts](./src/server/db/schema-version.ts) 的 `PRAGMA user_version` 守卫：调整表结构或不兼容字段时**必须同步递增对应 `*_SCHEMA_VERSION`**；旧文件版本不匹配时直接报错拒绝加载，由用户删除重建。
4. **文档、方案进度标记、测试报告与脚本归口**：
   - 根目录仅保留 `AGENTS.md`、`HANDOFF.md`、`README.md`、`ARCHITECTURE.md`、`造梦工坊及小说改编角色卡开发经验文档.md` 五份常驻文件，**严禁在根目录新增零散 `.md` 文件**；其余文档按用途归入 `docs/guides/`、`docs/design/`、`docs/reports/`（同一大版本的验收与对比合并为单一主报告），并同步更新 [docs/README.md](./docs/README.md)。
   - 凡落盘于 `docs/design/` 的改造/修复方案，**每个问题项、批次子项、路线表行与验证条目之前必须显式标明 `[ ]`（待完成）或 `[√]`（已完成）**，随施工即时更新。
   - 自动化脚本一律归入 `scripts/suites/` 或 `scripts/benchmarks/` 并注册到 `package.json` 及 [docs/README.md](./docs/README.md)；评测基准与 JSON 归档于 `data/benchmarks/`（基线文件以版本/模型后缀固定命名，日常复跑输出 `*-latest.json`）。
5. **数据存储全本地服务端化（严禁浏览器业务存储）**：
   - 全部持久化数据（存档、世界包、资产、主题偏好、草稿、阅读位置等）一律存储在本地服务端（SQLite 或 `data/`），**严禁使用 `localStorage` / `sessionStorage` / `IndexedDB` 存放业务数据**（唯一必要例外：服务端不可达时前端日志补传队列 `src/web/logger.ts` 的临时断网缓冲）。新增偏好/草稿类状态统一走 `/api/ui-state` 落盘 `data/ui-state.json`。
6. **上下文与世界包契约守卫**：
   - 凡改动上下文编排（Pass 0–3 / Copilot）、历史记忆（L0/L1/L2/FTS/向量）、状态投影、路由、导演或 WorldPack 导入/校验相关代码，动工前必须先核对 [CONTEXT_AND_WORLDPACK_CONTRACT.md](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md) 中的 **6 条数学不变量、状态转换矩阵、WorldPack 正交契约与「契约影响五问」**；改动后必须通过 `pnpm run test:invariants` 与 `pnpm run lint:worldpack`。
7. **审查定级与实机验证分层**：
   - 审查/复核结论必须拆成三层写明：①**代码事实**（路径、行号、能否稳定复现）；②**触发与生命周期**（单点快照、持续时长、是否自愈）；③**产品定级**（是否违背契约或缺少显式补救入口）。严禁把“单点 Prompt 快照”压成“P1 永久数据损坏”。
   - 真实 API / 真实存档冒烟必须使用 `VACUUM INTO` 热备副本 + 隔离临时 `data/` 目录，**严禁直接写入原存档**；报告必须区分**已实测 / 夹具复现 / 仅源码推断**并列出未覆盖清单。
8. **阶段交付人话报告与编译后自动重启交付**：
   - 每次完成阶段性改造与测试验收后，主动向用户输出**不讲晦涩代码、直接说人话的改造与测试总结报告**（以前什么痛点 → 改成了什么样 → 实测成绩与抓出的坑 → 下一步）。
   - 每次完成前后端源码改动并通过 `pnpm run build` 后，**必须主动停止旧版 `127.0.0.1:3789` 服务进程、后台拉起新版 `pnpm start` 并通过 `GET /api/health` 核验最新版本号与 HTTP 200 后再交付**。
9. **跨会话交接协议**：
   - 遵循全局 `session-handoff` 技能：新会话仅读取根目录 `AGENTS.md` + `HANDOFF.md`；`HANDOFF.md` 保持 `≤ 150` 行原位覆写。经验沉淀遵循 `st-card-lessons` 归档至 `造梦工坊及小说改编角色卡开发经验文档.md`。
