# <img src="./src/web/public/fusheng.png" width="52" height="52" alt="" align="center"> 浮生绘 · Fusheng

> 入一卷书，赴一场人生。

浮生绘是一款在本机运行的 AI 交互叙事应用，由 DreamForge 引擎驱动。你可以从零设计一个世界，把长篇小说改编成可供玩家探索的作品，也可以从旧角色卡和世界书中提取值得保留的设定。

**创作者决定世界如何运转，也决定预先写定多少未来。** 可以写一场一定会发生的风暴，让玩家决定怎样应对。也可以只设定资源和利益冲突，开档后和玩家一起发现故事的走向。

[第一次使用](#快速开始) · [产品手册](./docs/guides/product/造梦工坊产品与创作手册.md) · [创作总纲](./docs/guides/creation/造梦工坊设定集创作总纲与标准流程.md) · [文档与测试](./docs/README.md) · [开发协作](./AGENTS.md)

**当前引擎版本为 DreamForge v1.0.0**。引擎、世界包、存档、考据库、预设、创作工具与微件 SDK 对应同一发布基线。查看 [版本与文件格式](#版本与文件格式) 了解文件能否直接使用。

## 快速开始

准备 **Node.js 22.13 或更高版本**与 **pnpm**。在项目根目录运行以下命令。

```sh
pnpm install
pnpm run build
pnpm run start
```

1. 打开 [http://127.0.0.1:3789](http://127.0.0.1:3789)。访问 [健康检查](http://127.0.0.1:3789/api/health) 可以确认服务是否启动及当前引擎版本。
2. 在「系统设置 → 模型与记忆」配置主笔和逻辑模型。也可在本机尚无 `.env` 时，将 `.env.example` 复制为 `.env` 后填写。不要覆盖现有设置或提交密钥。
3. 进入「作品书架」，选择「新建作品」从模板起步，或导入已有世界包。选好开局场景和开场白，创建存档后即可开始游玩。

应用和存档保存在本机。选择远程模型时，生成所需的上下文会发送到你配置的服务。原著全文只供离线考据，不会自动附到每轮写作请求中。

## 选择创作路径

| 想做什么 | 建议从这里开始 |
|---|---|
| 创作自己的世界 | [原创方法论](./docs/guides/creation/原创设定集创作方法论与范式指南.md) · [自由推演实战](./docs/guides/creation/长篇自由推演设定集创作实战指南.md) |
| 改编已有小说 | [原著改编](./docs/guides/creation/原著改编类设定集创作方法论与范式指南.md) · [事实核实](./docs/guides/creation/原著事实提取与结构化Wiki构建规范.md) · [改编实战](./docs/guides/creation/长篇原著改编设定集创作实战指南.md) |
| 重制旧卡或世界书 | [重制方法论](./docs/guides/creation/已有角色卡与世界书重制方法论.md) · [迁移指南](./docs/guides/product/ST资产迁移与造梦工坊格式转换指南.md) |
| 把设计做成可玩的作品 | [白皮书](./docs/guides/creation/世界观白皮书编写与审阅规范.md) → [世界包与预设](./docs/guides/creation/创作工坊资产Schema与开发规范.md) → [验证与实测](./docs/guides/creation/设定集质量验证与实测规范.md) |

## 版本与文件格式

产品发布号由 [package.json](./package.json) 统一管理。健康检查中的 `releaseVersion` 表示整套产品的发布号，`formats` 表示当前引擎接受的文件格式。以下五项从正式格式 1 起独立递增。以后产品升级不再重置格式编号。

| v1.0.0 组件 | 实际文件标识 |
|---|---|
| 游玩存档 | SQLite `application_id = 0x44465356`（DFSV），`user_version = 1` |
| 世界包数据库 | SQLite `application_id = 0x44465750`（DFWP），`user_version = 1`，元数据 `schemaVersion = 1` |
| 离线考据库 | SQLite `application_id = 0x44464341`（DFCA），`user_version = 1` |
| 世界包导入与导出 | JSON `format = "dreamforge.worldpack"`，`version = 1` |
| 写作预设 | JSON `format = "dreamforge.preset"`，`schemaVersion = 1` |

开发期文件即使数字同为 1 也不兼容。运行时不会迁移旧资产。创建或导入作品时，请按[资产规范](./docs/guides/creation/创作工坊资产Schema与开发规范.md)填写格式号。请勿将文件里的版本字段手改为发布号，或把旧库的版本号改成新值。

## 配置与开发

### 模型通道

- **必需**：`WRITER_*`（正文写作）、`LOGIC_*`（导演/场记/Copilot）
- **推荐**：`JEV_*`（低延迟决策路由；未配置时可切换为快模型或本地 FTS 降级路由）
- **可选**：`FAST_REWRITE_*`（非推理改写/逃生舱探针）、`EMBEDDING_*`、`RERANK_*`（未配置时自动降级为 SQLite FTS5）

> 若在本机同级目录挂有外部只读参考资料（小说原文、设定集或历史迁移资产），可在 `.env` 中配置 `DF_REFERENCE_DIR`、`DF_NOVEL_SOURCES_DIR`、`DF_NOVEL_DIR`、`DF_ST_ARCHIVE_DIR`、`DF_ST_BUILD_DIR` 供离线导入脚本读取。

### 开发与后台运行

- 开发时运行 `pnpm run dev`，从 [http://localhost:5173](http://localhost:5173) 打开 Vite 前端。默认代理目标为本机 3789 端口。
- 更新生产代码后先运行 `pnpm run build`，再运行 `pnpm run server:restart`。它会停止原端口的服务、后台启动新版并检查健康状态，日志保存在 `logs/server-console*.log`。

- 需要从局域网设备访问时，可设置 `DF_HOST=0.0.0.0` 并建议同时配置 `DF_ACCESS_TOKEN`（建议使用足够长的随机口令，例如 `openssl rand -hex 24`）。配置后，局域网浏览器首次访问会进入解锁页输入口令；服务端校验通过后种下 `HttpOnly; SameSite=Lax` 的 `df_session` Cookie（无状态 HMAC 指纹，默认 30 天；HTTPS 或 `x-forwarded-proto: https` 时自动附加 `Secure`），无需也不得把口令写入浏览器存储；同一来源 IP 连续输错 10 次冷却 60 秒，接口仍兼容 `Authorization: Bearer <token>`。未配置 `DF_ACCESS_TOKEN` 时 Web UI 免鉴权直接进入主界面。
- 在 Android/Termux 等低内存环境运行插件时，可设置 `DF_PLUGIN_RUNTIME_MODE=in_process`。
- 若客户端插件异常导致界面卡死，可访问 `http://127.0.0.1:3789/?safeMode=1` 跳过客户端插件加载并在设置页排查停用。

---

## 核心特性

- **6 层上下文与千轮记忆 Harness**：
  - `L0` 静态世界公理、`<protagonist_persona>` 冻结身份锚点与常驻底卡 + Append-Only `L2` 可溯源阶段卷宗；
  - `L1` 可配置滑动窗口（默认 `6→12`，支持 `4→8 / 6→12 / 8→16`）与双向切档 `<window_bridge_summary>` 零缺口自愈；
  - `L2` 热区实时分域活体目录（自动剔除亡者、隐藏 `hidden` 秘密）、唯一实体准入/渲染核、五路召回精排（FTS + 向量 + 实体 + 正文全文 + 统计 PMI/PPR 图扩散）+ 1-Shot 精准取证逃生舱，以及父子缓存断点诊断与 Copilot 三人格有界多跳取证。
- **Event Sourcing & 线性时间线原子生命周期**：
  - `turns` 与 `domain_events`（`layer = 0/1/2` 分层）分离落库，支持仅保存正文、保存并重抽场记（降级拒落保护）、物理回滚、原子覆盖重续、`VACUUM INTO` 物理分叉与第 0 回原地切开场白；
  - 流式控制/思考标签分流器将 `<think>/<Thoughtchain>` 等思考内容与正文物理隔离，绝不污染历史上下文。
- **世界包、独立开局场景 Scenario、全局面具库与静态契约体检**：
  - 7 项正交能力开关（`referenceTimeline / storyPhases / calendarAging / regions / worldEntities / entityMetrics / directives`）、扁平 `CustomModuleDef`、声明式 `ConditionSpec + StoryDirective`、`WorldPackScenario` 独立完整初始态 + `scenarioIds` 显式场景可见性隔离；
  - 全局面具库（`data/personas.json` + `/api/personas`）与 `protagonistMode` 解耦，全链路打通 `{{user}}` / `{{protagonist}}` 占位符，26 项 `worldpack-linter` 静态契约体检（0 error 方可保存与运行）；
  - 可选离线编译原著/设定集为只读考据库（`*.canon.sqlite`），仅作人类在侧边栏按需查字典，运行时绝不自动注入。
- **原生七槽写作预设（`PresetDocument v1`）与三作用域文本管线**：
  - `system_top / before_history / after_history / post_action / director / options / critic` 七槽位 + `syncToDirector`、单一真源 `NarrativeSpec`（字数/叙事形态/`cadencePrompts`/动作防复读词表）与 5 风格行动选项单选组；
  - 12 条引擎内建清理规则（`SYSTEM_BUILTIN_CLEANUP_RULES`）不可覆盖，6 种内置语义展示组件与 `sandbox_html` 支持安全渲染及 Markdown 降级。
- **多工作区前端、强隔离沙盒微件与全栈应用插件**：
  - 作品书架、游玩台（含外置大脑 Copilot）、世界百科工坊（5 页签 + 规则试演台）、预设与规则台（预设/正则/上下文总览）、记忆与分支档案室、系统设置（模型与记忆 / 系统诊断 / 插件扩展）；
  - 内置 **3 套**明暗自适应主题皮肤（`modern_neutral / classic_ink / cyber_terminal`）与 `sandbox="allow-scripts"` iframe 微件槽 `DreamForgeUI` SDK（`sidebar_tab / action_popover / inline_widget`）；
  - 支持 `plugins/<pluginId>/` 全栈应用插件：共享 Plugin Host 子进程（心跳超时重启/归因熔断/安全停机，支持 `DF_PLUGIN_RUNTIME_MODE=in_process`）、仅入 L2 的确定性插件状态 `plugin_turn_states`、`turn_attachments` 异步附件 + 写后不可变 `.media/` 媒体库、`attachment_revision` 正交通道，以及 `?safeMode=1` 前端安全恢复模式。

---

## 技术栈

- **服务端**：Node.js 22.13+（内置 `node:sqlite` + FTS5）、TypeScript、Hono、Zod
- **前端**：React 19、Vite 6、Tailwind CSS v4、Lucide Icons
- **模型兼容**：统一三协议文本引擎（`anthropic_messages` / `openai_chat` / `openai_responses`，支持 `writer / logic / fastRewrite`）、System One（Jev 决策路由）、OpenAI 兼容 Embedding / Rerank

---

## 目录结构

```text
./
├── AGENTS.md                         # 工程规范与契约守卫红线
├── HANDOFF.md                        # 当前版本状态与交接面板
├── ARCHITECTURE.md                   # 6 层上下文与五层解耦架构蓝图
├── 造梦工坊及小说改编角色卡开发经验文档.md # 记忆检索调优与造梦实战经验主库
├── .env.example                      # 环境变量模板
├── plugins/                          # 应用插件源码目录与唯一类型真源 dreamforge-plugin.d.ts
├── src/
│   ├── shared/                       # 前后端共享类型、分区纯函数、契约校验、主题与微件 SDK
│   ├── server/                       # Hono 服务、SQLite 存储、Pass 0–3 管线、LLM 路由、插件宿主、导入器
│   └── web/                          # React 工作台前端与客户端插件运行时
├── scripts/
│   ├── suites/                       # 离线门禁与分阶段回归套件
│   ├── benchmarks/                   # 千轮基准建库与检索消融脚本
│   └── fixtures/                     # 回归夹具（含压测测试插件）
├── docs/                             # 设计方案、开发指南与验收报告（见 docs/README.md）
└── data/                             # 运行时数据目录（存档、世界包、面具库、插件数据与密钥库均已被 .gitignore 忽略）
```

---

## 常用校验与测试命令

文档维护先跑 `test:docs`。工程改动按[测试索引](./docs/README.md)选择套件。Phase 3/4 依赖本地样本，运行前隔离工作目录。千轮评测另需当前版本基准库。

```bash
pnpm run verify:all                               # 核心工程回归与构建，需本机测试资产，专项套件另跑
pnpm run test:docs                                # 文档链接、技能入口、交接及方案状态
pnpm run check:bench                              # 只读检查千轮基准库，缺失或版本不符时失败
pnpm run typecheck                                # 全量 TypeScript 类型检查
pnpm run build                                    # 前端构建 + TS 校验
pnpm run lint:worldpack                           # WorldPack 26 项静态契约体检
pnpm run test:text-llm                            # 三协议文本 LLM 离线回归
pnpm run test:invariants                          # 上下文生命周期与世界包契约对抗测试 (T1–T105)
pnpm run test:batch-d                             # 开局模板、状态抽屉与升格闭环测试
pnpm run test:lifecycle                           # 生命周期加固并发与负例对抗测试 (H-1–H-12)
pnpm run test:rollback                            # 线性时间线物理回滚、重续与物理分叉对抗测试 (R-T1–R-T9)
pnpm run test:v2                                  # 记忆分区、线性时间线与审查修复回归套件
pnpm run test:plugins                             # 应用插件系统全量回归 (PL-01 ~ PL-25)
pnpm run plugin:check scripts/fixtures/stress-test-plugin  # 应用插件清单、路径与禁区静态检查
pnpm run df -- health                                      # 创作工坊本地 CLI（校验/导入/试演/插件脚手架）
pnpm run mcp                                               # 零依赖 Stdio MCP Server（17 个创作工坊工具）
pnpm run test:studio-tools                                 # CLI / MCP / Bridge 隔离回归测试
pnpm run test:phase3                              # 全栈 CRUD（150 路由）、主题与零作品硬编码审计
pnpm run test:phase4                              # 沙盒 iframe 安全审计与微件协议校验
pnpm run server:restart                           # 停止旧进程、后台拉起最新服务并校验 /api/health
```

---

## 核心文档导航

- [浮生绘产品与创作手册（产品书）](./docs/guides/product/造梦工坊产品与创作手册.md)
- [创作工坊资产 Schema 与开发规范（面向创作者 / Agent）](./docs/guides/creation/创作工坊资产Schema与开发规范.md)
- [设定集创作总纲](./docs/guides/creation/造梦工坊设定集创作总纲与标准流程.md) · [按任务选技能与测试](./docs/README.md) · [创作共识](./.agents/skills/dreamforge-creation-principles/SKILL.md)
- [架构设计蓝图](./ARCHITECTURE.md)
- [上下文生命周期与世界包核心契约（SSOT）](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md)
- [文档与测试命令总索引](./docs/README.md)
- [应用插件开发指南](./docs/guides/extensions/应用插件开发指南.md) ｜ [plugins/README.md](./plugins/README.md)
- [自定义 UI 面板 SDK 开发指南](./docs/guides/extensions/自定义UI面板SDK开发指南.md)
- [外部资产迁移与格式转换指南](./docs/guides/product/ST资产迁移与造梦工坊格式转换指南.md)
- [工程实践与记忆调优经验主库](./造梦工坊及小说改编角色卡开发经验文档.md)
