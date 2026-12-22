# HANDOFF（造梦工坊 · 当前会话交接面板）

> **更新时间**　2026-12-22 ｜ **当前版本**　`DreamForge v0.16.0`（SAVE 10 / WORLDPACK 6 / CANON 1 / PRESET 5 / 144 路由）｜ **放行状态**　**《全仓工程化加固、局域网鉴权闭环与冗余清理施工方案》已通过主审验收（含 V2 隔离双端实机核验）并于 2026-12-22 归档；当前无活跃施工方案**
> **当前主线**　《全仓工程化加固、局域网鉴权闭环与冗余清理施工方案》Batch 1–6、R1、V1–V3 已全部完成并归档；下一步等待用户提出新需求。
> **最近服务核验**　2026-12-22 14:53，`pnpm run server:restart` 已重启最新构建并核验 `GET http://127.0.0.1:3789/api/health` 返回 HTTP 200、`engine: "造梦工坊 DreamForge v0.16.0"`。
> **契约与方案同步**　`CONTEXT_AND_WORLDPACK_CONTRACT.md` 已同步 144 路由构成、方案 A 无状态 `HttpOnly` Cookie 鉴权、`GET /api/presets` 同步时机、`constant` 移除、`OPEN_LOOP_UPSERTED` 局部更新与 `T1–T89`；`docs/README.md` 与 `README.md` 已同步 144 路由、`T1–T89`、`PL-01 ~ PL-25` 及 `DF_ACCESS_TOKEN` 说明；本方案已归档为 `docs/design/archive/[已完成]全仓工程化加固、局域网鉴权闭环与冗余清理施工方案.md`，`docs/design/` 内不再有 `[正在进行]`/`[未开工]` 方案。
> **工作区说明**　Batch 1–6 源码/脚本/文档改动已纳入本次 Git 交付提交；`plugins/hypno-link/`、真实存档 `data/saves/*.sqlite`、真实世界包与 `.env` 均未改动。

---

## 1. 本轮交付摘要（全仓工程化加固方案）

- **Batch 1｜日志死锁与局域网鉴权闭环**：`src/web/logger.ts` 常规 `flush()` 移除 `keepalive`，按 UTF-8 ≤48KB 装批、单条超大截断、413 减半重试、401 暂停并在 `df:auth-unlocked` 后恢复；新增 `src/server/routes/auth.ts`（HMAC-SHA256 无状态 Cookie + Bearer 双通道、单 IP 连续失败 10 次冷却 60s、HTTP 下 Cookie 不强制 `Secure`）；新增 `src/web/components/AuthGate.tsx` 包裹 `App`，`api.ts`/`uiState.ts`/`LogsPanel.tsx` 收到 401 统一广播 `df:auth-required`；设置页仅在 `authRequired` 时显示「锁定此设备」。
- **Batch 2｜校验、错误脱敏与语义收口**：新增 `src/server/routes/http-utils.ts` 收口 9 处裸 `req.json()`；`onError` 未知异常返回 500 + `requestId` 且不泄堆栈；补全 open-loops/memories/promote-entity/saves/settings 写接口 Zod 校验；修复 `OPEN_LOOP_UPSERTED` 局部更新保留原 `kind/status`；`POST /api/saves` 缺失预设 404、`GET /api/saves/:id` 返回 `resolvedPresetId`/`presetFallback`；统一事件/预设/开场白 404 与 `DELETE` 的 `deleted` 字段。
- **Batch 3｜单一真源与热路径**：全仓移除 `WorldPackEntity.constant`（SQLite v6 表结构不动，`constant` 列单向镜像 `activationPolicy === 'always'`）；`GET /api/saves` 返回 `unreadableSaves`；`GET /api/presets` 去除写盘副作用（启动一次性同步专属预设名）；`entity-gate.ts` 合并重复触发求值并复用 canonicalizer；移除 `searchProse` 失效 `scope` 入参。
- **Batch 4｜冗余路由、死代码与安全头**：删除 `GET/PATCH /api/settings/retrieval` 与 `PUT /api/worldpacks/:id/meta` 3 条冗余路由；清理 9 个前端未用包装与 `tsc --noUnusedLocals` 死代码至 0 error；插件 `client-asset` 补 `isEnabled` 校验（409 `PLUGIN_DISABLED`）与 `nosniff`/`content-security-policy: sandbox`；媒体响应补 `nosniff` 与危险扩展名 `attachment`/沙盒隔离；统一剧情档案回合数为 `activeSave.totalTurns`；`App.tsx` 注册 `beforeunload` 拦截 Studio/设置未保存修改。
- **Batch 5｜按需拆包**：`StudioWorkspace`、`MemoryDagWorkspace`、`InspectorSettingsWorkspace` 改为 `React.lazy` + `<Suspense>`；主包 `index-*.js` 约 1.00 MB（较基线 1,705.77 kB 降约 42.6%），异步 chunk 分别约 561 KB / 58 KB / 90 KB。
- **Batch 6｜回归与文档**：`verify-phase3.ts` 更新 `EXPECTED_API_ROUTES`（144 条）并补鉴权/校验/404/500 脱敏断言；`verify-invariants.ts` 新增 `T89`；`verify-plugins.ts` 扩展安全头与 409 断言；契约、`README.md`、`docs/README.md` 已同步。

## 2. 验证证据

- **V1 离线全量门禁（全部 exit 0）**：`pnpm exec tsc --noEmit --noUnusedLocals`（0 error）、`pnpm run verify:all`（含 `test:invariants` T1–T89、`test:plugins` PL-01–PL-25、`test:phase3`、`test:phase4`、`vite build`）、`pnpm run test:hypno-link`、`pnpm run plugin:check plugins/hypno-link`。
- **V2 隔离双端浏览器实机核验（仓库外临时副本，真实数据未触碰）**：
  - 无口令实例：首屏仅加载主包，切工坊/剧情档案/设置才按需加载对应异步 chunk；剧情档案「共 0 回」与存档 `turnCount=0` 一致；设置/工坊未保存修改均触发 `beforeunload`（真实导航弹出确认框）；151 条约 261KB 日志积压（含 80KB 单条）约 4.5s 排空为 0，服务端收到全部 151 条；日志面板可见前端上报。
  - 带口令实例：桌面 1440×900 表单精确居中且无横向溢出；移动端 390×844 居中无溢出；未解锁前仅请求 `/api/auth/session`；错口令提示且输入聚焦；解锁后 `document.cookie` 为空（`HttpOnly`）、SSE/插件/图片/导出/日志全部 200；刷新保持会话；点「锁定此设备（退出登录）」立即退回解锁页且业务接口 401。
  - 备注：浏览器控制台每页加载出现一条名为 `stop` 的环境噪声 error，源码无对应调用，不影响功能。
- **V3 交付**：主审验收通过；`pnpm run server:restart` 后 `/api/health` 200（2026-12-22 14:53，v0.16.0）；方案已 `git mv` 为 `[已完成]` 并迁入 `docs/design/archive/`。

## 3. 后续待办

- 当前无活跃方案与未完成批次。
- 全部改动已提交 Git；推送后以 `git status -sb` 显示的 `main...origin/main` 同步状态为准。
- 未覆盖边界：本轮未在真实收费 LLM 上做在线端到端推演；真实存档、世界包与插件目录未改动。
