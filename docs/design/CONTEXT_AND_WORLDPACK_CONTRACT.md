# 造梦工坊（DreamForge）上下文生命周期与世界包核心契约

> **文档性质**：造梦工坊核心工程契约与产品边界最高真源（SSOT）。  
> **适用范围**：所有涉及上下文编排（Pass 0–3 / Copilot）、历史记忆（L0/L1/L2 / FTS / 向量）、状态投影、导演调度与 WorldPack 设计/修改的开发与审查。

---

## 一、六条上下文数学不变量（不可违背）

1. **历史覆盖完备性**：对于任意待生成回合（或外置大脑会话）的父血统 `[0..parent]`，送入模型的历史载体必须满足 `effectiveL2 ∪ gapBridgeTurns ∪ windowTurns === [0..parent]`（除非对应回合的记忆被玩家显式以 `suppress` 模式抹除）。任何滑窗档位切换、任意回合数均**严禁出现 1 回合及以上的内容真空**。
2. **层间严格互斥性**：同一回合在同一时刻不得既作为已归档 L2 卷宗又作为 L1 滑窗原稿重复注入；由 `computeMemoryPartition()` 与 `filterL2VolumesBeforeWindow()` 共同保障。
3. **血统与线性时间线隔离性**：单存档仅维护一条单根单链线性时间线（`turns.parent_id UNIQUE` + `uq_turns_single_root`），全部派生表（`domain_events` / `memory_l1` / `memory_l2_volumes.to_turn_id UNIQUE` / `turn_routing_cache` / `turn_inspect_snapshots` / `bookmarks` / `copilot_topics` / `copilot_messages`）均通过外键 `ON DELETE CASCADE` 与删除触发器（`trg_turns_after_delete` 同时清理 `turns_prose_fts` 与 `memory_l1_fts`）聚合到 `turns`；所有历史检索（Pass 0 `searchLineageMemoriesBatch`、`searchProse(targetTurnId)`）、L2 卷宗过滤、状态投影与位置追溯必须在 SQL CTE 前缀锁死当前血统（重续期间严格只读 `parent(N)` 前缀 `[0..N-1]`），严禁泄露未来或已删回合；平行分支仅通过 `VACUUM INTO` 物理克隆为独立存档文件实现 100% 物理隔离。
4. **非空落库与消息交替协议性**：
   - 主笔正文在经过 `on_store` 规则清洗后，只要 `!cleaned.trim()` 即必须拦截报错、**严禁落库、严禁入队 Pass 3**；同时**严禁设置全局固定字数下限（如 200 字）**，短句型原创 WorldPack 必须正常放行；
   - 组装历史对话时若遇历史遗留空正文须补安全占位（保障严格 Anthropic 网关不报 HTTP 400）；
   - 外置大脑 Copilot 组装模型消息时，**只保留已成对获答的问答历史**，历史上连续未答的 `user` 不得叠加，末尾因中止或报错残留的悬空 `user` 必须剔除（同时保留数据库展示记录供重试/编辑重发）。
5. **状态单调与身份单一真源性**：
   - 非 `user_edit` 事件禁止复活已故人物；`FACT_LEARNED` 含非主角知情者自动升为 `local`，非人工编辑更新可见性单调不降级；
   - 全部人名归一化唯一依据 `EntityCanonicalizer`（基于角色实体 `mvuNames / aliases`）；
   - 活跃 `Open Loops` 超 80 条裁切时，必须按**最近创建/更新活跃顺序（LRU 尾移）**保留，不得淘汰近期被推进过的老伏笔。
6. **主笔与外置大脑同源性**：Pass 2 主笔与 Copilot 共享 `computeMemoryPartition()`、`filterL2VolumesBeforeWindow()`、`findUnarchivedGapTurns()`、`wrapBridgeSummary`、`mergeTextRules` 与 Pass 0 编译器，避免两套上下文逻辑分叉漂移。

---

## 二、用户干预与异常状态转换矩阵

| 操作 / 异常场景 | `turns`（正文与版本） | `domain_events` / 状态树 | `memory_l1`（L1 记忆） | `memory_l2_volumes`（L2 卷宗） | Prompt / 前端行为 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **仅保存正文**（TurnCard） | 更新 `prose_text`、`prose_version +1`、正文 FTS；取消在途场记 | 不变（显式契约） | 不变（显式契约） | 不变（显式契约） | 下回读取新正文；不自动重跑后场 |
| **保存并重抽场记** | 同上 | 重替换该回 `chronicler` 事件；头节点外保留 `user_edit` 与后续回 | 重抽；若原为 `user` 且未强覆则保留人工记忆 | 仅头回合触发自动检查；旧卷可手动重建 | 非头回合状态重投影响最新 `HEAD` |
| **修改一条记忆** | 不变 | 不变 | `PATCH` 更新字段、`source='user'`、重算向量与 FTS | 不自动重压；可手动点单卷重建 | 手动重建 L2 立即采纳修改后内容 |
| **删除记忆 · 抹除不入史（默认 `suppress`）** | 不变 | 不变 | **转为轻墓碑** `source='user_deleted'`，清空摘要/实体/向量与 FTS；列表与检索不可见 | 已封存旧卷可手动重建，**严禁回退 `proseText` 复活被删剧情** | 不标黄告警；普通重抽不覆盖（除非显式“重新提取”） |
| **删除记忆 · 清除以便重抽（`purge`）** | 不变 | 不变 | 物理删除 `memory_l1` 与 FTS | 同上（等待重抽后再重建） | 回合显示缺失记忆提示，可点「重新提取」 |
| **中途切换滑窗档位**（如 `6→12` ↔ `8→16`） | 不变 | 不变 | 不变 | 不改表、不废卷、不提前强压 | 过渡期未入卷回合经 L2 热区 `<window_bridge_summary>` 无缝补齐，下批归档后自动收敛为 0 缺口 |
| **更换 Embedding 模型** | 不变 | 不变 | 暂保留旧向量 BLOB | 不变 | `cosineSimilarity` 遇到异维向量严格返回 `0` 并日志告警，干净降级由 FTS5/实体接管 |
| **SSE 流式中止 / 异常断流** | 若已落盘则保留，未落盘则无孤儿 | 仅跟随已落盘回合 | 仅跟随已落盘回合 | 同左 | 前端无论是否收到 `prose_done` 均静默校准一次存档，消除假回滚错觉 |
| **Pass 3 后台长耗时（>135s）** | 不变 | 服务端继续运行至收敛 | 服务端继续运行至收敛 | 服务端继续运行至收敛 | 前端轮询依 `busy` 持续（退避至收敛，独立错误计数），不在 135s 强行吞状态 |
| **删除 / 物理回滚回合（`turnIndex >= 1`）** | 移 `HEAD` 到 `parent(N)`、`timeline_revision +1`、单语句 `DELETE turns WHERE turn_index >= N`（序幕不可删） | 随外键 `ON DELETE CASCADE` 清理 `>= N`；`HEAD` 投影回滚至 `N-1` | 随外键与 `trg_turns_after_delete` 同步清空 `>= N` 与 `memory_l1_fts` | `to_turn_id` 指向 `>= N` 的整卷级联删除 | `save_ui_state` 同事务切换阅读定位到父节点、草稿还原被删输入与导演纸条；Copilot 锚定 `>= N` 话题/消息级联删除并刷新 `timelineRevision` |
| **覆盖重续回合（`turnIndex >= 1`）** | 先严格基于 `parent(N)` 生成；**成功**后单事务替换 `>= N` 并插入新第 `N` 回；**失败/中止/冲突旧时间线无损保留** | 成功时旧 `>= N` 清零并入队重跑；失败时原样保留 | 成功时旧 `>= N` 清零并入队重跑；失败时原样保留 | 成功时级联删除 `to_turn_index >= N` 旧卷；失败无损 | `SaveMutationCoordinator` 锁死同档写，祖先场记收敛后生成，提交前 `abortCopilotForSave` + `cancelTurnsFromIndex` 并清空草稿；`timeline_revision +1` |
| **分叉为独立存档（`VACUUM INTO`）** | 原存档只读不变；新 `.sqlite` 截断并固定 `HEAD = targetTurn`、`timeline_revision = 0`、写入 `forked_from_*` | 原档不变；新档保留 `<= targetTurn` | 原档不变；新档保留 `<= targetTurn` | 原档不变；新档保留 `to_turn_index <= targetTurn` | 新档 `save_ui_state` 置阅读定位为 `targetTurn`、草稿清空；前端自动切入新档并在列表标注来源徽记 |

---

## 三、WorldPack 字段正交契约（资产 × 引擎边界）

1. **`mvuNames` 主键归属契约**：
   - `mvuNames` 是 **`character` 实体的状态树主键与人名反哺唯一键**；
   - `event`、`secret`、`place`、`institution` 等非角色实体**不应**把人物姓名作为实体主键；关联人物应通过 `relations` 或 `keywords` 表达；
   - 引擎在 `entityByPrimaryName`、`entityByMvuName`、`memory_backfeed` 按人名反哺、`autoPull` 目标匹配时，严格以 `category === 'character'` 优先/限定，防止召回普通对话记忆时顺带把高潮 `event`/`secret` 详卡 `full` 提前灌入上下文。
2. **`minPhase` + `triggers` vs `directoryVisibility` 正交契约**：
   - `minPhase` / `maxPhase` / `triggers`（4 项平铺 AND：时间、阶段、大区、账本）是**硬防剧透门控**；
   - `directoryVisibility: 'hidden'` 仅代表**“不主动挂在活态目录里提示主笔”**，合阶段、合条件的暗线角色与秘辛在语义真正撞线时必须可被路由唤醒；**严禁全局禁止 `hidden` 实体的语义激活**（本地降级路由仅可针对无额外佐证的未登场短名做字面防误触压分）。
3. **多区世界与自由地名粘性契约**：
   - 若 WorldPack 声明了 `meta.regions` 或任一实体拥有非 `'通用'` 的 `region`，即判定为**多区世界**；
   - 当剧情写出词表未登记的细分地名（如郊外野亭、临时宅院）时，引擎执行**区域粘性回退**——沿当前血统 `CLOCK_ADVANCED` 事件倒序查找最近一个可解析的大区（直至开局默认地点）；**严禁 fail-closed 清空人物目录**；
   - 若 WorldPack 未划分任何大区（纯单区原创设定），返回空串 `''` 保持全域可见。
4. **静态健康体检契约**：所有 WorldPack 应通过 `pnpm run lint:worldpack`（核心校验封装于 `src/shared/worldpack-linter.ts`），零 `error` 方可稳定运行。

---

## 四、LLM 输出边界与端点参数契约

1. **结构化输出防脆闸门**：所有调用大模型返回的 JSON（深谋导演、场记、卷宗压缩、上帝指令）在进入下游消费前必须经过字段归一化、边界校验与数值范围钳制（`droppedEvents` 须经 `onNotice` 上报，L2 摘要拒绝空/短内容；禁止裸 `as Type` 断言或静默丢弃导致下游写脏库）。
2. **逻辑模型强度统一**：`cfg.logic` 下所有调用（导演、场记、卷宗压缩、Copilot、护栏精修、上帝指令）统一通过 `effort` / `fastEffort` 控制思考预算，清理并禁止引入未消费的死配置字段。
3. **v0.6 生命周期原子化铁律补充**：
   - **四类封闭写策略模板**（`SaveLifecycleService`）：`appendOrReplaceTimeline` / `truncateTimeline` / `snapshotClone` / `mutateContentInPlace`（外加整档删除 `deleteSaveCompletely`）；禁止路由层散写锁、Copilot 中止或场记队列取消顺序；分叉与导出仅 `waitForSaveIdle` 绝不误杀原档在途 Pass 3；
   - **唯一实体编译核**：全部 7 处准入判断与渲染收口到 `context/entity-gate.ts`、`context/entity-renderer.ts`、`context/context-frame.ts`；`EntityCanonicalizer` 仅索引 `category === 'character'`；
   - **`domain_events.layer`（0/1/2）与强约束**：`system_rule → 0`、`chronicler → 1`、`user_edit → 2`，按 `(layer ASC, seq ASC)` 投影，重同步只替换 `layer IN (0, 1)`，永不覆盖手工 `layer = 2` 修正；`allowChroniclerDecrease === false` 保护槽在 Pass 3 与 `state-projector.ts` 双层拦阻 `delta < 0` 与向下 `setValue`；
   - **前端单调合入网关**：`reduceActiveSave` 强制校验 `saveId` 与 `timelineRevision`/`contentRevision` 单调递增；`uiState.ts` 单飞保留 `inFlightPatch` 并在失败时合并重试或 409 拉新同步。

---

## 五、代码迭代前「契约影响五问」

每次修改涉及上下文、记忆、路由、状态投影、导演或 WorldPack 的源码前，必须自查：
1. 是否破坏第一节 6 条数学不变量中的任意一条？
2. `Pass 2` 主推演与 `Copilot` 外置大脑这两条同源链路是否同步修改？
3. 在「线性时间线 / 物理回滚 / 覆盖重续 / 物理分叉 / 滑窗切档 / 编辑与删改记忆 / `save_ui_state` CAS / 前端 `timelineRevision` 单调合并」场景下是否依然自洽无孤儿？
4. 若大模型吐出空串、纯思考标签、残缺 JSON、超长字数、未登记地名，或客户端毫秒级中止，是否会写入脏数据或破坏现有时间线？
5. 改动后是否依然保持当前 `SAVE_SCHEMA_VERSION = 7` 守卫、`SaveLifecycleService` 唯一收口、全仓零作品硬编码，且全部 WorldPack 通过 `lint:worldpack`、`test:lifecycle`、`test:rollback` 与 `test:invariants`？
