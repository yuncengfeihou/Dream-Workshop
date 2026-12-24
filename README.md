# 造梦工坊 · DreamForge

> 面向**长篇小说改编**与**纯原创设定集**的本地自研 AI 交互文游独立引擎（当前版本：**`v0.17.0`**，`SAVE_SCHEMA_VERSION = 11` / `WORLDPACK_SCHEMA_VERSION = 7` / `CANON_SCHEMA_VERSION = 1` / `PRESET_SCHEMA_VERSION = 5`，WorldPack JSON `version = 6`，静态业务路由 `150` 条）。

造梦工坊采用 **Pass 0–3 多段式管线 + SQLite Event Sourcing（单根单链线性时间线 + `VACUUM INTO` 独立分叉）+ 6 层千轮上下文与记忆 Harness + 全栈应用插件体系**，将状态投影、长程记忆召回、呼吸节奏导演、纯文学流式正文写作与外部扩展彻底解耦，摆脱传统单 Pass 角色卡的宏胶水与上下文腐烂问题。

---

## 核心特性

- **6 层上下文与千轮记忆 Harness**：
  - `L0` 静态世界公理、`<protagonist_persona>` 冻结身份锚点与常驻底卡 + Append-Only `L2` 可溯源阶段卷宗；
  - `L1` 可配置滑动窗口（默认 `6→12`，支持 `4→8 / 6→12 / 8→16`）与双向切档 `<window_bridge_summary>` 零缺口自愈；
  - `L2` 热区实时分域活体目录（自动剔除亡者、隐藏 `hidden` 秘密）、唯一实体准入/渲染核、五路召回精排（FTS + 向量 + 实体 + 正文全文 + 统计 PMI/PPR 图扩散）+ 1-Shot 精准取证逃生舱，以及父子缓存断点诊断与 Copilot 三人格有界多跳取证。
- **Event Sourcing & 线性时间线原子生命周期**：
  - `turns` 与 `domain_events`（`layer = 0/1/2` 分层）分离落库，支持仅保存正文、保存并重抽场记（降级拒落保护）、物理回滚、原子覆盖重续、`VACUUM INTO` 物理分叉与第 0 回原地切开场白；
  - 流式控制/思考标签分流器将 `<think>/<Thoughtchain>` 等思考内容与正文物理隔离，绝不污染历史上下文。
- **WorldPack v7（JSON v6）、独立开局场景 Scenario、全局面具库与静态契约体检**：
  - 7 项正交能力开关（`referenceTimeline / storyPhases / calendarAging / regions / worldEntities / entityMetrics / directives`）、扁平 `CustomModuleDef`、声明式 `ConditionSpec + StoryDirective`、`WorldPackScenario` 独立完整初始态 + `scenarioIds` 显式场景可见性隔离；
  - 全局面具库（`data/personas.json` + `/api/personas`）与 `protagonistMode` 解耦，全链路打通 `{{user}}` / `{{protagonist}}` 占位符，26 项 `worldpack-linter` 静态契约体检（0 error 方可保存与运行）；
  - 可选离线编译原著/设定集为只读考据库（`*.canon.sqlite`），仅作人类在侧边栏按需查字典，运行时绝不自动注入。
- **原生七槽写作预设（`PresetDocument v5`）与三作用域文本管线**：
  - `system_top / before_history / after_history / post_action / director / options / critic` 七槽位 + `syncToDirector`、单一真源 `NarrativeSpec`（字数/叙事形态/`cadencePrompts`/动作防复读词表）与 5 风格行动选项单选组；
  - 12 条引擎内建清理规则（`SYSTEM_BUILTIN_CLEANUP_RULES`）不可覆盖，7 种内置语义展示组件与 `sandbox_html` 支持安全渲染及 Markdown 降级。
- **多工作区前端、强隔离沙盒微件与全栈应用插件（v0.16）**：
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
造梦工坊/
├── AGENTS.md                         # 工程规范与契约守卫红线
├── HANDOFF.md                        # 当前版本状态与交接面板
├── ARCHITECTURE.md                   # 6 层上下文与五层解耦架构蓝图
├── 造梦工坊及小说改编角色卡开发经验文档.md # 记忆检索调优与造梦实战经验主库
├── .env.example                      # 环境变量模板
├── plugins/                          # v0.16 应用插件源码目录与唯一类型真源 dreamforge-plugin.d.ts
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

## 快速开始

### 1. 安装依赖与配置环境变量

要求 **Node.js >= 22.13**（使用内置 `node:sqlite`）与 **pnpm**：

```bash
pnpm install
cp .env.example .env
```

编辑 `.env`，填入所需模型通道的 `API_KEY`（也可启动后在前端「系统设置 → 模型与记忆」在线填写并保存至 `data/engine-settings.json`）：

- **必需**：`WRITER_*`（正文写作）、`LOGIC_*`（导演/场记/Copilot）
- **推荐**：`JEV_*`（低延迟决策路由；未配置时可切换为快模型或本地 FTS 降级路由）
- **可选**：`FAST_REWRITE_*`（非推理改写/逃生舱探针）、`EMBEDDING_*`、`RERANK_*`（未配置时自动降级为 SQLite FTS5）

> 若在本机同级目录挂有外部只读参考资料（小说原文、设定集或历史迁移资产），可在 `.env` 中配置 `DF_REFERENCE_DIR`、`DF_NOVEL_SOURCES_DIR`、`DF_NOVEL_DIR`、`DF_ST_ARCHIVE_DIR`、`DF_ST_BUILD_DIR` 供离线导入脚本读取。

### 2. 启动开发或生产服务

```bash
# 开发模式（前端 Vite HMR + 后端 tsx watch）
pnpm run dev

# 生产构建并启动（默认监听 http://127.0.0.1:3789）
pnpm run build
pnpm start

# 或使用统一服务重启脚本（后台启动并检查 /api/health HTTP 200）
pnpm run server:restart
```

- 需要从局域网设备访问时，可设置 `DF_HOST=0.0.0.0` 并建议同时配置 `DF_ACCESS_TOKEN`（建议使用足够长的随机口令，例如 `openssl rand -hex 24`）。配置后，局域网浏览器首次访问会进入解锁页输入口令；服务端校验通过后种下 `HttpOnly; SameSite=Lax` 的 `df_session` Cookie（无状态 HMAC 指纹，默认 30 天；HTTPS 或 `x-forwarded-proto: https` 时自动附加 `Secure`），无需也不得把口令写入浏览器存储；同一来源 IP 连续输错 10 次冷却 60 秒，接口仍兼容 `Authorization: Bearer <token>`。未配置 `DF_ACCESS_TOKEN` 时 Web UI 免鉴权直接进入主界面。
- 在 Android/Termux 等低内存环境运行插件时，可设置 `DF_PLUGIN_RUNTIME_MODE=in_process`。
- 若客户端插件异常导致界面卡死，可访问 `http://127.0.0.1:3789/?safeMode=1` 跳过客户端插件加载并在设置页排查停用。

---

## 常用校验与测试命令

```bash
pnpm run verify:all                               # 全量离线回归门禁（含 typecheck / lint / 全部离线套件 / vite build）
pnpm run typecheck                                # 全量 TypeScript 类型检查
pnpm run build                                    # 前端构建 + TS 校验
pnpm run lint:worldpack                           # WorldPack 26 项静态契约体检
pnpm run test:text-llm                            # 三协议文本 LLM 离线回归
pnpm run test:invariants                          # 上下文生命周期与世界包契约对抗测试 (T1–T105)
pnpm run test:batch-d                             # 开局模板、状态抽屉与升格闭环测试
pnpm run test:lifecycle                           # 生命周期加固并发与负例对抗测试 (H-1–H-12)
pnpm run test:rollback                            # 线性时间线物理回滚、重续与物理分叉对抗测试 (R-T1–R-T9)
pnpm run test:v2                                  # 记忆分区、线性时间线与审查修复回归套件
pnpm run test:plugins                             # v0.16 应用插件系统全量回归 (PL-01 ~ PL-25)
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

- [造梦工坊产品与创作手册（产品书）](./docs/guides/造梦工坊产品与创作手册.md)
- [创作工坊资产 Schema 与开发规范（面向创作者 / Agent）](./docs/guides/创作工坊资产Schema与开发规范.md)
- Agent 创作技能：`.agents/skills/`（`dreamforge-worldpack` / `dreamforge-preset-rules` / `dreamforge-extensions` / `dreamforge-st-migrate`）
- [架构设计蓝图](./ARCHITECTURE.md)
- [上下文生命周期与世界包核心契约（SSOT）](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md)
- [文档与测试命令总索引](./docs/README.md)
- [应用插件开发指南](./docs/guides/应用插件开发指南.md) ｜ [plugins/README.md](./plugins/README.md)
- [自定义 UI 面板 SDK 开发指南](./docs/guides/自定义UI面板SDK开发指南.md)
- [外部资产迁移与格式转换指南](./docs/guides/ST资产迁移与造梦工坊格式转换指南.md)
- [工程实践与记忆调优经验主库](./造梦工坊及小说改编角色卡开发经验文档.md)
