# DreamForge 应用插件目录（`plugins/`）

本目录存放**应用插件源码目录**与**开发者类型真源**。插件源码目录默认位于仓库/应用根目录的 `plugins/<pluginId>/`（引擎启动时自动扫描）。插件运行期私密配置与键值数据保存在 `data/plugins/<pluginId>/`（`data/plugins/` 已被 `.gitignore` 忽略，不随仓库提交）。此处的 `dreamforge-plugin.d.ts` 与 `README.md` 受 Git 跟踪，供开发者参考与静态类型提示。

## 目录规范

```text
plugins/
├── dreamforge-plugin.d.ts        # 唯一类型真源（Manifest / Server SDK / Client SDK / 事件 / 附件）
├── README.md                     # 本说明
└── <pluginId>/                   # 每个插件一个目录（插件源码；运行期数据在 data/plugins/<pluginId>/）
    ├── manifest.json             # 必须；id === 目录名（严格小写、区分大小写全等）
    ├── server.mjs                # 可选；导出 activate(df) / deactivate(df)
    ├── client.mjs                # 可选；导出 activate(df) / deactivate(df)，自动回传清理函数
    └── assets/...                # 可选；client-asset 相对资源
```

- `pluginId` 必须匹配 `^[a-z0-9][a-z0-9_-]{1,47}$`。
- 纯 `manifest.json + server.mjs` 插件无需前端代码即可工作。
- `manifest.json` 设置项支持 6 类控件：`string` / `textarea` / `password` / `number` / `boolean` / `select`。
- 敏感配置（如 `password` 字段）写入服务端 `data/plugins/<id>/settings.json`，接口只回传掩码与 `hasSecret`；不要写入 `manifest.json` 或源码。

## 快速开始

1. 在 `plugins/hello-plugin/` 创建 `manifest.json`：

   ```json
   {
     "id": "hello-plugin",
     "name": "你好插件",
     "version": "1.0.0",
     "serverEntry": "server.mjs",
     "clientEntry": "client.mjs",
     "ui": {
       "turnActions": [{ "id": "hello", "label": "打个招呼", "actionName": "hello" }]
     }
   }
   ```

2. 创建 `server.mjs`：

   ```js
   /** @typedef {import('../dreamforge-plugin.js').DreamForgeServerSdk} ServerSdk */
   /** @param {ServerSdk} df */
   export async function activate(df) {
     df.actions.register('hello', async (args) => ({ ok: true, echo: args ?? null }));
     df.events.on('turn.committed', (ev) => df.log.info('turn committed', ev.turnId));
   }
   ```

3. 创建 `client.mjs`：

   ```js
   /** @param {import('../dreamforge-plugin.js').DreamForgeClientSdk} df */
   export function activate(df) {
     return df.ui.registerTurnFooterRenderer('hello_footer', (shadowRoot) => {
       const btn = document.createElement('button');
       btn.textContent = '填入草稿';
       btn.onclick = () => df.fillInput('你好，世界');
       shadowRoot.appendChild(btn);
       return () => btn.remove();
     });
   }
   ```

4. 启动/重启服务后进入「系统设置 → 插件扩展」重新扫描并启用；也可使用 `pnpm run plugin:check <插件目录>` 做静态检查。

## 关键约束

- **状态只走引擎事务**：回合内通过 `df.stageTurnPayload({ pluginStateOps })` 或 `df.submitAction({ pluginStateOps })` 参与本回事务 A；回合间通过 `df.turn.applyHeadStateOps`（服务端）或 `df.state.applyHeadOps`（前端）提交，成功后广播 `plugin.state_updated` 并自动刷新快照；`prose_done` 同步推送权威 `pluginStates`。
- **前后端对称读写**：服务端提供 `df.saves.{getTurn, getPluginStates, getAttachments, kv}` 与 `df.turn.deleteAttachment`；前端提供 `df.subscribeSnapshot`、`df.state.*`、`df.settings.*`、`df.attachments.*`、`df.getStagedPayload` / `df.clearStagedPayload`、`df.assetUrl` / `df.mediaUrl`、`df.ui.{open,close,toggle}FloatingPanel`，持久化槽位支持 `{ update(ctx), unmount() }` 原地更新句柄。
- **附件写入强制 `taskToken`**：`df.tasks.createToken({ saveId, turnId, slotKey, invalidationPolicy })` 后传给 `df.turn.attach`；同 `slotKey` 新令牌会使旧令牌失效（慢任务被 `STALE_TASK_TOKEN` 拒绝）。
- **前端沙盒 HTML 严格只读**：`df.ui.renderSandboxedHtml` 只允许 `allow-scripts`，不含 `allow-same-origin`，不挂载写入桥。
- **安全模式**：浏览器访问 `/?safeMode=1` 会跳过全部应用插件前端脚本加载，便于前往设置页禁用故障插件。
- **运行模式**：环境变量 `DF_PLUGIN_RUNTIME_MODE=host_process | in_process`（默认 `host_process`；0 个启用服务端插件时不启动子进程；Android/Termux 低内存环境可切 `in_process`）。
- **禁止事项**：不得直接访问 SQLite、浏览器业务存储、宿主 `child_process`/`eval`；不得在事件回调里回滚或伪造历史；不得硬编码密钥。

完整开发与生命周期说明见 `docs/guides/extensions/应用插件开发指南.md`。
