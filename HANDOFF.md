# HANDOFF（造梦工坊 · 当前会话交接面板）

> **更新时间**　2026-12-20 ｜ **当前版本**　`DreamForge v0.16.0`（SAVE 10 / WORLDPACK 6 / CANON 1 / PRESET 5 / 142 路由）｜ **放行状态**　**HYPNO-LINK 应用插件主审验收、查漏补缺与归档完成（V1 / V2 全部通过）**
> **当前主线**　完成第三方 `plugins/hypno-link/` 主审验收、查漏补缺与 **SillyTavern 原版 UI 视觉与动效全面对齐**（糖果粉白护眼操控台、4 套原版色板皮肤、Canvas 等宽同心环圆心对齐变脸徽章、三段式固定顶底布局、`CHAT_FX` 战报横幅）。
> **工作区**　包含 `plugins/hypno-link/`、专项回归 `scripts/suites/verify-hypno-link.ts`、两处引擎侧修复（`src/server/plugins/plugin-manager.ts`、`src/web/plugins/plugin-runtime.tsx`）与 `scripts/suites/verify-plugins.ts` 防回退断言，以及归档方案与文档同步；`data/` 下既有运行数据与未跟踪的 `data/ui18-desktop-presets.png` 保持原状、未作无关改动。
> **上次服务核验**　2026-12-20，`pnpm run server:restart` 已停止旧进程并拉起最新构建（PID `23144`）；`GET http://127.0.0.1:3789/api/health` 返回 HTTP 200、`engine: "造梦工坊 DreamForge v0.16.0"`。日志位于 `logs/server-console.log`。
> **契约与方案同步**　[CONTEXT_AND_WORLDPACK_CONTRACT.md](./docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md) 第 218 行已同步 `PL-01 ~ PL-25`（插件契约正文与实现 100% 一致）；[docs/README.md](./docs/README.md) 归档计数更新为 `24 份`；方案已 `git mv` 归档至 [docs/design/archive/[已完成]HYPNO-LINK应用插件移植施工方案.md](./docs/design/archive/%5B已完成%5DHYPNO-LINK应用插件移植施工方案.md)，`docs/design/` 一级目录仅保留常驻核心契约。

---

## 1. 本轮交付清单：HYPNO-LINK 主审验收与查漏补缺

- [√] **引擎侧越界修改裁决与收敛**：保留第三方修复的两处真实引擎 Bug（`src/web/plugins/plugin-runtime.tsx` `setRenderer(() => ...)` 函数式包装、`src/server/plugins/plugin-manager.ts` `404/504` 错误状态透传）；将 `plugin-manager.ts:1237` 过宽的 `/not found/i` 收敛为仅匹配 `saves.*` / `worldpacks.*` 的 `^(?:Save|WorldPack)\s+not found/i`，并在 `PL-24` / `PL-25` 补齐防回退断言（确认 LLM 报 `Model ... not found` 仍保持 HTTP 502）。
- [√] **规则内核与服务端整理（`shared/rules.mjs` / `server.mjs`）**：修复 `ignoreMode: 'expose'` 在 `rollCastResult` / `applySuccess` 下的 `spellDisplay` 命名（「定向暴露」）；修复启用规则为 0 时 `buildSuggestionsPrompt` 仍输出空标题的问题（改为返回 `null` 并 `remove` `03_suggestions`）；合并 `server.mjs` 重复导入。
- [√] **前端视图修复（`client/ui-render.mjs`）**：补齐快捷浮层 `data-action="quick-arm"`（修复 8 按钮全死）；移除生效药丸 `×` 与多人目标移除按钮的双重事件绑定（统一走委托）；新增「取消挂起」按钮；目标冻结时切换 `解除时停`；`target === 'user'` 禁用多人编辑控件；`.hl-pill button` 触控高度提升至 `32×32`；增加 `input` 事件实时响应且不因 `busy/streaming/aftermathPending` 禁用文本输入框防失焦；`add-target`/`add-rule` 仅在校验返回 `true` 时清空输入；回合尾战报条接入当前皮肤 `--hl-*` 变量。
- [√] **前端控制器修复（`client.mjs`）**：切档 `loadPrefsFromKv` 末尾重载目标皮肤；仅在 `lastStateSig === ''` 时采用 `kv.targetDir` 避免覆写已落盘 `01_state.target`；为全部跨存档异步动作补齐 `opSaveId` 守卫并在 `resetSaveScoped()` 重置 `busy`；新增 `clearStaged` 动作与 `selectedTargetFrozen`；`buildCastInput` 透传 `ignoreMode`；`turn_footer` 注册进 `mountedFooters` 随 `chatBanner` / 皮肤 / 槽位变化实时刷新；`scheduleSettingsReload` 仅在世界观变化或刚开启随世界观换肤时联动换肤并补一次 800ms 兜底检查；拖动滑块时 `persist=false` 防高频写 KV。
- [√] **UI 视觉对齐 SillyTavern 原版（零引擎改动）**：更新 `shared/catalog.mjs` 与 4 套纯 JSON 皮肤（现代糖果粉白 / 古代宣纸青玉镜 / 西幻鎏金羊皮怀表 / 未来深海松石终端）；升级 `client/audio-canvas.mjs` 实现等宽交替同心环与三大主题动效并支持动态圆心对齐；重构 `client/ui-render.mjs` 为三段式固定顶底布局（`:host / .hl-shell-wrap / .hl-shell` 锁高 `100%`、滚动收口 `.hl-stage`）、漫画粗描边标题、4 态变脸/爱心 SVG 徽章、4×2 彩色术式网格、iOS 拨动开关与 `CHAT_FX` 战报横幅；`client.mjs` 接入 `pureMode`、`medallionStyle`、`lastOutcome`、`latestHeartTurnHint`；双端目检已通过（桌面 `1440×900` 滚动 `.hl-stage` 顶底栏纹丝不动，移动 `390×844` `final_step_65.png` 顶/中/底同屏零溢出且同心环正中辐射）。
- [√] **专项回归扩展（`scripts/suites/verify-hypno-link.ts`）**：保留 R1-A~D 并补强 `expose` / 空建议断言，新增 R1-E（轻量 DOM stub 实跑 `ui-render.mjs` + `client.mjs`）与 R1-F（`host_process` 子进程模式冒烟）。

## 2. 验证证据

- **V1 离线全量门禁**　`pnpm run plugin:check plugins/hypno-link`、`pnpm run test:hypno-link`（R1-A ~ R1-F）、`pnpm run verify:all`（`tsc --noEmit`、`lint:worldpack`、`test:text-llm`、`test:invariants` T1–T87、`test:batch-d`、`test:lifecycle`、`test:rollback`、`test:v2`、`test:plugins` PL-01–PL-25、`test:phase3`、`test:phase4`、`vite build`）全部退出码 `0`。
- **V2 隔离环境双端浏览器目检**　`host_process` + 本地 Mock LLM + 临时隔离目录（`http://127.0.0.1:3799`，零真实存档写入，已终止清理）：
  - **桌面 `1440×900`**：悬浮球/Esc/四页签零横向溢出、读条取消与快进、`arm` 挂起与「取消挂起」同步、`催眠` 快捷浮层快选挂起、连续两轮 `now` 直出（输入框不失焦不跳顶 + 按钮切换 `解除时停`）、透视镜 L2 注入且 L0/L1 零污染、连续解除无 409 无重复日志、4 套皮肤与切档 KV 恢复、`?safeMode=1` 紧急跳过全部通过；零 JS 控制台错误。
  - **移动 `390×844`**：Bottom Sheet 四页签零横向溢出、全部按钮 `height >= 32px`（`minBtnHeight: 34px`），已截图复核。
  - **说明（第 9 项「删除心声」）**：点击 `删除心声` 实际已干净删除第 2 回心声附件并移除第 2 回战报条，随后 `sortHearts()` 将第 1 回同文 Mock 心声顶为最新心声（截图 `final_step_49.png` 已核实）。

## 3. 已知非阻断 UX 备忘与未覆盖项

- **宿主侧后续可打磨项（非本插件缺陷，未越界改动）**：① 移动端及收起侧栏时悬浮球略遮挡右下角发送按钮；② `?safeMode=1` 固定顶部横幅覆盖顶栏存档下拉框；③ `取消挂起` 按安全策略保留已预填的输入框文本（`overwriteText: false`）。
- **插件侧可选微调**：`实况` 页心声卡片后续可附带所属回合号，避免多回合内容相似时用户误判删除结果。
- **未覆盖边界**：本轮回归与 V2 目检均使用隔离夹具与 Mock LLM，未执行真实收费 LLM 的潜意识心声端到端调用；`data/ui18-desktop-presets.png` 为既有未跟踪文件，保持不动。
