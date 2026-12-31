---
name: dreamforge-extensions
description: >-
  Guides extension architecture selection and implementation for DreamForge (浮生绘 / Fusheng):
  native declarative mechanics vs sandboxed uiExtensions widgets (DreamForgeUI SDK)
  vs full-stack application plugins. Use when asked to build custom UI panels, widgets,
  or plugins, or to scaffold, check, and reload plugins via df CLI or MCP.
---

# DreamForge 扩展与插件开发技能（dreamforge-extensions）

本技能帮助你为浮生绘选择最轻的扩展路径并安全落地实现。

> **权威参考文档**：
> - 沙盒微件：[自定义UI面板SDK开发指南.md](../../../docs/guides/extensions/自定义UI面板SDK开发指南.md)
> - 全栈应用插件：[应用插件开发指南.md](../../../docs/guides/extensions/应用插件开发指南.md) 与 [plugins/dreamforge-plugin.d.ts](../../../plugins/dreamforge-plugin.d.ts)

---

## 一、三层选型决策（按成本从低到高）

1. **原生声明式配置（解决 90% 需求）**：只要是属性条、背包/笔记、势力面板、条件触发、多结局或扣费技能，优先用 `meters / characterMetrics / factionMetrics / customModules / worldEntities / storyDirectives / explicitSkills`，零代码且天然跟随线性时间线回滚。
2. **作品内沙盒微件（`WorldPackMeta.uiExtensions`）**：仅服务于某一部作品、纯前端 HTML/CSS/JS 足够（如骰子盘、定制交易面板、通讯气泡）。挂载于 `sidebar_tab` / `action_popover` / `inline_widget`，通过 `window.DreamForgeUI` 读写受校验事件：
   - 回合间即时写：`emitStateEvents`（落 `layer = 2`）；
   - 绑定下一回合：`stageTurnPayload` 或 `submitAction`（落 `layer = 0`）。
3. **跨作品全栈应用插件（`plugins/<pluginId>/`）**：需要服务端逻辑、异步生成媒体/附件、或跨作品复用（如生图、TTS、BGM、外置工作流）。包含 `manifest.json` + 可选 `server.mjs` / `client.mjs` / `assets/`。

---

## 二、不可违背的安全与存储红线

- **零直连 SQLite / 零浏览器业务存储**：插件严禁使用 `node:sqlite` / `better-sqlite3` / `localStorage` / `sessionStorage` / `indexedDB` / `child_process` / `eval` / `new Function`。
- **状态与附件边界**：
  - 随时间线演进的插件剧情状态仅走 `plugin_turn_states`（回合内 `pluginStateOps` 或回合间 `applyHeadStateOps`），只入 L2 热区。
  - 异步附件写入 `df.turn.attach` **必须** 先经 `df.tasks.createToken({ saveId, turnId, slotKey, invalidationPolicy })` 获取令牌。
  - 非剧情存档级偏好（如音色选择）才允许存 `plugin_save_kv`。
- **沙盒 iframe**：只允许 `sandbox="allow-scripts"`，**严禁 `allow-same-origin`** 或宿主写入桥。
- **ID 规范**：`pluginId` 匹配 `^[a-z0-9][a-z0-9_-]{1,47}$`，严格小写且与目录名大小写全等。

---

## 三、应用插件标准开发与验收流

```bash
# 1. 生成最小合规插件脚手架（支持 fullstack / server-only / client-only）
pnpm run df -- plugin scaffold my-plugin --name "示例插件" --mode fullstack

# 2. 按需求编辑 plugins/my-plugin/{manifest.json,server.mjs,client.mjs}

# 3. 静态合规检查（manifest、路径安全、node --check、禁区扫描）
pnpm run df -- plugin check plugins/my-plugin
# 或直接使用内置命令：pnpm run plugin:check plugins/my-plugin

# 4. 让运行中的服务重新扫描 / 启用 / 重载
pnpm run df -- plugin rescan
pnpm run df -- plugin enable my-plugin
pnpm run df -- plugin reload my-plugin
```

若通过 MCP 接入，使用：`df_plugin_dev`（`scaffold / check`）与 `df_plugin_manage`（`list / rescan / enable / disable / reload`）。若改动了插件系统核心行为或需要端到端验证，额外运行 `pnpm run test:plugins`。
