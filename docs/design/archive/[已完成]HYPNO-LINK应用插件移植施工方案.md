# 造梦工坊（DreamForge）HYPNO-LINK 应用插件移植施工方案

> **文档状态**：`[√]` Batch 1–6、R1（A–F）、V1、V2、V3 已全部通过主审验收并归档（v1.0）
>
> **适用基线**：`DreamForge v0.16.0`（已完成插件系统工程化补完：`SAVE_SCHEMA_VERSION = 10` / `WORLDPACK_SCHEMA_VERSION = 6` / `CANON_SCHEMA_VERSION = 1` / `PRESET_SCHEMA_VERSION = 5`，静态业务路由 `142` 条，`PL-01 ~ PL-25` 全绿；**本方案零引擎源码改动、零 SQLite Schema 变更、零新增 HTTP 路由**）
>
> **只读参考资料**：用户提供的本机 HYPNO-LINK 深度解析文档与 JSR 脚本（具体路径不写入仓库；**仅作状态机语义、掷骰公式、皮肤配色与 UI 信息架构参考；严禁修改参考文件，严禁原样照搬胶水代码或硬编码具体作品专名**）
> **核心定位**：将 `HYPNO·LINK` 移植为符合造梦工坊 `v0.16` 契约的独立全栈应用插件 `plugins/hypno-link/`，以 `plugin_turn_states` + `extensionContext` + `df.dataDir` + `df.kv` + 异步 `prose_bound` 回合附件取代原版 SillyTavern 世界书、聊天变量、`localStorage` 与正文篡改，实现回滚 / 重续 / 分叉全生命周期一致与空闲回合严格 0 字节注入。

---

## 一、第三方 Agent 施工铁律与 YAGNI 禁区

### 1.1 施工红线（必须严格遵守）

- **范围锁死**：仅允许新建或修改以下路径：`plugins/hypno-link/**`、`scripts/suites/verify-hypno-link.ts`、`package.json`（仅新增 `"test:hypno-link"` 脚本）、`docs/README.md` 与本方案的 `[ ]`/`[√]` 勾选状态。**严禁修改 `src/` 下任何引擎内核、路由或前端宿主源码**，严禁修改 `plugins/dreamforge-plugin.d.ts`；遇到方案未覆盖的引擎缺口请立即停下并汇报冲突事实，禁止自行改 `src/` 或脑补替代方案。
- **三态文件名与勾选同步**：开工第一步执行：
  ```bash
  git mv "docs/design/[未开工]HYPNO-LINK应用插件移植施工方案.md" "docs/design/[正在进行]HYPNO-LINK应用插件移植施工方案.md"
  ```
  （Windows PowerShell 操作含 `[...]` 路径时必须使用 `-LiteralPath` 防通配符误匹配。）本方案中每个 `[ ]` 仅在对应代码实现并通过验证后改为 `[√]`；全部批次通过并交由主审验收后，由主审翻转为 `[已完成]` 并迁入 `docs/design/archive/`。
- **代码质量与静态禁区零容忍**（`pnpm run plugin:check plugins/hypno-link` 现已覆盖目录内全部 `.js / .mjs / .cjs`）：
  - 禁止使用 `as any`、`@ts-ignore` 或空 `catch` 敷衍通过；
  - 严禁出现 `localStorage`、`sessionStorage`、`indexedDB`、`eval(`、`new Function(`、`child_process`、`node:sqlite`、`better-sqlite3`、`DatabaseSync`、`allow-same-origin`、`DF_ACCESS_TOKEN`、`ENGINE_SETTINGS_PATH`、`engine-settings.json`；
  - **前端 ESM 路径红线**：`client.mjs` 由宿主通过 `import('/api/plugins/hypno-link/client?v=...')` 加载，**严禁在前端文件中写相对静态 `import './xxx.mjs'`**（浏览器会解析到 `/api/plugins/hypno-link/xxx.mjs` 并返回 404）；前端子模块一律通过 `await import(df.assetUrl('client/...'))` 动态加载，静态皮肤 JSON 一律通过 `fetch(df.assetUrl('assets/skins/...'))` 读取。服务端 `server.mjs` 运行在 Node 中，可正常使用相对路径 `import './shared/...'`。
  - 严禁直接查询或篡改宿主 `#chat` DOM、WorldPack 世界书或已落盘回合正文 `prose_text`。
- **数据安全与隔离**：严禁修改外层只读目录 `../参考资料/`、`../SillyTavern资源归档/` 与用户提供的本机参考目录；严禁直接写入用户真实 `data/saves/` 存档（实机冒烟仅限隔离临时目录或 `VACUUM INTO` 热备副本）。

### 1.2 明确不做清单（YAGNI）

- **彻底移除**：远程自更新 IIFE、远程 CDN 皮肤下载、`new Function(canvasScript)`、LINK·OS 灵动岛外部代理钩子、SillyTavern `/trigger` 回退路径、`#send_textarea` DOM 嗅探。
- **不做离线假聊天楼生成（`demoReact`）**：当 `snapshot.saveId === null`（未打开存档）时，面板仅展示只读预览与“请先进入存档”提示，禁用发动 / 挂起 / 解槽按钮。
- **不做正向正文标签篡改**：严禁要求 Pass 2 主笔在正文输出 `<HYPNO>心声=…</HYPNO>` 后再原地修改正文；潜意识心声统一走服务端异步 `fastRewrite`（可在设置切换为 `logic`）+ `prose_bound` 回合附件。
- **不内置具体作品专名**：所有示例提示词、触发词、改写规则保持通用中性且可由玩家编辑。

---

## 二、源码锚点与文件改动清单

| 文件路径 | 操作 | 职责与核心导出符号 | 受保护不可破坏项 |
| :--- | :---: | :--- | :--- |
| `plugins/hypno-link/manifest.json` | 新建 | `id: "hypno-link"`（与目录名严格小写全等）、`serverEntry: "server.mjs"`、`clientEntry: "client.mjs"`、`settingsSchema`（15 项，见 §3.3）、`ui.floatingPanels`（`console`, `420×640`）与 `ui.actionPopovers`（`quick`, label `催眠`） | 不得声明不存在的字段；`id` 严格匹配 `^[a-z0-9][a-z0-9_-]{1,47}$` |
| `plugins/hypno-link/shared/catalog.mjs` | 新建 | 零 Node/DOM 依赖纯数据目录：导出 `SPELLS`（8 术式：`obey/rewrite/ignore/trigger/freeze/sensitize/amnesia/wake`）、`MIND_LAYERS`（4 项：`auto/body/cognition/blind`）、`FAIL_MODES`（5 项：`auto/weird/unknown/caught/backfire`）、`WORLDS`（5 项：`modern/ancient/fantasy/cyber/custom`）、`BODIES`（4 项：`any/female/male/futa`）、`POST_RULES`（4 项：`none/blur/amnesia/latent`）、`INTRO_PRESETS`（4 项：`drop/obtain/appear/hesitate`）、`SCENE_TEMPLATES`（6 项）、`EXTREME_MODULES`（4 项：`pain/vessel/deep/peak`）、`SKIN_CATALOG`（4 项：`modern/ancient/fantasy/cyber`）、`DEFAULT_TRIGGERS`、`DEFAULT_REWRITES` | 零具体作品专名；零运行期副作用 |
| `plugins/hypno-link/shared/rules.mjs` | 新建 | 零 Node/DOM 依赖纯函数核心：导出 `createEmptySessionState`、`normalizeSessionState`、`effectiveRateFor`、`pickFailureOutcome`、`rollCastResult`（支持 `fixedRoll` / `fixedRolls` 测试钩子）、`applyOutcomeToSession`、`clearTargetSlot`、`clearAllSlots`、`renderMediumTemplate`、`compileTurnPayload`（预算裁剪器，返回 `{ pluginStateOps, extensionContext, extensionBadge, fallbackActionText, budgetReport }`）、`sanitizeConfig`、`mergeConfigPatch` | 保持确定性纯函数，供 `server.mjs`、`client.mjs` 与自动化测试共用 |
| `plugins/hypno-link/server.mjs` | 新建 | 导出 `activate(df)` / `deactivate(df)`；原子持久化 `df.dataDir/config.json`；注册 5 个 action（`getConfig` / `saveConfig` / `resetConfig` / `generateHeartNow` / `clearSessionHead`）；订阅 `turn.committed` 与 `turn.replaced` 异步生成潜意识心声附件并 `pushToClient` | 严格只读查询 + `createToken` + `turn.attach`；事件回调内严禁篡改历史或回写玩法态 |
| `plugins/hypno-link/assets/skins/{modern,ancient,fantasy,cyber}.json` | 新建 | 4 套纯声明式皮肤资产：`{ id, name, badge, canvasPreset, vars, badgeSvg }`，其中 `canvasPreset ∈ { 'rings', 'mirror', 'pendulum', 'matrix' }` | 纯 JSON，严禁包含任何 JS 代码或远程 CDN URL |
| `plugins/hypno-link/client/audio-canvas.mjs` | 新建 | 浏览器端纯 ESM 子模块：导出 `HypnoAudio`（WebAudio 合成提示音，音量 `5–100`，`navigator.vibrate` 容错封装）与 `HypnoCanvasStage`（4 种静态预设 Canvas 2D 动画 + `setPreset / setIntensity / resize / dispose`） | 不得依赖宿主 DOM；`dispose()` 必须释放 `requestAnimationFrame` 与 `AudioContext` |
| `plugins/hypno-link/client/ui-render.mjs` | 新建 | 浏览器端纯 ESM 子模块：导出 `buildShadowStyles`、`createConsoleView(shadowRoot, actions)`（四页签增量 DOM 更新器：施术 / 暗示 / 实况 / 设置）、`createPopoverView(shadowRoot, actions)`、`renderTurnFooterBanner(shadowRoot, ctx)` | 严禁整棵 Shadow DOM 重绘；保持输入框焦点与滚动位置不丢失 |
| `plugins/hypno-link/client.mjs` | 新建 | 导出 `activate(df)` / `deactivate(df)`；按 `saveId` 隔离的模块级 Store；经 `df.assetUrl` 动态加载 `shared/catalog.mjs`、`shared/rules.mjs`、`client/audio-canvas.mjs`、`client/ui-render.mjs` 与皮肤 JSON；订阅 `df.subscribeSnapshot` / `df.events.on('plugin.push')` / `df.events.on('plugin.settings_changed')`；挂载 `floating_panel('console')`、`action_popover('quick')` 与 `turn_footer('hypno_banner')` | 严禁相对静态 `import './...'`；`floating_panel` 与 `action_popover` 必须返回 `{ update, unmount }` 句柄 |
| `scripts/suites/verify-hypno-link.ts` | 新建 | 插件专项自动化回归（纯逻辑、预算裁剪、隔离服务端全生命周期、异步心声附件、`stale` / `STALE_TASK_TOKEN`、禁用/删除不崩档、400/409 负例） | 仅使用隔离临时目录与 Mock LLM，零真实存档写入、零收费模型消耗 |
| `package.json` | 修改 | 仅在 `scripts` 新增 `"test:hypno-link": "tsx scripts/suites/verify-hypno-link.ts"` | 不得修改其他脚本、依赖或 `verify:all` 既有行为 |
| `docs/README.md` | 修改 | 同步登记 `test:hypno-link` 脚本与本方案状态链接 | 不改动历史归档记录 |

> **引擎受保护边界**：`src/**`、`plugins/dreamforge-plugin.d.ts`、`SAVE_SCHEMA_VERSION = 10`、`WORLDPACK_SCHEMA_VERSION = 6`、`CANON_SCHEMA_VERSION = 1`、`PRESET_SCHEMA_VERSION = 5`、`142` 条静态路由、`PL-01 ~ PL-25` 与 `T1–T87` 一律禁止破坏。

---

## 三、存储三分法、L2 注入预算、接口与清空语义合同

### 3.1 四层存储边界（严禁混放）

| 数据类别 | 唯一存储去处 | 读写方式 | 生命周期特性 |
| :--- | :--- | :--- | :--- |
| 随时间线演进的剧情状态（生效槽、冻结、多目标槽、全员槽、档案 `imprints`、轮次 `round`、引入态 `introPending`、劫持态） | `plugin_turn_states` | 回合内随 `df.submitAction` / `df.stageTurnPayload` 进事务 A；回合间走 `df.state.applyHeadOps`（或服务端 `clearSessionHead`） | 自动随删回回滚、重续继承、分叉物理隔离、切开场白清零；重抽 Pass 3 场记永久保留 |
| 跨存档全局基础开关（15 项，见 §3.3） | `data/plugins/hypno-link/settings.json` | 前端 `df.settings.{get, update}`；服务端只读 `df.settings` | 由宿主机管理面与插件设置页双向同步，触发 `plugin.settings_changed` |
| 跨存档复杂规则库（自定义触发词列表、常识改写列表、自定义世界观/介质文案、扩展档位总开关与 4 项子开关与首次确认态） | `df.dataDir/config.json` | 服务端 `server.mjs` 原子临时文件 + rename 写盘；经 `getConfig / saveConfig / resetConfig` 动作访问 | 与单存档无关，切换/删除存档不丢失 |
| 存档级非剧情 UI 偏好（选中术式、意识层、蒙蔽子模式、定向暴露目标名、当前选中目标 ID、群体掷骰模式、当前页签、本档皮肤覆盖） | `plugin_save_kv` | 前端 `df.kv.{get, getAll, set, delete}` | 仅保存界面选择态；**严禁把生效术式、冻结态、档案或轮次写入 `df.kv`** |

### 3.2 `plugin_turn_states` 分槽与 L2 字符预算硬合同

> 对齐引擎源码 `src/server/engine/context/user-state-validation.ts`：单条 `promptText ≤ 2,000` 字、全扩展共享总计 `≤ 6,000` 字；`extensionContexts` 优先占用预算，其后 `plugin_turn_states` 按 `plugin_id ASC, state_key ASC, seq ASC` 排序裁剪。本插件合计预算锁死 `≤ 5,600` 字（预留 `400` 字给标签头与共存插件）。

| 通道 / `stateKey` | 载体与持久性 | `value` 结构 | `promptText` 硬上限 | 空闲 / 停用行为 |
| :--- | :--- | :--- | :---: | :--- |
| 本轮判定指令 | `extensionContext`（`title: "HYPNO·LINK 本轮判定"`，仅当回有效） | 不写库表，随 `ActionIntent` 冻结 | **1,800 字** | 含本轮成败、骰点/有效率、术式效果、意识层、失败四分支指引、附带命令、群体命中/漏网反差名单；`regenerate` 自动继承、下一轮自然消失 |
| `01_state` | `plugin_turn_states`（持久） | `{ schemaVersion: 1, round, target, holder, primarySlot, multiTargets, groupState, imprints, introPending, introNote, hijackState, lastCastSummary }` | **1,600 字** | 渲染各槽生效术式、冻结态、主从归属、最近 3 条 `imprints`；**当全槽为空且 `!introPending` 时，`promptText` 必须为空串 `""`（0 字节注入）** |
| `02_rules` | `plugin_turn_states`（持久） | `{ worldId, body, nsfw, explicit, heavy, heavyOpts, antiOocGuard, postRule, activeSpellIds }` | **1,400 字** | 仅按当前档位、世界观介质、生理适配、防出戏开关与**当前活跃术式集合**动态编译规则；**当全槽为空且 `!introPending` 时必须发 `{ stateKey: '02_rules', op: 'remove' }`** |
| `03_suggestions` | `plugin_turn_states`（持久） | `{ triggerCount, rewriteCount, truncatedCount }` | **800 字** | 仅当任一槽存在 `trigger` 或 `rewrite` 生效时 `set`，按启用项顺序拼装，超限截断并附 `（其余 N 条规则因预算未展开）`；**无对应生效术式时必须发 `{ stateKey: '03_suggestions', op: 'remove' }`** |

> 预算报告：`compileTurnPayload` 同步返回 `budgetReport: { extChars, stateChars, rulesChars, suggestionsChars, totalChars, truncatedTriggerCount, truncatedRewriteCount }`，供面板提示超限与自动化测试断言。

### 3.3 `manifest.json` `settingsSchema` 合同表（15 项）

| `key` | `type` | `defaultValue` | 范围 / `options` | 说明 |
| :--- | :--- | :--- | :--- | :--- |
| `defaultSuccessRate` | `number` | `75` | `min: 0, max: 100, step: 1` | 基准成功率 |
| `defaultFailMode` | `select` | `'auto'` | `auto / weird / unknown / caught / backfire` | 默认失败分支模式 |
| `wakeSure` | `boolean` | `true` | — | 唤醒与解除时停必成（100%） |
| `postRule` | `select` | `'latent'` | `none / blur / amnesia / latent` | 醒后记忆残留规则 |
| `worldId` | `select` | `'modern'` | `modern / ancient / fantasy / cyber / custom` | 世界观与催眠介质模板 |
| `skin` | `select` | `'modern'` | `modern / ancient / fantasy / cyber` | 默认视觉皮肤预设 |
| `skinFollowWorld` | `boolean` | `true` | — | 切换世界观时自动切换推荐皮肤 |
| `body` | `select` | `'any'` | `any / female / male / futa` | 生理描写适配口径 |
| `antiOocGuard` | `boolean` | `false` | — | 是否附加防出戏角色底色守则 |
| `extractHeart` | `boolean` | `true` | — | 是否异步生成潜意识心声附件 |
| `heartEndpoint` | `select` | `'fastRewrite'` | `fastRewrite / logic` | 心声提炼使用的宿主 LLM 通道 |
| `chatBanner` | `boolean` | `true` | — | 是否在回合尾显示状态战报条 |
| `audioEnabled` | `boolean` | `true` | — | 是否启用 WebAudio 合成提示音 |
| `audioVolume` | `number` | `45` | `min: 5, max: 100, step: 1` | 提示音音量 |
| `hapticEnabled` | `boolean` | `true` | — | 是否启用移动震动反馈（支持时） |

### 3.4 服务端 Action 合同表（`server.mjs`）

| Action 名 | 入参校验 | 错误码与状态 | 成功响应 | 并发 / 安全说明 |
| :--- | :--- | :--- | :--- | :--- |
| `getConfig` | `{}`（可空对象） | 无 | `{ ok: true, config }`（已合并默认并经 `sanitizeConfig` 清洗） | 只读 |
| `saveConfig` | JSON 对象（白名单字段：`customWorld`, `customMedium`, `triggers`, `rewrites`, `nsfw`, `explicit`, `heavy`, `heavyNoticeAck`, `heavyOpts`） | 非对象 / 未知非法字段 / 数组超限（触发词或改写各自 ≤ 200 项，单条文本 ≤ 200 字）→ 抛 `{ code: 'BAD_REQUEST', status: 400 }` | `{ ok: true, config }` | 原子写 `df.dataDir/config.json`（临时文件 + rename）；写后调用 `df.pushToClient({ type: 'config_updated', config })` |
| `resetConfig` | `{}` | 无 | `{ ok: true, config }`（恢复默认中性规则库） | 原子写盘并广播 `config_updated` |
| `generateHeartNow` | `{ saveId, turnId }` | 缺参 → `400 BAD_REQUEST`；存档/回合不存在 → `404 NOT_FOUND`；LLM 异常或空响应 → `502 LLM_FAILED` | `{ ok: true, attachment, heartText }`（或被新令牌覆盖时 `{ ok: false, code: 'STALE_TASK_TOKEN' }`） | 经 `df.tasks.createToken({ saveId, turnId, slotKey: 'hypno-heart', invalidationPolicy: 'prose_bound' })` + `df.llm.generate` + `df.turn.attach`（`kind: 'markdown'`）+ `df.pushToClient` |
| `clearSessionHead` | `{ saveId, expectedHeadTurnId, expectedTimelineRevision, expectedContentRevision, mode: 'all' \| 'intro_only' }` | 缺快照 / 非法 `mode` → `400`；版本冲突 → `409 REVISION_CONFLICT`；场记忙碌 → `409 AFTERMATH_BUSY` | `{ ok: true, states, contentRevision }` | 服务端调用 `df.saves.getPluginStates` 读当前 `01_state`，清空对应槽位或引入态后经 `df.turn.applyHeadStateOps` 落盘（自动广播 `plugin.state_updated`） |

### 3.5 全量可空 / 清空字段序列化合同表

| 字段 / 操作 | 前端清空传值（严禁传 `undefined`） | 后端 / 投影落盘语义 | 验证点 |
| :--- | :---: | :--- | :--- |
| `config.customWorld` / `config.customMedium` | `""` 或 `null` | `sanitizeConfig` 归一化为空串 `""`，回退为默认「自定义世界观 / 奇异催眠媒介」 | 清空后刷新仍为空且不残留旧值 |
| `session.holder` / `session.introNote` | `""` | 写入 `01_state.value` 为 `""`，`promptText` 省略对应文案 | 空值不出现空括号或空行 |
| `kv.exposeTarget` | `df.kv.delete('exposeTarget')`（或 `set('exposeTarget', null)`） | `plugin_save_kv` 删除该键 | 切档 / 重载后回退默认「目击者」 |
| 取消挂起（`arm`） | `await df.clearStagedPayload()` | 内部发送 `{ extensionContext: null, extensionBadge: null, pluginStateOps: null }`，宿主移除胶囊 | 胶囊立即消失且插件 `getStagedPayload()` 返回 `null` |
| 删除自定义触发词 / 常识改写 | 过滤掉对应 `id` 后调用 `saveConfig({ triggers / rewrites })` | 原子覆盖 `config.json` 对应数组 | 删除最后一条自定义项后允许为空数组 `[]` |
| 解除单项生效效果 | 基于当前 `01_state` 移除该 `effect.id`（若为 `freeze` 同步 `frozen=false`），调 `df.state.applyHeadOps` | 若所有槽均清空且 `!introPending`，同时 `remove` `02_rules` 与 `03_suggestions` 且 `01_state.promptText = ""` | 空闲回合 L2 注入严格 0 字节 |
| 清空全部槽位 | 调用 `clearSessionHead({ ..., mode: 'all' })` 或 `df.state.applyHeadOps` | 重置 `primarySlot / multiTargets / groupState / hijackState`，`introPending = false`，`remove` `02_rules` & `03_suggestions`；保留 `imprints` 与 `round` | L2 严格 0 字节，刷新不复活 |
| 清除剧情引入态 | 调用 `clearSessionHead({ ..., mode: 'intro_only' })` | `introPending = false, introNote = ''`；若此时全槽亦为空，同样 `remove` `02_rules` & `03_suggestions` | 不再输出「尚未发动」引入提示 |
| 重置全局规则库 | 调用 `df.invoke('resetConfig', {})` | 覆写为默认中性 `config` 并广播 `config_updated` | 页面立即同步默认触发词/改写 |
| 删除心声附件 | `await df.attachments.delete(attachmentId)` | 校验归属 `hypno-link` 后删除记录并递增 `attachmentRevision` | 正文与玩法态不受影响 |

---

## 四、状态转换矩阵、跨字段联动与前端防坑红线

### 4.1 8 术式与群体判定状态转换矩阵

- **有效成功率公式**：`effectiveRateFor(spellId, targetSlotFrozen, baseRate, wakeSure)`：
  - `spellId === 'wake' && wakeSure` → `100`；
  - `spellId === 'freeze' && targetSlotFrozen && wakeSure` → `100`（显示名切换为「解除时停」）；
  - 其余 → `clamp(Math.round(Number(baseRate) || 0), 0, 100)`。
- **掷骰与自动失败分级**：`roll` 为 `1..100` 整数（支持 `fixedRoll` 覆盖）：
  - `ok = rate >= 100 ? true : rate <= 0 ? false : roll <= rate`；
  - 失败且 `failMode === 'auto'` 时：`span = Math.max(1, 100 - rate)`、`ratio = clamp((roll - rate) / span, 0, 1)`；`<= 0.30` → `weird`、`<= 0.60` → `unknown`、`<= 0.88` → `caught`、`> 0.88` → `backfire`；手选非 `auto` 模式直接使用。
- **槽位写入规则**：

| 结果场景 | `activeEffects` / `frozen` 变更 | 其他副作用 |
| :--- | :--- | :--- |
| `wake` 成功 | 清空目标槽全部生效项、`frozen = false`（主槽同时清 `hijackState`；群体 `unified` 清空全部槽） | 追加 `imprints` |
| `freeze` 成功（未冻结 → 冻结） | `frozen = true`，替换旧 `freeze` 项并加入 `freeze` | 追加 `imprints` |
| `freeze` 成功（已冻结 → 解冻） | `frozen = false`，移除 `freeze` 项（群体 `unified` 顺带解除所有成员槽冻结） | `spellDisplay` 记「解除时停」 |
| `amnesia` 成功 | **不修改任何生效槽** | 仅追加 `imprints` 一条「记忆消除」记录（**严禁删回合**） |
| `ignore` 且 `ignoreMode === 'expose'` 成功 | 移除旧 `expose` 后加入 `id: 'expose'`，不动原 `ignore` | 追加 `imprints` |
| 其他术式成功 | 同 `id` 旧项替换后追加新项 | 追加 `imprints`（带目标名前缀） |
| 任意失败 | **严禁改动任何已有 `activeEffects` / `frozen`** | 仅更新该槽 `lastOutcome` 为失败 |

- **容量与计数**：`round` 每次施术（含群体逐人判定）仅 `+1`；`imprints` 上限 `30` 条（FIFO `shift`），快照仅取最后 `3` 条；额外具名目标最多 `4` 个（`MAX_EXTRA_TARGETS = 4`，稳定 ID `mt_<随机或序号>`），`selectedTargetId` 可取 `'primary' | 'all' | 'mt_...'`。
- **群体模式差异**：选中 `'all'` 且具名目标 `≥ 2` 且 `groupRollMode === 'each'` 时逐人独立掷骰（分别落各成员槽，若既有成功又有失败标记 `partial: true`）；否则走单次判定落 `groupState`。

### 4.2 跨字段联动与异常路径矩阵

| 触发操作 | 确认联动范围 | 取消 / 异常回滚行为 | 落盘边界 |
| :--- | :--- | :--- | :--- |
| 切换 `target: 'char' ↔ 'user'` | 切至 `'user'` 时禁用多人模式并强制聚焦 `'primary'`（保留既有 `multiTargets` 草稿不误删） | 切回 `'char'` 恢复多人可用 | 仅 `01_state`（下次提交时）与 `df.kv` |
| 切换 `worldId`（`skinFollowWorld=true`） | 联动更新当前显示皮肤为 `WORLDS[worldId].recSkin` | `skinFollowWorld=false` 时保持当前皮肤不变 | `df.settings.update` / `df.kv` |
| 5 秒读条快进 / 取消 | 快进立即完成判定；取消停止计时器与音效、复位进度条 | **取消 0 掷骰、0 状态写入、0 模型调用** | 纯前端内存态 |
| `arm` 挂起 + 取消胶囊 | 只调用**一次** `df.stageTurnPayload({ ..., text, overwriteText: false })`；`ActionDock` 点 `×` 时 `subscribeSnapshot` 同步面板挂起态 | 挂起不改数据库；未发前随时可撤销或覆盖 | 提交回合时随事务 A 落盘 |
| `now` 直出撞 `streaming / aftermathPending / resyncing` | 按钮基于 `snapshot.streaming \|\| snapshot.aftermathPending` 禁用；重同步冲突吃 `submitAction` 返回 `{ ok: false, error }` | 弹出宿主错误提示并**立即回滚前端乐观态**，绝不留脏 UI | 无脏写入 |
| 回合间解槽 / 清槽 / 引入 | 通过 `df.state.applyHeadOps` 或 `clearSessionHead` 携带 `headTurnId + timelineRevision + contentRevision` 提交 | `409 REVISION_CONFLICT` 提示刷新后重试；`409 AFTERMATH_BUSY` 提示等场记结算完毕；成功后依赖 `plugin.state_updated` 自动对齐最新版本号 | `plugin_turn_states` + `contentRevision+1` |
| 切档 / 删回 / 重续 / 分叉 | `subscribeSnapshot` 检测 `saveId` 或 `pluginStates` 变化，立即从 `df.state.get('01_state')` 重建内存 Store（切档重置页签/流水/读条） | `01_state` 缺失时安全初始化空会话，严禁残留上一存档状态 | 零 `localStorage` |
| 异步心声生成（`turn.committed / turn.replaced`） | 仅当 `df.settings.extractHeart === true` 且该回合存在 `01_state` 活跃槽位或含本插件 `extensionContext` 时触发；先 `createToken` 再调 LLM 再 `attach` | 正文已编辑 → `STALE_PROSE_VERSION` 静默丢弃；同槽重跑 → `STALE_TASK_TOKEN` 静默丢弃；LLM 失败/空文本 → 记 `df.log.warn` 不抛异常、不影响主回合 | 仅写 `turn_attachments`（`prose_bound`） |

### 4.3 前端高频防坑红线

1. **持久化槽位句柄**：`mountFloatingPanel('console', ...)` 与 `mountActionPopover('quick', ...)` **必须返回 `{ update(nextCtx), unmount() }`**；`update` 仅做局部 DOM 文本 / 属性 / 徽章刷新，**严禁整棵 Shadow DOM 清空重绘**，确保新回合落盘时输入框不失焦、滚动条不跳顶、Canvas 不闪烁。
2. **`arm` 挂起禁双调**：禁止在 `df.stageTurnPayload({ text })` 之后紧跟 `df.fillInput(text)`（会覆写用户草稿并连弹两条 toast）。
3. **稳定列表键**：额外目标（`mt_*`）、触发词（`tr_*`）、常识改写（`rw_*`）编辑态与 DOM `data-id` 必须使用稳定 `id`，禁止用显示名称做键。
4. **角色候选读取**：读取 `df.getSnapshot().state?.characters`（过滤已故角色或标注 `[已故]`），并始终保留手工输入任意目标名的入口。
5. **双端响应式**：桌面 `420×640` 悬浮窗与移动端 `≤640px` Bottom Sheet（`min(520px, 72vh)`）均零横向溢出，所有操作按钮触控可点（无 hover-only，最小高度 `≥ 32px`）。
6. **无状态泄漏**：`deactivate()` / `unmount()` 必须清除所有 `setInterval / setTimeout / requestAnimationFrame`、取消 `subscribeSnapshot` / `events.on` 并关闭 `AudioContext`。

---

## 五、分批施工任务（6 批，单批 ≤ 500 行）

### Batch 1｜清单与纯逻辑规则内核（`≤ 500` 行）
- [√] **1.1｜创建 `plugins/hypno-link/manifest.json`**：严格按 §2 与 §3.3 声明 `id`、`serverEntry`、`clientEntry`、`settingsSchema`（15 项）与 `ui`（`floatingPanels: console`、`actionPopovers: quick`）。
- [√] **1.2｜创建 `plugins/hypno-link/shared/catalog.mjs`**：导出全部 8 术式、4 意识层、5 失败模式、5 世界观、4 生理适配、4 醒后规则、4 引入预设、6 场景模板、4 扩展子开关定义、4 皮肤目录及默认中性可编辑触发词 / 常识改写。
- [√] **1.3｜创建 `plugins/hypno-link/shared/rules.mjs`**：实现有效成功率、掷骰（含 `fixedRoll / fixedRolls`）、自动失败分级、8 术式与群体槽位转移、`compileTurnPayload` 预算裁剪器（`1800 / 1600 / 1400 / 800`，空闲 0 字节且 `remove` `02_rules`/`03_suggestions`）以及 `sanitizeConfig / mergeConfigPatch`。
- **批末自检**：`pnpm run plugin:check plugins/hypno-link`（忽略暂未创建的入口前，或完成 Batch 2/5 前只做 `node --check plugins/hypno-link/shared/*.mjs`）。

### Batch 2｜服务端配置持久化与异步心声附件（`≤ 350` 行）
- [√] **2.1｜实现 `df.dataDir/config.json` 原子读写**：支持并发串行写入（临时文件 + `fs.renameSync`），容错损坏 JSON 自动回落默认配置并 `df.log.warn`。
- [√] **2.2｜注册 5 个 Action**：严格按 §3.4 实现 `getConfig`、`saveConfig`、`resetConfig`、`generateHeartNow`、`clearSessionHead`（所有非法入参返回 `{ code: 'BAD_REQUEST', status: 400 }`）。
- [√] **2.3｜订阅 `turn.committed` / `turn.replaced` 异步心声管线**：仅在 `extractHeart` 开启且目标回合含催眠态或本插件上下文时触发；依次调用 `df.saves.getTurn`（读取目标回合正文与 `actionIntent`）、`df.saves.getPluginStates`（读取 `01_state`）、`df.tasks.createToken`（`slotKey: 'hypno-heart'`, `invalidationPolicy: 'prose_bound'`）、`df.llm.generate`（`endpoint: df.settings.heartEndpoint || 'fastRewrite'`）、`df.turn.attach`（`kind: 'markdown'`，标题 `潜意识心声`）与 `df.pushToClient`；全程 `try/catch` 吞并记录错误，绝不阻塞主流程。
- **批末自检**：`node --check plugins/hypno-link/server.mjs`。

### Batch 3｜本地静态皮肤与视听动效子模块（`≤ 420` 行）
- [√] **3.1｜创建 4 套静态皮肤 JSON**：`plugins/hypno-link/assets/skins/{modern,ancient,fantasy,cyber}.json`（含 `id / name / badge / canvasPreset / vars / badgeSvg`，零 JS、零远程 URL）。
- [√] **3.2｜创建 `plugins/hypno-link/client/audio-canvas.mjs`**：实现 `HypnoAudio`（读条滴答、成功和弦、失败低鸣、解冻清音，音量 `5–100`，`navigator.vibrate` 容错）与 `HypnoCanvasStage`（`rings / mirror / pendulum / matrix` 四种 Canvas 2D 动态预设，`resize` 适配 DPR，`dispose` 彻底停帧）。
- **批末自检**：`node --check plugins/hypno-link/client/audio-canvas.mjs`。

### Batch 4｜前端 Shadow DOM 视图与四页签增量渲染（`≤ 500` 行）
- [√] **4.1｜创建 `plugins/hypno-link/client/ui-render.mjs` 样式与骨架**：支持皮肤 CSS 变量注入、桌面/移动自适应（`box-sizing: border-box`、零横向溢出、可触控按钮尺寸）。
- [√] **4.2｜实现四页签增量更新视图**：
  - **施术页**：对象切换（你催眠 TA / TA 催眠你）、目标栏（主目标 + 最多 4 额外目标 + 全员槽 + 角色候选联想）、Canvas 徽章区、8 术式按钮、认知蒙蔽子模式（遮蔽 / 定向暴露）、意识层、成功率滑块/快捷档、失败模式、附带命令输入框、5 秒读条条（快进 / 取消）、发动（`now`）/ 挂起（`arm`）按钮、反抗劫持演出按钮（仅 `target==='user'`）、已生效药丸与逐项解除 / 一键清空；
  - **暗示页**：可增删改启停的触发词列表与常识改写列表（稳定 `id` 绑定）、醒后残留四选一、已刻录档案（最多 30 条）与预算超限提示；
  - **实况页**：剧情引入预设 4 选 1（可写备注并写入引入态 / 清除引入态）、场景模板 6 选 1（一键填入命令）、实况流水与最新潜意识心声卡片（含“手动重新生成心声”按钮）；
  - **设置页**：世界观介质与自定义输入、4 套本地皮肤切换与“随世界观换肤”开关、生理适配、防出戏守则、心声开关与模型通道、回合尾战报开关、音效/音量/震动、扩展档位确认开关（4 子项）、L2 字符预算实时仪表条、重置规则库按钮。
- [√] **4.3｜实现 `createPopoverView` 与 `renderTurnFooterBanner`**：快捷浮层显示当前状态摘要、常用术式快选、`arm` 快捷挂起与「打开完整控制台」（调 `df.ui.openFloatingPanel('console')`）；回合尾战报条只读展示该回合关联的催眠徽章或心声快捷入口。
- **批末自检**：`node --check plugins/hypno-link/client/ui-render.mjs`。

### Batch 5｜前端控制器、持久化句柄与全通道集成（`≤ 450` 行）
- [√] **5.1｜实现 `plugins/hypno-link/client.mjs` 动态装载与 Store**：经 `df.assetUrl` 动态 `import` 4 个子模块并按需 `fetch` 静态皮肤 JSON（带内存缓存）；构建按 `saveId` 隔离的模块级 Store（UI 选择态走 `df.kv`，剧情状态唯一来源于 `df.state.get('01_state')`）。
- [√] **5.2｜接入响应订阅与全部事件**：`df.subscribeSnapshot` 同步 `pluginStates / attachments / stagedPayload / streaming / aftermathPending`；`df.events.on('plugin.push')` 响应 `config_updated` 与 `heart_ready`；`df.events.on('plugin.settings_changed')` 刷新设置与皮肤。
- [√] **5.3｜跑通三条动作通道与 5 秒读条**：`now` 直出（`df.submitAction`）、`arm` 挂起（单次 `df.stageTurnPayload`）、回合间解槽/清槽/引入（`df.state.applyHeadOps` / `clearSessionHead`），含读条快进/取消与失败乐观态回滚。
- [√] **5.4｜注册持久化 UI 槽位与彻底清理**：`mountFloatingPanel('console', ...)` 与 `mountActionPopover('quick', ...)` 均返回 `{ update, unmount }`；`registerTurnFooterRenderer('hypno_banner', ...)` 返回清理函数；`activate` 返回总清理函数与 `deactivate` 双保险。
- **批末自检**：`pnpm run plugin:check plugins/hypno-link` 必须零错误通过。

### Batch 6｜专项自动化回归与文档同步（`≤ 480` 行）
- [√] **6.1｜创建 `scripts/suites/verify-hypno-link.ts`**：完整覆盖 §7 `R1` 所列全部正/负例，全程使用隔离临时目录与 Mock LLM。
- [√] **6.2｜更新 `package.json`**：新增 `"test:hypno-link": "tsx scripts/suites/verify-hypno-link.ts"`。
- [√] **6.3｜更新 `docs/README.md`**：在脚本速查表中登记 `pnpm run test:hypno-link`。

---

## 六、契约影响五问自检（对照 `CONTEXT_AND_WORLDPACK_CONTRACT.md`）

- [√] **问 1（6 条数学不变量）**：本插件完全运行于 `v0.16` 应用插件契约之内，零改动 Pass 0–3、L0/L1/L2 分区、FTS 或向量检索，6 条不变量 0 破坏。
- [√] **问 2（Pass 2 与 Copilot 同源性）**：插件状态仅进入 L2 `<world_extension_context>`，L0/L1 与 Pass 3 system 0 字节污染；Copilot 同源链路不受影响。
- [√] **问 3（全生命周期一致性）**：全部剧情态落 `plugin_turn_states`、本轮指令落 `extensionContext`、心声落 `prose_bound` `turn_attachments`，删回/重续/分叉/切开场白/重抽场记均由引擎事务天然自洽。
- [√] **问 4（异常与空响应防护）**：心声异步 LLM 失败/空输出仅记录警告且不写入空附件；`taskToken` 四重校验拦截慢任务与正文修改后过期写回；非空正文校验与 `409 REVISION_CONFLICT / AFTERMATH_BUSY` 全链路兜底。
- [√] **问 5（Schema 与路由守卫）**：零 SQLite Schema 变更（保持 `SAVE=10 / WP=6 / CANON=1 / PRESET=5`）、零新增静态 HTTP 路由（保持 `142` 条）、零 `src/` 源码改动。

---

## 七、必补回归用例与验收门禁

- [√] **R1｜专项自动化回归（`scripts/suites/verify-hypno-link.ts`）**：
  - **纯逻辑断言**：8 术式状态转换（`wake` 清槽、`freeze` 切换与 `wakeSure=true` 100%、`amnesia` 不清槽仅追加 `imprints`、`expose` 不动 `ignore`、任意失败不改已有效果）；`auto` 失败四档阈值边界（`0.30 / 0.60 / 0.88 / 0.89`）；群体 `each`（部分命中）与 `unified`（解冻连带成员解冻）；`MAX_EXTRA_TARGETS=4`；`imprints` 上限 30 且快照仅取最后 3 条；`round` 单次 `+1`。
  - **预算裁剪与空闲 0 字节断言**：灌入 120 条超长自定义触发词与改写规则，断言 `compileTurnPayload` 各通道严格 `≤ 1800 / 1600 / 1400 / 800` 且总计 `≤ 5600`，`budgetReport.truncatedTriggerCount > 0`；全槽清空且 `!introPending` 时断言 `01_state.promptText === ''` 且输出 `02_rules`、`03_suggestions` 的 `op: 'remove'`。
  - **服务端与生命周期闭环断言**（隔离临时目录 + `in_process`）：`getConfig / saveConfig / resetConfig` 原子读写与非法入参 `400`；`turn.committed` 自动生成 `prose_bound` 心声附件并 `pushToClient`；正文编辑后附件标 `stale: true`；`STALE_TASK_TOKEN` 拦截慢任务；`clearSessionHead` 撞 `409 REVISION_CONFLICT` 与 `409 AFTERMATH_BUSY` 且正常连点两次均 `200`；新回合 L2 透视镜含 `<world_extension_context>` 而 L0/L1 零污染；删回回滚、覆盖重续继承、分叉隔离、重抽场记保留、禁用/删除插件零崩档。
  - **前端契约静态校验**：断言 `client.mjs` 与 `client/*.mjs` 均不含相对静态 `import './` 或 `import "../`；断言 `plugins/hypno-link/assets/skins/*.json` 均合法 JSON 且不含 `<script` 或 `http://` / `https://` 外链。
- [√] **V1｜离线全量门禁**（全部退出码 `0`）：
  1. `pnpm run plugin:check plugins/hypno-link`
  2. `pnpm run test:hypno-link`
  3. `pnpm run verify:all`
- [√] **V2｜隔离环境浏览器双端目检**（桌面 `1440×900` + 移动 `390×844`）：
  - 使用隔离临时 `data/` 目录 + 本地 Mock LLM（`host_process` 模式，严禁写入用户原存档）；
  - 已实测悬浮球展开/收起、Esc 关闭、移动 Bottom Sheet 零横向溢出（四页签 `minBtnHeight: 34px`）、四页签切换、5 秒读条快进与取消、`arm` 挂起与 `ActionDock` 胶囊与「取消挂起」同步、`催眠` 快捷浮层快选挂起、`now` 直出后透视镜 L2 注入与 L0/L1 零污染、目标冻结后按钮切换「解除时停」、新回合落盘时控制台输入框不失焦不跳顶、连续两次逐项解除无 409 无重复日志、心声附件展示与删除（删第 2 回心声后保留第 1 回心声）、4 套本地皮肤切换与切档 KV 恢复、`?safeMode=1` 紧急跳过。
- [√] **V3｜交回主审验收**：已完成独立源码级审查、7 项 P1 + 4 项 P2 查漏补缺、引擎侧 `isNotFound` 范围收敛、R1-E/R1-F 补测、V1 全量门禁、V2 双端目检与归档收口。
