# 造梦工坊（DreamForge）文档与测试索引

> **引擎版本**：`DreamForge v0.17.0`（`SAVE_SCHEMA_VERSION = 11` / `WORLDPACK_SCHEMA_VERSION = 7` / `CANON_SCHEMA_VERSION = 1` / `PRESET_SCHEMA_VERSION = 5` / WorldPack JSON `version = 6`，静态业务路由 `150` 条，服务端口 `127.0.0.1:3789`）
> **当前状态**　v0.17.0 共享世界设定与独立开局场景 Scenario 架构已完成主审验收、查漏补缺与本机 3 个旧版 v6 世界包升级（升级至 v7，保持零向后兼容强守卫），方案已归档至 `docs/design/archive/`；历史里程碑：v0.16.0 应用插件系统已完成 Batch 1–6 施工、两轮独立复核（R-01 ~ R-38）、插件系统工程化补完（`PL-01 ~ PL-25` 全绿）以及首个全栈应用插件 `plugins/hypno-link/` 主审验收归档（`test:hypno-link` R1-A~R1-F 与 V2 双端实机目检通过）；已完成 2026-12-20 预设分离 / 定场格式移除 / 排序统一改造与全仓只读深度审计；《全站缺陷修复、交互打磨与术语统一施工方案》Batch 1–6 及 V1–V3 已全部完成，2026-12-22 经用户确认验收归档至 `docs/design/archive/`；《全仓工程化加固、局域网鉴权闭环与冗余清理施工方案》Batch 1–6、R1 及 V1–V3 亦已全部完成（V2 隔离双端浏览器实机核验通过），2026-12-22 经主审验收归档至 `docs/design/archive/`。
> **活跃方案**　[常驻核心契约](./design/CONTEXT_AND_WORLDPACK_CONTRACT.md) ｜ [[正在进行]造梦工坊创作体系与原著Wiki规范建设方案](./design/%5B正在进行%5D造梦工坊创作体系与原著Wiki规范建设方案.md) ｜ [[已完成]v0.17.0 共享世界设定与独立开局场景 Scenario 架构设计方案](./design/archive/%5B已完成%5Dv0.17.0共享世界设定与独立开局场景Scenario架构设计方案.md)（已归档） ｜ [[已完成]全仓工程化加固、局域网鉴权闭环与冗余清理施工方案](./design/archive/%5B已完成%5D全仓工程化加固、局域网鉴权闭环与冗余清理施工方案.md)（已归档） ｜ [[已完成]全站缺陷修复、交互打磨与术语统一施工方案](./design/archive/%5B已完成%5D全站缺陷修复、交互打磨与术语统一施工方案.md)（已归档） ｜ [[已完成]HYPNO-LINK 应用插件移植施工方案](./design/archive/%5B已完成%5DHYPNO-LINK应用插件移植施工方案.md)（已归档） ｜ [[已完成]应用界面与阅读体验调整施工方案](./design/archive/%5B已完成%5D应用界面与阅读体验调整施工方案.md)（已归档） ｜ [[已完成]v0.16 应用插件系统架构与施工方案](./design/archive/%5B已完成%5D造梦工坊v0.16应用插件系统架构与施工方案.md)（已归档） ｜ [[已完成]v0.15 全局面具库、主角档案解耦与 User 占位符全链路施工方案](./design/archive/%5B已完成%5D造梦工坊v0.15全局面具库、主角档案解耦与User占位符全链路施工方案.md)（已归档） ｜ [[已完成]v0.14 创作工坊减负重组、开场白覆盖与叙事模式透明化](./design/archive/%5B已完成%5D造梦工坊v0.14创作工坊减负重组、开场白覆盖与叙事模式透明化施工方案.md)（已归档）
> **工程边界**：所有本地测试与基准脚本遵循 [AGENTS.md](../AGENTS.md)，严禁修改外层只读参考目录 `../参考资料/` 与历史归档 `../SillyTavern资源归档/`。

## 创作体系快捷导航（DreamForge Creation System v1.0）

> **总入口**：先读 **[造梦工坊设定集创作总纲与标准流程.md](./guides/造梦工坊设定集创作总纲与标准流程.md)**（完整 14 份指南 + 10 个 Skills 实链总表与阅读导航见其第八章）。

| 我要做什么 | 推荐阅读顺序 |
| :--- | :--- |
| **纯原创设定集** | [总纲 A01](./guides/造梦工坊设定集创作总纲与标准流程.md) → [原创方法论 B01](./guides/原创设定集创作方法论与范式指南.md) → [白皮书规范 C02](./guides/世界观白皮书编写与审阅规范.md) → [资产 Schema C03](./guides/创作工坊资产Schema与开发规范.md) → [质量验证 C04](./guides/设定集质量验证与实测规范.md) |
| **长篇小说改编** | [总纲 A01](./guides/造梦工坊设定集创作总纲与标准流程.md) → [原著改编方法论 B02](./guides/原著改编类设定集创作方法论与范式指南.md) → [原著 Wiki 规范 C01](./guides/原著事实提取与结构化Wiki构建规范.md) → [白皮书规范 C02](./guides/世界观白皮书编写与审阅规范.md) → [原著实战指南 D02](./guides/长篇原著改编设定集创作实战指南.md) → [C03](./guides/创作工坊资产Schema与开发规范.md) / [C04](./guides/设定集质量验证与实测规范.md) |
| **旧卡 / 世界书重制** | [总纲 A01](./guides/造梦工坊设定集创作总纲与标准流程.md) → [旧资产重制方法论 B03](./guides/已有角色卡与世界书重制方法论.md) → [ST 迁移指南](./guides/ST资产迁移与造梦工坊格式转换指南.md) → [C02](./guides/世界观白皮书编写与审阅规范.md) → [C03](./guides/创作工坊资产Schema与开发规范.md) / [C04](./guides/设定集质量验证与实测规范.md) |
| **阶段 4 引擎资产制作** | [白皮书交接包 C02 §6](./guides/世界观白皮书编写与审阅规范.md) → [资产 Schema C03](./guides/创作工坊资产Schema与开发规范.md) → [自由推演实战指南 D01](./guides/长篇自由推演设定集创作实战指南.md) → Skills：dreamforge-worldpack / dreamforge-preset-rules |
| **阶段 5 验收与排障** | [质量验证规范 C04](./guides/设定集质量验证与实测规范.md) → [原创方法论 B01 §9](./guides/原创设定集创作方法论与范式指南.md) → Skill：dreamforge-quality-verify |

---

## 一、文档目录结构

```text
造梦工坊/
├── .agents/skills/                              # Agent 技能（10 个：流程统筹 / 原著Wiki / 白皮书 / 质量验收 / 世界包 / 预设规则 / ST 迁移 / 扩展 / 审查 / 施工方案）
├── ARCHITECTURE.md                              # 核心 6 层上下文架构与五层解耦蓝图
├── 造梦工坊及小说改编角色卡开发经验文档.md         # 造梦工坊与小说改编卡避坑、调优与实战主库
└── docs/
    ├── README.md                                # [本文件] 文档与测试脚本总索引
    ├── guides/
    │   ├── 造梦工坊设定集创作总纲与标准流程.md         # [A01 创作总纲] 双支柱定位、三来源可组合路径、阶段 0–5 交付契约、白皮书 0–9 维度、离线溯源与快速阅读导航（v1.0 定稿）
    │   ├── 原创设定集创作方法论与范式指南.md         # [B01 专项方法论] 纯原创三类路线、五层构建、12 维底座、四类确定性、未知三分法与跑偏归因
    │   ├── 原著改编类设定集创作方法论与范式指南.md     # [B02 专项方法论] 原著改编三层知识分离、六阶段流、三正交证据裁决、后期披露 4 情形与三视角历史切片（v1.0 定稿）
    │   ├── 已有角色卡与世界书重制方法论.md             # [B03 专项方法论] 旧资产六维审计、保留/提纯/补全/舍弃四分法、混合重制三方对账与隔离对照验收（v1.0 定稿）
    │   ├── 原著事实提取与结构化Wiki构建规范.md        # [C01 操作规范] 四主表两控制文件 Schema、三正交证据维度、偏序时间锚点、三视角切片、执行方式无关多视角协作与 7 指标口径（v1.0 定稿）
    │   ├── 世界观白皮书编写与审阅规范.md             # [C02 操作规范] 0–9 检查维度裁剪矩阵、D-xxxx 稳定设计 ID、来源×范围双轨标注、阶段 3→4 交接包与 20 项审阅清单（v1.0 定稿）
    │   ├── 创作工坊资产Schema与开发规范.md         # [C03 操作规范] WorldPack JSON v6、Preset v5、26 项 Linter、CLI/MCP 与 REST API 唯一字段真源
    │   ├── 设定集质量验证与实测规范.md               # [C04 操作规范] 五维验收标准、三层递进验证、隔离真模型 S1–S7 压测情景、四层归因回退与标准报告模板（v1.0 定稿）
    │   ├── 长篇自由推演设定集创作实战指南.md         # [D01 实战教材] 100% 原创脱敏《太虚双影录》8 大反例与改写对照教材
    │   ├── 长篇原著改编设定集创作实战指南.md         # [D02 实战教材] 100% 虚构脱敏《风帆港纪事》7 大原著改编反例与改写对照教材（v1.0 定稿·教学版）
    │   ├── 造梦工坊产品与创作手册.md               # 面向玩家/创作者的产品全景手册（含《霜港雾灯》贯穿示例与附录）
    │   ├── ST资产迁移与造梦工坊格式转换指南.md     # SillyTavern 角色卡/世界书/MVU/预设/正则/UI 提纯迁移细则（对应旧资产重制分支）
    │   ├── 自定义UI面板SDK开发指南.md              # 沙盒微件 SDK：emitStateEvents / stageTurnPayload / action_popover / countDelta
    │   └── 应用插件开发指南.md                     # 应用插件开发指南：manifest、Server/Client SDK、生命周期与安全模式
    ├── design/
    │   ├── CONTEXT_AND_WORLDPACK_CONTRACT.md # 【核心契约】造梦工坊上下文生命周期 6 条数学不变量、状态转换矩阵与 WorldPack 正交契约（含修改前五问）
    │   ├── [正在进行]造梦工坊创作体系与原著Wiki规范建设方案.md # 【活跃方案】创作体系三阶段总控方案（阶段一 DreamForge 创作体系 v1.0 已定稿，阶段二/三延后）、SSOT 职责总账与延后待办登记
    │   └── archive/                           # 【已完成方案历史归档（27 份）】（更早期 v0.4.x 方案与讨论稿已入 Git 历史清理）
    │       ├── [已完成]v0.17.0共享世界设定与独立开局场景Scenario架构设计方案.md # 【2026-12-24 已验收归档】WorldPack → Scenario → Opening 三层独立开局架构、scenarioIds 隔离、150 路由、JSON v6 与 26 项 Linter（WP=7 / SAVE=11）
    │       ├── [已完成]全仓工程化加固、局域网鉴权闭环与冗余清理施工方案.md # 【2026-12-22 已验收归档】Batch 1–6：日志64KB死锁修复、局域网Cookie鉴权(方案A)、入参Zod与500脱敏、OPEN_LOOP局部更新、constant单源化、冗余路由/死代码清零、安全响应头与工作区React.lazy按需拆包（零Schema / 144路由）
    │       ├── [已完成]全站缺陷修复、交互打磨与术语统一施工方案.md # 【2026-12-22 已验收归档】Batch 1–6：P1 实锤 Bug、清空语义、未保存拦截、触屏 ≡ 拖拽/窄屏布局、全站术语大一统与去黑话（零 Schema / 144 路由）
    │       ├── [已完成]HYPNO-LINK应用插件移植施工方案.md # 【2026-12-19 已验收归档】独立全栈应用插件 plugins/hypno-link/（零 Schema 变更 / 三层存储 / 异步心声附件 / R1-A~F & V2 双端实机通过）
    │       ├── [已完成]造梦工坊v0.16应用插件系统架构与施工方案.md # 【v0.16.0 已验收归档】全栈应用插件体系：共享宿主子进程、方案B硬链接降级、18条路由、Termux跨平台与P1–P10铁律（SAVE=10 / 142路由）
    │       ├── [已完成]应用界面与阅读体验调整施工方案.md # 【2026-12-19 已验收归档】模型/日志/上下文总览/创作工坊/透明气泡/正文主笔/书架 UI 调整（零 Schema 变更）
    │       ├── [已完成]造梦工坊v0.15全局面具库、主角档案解耦与User占位符全链路施工方案.md # 【v0.15.0 已验收归档】全局面具库、主角档案解耦、L0 面具注入与 {{user}} 全链路贯通（WP=6 / SAVE=9 / 124 路由）
    │       ├── [已完成]造梦工坊v0.14创作工坊减负重组、开场白覆盖与叙事模式透明化施工方案.md # 【v0.14.0 已验收归档】作品档案瘦身、外观合入、玩法开关合卡、开场白稀疏覆盖、叙事模式透明化（WP=5）
    │       ├── [已完成]造梦工坊v0.13全站交互打磨、灵感提示词升维与预设工坊重构施工方案.md # 【v0.13 已验收归档】目录三合一、灵感助手三人格、行动选项5风格、透视镜重构、术语统一与预设/开场白手动保存
    │       ├── [已完成]造梦工坊v0.12缓存诊断、可溯源卷宗与精准历史取证施工方案.md # 【v0.12 已验收归档】缓存断点诊断 + 窗口观测 + 可溯源 L2 卷宗 + 逃生舱索引与 Copilot 有界多跳取证
    │       ├── [已完成]造梦工坊v0.11创作体验、工坊架构与多协议引擎优化施工方案.md
    │       ├── [已完成]上下文与记忆架构优化方案与反过度设计审计.md
    │       ├── [已完成]造梦工坊v0.5线性时间线与回合聚合重构方案.md
    │       ├── [已完成]造梦工坊v0.6上下文生命周期原子化工程加固方案.md
    │       ├── [已完成]造梦工坊v0.7统一世界引擎与状态记忆演进方案.md
    │       ├── [已完成]造梦工坊v0.8创作扩展接口与确定性结算演进方案.md
    │       ├── [已完成]造梦工坊UI布局与创作工坊信息架构改造方案.md
    │       ├── [已完成]造梦工坊v0.9上下文协议净化、场记流控与三段式写作预设优化方案.md
    │       ├── [已完成]造梦工坊全站缺陷修复精确方案（创作工坊、正则预设与上下文生命周期）.md
    │       ├── [已完成]造梦工坊世界包工坊减负、隐形上下文补全与交互升级方案.md
    │       ├── [已完成]造梦工坊全站前端UI美学、交互减负与系统设置剧情档案重构方案.md
    │       ├── [已完成]造梦工坊系统设置减负、外观行为快捷面板与模型设置重构方案.md
    │       ├── [已完成]造梦工坊创作工坊极简重构与上下文统一词条化方案.md
    │       ├── [已完成]造梦工坊记忆召回算法与精确检索升维方案.md
    │       ├── [已完成]造梦工坊剧情推进与演绎演进方案.md
    │       ├── [已完成]造梦工坊创作体验、上下文与架构优化施工方案.md
    │       └── [已完成]造梦工坊核心大文件渐进式模块化拆分规划方案.md
    └── reports/
        ├── v0.16.0原创三范式叙事基线实测报告.md     # 【v0.16.0 叙事基线实测】3 张纯原创微型验证卡（24 真实回合 + 物理分叉对照）实测证据与四层归因
        ├── 造梦工坊v0.16.0独立复核与验收报告.md     # 【v0.16.0 当前验收主报告·已闭环放行】两轮独立复核查漏补缺（R-01 ~ R-38）与 PL-23 补测闭环记录
        └── archive/                           # 【阶段主验收与基准报告归档（9 份）】（早期 v0.4.x / v0.5.0 中间报告已入 Git 历史清理）
            ├── Phase5首轮压测报告与二轮记忆架构升维方案.md
            ├── v0.6.0上下文生命周期原子化工程加固验收报告.md
            ├── v0.8.0创作扩展接口与确定性结算验收报告.md
            ├── v0.8.0UI布局与创作工坊改造验收报告.md
            ├── v0.9.0上下文协议净化、场记流控与三段式写作预设验收报告.md
            ├── 造梦工坊创作体验与上下文优化验收报告.md
            ├── 造梦工坊v0.10.0独立复核与缺陷清单.md
            ├── 造梦工坊v0.11.0独立复核与验收报告.md
            └── 造梦工坊v0.12.0独立复核与验收报告.md
```

---

## 二、测试与压测命令速查（`cd 造梦工坊` 后执行）

### 1. 日常研发与快速回归

| 命令 | 脚本路径 | 耗时与消耗 | 用途 |
| :--- | :--- | :---: | :--- |
| `pnpm run verify:all` | `package.json` | 耗时随环境变化，含 Jev 探测 | **全量回归**　`tsc --noEmit` + `lint:worldpack` + `test:text-llm` + `invariants` + `batch-d` + `lifecycle` + `rollback` + `v2` + `test:plugins` + `phase3` + `phase4` + `vite build`。套件使用隔离目录与端口串行运行 |
| `pnpm run plugin:check` | [check-plugin.ts](../scripts/suites/check-plugin.ts) | ~1s / 无 API | **应用插件静态检查**：目录与 `manifest.id` 大小写全等、Manifest Schema、入口存在性与安全相对路径、`node --check` 语法检查、禁区模式扫描（子进程/SQLite/浏览器存储/eval/allow-same-origin/宿主密钥）；可传 `plugins/<id>` 或 `plugins` 目录 |
| `pnpm run df` | [studio-cli.ts](../scripts/suites/studio-cli.ts) | 即时 / 无模型费 | **创作工坊本地 CLI**：复用 [studio-bridge.ts](../scripts/suites/studio-bridge.ts)，支持离线校验（WorldPack JSON v6 / Preset v5）、插件脚手架与体检，以及通过 HTTP API 增量管理场景/词条/关系/开场白、运行 26 项 `lint` 与 0 费 `simulate`（支持 `--scenario` / `--opening`，不直连 SQLite） |
| `pnpm run canon:wiki` | [canon-wiki-cli.ts](../scripts/suites/canon-wiki-cli.ts) | 即时 / 无模型费 | **原著 Wiki 通用离线 CLI**：复用 [canon-wiki-lib.ts](../scripts/suites/canon-wiki-lib.ts)，支持 `validate`（结构/权限隔离/原文短引逐字验真/偏序环检测/盲测冻结哈希）、`slice`（reader/objective/epistemic 三视角历史切片）、`render`（单源渲染 Markdown Wiki）与 `trace-impact`（离线溯源影响扫描） |
| `pnpm run test:canon-wiki` | [verify-canon-wiki.ts](../scripts/suites/verify-canon-wiki.ts) | ~2s / 无模型费 | **原著 Wiki 参考原型脱敏夹具回归（T1–T12，可选参考原型）**：仅覆盖参考原型基本路径；独立审阅已确认的 9 项未覆盖缺陷登记于总控方案阶段二延期清单，待后续进入 Wiki 实施阶段再统一修补 |
| `pnpm run mcp` | [studio-mcp.ts](../scripts/suites/studio-mcp.ts) | 常驻 stdio / 无模型费 | **零依赖 Stdio MCP Server**：暴露 17 个高内聚创作工坊工具（JSON-RPC 2.0 NDJSON，含 `df_worldpack_scenarios`），供 Claude Desktop / IDE Agent 安全操作创作工坊 |
| `pnpm run test:studio-tools` | [verify-studio-tools.ts](../scripts/suites/verify-studio-tools.ts) | ~6s / 无模型费 | **创作工坊工具链隔离回归**：T-Bridge 离线校验与插件脚手架、T-CLI 子进程端到端、T-MCP 真实 stdin/stdout NDJSON 协议交互与鉴权 401 验证 |
| `pnpm run test:plugins` | [verify-plugins.ts](../scripts/suites/verify-plugins.ts) | ~20s / 无真实模型费 | **v0.16 应用插件系统回归 PL-01 ~ PL-25**：事务 A 原子落盘、重放与到期、删回/重续/分叉/重抽场记/切开场白、媒体 Range 与孤儿清理、插件禁用/删除、心跳超时熔断、Copilot 并行附件、隔离与安全模式、两轮主审核补测（PL-23），以及工程化补完回归（PL-24 服务端 SDK 闭环/`plugin.state_updated`/`prose_done.pluginStates`/启用集过滤 与 PL-25 前端 Runtime SDK/`{ update, unmount }` 原地句柄/子模块语法检查）；全程隔离临时目录与本地 Mock LLM |
| `pnpm run test:hypno-link` | [verify-hypno-link.ts](../scripts/suites/verify-hypno-link.ts) | ~15s / 无真实模型费 | **HYPNO·LINK 应用插件专项回归（R1-A ~ R1-F）**：8 术式状态转换、预算裁剪与空闲 0 字节、隔离服务端配置/清空/心声附件/STALE_TASK_TOKEN/删回/重续/分叉/删除插件、前端视图与控制器运行时回归、`host_process` 子进程冒烟与前端静态契约；全程隔离临时目录与本地 Mock LLM |
| `pnpm run server:restart` | [restart-server.ts](../scripts/suites/restart-server.ts) | ~2s / 无 API | **统一服务重启与健康核验**：停止当前监听端口旧进程、后台启动新版 `src/server/index.ts`（控制台日志统一写 `logs/server-console*.log`）并轮询 `/api/health` HTTP 200 |
| `pnpm run typecheck` | — | ~2s / 无 API | 全量 TS 类型检查（覆盖 `src/` 与 `scripts/`） |
| `pnpm run build` | — | ~4s / 无 API | Vite 前端打包 + TS 校验 |
| `pnpm run test:quick` | `scripts/suites/*` | ~45s / 无主笔费 | **推荐日常门禁**：H-1–H-12 加固对抗 + v2 记忆回归 + Phase 3 CRUD + Phase 4 沙盒/ST 零污染 + Phase 5 千轮检索与 0 硬编码（Phase 5 需先 `pnpm run bench:build` 重建基准库） |
| `pnpm run test:lifecycle` | [verify-lifecycle-hardening.ts](../scripts/suites/verify-lifecycle-hardening.ts) | ~15s / 无模型费 | **v0.6.0 生命周期加固对抗套件 H-1–H-12**：HTTP 并发锁/分叉/回滚、受保护槽防 `setValue`、7 入口统一准入、Deep Cast 同步、`domain_events.layer`、L2 非空与 abort 截断、Turn-0 切开篇全清、前端单调 reducer 与无损单飞 `uiState` |
| `pnpm run test:v2` | [verify-memory-v2.ts](../scripts/suites/verify-memory-v2.ts) | ~5s / 无模型费 | 当前 Schema v11 守卫、`#1–#9`、隐患 `A–E`、Batch 6A/6B/6C + Batch 7 + v0.4.7 审查修复 + 互斥锁 **19/19** |
| `pnpm run test:rollback` | [verify-timeline-rollback.ts](../scripts/suites/verify-timeline-rollback.ts) | ~5s / 无模型费 | **v0.5.0 线性时间线与回滚对抗套件 R-T1–R-T9**（50 切点全表清零与前缀等价、1200 轮深链单句级联、重续零未来泄露、中止/失败/冲突无损、迟到 Pass 3/UI CAS/`SaveBusyError`、`VACUUM INTO` 物理分叉隔离、L2 防重/Abort/人工记忆锁、切开篇清 Copilot、Copilot Abort+Await 与状态清理） |
| `pnpm run test:lifecycle-live` | [verify-live-context-lifecycle.ts](../scripts/suites/verify-live-context-lifecycle.ts) | ~6m / 真实模型 | **v0.5.0 真模型上下文生命周期全链路（Live A–E）**：实跑 T1–T3 金丝雀→物理分叉推进→`deep` 重续零旧档/快照泄露→物理回滚状态等价+真 Copilot 零未来泄露+重开推进；加 `-- --with-http` 并发测 `127.0.0.1:3789` HTTP 400/409 `SAVE_BUSY`/`REVISION_CONFLICT` 与切开篇清理 |
| `pnpm run test:text-llm` | [verify-text-llm.ts](../scripts/suites/verify-text-llm.ts) | ~1s / 无模型费 | **v0.11 三协议文本 LLM 离线回归**：本机 Mock Server 验证 `anthropic_messages` / `openai_chat` / `openai_responses` 非流式与缓存 Usage、严格 JSON、SSE Thinking 隔离、`response.failed`、4xx 不重试、`AbortSignal` 与 `draftModels` 无副作用探测 |
| `pnpm run test:invariants` | [verify-invariants.ts](../scripts/suites/verify-invariants.ts) | ~15s / 无主笔费 | **核心契约对抗测试 T1–T105**（覆盖生命周期/WorldPack v7/Save v11/Preset v5 单一真源契约、PMI+PPR/逃生舱 T46–T49、剧情推进与双形态呼吸导演 T50–T55、场记严审重抽/动态主角持有/身份隔离/长档窗口外重抽 T56–T63、缓存诊断/卷宗锚点/多跳取证与畸形环境变量安全降级 T64–T68、v0.13 交互契约 T69–T73、v0.14 创作工坊重组/叙事模式真值表 T74–T77、v0.15 `{{user}}` 全链路/全状态对齐/L0 同源与面具冻结隔离 T78–T83、v0.16 插件 L2 隔离/确定性重放/附件版本解耦/分叉媒体隔离 T84–T87、全站缺陷修复与清空/封顶/收据序列化回归 T88、`OPEN_LOOP_UPSERTED` 局部更新保真与 `evaluateEntityAccess` 准入矩阵回归 T89，基线实测四项通用缺陷回归 T90：`pendingCue` 失效清理与 `breathe` 去火花、`currentFocus` 显式清空、跨区对齐与 Pass 3 JSON 单次重试，以及 v0.17 Scenario 架构回归 T91–T105：双场景零串线、`scenarioIds` 隔离与不压缩、第 0 回跨场景切换、`/simulate` 等价与 `baseSaveId` 守卫、删除场景 409/400 守卫、JSON v6 闭环与 v5 拒收、分叉继承 `scenario_id`、26 项 Linter 新规则、原子创建与最后开场白保护、独占资产禁止自动共享、离线升级脚本、升格默认隔离、同阶段金丝雀零泄露、极简最小能力包体检） |
| `pnpm run test:batch-d` | [verify-batch-d.ts](../scripts/suites/verify-batch-d.ts) | ~4s / 无模型费 | **v0.7 Batch D 全栈体验闭环验收**：5 套开局模板创建与 0 error/warn 体检、确定性 `state-events` 微调与模块休眠/指令核销、实体/NPC 固化升格与 409 重名防线/显式 `merge`、`POST /api/worldpacks/:id/lint` 无副作用草稿预检 |
| `pnpm run lint:worldpack` | [lint-worldpacks.ts](../scripts/suites/lint-worldpacks.ts) | ~1s / 无 API | WorldPack **26 项**静态契约体检门禁（v0.17 新增 `UNKNOWN_SCENARIO_REF` / `SCENARIO_WITHOUT_OPENING` / `SCENARIO_STATE_INVALID`；`error=0` 方可通过；严格零向后兼容，旧版结构直接抛出 `SchemaVersionError` 失败） |
| `pnpm run upgrade:assets` | [upgrade-local-assets-v4.ts](../scripts/suites/upgrade-local-assets-v4.ts) | ~2s / 无 API | 本地资产 v3/v4→WP v4 / Preset v5 离线升级：先 `VACUUM INTO` 热备至 `data/backups/pre-v011-*`，迁移特殊篇幅/词表至专属预设并清理 `ui-state.json` 已淘汰主题；不读写真实存档 |
| `pnpm run upgrade:assets-v7` | [upgrade-local-assets-v7.ts](../scripts/suites/upgrade-local-assets-v7.ts) | ~1s / 无 API | 显式路径 `.worldpack.sqlite`（`v6 → v7`）离线升级工具：必须传输入文件（默认输出独立 `.v7.worldpack.sqlite` 或通过 `--out <新路径>` 指定，严禁原地覆盖），含旧 `initialStateOverrides` 的开场白默认跳过并出报告，加 `--split-overrides` 拆分为独立 Scenario |

### 2. 分阶段全量套件（含真实 LLM 主笔/场记调用）

| 命令 | 脚本路径 | 覆盖范围 |
| :--- | :--- | :--- |
| `pnpm run test:phase1` | [verify-phase1.ts](../scripts/suites/verify-phase1.ts) | P1.0–P1.5（`4→8`/`6→12` 分区、别名归一化、乐观锁、L2 归档、21 轮实跑 + 润色重场记；可加 `-- --skip-live-writer` 跳过主笔） |
| `pnpm run test:phase2` | [verify-phase2.ts](../scripts/suites/verify-phase2.ts) | WorldPack v7、核心文件 0 硬编码、Preset v5 五槽编译器、三作用域规则、RouterProvider、纯原创科幻卡实跑 |
| `pnpm run test:phase3` | [verify-phase3.ts](../scripts/suites/verify-phase3.ts) | 全源码 0 硬编码、M1-0 150 条独立静态路由清单（v0.17 移除 `PATCH /initial-state` 并新增 7 条 Scenario 路由）与双实例隔离、3 套核心主题皮肤切换、全套 REST CRUD、`PUT /presets/:id/default` / `409 PRESET_IN_USE` / `LAST_MODULE_PROTECTED` / JSON v6 `scenarios[]` / `bundledPreset` 导入导出与 v5 拒收、Preset v5 CRUD/Preview、`tree?toc=1`/`search?matchIn`/收藏过滤、PATCH 批量草稿/场景初始态 `initialStatePatch`/`sidebarDefaultOpen`/模型连通体检端点，v0.16 `[3.6]` 缺陷修复全链路 HTTP 回归，以及工程化加固 R1（局域网无状态 Cookie 鉴权闭环与限流、预设强删回退、损坏存档 `unreadableSaves`、严格 Zod 与畸形 JSON 统一 400、500 脱敏 `requestId`、词条仅认 `activationPolicy`） |
| `pnpm run test:phase4` | [verify-phase4.ts](../scripts/suites/verify-phase4.ts) | 全源码 0 硬编码、iframe 沙盒审计、SDK 编译、7 种组件 React 渲染与 Markdown 降级、P4-R2/R4 三切片隔离与折叠、M2-0/M2-1 三切片/开场白同源预览/玩法开关合卡/叙事模式源码防线、DAG 投影、ST 原有资产零污染 |
| `pnpm run test:phase5` | [verify-phase5.ts](../scripts/suites/verify-phase5.ts) | 105 文件 0 硬编码 + `tiered_auto/adaptive` + 1000 轮三线高潮/隐喻/10 负例 + 千轮真主笔校准（可加 `-- --skip-live-writer`） |
| `pnpm run playtest` | [smoke-playtest.ts](../scripts/suites/smoke-playtest.ts) | 单轮隔离实机冒烟：真实存档只读 `VACUUM INTO` + 临时 `data/`，验证主笔流式与真实场记闭合，源存档零修改 |

### 3. AI 源码上下文导出

- **命令**：`pnpm run export:ai`，脚本 [export-source-for-ai.ts](../scripts/suites/export-source-for-ai.ts)，无 API 调用。
- **默认范围**：`src/` 运行时源码（不含 `src/server/importers/`）、构建配置、`.env.example`、工程总纲/架构/交接/文档索引、核心契约文档及导出脚本本身。
- **可选范围**：`--with-tests` 附加回归测试；`--with-importers` 附加作品专用导入器；`--all-docs` 附加全部历史设计/验收文档；`--output <路径>` 自定义输出。
- **安全边界**：永不读取 `.env`、运行设置、存档、数据库、日志、依赖、构建产物与基准数据；默认输出 `data/ai-context/dreamforge-source.txt`，已加入 `.gitignore`。

### 4. 千轮基准建库与深度压测（`scripts/benchmarks/`）

| 命令 | 脚本路径 | 用途 |
| :--- | :--- | :--- |
| `pnpm run bench:build` | `build-p5-datasets.ts` + `build-p5-r2-dataset.ts` | `--force` 重建三份 1,000 轮基准 SQLite（使用当前 `SaveStore` Schema v11，含 4096 维真实向量） |
| `pnpm run bench:exams` | [eval-p5-r2-writer-exams.ts](../scripts/benchmarks/eval-p5-r2-writer-exams.ts) | 200/500/999 轮 `6→12` Token 曲线 + 3 场千轮真主笔大考（输出 `p5-r2-writer-exams-latest.json`） |
| `pnpm run bench:r2` | [eval-p5-r2-matrix.ts](../scripts/benchmarks/eval-p5-r2-matrix.ts) | 48 题 8 维度单并发纯净消融矩阵（Exp 1–4；可加 `-- --skip-step5`） |

> **2026-11-30**：`bench:xml-ab` 已按用户拍板整体移除（脚本、`package.json` 入口与两份基线 JSON 一并删除）——粗粒度 XML 标签实测总开销仅数百 token（200/500/999 轮 +134/+348/+677 tok），0.5% 相对阈值门禁收益过低且造成 999 轮卡线误报；XML 标签结构断言仍由 `test:v2` 覆盖，历史实测数据已随 `v0.4.4` 验收报告归档于 Git 历史。

---

## 三、基准数据库与原始 JSON 归档清单（`data/benchmarks/`）

- **1,000 轮 SQLite 基准库**：历史 v2 归档已清理；需要重建当前 Schema v11 千轮基准库时执行 `pnpm run bench:build --force`（需本机配置可读小说原文目录）。
- **原始 JSON 评测存档**：
  - [p5-r2-writer-exams.v042-spark.json](../data/benchmarks/p5-r2-writer-exams.v042-spark.json)（v0.4.2 `spark-x2.6` 三场大考基线）
  - [p5-r2-writer-exams.v043-step5.json](../data/benchmarks/p5-r2-writer-exams.v043-step5.json) ｜ [p5-r2-writer-exams-latest.json](../data/benchmarks/p5-r2-writer-exams-latest.json)（v0.4.3 基线 vs v0.4.4 `step-5` 三场大考实测）
  - [p5-r2-final-prod48-report.json](../data/benchmarks/p5-r2-final-prod48-report.json) ｜ [p5-r2-eval-report.json](../data/benchmarks/p5-r2-eval-report.json) ｜ [p5-retrieval-matrix-report.json](../data/benchmarks/p5-retrieval-matrix-report.json)

---

## 四、v0.4.8 收尾状态（2026-11-28 契约工程化 + 全量缺陷修复验收）

- **契约与防线落地**：沉淀 [CONTEXT_AND_WORLDPACK_CONTRACT.md](./design/CONTEXT_AND_WORLDPACK_CONTRACT.md)（6 条数学不变量、8 态转换矩阵与 WorldPack 正交契约）并在根目录 `AGENTS.md` 确立 Rule 10 改动前门禁；落地通用 [worldpack-linter.ts](../src/shared/worldpack-linter.ts)（8 条契约规则）及 `GET /api/worldpacks/:id/lint` 端点。
- **方案进度**：`v0.4.8 全量审查缺陷修复精确方案`（已于 Git 历史归档，Batch A1–A5、B1–B4、C1–C6、D1 共 **16 项实修**，全程零破档保持 `SAVE_SCHEMA_VERSION = 5`）全部实施并通过验收。
- **离线全量门禁（7/7 退出码 0）**：`typecheck`、`build`（1633 modules + tsc）、`test:v2`（19/19）、`test:invariants`（T1–T11）、`lint:worldpack`（《姜大人》0 error / 0 warn / 4 info）、`test:phase3`（4/4，70 源码文件 0 硬编码）、`test:phase4`（5/5，外部历史归档零污染）。
- **隔离沙盒真 API 冒烟（5/5 通过）**：基于 `$env:TEMP` + `VACUUM INTO` 热备副本与真实 `step-5` 验证 A2 墓碑重压 `RESURRECTED_RED_JADE=false`、B1 `6→12=>8→16` 桥接与第 24 回真压缩自愈、B3 深谋导演 `effort=high`、A4 Copilot 中止隔离、C5 精修/上帝指令；原存档零写入，临时目录已清理。
- **数据与运行态**：`data/saves` 保留最新 v5 存档；若 `127.0.0.1:3789` 尚运行旧版构建进程，按需重启即可切换为最新 `v0.4.8` 编译产物。默认滚动策略仍为 `lock_turn_start`，思维链物理不进上下文。

---

## 五、v0.4.8 源码复审（2026-11-28）

- **复审主报告**：`v0.4.8源码复审与聊天上下文生命周期专项报告.md`（已于 Git 历史归档；只读复审，未改源码与原存档；临时夹具已删除）。
- **总体结论**：主笔 Pass 0–3 上下文没有旁支/未来/已删内容污染，6 条上下文不变量成立；未发现 P0/P1。v0.4.7 的 A1–D1 修复在 v0.4.8 代码中确认生效。
- **待决策修复**：
  - **P2-1**：`user_edit` 复活已故人物后未清理墓碑与死亡 CSE，形成“活人 + 永久墓碑 + CSE已故”持续矛盾（夹具复现）。
  - **P2-2**：重抽非头回合场记期间发送新回合，新回合的 `stateBefore` 可能读到重抽前旧状态（源码推断，条件性竞态）。
- **待拍板/边界项**：Copilot 话题历史未按分支/回卷过滤（P3-1）；序幕空正文占位缺口（P3-2）；切档 gap 桥接与召回重复（P3-3）；`scheduledEvents` 无消费态（P3-4）；单条记忆预算与玩家输入无上限（P3-5）；`EntityCanonicalizer` state 参数多数调用点传初始状态（P3-6）。
- **回卷/删除语义**：主笔状态回滚由事件溯源血统投影天然保证；当前缺少“删除回合”入口与旧未来物理清理，现有“重续”只保留旧版本于 DAG。详见 Git 历史报告第七节。
- **本轮已跑门禁**：`typecheck`、`test:invariants`（T1–T11）、`test:v2`（19/19）、`lint:worldpack`（0 error / 0 warn / 4 info）；真实 LLM/浏览器/多标签并发未覆盖。

---

## 六、v0.4.9 复审缺陷修复收尾（2026-11-28）

- **方案进度**：`v0.4.9 复审缺陷精确修复方案`（已于 Git 历史归档，R1–R5）全部实施，维持 `SAVE_SCHEMA_VERSION = 5` / `WORLDPACK_SCHEMA_VERSION = 1` / `CANON_SCHEMA_VERSION = 1` 零破档。
- **实修清单**：R1 恢复默认 `adaptive` 模式长档（>36 归档记忆）快模型 Query Rewrite；R2 `user_edit` 复活同步清墓碑与死亡 CSE/delta，非人工复活墓碑彻底拦截；R3 第 0 回序幕空正文 Pass 2 / Copilot 同源安全占位；R4 非头回合重抽与发新回/Copilot 全档场记收敛等待（支持 `AbortSignal`）+ 编辑/重抽写接口 `turnPipelineGate` 守卫 + 重抽期前端禁发；R5 `/manual-event` 与深谋导演归一化回调复用当前 `state`。
- **回归门禁（6/6 退出码 0）**：`typecheck`、`test:invariants`（T1–T14 全绿）、`test:v2`（19/19）、`lint:worldpack`（《姜大人》0 error / 0 warn / 4 info）、`test:phase3`（4/4，70 源码文件 0 硬编码）、`test:phase4`（5/5，外部历史归档零污染）；`pnpm run build` 通过后已重启 `127.0.0.1:3789` 并核验 `GET /api/health` 返回 `v0.4.9`。
- **明确不做**：召回排除切档 `gapTurnIds`（P3-3）、回卷自动清空 Copilot 历史（P3-1）、`<due_events>` 剔除 `openLoops`（P3-4 后半）、单条记忆 160K 裁剪（P3-5）与其余 4 处 `projectStateAt` 前置构造（P3-6）均按方案驳回清单保持原状。

---

## 七、v0.5.0 线性时间线、物理回滚、覆盖重续与独立分叉重构（2026-11-29）

- **方案文档**：[v0.5 线性时间线与回合聚合重构方案](./design/archive/[已完成]造梦工坊v0.5线性时间线与回合聚合重构方案.md)（`SAVE_SCHEMA_VERSION = 6`，原 v5 存档已热备至 `data/backups/v049/`）。
- **核心架构演进**：
  1. **单根单链聚合根**：彻底移除 `branches` 表、`activeBranchId`、`branchId`、同库多分支与兄弟版本 `< 1/2 >` 切换；`turns` 经 `parent_id UNIQUE ON DELETE NO ACTION DEFERRABLE` + `uq_turns_single_root` 保障单线连续性，派生表全部外键 `ON DELETE CASCADE` 并由 `trg_turns_after_delete` 同时清理 `turns_prose_fts` 与 `memory_l1_fts`。
  2. **三项核心操作**：① **删除/回滚**（`DELETE /api/saves/:id/turns/:turnId`）硬删 `turn_index >= N` 并将 `userInput` / `directorNote` 同事务还原进 `ActionDock`；② **覆盖重续**（`POST /api/saves/:id/regenerate/stream`）先严格基于 `parent(N)` 生成，成功后再原子替换 `>= N`，失败/中止/冲突旧线无损保留；③ **独立分叉**（`POST /api/saves/:id/fork`）以 `VACUUM INTO` + `configureForkedClone` + WAL checkpoint 克隆为独立 `.sqlite` 并自动切入。
  3. **并发与 UI State CAS**：服务端统一 `SaveMutationCoordinator` 互斥锁返回 HTTP 409 `SAVE_BUSY`；`save_meta.timeline_revision` 守卫并发与 Copilot 上下文失效；存档级阅读锚点与草稿迁入 SQLite `save_ui_state (id=1)` 并由 `baseTimelineRevision` 防旧竞态覆盖。
- **全量门禁与真模型闭环验收（2026-11-29 深度审查收尾）**：验收结果已并入 `v0.5.0 二次复测报告`（已于 Git 历史归档）。完成 8 项边界并发实修（`BEGIN IMMEDIATE` 写事务、切开篇清 Turn 0 Copilot、`user`/`user_deleted` 人工记忆防覆写、L2 重叠/Abort 防线、Copilot `abortAndWait` 排空、写端点 `409 SAVE_BUSY` / `waitForSaveIdle`、前端同 revision 刷新与首问建题防覆盖），并通过全部 12 项自动化与全真模型套件（`typecheck`、`build`、`test:rollback` R-T1–R-T9、`test:invariants` T1–T14、`test:v2` 19/19、`lint:worldpack`、`test:phase1`–`phase5`、`playtest`、`test:lifecycle-live -- --with-http`）及 `http://127.0.0.1:3789` 真实回合浏览器 E2E。

---

## 八、v0.5.0 上下文生命周期二次复测与门禁盲区审查（2026-11-29）

- **二次复测报告**：`v0.5.0上下文生命周期二次复测与门禁盲区审查报告.md`（已于 Git 历史归档；只读审查，未改源码；临时夹具与临时存档已清理）。
- **补充实测**：`typecheck`、`build`、`test:rollback` R-T1–R-T9、`test:invariants` T1–T14、`test:v2` 19/19、`test:phase1`–`phase5`、`test:lifecycle-live`、`playtest`（R1 通过，R2 真模型空正文）、HTTP 现场 400/409/SAVE_BUSY 探针、专项 L2 + turbo↔deep live、`lint:worldpack`。
- **总体结论**：未发现 P0/P1；主链路无未来/删除回合泄露。新增 **2 个条件性 P2**：deep `presentCharacters` 绕过实体 `triggers` 硬门控；头回合“重场记”让手动 `user_edit` 事件被新 chronicler 事件反序覆盖。另有 L2 空摘要、Pass3 缺字段事件静默丢弃、deep cast 同步不完整、前端旧 revision 回写/草稿耐久性等 P3。
- **deep→turbo 补测（2026-11-29）**：真实 deep 正常追加 → turbo 在默认 6→12 边界（11 合成回 + L2[0..6]）通过；deep 增删 cast 的 Inspector/routing 缺口实测；trigger 门控角色在 deep 当回合真机泄密，turbo 续场仅在场名单残留、卡片/激活仍被 P0 挡住；deep 回合物理回滚状态等价。
- **门禁限制**：Live 仅 3 回合且无 L2；Turn 3 Pass3 超时降级仍全绿；deep JSON 失败回退未被断言；Phase1 为 20 合成 + 1 真、Phase5 为 1000 合成 + 1 真；Playtest R2 真实空正文；trigger/mode/L2 边界已由本轮补测覆盖，仍需补 12 回合真实自动归档、浏览器端长档与 deep 移除 cast 高分回拉。

---

## 九、v0.6.0 上下文生命周期原子化工程加固（已全量实施并封板验收）

- **方案与主报告**：[[已完成]造梦工坊v0.6上下文生命周期原子化工程加固方案.md](./design/archive/[已完成]造梦工坊v0.6上下文生命周期原子化工程加固方案.md) ｜ [v0.6.0上下文生命周期原子化工程加固验收报告.md](./reports/archive/v0.6.0上下文生命周期原子化工程加固验收报告.md)（线上运行 `DreamForge v0.6.0` / `SAVE_SCHEMA_VERSION = 7`）。
- **已落地 5 道工程闸门**：
  1. `SaveLifecycleService` 4 类封闭写策略内核（`appendOrReplaceTimeline` / `truncateTimeline` / `snapshotClone` / `mutateContentInPlace` + `deleteSaveCompletely`）与 `AftermathQueueManager` 闭环；
  2. 唯一实体准入/渲染/上下文帧核（`src/server/engine/context/`）+ `EntityCanonicalizer` 仅限角色；
  3. Schema v7（`domain_events.layer` 0/1/2 分层主键、`content_revision`、L2 非空 `CHECK`）+ 投影器受保护槽双层防线与 LLM 边界闸门；
  4. 前端单调 `saveStateReducer.ts` + 无损单飞 `uiState.ts` 刷盘状态机；
  5. 新增 H-1–H-12 离线 HTTP 并发与负例对抗套件（`test:lifecycle`）及 `test:lifecycle-live -- --with-http` / 实机浏览器全链路 E2E 验收通过。
- **后续演进**：[[已完成]造梦工坊v0.7统一世界引擎与状态记忆演进方案.md](./design/archive/[已完成]造梦工坊v0.7统一世界引擎与状态记忆演进方案.md)（`v0.7-rev4`；Batch A+B+C 已正式验收并合入核心契约，当前 `SAVE=8 / WP=2 / CANON=1`，下一阶段 Batch D）。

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
- **已实测**：`typecheck`、`build`、`lint:worldpack`（0 error）、`test:invariants`（T1–T34）、`test:batch-d`、`test:lifecycle`、`test:rollback`、`test:v2`、`test:phase3`（含 `/simulate`、0 硬编码）、`test:phase4`；Playwright 浏览器实机覆盖扩展微件 / 规则试演台 / `StateEffectEditor` / `action_popover` / 暂存胶囊 / `TurnCard` 徽章；`step-5` 真模型回合冒烟通过；服务重启后 `GET /api/health` 返回 `v0.8.0` HTTP 200。详见 [v0.8.0 验收报告](./reports/archive/v0.8.0创作扩展接口与确定性结算验收报告.md)。
- **夹具/离线复现**：`/state-events` 与 `/turns/stream` 的 400/409、`/simulate` 全分支均为进程内 Hono `app.request` 夹具；Pass 1/2/3 提示词注入另有离线组装断言（LLM stub）。
- **未覆盖**：`test:phase1` / `phase2` / `phase5` / `playtest` / `test:lifecycle-live` 本轮未重跑；多标签页并发未做。上述项目不属于 v0.8-lite 收口门禁，相关生命周期边界由既有离线套件覆盖。

---

## 十二、UI 布局与创作工坊信息架构改造（Batch UI-1 / UI-2 / UI-3 · 已全量落地验收）

- **方案与主报告**：[[已完成]造梦工坊UI布局与创作工坊信息架构改造方案.md](./design/archive/[已完成]造梦工坊UI布局与创作工坊信息架构改造方案.md)（全部 `[√]`） ｜ [v0.8.0UI布局与创作工坊改造验收报告.md](./reports/archive/v0.8.0UI布局与创作工坊改造验收报告.md)。
- **改造范围**：纯前端布局、信息架构、高频交互减负与 **BUG-1 ~ BUG-5** 根治（`src/web/` 13 处改动 + 新增 `WorldPackVisualAssetsSection.tsx`）；零后端 API、Schema、Pass 0–3、状态投影或 WorldPack 契约改动，零浏览器业务存储。
- **已验收落地**：聊天顶栏仅 `play` 显示并收编桌面端右上角悬浮胶囊；移动端混合导航（聊天沉浸隐藏、非聊天 4 页常驻且与吸底保存条零遮挡）；剧情档案与回合透视原地切档；`TurnCard` 悬停 3 键 + `⋯` 中文菜单、新建会话弹窗顶部选作品、`SandboxDrawer` 概览与 `AppearancePanel` 瘦身；创作工坊固定 2 行壳（世界包 5 页签 + 视觉资产合流 + 试演台/微件宽抽屉 + 统一吸底条与切片隔离；写作预设 2 页签 + 无存档禁用态 + 正文规则指定作品显式选择器 + 预览抽屉）；系统设置辅助 4 路模型折叠、统一吸底保存条与脏卡「保存并测连通」先落盘再探测；全局统一 `pushToast`；移除 `v0.4` 并修正体检文案 18→21 项。
- **验证证据**：`typecheck`、`build`、`test:phase3`（91 文件 0 硬编码）、`test:phase4` 全绿；隔离临时环境（`127.0.0.1:3791`）Playwright 桌面 `1440×900` + 移动端 `390×844` 全链路 E2E **46/46 项通过**（含 BUG-1~BUG-5、真模型 `PATCH → test-models` 顺序实测与 9 张暗夜/浅色视觉截图目检），0 控制台/页面报错；正式服务 `127.0.0.1:3789` 已重启并核验 `GET /api/health` 返回 `DreamForge v0.8.0` HTTP 200。
- **契约同步**：已复核五问，**无需更新 `CONTEXT_AND_WORLDPACK_CONTRACT.md`**。

---

## 十三、v0.9.0 上下文协议净化、场记流控与三段式写作预设升级（Batch 9A–9D / 9V · 已全量落地验收）

- **方案与主报告**：[[已完成]造梦工坊v0.9上下文协议净化、场记流控与三段式写作预设优化方案.md](./design/archive/[已完成]造梦工坊v0.9上下文协议净化、场记流控与三段式写作预设优化方案.md)（全部 `[√]`） ｜ [v0.9.0上下文协议净化、场记流控与三段式写作预设验收报告.md](./reports/archive/v0.9.0上下文协议净化、场记流控与三段式写作预设验收报告.md)。
- **正式契约**：[CONTEXT_AND_WORLDPACK_CONTRACT.md](./design/CONTEXT_AND_WORLDPACK_CONTRACT.md) 与 [ARCHITECTURE.md](../ARCHITECTURE.md) 均已同步至 `DreamForge v0.9.0`；**零 SQLite Schema 变更**（`SAVE=8 / WP=2 / CANON=1`，预设文档升级为 `PRESET_SCHEMA_VERSION = 3`）。
- **核心落地**：
  1. **Batch 9A（全 XML 协议与透视镜保真）**：第 0 回 `<session_start />`、历史 `<player_action turn="N">`、历史 `assistant` 纯净正文、Copilot `<turn>/<player_input>/<prose>`；透视镜 `L1_window` 按真实 `user/assistant` 拆分并展示角色徽章。
  2. **Batch 9B（场记流控与风味速填）**：`aftermathPending` 期间保持起草/纸条/技能/微件暂存可用，锁定发送与回车并隐藏旧建议选项展示占位；`loadBootstrap` 与 `refreshActiveSave` 双路刷新自愈；后端 `hasPendingAncestors` 防重续误报；`ActionDock` 导演纸条新增 5 颗一次性风味速填芯片。
  3. **Batch 9C/9D（`PresetDocument v3` 三段调音台与流式思考分流）**：`NarrativeSpec` 仅留字数硬规格；移除 `layer / cotMode / cacheTier / st-importer.ts`；三段注入位（`before_history` 绝不展开随机宏守 KV Cache、`after_history` → `<hot_perturbations>`、`post_action` → `<pre_write_checklist>`）+ `{{thinking_checklist}}` 跨 Agent 聚合 + 单选全关 + 旧 v2 预设无崩溃归一化；流式思考标签分流器与混合思考 `\n\n---\n\n` + `firstTextMs` 校准；原生 48 模块配方库（默认隐式 + 可选显式 `<Thoughtchain>`）；预设工坊 4 大区 + `group` 二级折叠、跨预设缝合弹窗、原生 JSON 严格导入导出与 5 格三明治拓扑预览。
- **验证证据**：9 项离线门禁全绿（`typecheck`、`build`、`lint:worldpack`、`test:invariants` **T1–T38**、`test:v2` 19/19、`test:lifecycle` H-1–H-12、`test:rollback` R-T1–R-T9、`test:phase3` 90 文件 0 硬编码、`test:phase4`）；隔离桌面/移动端 Playwright E2E-1~E2E-5 全通（抓出并根治 F5 冷启动漏锁与新增/缝合折叠隐藏 2 项真实问题）；隔离 `VACUUM INTO` 热备副本 + 真实 `step-5` 双轨冒烟实证隐式与显式 `<Thoughtchain>` 均 0 标签泄漏、0 下轮回灌、`streamed === stored` 字节精确对齐；正式服 `127.0.0.1:3789` 已重启并核验 `/api/health` 返回 `DreamForge v0.9.0` HTTP 200。

---

## 十四、世界包工坊减负、隐形上下文补全与交互升级（WP-1–WP-5 · 已全量落地验收）

- **方案**：[[已完成]造梦工坊世界包工坊减负、隐形上下文补全与交互升级方案.md](./design/archive/[已完成]造梦工坊世界包工坊减负、隐形上下文补全与交互升级方案.md)（全部 `[√]`），验收证据并入 [v0.9.0 主报告](./reports/archive/v0.9.0上下文协议净化、场记流控与三段式写作预设验收报告.md)。
- **核心交付**：词条三色触发灯与计数筛选、8 分类图标、能力自适应字段与关键词/参考轨编辑；关系页左角色索引 + 右聚焦卡片/纯 SVG 1-hop 星图 + 抽屉编辑 + 词条双向跳转；作品配置四卡重构、主角/同伴底稿与进阶写作引导、开局初始状态编辑与改名联动、外观区减负与护栏边界说明；机制扩展常用/进阶分层、`calendarConfig`/`buckets`/`explicitSkills` 可编辑、条件智能裁剪与结算中文下拉；体检一键定位、试演台白话与能力自适应、吸底保存来源细分、JSON 快捷导出。
- **新增端点**：`PATCH /api/worldpacks/:id/initial-state`（严格 Zod + lint，仅写世界包）、`PUT /api/worldpacks/:id/openings/reorder`（完整 ID 集合事务重排）、`GET /api/worldpacks/:id/export-json`（只读 JSON 备份）。契约正文已同步。
- **验证证据**：`typecheck`、`build`、`lint:worldpack`、`test:invariants` T1–T44、`test:batch-d`、`test:phase3`、`test:phase4`、`test:lifecycle` H-1–H-12、`test:rollback` R-T1–R-T9 全部通过；桌面 `1440×900` 与移动端 `390×844` 浏览器验收通过，并抓出/根治同伴名清空联动一致性问题；正式服务已重启，`/api/health` HTTP 200，JSON 导出返回 `application/json; charset=utf-8`。

---

## 十五、全站前端 UI 美学、交互减负与系统设置/剧情档案重构（UX-1–UX-6 · 已全量落地验收）

- **方案**：[[已完成]造梦工坊全站前端UI美学、交互减负与系统设置剧情档案重构方案.md](./design/archive/[已完成]造梦工坊全站前端UI美学、交互减负与系统设置剧情档案重构方案.md)（UX-1–UX-6 与 R1/V1–V3 均已 `[√]`，已正式封板归档）。
- **核心交付**：新增 `DfSwitch`、`DialogModal`、`domainLabels`、`TurnInspectContent` 四个共享底座；系统设置四分区与外观实时预览；剧情档案概览、记忆/伏笔/秘密/角色/卷宗/时间线编辑增强；聊天浮层互斥、Toast 防遮挡、正文复制/重生成确认/目录跳转；作品书架存档管理、桌面列表/排序/置顶、0 存档多开场开局；创作工坊原生下拉替换、主题变量清理、重复控件与吸底保存条收口。Task 10 将书架弹窗统一为 `DialogModal`，补齐升格成功提示、沙盘单点确认、单选组任意项编辑与规则新增脏态拦截，并清零原生 `window.confirm` / `window.prompt`。
- **主审 10 项 P1 与移动书架修复**：根治升格弹窗确认重开/脏态漏检、全局 Escape 与下拉层级、列表菜单出界、删作品误删空分组与置顶未持久化、关系新增入口、体检跨类型定位、创作工坊保存与丢弃脏态、润色退出丢稿、角色悬空态度目标白屏/英文指标、聊天辅助面板关闭与目录书签串线及沙盘英文枚举；另修复 390px 移动书架搜索占位符裁切（搜索独占一行，桌面保持单行）。
- **书架封面/列表点击遮挡（P1 补修）**：用户封板后实测发现《姜大人》封面点击无反应。根因是封面 hover 缩放层与详情列表相对定位层挡住前置 `z-0` 打开按钮；装饰层改为不接收鼠标事件，打开按钮置于 `z-[1]`，菜单保持 `z-10`、加载遮罩置于 `z-20`。真实点击封面中央与详情列表缩略图双向切换 PASS，`···` 只开菜单不误触，最终恢复网格视图；同时补记上一轮未实际点击封面中央的漏测原因。
- **后端/共享补齐**：`PATCH /api/saves/:id/volumes/:volumeId`、OpenLoop 可空清空、`FACT_LEARNED.replaceKnowers`、`GET /api/worldpacks.tagsExplicit`、`UiShelfSettings` 三个书架字段、同批次 `copyKeyFrom` 新密钥继承；契约正文已同步，本轮主审修复无新增上下文/Schema 契约。
- **验证证据**：补修后 `pnpm run verify:all` 退出码 0（`T1–T44`、Batch D 4/4、H-1–H-12、R-T1–R-T9、19/19、Phase 3 4/4、Phase 4 5/5、Vite build 8.71s）；全仓红线递归扫描零违规，`git diff --check` 退出码 0。严格只读浏览器复验覆盖桌面 `1440×900` 与移动 `390×844`，可测场景全部通过，0 原生 `<select>`、50 条网络请求无 `>=400`；书架真实点击 A/B/C/D 场景全部 PASS。常驻服务 PID `23428`，`/api/health` HTTP 200 `DreamForge v0.9.0`。
- **未覆盖与验证限制**：内置浏览器工具不支持严格 `console` / `pageerror` / `requestfailed` 监听与直接读取精确 `scrollWidth`，相关结论仅为「0 observed + 根布局盒/控件边界代理通过」；当前存档缺少野生 NPC/动态实体、态度目标与现成关系节点，升格弹窗完整流程、不存在态度目标防误点、聚焦人物「为 X 新增关系」3 项未覆盖；未跑真模型 Live 与多标签并发。

---

## 十六、系统设置减负、外观行为快捷面板与模型设置重构（Batch 1–5 · 已全量落地验收）

- **方案**：[[已完成]造梦工坊系统设置减负、外观行为快捷面板与模型设置重构方案.md](./design/archive/[已完成]造梦工坊系统设置减负、外观行为快捷面板与模型设置重构方案.md)（全部子项 `[√]`，已封板归档）。
- **核心交付**：系统设置仅保留「模型与记忆」「系统诊断」且默认模型页；左下角升级为桌面 `272px` Popover / 移动 Bottom Sheet 共用的「阅读与行为」两级面板（一级统一行式布局收口明暗/主题/字体/字号/滚动/快捷键，二级菜单「背景与氛围」集中背景上传/清除、`.df-range` 细滑块与「全屏沉浸毛玻璃」开关）；删除 `features`、`quoteHighlight`、`retrieval.enableOptions` 持久化与分支，检索/收藏/Copilot/引用双色/后台行动建议固定开启；`UiStateDocument` 升为 v2；删除服务商快填，新增 writer 可选 effort 与 `clearEffort` 清除语义；检索三档覆盖全部 14 字段并按草稿真实匹配高亮，无匹配显示「自定义」。
- **契约与架构同步**：`CONTEXT_AND_WORLDPACK_CONTRACT.md` 第 5.3 节已补充 writer effort 边界与行动建议固定开启并补齐演进规划指针；`ARCHITECTURE.md` 已同步两页系统设置、`UiStateDocument v2` 与固定入口说明。SQLite Schema 版本保持 `SAVE=8 / WP=2 / CANON=1 / PRESET=3`，未新增依赖或自动化脚本门禁。
- **验证证据**：Batch 1–4 与两级面板重构后 `pnpm run verify:all` 均退出码 0（`T1–T44`、Batch D 4/4、H-1–H-12、R-T1–R-T9、19/19、Phase 3 4/4、Phase 4 5/5、Vite 7.90s）；真实 `step-5` 主笔分别以 `default` 与 `high` effort 流式返回非空正文（2 字，968ms / 571ms）；桌面 `1440×900` 与移动 `390×844` 一二级面板、下拉 Portal/Escape 返回、模型页 effort 脏态/放弃、检索高亮/自定义均实测通过，精确 `scrollWidth` 分别为 1440 / 390。
- **运行证据**：已清理仓库内临时截图目录并加入 `.gitignore`（截图不入库）；当前服务 PID `11980`，`GET /api/health` HTTP 200 `DreamForge v0.9.0`，日志位于 `logs/server-console*.log`。
- **未覆盖项**：为避免写入真实资产与偏好，未执行背景二进制文件的实际上传/落盘（已核验隐藏 file input、上传按钮与 API 合同）；未跑真实模型「保存并测连通」全链路、Copilot 流式与多标签并发；内置浏览器未做严格 `console/pageerror/requestfailed` 全量监听。

---

## 十七、v0.10.0 创作工坊极简重构与上下文统一词条化（Batch 1–6 & 独立主审 · 已验收归档）

- **方案**：[[已完成]造梦工坊创作工坊极简重构与上下文统一词条化方案.md](./design/archive/[已完成]造梦工坊创作工坊极简重构与上下文统一词条化方案.md)（已完成 Batch 1–6 实施及独立主审问题修复并归档）。
- **正式契约**：[CONTEXT_AND_WORLDPACK_CONTRACT.md](./design/CONTEXT_AND_WORLDPACK_CONTRACT.md) 第 4.7 节与 [ARCHITECTURE.md](../ARCHITECTURE.md) 已同步至 `DreamForge v0.10.0`；`SAVE_SCHEMA_VERSION = 8` / `CANON_SCHEMA_VERSION = 1` 零变更，`WORLDPACK_SCHEMA_VERSION = 3` / `PRESET_SCHEMA_VERSION = 4`。
- **核心交付**：
  1. **WorldPack v3 常驻词条化**：删除 6 块旧静态长文本、同伴名、生理锚点、开局天气与作品术语覆写；5 套模板及本地世界包升级为 `always` 核心词条，Pass 1 / Pass 2 / Copilot 同源通过 `evaluateEntityAccess(..., purpose: 'constant')` 按 `priority DESC, id ASC` 渲染 `<constant_lore>`（且三者保留原始换行与结构逐字节一致），非人物常驻词条不重复进入活体目录。
  2. **Preset v4 五槽顺序流**：`targetAgent × placement` 收敛为单维 `slot + syncToDirector?`；默认预设恢复 `{{thinking_checklist}}` 注入并保持 23 条高内聚模块，单回篇幅成为可编辑模块并支持 `{{length_range_text}}`；导演同步模块只由 Pass 1 编译，Pass 2 不再重复注入。
  3. **文本规则与 API 合同底座**：12 条防泄漏规则固化为不可变 `SYSTEM_BUILTIN_CLEANUP_RULES`（配置读写与 `/api/settings` 同步剔除冗余内置 ID 并做 Zod 校验），默认全局规则清空；保留三作用域、7 种展示组件与 `sandbox_html`，补齐严格 WorldPack JSON v2 导入与同 ID 碰撞资产隔离克隆。
  4. **创作工坊减负与移动端体验**：作品档案收敛为 5 区块，玩法机制改为桌面 Master-Detail / 移动列表-详情；修复预设槽位锚点顺序、移动端抽屉控件（常驻开关/删除/单选同组/导航解锁）与跨标签跳转换屏问题。
- **自动化与资产证据**：最新 `pnpm run verify:all` 退出码 0（`tsc --noEmit`、`lint:worldpack` 0 error、`T1–T44`、Batch D 4/4、H-1–H-12、R-T1–R-T9、19/19、Phase 3 4/4、Phase 4 5/5、Vite build 全部通过）；`git diff --check` 退出码 0；`src/` 递归红线扫描仅余 `widget-sdk.ts` 注释说明，无代码违规。
- **补丁后实机与双端证据（2026-12-05）**：`pnpm run playtest` 退出码 0（真实 `step-5` 681 个流式分片、1793 字、首字 41164ms；Pass 3 8 事件、dropped=0、5 个选项；FloorMemory/血统断言通过，源存档头回合、时间线与内容版本零变化）。Playwright 桌面 `1440×900` 与移动 `390×844` 真实交互走查通过：作品五页签、常驻词条筛选/编辑、人物关系卡片/SVG 图/编辑抽屉、玩法机制 Master-Detail/移动列表详情、预设四类提示词预览、模块编辑抽屉、正文排版与净化及 12 条规则实时测试台均正常；双端 `scrollWidth` 分别为 1440 / 390、原生 `<select>` 为 0、无 `+38` 虚增，截图位于 `data/playwright-v010-recheck/`。
- **运行证据**：最新 `pnpm run build` 通过（`index-Ddt9gQZq.css` 177.22 kB、`index-CguC_aH9.js` 1,296.57 kB，gzip 337.15 kB）；`pnpm run server:restart` 验收后已以独立后台守护进程拉起 `DreamForge v0.10.0`（`PID=16976`），本轮复验后再次核验 `GET http://127.0.0.1:3789/api/health` 返回 HTTP 200（`ok: true`），日志位于 `logs/server-console*.log`。
- **透明边界**：未修改真实存档、`mirror-daan.preset.json` 或 `data/worldpacks/*.worldpack.sqlite`；浏览器工具在全新页面加载阶段记录 1 个无栈 `PlaywrightError: stop`，无对应 `console error`、`requestfailed` 或业务 4xx/5xx，未判定为产品缺陷。背景二进制上传、真实「保存并测连通」、Copilot 流式与多标签并发仍未覆盖。

---

## 十八、记忆召回算法与精确检索升维（Batch 1–4 · 已验收归档）

- **方案**：[[已完成]造梦工坊记忆召回算法与精确检索升维方案.md](./design/archive/[已完成]造梦工坊记忆召回算法与精确检索升维方案.md)（Batch 1–4、五问自检、R1/V1–V3 全部 `[√]` 验收归档）。
- **核心交付**：
  1. **确定性检索原语（[`recall-primitives.ts`](../src/server/engine/recall-primitives.ts)）**：桶隔离（`character` vs `other`）别名组展开 `buildAliasGroups`、FTS5 短语安全化 `toFtsPhrase`、`stripEntitySpans` 实体词剥离（含主角过滤）、补充精确 `AND` 查询生成器、时间分桶均衡抽样、`±3` 行聚焦原文切片与精确回溯意图正则。
  2. **统计 PMI + 2 步异构 PPR 与安全护栏（[`recall-graph.ts`](../src/server/engine/recall-graph.ts)）**：`N>=6` 门控与 Hub 抑制（`2 <= df <= floor(0.65N)`）的 PMI 共现图（Top-8 行归一化）、2 步传播与 `(saveId, headTurnId, contentRevision, excludeKey)` 4 槽 LRU 缓存、第 5 路图扩散 RRF 融合、`singleFloor` 截断前保底直通与 `#13+` 位安全尾部去重。
  3. **1-Shot 工具补查逃生舱（[`recall-escape-hatch.ts`](../src/server/engine/recall-escape-hatch.ts)）**：6 重触发门控、严格禁思考模型与严禁回退 `logic`、`parseProbes` 轻量归一化 + Zod 校验、`grep_prose / list_character_timeline / inspect_turn_range` 探测（补齐正文聚焦/首尾节选）及单批 `Jev` 终审合并，全程锁死父血统并排除窗内及 `user_deleted` 回合。
  4. **配置、接口与 UI 同步**：`enableGraphPpr` 与 `enableAgenticEscapeHatch` 默认开启并同步至三档预设（`极速省流` 保留图谱、`关闭逃生舱`）、`PATCH /api/settings(/retrieval)` 布尔校验（非法返回 400）及透视镜新徽章。
- **验证证据**：`pnpm run verify:all` 全绿（含 `T1–T49`、`verify-memory-v2` 22 项、`lint:worldpack`、`test:phase3/4`、`vite build`）；`pnpm run bench:r2 -- --ablation-only` 真模型千轮消融实证 48 题全面守住 `pureR16 100.0%` / `arcRAll 100.0%` / `ndcg12 0.999` / `T_latest 10/10` / `B_buried 100.0%` / `negFP 0/10` / `needleHit 38/38`（中位延迟 8117ms→7282ms），专项组实现别名 `A1` `0→1`、隔离副本跨弧 `graph_off 0 → graph_on 1` 及纯本地降级 `D4` `0→1`；桌面 `1440×900` 与移动 `390×844` UI 走查 0 报错。

---

## 十九、剧情推进与演绎演进（Batch P-1–P-5 · 已验收归档）

- **方案**：[[已完成]造梦工坊剧情推进与演绎演进方案.md](./design/archive/[已完成]造梦工坊剧情推进与演绎演进方案.md)（`v2.0.1`；Batch P-1–P-5、§2/§7 与契约同步均已 `[√]` 验收归档）。
- **核心交付**：
  1. **Preset 工艺与单轮数值限幅（P-1）**：`buildDefaultNativePreset` 增补 3 条 `before_history`（`syncToDirector: true`）控场模块、`syncBuiltinModules()` 幂等补齐；`CustomMeterDef` 增 `maxIncreasePerTurn / maxDecreasePerTurn` 累计钳制与 `user_edit / skillId` 双豁免（Linter 扩至 23 项）；Pass 3 `options` 带入到期伏笔/指令及 `hint`（≤30 字）。
  2. **内生因果燃料升维与时间演化（P-2）**：`EpistemicFact.visibleClue / misconceptions`（知情/升 `public` 自动清理）及 Pass 2 / Copilot 同源在场焦点置顶；`OpenLoopItem.tensionStage` 与 Pass 3 在场/提及 0 号规则；[`time-lapse-catchup.ts`](../src/server/engine/context/time-lapse-catchup.ts) 基于 `getTurnL1SnapshotsForCatchup` 落地 L2 热区 `<time_lapse_catchup>`（≤600 字，无命中 0 字节）。
  3. **人机控场、透视镜分通道与盲盒（P-3）**：独立 `pinnedDirectorNote`、`ActionIntent` 5 字段继承、回滚只还原单轮、`saveDirectorPrefs` 随删档钩子清理；透视镜分通道排除诊断；`extensionBadges[].spoiler` 全链路盲盒。
  4. **双形态呼吸导演与 Pass 3 cue（P-4）**：[`story-director.ts`](../src/server/engine/context/story-director.ts) 实现 `novel / dialogue` 调度核、强意图让位（忽略 `pinnedDirectorNote`）与 `<director_beats>` 同源渲染；`DIRECTOR_PACING_STEPPED`（`layer=0`）/ `DIRECTOR_CUE_RECORDED`（`layer=1` via `pass3_bundled`）来源守卫与 `anthropic.ts` 括号配平 JSON 修复。
  5. **现构火花、篇章指南针与回归（P-5）**：纯只读 `POST /api/saves/:id/director-sparks`、`ActionDock` 三行导演抽屉；`StoryArcCompass`（`<copilot_arc_draft>` + `SandboxDrawer` + `chronicler` 单向锁）；`verify-invariants.ts` 新增 **T50–T55**。
- **验证证据**：`pnpm run verify:all` 全绿（**T1–T55** 全通、`lint:worldpack` 0 error、`vite build` 通过）；隔离 `VACUUM INTO` 热备双形态真模型冒烟（`jiang_daren` novel + `wp_mx4li06x_1a7fc4` dialogue）跑通 Pass 0–3（0 丢弃事件，均返回 `ai` 记忆与 `hint`）及 `/director-sparks` HTTP 200；桌面 `1440×900` 与移动 `390×844` 只读浏览器走查 0 报错、`0` 溢出。

---

## 二十、外部 SillyTavern 剧情推动工具参考 Wiki（已移出本仓库）

> 外部分析 Wiki（`docs/wiki/` 下关于 7 个外部 SillyTavern 剧情推动工具的分析文档与全景信息图）**不属于 DreamForge 运行时**，已按独立开源仓库瘦身清理策略移出本仓库，未接入引擎上下文。

---

## 二十一、v0.13.0 全站交互打磨、灵感提示词升维与预设工坊重构（Batch 1–6 & 独立复核 · 已验收封板归档）

- **方案与契约**：[[已完成]造梦工坊v0.13全站交互打磨、灵感提示词升维与预设工坊重构施工方案.md](./design/archive/[已完成]造梦工坊v0.13全站交互打磨、灵感提示词升维与预设工坊重构施工方案.md)（全部子项与 V1–V3 `[√]`，已封板归档）；[CONTEXT_AND_WORLDPACK_CONTRACT.md](./design/CONTEXT_AND_WORLDPACK_CONTRACT.md) §4.9 与 [ARCHITECTURE.md](../ARCHITECTURE.md) 已同步至 `DreamForge v0.13.0`（零 SQLite Schema / 零 Preset Schema 变更：`SAVE=8 / WP=4 / CANON=1 / PRESET=5`，120 条静态路由清单不变）。
- **核心交付**：
  1. **目录/收藏/检索三合一与顶栏作品切换器**：`GET /api/saves/:id/tree?toc=1`（`SaveTocEntry[]`）与 `GET /api/saves/:id/search`（`matchIn=all|prose|user`、`bookmarkedOnly=1`，锁当前血统且 `user_deleted` 脱敏防泄密，长档候选直通保护）；前端 `DirectoryDrawerPanel` 合并目录/收藏/全文检索（仅检索命中跳转保持抽屉开启），顶栏支持「当前作品 / 全部作品」按最近活跃降序及 `N 档 ▾` 子列表选档。
  2. **Copilot 三人格与动作草稿**：[`src/shared/copilot-personas.ts`](../src/shared/copilot-personas.ts) 导出 `companion / playful / archivist` 三人格与不可覆盖核心护栏；`copilotPrefs` 存 `/api/ui-state`（空串/null 删键、`personaRef` 防竞态）；`<copilot_action_draft>` 仅回填主行动框（流式半截标签静默剥离）。
  3. **导演纸条、遥测与透视镜重构**：导演纸条首屏置顶、「自动加戏与节奏控制」默认折叠并白话化；遥测栏直显缓存命中率与徽章；透视镜移除副顶栏、`全屏诊断` 移入标题栏、`缓存诊断` 独立第 6 页签直接展开四格指标与断层 Diff、桌面整体单一纵向滚动。
  4. **全站术语统一与正则页减负**：统一 `预设 / 正则 / 正文主笔 / 剧情规划 / 后台辅助`；`TextRulesWorkspace` 保留 4 页签、移除「系统内置」独立页签与「新增写入目标」行，内置组在 `全部生效/全局` 底部默认折叠（0 条自动隐藏，搜索/跳转自动展开）。
  5. **预设工坊透明化、5 风格行动选项与手动保存**：[`src/shared/cadence-prompts.ts`](../src/shared/cadence-prompts.ts) 与 `NarrativeSpec.cadencePrompts`（L0 注入与预览透出）；行动选项 5 风格 `radioGroup` 单选组（`syncBuiltinModules` 防双开）与放宽 Pass 3 `<options_guidance>` 上限至 3000 字；`native_post_no_motif_loop` 独立条目化与抽屉多行黑名单草稿；[`useDragReorder.ts`](../src/web/components/useDragReorder.ts) 列表拖拽/键盘排序；`PATCH /api/presets/:id` 批量原子保存与预设/开场白排序统一吸底保存条及未保存跳转/关闭确认弹窗。
- **独立复核与验证证据**：首轮源码级独立审查提出的 6 项 P1（`R-P1-1..6`）、5 项 P2（`R-P2-1..5`）及 4 项细节/文档收口（`C1..C4`）已全部返工落实并复核通过；独立复跑 `pnpm run verify:all`（11/11 通过，含 `T1–T73`、`verify-phase3` 120 路由/148 文件 0 硬编码、`verify-phase4` S4 与术语/UI/存储防线）与 `git diff --check`（退出码 0）；V2 隔离端口 Playwright/CDP 覆盖桌面 `1440×900` 与移动 `390×844`（首轮 68 项 + 返工复测 19/19 通过，0 console/page/HTTP ≥400 报错，0px 横向溢出）。
- **透明未覆盖边界**：本轮未消耗真实收费 LLM API 执行在线端到端流式生成（Prompt 装配与多协议边界由离线契约套件覆盖，UI 交互由隔离副本 CDP E2E 覆盖）。

---

## 二十二、v0.14.0 创作工坊减负重组、开场白覆盖与叙事模式透明化（Batch 1–6 & 独立复核 · 已验收封板归档）

- **方案与契约**：[[已完成]造梦工坊v0.14创作工坊减负重组、开场白覆盖与叙事模式透明化施工方案.md](./design/archive/[已完成]造梦工坊v0.14创作工坊减负重组、开场白覆盖与叙事模式透明化施工方案.md)（全部子项与 V1–V3 `[√]`，已封板归档）；[CONTEXT_AND_WORLDPACK_CONTRACT.md](./design/CONTEXT_AND_WORLDPACK_CONTRACT.md) §4.10 与 [ARCHITECTURE.md](../ARCHITECTURE.md) 已同步至 `DreamForge v0.14.0`（`WORLDPACK_SCHEMA_VERSION: 4 → 5`、JSON 格式 `3 → 4`、`SAVE=8 / CANON=1 / PRESET=5` 与 `120` 条静态业务路由清单不变）。
- **核心交付**：
  1. **作品档案瘦身与三切片重组**：删除 `subtitle`、`genre` 改为可选多行 `description`（≤2000 字，不发 AI）；移除 `WorldPackAppearancePanel.tsx`，作品工坊重组为 `作品档案 → 主角与开局 → 设定词条 → 人物关系 → 玩法与规则` 五页签与 `config/opening/mechanics` 三组互斥切片；桌面侧栏默认展开 `sidebarDefaultOpen` 迁入 `/api/ui-state`，作品 `sidebarLayout` 仅留 `hiddenSections` 四白名单。
  2. **引擎红线合流**：移除 `antiComplianceDefault` / `safetyNailsDefault` / `optionDimensions`，保留 `headerFormatHint`；`repairProseWithCritic` 经 `collectAdmittedCriticConstantEntities` 与 `extractCriticRuleReference` 从当回准入的 `always` + `rule` 词条提取红线参考（≤1200 字）。
  3. **玩法开关合卡与开场白稀疏覆盖**：玩法页重构为常用 4 卡（`metrics / time_world / world_entities / directives`）+ 默认折叠进阶区（`skills / modules / rules / widgets`），停用保留配置且清理不反冲开启，大区删改自动清理/迁移 `regionAssets` 孤儿键；开场白支持 `initialStateOverrides` 稀疏局部覆盖（时间/阶段/主角/人物/数值）与前后端同源预览。
  4. **叙事模式透明化**：预设页更名为「叙事模式」，直显判定依据、导演节奏摘要与显式「向正文主笔附加形态提示词」开关（`shouldInjectCadencePrompt` / `describeCadenceDecision`），默认文本等于内置默认时归一为 `null`。
- **独立复核与验证证据**：主审核代理复核补修 3 项 P1（开场白草稿空格保留、停用动态世界保留子类勾选态、大区背景错误透传与未保存草稿防串扰）及 4 项细节缺口；`pnpm run verify:all`（11/11 全绿，含 `T1–T77`、`verify-phase3` 120 路由、`verify-phase4` 源码防线与 `vite build`）及 `git diff --check` 退出码均为 `0`；V2 隔离端口 `127.0.0.1:3799` 覆盖桌面 `1440×900` 与移动 `390×844` 全项实测通过（0 console/pageerror、0px 横向溢出）；服务已重启并核验 `/api/health` 返回 `DreamForge v0.14.0`。
- **透明未覆盖边界**：本轮未消耗真实收费 LLM API 执行在线端到端流式生成；本地隔离库未复制 `data/assets/jiang_daren` 封面图导致该无关旧卡封面 404（测试作品与全部核心接口 0 报错）。

---

## 二十三、v0.15.0 全局面具库、主角档案解耦与 `{{user}}` 全链路贯通（Batch 1–6 & 独立复核 · 已验收封板归档）

- **方案与契约**：[[已完成]造梦工坊v0.15全局面具库、主角档案解耦与User占位符全链路施工方案.md](./design/archive/[已完成]造梦工坊v0.15全局面具库、主角档案解耦与User占位符全链路施工方案.md)（全部子项与 V1–V3 `[√]`，已封板归档）；[CONTEXT_AND_WORLDPACK_CONTRACT.md](./design/CONTEXT_AND_WORLDPACK_CONTRACT.md) §4.11 与 [ARCHITECTURE.md](../ARCHITECTURE.md) 已同步至 `DreamForge v0.15.0`（`WORLDPACK_SCHEMA_VERSION: 5 → 6`、JSON `version: 4 → 5`、`SAVE_SCHEMA_VERSION: 8 → 9`、`CANON=1 / PRESET=5`、静态业务路由 `120 → 124`）。
- **核心交付**：
  1. **主角档案解耦与改名全量扫描**：`WorldPackMeta` 新增 `protagonistMode: 'fixed' | 'customizable'` 与可选 `defaultProtagonistProfile`，5 套模板移除 `ent_core_protagonist` 词条；`alignInitialStateProtagonist` 与 `scanProtagonistRenameReferences` 全面同步并检出 `defaultProtagonistProfile`、全类别词条正文/卡面、关系、开场白及初始状态四块主体引用。
  2. **服务端全局面具库与冻结快照**：新增 [`PersonaStore`](../src/server/personas.ts)（`CreateAppOptions.personasPath` 可隔离注入、`scope === 'personas'` 头像白名单且删改不删磁盘图）与 `/api/personas` 四路由；`save_meta.persona_json` 在建档时按四模式冻结身份（`fixed` 作品拦截非默认 400；`calendarAging` + 非默认可选 `initialBaseAge` 跨第 0 回切开场白保留），`forkSave` 与 `switchOpening` 全链保留快照。
  3. **L0 `<protagonist_persona>` 三入口同源与 `{{user}}` 七链路贯通**：[`src/shared/protagonist-placeholders.ts`](../src/shared/protagonist-placeholders.ts) 统一支撑预设文本、开场白落盘/预览、词条渲染、关系联查与 `auto_pull`（只读展开）、Linter（放行关系与 `onFireEffects` 占位符）、`ConditionSpec` / `StateEffect` / 指令 / 自定义模块 / 场记提示词及试演台目录，并在 Pass 1 Deep、Pass 2 Writer 与 Copilot L0 逐字节同源注入 `<protagonist_persona>`。
  4. **前端工作台与双端交互**：书架顶栏「我的面具」与新建存档弹窗「管理面具」叠层复用 [`PersonaManagerModal.tsx`](../src/web/components/PersonaManagerModal.tsx)；新建存档弹窗支持四模式选面具、开局年龄与实时占位符预览；工坊 Tab 2 支持主角模式/档案编辑，关系联想置顶 `{{user}}`，沙盘与预设/总览透视分别展示只读面具卡与 L0 `<protagonist_persona>` 预览。
- **独立复核与验证证据**：主审核代理源码复核补修多项缺口（Linter `onFireEffects` 占位符误报、`summarizeStateEffects` / 指令 / 模块 / Pass 3 / `/simulate` 占位符展开、`PUT /api/personas/:id` 畸形 JSON 400、`worldpack_renamed` 旧名同步与 `PersonaValidationError` 400、`getMeta()` 重复查库优化、`directedStances` 1 字假阳性消除、预设空白占位符匹配、前端弹窗/切开场白/预设 L0 预览与交互细节），并增补自动化断言；最终运行 `pnpm run verify:all`（11/11 全绿，含 `T1–T83`、`verify-phase3` 124 路由、`verify-phase4` 源码防线与 `vite build`）与 `git diff --check` 退出码均为 `0`；服务已重启并核验 `/api/health` 返回 `DreamForge v0.15.0`。
- **透明未覆盖边界**：本轮未消耗真实收费 LLM API 执行在线端到端流式生成；主审查漏补缺后的 3 处纯前端预览微调由 `tsc` + `vite build` 与源码核验把关，双端页面交互实测基于第三方 Agent 已执行的 V2 隔离副本核验。

---

## 二十四、v0.16.0 应用插件系统、回合附件与安全模式（Batch 1–6 & PL-01 ~ PL-23 · 两轮复核验收归档）

- **方案与契约**：[[已完成]造梦工坊v0.16应用插件系统架构与施工方案.md](./design/archive/[已完成]造梦工坊v0.16应用插件系统架构与施工方案.md)（Batch 1–6、PL-01 ~ PL-23、两轮独立复核查漏补缺 `R-01 ~ R-38` 与 V1/V3 验收全部通过并封板归档）；[CONTEXT_AND_WORLDPACK_CONTRACT.md](./design/CONTEXT_AND_WORLDPACK_CONTRACT.md) §4.12、[ARCHITECTURE.md](../ARCHITECTURE.md) 与 [HANDOFF.md](../HANDOFF.md) 已同步至 `DreamForge v0.16.0`（`SAVE_SCHEMA_VERSION: 9 → 10`、`WORLDPACK=6 / CANON=1 / PRESET=5`、静态业务路由 `124 → 142`）；开发者指南见 [应用插件开发指南.md](./guides/应用插件开发指南.md) 与 [plugins/README.md](../plugins/README.md)；主审核验收报告见 [造梦工坊v0.16.0独立复核与验收报告.md](./reports/造梦工坊v0.16.0独立复核与验收报告.md)。
- **核心交付**：
  1. **全栈插件目录与宿主隔离**：插件源码位于 `plugins/<pluginId>/`（`manifest.json` + 可选 `server.mjs` / `client.mjs` / `assets/`），运行期配置与 KV 存于 `data/plugins/<pluginId>/`；`PluginRegistry` 严格校验 `manifest.id === basename` 与原子写盘，密码配置仅回传 `hasSecret`；`PluginManager` 启动共享 Plugin Host 子进程（白名单环境、保留 tsx 参数、心跳 5s×3 超时重启、`SIGTERM→2s→SIGKILL`、首次异常重启 / 30s 内二次归因熔断或安全停机），0 启用服务端插件时不启动子进程，并支持 `DF_PLUGIN_RUNTIME_MODE=in_process`。
  2. **确定性插件状态与回合附件**：`plugin_turn_states` 按 `turn_index ASC, plugin_id ASC, seq ASC` 线性重放，`set`/`remove` 与 `expires_after_turn_index` 到期过滤（过期不复活），Pass 0 叠加本回冻结 `pluginStateOps` 并受 6000 字总注入预算裁剪，仅渲染进 L2 `<world_extension_context>` 并记入 `TurnInspectSnapshot.pluginContexts`；`turn_attachments` 异步写回必须通过 `saveId + turnId + proseVersion + taskToken` 四重校验（`slotKey` 与令牌认领一致、策略以令牌签发为准），同 `slotKey` 原子替换；`prose_bound` 随 `prose_version` 标过期，`turn_bound` 保持有效；媒体以写后不可变文件存 `data/saves/<saveId>.media/`（硬链接优先，跨盘/权限错误码自动复制降级），媒体接口校验库内登记并支持 `Range 206`。
  3. **三版本正交与生命周期闭环**：纯附件增删只递增 `attachment_revision`，不中止 Copilot、不取消 Pass 3、不改 `contentRevision` / `timeline_revision`；`appendTurn` / `replaceTurnSuffixAtomic` 原子落盘 `pluginStateOps`；删回/重续/分叉/重抽场记/切开场白/编辑正文的级联清理、继承与令牌作废均已纳入 `SaveLifecycleService` 与 `SaveStore`；插件禁用/删除后历史记录保留但注入与事件严格停止，旧档仍可正常阅读与推进；场记全部中止路径统一发布 `aftermath.aborted`。
  4. **前端插件运行时与管理面**：新增 `src/web/plugins/plugin-runtime.tsx`（`?safeMode=1` 跳过全部客户端插件并显示顶部横幅，非安全模式始终订阅全局 SSE，Shadow DOM 5 大挂载点与只读 `sandbox="allow-scripts"` iframe）、`PluginManagerPanel`（系统设置第三页签：宿主状态/重启/重扫/启停/重载/设置表单）、`PluginFloatingHost`（Pointer Events 桌面悬浮窗 + 移动 ≤640px 底部抽屉）、`TurnPluginFooter`（回合动作按钮、自定义页脚与附件卡片/过期提示/删除）。
  5. **工具链与测试**：新增唯一类型真源 `plugins/dreamforge-plugin.d.ts`、`pnpm run plugin:check` 静态检查、`scripts/fixtures/stress-test-plugin/` 压测夹具与 `pnpm run test:plugins`（PL-01 ~ PL-23）以及 `test:invariants` 新增 T84–T87。
- **两轮主审核独立复核与加固（R-01 ~ R-38）**：
  - 首轮复核（R-01 ~ R-27）：补齐 Pass 0 当回 `pluginStateOps` 注入与 6000 字注入预算、两模式宿主 RPC 统一守卫与 `in_process` 停机死锁修复、子进程并发启动与世代隔离、`reload` 与熔断/安全停机一致性、客户端资源 realpath 隔离与服务端入口防读取、纯服务端插件全局 SSE 订阅、Shadow DOM 槽位稳定挂载与并发加载去重、场记全路径 `aftermath.aborted`、`turn.aborted` 语义、媒体 `COPYFILE_EXCL` 独占写入与 KV `__proto__` 防护。
  - 二轮查漏补缺（R-28 ~ R-38）与补测 `PL-23`：`verify-plugins.ts` 仅内存 mock 模型配置（零写盘）；`PlayWorkspace.tsx` 新增 `stagedPayloadsRef` 修复 React 19 `stageTurnPayload` 返回值失真；`plugin-manager.ts` 重排 `rpcTurnAttach` 前置内存校验并修复 `parseFiniteNumber`、`Number(null)===0`、定时器清理、熔断重置计数、失败 reload 停空闲宿主、`hostSafeStopped` 返回 409；`saveStateReducer.ts` 补齐 `attachmentRevision` 单调守卫与 `prose_bound` 即时标旧；`plugin-runtime.tsx` 补齐加载取消清理、`deactivate` 拒绝吞错、`plugin.settings_changed` 与安全遍历；`save-lifecycle.ts` 收紧 `forkSave` 媒体克隆窗口；`plugin-registry.ts` 扫描期拦截同文件入口；`.d.ts` 移除无效 `'jev'`；`PluginFloatingHost` 生效 `defaultOpen` 与 `App.tsx` 流式后补刷；恢复归档方案消除死链。
- **验证状态**：第二轮修复后重跑 `pnpm run plugin:check scripts/fixtures/stress-test-plugin`、`pnpm run test:plugins`（PL-01 ~ PL-23）与 `pnpm run verify:all`（含 T1–T87、142 路由、`vite build`）均退出码 `0`；V3 已执行 `pnpm run server:restart` 并核验 `/api/health` 返回 `DreamForge v0.16.0` HTTP 200。V2 双端页面实测沿用第三方施工阶段隔离副本结果（1440×900 / 390×844）。
- **透明未覆盖边界**：本轮未消耗真实收费 LLM API 执行在线端到端流式生成（PL 测试使用本地 Mock LLM/隔离临时目录）；V2 页面实测在隔离副本与临时端口执行，不触碰真实存档。

---

## 二十五、应用界面与阅读体验调整（2026-12-19 · 已完成归档）

- **方案**：[[已完成]应用界面与阅读体验调整施工方案.md](./design/archive/[已完成]应用界面与阅读体验调整施工方案.md)（全部子项 `[√]`，已封板归档）。
- **核心交付**：模型配置标题与最近正文下拉、移动端说明/操作组/记忆标签重排；运行日志工具栏立即清空；上下文总览去摘要预览/XML 标题后缀/冗余顶栏；创作工坊移动端搜索固定最右；新增持久化「透明气泡框」并覆盖普通与流式 AI 正文卡；正文主笔去「汉字」、承接输入组名统一与模块标题单行省略；书架网格/列表瘦身、存档按钮收紧与弹窗去说明/底部栏。
- **验证证据**：`pnpm run verify:all` 退出码 `0`（`tsc --noEmit`、`lint:worldpack`、`test:text-llm`、`test:invariants` T1–T87、`test:batch-d`、`test:lifecycle`、`test:rollback`、`test:v2`、`test:plugins` PL-01–PL-23、`test:phase3` 4/4、`test:phase4` 5/5、`vite build`）；Playwright 桌面 `1440×900` 与移动 `390×844` 目检通过，透明气泡计算样式为背景透明、边框透明、无阴影、无毛玻璃；`pnpm run server:restart` 后 `/api/health` 返回 HTTP 200、`engine: "造梦工坊 DreamForge v0.16.0"`。
- **契约同步**：已复核五问，本轮仅 UI 与 UI 偏好，不涉及 Pass 0–3、状态投影、WorldPack/Preset/Save Schema 或数据库版本，`CONTEXT_AND_WORLDPACK_CONTRACT.md` 无需更新；未改分支、未触碰真实存档，提交状态以 Git 历史为准。

---

## 二十六、v0.17.0 共享世界设定与独立开局场景 Scenario 架构（2026-12-24 · 已完成归档）

- **方案与契约**：[[已完成]v0.17.0共享世界设定与独立开局场景Scenario架构设计方案.md](./design/archive/[已完成]v0.17.0共享世界设定与独立开局场景Scenario架构设计方案.md)（全部子项 `[√]`，已封板归档）；[CONTEXT_AND_WORLDPACK_CONTRACT.md](./design/CONTEXT_AND_WORLDPACK_CONTRACT.md) §4.14、[ARCHITECTURE.md](../ARCHITECTURE.md)、[创作工坊资产Schema与开发规范.md](./guides/创作工坊资产Schema与开发规范.md) 与 Skills 已同步至 `DreamForge v0.17.0`（`WORLDPACK_SCHEMA_VERSION: 6 → 7`、`SAVE_SCHEMA_VERSION: 10 → 11`、JSON `version: 5 → 6`、静态业务路由 `144 → 150`）。
- **核心交付**：
  1. **三层开局模型**：WorldPack 由单初始态拆分为 `WorldPack → WorldPackScenario（完整独立 initialState）→ WorldPackOpening（必填 scenarioId，仅保留 initialLocation / initialWeather 局部落点）`，彻底移除 `initialStateOverrides` 与顶层 `kv_store.initial_state`；`resolveScenarioOpeningState` 为建档、第 0 回切换、`/simulate` 与前端预览唯一同源入口。
  2. **场景可见性与全链路过滤**：`WorldPackEntity` / `WorldPackRelation` / `StoryDirective` 支持可选 `scenarioIds`（省略或 `[]` = 永久全场景共享含未来新建场景；非空仅限列出场景，严禁把用户手动全选压缩为 `[]`）；`filterWorldPackForScenario` 在 Pass 0 / Pass 2 / Pass 3 / Copilot / 存档详情 / 导出 / 试演全链路裁剪。
  3. **存档场景绑定与生命周期**：`save_meta.scenario_id` 落盘；`POST /api/saves` 按开场白所属场景写入并可校验显式 `scenarioId`；`PATCH /api/saves/:id/opening` 支持第 0 回跨场景切换并同步更新 `scenario_id`（清旧第 0 回事件/书签/Copilot/附件与草稿，严格保留冻结 `persona` / `initialBaseAge`）；`forkSave` 继承 `scenario_id`；`promote-entity` 默认 `scenarioScope: 'current_scenario'` 写入 `scenarioIds: [meta.scenarioId]`，仅显式 `all_scenarios` 写 `[]`，并入共享词条返回 `scopeWarning`。
  4. **REST 路由与保守守卫（150 条）**：移除 `PATCH /api/worldpacks/:id/initial-state`，新增 7 条 Scenario 路由（列表 / 排序 / 原子创建 / PATCH / clone / DELETE / 场景初始态读取）；删除场景 5 层守卫（404 / `400 LAST_SCENARIO_PROTECTED` / `409 SCENARIO_IN_USE` / `409 SCENARIO_EXCLUSIVE_ASSETS_EXIST` / 多共享资产安全剥离）；每场景最后 1 条开场白受 `400 LAST_OPENING_IN_SCENARIO_PROTECTED` 保护。
  5. **JSON v6、工具链与 26 项 Linter**：导出/导入升级为 `version: 6` + `scenarios[]`（严格拒收 v5 返回 400）；CLI 新增 `df wp scenarios / upsert-scenario / delete-scenario / clone-scenario` 与 `simulate --scenario/--opening`；MCP 新增 `df_worldpack_scenarios`（工具总数 17）；`pnpm run upgrade:assets-v7` 离线升级（默认跳过含非空旧覆盖旧包并出报告，`--split-overrides` 输出独立新文件且不改原文件）；Linter 扩至 26 项并逐场景执行重复主键/关系/循环校验。
  6. **前端 Scenario UI**：单场景无感、多场景场景卡片管理与分组开场白列表；`ScenarioScopeField` 仅在世界包存在多场景时显示显式共享/限定开关；开场白抽屉移除覆盖编辑器，改为所属场景选择 + 局部落点/天气 + 实时场景组装预览；试演台新增场景/开场白联动下拉与 `LiveWorldState` 摘要。
- **验证状态**：见交接面板与 `HANDOFF.md`（`pnpm run verify:all`、`pnpm run test:studio-tools`、`pnpm run server:restart` 与 `GET /api/health` 实测结果）。
- **透明未覆盖边界**：未执行真实收费 LLM 在线流式生成；本机 3 个世界包已全部离线升级至 v7 并通过 `lint:worldpack`（`0 error`、`0 SKIP`），旧 `data/saves/` 保持未修改并由 `SchemaVersionError` 严格拒绝读取；外部只读参考目录未改动。
