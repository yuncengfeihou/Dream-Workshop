# HANDOFF（造梦工坊 · 当前会话交接面板）

> **更新时间**　2026-12-15 ｜ **当前版本**　`DreamForge v0.12.0`（SAVE 8 / WORLDPACK 4 / CANON 1 / PRESET 5）｜ **放行状态**　**v0.12.0 独立复核缺陷全部闭环，复验通过放行**
> **当前主线**　v0.12 施工方案已转 `[已完成]` 并归档：[v0.12 施工方案](./docs/design/archive/[已完成]造梦工坊v0.12缓存诊断、可溯源卷宗与精准历史取证施工方案.md)；[v0.12.0 独立复核与验收报告](./docs/reports/造梦工坊v0.12.0独立复核与验收报告.md) 所列 5 P1（`01–05`）、8 P2（`06–09` + `补-01–补-04`）、6 项顺手收口（`S1–S6`）全部修复并通过复验。
> **工作区**　`main` 保留未提交的 v0.12.0 源码、回归测试与文档变更；`data/`（含 `data/playwright-v012-recheck/` 证据与临时数据）与 `.env` 均被忽略，严禁暂存 `data/`、`.env` 或外层只读参考目录。
> **上次服务核验**　2026-12-15，`pnpm run server:restart` 已以最新构建重启，`http://127.0.0.1:3789/api/health` 返回 HTTP 200、`ok: true`、`engine: "造梦工坊 DreamForge v0.12.0"`（PID 34588）；日志写入 `logs/server-console*.log`。
> **契约与方案同步**　[CONTEXT_AND_WORLDPACK_CONTRACT.md](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md) 已升级至 v0.12.0（新增 §4.8 缓存诊断/卷宗过滤/逃生舱精准点读/Copilot 有界多跳/前端切档隔离契约，T1–T68）；[ARCHITECTURE.md](./ARCHITECTURE.md) 与 [docs/README.md](./docs/README.md) 已同步 v0.12.0 与归档链接；`docs/design/` 一级目录已落盘 [[未开工]v0.13 全站交互打磨施工方案](./docs/design/%5B未开工%5D造梦工坊v0.13全站交互打磨、灵感提示词升维与预设工坊重构施工方案.md) 待第三方 Agent 施工。

---

## 1. v0.12.0 已落地并复验的核心改动

- [√] **缓存诊断与窗口观测**：`src/shared/cache-diff.ts` 加固顶层 XML 解析（跳过反引号代码跨度、仅追踪顶层同名嵌套、顶层自闭合支持）与顶层块增删 Diff 精准定位；预期归档滚动冷区 ≥1024 tok 实报零读归因 `ttl_or_provider`；卷宗块整块移除时 `L0_cold` 仍 `hit`、后续 L1 级联且 token 四项守恒；`TurnInspectContent.tsx` 改为受控 `<details>`（仅桌面端异常断层/异常零读默认展开，健康续写与移动端默认收起）并随快照重置。
- [√] **可溯源 L2 卷宗与逃生舱取证**：`recall-escape-hatch.ts` 新增 `filterQueryableL2Volumes()`（L1 滑窗重叠剔除、`source='user_deleted'` 整卷排除与部分抹除逐行/锚点清洗）与 `[第N回]`/`T{N}` 锚点过滤；`SaveStore.getDeletedTurnIndexes()` 只读查询当前血统已抹回合号；Pass 0 逃生舱与 Copilot `search_volumes` 统一消费过滤结果；长行摘要 480 字双窗口摘录保留命中词与锚点，全局目录固定预留头尾各 6 卷；窄范围 `inspect_turn_range` 首轮已选回合精确点读可提权为无损全文，Jev<0.55 未选回合绝不进入召回/全文。
- [√] **Copilot 有界多跳**：`copilot-deep-probe.ts` 规划器宽容 `done.reason`、值为 null 的可选键与可钳位 `limit`，真正非法 tool/turnIndex 仍拒绝；`read_turn_prose` 先过滤已直读回合并按最多 4 个唯一回合配额读取，radius 重叠不再挤占配额；>6,000 字只保留前段摘录并在观察与提示词显式标注原字数/未含后半段；`copilot-chat.ts` 合并时 Pass 0 更长无损全文优先，`deep_probeRecovered` 仅统计真实新增召回或新升级全文的唯一回合数；`fastRewrite` 空 Key/思考模型时不发 `deep_probing`、不调用规划器、不写 `meta.context.deepProbe*`。
- [√] **前端透视响应式与跨档隔离**：`TurnInspectContent.tsx` 移动端（<640px）外层单一纵向滚动、页签栏 sticky 不透明、完整 Prompt 分段头部两行布局（徽章留在 `min-w-0 flex-1 overflow-hidden` 左列、右侧 token/复制按钮 `shrink-0 whitespace-nowrap`）；`ContextOverviewWorkspace.tsx` 与 `InspectorSettingsWorkspace.tsx` 回合列表绑定来源 `saveId`，切档立即清空旧快照/缓存诊断/错误态，仅当列表归属当前档且选中回合存在时才加载快照；`InspectorSettingsWorkspace.tsx` 仅在服务端确有窗口上限时才附带 `clearContextWindowTokens`。
- [√] **配置边界**：`config.ts` 畸形环境变量 `WRITER_CONTEXT_WINDOW_TOKENS` 仅警告忽略，不锁死 health/settings/PATCH；`system.ts` 将 writer 专属上下文窗口字段校验扩展到 `POST /api/settings/test-models` 草稿通道，非 writer 返回 400；`package.json` 版本升至 `0.12.0`。

## 2. 验证证据

- **V1 离线全量门禁**：`pnpm run verify:all` 退出码 `0`（11/11：`tsc --noEmit`、`lint:worldpack` 0 error、`test:text-llm`、`test:invariants` T1–T68、`test:batch-d`、`test:lifecycle`、`test:rollback`、`test:v2`、`test:phase3`、`test:phase4`、`vite build`）；`pnpm run test:phase4` 独立复跑通过（含 S4 `TurnInspectContent` SSR 断言）；`git diff --check` 退出码 `0`。
- **V2 双端 Chrome 实机**（隔离临时项目 + 源数据 `VACUUM INTO` 热备副本 + CDP，临时项目已清理）：桌面 `1440×900` 异常冷区断层诊断卡默认展开/可收起再展开、第 1 回 `87.2%` 85% 提醒且诊断卡默认收起、第 2 回 `104.3%` 95% 告警与 Diff；移动 `390×844` 外层单一滚动、诊断卡默认收起点击可展开、分段徽章与 token 零交叠、`scrollWidth=390` 无横向溢出；两档切换 0 回合序幕档无错误残留/404，再切回 2 回合档正常；`0` console error / `0` pageerror / `0` HTTP ≥400。证据留存 `data/playwright-v012-recheck/`（ignored）。
- **V2 设置实测**（隔离实例）：UI 清空 writer 窗口上限后 `GET /api/settings` 不再含该字段；`12→24 长窗稳缓存` 保存后 `windowMinTurns/windowBatchSize=12/12`；`test-models` 非 writer 草稿带窗口字段返回 400。
- **V3 隔离真模型抽检**（临时项目副本，源存档零修改）：`smoke-playtest.ts` 通过——Pass 2 698 分片 / 纯正文 1,619 字 / 首字 71,513ms；Pass 3 事件 8 条 / dropped=0 / 选项 5 个。
- **未覆盖项**：未重跑真模型 Copilot 深度考据长流 UI、24 回长档真模型召回（由 T66/T67 确定性夹具覆盖）、历史 `test:lifecycle-live`、实体手机与其他浏览器。工作区原 `pnpm run playtest` 直接执行会因 `data/saves` 遗留测试存档 `save_mxnigrga_299585` 引用的 `_verify_p3_cyber_1797267163583` 世界包缺失而报错（非 v0.12 代码回归）；真模型抽检改在隔离副本清理该孤立副本后完成。

## 3. 待办与后续备忘

- **Git 提交前审阅**：检查 `git status` 与 `git diff`，确认只暂存源码/测试/文档，不暂存 `data/`、`.env` 与临时截图目录；当前 `docs/design/` 一级目录仅常驻契约，v0.12 方案已在 `docs/design/archive/[已完成]...`。
- **产品契约同步状态**：已更新 `CONTEXT_AND_WORLDPACK_CONTRACT.md` §4.8、T1–T68 与归档指针；v0.12 方案已归档 `[已完成]`，待办新方案 `[未开工]造梦工坊v0.13全站交互打磨、灵感提示词升维与预设工坊重构施工方案.md` 已落盘 `docs/design/`（内部子项均标 `[ ]`）。
- **后续可选**：按 `docs/design/[未开工]造梦工坊v0.13...` 启动第三方施工；清理工作区 `data/saves` 中引用缺失测试世界包的孤立测试档（需用户确认，本会话未改动源数据）。
