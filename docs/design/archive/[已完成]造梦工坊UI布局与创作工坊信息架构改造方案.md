# 造梦工坊 UI 布局与创作工坊信息架构改造方案

> **状态**：【已全量落地验收 · Batch UI-1 / UI-2 / UI-3 全部完成】  
> **日期**：`2026-12-01`  
> **当前基线**：`DreamForge v0.8.0`（`SAVE_SCHEMA_VERSION = 8` / `WORLDPACK_SCHEMA_VERSION = 2` / `CANON_SCHEMA_VERSION = 1`）  
> **改造范围**：纯前端布局、信息架构、高频交互减负与 5 项源码核实的前端缺陷修复；**未改动任何服务端 API、SQLite Schema、Pass 0–3、状态投影、WorldPack 契约或 Copilot 链路**。  
> **关联文档**：[AGENTS.md](../../../AGENTS.md)、[CONTEXT_AND_WORLDPACK_CONTRACT.md](../CONTEXT_AND_WORLDPACK_CONTRACT.md)、[v0.8 创作扩展方案](./[已完成]造梦工坊v0.8创作扩展接口与确定性结算演进方案.md)、[UI 布局与创作工坊改造验收报告](../../reports/archive/v0.8.0UI布局与创作工坊改造验收报告.md)

---

## 一、现状痛点、真实缺陷与源码实证

> 本节结论全部基于现行前端与服务端源码逐行核验，不依赖旧版方案预设，旨在从第一性原理彻底解决“用起来吃力、界面发杂、高频与低频控制打架”的核心体验问题。

### 1.1 布局、层级与高频交互痛点

- [√] **P0-1 · 聊天专属顶栏污染全局 + 桌面正文区悬浮按钮遮挡**（`App.tsx`、`PlayWorkspace.tsx`）：`df-app-header` 已条件化为仅 `workspace === 'play'` 渲染；桌面端原右上角悬浮胶囊（外置大脑 / 检索 / 目录）已正式收编进聊天专属顶栏右侧，彻底消除正文区右上角遮挡并统一桌面/移动端入口。
- [√] **P1-1 · 创作工坊 4 层横栏堆叠与标签重复**（`StudioWorkspace.tsx`、`WorldPackStudio.tsx`、`PresetsRulesWorkspace.tsx`）：创作工坊压缩为固定 2 行头部导航（Row 1 通过 `headerLeading` 插槽合并 `[世界包 | 写作预设]`、对象选择器与快捷动作；Row 2 展示当前分区主页签），消除重名「写作预设」子标签。
- [√] **P1-2 · 世界包 8 页签平铺、高频叙事与重度工程工具混杂**（`WorldPackStudio.tsx`、`LibraryWorkspace.tsx`、`WorldPackVisualAssetsSection.tsx`）：
  - 重组为 5 主页签（`词条 / 开场白 / 关系 / 作品配置 / 机制与扩展`），「规则试演台」抽屉化移出主标签，「扩展微件」收口为宽幅抽屉工作台；
  - 「词条」左侧 9 格分类块收为单行 3 列紧凑下拉，右侧拆为展开的「叙事信息与设定正文」+ 默认折叠的「触发方式、检索与解锁条件」；
  - 「作品配置」分 3 卡展示，修正“显式技能”标题误导（仅在 `explicitSkills.length > 0` 时展示只读清单）；
  - 抽离共用 `WorldPackVisualAssetsSection.tsx`，打通「作品书架」封面/背景弹窗与工坊「作品配置」的封面、默认背景、分大区背景单源管理。
- [√] **P1-3 · 写作预设屏效过载且操作噪音高**（`PresetsRulesWorkspace.tsx`）：顶部核心写作规格压缩为 1 行 4 格 + 默认折叠「更多细调参数」；单选组模块改为横向芯片组；普通开关模块行精简为极简 3 元素；右侧编译预览默认关闭改为按需抽屉。
- [√] **P1-4 · 聊天主战场操作点过密与新建会话弹窗长平铺**（`TurnCard.tsx`、`SandboxDrawer.tsx`、`App.tsx`）：
  - `TurnCard` 右上角悬停操作收敛为高频 3 键（`收藏`、`润色正文`、最新回 `重新生成`）+ `⋯` 中文菜单，同时保留场记失败/降级直出「立即重抽场记」；
  - `SandboxDrawer`「概览」默认折叠「直接修改状态」「本轮场记事件」「阶段卷宗」；
  - 新建会话弹窗顶部增加「选择作品」`DfSelect`，主体仅展示当前选中作品的开场白与自定义开场白。
- [√] **P2-1 · 系统设置 6 路模型全量摊开且保存按钮分散**（`InspectorSettingsWorkspace.tsx`）：主力 2 路（`writer`/`logic`）默认展开，辅助 4 路默认折叠为状态摘要行；8 个分散保存按钮合并为页底统一吸底保存条；脏卡片「测连通」自动升级为「保存并测连通」（先落盘该卡变更再探测）。
- [√] **P2-2 · 外观弹层臃肿、局部提示割裂与过时硬编码文案**：
  - `AppearancePanel.tsx` 精简为阅读高频 4 项（明暗模式、主题风格、正文字体、正文字号）+「更多背景与阅读设置」；
  - `App.tsx` 统一收口全局轻量 `pushToast`，移除 6 个子工作区重复局部 `toast` 状态；
  - 移除 `NavRail.tsx` 硬编码 `v0.4`，系统诊断页脚动态显示 `settings.engine`（`v0.8.0`）；修正 `WorldPackStudio.tsx` 体检通过文案 `18 项` → `21 项`。

### 1.2 源码核验发现的 5 项真实前端缺陷（已全部根治并实机回归）

- [√] **BUG-1 · 无活动会话时预设页假生效与假成功**（`App.tsx` + `PresetsRulesWorkspace.tsx`）：透传 `hasActiveSave`，无活动会话时 `activePresetId` 保持为空并渲染禁用按钮「无活动会话」；`onSelectSavePreset` 改为返回 `Promise<boolean>`，仅真实成功后提示。
- [√] **BUG-2 · 作品级文本规则绑定错对象且无存档静默失效**（`App.tsx` + `PresetsRulesWorkspace.tsx`）：「正文排版与净化 → 指定作品」内置显式世界包选择器 `DfSelect`（默认跟随 `studioWorldPackId`），通过 `api.getWorldPack` 独立加载与保存，彻底脱离 `activeSave` 依赖。
- [√] **BUG-3 · 世界包三页签共用 `metaDraft` 却挂三个独立保存按钮**（`WorldPackStudio.tsx`）：移去分散保存按钮，在「作品配置」与「机制与扩展」底部共享唯一吸底保存条（`worldpack-meta-savebar`）。
- [√] **BUG-4 · 局部保存反冲并静默清空相邻未保存草稿 + 整包 `metaDraft` 互相覆盖**（`WorldPackStudio.tsx`）：`extractMetaFormSlice` 精准限定表单所属字段（剔除 `uiExtensions`、`textRules`、`tags` 与视觉资产路径）；词条/开场白/关系/微件/视觉资产保存改为仅按切片更新 `detail`，绝不覆写其他页签脏草稿。
- [√] **BUG-5 · 工坊切换分区或切换工作区导致 unmount 静默丢草稿与选中状态重置**（`App.tsx`、`StudioWorkspace.tsx`）：状态提升 `studioWorldPackId` / `studioPresetId` / `studioWorldTab` / `studioPresetTab` 至 `App.tsx`；在 `StudioWorkspace` 与 `App.tsx` 挂载 `hasDirtyDraft()` 守卫，切换分区或切离工坊前拦截未保存草稿。

### 1.3 明确否决的设计方向（反过度设计与避坑红线）

1. **不在移动端聊天页强制常驻底部导航**：聊天页维持默认隐藏底栏（封面头像呼出），仅其余 4 个非聊天工作区常驻底栏。
2. **不在世界包某页签内再套第二排子标签（拒绝套娃）**：采用默认折叠统计手风琴卡 + 扩展微件宽抽屉工作台，保持固定 2 行头部导航。
3. **不把「正文排版与净化规则」拆散到 3 个遥远页面，也不污染普通玩家的「系统设置」**：保留在「写作预设」第 2 页签同屏对照，将“指定作品”显式绑定世界包选择器，三层统一单条即时落盘。
4. **不把「基础写作规格」和「写作模块」拆成两个孤立 Tab**：同页降噪。
5. **不做偏美学洁癖的全仓 `ConfirmDialog` 大重构**：复用原生 `window.confirm` 聚焦主线体验。
6. **不改服务端 API / Schema、不引入前端路由或状态库、不新增浏览器业务存储（严守 `AGENTS.md` Rule 6）**。

---

## 二、目标信息架构设计

### 2.1 应用壳、聊天专属顶栏与全局衔接

```text
桌面端：
  左侧 NavRail（底部增补报错警示入口；「剧情档案」带场记脉冲点；移除 v0.4）
  ├─ 聊天会话（play）：
  │    专属极简顶栏（左：会话下拉 + 「+」新建图标 + xl 时代地点 ｜ 右：同步中 / 报错 / 目录 / 检索 / 外置大脑 / 沙盘）
  │    + 100% 零悬浮遮挡正文阅读流 + 行动台 + 右侧沙盘/外置大脑抽屉
  └─ 书架 / 工坊 / 档案 / 设置：无聊天顶栏，直接进入各自单行紧凑页头

移动端（<768px）：
  ├─ 聊天会话（play）：聊天专属顶栏（左上封面头像呼出/收起底栏）+ 阅读流 + 行动台
  └─ 书架 / 工坊 / 档案 / 设置：无聊天顶栏 + 底部主导航常驻（底栏「设置」带报错红点、「记忆」带同步脉冲点）
```

- [√] **聊天顶栏专属化与“反悬浮收编”**（仅 `workspace === 'play'` 渲染）：
  - 左侧：保留移动端封面头像呼出钮、会话切换 `DfSelect`、桌面端紧凑 `+` 图标钮（去掉冗余文字「新建存档」与独立「导出正文」链接）、桌面 `xl` 时代地点只读微标。
  - 右侧：保留 `场记同步中`、`报错/降级(N)`、`右侧沙盘` 开关；将原桌面端正文右上角悬浮胶囊（外置大脑 / 检索 / 目录）收编进顶栏右侧并在流式生成期间自动禁用/收起。
- [√] **非聊天工作区的 3 处上下文补位**：
  1. **通知历史（`NoticeHistoryModal`）**：桌面端 `NavRail` 底部在 `noticeHistory.length > 0` 时展示紧凑警示入口；移动端底栏「设置」亮红/黄点；「系统设置 → 系统诊断」页头增加常驻回看入口。
  2. **后台场记同步（`aftermathSyncing`）**：`NavRail`「剧情档案」/「记忆」项附带轻脉冲提示点。
  3. **剧情档案与回合透视可原地切档**：`MemoryDagWorkspace` 页头（桌面与移动端均展示）和「系统设置 → 系统诊断 → 回合透视」均支持原地切换存档（流式生成时禁用）；记忆空态补齐「返回聊天会话」与新建引导；诊断页脚显示 `settings.engine`。

### 2.2 聊天主战场减负（`TurnCard` / `SandboxDrawer` / 新建会话弹窗）

- [√] **章节卡片（`TurnCard`）操作栏收口**：
  - 右上角悬停操作收敛为高频 3 键（`收藏`、`润色正文`、仅最新回的 `重新生成`）+ `⋯` 更多菜单（`查看深谋分镜`、`重抽本回场记`、`从此处分叉平行存档`、`回滚本回/回滚此回及后续`）。
  - 场记失败徽章（`turn.aftermathStatus === 'failed'`）与降级告警条上的「立即重抽场记」保持直出。
- [√] **新建会话弹窗（`App.tsx`）瘦身**：
  - 顶部设置区增设「选择作品」`DfSelect`，与会话名称、叙事预设并列；
  - 主体仅展示当前选中作品的元信息、开场白卡片（支持正文预览）与自定义开场白。
- [√] **右侧实时沙盘（`SandboxDrawer`）「概览」减噪**：
  - 「直接修改状态」「本轮场记事件」「阶段卷宗」默认折叠为单行入口/计数摘要，点击可展开。

### 2.3 创作工坊：固定两行极简壳与状态保底

- [√] **跨分区与跨工作区状态保底（根治 BUG-5）**：
  - 在 `App.tsx` 持久保存 `studioWorldPackId`、`studioPresetId`、`studioWorldTab`、`studioPresetTab`；
  - 在 `StudioWorkspace` 与 `App.tsx` 注册 `hasDirtyDraft()` 守卫，切换 `[世界包 | 写作预设]` 或经 `NavRail` 切离工坊前拦截未保存草稿。

### 2.4 世界包 5 主页签设计（高频叙事在前，重度机制折叠收口）

- [√] **页头工具收口**：行 1 右侧仅放 `体检`（文案已修正 18→21 项）+ `试演`（右侧宽幅抽屉 `min(960px, 82vw)`，透传 `effectiveMeta` 与 `metaDirty`）+ `⋯`（刷新作品设定）。
- [√] **5 主页签重组与统一视觉资产**：`词条`（单行 3 下拉紧凑筛选 + 折叠触发与解锁规则 + 折叠实时状态对照卡）/ `开场白`（脏标 + 窄屏编辑/预览切换）/ `关系`（`<datalist>` 词条名联想）/ `作品配置`（3 卡分块 + 嵌入 `WorldPackVisualAssetsSection` + 修正护栏卡片标题）/ `机制与扩展`（4 块默认折叠统计手风琴卡 + 扩展微件宽幅抽屉工作台，零套娃子 Tab）。
- [√] **统一 `metaDraft` 吸底保存条与切片隔离（根治 BUG-3 / BUG-4）**：
  - 「作品配置」与「机制与扩展」共用唯一底部吸底保存条（`worldpack-meta-savebar`）；
  - `extractMetaFormSlice` 精准切片提交，绝不覆写 `uiExtensions`、`textRules`、`tags` 与视觉资产；所有局部 CRUD 按切片更新 `detail`，绝不清空相邻脏草稿。

### 2.5 写作预设 2 主页签设计（同屏降噪 + 正文规则显式绑定）

- [√] **行 1 页头动作与修复 BUG-1**：透传 `hasActiveSave`，无活动会话时显示禁用「无活动会话」且绝不误标生效中；右侧提供默认关闭的「预览Prompt」抽屉 + `⋯` 菜单。
- [√] **页签 1 · 写作风格与模块**：核心规格压缩为 1 行 4 格 + 折叠「更多细调参数」，`specDirty` 时显式吸底保存条；单选组模块改为横向选择芯片组；开关模块行精简为极简 3 元素。
- [√] **页签 2 · 正文排版与净化（根治 BUG-2）**：保留三层同屏切换，「指定作品」提供显式世界包选择器 `DfSelect`（默认跟随 `studioWorldPackId`，无存档亦可编辑）；三层统一单条即时落盘；「实时效果测试台」默认收起，点「测试规则」按需展开。

### 2.6 系统设置瘦身、外观弹层精简与全局轻提示统一

- [√] **系统设置（`InspectorSettingsWorkspace`）模型主次折叠 + 统一保存条 + 防“先改后测”旧配置**：
  - 主力 2 路默认展开，辅助检索 4 路默认折叠为紧凑单行摘要；
  - 8 个分散保存按钮合并为页底统一吸底保存条（`settings-engine-savebar`）；脏卡片「测连通」变为「保存并测连通」（先持久化该卡变更，保留其余脏草稿，再调用 `POST /api/settings/test-models`）；
  - 系统诊断页头新增常驻「报错/降级记录 (N)」入口，回合透视支持原地切档，页脚显示 `settings.engine`。
- [√] **左下角阅读外观快捷弹层（`AppearancePanel`）瘦身**：精简为明暗模式、主题风格、正文字体、正文字号 4 项 +「更多背景与阅读设置」。
- [√] **全局轻量 Toast 与书架页头收口**：`App.tsx` 统一提供全局底部 `pushToast`（`data-testid="global-toast"`），移除 6 个子组件局部 `toast`；`LibraryWorkspace` 移动端页头收敛为唯一主按钮「新建作品」+ `⋯` 菜单。

---

## 三、分阶段实施路线

### Batch UI-1：应用壳、顶栏归位与聊天主战场减负

- [√] **UI-1.1**：`App.tsx` 条件化 `df-app-header` 仅 `play` 渲染；桌面移去独立「导出正文」链接，紧凑 `+` 图标钮；将 `PlayWorkspace` 桌面悬浮胶囊收编进顶栏右侧。
- [√] **UI-1.2**：移动端（`<768px`）混合导航：`showMobileBottomNav = isMobile && (workspace !== 'play' || mobileNavOpen)`。
- [√] **UI-1.3**：非聊天页状态补位（`NavRail` 报错入口、脉冲点、移去 `v0.4`）、`MemoryDagWorkspace` 原地切档与空态引导、`InspectorSettingsWorkspace` 系统诊断补位与版本号页脚。
- [√] **UI-1.4**：`TurnCard` 高频 3 键 + `⋯` 中文菜单（保留失败/降级直出重抽）；新建会话弹窗顶部「选择作品」下拉。
- [√] **UI-1.5**：完成桌面（`1440×900`）与移动端（`390×844`）全工作区逐页实机回归。

### Batch UI-2：创作工坊重组、外观合流与 5 项真实 Bug 根治

- [√] **UI-2.1**：重构 `StudioWorkspace` 为固定两行壳，`App.tsx` 提升记忆选区与页签，挂载脏草稿守卫（根治 **BUG-5**）。
- [√] **UI-2.2**：重构 `WorldPackStudio` 为 5 主页签，试演台抽屉化，体检文案 18→21，词条/开场白/关系全面降噪。
- [√] **UI-2.3**：抽离 `WorldPackVisualAssetsSection.tsx` 打通书架与工坊视觉资产；「作品配置」3 卡分块并修正标题；「机制与扩展」4 手风琴 + 微件宽抽屉。
- [√] **UI-2.4**：统一 `metaDraft` 吸底保存条（根治 **BUG-3**）+ 精准切片提交与切片刷新（根治 **BUG-4**）。
- [√] **UI-2.5**：重构 `PresetsRulesWorkspace` 为 2 主页签，规格/模块/预览抽屉降噪，修复 **BUG-1** 与 **BUG-2**。

### Batch UI-3：系统设置瘦身、阅读辅助减负与全局提示收口

- [√] **UI-3.1**：`InspectorSettingsWorkspace` 模型主次分层 + 统一吸底保存条 + 脏卡「保存并测连通」。
- [√] **UI-3.2**：`SandboxDrawer` 概览折叠减噪 + `AppearancePanel` 精简为高频 4 项。
- [√] **UI-3.3**：`App.tsx` 统一全局 `pushToast` 移除 6 处局部 toast；`LibraryWorkspace` 移动端页头收口；补齐 `aria-label` 与 `role="tablist" / role="tab" / aria-selected`。

### 路线与文件影响总表

| 批次 | 主要改动文件 | 风险等级 | 能否独立交付 |
| :--- | :--- | :---: | :---: |
| [√] **UI-1** | `App.tsx`、`NavRail.tsx`、`PlayWorkspace.tsx`、`TurnCard.tsx`、`MemoryDagWorkspace.tsx`、`InspectorSettingsWorkspace.tsx` | 低 | [√] 已完成交付 |
| [√] **UI-2** | `App.tsx`、`StudioWorkspace.tsx`、`WorldPackStudio.tsx`、`PresetsRulesWorkspace.tsx`、`LibraryWorkspace.tsx`、新增 `WorldPackVisualAssetsSection.tsx` | 中（草稿切片隔离与工坊重组） | [√] 已完成交付 |
| [√] **UI-3** | `InspectorSettingsWorkspace.tsx`、`SandboxDrawer.tsx`、`AppearancePanel.tsx`、`LibraryWorkspace.tsx`、`LogsPanel.tsx`、`App.tsx` | 低 | [√] 已完成交付 |

---

## 四、关键交互与状态守卫规则

- [√] **草稿切片隔离与未保存守卫**：全链路切换确认 + 切片刷新，实机回归验证 BUG-3 / BUG-4 / BUG-5 全部通过。
- [√] **只切视图不触发副作用**：切页签与开关抽屉不触发写 API、不重置选中对象。
- [√] **保存与探测语义明确一致**：开关与单条文本规则即时保存；批量配置走吸底保存条；模型脏卡实测先 `PATCH /api/settings` 200 后 `POST /api/settings/test-models` 200。
- [√] **聊天工作区继续保活**：`PlayWorkspace` 保持 `contents / hidden` 保活，流式生成期间顶栏工具禁用且自动收起浮层。
- [√] **数据存储红线**：源码扫描与浏览器 `localStorage` / `sessionStorage` 实测确认零业务键（仅保留 `src/web/logger.ts` 断网日志队列 `df_log_queue_v1`）。

---

## 五、验收方案

### 5.1 自动化门禁

- [√] `pnpm run typecheck` 通过（exit 0，覆盖 `src/` 与 `scripts/`）。
- [√] `pnpm run build` 通过（Vite + tsc exit 0），重启 `127.0.0.1:3789` 并核验 `GET /api/health` 返回 `DreamForge v0.8.0` HTTP 200。
- [√] `pnpm run test:phase3` 通过（4/4，91 文件 0 作品硬编码 + 实时 `jev` 连通通过）。
- [√] `pnpm run test:phase4` 通过（5/5，91 文件 0 硬编码 + iframe 沙盒边界通过）。
- [√] 后端/契约文件未触及（`git diff` 零后端改动），确认无需修改 `CONTEXT_AND_WORLDPACK_CONTRACT.md` 亦无需额外补跑后端不变量套件。

### 5.2 浏览器实机验收清单（隔离环境 `127.0.0.1:3791` 全量 46/46 项通过）

- [√] **V-01 · 顶栏归位与反悬浮收编（桌面 `1440×900`）**：Play 专属顶栏含目录/检索/外置大脑/沙盘/`+`，零悬浮胶囊、无独立导出链接；其余 4 工作区 0 聊天顶栏；记忆空态与切档、诊断切档/版本号/报错记录弹窗均实测通过。
- [√] **V-02 · 移动端混合导航（`390×844`）**：Play 默认隐藏底栏、点左上封面头像呼出且不遮挡输入区；书架/工坊/记忆/设置底栏常驻且 0 顶栏；工坊吸底保存条底边 `788.5px` 紧贴底栏顶边 `788.5px`，零遮挡。
- [√] **V-03 · 聊天主战场减负**：`TurnCard` 悬停 3 键 + `⋯` 菜单（分镜/重抽/分叉/回滚）+ 场记失败直出按钮、新建会话弹窗顶部选作品过滤开场白、`SandboxDrawer` 3 重区块默认折叠与展开全部实测通过。
- [√] **V-04 · 创作工坊两行壳与无套娃架构**：固定 2 行壳、世界包 5 主页签（含词条触发折叠、开场白脏标、关系联想、作品配置护栏纠偏与封面上传同步书架、机制 4 手风琴 + 微件沙盒宽抽屉、体检 21 项、试演台抽屉）与写作预设 2 主页签全部实测通过。
- [√] **V-05 · 5 项真实 Bug 回归验证**：BUG-1（0 存档禁用 & 有存档生效）、BUG-2（0 存档 & 活动存档异作品时仍精准绑定工坊作品 A）、BUG-3（跨页签统一吸底条且零覆盖扩展/规则/封面）、BUG-4（存词条不清空脏配置草稿）、BUG-5（切分区/切工作区拦截 + 记忆选中）全部实测通过。
- [√] **V-06 · 系统设置瘦身与“保存并测连通”回归**：2 路展开 + 4 路折叠、脏卡按钮变为「保存并测连通」、实测请求严格按 `PATCH /api/settings (200) → POST /api/settings/test-models (200)` 顺序完成且保留未保存检索草稿、统一吸底保存条落盘清脏全部通过。
- [√] **V-07 · 全局轻提示与主题适配**：全局 `global-toast`、`AppearancePanel` 高频 4 项、暗夜/浅色视觉截图核验、零业务 `localStorage`、全流程 0 控制台报错与 0 页面异常全部通过。

### 5.3 验证透明边界要求

- [√] 验收报告已归档于 [docs/reports/v0.8.0UI布局与创作工坊改造验收报告.md](../../reports/archive/v0.8.0UI布局与创作工坊改造验收报告.md)，明确区分 **已实测 / 夹具复现 / 仅源码推断** 与 **未覆盖项**。
- [√] 全部写入型浏览器 E2E 均在隔离临时服务（`127.0.0.1:3791` + 独立空 `data/`）执行，未触碰用户原存档与正式配置，验收完毕后已彻底清理临时目录并确认正式服 `127.0.0.1:3789` 健康在线。

---

## 六、契约影响五问

- [√] **Q1 · L0 / L1 / L2 缓存边界**：未触及 Pass 0–3、Prompt 编译、记忆召回与上下文注入，零影响。
- [√] **Q2 · 主笔纯净输出与沙盒边界**：未修改主笔输出协议、iframe `sandbox="allow-scripts"` 或 `postMessage` 白名单（`test:phase4` 审计通过）。
- [√] **Q3 · 回滚 / 分叉 / 重同步 / 重生成等价性**：未修改任何存档写入口、事件分层与 `SaveLifecycleService` 链路。
- [√] **Q4 · 未配置零污染**：未新增任何运行时 Prompt 字段、能力开关或 WorldPack 元数据字段。
- [√] **Q5 · Copilot 防剧透与只读隔离**：未修改 Copilot 上下文装配与只读隔离边界。

**结论**：本轮改造未变更任何运行真源与产品契约，**已确认无需更新 `CONTEXT_AND_WORLDPACK_CONTRACT.md`**。

---

## 七、收口裁决

- [√] **方案裁决**：已按 `UI-1 → UI-2 → UI-3` 全量实施并通过自动化门禁与隔离实机浏览器 E2E（46/46）验收。
- [√] **服务交付**：正式服务 `127.0.0.1:3789` 已使用最新编译产物重启并核验 `GET /api/health` 返回 `DreamForge v0.8.0` HTTP 200。
- [√] **文档同步**：本方案全部条目已翻转为 `[√]`，单一主验收报告已归档至 `docs/reports/` 并同步注册到 [docs/README.md](../../README.md)。
