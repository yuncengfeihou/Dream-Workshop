# 造梦工坊（DreamForge）上下文生命周期与世界包核心契约

> **文档性质**：造梦工坊核心工程契约与产品边界最高真源（SSOT）。  
> **当前生效基线**：`DreamForge v0.10.0`（`SAVE_SCHEMA_VERSION = 8` / `WORLDPACK_SCHEMA_VERSION = 3` / `CANON_SCHEMA_VERSION = 1`；写作预设 `PRESET_SCHEMA_VERSION = 4`；数据库版本常量见 [`schema-version.ts`](../../src/server/db/schema-version.ts#L11-L13)）。
> **适用范围**：所有涉及上下文编排（Pass 0–3 / Copilot）、历史记忆（L0/L1/L2 / FTS / 向量）、状态投影、导演调度、写作预设与 WorldPack 设计/修改的开发、审查与跨会话交接。  
> **契约维护纪律**：本文件仅承载当前已验收生效的运行契约（SSOT）；每次发生架构升级、状态/记忆/世界包数据结构演进或跨会话交接（更新 `HANDOFF.md`）时，均须核查本文件与现行源码 100% 对齐；未实施的演进规划统一保留在 `docs/design/` 各自方案文档中，待对应批次验收通过后再正式合入正文。

---

## 一、六条上下文数学不变量（现行生效，不可违背）

1. **历史覆盖完备性**：对于任意待生成回合（或外置大脑会话）的父血统 `[0..parent]`，送入模型的历史载体必须满足 `effectiveL2 ∪ gapBridgeTurns ∪ windowTurns === [0..parent]`（除非对应回合的记忆被玩家显式以 `suppress` 模式抹除）。任何滑窗档位切换、任意回合数均**严禁出现 1 回合及以上的内容真空**。
2. **层间严格互斥性**：同一回合在同一时刻不得既作为已归档 L2 卷宗又作为 L1 滑窗原稿重复注入；由 `computeMemoryPartition()` 与 `filterL2VolumesBeforeWindow()` 共同保障。
3. **血统与线性时间线隔离性**：单存档仅维护一条单根单链线性时间线（`turns.parent_id UNIQUE` + `uq_turns_single_root`），全部派生表（`domain_events` / `memory_l1` / `memory_l2_volumes.to_turn_id UNIQUE` / `turn_routing_cache` / `turn_inspect_snapshots` / `bookmarks` / `copilot_topics` / `copilot_messages`）均通过外键 `ON DELETE CASCADE` 与删除触发器（`trg_turns_after_delete` 同时清理 `turns_prose_fts` 与 `memory_l1_fts`）聚合到 `turns`；所有历史检索、L2 卷宗过滤、状态投影与位置追溯必须在 SQL CTE 前缀锁死当前血统（重续期间严格只读 `parent(N)` 前缀 `[0..N-1]`），严禁泄露未来或已删回合；平行分支仅通过 `VACUUM INTO` 物理克隆为独立存档文件实现 100% 物理隔离。
4. **非空落库、全 XML 边界与消息交替协议性**：
   - 主笔正文在经过流式分流与 `on_store` 规则清洗后，只要 `!cleaned.trim()`（含仅输出思考标签、未闭合思考标签或控制标签的情况）即必须拦截报错、**严禁落库、严禁入队 Pass 3**；同时**严禁设置全局固定字数下限（如 200 字）**，短句型原创 WorldPack 必须正常放行；上轮 `thinkingText` 物理永不回灌下轮上下文；
   - Pass 2 组装 L1 历史对话遵循全 XML 协议与严格交替：第 0 回虚拟 `user` 占位固定为静态 `<session_start />`（零题材偏置），历史 `user` 统一包裹 `<player_action turn="N">...</player_action>`，历史 `assistant` 保持纯净正文（遇遗留空正文补安全占位）；透视镜 `promptSegments` 的 `L1_window` 严格按真实 `user` / `assistant` 逐条拆分并展示角色徽章；
   - 外置大脑 Copilot 组装模型消息时，L0 同步注入 `<system_rules>` 与 `<volume title="...">`，**只保留已成对获答的问答历史**（历史消息过滤后为空串的条目跳过不覆盖前项），历史上连续未答的 `user` 不得叠加，末尾因中止或报错残留的悬空 `user` 必须剔除（同时保留数据库展示记录供重试/编辑重发）；`<recent_story_window>` 统一采用 `<turn index="0" type="opening"><prose>...</prose></turn>` 与 `<turn index="N"><player_input>...</player_input><prose>...</prose></turn>` XML 结构；流式输出经 `createStreamingControlTagFilter({ onThinkingDelta })` 将标签思考合并落盘至 `thinkingText`，落库前执行 `on_store` + 非空拦截，写入前核验 `signal.aborted`、`timelineRevision` 与 `contentRevision` 防止中止/修改后过期回写，且流式生成期间 `DELETE /copilot/messages/:messageId` 返回 HTTP 409 拒绝删除。
5. **状态单调、身份单一真源与重放确定性**：
   - 非 `user_edit` 事件禁止复活已故人物或 `destroyed` 世界实体；`FACT_LEARNED` 含非主角知情者自动升为 `local`，非人工编辑更新可见性单调不降级（`user_edit` 设 `visibility: 'private'` 时重置 `knownBy` 为仅主角并允许降回 `private`）；同 `factId` 或精确同义摘要更新执行 LRU 尾移保活并记录派生 `updatedTurnId`，`local`（250）/ `public`（120）分类上限在新增、更新、升级与人工降级全分支统一执行（`private` 永不淘汰），`buildEpistemicMatrix` 从 `!topRelevantIdSet` 剩余集合保护最新 24 条 `local` 秘密；
   - 全部人物归一化唯一依据 `EntityCanonicalizer`（仅索引 `category === 'character'`）；世界实体归一化唯一依据按 `kind` 分域的 `WorldEntityCanonicalizer`，复合主键恒为 `${kind}:${canonicalName}`；
   - 活跃 `Open Loops` 超 80 条裁切时，由单一真源 `selectActiveOpenLoops` 统一保障**全部已到期（`triggerAfterDay <= elapsedDays`）未决项置顶保活**并按最近创建/更新活跃顺序保留其余条目，Pass 0 / Pass 3 / Query Rewrite 四链路一致；
   - `worldEntities` 仅裁切 `consumed / lost / archived` 历史至最近 120 条，永不淘汰 `destroyed` 封锁记录、生效 `rule` 与主角持有的活跃 `item`；`modules` 与 `directiveStates` 均只由事件溯源投影产生；
   - **事件溯源重放确定性**：同一存档与同一世界包，在主推演（`buildSharedContextFrame`）、详情接口（`buildSaveDetailResponse`）、重同步（`resyncTurnAftermath`）、上帝指令与导出等全部入口，必须使用一致的规范名归一化与完整 `meta + allEntities` 上下文投影出严格等价的 `LiveWorldState`。
6. **主笔、导演与外置大脑同源性**：Pass 1 深谋导演、Pass 2 主笔与 Copilot 共享 `computeMemoryPartition()`、`filterL2VolumesBeforeWindow()`、`findUnarchivedGapTurns()`、`wrapBridgeSummary`、`mergeTextRules`、`buildSharedContextFrame()`、`evaluateAutoEntityActivation()` 与 Pass 0 编译器，避免多入口上下文逻辑分叉漂移；三入口对同一世界包的 `constantEntities` 统一经 `renderConstantLore()` 按 `priority DESC, id ASC` 输出逐字节一致的 `<constant_lore>`，Pass 2 与 Copilot 对 `constant` / `demotedAlways` 二次准入校验均透传全量 `allEntities`；Pass 0 通道 2 与试演器 `/simulate` 的 `auto` 实体同源走 `auto_channel`（归一化静态 `region`、放行 `directoryVisibility: 'hidden'`、拦截不活跃/跨区/覆灭/已结实体，Copilot 开天眼时不自动倾倒未解锁 `auto` 卡）；能力裁剪、活跃自定义模块、动态实体 Overlay 与条件指令同源生成，Copilot 未开天眼时仅透出 `kind === 'condition_rule'` 的指令。

---

## 二、用户干预与异常状态转换矩阵（现行生效）

| 操作 / 异常场景 | `turns`（正文与版本） | `domain_events` / 状态树 | `memory_l1`（L1 记忆） | `memory_l2_volumes`（L2 卷宗） | Prompt / 前端行为 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **仅保存正文**（TurnCard） | 更新 `prose_text`、`prose_version +1`、正文 FTS；取消在途场记 | 不变（显式契约） | 不变（显式契约） | 不变（显式契约） | 下回读取新正文；不自动重跑后场 |
| **保存并重抽场记**（`resyncTurnAftermath`） | 更新正文与 `prose_version +1`（或原版重抽） | **仅替换该回 `layer = 1` 的 `chronicler` 与后场衍生自动核销事件；永久保留回合诞生 `layer = 0` 事件及其 `enabled = 0` 手工禁用状态；含头节点在内的全部回合均永久保留 `layer = 2` 的 `user_edit` 与后续回** | 重抽；若原为 `user` / `user_deleted` 且未强覆则保留人工记忆 | 非头回合重同步不自动建新卷；头回合触发自动检查；旧卷可手动重建 | 返回完整 `layer=0/1/2` 事件与 `contentRevision`；非头回合/历史旧窗口原地更新且影响最新 `HEAD`；`content_revision +1` |
| **回合诞生原子落盘**（`appendTurn` / `replaceTurnSuffixAtomic`） | 与正文写入同一原子事务 | 写入本回已确定的 `layer = 0`（`source = 'system_rule'`）事件：`once`/首次 `until_resolved` 的 `fired`、回合前已满足 `resolvedCondition` 的 `resolved`、显式按钮技能扣费 | 跟随已落盘回合 | 同左 | `prose_done` 推送落盘后的最新投影；客户端中止不写孤儿回合 |
| **手动编修/开关事件、状态抽屉微调 & 上帝指令**（`user_edit` / `state-events`） | 不变 | 写入 `layer = 2`（`source = 'user_edit'`）事件或切换 `enabled`；确定性状态抽屉微调与一键核销同步触发 `until_resolved` 自动核销检查；复活已故人物必须同步清理墓碑与死亡 CSE，复原 `destroyed` 世界实体仅允许此来源，重抽场记永不覆盖 | 不变 | 不变 | `content_revision +1`；排空 Copilot 与在途场记后再写入，下回实时生效 |
| **护栏外科精修**（`repairProseWithCritic`） | 经 `on_store` 净化且强制非空校验（空结果拦截 HTTP 502，**不回退原正文也不清空告警**）后，原地更新 `prose_text`、`prose_version +1` 并清空 `guardrail_json` | 默认不变（可随后按需显式触发重同步场记） | 不变 | 不变 | 写前排空 Copilot 与该回在途场记；更新后 `content_revision +1` |
| **修改一条记忆** | 不变 | 不变 | `PATCH` 更新字段、`source='user'`、重算向量与 FTS | 不自动重压；可手动点单卷重建 | 手动重建 L2 立即采纳修改后内容 |
| **编辑阶段卷宗** | 不变 | 不变 | 不变 | `PATCH /api/saves/:id/volumes/:volumeId` 更新标题与摘要；标题 1–120 字、摘要 20–20000 字，经 `mutateContentInPlace` 排空存档并中止灵感助手 | `content_revision +1`；不存在卷宗返回 404，校验失败返回 400 |
| **删除记忆 · 抹除不入史（默认 `suppress`）** | 不变 | 不变 | **转为轻墓碑** `source='user_deleted'`，清空摘要/实体/向量与 FTS；列表与检索（含 `turns_prose_fts`）均不可见 | 已封存旧卷可手动重建，**严禁回退 `proseText` 复活被删剧情** | 不标黄告警；普通重抽不覆盖（除非显式“重新提取”） |
| **删除记忆 · 清除以便重抽（`purge`）** | 不变 | 不变 | 物理删除 `memory_l1` 与 FTS | 同上（等待重抽后再重建） | 回合显示缺失记忆提示，可点「重新提取」 |
| **中途切换滑窗档位**（如 `6→12` ↔ `8→16`） | 不变 | 不变 | 不变 | 不改表、不废卷、不提前强压 | 过渡期未入卷回合经 L2 热区 `<window_bridge_summary>` 无缝补齐，下批归档后自动收敛为 0 缺口 |
| **更换 Embedding 模型** | 不变 | 不变 | 暂保留旧向量 BLOB | 不变 | `cosineSimilarity` 遇到异维向量严格返回 `0` 并日志告警，干净降级由 FTS5/实体接管 |
| **SSE 流式中止 / 异常断流** | 若已落盘则保留，未落盘则无孤儿 | 仅跟随已落盘回合 | 仅跟随已落盘回合 | 同左 | 前端无论提前干净 EOF 还是未收到 `prose_done` / 遇流内 `REVISION_CONFLICT`，均静默校准一次存档，消除假回滚错觉 |
| **Pass 3 后台长耗时（>135s）** | 不变 | 服务端继续运行至收敛 | 服务端继续运行至收敛 | 服务端继续运行至收敛 | 前端轮询依 `busy` 持续（退避至收敛，独立错误计数），不在 135s 强行吞状态 |
| **第 0 回原地切换开场白**（`switchOpening`） | 仅限单回合序幕阶段且校验 `expectedRevision`；原地更新序幕 `prose_text`、`prose_version +1` | 清空锚定第 0 回的全部 `domain_events` 并更新 `initial_state_json` | 清空第 0 回记忆 | 无 L2 卷宗 | 清空锚定第 0 回的 `bookmarks` 与 `copilot_topics`、重置阅读定位与草稿；`timeline_revision +1` |
| **删除 / 物理回滚回合**（`turnIndex >= 1`） | 移 `HEAD` 到 `parent(N)`、`timeline_revision +1`、单语句 `DELETE turns WHERE turn_index >= N`（序幕不可删） | 随外键 `ON DELETE CASCADE` 清理 `>= N`；`HEAD` 投影回滚至 `N-1` | 随外键与 `trg_turns_after_delete` 同步清空 `>= N` 与 `memory_l1_fts` | `to_turn_id` 指向 `>= N` 的整卷级联删除 | `save_ui_state` 同事务切换阅读定位到父节点、草稿还原被删输入与导演纸条；Copilot 锚定 `>= N` 话题/消息级联删除并刷新 `timelineRevision` |
| **覆盖重续回合**（`turnIndex >= 1`） | 先严格基于 `parent(N)` 生成；**成功**后单事务替换 `>= N` 并插入新第 `N` 回；**失败/中止/冲突旧时间线无损保留** | 成功时旧 `>= N` 清零并入队重跑；失败时原样保留 | 成功时旧 `>= N` 清零并入队重跑；失败时原样保留 | 成功时级联删除 `to_turn_index >= N` 旧卷；失败无损 | `SaveMutationCoordinator` 锁死同档写，祖先场记收敛后生成，提交前 `abortCopilotForSave` + `cancelTurnsFromIndex` 并清空草稿；`timeline_revision +1` |
| **分叉为独立存档**（`VACUUM INTO`） | 原存档只读不变；新 `.sqlite` 截断并固定 `HEAD = targetTurn`、`timeline_revision = 0`、写入 `forked_from_*` | 原档不变；新档保留 `<= targetTurn` | 原档不变；新档保留 `<= targetTurn` | 原档不变；新档保留 `to_turn_index <= targetTurn` | 新档 `save_ui_state` 置阅读定位为 `targetTurn`、草稿清空；前端自动切入新档并在列表标注来源徽记 |

---

## 三、生命周期并发、写策略与分层铁律（现行生效）

1. **四类封闭写策略模板（`SaveLifecycleService`）**：全部存档变更统一收口为 `appendOrReplaceTimeline`、`truncateTimeline`、`snapshotClone`、`mutateContentInPlace`（外加整档清理 `deleteSaveCompletely`）；严禁路由层自行散写 `SaveMutationCoordinator` 锁、Copilot 中止或场记队列取消顺序；`forkSave` 与 `backupSave` 仅调用 `waitForSaveIdle`，绝不误杀原档在途 Pass 3；`deleteTurn` 仅中止 `>= N` 后缀场记并等待 `< N` 祖先场记收敛。
2. **唯一实体准入/渲染与同源上下文帧核**：全部准入判断、详情渲染与同源帧构造收口于 `src/server/engine/context/`（`entity-gate.ts` / `entity-renderer.ts` / `context-frame.ts`），供 Pass 0、活体目录、Pass 1 Deep、Deep Cast Sync、Pass 2 与 Copilot 同源调用；`EntityCanonicalizer` 严格仅索引角色，`WorldEntityCanonicalizer` 严格按 `place/faction/item/rule` 分域并在重放中注册动态实体。
3. **`domain_events.layer`（0/1/2）分层重放与受保护槽双层防线**：`system_rule → 0`、`chronicler → 1`、`user_edit → 2` 为**默认映射**，`SaveStore` 的 `DomainEventWriteInput` 支持显式 `layer?: 0 | 1 | 2` 覆盖（`layer` = 生命周期，`source` = 投影权限，两者解耦）；投影严格按 `(layer ASC, seq ASC)` 排序重放。回合诞生事件由 `appendTurn` / `replaceTurnSuffixAtomic` 原子写入 `layer = 0`；正常后场写 `layer = 1`，未落盘的正则触发技能仅允许 `layer = 0` 幂等补录，Pass 3 快照必须基于叠加本回 `layer = 0` 的 `stateAfterLayer0`；`resyncTurnAftermath` 只替换 `layer = 1`，永久保留 `layer = 0` 与用户禁用开关。`allowChroniclerDecrease === false` 在主角、角色、势力三作用域均由 Pass 3 与 `state-projector.ts` 双层拦截向下扣减。
4. **SQLite 强约束与前端单调合入网关**：`SAVE_SCHEMA_VERSION = 8`、`WORLDPACK_SCHEMA_VERSION = 3`、`CANON_SCHEMA_VERSION = 1` 由 `PRAGMA user_version` 守卫；`memory_l1.region` 为可空文本列，记录写入时的 `previewState.world.region`；`memory_l2_volumes` 在 SQLite 层强制 `length(trim(title)) > 0` 与 `length(trim(summary_text)) > 0` 非空 `CHECK` 约束，并在应用层 `normalizeAndValidateL2Output` 强制校验摘要 `>= 20` 字；前端 `saveStateReducer.ts` 强制校验 `saveId` 与 `timelineRevision` / `contentRevision` 单调递增；`uiState.ts` 单飞刷盘保留 `inFlightPatch` 并在失败时合并重试或 HTTP 409 拉新同步。
5. **v0.8 创作扩展写入口与确定性结算（现行生效）**：
   - **回合间即时写**：`POST /api/saves/:id/state-events`（含微件 `emitStateEvents`）落当前 HEAD 回合 `layer = 2`（`user_edit`），入口先经 `validateUserStateEventsAgainstMeta`（非法 `meterKey` / 缺 `target` / 未知 `moduleId` / 白名单外 `key` / 非法 `op` → HTTP 400）；微件调用携带 `rejectIfAftermathBusy` 时，后台场记未收敛立即返回 HTTP 409 `AFTERMATH_BUSY`，不挂起等待 drain。
   - **本回合原子绑定**：`ActionIntent.stagedStateEvents` 在 `POST /turns/stream` 进入 `streamSSE` 前完成 Zod + 引用校验（禁含 `DIRECTIVE_STATE_CHANGED`，失败 HTTP 400），随新回合以 `(layer = 0, source = 'user_edit')` 原子落盘；回合诞生 `layer = 0` 严格按四段因果序写入：① `preTurnResolved` → ② `triggeredOnce`（含 8B-lite `onFireEffects`）→ ③ 显式技能扣费（含结构化 `METER_CHANGED.skillId`，Pass 3 正则补扣按 `skillId` 幂等）→ ④ `stagedStateEvents`。删回级联清除，`regenerate` 继承前强制清洗（跳过已删模块 / `DIRECTIVE_STATE_CHANGED`），`resync` 永久保留。
   - **`countDelta` / `consumeOnZero`**：`WORLD_ENTITY_UPSERTED` 与 `MODULE_UPDATED`（`item_list` + `upsert`）支持相对增减；绝对 `count` 优先于 `countDelta`；不存在且 `countDelta <= 0`、`destroyed` 且未显式 `status` 均为 no-op；`consumed | lost | archived` 以 0 为基数并复活为 `active`；`item_list` 减至 `<= 0` 自动移除。
   - **扩展上下文边界**：`<world_extension_context>`（仅 `stagedStateEvents` 摘要 + `extensionContexts`）只入 Pass 1 动态区与 Pass 2 L2 热区，`L0_cold` / `L1_window` 零污染，无载荷严格 0 字节；`<turn_layer0_settled>` 仅追加到 Pass 3 `user` 提示，永不进入 `system`；`extensionBadges` 仅供 `TurnCard` 只读展示，不入 `proseText` / FTS / L1 / 导出。
   - **规则试演台**：`POST /api/worldpacks/:id/simulate`（纯确定性、0 模型调用）以 `mergeDraftWorldPackMeta` 合并未保存草稿，`baseSaveId` 必须同作品（否则 400），畸形覆写 400；旧 `GET /directory-preview` 已移除。
6. **场记流控与五槽写作预设契约（现行生效）**：
   - **场记结算期前端禁发不禁写与精准追踪**：`prose_done` 后只要 `aftermathStatus.busy === true`，前端即进入 `aftermathPending`：保持输入框、导演纸条（含 5 颗一次性风味速填芯片）、技能选择与微件暂存可编辑，但锁定发送按钮与回车提交、隐藏上一轮旧建议选项芯片并展示占位提示；微件直发（`submitAction` / `triggerSkill({ submit: true })`）同口径快返提示（暂存 `stageTurnPayload` 仍放行）；F5 冷启动（`loadBootstrap`）与切档刷新（`refreshActiveSave`）按 `aftermathStatus.busy` 自动接续轮询；后端 `runAppendTurnPipeline` 查 `getSaveStatus().busy`、`runRegenerateTurnPipeline` 查 `hasPendingAncestors(saveId, targetTurn.turnIndex)` 精准打点可选 `p0.wait_aftermath` 步骤，避免重续第 `N` 回时因自身场记在跑误报等待。
   - **`PresetDocument v4` 五槽注入位与彻底去固化**：`PRESET_SCHEMA_VERSION = 4`，原生默认 ID 为 `dreamforge-native`；`NarrativeSpec` 仅保留引擎硬消费的 `targetMinChars / targetMaxChars`；移除持久化 `layer` / `cotMode` / `cacheTier` / `targetAgent` / `placement` / `st-importer.ts` 及 `/api/presets/import-st`；`PresetModule.slot` 五维落位（`before_history` → L0 极冷前缀，**绝不展开随机宏**以守 KV Cache，包含 3 条通用戏剧控场模块 `native_craft_scene_framing` / `native_craft_committed_action` / `native_craft_improv_gm`，旧预设可通过 `PresetEngine.syncBuiltinModules` / `POST /api/presets/:id/sync-builtin-modules` 幂等无覆写补齐；`after_history` → L2 背景热区；`post_action` → L2 临笔锚定；`options` / `critic` → 后台辅助槽），主笔前/中/后模块可显式 `syncToDirector` 给深谋导演；单回篇幅由可编辑模块消费 `{{length_range_text}}`，随 `preset.spec` 与作品短句上限动态展开；单选组（`radioGroup`）支持全关；运行时严格拒绝旧 v3 与 ST 原始预设（HTTP 400），本地旧预设仅由 `upgrade:assets` 离线升级；支持原生 v4 JSON 严格 Zod 导入（`POST /api/presets/import`）、导出（`GET /api/presets/:id/export`）、模块重排（`POST /api/presets/:id/modules/reorder`）与跨预设模块缝合（`POST /api/presets/:id/modules/copy-from`，自动生成唯一 ID 并在目标 `radioGroup` 已有激活项时置 `enabled: false`）。

7. **剧情推进、双形态导演与可控演化契约（v0.10.1 · 现行生效）**：
   - **双形态呼吸调度核（[`story-director.ts`](../../src/server/engine/context/story-director.ts)）**：`resolveEffectiveNarrativeCadence(meta, preset)` 按 `WorldPackMeta.narrativeGuidance.narrativeCadence`（`'auto'` / 空 / `null` 一律删键归一）及 `resolveTargetCharBounds` 自动区分长篇小说态（`novel`）与短句对话态（`dialogue`）。`stepDirectorOnTurn` 于 **Pass 1 之前**仅基于父状态、`parentTurnEvents`（单次判定 `ENTITY_DIED` / 阶段切换 / `daysDelta >= 5` 自动余韵 `breathe`，严禁读取累计 `tombstones`）与 `ActionIntent` 确定性运行（优先手动/提前结束 → 单轮强意图让位且**绝不让 `pinnedDirectorNote` 触发让位** → `occupied` → `breathe` → `idle` 最小间隔采纳未过期 `pendingCue.spark`（`ageTurns <= 2`）→ `pickWithoutRecent` 内生态势兜底），同源渲染 `<director_beats>`（`dialogue` 单句 `微节拍` ≤80 字，仅 `activeSpark` 存在时附 3 行护栏，废除 `turbo` 旧 3 句官话，且 `deep` 模式保留 `sheet.beats`），并原子写入本回 `layer = 0` 的 `DIRECTOR_PACING_STEPPED`（`formatLayer0SettledReceipt` 显式跳过该事件）。
   - **Pass 3 `DirectorCueProvider` 与三类新增导演事件守卫**：一期默认 `pass3_bundled` 仅在呼吸阀开放且 `intensity !== 'off'` 时向 Pass 3 `user` 消息尾部追加轻量 `nextDirectorCue`（与最近 12 条 `recentHistory` 防重，严禁污染 `system` 缓存），畸形或省略时静默跳过且**绝不计入 `droppedEvents`**；无 `spark` 的后续 `DIRECTOR_CUE_RECORDED` 保留未过期顺延火花及原 `ageTurns` / `sourceTurnId`；三处入口（`validateUserStateEventsAgainstMeta`、`runChroniclerAndOptions` `events[]`、`parseManualStateInstruction`）均拦截非法伪造的 `DIRECTOR_PACING_STEPPED` 与直接写进 `events[]` 的 `DIRECTOR_CUE_RECORDED`。`STORY_ARC_UPDATED`（`StoryArcCompass`）实行双向分层：`user_edit`（`layer = 2`）可创建/编辑/勾销/`arcCompass: null` 归档清空；`chronicler`（`layer = 1`）**仅允许将既有 `milestone.done` 单向标 `true`**，未创建时 `<story_arc_compass>` 占 0 字节、仅剩最后 1 项未完成时同源置顶 `costs`。
   - **内生燃料升维与数值单轮限幅**：`CustomMeterDef.maxIncreasePerTurn / maxDecreasePerTurn`（可空清空，`WorldPackLinter` 扩展至 **23 项**含 `INVALID_METER_TURN_LIMIT`）在 `state-projector` 对同回合 `chronicler` 变幅按累计限幅钳制，并豁免 `user_edit` 与带 `skillId` 的 `system_rule`；`EpistemicFact` 新增 `visibleClue`（≤120 字）与 `misconceptions`（`EntityCanonicalizer` 归一化 `holder`，加入 `knownBy` 或非人工升 `public` 时在新建/更新双分支自动剔除，Pass 2 与 Copilot 同源置顶 3–5 条在场信息差焦点）；`OpenLoopItem` 新增 `tensionStage`（`user_edit` `clearFields` 支持清空）与 Pass 3 物理在场/提及切割规则，且策划段 `nextOptions[].hint` 上限 30 字；基于 `SaveStore.getTurnL1SnapshotsForCatchup` 的 `<time_lapse_catchup>` 仅落 L2 热区（≤600 字，无命中 0 字节，跳过近 2 回同行与从未出场角色）。
   - **控场闭环与只读热点**：`ActionIntent` 独立携带 `pinnedDirectorNote`（≤800 字，与单轮 `directorNote` 互不截断；`deleteTurnAndDescendants` 仅还原单轮 `directorNote`；`sanitizeInheritedActionIntent` 与 `regenerate` 全字段保留）、`directorIntensity`、`suppressSpark`、`manualSpark`、`endActiveSpark`；`UiStateDocument.directorQuickChips` 与 `saveDirectorPrefs` 全走 `/api/ui-state`（零浏览器业务存储），且 `SaveLifecycleService.deleteSaveCompletely` 经 `onSaveDeleted` 钩子同步清理；`POST /api/saves/:id/director-sparks` 为纯只读接口（400/404/502，强制 `source: 'manual_ai'`）；`excludedEntityDiagnostics` 仅入透视镜且不误报已激活 `hidden`/`always`；`extensionBadges[].spoiler` 前后端全链路透传。

## 四、WorldPack 字段正交契约（资产 × 引擎边界 · 现行生效）

### 4.1 七项正交能力与动态裁剪

`WorldPackCapabilities`（[`types.ts`](../../src/shared/types.ts#L50-L72)）仅包含 `referenceTimeline`、`storyPhases`、`calendarAging`、`regions`、`worldEntities.{enabled,kinds}`、`entityMetrics.{protagonist,character,faction}`、`directives` 七项正交开关；`resolveWorldCapabilities`（[`world-capabilities.ts`](../../src/shared/world-capabilities.ts#L29-L47)）对缺省字段一律解析为关闭，未开启能力在 Pass 2 / Pass 3 中占 0 字。

- **微内核去偏置**：无伴侣名时使用中性插值，不生成“核心同伴”等默认角色；`resolveTargetCharBounds`（[`world-capabilities.ts`](../../src/shared/world-capabilities.ts#L193-L219)）让 WorldPack 显式短句/篇幅上限优先于默认长篇预设，Pass 1 合法下限为 50 字；关闭 `calendarAging` 不渲染年龄标尺/子嗣名分，关闭 `referenceTimeline` 不渲染参考轨/偏离提示，关闭 `storyPhases` 不渲染阶段，关闭 `regions` 强制单区，空 `explicitSkills` 省略技能禁令。
- **能力 × Prompt/Schema 裁剪**：Pass 3 仅注入已开启能力的枚举、规则与快照；Pass 2 仅在 `L2_hot` 注入已开启能力的动态状态。世界实体仅渲染已勾选的 `kinds`，指标仅渲染已声明且对应作用域开启的槽位。
- **缓存纯净落位**：活跃 `customModules` 的状态、`fields`、`chroniclerRule` 与 1 行 `MODULE_UPDATED` 规范只进入 Pass 3 `user` 消息；其 `writerRule` 与实时状态只进入 Pass 2 `L2_hot`；休眠模块在 Pass 2 / Pass 3 均为 0 字。世界包级静态能力规则可留在 Pass 3 `system` 块，动态内容禁止击穿系统前缀缓存。
- **`always` 易变条件降落**：含易变条件的 `always` 实体由 `context-frame.ts` 统一收入 `demotedAlwaysEntities` 并降落 `L2_hot`（[`context-frame.ts`](../../src/server/engine/context/context-frame.ts#L124-L164)），Pass 2 与 Copilot 同源；`WorldPackLinter` 将此类配置定为 `error`。

### 4.2 统一活体状态与事件溯源

1. **人物层（`characters`）**：保留 `status / role / attitude / delta / location / region / tier / cse / directedStances / cseHistory`、可选 `metrics` 与 `tombstones`；`region` 用于动态副本野生 NPC 隔离，静态角色缺失 `metrics` 时可被 `METER_CHANGED` 自动水合最小骨架。
2. **动态世界实体层（`worldEntities: Record<string, WorldEntityLiveState>`）**：
   - `WorldEntityKind = 'place' | 'faction' | 'item' | 'rule'`，静态 `EntityCategorySchema` 已增 `'item'`；`WorldEntityLiveState` 见 [`types.ts`](../../src/shared/types.ts#L20-L48)；复合主键恒为 `${kind}:${canonicalName}`，静态分类映射为 `scene_geo ↔ place`、`institution ↔ faction`、`item ↔ item`、`rule ↔ rule`；
   - `WorldEntityCanonicalizer` 按 `kind` 分域建索引，并在 `projectWorldState` 重放中注册新涌现实体（[`entity-canonicalizer.ts`](../../src/server/engine/entity-canonicalizer.ts#L232-L414)）；静态与动态同域实体在活体目录合并去重，非角色静态详卡附实时 Overlay；
   - `destroyed` 仅 `user_edit` 可复原；仅对 `consumed / lost / archived` 历史保留最近 120 条，`destroyed`、生效 `rule` 与主角活跃 `item` 永不裁切（[`state-projector.ts`](../../src/server/engine/state-projector.ts#L621-L707)）；
   - 当前大区活跃动态 `rule` 的完整 `detail` 免提及常驻展开；`selectTopActivatedEntities` 的 Top-32 选择按人物分 ÷3、非人物原分归一化，并为 `rule/item/event` 最多预留 8 席（[`entity-renderer.ts`](../../src/server/engine/context/entity-renderer.ts#L277-L325)、[`entity-renderer.ts`](../../src/server/engine/context/entity-renderer.ts#L616-L642)）；
   - 动态实体的唯一场记写事件为 `WORLD_ENTITY_UPSERTED`，写入前按 `kind` 归一化名称、按人物规范化器归一化 `owner`。
3. **自定义模块层（`modules`）**：`CustomModuleDef` 仅允许 `kv_map / metric_map / item_list` 三种扁平原子容器，支持 `activeWhen`、`fields` 白名单、`chroniclerWrite` 与 `maxEntries`（[`types.ts`](../../src/shared/types.ts#L275-L295)）；`resolveModuleFieldDefault` 以显式 `defaultValue` 优先，否则数值字段取 `Math.max(0, min ?? 0)`，`kv_map` 取字符串默认值或空串。`MODULE_UPDATED` 在投影期执行白名单、范围钳制、写入权限、容器/操作匹配与休眠模块拦截。
4. **因果与指令层**：`openLoops`（80 条活跃 LRU）、`epistemicFacts`（LRU 尾移 + 派生 `updatedTurnId`）、`directiveStates: Record<string, { status: 'fired' | 'resolved'; turnId: string; note?: string }>` 全部随事件溯源投影；`buckets` 仅承载宏观政局与参考轨分水岭，不承担题材专属机制。

### 4.3 指标与领域事件边界

- **`CLOCK_ADVANCED.region`**：`regions` 开启时可声明目标大区，持久化到 `state.world.region`，并同步位置/粘性解析。
- **`METER_CHANGED`**：`scope` 仅允许 `protagonist / character / faction`，缺省 `protagonist`；`resolveMeterDefault` 以显式 `defaultValue` 优先，否则取 `Math.max(0, min ?? 0)`。角色/势力目标分别经对应规范化器处理，静态实体自动水合，未知幻觉目标拒绝并上报 `PipelineNotice`。缺 `scope` 的非主角 `target` 严禁落入主角槽：已知角色/势力由清洗层补全作用域，未知目标直接拒绝。三作用域均执行 `allowChroniclerDecrease === false` 防向下扣减。
- **`MODULE_UPDATED`**：仅允许 `set / delta / upsert / remove` 与模块 `schema` 匹配的操作；`fields` 声明后严格校验键名与 `[min,max]`，`chroniclerWrite` 执行 `full / increase_only / readonly` 权限；`chronicler` 写休眠模块直接拦截，`user_edit` 可编辑任意已声明模块。
- **`DIRECTIVE_STATE_CHANGED`**：仅接受 `fired / resolved`，投影到 `directiveStates`；回合诞生、后场核销与重同步的层归属严格遵循第三节。
- **`OPEN_LOOP_UPSERTED.clearFields`**：仅 `source='user_edit'` 可携带 `owner / counterparty / dueHint / resolutionNote / triggerAfterDay` 的清空列表；`PATCH /api/saves/:id/open-loops/:loopId` 将显式 `null` 或空串归一化为该列表，投影器据此删键。非人工路径忽略清空列表并保持原有 LRU 与状态语义。
- **`FACT_LEARNED.replaceKnowers`**：仅 `source='user_edit' && replaceKnowers=true` 时以规范化 `knownBy` 替换旧名单，空名单兜底 `[protagonist.name]`；`visibility='private'` 仍强制仅主角。非 `user_edit` 即使携带该字段也保持只增不减并集语义与 `local/public` 裁切规则。

### 4.4 声明式条件核与剧情指令

`ConditionSpec`（[`types.ts`](../../src/shared/types.ts#L133-L150)）支持四作用域指标（`protagonist / character / faction / module`）、`moduleKvChecks`、`moduleListChecks`、`characterChecks`、`worldEntityChecks`（`!absent && status === undefined` 时默认排除 `'destroyed' | 'consumed' | 'lost' | 'archived'` 终态）、`requiredDirectivesFired`、`excludedDirectivesFired`、时间/阶段/大区/账本条件及深度 1 的 `anyOf`；`requiredDirectivesFired` / `excludedDirectivesFired` 仅允许引用 `once` 或 `until_resolved` 指令。

`StoryDirective`（[`types.ts`](../../src/shared/types.ts#L297-L318)）支持 `once + exclusiveGroup`、`until_resolved + resolvedCondition`、`persistent`，提供规则与叙事指引；`once` / `until_resolved` 可选声明 `onFireEffects`（`StateEffect[]`，仅 5 类原子原语：`meter` / `module` / `phase` / `world_entity` / `bucket`），`persistent` 严禁声明（Linter `EFFECT_FORBIDDEN_ON_PERSISTENT`）；无 `onResolveEffects`、无内核骰子、无任意脚本。Pass 0/1/2 同源注入 `<story_directives>` 并落入 L2 热区；Copilot 在 `unlockHiddenLore === false` 时仅透出 `kind === 'condition_rule'`（[`condition-evaluator.ts`](../../src/server/engine/context/condition-evaluator.ts#L587-L603)）。

- `appendTurn` / `replaceTurnSuffixAtomic` 原子写入回合诞生前已确定的 `layer = 0` 事件（`once`/首次 `until_resolved` 的 `fired`、回合前命中 `resolvedCondition` 的 `resolved`、显式按钮技能扣费）；
- 正常 `commitTurnAftermathAtomic` 写 `layer = 1`，其中包含本回 Pass 3 产物才新满足 `resolvedCondition` 的自动核销；未落盘的正则触发技能仅作 `layer = 0` 幂等补录。Pass 3 构造快照前必须读取 `stateAfterLayer0`；
- `resyncTurnAftermath` 仅替换 `layer = 1`，永久保留 `layer = 0` 与用户在 `layer = 0` 上的 `enabled = 0` 禁用状态，后场衍生核销随重同步同生共死。

- **`onFireEffects` 单点确定性结算（v0.8-lite）**：仅在回合诞生第 ② 段（`triggeredOnceDirectiveIds` 首次触发）经纯函数 `compileStateEffectsToEvents`（[`state-effects.ts`](../../src/shared/state-effects.ts)）按世界包能力裁剪后以 `(layer = 0, source = 'system_rule')` 落盘；`preTurnResolvedDirectiveIds`（第 ① 段）绝不执行；`<story_directives>` 仅在首次触发回合追加 1 行只读摘要，Copilot 在 `unlockHiddenLore === false` 时不透出；微件快照 `directiveEvaluations` 仅含元状态，绝不透出未触发指令正文与 `onFireEffects` 内容。

### 4.5 多区与长程记忆闭环

`regions` 开启后，`CLOCK_ADVANCED.region`、`state.world.region`、`CharacterLiveState.region`、动态 `place.region` 与 `memory_l1.region` 共同构成区域真源；`resolveStickyCurrentRegion` / `resolveCurrentRegion` 优先采信显式大区并纳入动态地点反查，未知细分地名温和回退，严禁 fail-closed 清空人物目录。召回时同区记忆仅做温和加权与少量同区保底，**严禁硬屏蔽跨区回忆**；主角持有 `item` 与通用 `rule` 可跨区随行。

- **五路确定性多路召回与 1-Shot 精准补查逃生舱（同源 Pass 0 管线）**：`SaveStore.searchLineageMemoriesBatch` 在现有 FTS（L1/Prose）、向量与实体通道基础上，统一结合 `aliasGroups` 别名桶正交与精确 `AND→OR`、`singleFloor` 强单路保底、`RecallGraphCache`（键绑定 `(saveId, headTurnId, contentRevision, excludeKey)`）上的零外网统计 PMI + 2 步异构 PPR（`enableGraphPpr`），以及仅作用于第 13 位及之后的 `applySafeTailDiversity` 安全尾部去重（不误伤 `arcTag`/`commitments`/`singleFloor`）。当常规回合未闲聊且精确时间/原话信号命中低置信阈值（或 Copilot 低分）时，`shouldTriggerEscapeHatch` 按 `enableAgenticEscapeHatch` 仅经非思考 `fastRewrite`（绝不回退 `logic`）执行单次 1-Shot 工具探测（`grep_prose` / `list_character_timeline` / `inspect_turn_range`）+ 单批 `Jev` 复核，全程锁死父血统并物理排除 `turn_index = 0`、`l1WindowTurnIds` 与 `user_deleted` 软删回合。

### 4.6 实体主键、可见性与静态体检

1. **`mvuNames` 主键归属契约**：`mvuNames` 是 `character` 实体的状态树主键与人名反哺唯一键；非角色实体不应把人物姓名作为实体主键，关联人物应通过 `relations` 或 `keywords` 表达；引擎在人名反哺、`autoPull` 目标匹配时严格以 `category === 'character'` 优先/限定。
2. **`minPhase` + `ConditionSpec` vs `directoryVisibility` vs `constant / always` 正交契约**：`triggers` 是硬防剧透门控；`directoryVisibility: 'hidden'` 仅代表不主动挂在活态目录，严禁全局禁止 `hidden` 实体的语义激活；`constant / always` 仍须经过准入裁决，且禁止挂载易变条件。
3. **静态健康体检契约**：所有 WorldPack 必须通过 `pnpm run lint:worldpack`。`WorldPackLinter` 共 23 项检查（[`worldpack-linter.ts`](../../src/shared/worldpack-linter.ts#L19-L42)）：`EMPTY_ENTITY_TEXT`、`DUPLICATE_CHAR_MVU_NAME`、`UNKNOWN_REGION`、`DANGLING_SCENE_ENTRY`、`NON_CHAR_MVU_NAMES`、`DANGLING_RELATION_NAME`、`OPENING_REGION_UNMATCHED`、`HIDDEN_SHORT_NAME_RISK`、`ALWAYS_VOLATILE_CONDITION`、`DANGLING_METRIC_KEY`、`INVALID_METER_TURN_LIMIT`、`DANGLING_MODULE_ID`、`DANGLING_DIRECTIVE_ID`、`INVALID_DIRECTIVE_LIFECYCLE_REF`、`DIRECTIVE_CYCLE`、`DUPLICATE_ID`、`INVALID_MODULE_WRITE_POLICY`、`CAPABILITY_CONFIG_MISMATCH`、`TOO_MANY_ALWAYS_ON_MODULES`、`EFFECT_FORBIDDEN_ON_PERSISTENT`、`EFFECT_DANGLING_REF`、`EFFECT_CAPABILITY_DISABLED`、`UNREACHABLE_AUTO_ENTITY`；`ALWAYS_VOLATILE_CONDITION`、`INVALID_METER_TURN_LIMIT` 与空 `id`/空 `target`/空 `metric_map set` 均为 `error`，指令循环依赖由 DFS 检出并为 `error`，`UNREACHABLE_AUTO_ENTITY` 为 `warn`，零 `error` 方可稳定运行。
4. **在线编辑 WorldPack、实体固化写回与保存前防错契约**：历史 `domain_events` 保持不可变留存；投影忽略未声明字段，渲染按新能力裁剪不崩溃；动态世界实体或野生 NPC 经 `POST /api/saves/:id/promote-entity` 沉淀写回 WorldPack 前，强制经 `WorldEntityCanonicalizer` / `EntityCanonicalizer` 重名与别名校验（冲突默认 HTTP 409 拦截，仅显式 `onConflict: 'merge'` 允许合并，非角色词条 `mvuNames` 严禁填人物主键）；百科工坊保存配置或词条前实时调用 `POST /api/worldpacks/:id/lint` 无副作用预检，存在 `error` 一律拦截。
5. **世界包开局状态、开场白排序与可空清空写入口**：`PATCH /api/worldpacks/:id/initial-state` 仅接受 `world / protagonist / characters` 的结构化补丁，经严格 Zod 校验与 `lintWorldPack` 预检后，在同一事务内写回 `worldpack.sqlite` 的 `kv_store(key='initial_state')`，并可在主角名变化时同步 `meta.protagonistName`；**严禁读取或修改任何 `save.sqlite`**，既有存档状态树保持不可变。`PUT /api/worldpacks/:id/openings/reorder` 要求 `orderedIds` 完整且不重复地覆盖当前开场白集合，事务内重写 `openings.seq`；首条即默认开局。`GET /api/worldpacks/:id/export-json` 提供 `format: 'dreamforge-worldpack-json'`、`version: 2` 的只读 JSON 备份（`meta / initialState / openings / entities / relations`），与 `POST /api/worldpacks/import-json` 严格对称：完整 Zod 校验 + lint 预检后原子创建新 ID，lint error 返回 400，非法 `uiConfig.*Asset` 引用自动剥离，绝不覆盖同 ID 源作品。已移除 `companionName` 等旧版静态双主角锚点字段；保留 5 项高价值可选配置字段（`WorldPackEntity.physiologyAnchor`、`WorldPackOpening.initialWeather`、`CalendarConfig.protagonistAppearance`、`NarrativeGuidanceConfig.antiComplianceDefault`、`WorldPackUiConfig.terminology`），**仅在非空时生效、留空或显式 `null` 即删键落盘**，当 `antiComplianceDefault` 为空且深谋未另行下发时 `<director_beats>` 自动省略反顺从行，零多余上下文污染；现行可空/清空字段（`styleFingerprint`、`calendarConfig` 与 `initialState` 可空属性）由前端显式传 `null` 或 `""`，后端确定性归一化删键落盘，严禁传 `undefined` 被 JSON 剥离；显式技能 `explicitSkills` 消耗槽仅允许绑定主角作用域 `meta.meters`。
6. **剧情档案与书架补充合同**：`PATCH /api/saves/:id/volumes/:volumeId` 是阶段卷宗标题/摘要的唯一编辑入口，严格 Zod 校验后经 `SaveLifecycleService.mutateContentInPlace` 写盘并自增 `contentRevision`；`PATCH /api/saves/:id/open-loops/:loopId` 支持显式可空字段并归一化为 `clearFields`。`GET /api/worldpacks` 每项返回 `tagsExplicit = Array.isArray(meta.tags)`，前端仅在 `tagsExplicit=false` 时生成默认题材标签，显式 `tags: []` 不得复活。`UiShelfSettings` 扩展 `desktopViewMode / sortBy / pinnedWorldPackIds`，均由 `sanitizeShelf` 清洗（置顶上限 60、去重、非法 ID 过滤），缺失字段回落默认值；书架删除作品后同步清理失效分组与置顶 ID。

### 4.7 v0.10 统一词条化、文本规则与创作工坊契约

1. **静态设定单一真源**：`WorldPackMeta` 不再承载 `protagonistProfile / companionName / companionProfile / companionArcGuidance / storyFramework / systemRules / sandboxRules` 六块静态长文本；世界观、主角档案、特殊规则与沙盒底线统一收编为 `WorldPackEntity.activationPolicy === 'always'` 词条。`always` 非人物词条允许 `card === ''`，但 `content` 必须非空；无实时动态覆盖时不得重复进入 `<live_directory>`，含易变条件者仍按 4.1 降落 L2 热区。
2. **三入口常驻渲染**：Pass 1 深谋导演、Pass 2 主笔与 Copilot 对同一世界包的 `constantEntities` 统一调用 `renderConstantLore()`，按 `priority DESC, id ASC` 稳定排序并输出逐字节一致的 `<constant_lore>`；静态词条正文不再由各入口分别拼接。
3. **内建清理规则不可变与分级可见性**：`SYSTEM_BUILTIN_CLEANUP_RULES` 固定包含 12 条防思考/旧控制标签规则，`mergeTextRules()` 始终前置注入，用户不得以同 ID 禁用或覆盖；`DEFAULT_GLOBAL_TEXT_RULES=[]` 时 `on_store` 与 `for_prompt` 仍彻底清洗思考与旧控制标签。规则页在全局层级提供默认折叠的只读区块「系统内置防泄漏保护（12 条）」以透明展示生效计数公式。`TEXT_RULE_COMPONENT_TEMPLATES` 统一收编常用展示组件（`for_display`）与配套 `<df-ornament>` 防回灌隐藏规则（`global_prompt_hide_ornament`，`for_prompt`），支持单条新建与一键批量导入。
4. **七槽写作预设与上下文顺序透视（`PresetDocument v4`）**：`PresetSlot` 包含 7 个语义槽位——L0 极冷前缀 `system_top`（`<system_top_preset>`，置于 `<writer_rules>` 之后、`<constant_lore>` 之前）与 `before_history`（`<narrative_spec_and_style>`，置于 `<constant_lore>` 之后、`<story_volumes>` 之前）、L2 热区 `after_history`（`<hot_perturbations>`）与 `post_action`（`<pre_write_checklist>`），以及独立流水线槽 `director`（Pass 1 专属）、`options`（Pass 3）、`critic`（Pass 3）。**KV Cache 红线**：`system_top` 与 `before_history` 严禁展开 `{{random::...}}` / `{{roll:...}}` 随机宏；仅 `after_history` 与 `post_action` 允许展开随机宏。写前自查清单采用所见即所得直改模式（直接维护 `post_action` 自查模块正文，不再跨模块维护 `thinkingCheck` 或 `{{thinking_checklist}}` 聚合）。前端「写作风格与模块」保留 Pass 2 / Pass 1 / Pass 3 上下文视角与可展开引擎锁定上下文锚点（锚点本身保留 `L0` / `L1` / `L2` / `Pass 1` 标识），移除多余层级横线与阶段筛选芯片条，分组卡片采用贴合模块内容的中性标题（不附加 XML 标签或 `{L0}`/`{L2}` 后缀）、默认展开分组、单回篇幅字数内联进 `native_core_length` 模块行并与 `preset.spec` 双向绑定；「正文排版与净化」左侧采用极简无边框圆角行（不展示正则源码行与冗余彩色药丸）。
5. **工坊交互边界与背景优先级**：创作工坊页签顺序固定为「作品档案 → 设定词条 → 人物关系 → 开场白 → 玩法机制」且默认落于「作品档案」；作品档案精简为作品信息（标题、唯一主角名入口、作者、标签）、封面与推荐配色（仅启用大区能力时显示分大区背景）、开局初始状态（移除重复主角名输入框）、带显式开关 `guardrailEnabled` 的事后质检护栏（复核复用 Jev、精修复用 logic；关闭时不触发 Jev 调用）及「高级叙事与后台规则（可选）」。全局阅读外观 `UiAmbienceSettings` 提供 `useCoverAsBackdrop` 开关（落盘 `data/ui-state.json`），聊天背景解析优先级为「分大区场景背景 > 作品封面（开关开启时） > 全局自定义背景 > 纯色」。玩法机制桌面为左目录右单面板，移动二级编辑统一全屏并隐藏外层工坊栏与 `NavRail`，顶栏固定 `[放弃/返回] [标题] [保存]`，脏态放弃必须确认并还原草稿；`CsvTextInput` 按数组内容同步，禁止因父组件重建等价数组重置输入草稿。

---

## 五、LLM 输出边界与端点参数契约（现行生效）

1. **结构化输出防脆闸门**：所有调用大模型返回的 JSON（深谋导演、场记、卷宗压缩、上帝指令）在进入下游消费前必须经过字段归一化、边界校验与数值范围钳制（`droppedEvents` 须经 `onNotice` 上报，L2 摘要拒绝空/短内容；禁止裸 `as Type` 断言或静默丢弃导致下游写脏库）。
2. **流式思考标签分流与首字校准**：`createStreamingControlTagFilter({ onThinkingDelta })` 区分 `THINKING_BLOCK_TAGS`（`<think>` / `<thinking>` / `<Thoughtchain>` / `<thought>`）与 `SILENT_CONTROL_TAGS`（`<UpdateVariable>` / `<status_update>` 等），保留安全尾缓冲（`tagLen + 4`）跨 chunk 边界实时将思考块分流进 `ThinkingBlock`，静默丢弃控制标签并清洗闭合标签后的前导空行，未闭合思考块不泄漏至正文；`runPass2WriterStream` 以 `thinkingStarted` 单次守卫避免原生推理与标签思考混合触发重复状态，两者并存时以 `\n\n---\n\n` 分隔汇入 `thinkingText`，并以过滤后的首个非空白正文 chunk 校准 `firstTextMs` 与 `thinkingMs`。
3. **主笔与逻辑模型强度边界**：`cfg.writer.effort` 为可选 `low / medium / high / max`，仅 Pass 2 主笔流式调用透传 `output_config.effort`；未设置或显式清除时不发送该字段，保持模型默认行为。`cfg.logic` 下所有调用（导演、场记、卷宗压缩、Copilot、护栏精修、上帝指令）继续统一通过 `effort` / `fastEffort` 控制思考预算，writer effort 不改变 Copilot 同源链路。
4. **后台行动建议固定开启**：Pass 3 始终编译 options 预设、始终要求并归一化 `nextOptions`，不再存在 `retrieval.enableOptions` 开关或关闭分支；前端「灵感」仅可临时折叠建议展示，不影响后台生成。

---

## 六、代码迭代与交接前「契约影响五问」与文档同步门禁

每次修改涉及上下文、记忆、路由、状态投影、导演、写作预设或 WorldPack 的源码前，必须自查：
1. 是否破坏第一节 6 条数学不变量中的任意一条？
2. `Pass 2` 主推演与 `Copilot` 外置大脑这两条同源链路是否同步修改？
3. 在「线性时间线 / 物理回滚 / 覆盖重续 / 物理分叉 / 切档 / 第 0 回切开场白 / 编辑与删改记忆 / `user_edit` 编修 / 护栏精修 / `save_ui_state` CAS / 前端单调合并 / 场记期流控」场景下是否依然自洽无孤儿？
4. 若大模型输出空串、纯思考标签、未闭合思考标签、残缺 JSON、超长字数、未登记地名，或客户端毫秒级中止，是否会写入脏数据或破坏现有时间线？
5. 改动后是否依然保持当前 `SAVE_SCHEMA_VERSION = 8`（以及 `WORLDPACK_SCHEMA_VERSION = 3`、`CANON_SCHEMA_VERSION = 1`、`PRESET_SCHEMA_VERSION = 4`）守卫、`SaveLifecycleService` 唯一收口、全仓零硬编码，且全部 WorldPack 通过 `lint:worldpack`、`test:lifecycle`、`test:rollback` 与 `test:invariants`（T1–T55）？

> **契约同步门禁（架构升级 / 跨会话交接必查）**：每次架构升级、状态/记忆/世界包数据结构演进，或执行跨会话交接更新 `HANDOFF.md` 时，必须同步评估本文件与 [ARCHITECTURE.md](../../ARCHITECTURE.md)、[docs/README.md](../README.md) 是否需要更新，严禁文档滞后或内部自相矛盾。  
> **演进规划指针**：[[已完成]造梦工坊v0.7统一世界引擎与状态记忆演进方案.md](./archive/[已完成]造梦工坊v0.7统一世界引擎与状态记忆演进方案.md)（`v0.7-rev4`；Batch A–D 已合入）；[[已完成]造梦工坊v0.8创作扩展接口与确定性结算演进方案.md](./archive/[已完成]造梦工坊v0.8创作扩展接口与确定性结算演进方案.md)（`v0.8-lite`；Batch 8A / 8C / 8B-lite 已落地并合入）；[[已完成]造梦工坊UI布局与创作工坊信息架构改造方案.md](./archive/[已完成]造梦工坊UI布局与创作工坊信息架构改造方案.md)（`UI-1~UI-3` 全部 `[√]` 验收）；[[已完成]造梦工坊v0.9上下文协议净化、场记流控与三段式写作预设优化方案.md](./archive/[已完成]造梦工坊v0.9上下文协议净化、场记流控与三段式写作预设优化方案.md)（`v0.9 rev3`；Batch 9A–9D 与 9V 已全量落地验收并合入本契约正文）；[[已完成]造梦工坊全站缺陷修复精确方案（创作工坊、正则预设与上下文生命周期）.md](./archive/[已完成]造梦工坊全站缺陷修复精确方案（创作工坊、正则预设与上下文生命周期）.md)（`FIX-1~FIX-5` 全部 `[√]` 验收并合入本契约正文）；[[已完成]造梦工坊世界包工坊减负、隐形上下文补全与交互升级方案.md](./archive/[已完成]造梦工坊世界包工坊减负、隐形上下文补全与交互升级方案.md)（`WP-1~WP-5` 全部 `[√]` 验收并合入本契约正文）；[[已完成]造梦工坊全站前端UI美学、交互减负与系统设置剧情档案重构方案.md](./archive/[已完成]造梦工坊全站前端UI美学、交互减负与系统设置剧情档案重构方案.md)（UX-1–UX-6 全部 `[√]` 与主审 10 项 P1 修复验收并合入本契约正文）；[[已完成]造梦工坊系统设置减负、外观行为快捷面板与模型设置重构方案.md](./archive/[已完成]造梦工坊系统设置减负、外观行为快捷面板与模型设置重构方案.md)（Batch 1–5 全部 `[√]` 验收并合入本契约正文）；[[已完成]造梦工坊创作工坊极简重构与上下文统一词条化方案.md](./archive/[已完成]造梦工坊创作工坊极简重构与上下文统一词条化方案.md)（v0.10 Batch 1–6 及独立主审回归修复已全部落地验收并合入本契约正文）；[[已完成]造梦工坊记忆召回算法与精确检索升维方案.md](./archive/[已完成]造梦工坊记忆召回算法与精确检索升维方案.md)（记忆召回升维 Batch 1–4、T46–T49 与千轮消融验证已全部验收合入并归档）；[[已完成]造梦工坊剧情推进与演绎演进方案.md](./archive/[已完成]造梦工坊剧情推进与演绎演进方案.md)（`v2.0.1` Batch P-1–P-5、T50–T55 与双形态真模型冒烟验证已全部验收合入并归档）。

