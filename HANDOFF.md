# HANDOFF（造梦工坊 · 当前会话交接面板）

> **更新时间**：2026-12-24 11:00 ｜ **当前版本**：`DreamForge v0.16.0`（SAVE 10 / WORLDPACK 6 / CANON 1 / PRESET 5 / 144 路由）｜ **同步状态**：本地源码/测试/文档/契约已改并通过 `pnpm run verify:all` 与 6 回合隔离真模型复测；本地服务已 `pnpm run server:restart`（PID 14140，`/api/health` HTTP 200）；**Git 未提交（待用户手动提交）**；真实 `data/` 与外层只读目录未改动。
> **激活阶段**：原创方法论、叙事基线实测与 4 项引擎缺陷修复已收口，下一会话正式进入**《修仙：圣宗仙子是我小号》WorldPack 与专属预设创作**。
> **契约与方案同步**：`CONTEXT_AND_WORLDPACK_CONTRACT.md` **已同步**（§3.6 截断诊断与单次重试/`currentFocus` 清空/跨区对齐、§3.7 `breathe` 去火花与失效 `pendingCue` 清理、§6 Q5 `T1–T90`）；`docs/design/` 仅留 `CONTEXT_AND_WORLDPACK_CONTRACT.md`，**无活跃 `[未开工]` / `[正在进行]` 方案**。

## 1. 立即执行清单（Next Action）
- [ ] **读原著与确定长线骨架**：只读读取 `../参考资料/创作素材/小说原著/修仙：圣宗仙子是我小号`（56 章，仅提炼设定、人物、势力与文风，**绝不照搬原著剧情**）。
- [ ] **设计并编写原生 WorldPack JSON v5（非原著线）**：按已拍板设定构建——关闭 `referenceTimeline`（纯走设定/关系/局势/自研推进）、采用原著命名、核心机制为 **`「一魂双体 · 单焦点随时切身」`**（用现有原生 `customModules` `kv_map` + `epistemicFacts` 实现，无需改引擎；如后续想要一键切身按钮再加轻量 `action_popover` 微件）。
- [ ] **蒸馏文风并编写专属写作预设（Preset v5）**：在 `dreamforge-native` 通用预设基础上派生专属预设，兼顾前期「轻松稳健修仙 + 错位轻喜剧」质感与中后期剧情/情感互动空间（并可补一条规则防偶发英文自检句漏出正文）。
- [ ] **走通离线校验与 0 费试演闭环**：启用 `dreamforge-worldpack` 与 `dreamforge-preset-rules` 技能，用 `pnpm run df -- wp validate / import / lint / simulate` 完成导入、23 项体检 0 error 与 0 费规则试演。
- **待用户拍板（仅开工前确认）**：
  - 开局时间点与切入场景（例如：初获双体/刚入宗门初期 vs 已有小号身份日常期）；
  - 前期之外打算预埋几条中长期势力格局或核心感情/冲突弧线（建议采用《原创设定集创作方法论与范式指南》的混合模式：少量硬骨架 + 局势/人物驱动留白）。

## 2. 本轮关键决策、避坑与环境真相（Decisions & Gotchas）
- **方法论与架构定稿（无需再改引擎架构）**：经多轮对齐，明确沿用 `v0.16.0` 统一微内核，**不拆三套互斥模式、不加 `WorldAgenda` 时钟或后台世界模拟器**；原创设定集统一遵循「三类路线（剧情驱动/局势驱动/角色驱动）+ 五个独立维度 + 四类确定性」。
- **本轮落地的 4 项通用引擎修复（零 Schema / 零路由变更）**：
  1. **过期 `pendingCue` 清理**：`pass3BundledCueProvider.parse` 与 `state-projector.ts` 在 `pace="breathe"` 时剥离/清除 `spark`；闭环 `spotlightLoopIds`（或标题匹配 `open_loop` 火花）、`daysDelta>=5`/阶段切换、引用角色死亡均确定性清空旧 `pendingCue`；`story-director.ts` 增设防御性清洗（保留本回新 cue 于 `autoBreathe` 正常顺延）。
  2. **`protagonist.currentFocus` 刷新与清空**：Pass 3 快照补齐主角状态/身份/指标/当前焦点，`sanitizeRawDomainEvent` 与 `state-projector.ts` 支持 `PROTAGONIST_UPDATED.currentFocus: ""` 显式清空。
  3. **多区跨区一致性**：开启 `regions` 时 Pass 3 快照透出已注册规范大区与人物大区，严禁把留守旁观者批量搬家；漏发 `CLOCK_ADVANCED` 且 `floorMemory.locations` 末尾与所有有位移在场角色大区完全一致时确定性前插补齐（温和收紧单回无谓拆碎 `openLoops`）。
  4. **Pass 3 JSON 截断容错**：`callTextLlmJson` 透出 `stopReason` 并在解析失败时附加 `[stopReason=..., chars=...]`；`runChroniclerAndOptions` 对 JSON 解析/截断异常最多执行 1 次保持 `system` 前缀不变的紧凑重试（中止/过期/`HTTP 4xx`/超时/拒答绝不重试）。
- **验证证据（全部 exit 0）**：`pnpm run verify:all`（含 `tsc`、`lint:worldpack`、`verify-text-llm`、`verify-invariants` **`T1–T90`**、`verify-batch-d`、`verify-lifecycle-hardening`、`verify-timeline-rollback`、`verify-memory-v2`、`verify-plugins`、`verify-phase3`、`verify-phase4`、`vite build`）；6 回合隔离真模型复测（`locustlane` T1→B-T2→B1-T3 与 `saltferry` T1→A-T2→A-T3，全 `fm=ai / dropped=0 / notices=0`；`B1-T3` 主动清空 `currentFocus`、`A-T2` 仅移动同行者且老冯留守码头）；`git diff --check` exit 0。
- **创作与工具链备忘**：Coding Agent 内优先走 `Skills + pnpm run df` CLI；`GET /api/worldpacks` 返回键名为 `worldpacks`（小写 `p`）；`POST /api/worldpacks/:id/simulate` 区域覆写键为 `overrides.currentRegion`。基线观察到的 2 项次要现象（1/24 回英文自检句漏出、偶发 Jev 网络抖动 1–5ms 自动降级 FTS）无需改引擎。

## 3. 关键文件锚点（File Pointers）
- `docs/guides/原创设定集创作方法论与范式指南.md` — 原创/非原著线创作总纲（三类路线、五层世界、正反例与跑偏归因）
- `docs/reports/v0.16.0原创三范式叙事基线实测报告.md` — 3 张原创微型卡 24 回合基线实测证据与四层归因
- `docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md` — 引擎 6 条数学不变量与契约 SSOT（已含本批 4 项修复与 T1–T90）
- `docs/guides/创作工坊资产Schema与开发规范.md` — WorldPack JSON v5 / Preset v5 / 23 项 Linter / CLI 与 MCP 规范
- `.agents/skills/dreamforge-worldpack/SKILL.md` / `dreamforge-preset-rules/SKILL.md` — 世界包与七槽写作预设专项技能
- `src/server/engine/context/story-director.ts`、`state-projector.ts`、`pass3-aftermath.ts`、`src/server/llm/text-llm.ts` — 本轮 4 项修复落点
- `scripts/suites/verify-invariants.ts`（T90）、`scripts/suites/verify-text-llm.ts` — 本轮新增回归断言
- `../参考资料/创作素材/小说原著/修仙：圣宗仙子是我小号` — 外部只读小说素材目录（严禁修改或提交入仓）

## 4. 里程碑压缩表（Done Summary）
| 阶段 | 交付物 | 状态 |
| :--- | :--- | :--- |
| v0.16.0 插件与全站缺陷修复 | 应用插件宿主、`hypno-link` 移植、Batch 1–6 缺陷修复与术语统一归档 | ✅ |
| 全仓工程化加固与局域网鉴权 | 日志死锁修复、`HttpOnly` Cookie 鉴权、Zod/500 脱敏、`constant` 移除、144 路由收口（`6d34e23`） | ✅ |
| 产品书、资产规范与创作工具链 | 产品手册、Schema 规范、4 个创作 Skills、`df` CLI、16 工具 MCP、`test:studio-tools`（`23e8836`） | ✅ |
| 原创方法论、基线实测与四项修复 | 《原创方法论指南》v2、24 回合叙事基线报告、4 项通用引擎修复 + T90 + 6 回合真模型复测 + 服务重启（待手动 Git 提交） | ✅ |

## 5. 新会话一键启动口令
> `接手会话：按 HANDOFF.md 开始创作《修仙：圣宗仙子是我小号》非原著线 WorldPack 与专属写作预设，先向我确认开局切入点和中长期弧线数量`
