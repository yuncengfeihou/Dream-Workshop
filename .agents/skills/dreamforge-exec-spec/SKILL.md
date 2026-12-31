---
name: dreamforge-exec-spec
description: >-
  Drafts or hardens execution-ready technical specifications in docs/design/ for
  DreamForge (浮生绘 / Fusheng) so a third-party coding agent can implement CRUD, UI, and
  backend features with minimal rework before Antigravity audits the result. Use
  when the user asks to write a design doc or implementation spec for a
  third-party agent, outsource coding to another agent, or tighten an existing
  plan against implementation pitfalls.
---

# DreamForge 第三方 Agent 施工方案编写规程（dreamforge-exec-spec）

本技能用于产出**可直接交给第三方编程 Agent 盲写落地**的精确工程方案（落盘于 `docs/design/`），与 [dreamforge-audit](../dreamforge-audit/SKILL.md) 构成「**Antigravity 写硬方案 → 第三方 Agent 按批次施工 → Antigravity 源码级验收**」低额度协作闭环。

核心目标：**把“口头需求”压缩成“零歧义施工合同”**——提前封堵接口冲突、清空序列化丢失、跨字段联动错乱、作用域串域与前端受控编辑失焦等高频返工坑，让第三方 Agent 一次写对、少自由发挥。

---

## 一、动笔前必做 3 步核查（防写废方案）

1. **先查真源与当前基线**：
   - 必读 [AGENTS.md](../../../AGENTS.md)、[HANDOFF.md](../../../HANDOFF.md)、[CONTEXT_AND_WORLDPACK_CONTRACT.md](../../../docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md) 与 `git log -n 5`，确认需求未被既有提交完成、未与当前 Schema 版本或核心契约冲突。
2. **源码实证，禁止凭记忆写路径或字段**：
   - 对方案拟修改的每个前后端文件、REST 路由、Zod Schema、存储方法、状态切片与测试套件，必须实读源码确认真实路径、导出符号与既有行为。
   - 排查全仓引用时，Windows PowerShell **严禁**使用浅层 `src\**\*.ts`，必须递归检索：
     `Get-ChildItem -Path src,scripts,package.json,docs -Recurse -Include *.ts,*.tsx,*.json,*.md | Select-String -Pattern "<正则>"`。
3. **前置反过度设计减法**：
   - 先定「不做清单（YAGNI）」：不硬编码作品专名、不加向后兼容死分支、不引入重型第三方库、不破坏 `SaveLifecycleService` 单一写收口与 `domain_events.layer = 0/1/2` 分层边界。

---

## 二、方案必须包含的 6 项硬施工合同（缺一不可）

凡准备外包给第三方 Agent 施工的方案，**禁止只写“支持清空 / 支持导出 / 自动同步”等高层描述**，必须显式写死以下 6 块内容：

### 1. 精确文件落点与受保护边界
- 列出**新建文件**与**修改文件**的精确路径、主要导出符号与职责边界；
- 明确标注**不可破坏的切片隔离与既有逻辑**（例如 `extractMetaFormSlice` 须持续隔离 `uiExtensions` / `textRules` / `uiConfig.*Asset`，严禁整对象覆盖导致跨区资产丢失）。

### 2. API、Schema 与清空语义合同表
- **每条新增/改动接口**写死：`Method + Path`、请求体 Zod 校验规则、错误码（`400` / `404` / `409` 触发条件）、成功响应结构与 `Content-Type`；
- **既有端点保护声明**：若新功能与旧端点名称相近（例如既有 `/export` 返回 SQLite，新需求要 JSON 备份），必须明确要求**保留旧端点行为、另开新路径**（如 `/export-json`），禁止偷改既有契约；
- **全量可空/清空字段表**：凡支持编辑且允许清空的字段或嵌套对象，必须**一次列全同类字段**，写死前后端序列化约定（前端显式传 `null` 或 `""`，严禁传 `undefined` 被 `JSON.stringify` 剥离；后端 `update*` 统一确定性删键或置空），杜绝“只修示例 2 个、漏掉其余同类字段”；
- **Schema 版本守卫**：明确写明是否改动 SQLite 表结构。零变更写死当前版本号不可动；若变更则写明递增 `src/server/db/schema-version.ts` 对应常量，禁止写 `ALTER TABLE` 兼容迁移。

### 3. 跨字段联动、取消路径与数据作用域矩阵
- 凡涉及**改名同步、清空联动、能力开关切换、默认值联动**的交互，必须用表格写死四列：
  `触发操作 | 确认联动范围（精确到每个字段/数组） | 取消/回滚路径（防旧值反冲覆盖） | 落盘边界（仅 WorldPack 还是含 Save）`；
- 凡涉及下拉选项、搜索联想或规则引用的字段，必须写死**合法作用域白名单**（如仅 `category === 'character'`、仅主角作用域 `meta.meters`、仅已开启能力）及**后端二次校验拦截**；
- 明确写死“能力总开关关闭后，旧数据保留且标提示，删除旧子项时**不得**反冲重新开启总开关”。

### 4. 前端高频防坑红线（React / 状态 / 布局）
- **列表项与折叠态 `key` 隔离**：凡允许在线修改 `name / id / key` 的表单项，严禁把正在编辑的字段直接当作 React `key` 或折叠面板展开态键（必须使用稳定标识/索引或本地草稿 + `onBlur` 提交，防止每敲一字失焦或面板瞬间折叠）；
- **跨页跳转与定位态保护**：若存在体检跳转、快捷入口跳转或移动端切屏，必须写明目标页签如何消费并清理跳转态，防止 `useEffect` 在切换后把选中项重置回默认项；
- **存储与响应式铁律**：零 `localStorage` / `sessionStorage` / `IndexedDB` 业务存储（唯一例外为 `src/web/logger.ts` 断网缓冲；偏好/草稿走 `/api/ui-state`）；桌面 `1440×900` 与移动端 `390×844` 零横向溢出、吸底保存条不遮挡底栏。

### 5. 第三方 Agent 施工铁律（写入方案顶部）
方案正文开头必须附带独立约束块，要求第三方 Agent 严格遵守：
- 严格按批次与合同实施（大型改造优先拆为**单批 ≤ 500 行**的小批次并逐批验收），**不得擅自改动方案范围外的引擎内核（Pass 0–3 / 状态投影 / 生命周期）或重构无关文件**；
- 禁止使用 `as any` / `@ts-ignore` / 空 `catch` 敷衍通过编译；
- 遇方案与源码存在未覆盖冲突时，**停下并列出冲突事实汇报，严禁自行脑补替代方案**；
- 严禁修改外层只读目录、严禁直接写入用户真实存档（实机冒烟仅限隔离临时目录或 `VACUUM INTO` 热备副本）；
- **三态文件名与勾选同步**：新方案落盘必须命名为 `docs/design/[未开工]<方案名>.md`；开始施工第一时间 `git mv` 为 `docs/design/[正在进行]<方案名>.md`；方案中的 `[ ]` 项仅在对应代码实现并通过门禁验证后改为 `[√]`；验收放行全项 `[√]` 后由验收方/作者 `git mv` 为 `docs/design/[已完成]<方案名>.md` 并迁入 `docs/design/archive/`，同步更新 `docs/README.md` 与 `HANDOFF.md`。

### 6. 量化回归用例与验收门禁（交差标准）
- 明确列出第三方 Agent **必须补充的自动化回归断言**（写清目标测试脚本路径，如 `scripts/suites/verify-phase3.ts` / `verify-invariants.ts`，同时覆盖正常落盘 + 清空落盘 + 非法输入 400/409 负例）；
- 列出本次必须全绿的命令清单（首推一键离线全量门禁 **`pnpm run verify:all`**，覆盖 `tsc --noEmit`、`lint:worldpack`、`test:text-llm`、`test:invariants`、`test:batch-d`、`test:lifecycle`、`test:rollback`、`test:v2`、`test:plugins`、`test:phase3`、`test:phase4` 与 `vite build`）；
- 若改动了可运行前后端代码，明确要求第三方汇报改动文件清单、跑过的命令与原始结果（以及未覆盖项），再交由 Antigravity 按 [dreamforge-audit](../dreamforge-audit/SKILL.md) 模式 B 独立验收与 `pnpm run server:restart` 重启交付。

---

## 三、标准方案落盘模板（`docs/design/[未开工]<方案名>.md`）

按需增删章节，保持紧凑、无废话，**所有待办/批次/验收条目一律前置 `[ ]`**（PowerShell 操作含 `[...]` 路径时须使用 `-LiteralPath`）：

```markdown
# 浮生绘（Fusheng）<主题>精确施工方案

> **文档状态**：`[ ]` 设计定稿待第三方施工（v1.0）  
> **适用基线**：`DreamForge vX.Y.Z`（`SAVE=N / WP=N / CANON=N / PRESET=N`；**零/有 SQLite Schema 变更**）  
> **核心定位**：一句话说清本次改动目标与硬边界。

---

## 一、第三方 Agent 施工铁律与 YAGNI 禁区
- 施工红线（范围锁死、零硬编码、零浏览器业务存储、遇冲突停下汇报）
- 明确不做清单（YAGNI）

## 二、源码锚点与文件改动清单
| 文件路径 | 操作（新建/修改） | 职责与核心符号 | 受保护不可破坏项 |
| :--- | :---: | :--- | :--- |

## 三、接口、Schema 与清空语义合同
### 3.1 新增 / 修改 API 合同
| 方法与路径 | 入参校验（Zod） | 错误码 | 成功响应与 Content-Type | 旧端点保护 |
| :--- | :--- | :--- | :--- | :--- |

### 3.2 全量可空/清空字段序列化约定
| 对象 / 字段 | 前端清空传值 | 后端归一化落盘逻辑 | 回归验证点 |
| :--- | :---: | :--- | :--- |

## 四、跨字段联动、域约束与前端防坑点
### 4.1 联动与取消路径矩阵
| 触发操作 | 确认联动范围 | 取消 / 回滚行为 | 落盘边界 |
| :--- | :--- | :--- | :--- |

### 4.2 作用域白名单与前端防呆红线
- 作用域过滤与后端校验规则
- React `key` / 草稿编辑 / 跨页跳转 `useEffect` 防重置红线

## 五、分批施工任务（按顺序执行）
### Batch 1｜<批次名>
- [ ] **1.1｜<子任务>**：精确行为、文件与边界。

## 六、契约影响五问自检（对照 `CONTEXT_AND_WORLDPACK_CONTRACT.md`）
- [ ] 问 1–5 逐项明确影响结论。

## 七、必补回归用例与验收门禁
- [ ] **R1｜新增自动化回归**：写明测试文件与必须断言的正/负例。
- [ ] **V1｜离线门禁**：写明必跑 `pnpm run ...` 命令列表。
- [ ] **V2｜页面/交互核验**：桌面 `1440×900` + 移动端 `390×844` 关键路径检查项。
- [ ] **V3｜交回验收**：输出改动摘要、命令结果、未覆盖清单，交由 Antigravity 做模式 B 验收。
```

---

## 四、给用户的标准「第三方开工提示词」模板

每次用本技能写完并落盘方案后，在回复末尾附一段可直接复制给第三方 Agent 的开工指令：

```text
请先阅读仓库根目录的 AGENTS.md、docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md，以及施工方案 docs/design/[未开工]<方案文件名>.md。
开工第一步请先用 git mv 将该方案重命名为 docs/design/[正在进行]<方案文件名>.md（不要改其他无关文档）。
严格按照方案中的「施工铁律」「接口与清空合同」「联动矩阵与前端防坑红线」和分批任务顺序实施，禁止改动方案范围外的无关模块；每完成一项验收通过后再将对应 [ ] 改为 [√]。
遇到方案未覆盖的冲突请先停下向我汇报，不要自行改设计。
全部批次完成后，请按方案第七节补充回归测试并运行全部必跑命令，向我汇报：1) 改动文件清单；2) 每条命令的实测结果；3) 任何未覆盖项或遗留风险，我将交由主审核代理验收并最终切换为 [已完成] 前缀。
```
