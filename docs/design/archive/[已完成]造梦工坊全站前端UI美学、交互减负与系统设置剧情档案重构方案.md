# 造梦工坊（DreamForge）全站前端 UI 美学、交互减负与系统设置/剧情档案重构方案

> **文档状态**：`[√]` 已完成全量施工、主审 10 项 P1 修复与只读浏览器复验，正式封板（v1.0，2026-12-03）
>
> **适用基线**：`DreamForge v0.9.0`（最新提交 `6938de7`；`SAVE_SCHEMA_VERSION = 8` / `WORLDPACK_SCHEMA_VERSION = 2` / `CANON_SCHEMA_VERSION = 1` / `PRESET_SCHEMA_VERSION = 3`；**零 SQLite Schema 变更**）
>
> **核心定位**：面向**开发者自用**场景的全站 5 个工作区（聊天会话 / 剧情档案 / 作品书架 / 创作工坊 / 系统设置）视觉统一、交互减负、无效黑话清理与实用能力补齐；保留全部开发者调试入口及上下文生命周期术语，集中重做「系统设置」与「剧情档案」并同步收口其余 3 页历史遗留问题。

---

## 一、第三方 Agent 施工铁律与 YAGNI 禁区

### 1.1 施工铁律（必须严格遵守）

- [√] **按批次顺序逐批交付**：严格按 `Batch UX-1 → UX-2 → UX-3 → UX-4 → UX-5 → UX-6` 顺序实施；每完成一个批次先运行 `pnpm run typecheck && pnpm run build` 确认无误后再继续，全部批次完成后补充第 7 节自动化回归并跑绿 `pnpm run verify:all`。
- [√] **状态前缀与勾选同步**：开工时已使用 `git mv` 将本文件切换为 `[正在进行]`；每项 `[√]` 仅在代码落地且验证通过后标记；主审修复与只读浏览器复验完成后，本文件已切换为 `[已完成]` 并迁入 `docs/design/archive/`。
- [√] **范围锁死与引擎保护**：**严禁**修改 Pass 0–3 上下文编排内核、`SaveLifecycleService` 写策略、`src/server/db/schema-version.ts` 版本常量、SQLite 表结构或 `ALTER TABLE` 迁移逻辑；**严禁**将本次改动演变为「核心大文件渐进式模块化拆分规划」中的大文件拆分（除本方案第二节明确列出的 4 个共享新文件外，不擅自拆散无关文件）。
- [√] **编码与存储红线**：禁止 `as any` / `@ts-ignore` / 空 `catch`；禁止使用 `localStorage` / `sessionStorage` / `IndexedDB` 存放业务状态（仅保留 `src/web/logger.ts` 断网缓冲，新偏好走 `/api/ui-state`）；全仓（`shared` + `server`（不含 `importers`）+ `web`）**严禁**出现任何具体作品专名或被 `verify-phase3.ts` 禁用的硬编码字样。
- [√] **遇冲突停下汇报**：若施工中发现方案与源码存在未覆盖冲突，**停下并列出冲突事实汇报，严禁自行脑补替代设计**；严禁触碰外层只读目录与用户真实存档。

### 1.2 YAGNI 不做清单（明确驳回）

1. **不做「开发者模式」隐藏开关**：用户本身即开发者并自用本引擎，**严禁**隐藏或折叠聊天页 `ActionDock` 遥测按钮、`TurnCard` 透视入口或「系统诊断」工作区。
2. **不删除上下文生命周期 / 模型 / 缓存专业术语**：见 1.3 白名单。
3. **不改动 SQLite 表结构与版本号**：保持 `SAVE=8 / WP=2 / CANON=1 / PRESET=3`。
4. **不引入新第三方 UI 库 / 图表库 / 拖拽库**：延续现有 React + Tailwind CSS + Lucide Icons + 原生能力。
5. **不修改既有导出格式或 `/copilot/*` API 路径**：保留 `/api/saves/:id/export`（`.md`）、`/backup`（`.sqlite`）、`/api/worldpacks/:id/export`（`.sqlite`）与 `/export-json`（`.json`）各自原有路径与格式。

### 1.3 术语保留白名单 vs 清洗黑名单（全站文案硬标准）

| 类别 | 精确范围 | 处理策略 |
| :--- | :--- | :--- |
| **保留白名单**<br>（上下文生命周期 / 模型 / 缓存） | `Pass 0` / `Pass 1` / `Pass 2` / `Pass 3`、`L0` / `L1` / `L2`、`FloorMemory`、`Jev`、`RRF`、`Rerank`、`KV Cache`、`Prompt`、`Token` / `tok`、6 路模型槽位代号 `[writer]` / `[logic]` / `[fastRewrite]` / `[jev]` / `[embedding]` / `[rerank]` | **保留不变**（仍可用于模型配置、回合透视、遥测弹层、诊断视图） |
| **全站统一核心称谓** | `外置大脑` / `Copilot`（用户可见文案）<br>`世界包` / `角色卡` / `会话` / `独立会话` / `记忆档案`（普通 UI 文案）<br>移动端底栏 `NavRail` 的 `记忆` | 统一改为 **「灵感助手」**（`CopilotDrawer` 标题、顶栏、设置开关、作品配置提示全量统一；REST 路径 `/copilot/*` 与代码符号不动）；<br>普通文案统一改为 **「作品」** 与 **「存档」**（保留 `terminology.saveUnit` / `newSaveAction` 的作品词典覆盖；`.worldpack.sqlite` 文件提示可称「作品包（.sqlite）」）；<br>移动端底栏标签改为 **「档案」**（对齐桌面「剧情档案」） |
| **清除/汉化黑名单**<br>（与上下文生命周期无直接关系的内部黑话与泄露枚举） | `SSE 请求`、`core / adaptive / situational / stance`（CSE 卡片/升格弹窗）、`[resolved] / [archived] / [private] / [local] / [public] / [open] / [progressed] / [broken] / [abandoned] / [active] / [consumed] / [lost] / [destroyed] / upsert / set / remove / delta / place / faction / item / rule`、`0 字休眠`、`核销 / 一键核销 / 已核销`、`固化升格 / 固化 / 沉淀写回 WorldPack`、`声明式开局脚手架 / 纯微内核 / 零额外系统噪音 / 边界建模 / 离区自动 0 字卸载`、`卡 1｜`～`卡 4｜`、`关系边 / 一跳关系星图`、`活体目录 / 安全钉子 / 反顺从独立意志提醒 / 常驻易变红警 / 软撤销 / 外科手术精修 / 单链线性 / 物理回滚 / 重压卷宗 / 抹除不入史 / 世界百科工坊 / 百科工坊 / 底板 / 覆写 / 容器类型 / 取反 / 反 / 灾难性回溯（ReDoS） / (Toggle) / (Radio) / speakerTemplate / subtitleTemplate / Flags / 真源` | **全部替换为通俗中文**（见各批次具体映射；例如：`流式请求`、`性格底色/长期倾向/当下心态/对他人态度`、完整中文状态映射、`未激活（不占上下文）`、`完成 / 标记完成 / 已完成`、`收录到作品百科 / 更新词条 / 补全详情`、白话模板说明、去掉 `卡 N｜` 编号、`人物关系 / 关联关系图`、`角色与百科目录 / 剧情防线提示 / 人物独立意志提示 / 常驻条件冲突警告 / 撤销改动 / 文本精修 / 时间线 / 回退至此回 / 重新总结本卷 / 永久隐藏此条记忆 / 创作工坊 / 参考存档 / 临时调整 / 数据形式 / 不满足条件时触发 / 写法风险 / 开关项 / 单选项 / 说话人模板 / 副标题模板 / 标记选项 / 同一份数据`） |

---

## 二、源码锚点与文件改动清单

### 2.1 新建文件（4 个共享基础文件）

| 文件路径 | 操作 | 职责与主要导出符号 | 受保护不可破坏项 |
| :--- | :---: | :--- | :--- |
| `src/web/components/DfSwitch.tsx` | 新建 | 封装 `.df-switch` 拨动开关组件（导出 `DfSwitch`），支持 `checked` / `onChange` / `disabled` / `label` / `description` / `ariaLabel` | 无障碍 `<input type="checkbox" className="sr-only">` + `role="switch"` + `aria-checked` |
| `src/web/components/DialogModal.tsx` | 新建 | 导出 `useEscapeKey`、`DialogModal`（统一 `createPortal(..., document.body)`、`role="dialog" aria-modal="true"`、`Escape` 关闭）、`PromptDialog`（取代 `window.prompt()`）、`ConfirmDialog`（取代原生 `window.confirm()`） | 中文输入法 `isComposing` / `keyCode === 229` 回车拦截；移动端底栏安全区适配 |
| `src/web/domainLabels.ts` | 新建 | 导出 `CSE_LAYER_LABELS`、`OPEN_LOOP_KIND_LABELS`、`OPEN_LOOP_STATUS_META`、`EPISTEMIC_VISIBILITY_META`、`WORLD_ENTITY_KIND_LABELS`、`WORLD_ENTITY_STATUS_LABELS`、`MODULE_OP_LABELS`、`formatEventBadge`、`formatEventLedgerItem` | 彻底消除沙盘/事件账本/时间线中的英文枚举直出；**严禁**写死任何具体作品专名 |
| `src/web/components/TurnInspectContent.tsx` | 新建 | 抽取 `TurnInspectModal` 与 `InspectorSettingsWorkspace` 共用的回合透视核心视图（导出 `TurnInspectContent`）：4 格指标、4 层进度条、Query 改写条、Notices 提示、`promptFilter` 过滤、5 个子标签、复制按钮 | 保留 `L0 极冷 / L0 卷宗 / L1 滑窗 / L2 热区`、`KV Cache`、`RRF`、`Rerank`、`Jev` 与 `system/user/assistant` 角色徽章；修复 `路由：${routingMode} · 大区：...` 分隔符 |

### 2.2 修改文件（后端与共享层，仅限精准外科补齐）

| 文件路径 | 操作 | 职责与核心改动点 | 受保护不可破坏项 |
| :--- | :---: | :--- | :--- |
| `src/shared/ui-state.ts` | 修改 | `UiShelfSettings` 增加 `desktopViewMode`（默认 `'grid'`）、`sortBy`（`'recent' \| 'created' \| 'title' \| 'turns'`，默认 `'recent'`）、`pinnedWorldPackIds: string[]`（默认 `[]`，上限 60 去重）；更新 `DEFAULT_UI_SHELF`、`sanitizeShelf`、`mergeUiStatePatch` | 保持既有 `theme`、`ambience`、`input`、`features`、`shelf.mobileViewMode`、`shelf.groups` 兼容与校验不变 |
| `src/shared/types.ts` | 修改 | `DomainEventSchema`：`FACT_LEARNED` 增 `replaceKnowers: z.boolean().optional()`；`OPEN_LOOP_UPSERTED` 增 `clearFields: z.array(z.enum(['owner', 'counterparty', 'dueHint', 'resolutionNote', 'triggerAfterDay'])).optional()` | 既有事件与存量 SQLite `domain_events` JSON 反序列化 100% 兼容，不改 `SAVE_SCHEMA_VERSION` |
| `src/shared/worldpack-templates.ts` | 修改 | 仅把 `WORLDPACK_TEMPLATES`（`L27-73`）的 `tagline / description / capabilityBadges` 改为白话文案 | **严禁**修改 `id`、`defaultGenre`、`defaultTags`、能力开关、初始状态或实体数组 |
| `src/server/config.ts` | 修改 | `updateEngineSettings`（`L487-489`）：`copyKeyFrom` 先查本批 `nextModels[mp.copyKeyFrom]?.apiKey`（若来源在本批显式 `clearApiKey` 则不复用旧值），再回退 `beforeCfg[mp.copyKeyFrom]?.apiKey` | 保持其余模型更新、热刷新缓存与返回结构不变 |
| `src/server/engine/state-projector.ts` | 修改 | ① `FACT_LEARNED`（`L966-986`）：`ev.source === 'user_edit' && p.replaceKnowers === true` 时替换 `knownBy`（空数组保底 `[state.protagonist.name]`）；② `OPEN_LOOP_UPSERTED`（`L900-915`）：`ev.source === 'user_edit'` 时按 `p.clearFields` 清除对应字段为 `undefined` | **严禁**改动非 `user_edit` 事件的单调性与并集语义（`private` 升格、`local`/`public` 淘汰上限、`openLoops` LRU 均不动） |
| `src/server/index.ts` | 修改 | ① 新增 `PATCH /api/saves/:id/volumes/:volumeId`（调用 `SaveStore.updateL2Volume`）；② 增强 `PATCH /api/saves/:id/open-loops/:loopId` 支持 `null`/`""` 转 `clearFields`；③ `GET /api/worldpacks` 列表项新增 `tagsExplicit: Array.isArray(meta.tags)` | 全量通过 `lifecycle.mutateContentInPlace` 收口并发锁与 Copilot 中止；保留所有既有导出/备份路径与响应字段 |

### 2.3 修改文件（前端 `src/web/`）

| 文件路径 | 操作 | 核心改动范围 | 受保护不可破坏项 |
| :--- | :---: | :--- | :--- |
| `src/web/api.ts` | 修改 | `WorldPackListItem` 增 `tagsExplicit?: boolean`；新增 `api.patchL2Volume`；`patchOpenLoop` 入参支持可空字段 `null` | 不改动既有 API 签名或 SSE 解析逻辑 |
| `src/web/styles.css` | 修改 | 触屏小图标宽度兼容（防止 `h-4.5 w-4.5` 等小钮在粗指针下被拉成竖条）；移动端矮输入框字号/行高适配；统一禁用白底原生弹窗风格干扰 | 保留现有 `.novel-prose`、`.df-card`、`.df-surface`、`.df-switch`、`.df-preset-*` 与沉浸毛玻璃层 |
| `src/web/components/DfSelect.tsx` | 修改 | 下拉指示改为微弱 `ChevronDown` 旋转箭头；修复聚焦内嵌 `<button>`/`<a>` 时键盘回车/空格劫持 Bug；动态 `options` 变动重算位置与 `highlightIdx`；补 `Tab` 关闭、`scrollIntoView`、`Home`/`End`、`pointerdown`、`title` 提示与 ARIA 分离 | 保留 `header`、`footer`、`renderOptionRow`、`renderOptionAction`、`minMenuWidth` 等现有 props |
| `src/web/components/NavRail.tsx` | 修改 | 移动端底栏 `记忆`→`档案`；左侧明暗切换按钮统一用**动作文案**（暗夜时显示「切换浅色」，浅色时显示「切换暗夜」）；清理 `报错/降级` 为 `异常提醒`（保留详情区分） | 保持 5 大工作区路由与宽度动画 |
| `src/web/components/AppearancePanel.tsx` | 修改 | 文案对齐与字号底线（`≥11px`） | 保持桌面 Popover 与手机 Bottom Sheet 双形态 |
| `src/web/components/InspectorSettingsWorkspace.tsx`<br>`src/web/components/LogsPanel.tsx`<br>`src/web/components/TurnInspectModal.tsx` | 修改 | 重构「系统设置」为 4 分区（外观与阅读 / 聊天与偏好 / 模型与记忆 / 诊断与日志）；新增外观实时样例预览卡片；统一 `.df-switch`；合并「行动建议」后端+前端联动；超时改「秒」+ Key 明文切换 + 槽位复用 + 服务商快填；复用 `TurnInspectContent` 消除 400 行重复；收口日志导出菜单 | 保留 `modelsDirty`/`retrievalDirty` 吸底保存条与「保存并测连通」先落盘再探测逻辑 |
| `src/web/components/MemoryDagWorkspace.tsx` | 修改 | 重构「剧情档案」：顶部故事概览条；全页各 Tab 一键跳回聊天页指定回；修复记忆编辑吞逗号（改用 `CsvTextInput`）与私密备注漏展示 + 表单 `<label>` + 正序切换；开放「秘密/知情范围」可见性与知情人编辑；角色列表搜索/重要度筛选 + 点击态度对象互跳 + 时间锚点 + 去古风硬编码；卷宗支持手工编辑标题/摘要与目录导航；时间线支持倒序/直达当前进度/回号筛选/轴线视觉，状态记录支持筛选 | 保留 `aftermathStatus` 保护、删除两档（`suppress` / `purge`）语义、防覆盖锁提示 |
| `src/web/components/PlayWorkspace.tsx`<br>`src/web/components/ActionDock.tsx`<br>`src/web/components/TurnCard.tsx`<br>`src/web/components/SandboxDrawer.tsx`<br>`src/web/components/SandboxAdaptivePanels.tsx`<br>`src/web/components/CopilotDrawer.tsx`<br>`src/web/components/PlayAuxPanels.tsx`<br>`src/web/components/NoticePopupStack.tsx`<br>`src/web/App.tsx` | 修改 | 修复顶栏 `aftermath` 文案与锁死矛盾；修复 `NoticePopupStack` `:154` `!isError` Bug 并支持非阻断提示收拢；`globalToast` 避开底部输入卡；`CopilotDrawer` 与 `SandboxDrawer`/`PlayAuxPanel` 互斥打开并补 `Escape`；统一称谓「灵感助手」「作品/存档」；`TurnCard` 增一键复制正文、为「重新生成」加二次确认并拉开间距、润色退出拦截未保存修改、点尾注「深谋」直达分镜、修复 `.df-turn-card-cv` 弹层裁切；目录第 1 回起列出已加载回合+按回号直达；阅读流进度浮标；沙盘显示全部指标（去掉静默 `slice(0,4)`）、消除 5 项 4 列孤儿行、可点微调指示、用 `domainLabels.ts` 消灭英文枚举；统一 `DialogModal` 取代原生弹窗；移动端左上角封面加菜单徽标、消除双「收起」、触屏禁建议胶囊双击直发 | 严禁破坏 `saveStateReducer.ts` 单调合并、流式思维链分流、`ActionDock` 暂存载荷/`aftermathPending` 禁发不禁写契约、顶栏存档管理原有功能 |
| `src/web/components/LibraryWorkspace.tsx`<br>`src/web/components/PromoteEntityModal.tsx` | 修改 | 书架新增「存档抽屉/面板」（查看/续玩/新建/重命名/导出 `.md`/备份 `.sqlite`/删除存档 + 顶栏「导入存档」）；解锁桌面端列表视图、排序选择器与置顶；修复清空标签自动复活 Bug；封面破图 `onError` 兜底与差异化占位；新建作品弹窗标题框上移首屏、去 `autoFocus` 跳滚、增「创建并直接开局」；解决卡片嵌套 button ARIA、移动端 `···` ≥36px、弹窗补 `DialogModal`/`Escape`；`PromoteEntityModal` 改为白话、折叠高级检索字段、必填 `*`、大区用 `DfSelect`、已有词条默认合并更新而非 409 红错 | 保留 5 套模板生成与安全级联删除提示（增 `streaming` 防误删保护） |
| `src/web/components/StudioWorkspace.tsx`<br>`src/web/components/WorldPackStudio.tsx`<br>`src/web/components/PresetsRulesWorkspace.tsx`<br>`src/web/components/WorldPackConfigPanel.tsx`<br>`src/web/components/WorldPackMechanicsPanel.tsx`<br>`src/web/components/WorldPackCapabilitiesPanel.tsx`<br>`src/web/components/WorldPackRelationGraph.tsx`<br>`src/web/components/WorldPackSimulatorPanel.tsx`<br>`src/web/components/WorldPackVisualAssetsSection.tsx`<br>`src/web/components/ConditionSpecEditor.tsx`<br>`src/web/components/StateEffectEditor.tsx`<br>`src/web/components/StoryDirectivesEditor.tsx`<br>`src/web/components/CustomModulesEditor.tsx` | 修改 | 替换全机制编辑器 25 处原生 `<select>` 为 `DfSelect`、原生复选框逐步对齐 `.df-switch`/规范控件、硬编码 hex 改主题 CSS 变量；字号抬升至 `≥11px`，词条长文改正常阅读字体；拍平机制手风琴 6 层套娃盒子与重复标题；删 `卡 1｜`～`卡 4｜`、重复保存条（卡 2 与篇幅规格统一归吸底条）、词条重复触发选择器、关系页重复新增按钮、双 `+` 号；修 `CustomModulesEditor` 11/12 栅格、`WorldPackStudio` 窄右栏 4 列挤压、SVG 星图限高；补词条/开场白/正文规则吸底保存条与「放弃更改」、规则 `+ 新增` 与微件抽屉 `dirty` 守卫；新建人物 `mvuNames` 默认跟随名称；体检跳转自动展开目标条目并滚入视野；修正过期跨区路径与无数据空态；全量替换剩余非上下文黑话 | **严禁破坏** `extractMetaFormSlice` / `extractConfigMetaSlice` / `extractMechanicsMetaSlice` 对 `uiExtensions` / `textRules` / `uiConfig.*Asset` 的隔离；保留 `lintWorldPack` 保存前拦截与 `GET /export` vs `/export-json` 分离 |

---

## 三、接口、Schema 与清空语义合同

### 3.1 新增 / 修改 API 与 `ui-state` 合同表

| 方法与路径 | 入参校验（Zod） | 错误码 | 成功响应与 `Content-Type` | 旧端点保护 |
| :--- | :--- | :--- | :--- | :--- |
| `PATCH /api/saves/:id/volumes/:volumeId` | `{ title: z.string().trim().min(1, '卷宗标题不能为空').max(120), summaryText: z.string().trim().min(20, '卷宗摘要至少 20 字').max(20000) }` | `400` 校验失败；`404` 存档或卷宗不存在；`409` `SAVE_BUSY`（由 `SaveLifecycleService` 调度） | `200` `application/json`: `{ ok: true, volume: MemoryL2Volume }` | 保留既有 `POST /api/saves/:id/volumes/:volumeId/rebuild` 行为不变 |
| `PATCH /api/saves/:id/open-loops/:loopId` | 既有 `Partial<OpenLoopItem>`（扩展允许 `owner / counterparty / dueHint / resolutionNote: string \| null`、`triggerAfterDay: number \| null`） | `400` 非法值；`404` 存档或事项不存在；`409` `SAVE_BUSY` | `200` `application/json`: `{ event, openLoops, state }` | 完全向后兼容不传 `null` 的旧调用 |
| `POST /api/saves/:id/state-events` | `DomainEventSchema` 中 `FACT_LEARNED` 允许可选 `replaceKnowers?: boolean`（`user_edit` 专属语义）；其余校验不变 | `400` `INVALID_STATE_EVENT_REF` / Zod 错误；`409` `AFTERMATH_BUSY` | `200` `application/json`: `{ events, state, directiveEvaluations, activeModuleIds }` | 保留既有全部检验与响应，Pass 3 / 非 `user_edit` 绝不触发 `replaceKnowers` |
| `PATCH /api/settings` | 既有 `models` / `retrieval` / `logicEffort` / `logicFastEffort` / `globalTextRules` | `400` / `500` | `200` `application/json`: `EngineSettingsPayload` | 仅修复服务端同批次 `copyKeyFrom` 解析优先级，不改入参出参结构 |
| `PUT /api/ui-state` | `UiShelfSettings` 扩展 `desktopViewMode: 'grid' \| 'list'`、`sortBy: 'recent' \| 'created' \| 'title' \| 'turns'`、`pinnedWorldPackIds: string[]`（经 `sanitizeShelf` 清洗） | `200`（服务端归一化清洗，不破坏旧文档） | `200` `application/json`: `UiStateDocument` | 既有字段缺失时回落默认值 |
| `GET /api/worldpacks` | 无入参 | `200` | `200` `application/json`: `{ worldpacks }`，每项增 `tagsExplicit: boolean`（`Array.isArray(meta.tags)`） | 既有 `tags: string[]` 字段名与类型不变 |

### 3.2 全量可空 / 清空字段序列化约定

| 对象 / 字段 | 前端清空传值 | 后端归一化与落盘逻辑 | 回归验证点 |
| :--- | :---: | :--- | :--- |
| `OpenLoopItem` 的 `owner` / `counterparty` / `dueHint` / `resolutionNote` | 显式传 `null` 或 `""` | `PATCH /open-loops/:loopId` 识别并写入 `clearFields`；`state-projector.ts` 在 `ev.source === 'user_edit'` 时删键置 `undefined` | 清空已有 `counterparty`/`dueHint` 后重新 `GET /api/saves/:id` 确认为 `undefined` |
| `OpenLoopItem.triggerAfterDay` | 显式传 `null` | `PATCH /open-loops/:loopId` 识别 `null` 写入 `clearFields: ['triggerAfterDay']`；投影器置 `undefined` | 取消「第 N 日触发」后不再显示逾期红色角标 |
| `EpistemicFact` 知情人列表（`FACT_LEARNED`） | `visibility` + `knownBy: string[]` + `replaceKnowers: true` | `ev.source === 'user_edit' && p.replaceKnowers` 时以规范化 `normalizedKnowers`（为空兜底 `[protagonist.name]`）替换旧 `knownBy`；`private` 仍强制仅主角 | `local` 秘密移除某角色后重启刷新不回弹；切回 `private` 重置为仅主角 |
| `WorldPackMeta.tags` | 显式传 `[]` | `WorldPackStore.updateMeta` 保存 `tags: []`；`GET /api/worldpacks` 返回 `tags: [], tagsExplicit: true`；前端 `deriveWorkTags` 仅在 `!wp.tagsExplicit` 时生成默认题材标签 | 书架编辑标签全部删除并保存，刷新后保持无标签 |
| `EngineSettings.models[k].apiKey` | 留空传 `undefined` 不覆盖；显式清除传 `clearApiKey: true`；复用传 `copyKeyFrom` | `updateEngineSettings` 先从同批 `nextModels[copyKeyFrom]?.apiKey` 读取（若来源本批 `clearApiKey` 则跳过），再回退 `beforeCfg` | 同批设置主笔新 Key 并让逻辑模型 `copyKeyFrom: 'writer'` 后双方同步生效 |
| `UiShelfSettings.pinnedWorldPackIds` / `groups` | 清空传 `[]` | `refreshLibrary` 删除作品后同步过滤 `groups` 与 `pinnedWorldPackIds` 并立即 `PUT /api/ui-state` | 删除在分组或已置顶的作品后刷新，失效 ID 不再残留于 `ui-state.json` |

---

## 四、跨字段联动、域约束与前端防坑点

### 4.1 联动与取消路径矩阵

| 触发操作 | 确认联动范围（精确到字段） | 取消 / 回滚行为 | 落盘边界 |
| :--- | :--- | :--- | :--- |
| 设置页切换「生成每回行动建议（`retrieval.enableOptions`）」 | 仅改 `retrievalDraft.enableOptions`；若保存为 `false`，在「聊天与偏好」区将该联动卡显示为“后台生成已关闭，前端选项暂不展示”；开启后恢复「在输入框上方显示建议行动选项（`uiState.input.showActionOptions`）」切换能力 | 点「放弃更改」恢复 `retrievalDraft`，不触碰 `uiState.input.showActionOptions` | 分别落盘 `engine-settings.json` 与 `ui-state.json`，互不污染草稿 |
| 设置页模型卡点「复用某槽位地址与密钥」 | 立即把源槽位当前草稿 `baseUrl` 写入目标 `modelDrafts[k].baseUrl`，设置 `copyKeyFrom: sourceKey`、清空 `apiKey` 输入 | 点吸底「放弃更改」完整重置 `modelDrafts`（含 `copyKeyFrom`） | 确认保存或「保存并测连通」时才落盘 `engine-settings.json` |
| 剧情档案点击「删除记忆」两档操作 | `suppress`：转为轻墓碑不入史并刷新记忆列表与主动提示（若落入已归档卷宗则提示可重总结该卷）；`purge`：物理移除 `memory_l1` 等待重抽 | 点「取消」收起行内确认条，零网络请求 | 仅当前存档 `.sqlite` |
| 创作工坊新建人物词条填写「词条名称（`comment`）」 | 仅当 `isNew && entityDraft.category === 'character' && !mvuManuallyEdited` 时，自动同步 `mvuNames = [comment.trim()]`（过滤空串） | 切换其他词条或点击「放弃更改」还原旧词条，不写入未保存状态 | 点击保存并过 `lintWorldPack` 后写入当前 `worldpack.sqlite` |
| 创作工坊配置/机制页去除卡 2 与篇幅内联保存后操作吸底条 | 作品配置页修改 `metaDraft` 或 `initialStateDraft` 统一亮起吸底条；点「校验并保存」按脏切片顺序调用 `lint` + `updateWorldPackMeta` / `updateWorldPackInitialState` | 点「放弃更改」同事务还原 `metaDraft` 与 `initialStateDraft`（篇幅页同事务还原 `specDraft`） | 仅写当前作品或当前预设，绝不触碰 `save.sqlite` |
| 书架删除作品 | 确认框显示关联存档数量；删除成功后调用 `refreshLibrary()` 过滤失效 `groups` 和 `pinnedWorldPackIds` 并立即 `PUT /api/ui-state` | 点击取消或 `Esc` 关闭弹窗；若 `streaming === true` 且目标为当前在玩作品则禁止删除并 toast 提示 | 删除目标作品及关联存档 `.sqlite`，同步清理 `ui-state.json` |
| 书架点击 0 存档作品卡片 | `openings.length >= 2` 时调用 `onOpenNewSaveModal(wp.id)` 供选开场白与预设；仅 `openings.length <= 1` 直接 `api.createSave` 并切入 `play` | 关闭新建存档弹窗不产生空存档 | 用户确认后才创建 `save.sqlite` |
| 聊天页打开「灵感助手」抽屉 | 自动关闭右侧「实时沙盘（`drawerOpen = false`）」与 `playAuxPanel = null`；反之打开沙盘或目录/检索也自动关闭灵感助手（桌面与移动端均清晰互斥） | 按 `Esc` 或点关闭按钮收起当前抽屉 | 仅前端视图态 |

### 4.2 作用域白名单与前端防呆红线

1. **防吞逗号铁律**：`MemoryDagWorkspace` 中编辑剧情记忆的 `presentEntities` / `mentionedEntities` / `commitments` 以及编辑秘密的 `knownBy` 名单，**必须**复用 [CsvTextInput.tsx](file:///c:/Users/lenovo/Desktop/DSH工作目录/sillytarven/角色卡/工作空间/造梦工坊/src/web/components/CsvTextInput.tsx)，严禁在 `onChange` 中实时 `splitTags().join(', ')` 回写受控输入框。
2. **数字输入防回弹铁律**：设置页模型 `timeout`（单位改**秒**）与高级检索数字框必须允许用户临时清空或键入半截数字（字符串草稿或允许临时空串，在 `onBlur` 与保存前做范围钳制 `clamp`），严禁 `Number(e.target.value) || fallback` 在每次输入空串时强行弹回默认值。
3. **React `key` 与折叠态隔离**：`WorldPackInitialStateEditor` 人物表及 `CapabilitiesPanel` / `BucketsEditor` / `ExplicitSkillsEditor` / `CalendarConfigEditor` / `StoryDirectivesEditor` / `CustomModulesEditor` / `StateEffectEditor` 的列表渲染**严禁**以正在编辑的 `name`/`key`/`id` 作 React `key` 或折叠面板展开状态键（使用稳定下标或不可变内部 key）。
4. **跨页跳转定位防重置**：
   - 从「剧情档案」任何回号点击「查看正文」跳回「聊天会话」时，先执行 `setWorkspace('play')`，再在同回调或微任务中执行 `handleJumpToTurn(turnIndex)`，确保 `scrollTarget` 生效且不被切页重置。
   - 从「创作工坊」体检报告点击「去修改 →」跳转至具体 `StoryDirective` 或 `CustomModule` 时，除展开外层手风琴外，**必须**自动将该条目的内部折叠开关设为展开态，并在下一帧通过 `[data-directive-editor-id="..."]` / `[data-module-editor-id="..."]` 执行 `scrollIntoView({ block: 'center', behavior: 'smooth' })`。
5. **零作品专名硬编码红线（`test:phase3` / `test:phase4` 门禁）**：设置页「外观实时预览卡片」的示范文本必须使用 100% 通用中性中文文学示例（如写雨夜巷口灯火与对话双引号/「」词句对比），**绝对不得**出现任何具体小说专名或固定字数区间字符。
6. **响应式与触屏修复红线**：桌面 `1440×900` 与移动端 `390×844` 必须零横向滚动条；所有弹窗统一用 `DialogModal` / `createPortal` 挂载并响应 `Escape`；修复 [styles.css](file:///c:/Users/lenovo/Desktop/DSH工作目录/sillytarven/角色卡/工作空间/造梦工坊/src/web/styles.css#L835-L896) 中粗指针设备小图标畸变与 16px 撑破矮输入框问题。

---

## 五、分批施工任务（按顺序执行，单批完备自洽）

### Batch UX-1｜全站视觉基线、公共控件与黑话清洗底座

- [√] **1.1｜修复触屏样式与提升全站字号呼吸感（`src/web/styles.css`）**：
  - 将 `@media (hover: none) and (pointer: coarse)` 中的 `.df-btn-ghost` 细小图标按钮同步补充 `min-width: 36px`（同时提供 `.df-btn-compact` 给明确仅需紧凑微调的加减钮并保证足够间距与 `rounded-md` 不变形）；修复 `<768px` 输入框 `font-size: 16px` 与 `h-6`/`h-7` 冲突（提升高频编辑框移动高度至 `min-height: 36px` 或 `py-1.5`）。
  - 统一建立辅助文字底线：全站正文/表单说明/标签原则上 `≥11px`（仅角落窄计数角标极限 `10.5px`），消除全站 `9px`/`9.5px` 微小文字。
- [√] **1.2｜新建 `DfSwitch.tsx` 与 `DialogModal.tsx`**：
  - 创建 [src/web/components/DfSwitch.tsx](file:///c:/Users/lenovo/Desktop/DSH工作目录/sillytarven/角色卡/工作空间/造梦工坊/src/web/components/DfSwitch.tsx) 封装 `.df-switch`。
  - 创建 [src/web/components/DialogModal.tsx](file:///c:/Users/lenovo/Desktop/DSH工作目录/sillytarven/角色卡/工作空间/造梦工坊/src/web/components/DialogModal.tsx)，提供 `useEscapeKey`、`DialogModal`、`PromptDialog`、`ConfirmDialog`，支持 `role="dialog" aria-modal="true"` 与 IME 防误触。
- [√] **1.3｜新建 `domainLabels.ts` 消灭全站英文状态枚举直出**：
  - 创建 [src/web/domainLabels.ts](file:///c:/Users/lenovo/Desktop/DSH工作目录/sillytarven/角色卡/工作空间/造梦工坊/src/web/domainLabels.ts)，导出完整的中文映射表及统一的 `formatEventBadge` / `formatEventLedgerItem`，彻底替换 `resolved` / `archived` / `private` / `local` / `public` / `upsert` / `set` / `remove` / `core` / `adaptive` / `situational` 等裸英文枚举；移除 `SandboxDrawer.tsx` 重复格式函数。
- [√] **1.4｜升级 `DfSelect.tsx` 识别度与键盘交互 Bug**：
  - 将触发器右侧 `6px` 空心圆点替换为精致 `ChevronDown`（展开时旋转 180°）；
  - 修复 `handleKey`（`L161-199`）：当 `document.activeElement` 在 `BUTTON`/`A` 上时**绝不**拦截 `Enter`/`Space`；增加 `Tab` 关闭、`Home`/`End`、`scrollIntoView({ block: 'nearest' })`、切换 `options` 时重算浮层位置与 `highlightIdx`、改用 `pointerdown` 外部关闭、为截断选项补 `title`，并将 `header`/`footer` 移出 `role="listbox"`。
- [√] **1.5｜抽取共用 `TurnInspectContent.tsx` 消除双份透视镜维护**：
  - 将 `TurnInspectModal` 与 `InspectorSettingsWorkspace` 中的回合透视内容合并入 `TurnInspectContent.tsx`，保留全部 `Pass 0/1/2`、`L0/L1/L2`、`KV Cache`、`RRF/Rerank/Jev` 与 `system/user/assistant` 徽章，同时包含 `promptFilter` 关键字过滤与降级告警展示，修复 `路由：... · 大区：...` 分隔符缺失问题。
- [√] **1.6｜对齐 `NavRail.tsx` 导航文案与暗夜/浅色动作词**：
  - 移动端底栏 `记忆` 改为 `档案`；左侧明暗切换按钮文案统一改为动作语义（当前暗夜时显示「切换浅色」，当前浅色时显示「切换暗夜」）；底部告警按钮文案从 `报错 / 降级` 改为 `异常提醒`（保留计数与点击打开历史记录）。

### Batch UX-2｜「系统设置」全面重构与实时预览

- [√] **2.1｜重排「系统设置」4 分区结构（`InspectorSettingsWorkspace.tsx`）**：
  - 将原本 3 页签重构为更顺手的 **4 分区**：`阅读与外观`（默认打开第一页） / `聊天与偏好` / `模型与记忆` / `系统诊断`。
  - 精简顶部冗余标题栏占用；所有「阅读与外观」「聊天与偏好」布尔开关全量替换为 `DfSwitch`。
- [√] **2.2｜重构「阅读与外观」与新增实时预览卡片**：
  - 左侧/上方提供主题风格（4 套 + 跟随作品）、明暗分段开关（与 `NavRail` 一致）、正文字体、字号、全局背景上传与 3 组滑块；
  - 右侧/下方嵌入**实时效果预览卡片**（随背景图、暗化遮罩、模糊、卡片透明度、字体、字号与「双色引用高亮」开关实时渲染，正文采用 100% 通用原创示例，零作品硬编码），并增加「恢复默认阅读外观」快捷按钮（仅重置外观参数，不影响模型设置）。
- [√] **2.3｜重构「聊天与偏好」与合并行动建议联动**：
  - 收纳滚动方式、发送快捷键、正文引用双色、以及功能入口开关（文字统一为 `显示「灵感助手」入口`、`显示全文检索入口`、`显示整回收藏入口`）；
  - 将原先割裂在两个 Tab 的「生成每回行动建议（后端）」与「显示建议行动选项（前端）」放在同一卡片内上下说明与联动（前端明确展示两者关系：后端关闭时提示“AI 将不再生成选项以提速省流”并置灰前端显示开关，确保修改体验一致且取消设置草稿不污染 `uiState`）。
- [√] **2.4｜重构「模型与记忆」与修复 `copyKeyFrom` 后端解析（`src/server/config.ts` + 前端）**：
  - 保留 `writer` / `logic` / `fastRewrite` / `jev` / `embedding` / `rerank` 槽位标识与 Pass/L0-L2 上下文解释，优化 6 张卡片视觉留白与字号（`≥11px`）：
    - 超时输入单位改为**秒**（内部换算 `ms`，输入过程允许暂空并在失焦时钳制）；
    - API Key 输入框增加「小眼睛」显隐切换；
    - 为全部 6 个槽位提供「复用其他槽位配置（地址 + 密钥）」快捷按钮（含同批刚填未保存的 Key，配合 `src/server/config.ts` 修复 `nextModels` 优先解析）与常见服务商 URL 快填（如 OpenAI / Anthropic / DeepSeek / OpenRouter / 硅基流动 / 本地 Ollama，去掉「复用硅基 Key」硬绑定文案）；
  - 记忆检索策略区顶部提供 3 个情景快捷档位按钮（`均衡推荐` / `极速省流` / `深度长线回忆`）一键设置组合参数，下方保留清晰白话化的下拉与折叠式「高级检索参数」，并确保「高级」内部输入框字号与列间距舒朗不挤。
- [√] **2.5｜精简「系统诊断」与「运行日志」（`LogsPanel.tsx` + 复用 `TurnInspectContent`）**：
  - `InspectorSettingsWorkspace` 的回合透视直接渲染 `<TurnInspectContent />`，保留左侧主线回合列表与 `DfSelect` 切换存档；
  - `LogsPanel.tsx` 顶栏按钮瘦身：将 5 个并排导出/复制按钮收敛为「复制诊断包」主按钮 +「导出 / 复制 ▾」下拉菜单（内含：复制当前视图、导出 TXT、导出 TXT+诊断包、导出 JSONL），工具栏从 3 行压到 2 行且视觉更透气。

### Batch UX-3｜「剧情档案」全面重构与精准后端补齐

- [√] **3.1｜补齐后端卷宗编辑、OpenLoop 清空与 Epistemic 替换能力（`src/shared/types.ts`、`state-projector.ts`、`src/server/index.ts`、`api.ts`）**：
  - 实现 `PATCH /api/saves/:id/volumes/:volumeId`（Zod 校验标题 1–120 字、摘要 20–20000 字，调用 `SaveStore.updateL2Volume`）；
  - 增强 `PATCH /api/saves/:id/open-loops/:loopId` 与 `state-projector.ts` `OPEN_LOOP_UPSERTED`，支持清空 `owner` / `counterparty` / `dueHint` / `resolutionNote` / `triggerAfterDay`；
  - 增强 `FACT_LEARNED` 在 `ev.source === 'user_edit' && p.replaceKnowers === true` 时精准替换 `knownBy` 列表。
- [√] **3.2｜「剧情档案」页头新增故事概览条与全页「跳回聊天正文」能力（`MemoryDagWorkspace.tsx` + `App.tsx`）**：
  - 页头下方/内侧展示简洁概览条：`当前纪年 · 地点 · 已推进 X 日 · 共 N 回 · 待收伏笔 M 条 · 已归档 K 卷`；
  - `App.tsx` 向 `MemoryDagWorkspace` 传入 `onJumpToTurnInPlay: (turnIndex: number) => void`，在剧情记忆卡片、阶段卷宗、时间线节点均提供「查看原文 / 跳转第 N 回」按钮。
- [√] **3.3｜Tab 1「剧情记忆」修复与升级**：
  - 记忆编辑中的 `presentEntities` / `mentionedEntities` / `commitments` 改用 `CsvTextInput` 彻底解决吞逗号 Bug；
  - 为所有 7 个编辑框补齐清晰中文 `<label>`（替代只靠 placeholder）；
  - 在浏览卡片补全显示 `fm.privateNotes`（标记「仅主角知晓备注」）；
  - 顶部增加「倒序 / 正序」切换按钮；删除提示语去掉「重压卷宗」「不入史」改为「永久隐藏此条记忆（AI 不会再想起这段） / 清除记忆以便稍后重新总结」；标签清洗 `人工锁定`→`已手动锁定`、`曾降级兜底`→`自动总结异常（可重试）`。
- [√] **3.4｜Tab 2「伏笔与秘密」双向可编修**：
  - 统一页签内部术语为「伏笔与待办」与「秘密与知情范围」（状态改为 `未完成 / 推进中 / 已完成 / 已违约 / 已放弃`）；
  - 左侧伏笔：新增框提示当前故事已至第 X 日；编辑态开放修改类型、发起方、相关方、触发日；支持删除误建条目（走 `patchOpenLoop` 放弃或状态移除确认）；
  - 右侧「秘密与知情范围」开放编辑：每条增加「编辑」按钮，允许修正摘要、切换可见性（`仅主角私密` / `局部知情` / `公开事实`）及用 `CsvTextInput` 增删知情人名单（调用 `api.applyStateEvents` 发 `FACT_LEARNED` + `replaceKnowers: true`），且切换为「仅主角私密」时明确提示知情名单将清空为仅主角。
- [√] **3.5｜Tab 3「角色变化」去枚举与导览增强**：
  - 左侧角色栏增加「姓名/身份搜索框」与重要度/状态筛选胶囊（`全部 / 核心 / 重要 / 帮手 / 龙套 / 已故`）；
  - 右侧去掉古风硬编码 `子嗣/未育`（仅当实际有值且非 `'未育'` 时温和展示），补展示角色数值（如有），「对他人态度」中的对象姓名支持点击一键跳转到该角色档案；
  - 变化记录通过 `domainLabels.ts` 汉化 `core/adaptive/situational/stance`，并在每条变化前显示对应的回合号（基于 `activeSave.turns` 映射 `h.turnId` → `第 N 回`）以还原时间脉络。
- [√] **3.6｜Tab 4「阶段卷宗」支持手动微调、目录与导出**：
  - 为每卷卡片新增「编辑本卷」按钮（内联修改标题与摘要，保存调 `api.patchL2Volume`，摘要 `<20` 字时给明确内联校验提示）；
  - 卷宗页顶部增加卷号快速锚点导航（>2 卷时显示）+ 「跳转对应章节区间」+ 「导出全卷编年史（.md）」纯前端汇总下载。
- [√] **3.7｜Tab 5「时间线」重构为真正好用的竖向时间轴**：
  - 增加**倒序 / 正序**切换（默认倒序让最新进度置顶）+「跳转当前进度」+ 按回号快速过滤定位；
  - 用竖向时间轴连线样式替代扁平卡片列表，高亮当前进度与异常待重抽节点；分叉操作用 `PromptDialog` 取代原生 `window.prompt()`，回滚确认用 `ConfirmDialog`；去掉文案中的 `单链线性`、`物理回滚` 黑话；
  - 子标签「状态变更记录」接入 `domainLabels.ts` 的 `formatEventBadge`，并增加按类型/来源筛选。

### Batch UX-4｜「聊天会话」降噪、浮层互斥与护手升级

- [√] **4.1｜统一称谓「灵感助手」与「作品 / 存档」（全文件）**：
  - 将 `App.tsx`、`PlayWorkspace.tsx`、`ActionDock.tsx`、`CopilotDrawer.tsx`、`TurnCard.tsx`、`PlayAuxPanels.tsx` 中的 `外置大脑` / `Copilot` / `第 0 回`（显示统一为 `序幕` 或保留术语） / `世界包` / `角色卡` / `独立会话` 按 1.3 规则表清洗。
- [√] **4.2｜修复浮层冲突、Toast 遮挡与通知弹窗 Bug（`App.tsx` + `NoticePopupStack.tsx` + `PlayWorkspace.tsx` + `CopilotDrawer.tsx`）**：
  - `globalToast` 桌面端位置从 `bottom-5` 调整至顶部安全区下方（如 `top-16 sm:top-16`）或保证不覆盖 `ActionDock` 输入卡；
  - 修复 `NoticePopupStack.tsx:154` 多余 `!isError` 导致 Pass 3 彻底失败时不显示「重抽场记」的 Bug；对于非阻断警告类（`level === 'warn'`）提供更克制的收拢态/一键最小化，避免长驻压住右侧抽屉顶部按钮；
  - `App.tsx` 打开「灵感助手」时互斥关闭右侧沙盘与 `playAuxPanel`，反之亦然；为 `CopilotDrawer`、`PlayAuxPanel`（含 click-outside 透明遮罩）与回滚确认弹窗补全 `Escape` 关闭（并改回滚确认为 `ConfirmDialog`）；修复移动端检索面板出现双「收起」按钮的问题。
- [√] **4.3｜修复顶栏文案矛盾与移动端隐蔽入口（`App.tsx` + `PlayWorkspace.tsx`）**：
  - `App.tsx:2588` 顶栏「后台记录同步中」提示改为真实语义（“后台正在记录本回变动，完成后即可发送下一轮；当前可先起草内容”）；
  - 精简桌面/手机顶栏冗余按钮（手机端左上角封面缩略图右下角叠加清晰的小菜单角标图标提示可呼出主导航；合并重复的「新开存档」杂项入口）；
  - 去掉 `App.tsx:2642`「目录」按钮上错放的收藏数字徽章，给桌面端明确分开或对称呈现「目录」「收藏」「检索」「灵感助手」入口。
- [√] **4.4｜`TurnCard.tsx` 护手防误触、复制正文与分镜快捷展开**：
  - 正文操作区新增「复制正文」按钮；
  - 「重新生成」增加轻量 `ConfirmDialog`（或防手滑二级确认气泡）并与「编辑正文」拉开间距；
  - 退出正文编辑器时若 `proseDraft !== turn.proseText` 则弹出 `ConfirmDialog` 拦截防丢稿，工具栏补充 `Ctrl+S 保存 · Esc 取消` 提示；
  - 点击尾注中的 `深谋 ·` 直接切换展开导演思路；
  - 修复 `.df-turn-card-cv` 容器内弹层裁切风险（将 `moreMenuOpen` / `openingMenuOpen` 弹层通过 `createPortal` 或合理定位挂载并补 `Escape` 监听）；
  - 替换 `TurnCard.tsx:528` 原生 `window.prompt()` 分叉弹窗为 `PromptDialog`。
- [√] **4.5｜`PlayAuxPanels.tsx` 目录增强与长档阅读进度**：
  - 「目录」在无卷宗（第 1 回起）即展示当前存档已加载回合索引列表 + 「输入回号快速跳转」框，不再空窗；移除 `SearchPanel` 死状态 `scope`/`pendingHit`；
  - 在 `PlayWorkspace` 阅读流非底部浏览长档时，悬浮胶囊增加轻量当前回号指示（如 `第 18 / 64 回`）+ 「跳至序幕」快捷按钮。
- [√] **4.6｜`ActionDock.tsx`、`SandboxDrawer.tsx`、`SandboxAdaptivePanels.tsx` 去黑话与细节修复**：
  - `ActionDock`：`极速两段式` 保持上下文可辨识度，其余 `载荷`、`显式发动（引擎硬锁受保护资源）`、`遥测` 说明改为直白表达；触屏设备禁用行动建议胶囊「双击直发」改用明确图标按钮或单击填入，消除误触；移动端输入栏左排图标补短文字或更高辨识度 tooltip。
  - `SandboxDrawer` & `SandboxAdaptivePanels`：使用 `domainLabels.ts` 消灭全部英文枚举；**取消主角指标 `meters.slice(0, 4)` 静默截断**，改为自适应 2/3/4 列（3 项排 3 列，4 项排 4 列，5–6 项排 3 列两行，消除 4+1 孤儿行）；为可点击微调的指标卡加上悬浮/常驻微调铅笔指示；给记忆/卷宗/已闭环/知情列表明确标注「展示最近 X / 共 Y 条，前往剧情档案查看全部」并可一键跳转；为沙盘单点「标为完成/归档/删收藏」增加清晰悬停确认或 Toast 提醒；`CopilotDrawer` 清理上下紧邻重复的「填入导演纸条」按钮。

### Batch UX-5｜「作品书架」存档闭环、桌面列表与升格弹窗减负

- [√] **5.1｜「作品书架」打通存档管理闭环（`LibraryWorkspace.tsx` + `App.tsx`）**：
  - 卡片与列表行展示存档数量（如 `12章 · 3档`）与最近游玩时间；
  - 新增「作品存档抽屉 / 弹层」（点击卡片上的存档数徽章或作品菜单「管理存档」打开）：列出该作品名下全部存档（标记当前激活档与分叉来源），支持直接 **切换续玩 / 新建存档 / 重命名 / 导出正文（.md）/ 备份存档（.sqlite）/ 删除存档**；
  - 书架顶栏「更多/导入」增加 **「导入存档（.sqlite）」**，并在顶栏导出/导入提示中清楚区分「作品包（.worldpack.sqlite）」与「存档备份（.sqlite）」。
- [√] **5.2｜修复书架点击开局逻辑与新手空态（`App.tsx` + `LibraryWorkspace.tsx`）**：
  - 在书架点击 0 存档作品时：若 `wp.openings.length >= 2`，弹出选开场白弹窗（`openNewSaveModal(wp.id)`）而不跳过选择静默建档；
  - 书架空态补充醒目图标与「+ 新建作品」「导入作品包」内联 CTA；Play 无作品空态引导直接跳往「作品书架」或打开新建作品弹窗，消除死胡同。
- [√] **5.3｜解锁桌面列表视图、排序与置顶，修复封面/标签/弹窗问题**：
  - 去掉 `{isMobile && ...}` 限制，桌面端同样支持「封面网格 / 详情列表」切换（持久化到 `uiState.shelf.desktopViewMode`）；新增排序下拉（最近活跃 / 最新创建 / 名称 / 章节数，持久化 `sortBy`）与作品置顶切换（`pinnedWorldPackIds`）；
  - 修复标签删光后自动复活问题（利用 `wp.tagsExplicit`）；标签条增加左右渐变提示；
  - 封面 `<img>` 增加 `onError` 回退占位；无封面作品按作品 ID 哈希分配柔和差异化配色，空分组渲染空文件夹样式而非 4 个灰块；
  - 修复卡片内嵌套 `<button>` ARIA 违例与双 Tab 焦点，移动端 `···` 按钮热区提升至 `h-9 w-9`；
  - 修复新建分组弹窗漏掉 `createPortal` 问题，全书架 7 个弹窗统一接入 `DialogModal`（支持 `Escape` 与 ARIA），「确认解散」旁增加「取消」；
  - 删除作品接入 `streaming` 保护与 `refreshLibrary` 同步清理持久化 `uiState.shelf`。
- [√] **5.4｜精简新建作品弹窗（`LibraryWorkspace.tsx` + `worldpack-templates.ts`）**：
  - 收紧模板卡片高度使「作品标题（必填）」始终落在首屏视野内，去掉下方表单 `autoFocus` 导致的开窗跳滚；
  - 底部同时提供「创建并直接开局」与「创建并编辑设定」两个按钮；模板说明文案同步 1.3 去黑话。
- [√] **5.5｜减负并修复 `PromoteEntityModal.tsx`**：
  - 标题与文案去黑话（`固化升格`→`保存设定到百科`，`沉淀写回 WorldPack`→`收录到作品百科`，`事件树`→`仅当前存档`，`常驻 L0`→`每回必带`，去掉 `Core/Adaptive/Situational/card/content`）；
  - 将百科索引高级参数（别名、目录简述、启用策略、目录可见性）折叠进「高级设置」；必填字段加 `*`；`所属大区` 在有预设大区时改用 `DfSelect` 并在 `capabilities.regions` 关闭时隐藏；`数量/归属` 仅对 `item` / 适配类别展示并加 `min={0}`；
  - `comment` 默认跟随 `name` 同步（手动改动后解绑）；当 `alreadyInWorldPack === true` 时默认作为温和的「更新已有词条（merge）」模式而非先发 `reject` 故意撞出 409 红警；关闭接入 `Escape`、增加未保存草稿关闭确认、保存成功弹出 `onToast`。

### Batch UX-6｜「创作工坊」视觉统一、套娃拍平与保存心智收口

- [√] **6.1｜消灭 25 处原生 `<select>` 与硬编码 hex 色（机制全子编辑器）**：
  - 将 `WorldPackCapabilitiesPanel.tsx`（1 处）、`ConditionSpecEditor.tsx`（11 处）、`StateEffectEditor.tsx`（10 处）、`StoryDirectivesEditor.tsx`（2 处）、`CustomModulesEditor.tsx`（2 处）全部替换为 `DfSelect`；
  - 清理 `WorldPackStudio.tsx`、`WorldPackConfigPanel.tsx`、`WorldPackMechanicsPanel.tsx`、`WorldPackRelationGraph.tsx` 中的写死 hex 色（如 `#8b5cf6` 等），统一使用主题 CSS 变量。
- [√] **6.2｜抬升字号底线与拍平 6 层套娃结构**：
  - 全工坊表单标签与小按钮抬升至 `≥11px`；词条「详细设定正文」（`WorldPackStudio.tsx:2522`）从 `font-mono` 改回常规正文字体；
  - `WorldPackMechanicsPanel.tsx` 折叠展开后，子组件 `CapabilitiesPanel` / `StoryDirectivesEditor` / `CustomModulesEditor` / `ExplicitSkillsEditor` **去掉重复的外层 `.df-card` 与重复标题/描述**，把 `+ 添加` 整合进单行操作头，减少 2–3 层嵌套边框；
  - 修复 `CustomModulesEditor.tsx:328` 11/12 列栅格缺失、`WorldPackStudio.tsx:2564` 窄右栏 4 列挤压（改自适应 `xl:grid-cols-4` 或 2 列流式）、`WorldPackRelationGraph.tsx:62` SVG 限制 `max-h-[460px]` 并对 >32 条关系边提示折叠。
- [√] **6.3｜清理重复控件与收口保存心智**：
  - 去掉 `WorldPackConfigPanel.tsx` 中的 `卡 1｜`～`卡 4｜` 设计稿编号，删除卡 2 内联「放弃更改/保存开局状态」重复保存按钮，统一交由底部吸底保存条处理；
  - 删除 `PresetsRulesWorkspace.tsx:1696-1715` 篇幅字数旁重复的内联「还原/保存」，统一由底部吸底保存条处理；
  - 删除 `WorldPackStudio.tsx:2565` 折叠区内重复的「触发方式」下拉、关系页重复的「新增关系」主按钮、按钮双 `+` 号、`WorldPackMechanicsPanel` 标题与右侧重复计数、词条旁不可编辑随机 `entityDraft.id` 展示，以及 `PresetsRulesWorkspace` Row 2 重复 Token 徽章；
  - 为**词条、开场白、正文排版与净化规则**补齐底部吸底保存条与「放弃更改」按钮（长表单滚到底部也能直接保存/还原）；
  - 为 `PresetsRulesWorkspace` 规则页 `+ 新增` 与 `WorldPackStudio` `openWidgetEditor` 补齐脏态拦截；统一微件抽屉保存按钮至底栏；跨区切换脏态弹窗写明具体哪个子页签未保存。
- [√] **6.4｜修复创作卡点与残留黑话（`WorldPackStudio` + `PresetsRulesWorkspace`）**：
  - 新建 `character` 词条时把「关联角色名」默认跟随词条名并放到显眼基础区，避免漏填断联；
  - 体检报告「去修改 →」跳转至 `storyDirectives` / `customModules` 时自动展开该条目并滚动高亮；
  - 修正过期跨区路径（`正文规则`→`正文排版与净化`，`能力开关`→`玩法功能开关`），并增加「返回作品配置」快捷入口；
  - 为空列表与初始加载补齐优雅占位与空态主 CTA（含规则页空层级右侧补「+ 新增规则」）；
  - 将 `PresetsRulesWorkspace` 新建/复制预设的 `window.prompt()` 改为 `PromptDialog`，全工坊 `window.confirm` 逐步替换；把预设单选组扩展为可直接查看/编辑任意非选中项文案；清理全部 1.3 黑话清单中列出的残留词（`世界百科工坊`→`创作工坊`、`关系边`→`人物关系`、`一跳星图`→`关联关系图`、`契约体检`→`设定完整度检查`、`活体目录`、`常驻易变红警`、`Jev 质检通道`、`前缀缓存`、`灾难性回溯 (ReDoS)`、`speakerTemplate`、`Flags`、`(Toggle)/(Radio)` 等）。

---

## 六、契约影响五问自检（对照 `CONTEXT_AND_WORLDPACK_CONTRACT.md`）

- [√] **问 1（是否破坏六条数学不变量）**：不会。不变量 1–6 由 `Pass 0–3`、`SaveStore`、`state-projector.ts`、`context-frame.ts` 保障；唯一涉及 `state-projector.ts` 的 `FACT_LEARNED.replaceKnowers` 与 `OPEN_LOOP_UPSERTED.clearFields` 严格限定在 `ev.source === 'user_edit'`，非人工路径完全不变，`private` 降级仍强制重置为仅主角。
- [√] **问 2（`Pass 2` 与灵感助手是否同源）**：是。不改动 `computeMemoryPartition()`、`buildSharedContextFrame()` 等同源核；全站界面统称「灵感助手」仅属前端展示文案映射，不改后端链路。
- [√] **问 3（线性时间线 / 回滚 / 重续 / 分叉 / 场记流控 / `uiState` CAS 是否自洽）**：是。新增 `PATCH /api/saves/:id/volumes/:volumeId` 走 `SaveLifecycleService.mutateContentInPlace`（排空 `save_idle` + 中止灵感助手 + 调用既有 `SaveStore.updateL2Volume` 自增 `contentRevision`）；扩展 `uiState.shelf` 仅增 3 个清洗字段，不影响 `saveUiPending` CAS。
- [√] **问 4（异常输入与边界守卫）**：是。`PATCH /volumes/:volumeId` 校验标题非空且摘要 `>= 20` 字（与 SQLite `CHECK` 及 `normalizeAndValidateL2Output` 一致）；所有输入框支持 IME 组合拦截与空值归一化；删档受 `streaming` 防线约束。
- [√] **问 5（版本守卫、零硬编码与全套件门禁）**：是。保持 `SAVE_SCHEMA_VERSION = 8` / `WORLDPACK_SCHEMA_VERSION = 2` / `CANON_SCHEMA_VERSION = 1` / `PRESET_SCHEMA_VERSION = 3` 零变更；外观预览示例 100% 通用原创无作品硬编码；全量离线门禁全绿后方可合入。

---

## 七、必补回归用例与验收门禁

- [√] **R1｜补充后端与状态回归断言**：
  - 在 [scripts/suites/verify-phase3.ts](file:///c:/Users/lenovo/Desktop/DSH工作目录/sillytarven/角色卡/工作空间/造梦工坊/scripts/suites/verify-phase3.ts) 增补以下正/负例断言（均在临时隔离目录运行，不污染真实数据）：
    1. `PATCH /api/saves/:id/volumes/:volumeId`：正常修改标题与 `>=20` 字摘要返回 200 并持久化；空标题或 `<20` 字摘要返回 400；不存在 `volumeId` 返回 404。
    2. `PATCH /api/saves/:id/open-loops/:loopId`：传入 `{ counterparty: null, dueHint: '', triggerAfterDay: null }` 后重新读取存档，`openLoops` 对应字段确认清空。
    3. `POST /api/saves/:id/state-events`：发送 `FACT_LEARNED` 携带 `replaceKnowers: true` 成功删减 `local` 知情人；再传 `visibility: 'private'` 强制重置为仅主角。
    4. `GET /api/worldpacks`：对已清空 `tags: []` 的作品，返回 `tags: []` 且 `tagsExplicit: true`。
    5. `PUT /api/ui-state`：`shelf.desktopViewMode` / `shelf.sortBy` / `shelf.pinnedWorldPackIds` 正常持久化，非法枚举值与超限长度被正确归一化。
    6. `PATCH /api/settings`：同批次提交 `writer.apiKey = 'sk-test-new'` 与 `logic.copyKeyFrom = 'writer'` 后，验证逻辑槽位成功继承新密钥而非旧密钥。
  - 在 [scripts/suites/verify-invariants.ts](file:///c:/Users/lenovo/Desktop/DSH工作目录/sillytarven/角色卡/工作空间/造梦工坊/scripts/suites/verify-invariants.ts) 增补 1 条断言：非 `user_edit` 来源的 `FACT_LEARNED` 即使带 `replaceKnowers: true` 仍保持原有只增不减并集语义。
- [√] **V1｜一键全量离线门禁**：
  - 最终运行 **`pnpm run verify:all`** 退出码 0，包含 `typecheck`、`lint:worldpack`、`test:invariants` T1–T44、`test:batch-d` 4/4、`test:lifecycle` H-1–H-12、`test:rollback` R-T1–R-T9、`test:v2` 19/19、`test:phase3` 4/4、`test:phase4` 5/5 与 `vite build`（8.71s，书架点击补修后复跑）。
  - 全仓红线递归扫描通过：原生 `<select>`、`window.confirm` / `window.prompt`、业务浏览器存储、`as any`、TypeScript 抑制注释与单行空 `catch` 均为 0；`src/server/db` 零 Schema 改动；`git diff --check` 退出码 0。
- [√] **V2｜主审模式 B 与严格只读浏览器复验**：
  - 主审在第三方交付后抓出并直接修复 **10 项 P1**：升格弹窗确认框重开与脏态漏检、全局 Escape 层级与下拉层级倒置、书架列表菜单出界、删作品误删空分组与置顶清理未持久化、关系新增入口缺失、体检跨类型跳转错位、创作工坊脏态/保存栏/丢弃回归、润色退出静默丢稿、角色指标英文与悬空态度目标白屏、聊天辅助面板关闭与目录/书签状态串线及沙盘原生下拉/英文枚举。
  - 浏览器复验另抓出并修复 **移动端 390px 书架搜索占位符裁切**：搜索框在窄屏独占一行，排序与视图切换移到第二行；桌面仍保持单行布局。
  - 桌面 `1440×900` 与移动 `390×844` 只读复验通过：书架列表 `···` 菜单完整落在视口内且可关闭、目录/书签互斥、检索有可见「收起」且外部点击可关、TurnCard 菜单无裁切、角色指标显示中文、时间线可浏览、未聚焦人物时仅一个「新增关系」按钮、移动设置 4 Tab 同行、移动书架占位符完整、0 原生 `<select>`、50 条网络请求无 `>=400`、异常记录为 0；旧 `pageerror: stop` 未观察到再现。
  - **封板后用户实测补修（P1）**：点击有封面的《姜大人》封面无法切换。根因是封面 hover 缩放层与详情列表相对定位层挡住前置 `z-0` 打开按钮；已把封面、占位图、缩略图与文字改为不接收鼠标事件，打开按钮置于 `z-[1]`，菜单保持 `z-10`、加载遮罩置于 `z-20`。真实浏览器直接点击封面中央与列表缩略图，均可在《姜大人》和《姜绪白》间成功切换，`···` 只开菜单不误触，最终恢复网格视图。
  - 漏测原因如实记录：上一轮只检查了菜单与布局，没有实际点击有封面作品的封面中央，导致把未覆盖路径误判为通过；补修后重新执行全量门禁与真实点击复验，不再以静态检查替代点击验收。
  - 验证限制如实保留：内置浏览器子代理不支持注册 `console` / `pageerror` / `requestfailed` 监听，也不支持直接读取精确 `scrollWidth`，因此运行时错误与横向溢出结论为「0 observed + 根布局盒/控件边界代理通过」，不冒充严格监听计数。
  - 数据不足场景不伪造覆盖：当前只读存档无野生 NPC/动态实体、无对他人态度目标、无现成关系节点，故升格弹窗完整交互流、不存在态度目标的防误点、聚焦人物「为 X 新增关系」专项文案列为未覆盖。
- [√] **V3｜验收封板与常驻服务交付**：
  - `dreamforge-audit` 模式 B 完成首轮复核并归档；首轮封板后用户实测发现书架封面点击遮挡 P1，已补修、复跑 `verify:all` 与真实点击 A/B/C/D 场景并全部通过，随后重新封板。其余未覆盖项继续如实单列，不宣称绝对零缺陷。
  - 最新构建由常驻进程提供，`GET http://127.0.0.1:3789/api/health` 返回 HTTP 200、`ok:true`、`DreamForge v0.9.0`；当前监听 PID `23428`，`logs/server-console.err.log` 为空。工具非守护命令会话退出会回收 detached 子进程，故本会话使用常驻任务保活；用户本机终端可执行 `pnpm run server:restart` 接管。
