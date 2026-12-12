# 造梦工坊 · DreamForge

> 面向**长篇小说改编**与**纯原创设定集**的本地自研 AI 交互文游独立引擎（当前版本：**`v0.10.0`**，`SAVE_SCHEMA_VERSION = 8` / `WORLDPACK_SCHEMA_VERSION = 3` / `PRESET_SCHEMA_VERSION = 4`）。

造梦工坊采用 **Pass 0–3 多段式管线 + SQLite Event Sourcing（单根单链线性时间线 + `VACUUM INTO` 独立分叉）+ 6 层千轮上下文与记忆 Harness**，将状态投影、长程记忆召回、导演调度与纯文学流式正文写作彻底解耦，摆脱传统单 Pass 角色卡的宏胶水与上下文腐烂问题。

---

## 核心特性

- **6 层上下文与千轮记忆 Harness**：
  - `L0` 静态世界公理与核心锚点 + Append-Only `L2` 阶段卷宗；
  - `L1` 可配置滑动窗口（默认 `6→12`，支持 `4→8 / 6→12 / 8→16`）与双向切档 `<window_bridge_summary>` 零缺口自愈；
  - `L2` 热区实时分域活体目录（自动剔除亡者、隐藏 `hidden` 秘密）、唯一实体准入/渲染核、可插拔语义路由（Jev / 快模型 / 本地 FTS 降级）+ 四路召回精排与核心无损原稿直出。
- **Event Sourcing & 线性时间线原子生命周期**：
  - `turns` 与 `domain_events`（`layer = 0/1/2` 分层）分离落库，支持仅保存正文、保存并重抽场记、物理回滚、原子覆盖重续、`VACUUM INTO` 物理分叉与第 0 回切开场白；
  - 思维链（`<thinking>`）与正文物理隔离，绝不污染历史上下文。
- **WorldPack v3 与静态契约体检**：
  - 支持多区地理、一实体一行基因静底卡、动态 CSE 三层演变、`triggers` 防剧透门控与 `worldpack-linter` 静态校验；
  - 可选离线编译原著/设定集为只读考据库（`*.canon.sqlite`），供人类在侧边栏按需查字典，运行时绝不自动注入。
- **原生五槽写作预设（`PresetDocument v4`）与三作用域文本管线**：
  - `before_history / after_history / post_action / options / critic` 单维槽位，支持导演同步、单选全关与可编辑 `{{length_range_text}}` 篇幅模块；
  - 12 条引擎内建清理规则不可被用户覆盖，5 个组件模板与 7 种展示组件支持安全渲染及 Markdown 降级。
- **多工作区前端与强隔离沙盒微件**：
  - 书架、游玩台（含外置大脑 Copilot 陪聊）、世界百科工坊、预设与规则台、记忆与分支档案室、回合透视镜与 6 路模型热配置台；
  - 内置 4 套明暗自适应主题皮肤与 `sandbox="allow-scripts"` iframe 微件槽 `DreamForgeUI` SDK。

---

## 技术栈

- **服务端**：Node.js 22+（`node:sqlite` + FTS5）、TypeScript、Hono
- **前端**：React 19、Vite 6、Tailwind CSS v4、Lucide Icons
- **模型兼容**：Anthropic 兼容协议（正文 / 逻辑与导演）、OpenAI 兼容协议（Embedding / Rerank / 快改写）、System One（Jev 决策路由）

---

## 目录结构

```text
造梦工坊/
├── AGENTS.md                         # 工程规范与契约守卫红线
├── HANDOFF.md                        # 当前版本状态与交接面板
├── ARCHITECTURE.md                   # 6 层上下文与五层解耦架构蓝图
├── 造梦工坊及小说改编角色卡开发经验文档.md # 记忆检索调优与造梦实战经验主库
├── .env.example                      # 环境变量模板
├── src/
│   ├── shared/                       # 前后端共享类型、分区纯函数、契约校验、主题与微件 SDK
│   ├── server/                       # Hono 服务、SQLite 存储、Pass 0–3 管线、LLM 路由、导入器
│   └── web/                          # React 工作台前端
├── scripts/
│   ├── suites/                       # 离线门禁与分阶段回归套件
│   └── benchmarks/                   # 千轮基准建库与检索消融脚本
├── docs/                             # 设计方案、迁移指南与测试报告（见 docs/README.md）
└── data/                             # 运行时数据目录（个人存档与密钥库均已由 .gitignore 排除）
```

---

## 快速开始

### 1. 安装依赖与配置环境变量

要求 **Node.js >= 22.13**（使用内置 `node:sqlite`）与 **pnpm**：

```bash
pnpm install
cp .env.example .env
```

编辑 `.env`，填入所需模型通道的 `API_KEY`（也可以在启动后通过前端「透视镜与设置 → 模型配置」在线填写并保存至 `data/engine-settings.json`）：

- **必需**：`WRITER_*`（正文写作）、`LOGIC_*`（导演/场记）
- **推荐**：`JEV_*`（低延迟决策路由；未配置时可切换为快模型或本地 FTS 降级路由）
- **可选**：`EMBEDDING_*`、`RERANK_*`（未配置时自动降级为 SQLite FTS5）

> 若在本机同级目录挂有外部只读参考资料（小说原文、设定集或历史迁移资产），可在 `.env` 中配置 `DF_REFERENCE_DIR`、`DF_NOVEL_SOURCES_DIR`、`DF_NOVEL_DIR`、`DF_ST_ARCHIVE_DIR`、`DF_ST_BUILD_DIR` 供离线导入脚本读取。

### 2. 启动开发或生产服务

```bash
# 开发模式（前端 Vite HMR + 后端 tsx watch）
pnpm run dev

# 生产构建并启动（默认监听 http://127.0.0.1:3789）
pnpm run build
pnpm start
```

需要从局域网设备访问时，可设置环境变量 `DF_HOST=0.0.0.0`。

---

## 常用校验与测试命令

```bash
pnpm run typecheck        # 全量 TypeScript 类型检查
pnpm run build            # 前端构建 + TS 校验
pnpm run lint:worldpack   # WorldPack 静态契约体检
pnpm run test:lifecycle   # v0.6.0 生命周期加固并发与负例对抗测试 (H-1–H-12)
pnpm run test:rollback    # 线性时间线物理回滚、重续与物理分叉对抗测试 (R-T1–R-T9)
pnpm run test:invariants  # 上下文生命周期与世界包契约对抗测试 (T1–T44)
pnpm run test:v2          # 记忆分区、线性时间线与审查修复回归套件
pnpm run test:phase3      # 全栈 CRUD、主题与零作品硬编码审计
pnpm run test:phase4      # 沙盒 iframe 安全审计与微件协议校验
```

---

## 核心文档导航

- [架构设计蓝图](./ARCHITECTURE.md)
- [上下文生命周期与世界包核心契约](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md)
- [文档与测试命令总索引](./docs/README.md)
- [外部资产迁移与格式转换指南](./docs/guides/ST资产迁移与造梦工坊格式转换指南.md)
- [工程实践与记忆调优经验主库](./造梦工坊及小说改编角色卡开发经验文档.md)
