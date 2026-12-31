# 造梦工坊（DreamForge）自定义 UI 面板 SDK 开发指南

> **适用版本**：`DreamForge v1.0.0`（`DREAMFORGE_WIDGET_SDK_VERSION = "1.0.0"`，协议 `dreamforge-widget-v1`）
> **创作体系入口**：作品设计总流程见 [造梦工坊设定集创作总纲与标准流程.md](../creation/造梦工坊设定集创作总纲与标准流程.md)；字段与契约见 [创作工坊资产Schema与开发规范.md](../creation/创作工坊资产Schema与开发规范.md)。
> **定位**：造梦工坊内核保持 100% 通用与干净，不内置任何具体玩法前端模板（如骰子、战斗、背包、商店、小地图等）。创作者（或辅助 AI）可使用本指南，通过标准 HTML / CSS / JS 编写任意自定义沙盒面板（`WorldPackMeta.uiExtensions`），实现**安全读写世界状态、向本回合绑定上下文/徽章/状态事件、或一键发起行动**。

---

## 一、挂载槽位（`UiExtensionSlot`）

| `slot` | 显示位置 | 典型用途 | 默认最小高度 |
| :--- | :--- | :--- | :---: |
| `'sidebar_tab'` | 右侧实时沙盘抽屉独立页签 | 角色属性页、势力版图、常驻数据仪表盘、长驻系统面板 | `420px` |
| `'action_popover'` | 底部输入栏（`ActionDock`）紧凑入口弹出的浮层（桌面最多直出 2 钮，超出或移动端折入下拉；首次打开懒挂载、关闭时 CSS 保活、切存档卸载重置） | 骰子检定面板、快捷道具栏、交易/商店/装备切换器、技能/战备面板 | `220px` |
| `'inline_widget'` | 正文流中匹配自定义标签 `<matchTag ...>...</matchTag>` 的内嵌卡片 | 手机通讯录/短信气泡、系统日志卡片、密信/电报/报告单 | `168px` |

> **未配置零干扰**：世界包若未配置任何 `action_popover` 微件，底部输入栏不会出现任何多余按钮。

---

## 二、安全隔离与主题变量

1. **物理沙盒隔离**：所有微件运行于 `<iframe sandbox="allow-scripts">`（无 `allow-same-origin`），并注入严格 CSP（`default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: https:; font-src data: https:; connect-src 'none'`）。微件无法访问宿主 DOM、Cookie、`localStorage` 或直接发起 `fetch`。
2. **数据持久化唯一正途**：跨回合常驻数据请写入世界包声明的 `CustomModuleDef`（自定义模块）或动态 `WorldEntity`；需要进入主笔 L2 热区的模块将 `showInPrompt` 设为 `true`，仅作面板数据舱的模块将 `showInPrompt` 设为 `false`，100% 持久化于本地服务端 SQLite。
3. **宿主 CSS 主题变量自动同步**：宿主会向 `:root` 注入当前主题的全部变量并在切换皮肤/明暗模式时实时热更新，推荐使用：
   - 背景：`--bg-app`、`--bg-page`、`--bg-panel`、`--bg-elevated`、`--bg-hover`
   - 文字：`--text-main`、`--text-secondary`、`--text-muted`
   - 边框：`--border-subtle`、`--border-strong`
   - 强调色：`--accent-primary`、`--accent-primary-soft`、`--accent-primary-contrast`、`--accent-secondary`、`--accent-secondary-soft`、`--accent-danger`、`--accent-danger-soft`
   - 字体：`--font-sans`、`--font-serif`、`--font-mono`
4. **自动高度同步**：SDK 内置 `ResizeObserver` + `MutationObserver` 自动上报高度；`action_popover` 从隐藏切回显示时宿主会自动推送 `df:visibility_shown` 触发强制重测。你也可在异步渲染后手动调用 `DreamForgeUI.reportHeight()`。

---

## 三、`window.DreamForgeUI` 完整接口参考

所有异步方法均返回 `Promise`，单次请求宿主超时时间为 10 秒。

### 1. 只读状态与订阅

```ts
// 获取当前最新快照（深拷贝）
const snap: DreamForgeWidgetSnapshot = window.DreamForgeUI.getSnapshot();

// 订阅快照变更（返回取消订阅函数）
const unsubscribe = window.DreamForgeUI.onStateChange((snap) => {
  render(snap);
});

// 主动通知宿主重新测量高度
window.DreamForgeUI.reportHeight();
```

#### `DreamForgeWidgetSnapshot` 关键字段

```ts
interface DreamForgeWidgetSnapshot {
  version: string;                  // "1.0.0"
  saveId: string;
  saveTitle: string;
  headTurnId: string;
  turnIndex: number;
  streaming: boolean;               // 是否正在推演正文
  aftermathPending: boolean;        // 后台 Pass 3 场记是否正在结算上一回合
  resyncing: boolean;               // 是否正在重同步场记
  activeModuleIds: string[];        // 当前满足 activeWhen 的自定义模块 ID 列表
  stagedExtensionIds: string[];     // 当前已在输入栏暂存载荷的微件 ID 列表
  directiveEvaluations: Array<{     // 仅含元状态，绝不含未触发指令正文（防剧透）
    id: string;
    title: string;
    kind: 'scheduled_event' | 'stage_shift' | 'condition_rule' | 'ending' | 'custom';
    lifecycle: 'once' | 'persistent' | 'until_resolved';
    status: 'active' | 'fired_once' | 'resolved' | 'blocked_exclusive' | 'unmet';
  }>;
  worldPack: {
    id: string;
    title: string;
    description?: string;
    protagonistName: string;
    protagonistMode: 'fixed' | 'customizable';
    capabilities?: WorldPackCapabilities;
    meters: CustomMeterDef[];
    characterMetrics?: CustomMeterDef[];
    factionMetrics?: CustomMeterDef[];
    buckets: CustomBucketDef[];
    customModules?: CustomModuleDef[];
    explicitSkills: Array<{ id: string; label: string; costMeterKey: string; cost: number; requiresTarget?: boolean; targetPlaceholder?: string }>;
    phaseNames: Record<number, string>;
  };
  state: LiveWorldState;            // world / protagonist / characters / worldEntities / modules / directiveStates / buckets / openLoops / ...
  age: { protagonistAge: number; elapsedDays: number; elapsedYears: number; benchmarksText: string; childAgeText: string | null };
  latestTurn: { id: string; turnIndex: number; userInput: string; prosePreview: string; options: TurnOptionsItem[] } | null;
  latestEvents: Array<{ id: string; enabled: boolean; type: string; badge: string }>;
  inlineContext?: { tag: string; attributes: Record<string, string>; innerText: string; turnId?: string };
  theme: { presetId: string; colorMode: 'light' | 'dark'; cssVars: Record<string, string> };
}
```

---

### 2. 二元写入分工：`emitStateEvents` vs `stageTurnPayload / submitAction`

| 场景 | 推荐方法 | 落盘层级 | 说明 |
| :--- | :--- | :---: | :--- |
| **回合间独立操作**（如打开背包整理、商店购买、切换装备、修改隐藏模块数据） | `emitStateEvents(events)` | 当前 `HEAD` 回合 `layer = 2`（`user_edit`） | 立即落 SQLite 并回传最新 `state`；重抽场记永不覆盖；若正在推演/重同步/后台场记忙碌则快返 `{ ok: false, error }` |
| **绑定到下一回合一起生效**（如掷骰检定结果、本回准备消耗的药水/弹药、给主笔/导演看的裁判上下文） | `stageTurnPayload(patch)` 或 `submitAction(intent)` | 新回合 `layer = 0`（`source = 'user_edit'`） | 随新回合原子落盘、删回自动级联回滚、重生成自动清洗重放、重同步永久保留；同时将摘要注入 Pass 1 深谋导演与 Pass 2 L2 热区（L0 缓存零污染） |

---

### 3. 回合间即时写状态：`emitStateEvents(events)`

```ts
const res = await window.DreamForgeUI.emitStateEvents([
  { type: 'METER_CHANGED', scope: 'protagonist', meterKey: 'gold', delta: -50, reason: '商店购入回气丹' },
  { type: 'WORLD_ENTITY_UPSERTED', kind: 'item', name: '回气丹', owner: snap.worldPack.protagonistName, countDelta: 1, summary: '恢复灵气的常备丹药' },
]);

if (res.ok) {
  console.log('最新状态已落盘：', res.state);
} else {
  alert('写入失败：' + res.error);
}
```

**强校验与并发约束**：
- 单次最多提交 **20 条**符合 `DomainEventSchema` 的事件；
- `METER_CHANGED` 的 `meterKey` 必须在对应 `scope`（`protagonist` / `character` / `faction`）中已声明，非主角作用域必须提供非空 `target`；
- `MODULE_UPDATED` 的 `moduleId` 必须存在于 `worldPack.customModules`，`op` 必须匹配模块 `schema`，声明 `fields` 白名单时 `key` 必须合法，`metric_map` 必须提供有限数值；
- 非法引用返回 `{ ok: false, error }`（HTTP 400），不会写脏数据；
- 推演中、重同步中、后台场记结算中（HTTP 409 `AFTERMATH_BUSY`）、上一笔 `emitStateEvents` 尚未返回（单飞锁）或百科工坊预览态下调用会立即快返 `{ ok: false, error }`。

---

### 4. 相对数量增减：`countDelta` 与 `consumeOnZero`

无需手动读旧值再算减法，直接在 `WORLD_ENTITY_UPSERTED` 或 `MODULE_UPDATED`（`item_list` + `op: 'upsert'`）中使用整数 `countDelta`（`-10000` 到 `10000`）：

- **`WORLD_ENTITY_UPSERTED`**：
  - 消耗 1 颗已有丹药：`{ type: 'WORLD_ENTITY_UPSERTED', kind: 'item', name: '回气丹', countDelta: -1 }`
    - 当减至 `0` 且 `consumeOnZero !== false` 时自动标记 `status = 'consumed'`；若想保留 `active` 且计数归零，传 `consumeOnZero: false`；
  - 再次获得 2 颗已消耗（`consumed / lost / archived`）的道具：传 `countDelta: 2`，自动以 `0` 为基数记为 `2` 并恢复 `status = 'active'`；
  - 对不存在的道具传 `countDelta <= 0` 或对 `destroyed` 道具不显式指定 `status` 传 `countDelta` 会安全静默跳过（no-op）；
  - 同时传绝对 `count` 与 `countDelta` 时以绝对 `count` 优先。
- **`MODULE_UPDATED`（`item_list` + `op: 'upsert'`）**：
  - `{ type: 'MODULE_UPDATED', moduleId: 'bag', op: 'upsert', key: '火把', countDelta: -1 }`
  - 不存在时 `countDelta <= 0` 跳过；存在时减至 `<= 0` 自动从列表移除。

---

### 5. 暂存本回合载荷：`stageTurnPayload(patch)`

适合**“先在面板点好检定/道具，再回到输入框补写台词后发送”**，支持多个微件协同：

```ts
await window.DreamForgeUI.stageTurnPayload({
  // 注入 Pass 1 深谋导演与 Pass 2 L2 热区（单条 ≤ 2000 字，全回合计 ≤ 6000 字）；传 null 清除
  extensionContext: { title: '检定结果', content: '潜行检定 1d20+4 = 19 vs DC15（成功）' },
  // 展示在 TurnCard 顶部的只读轻徽章（≤ 120 字，全回最多 6 条）；传 null 清除
  extensionBadge: { text: '潜行检定 19/15 成功', tone: 'success', spoiler: false }, // neutral | success | warn | danger
  // 随新回合原子落入 layer = 0 的状态事件（禁止包含 DIRECTIVE_STATE_CHANGED）；传 null 清除
  stagedStateEvents: [
    { type: 'WORLD_ENTITY_UPSERTED', kind: 'item', name: '烟雾弹', countDelta: -1 },
  ],
  // 可选：填入行动框的建议台词；overwriteText 默认 false（玩家已手打台词时绝不覆盖）
  text: '借着烟雾掩护悄然潜入回廊阴影处。',
  overwriteText: false,
});
```

- 宿主按微件真实 `extension.id` 分槽保存，同微件重复调用幂等覆盖，并在输入框上方以可见胶囊展示（玩家可独立点击 `×` 撤销）；
- 新回合仅在收到 `prose_done` 确认落盘后统一清空输入框草稿与全部暂存胶囊；若请求报错、冲突或落盘前中止，文本与暂存胶囊无损保留；
- 切换存档、删除回滚回合或切换第 0 回开场白时自动清空暂存槽。

`extensionBadge.spoiler?: boolean` 为 `true` 时，暂存胶囊与回合徽章默认显示「盲盒附注 · 点击揭晓」，玩家点击后原地翻牌；它只遮蔽展示，不改变上下文或状态事件内容。适合把“局势火花”先作为一个待揭晓的钩子交给玩家：

```ts
await window.DreamForgeUI.stageTurnPayload({
  extensionContext: { title: '局势火花', content: '桌上多出一枚只有玩家认得的旧徽章，指向一条尚未决定走向的暗线。' },
  extensionBadge: { text: '盲盒任务：追踪徽章的来历', tone: 'warn', spoiler: true },
  text: '先收好徽章，不急着向旁人追问。',
});
```

---

### 6. 一键直发行动、填草稿、发动技能与关闭浮层

```ts
// 一键直发新回合（仅发送本微件自身载荷，绝不暗中合并其他微件的暂存胶囊！）
// 在 HTTP SSE 握手建立后即秒级 resolve({ ok: true })；若校验失败或并发冲突立即返回 { ok: false, error }
const res = await window.DreamForgeUI.submitAction({
  text: '服下回气丹，顺势催动剑诀破阵。',
  directorMode: 'turbo', // 可选 'turbo' | 'deep'
  directorNote: '突出灵气骤然回涌的爆发感',
  extensionContext: '玩家使用丹药辅助强行破阵',
  extensionBadge: { text: '服药 · 回气丹 -1', tone: 'warn' },
  stagedStateEvents: [
    { type: 'WORLD_ENTITY_UPSERTED', kind: 'item', name: '回气丹', countDelta: -1 },
  ],
});

// 仅填充底部行动输入框（不发送）
await window.DreamForgeUI.fillInput('仔细端详案几上的青铜印。');

// 触发世界包声明的显式技能（options.submit = true 直接发送，默认 false 仅在输入栏锁定）
await window.DreamForgeUI.triggerSkill('skill_id', '目标角色名', { submit: false });

// 若运行在 action_popover 浮层中，主动关闭当前浮层
await window.DreamForgeUI.closePopover();
```

---

## 四、七类状态容器选型表

| 状态容器 | 适用范围 | 读写入口 | Prompt 影响 |
| :--- | :--- | :--- | :--- |
| 主角指标 `meters` | 全局唯一主角的金钱、体力、境界等标量 | 快照 `state.protagonist.meters[key]` 只读；`METER_CHANGED(scope='protagonist', meterKey, delta/setValue, reason)` 写入 | 按世界包能力与活跃上下文规则进入导演、主笔或场记提示；不是微件私有缓存 |
| 人物指标 `characterMetrics` | 每个具名人物的独立数值，如好感、伤势、戒备 | 快照 `state.characters[name].metrics[key]` 只读；`METER_CHANGED(scope='character', target, meterKey, delta/setValue, reason)` 写入 | 进入对应人物状态与上下文投影；`target` 必须非空且引用已存在人物 |
| 势力指标 `factionMetrics` | 按势力维护的资源、声望、控制力 | 快照 `state.worldEntities['faction:' + name].metrics[key]`（或对应势力实体 `metrics[key]`）只读；`METER_CHANGED(scope='faction', target, meterKey, delta/setValue, reason)` 写入 | 进入势力状态与上下文投影；不要借主角指标存放多势力数据 |
| 自定义键值表 `customModules` + `kv_map` | 名称、开关、短文本等非数值条目 | 快照 `state.modules[moduleId].entries[key]` 只读；`MODULE_UPDATED(moduleId, op: 'set' | 'remove', key, value)` 写入 | `showInPrompt=true` 时按活跃模块进入 Pass 1/2/3 的动态提示；`false` 时仅作服务端持久化数据舱 |
| 自定义数值表 `customModules` + `metric_map` | 任意模组内的数值字段 | 快照 `state.modules[moduleId].values[key]` 只读；`MODULE_UPDATED(moduleId, op: 'set' | 'delta' | 'remove', key, value/delta)` 写入，数值必须有限；`op: 'set'` 使用 `value`，`op: 'delta'` 使用 `delta`，不使用 `setValue` | 同上；需要标准化增减或主角/人物/势力语义时优先使用对应指标容器 |
| 自定义条目表 `customModules` + `item_list` | 模组私有的条目清单、收集进度、队列 | 快照 `state.modules[moduleId].items` 只读；`MODULE_UPDATED(moduleId, op: 'upsert' | 'remove', key, count/countDelta/detail/tag)` 写入 | 同上；条目减至零自动移除，适合“模组背包/任务清单” |
| 动态世界实体 `worldEntities` | `place / faction / item / rule` 四类具有名称、归属、状态与生命周期的世界对象 | 快照 `state.worldEntities` 只读；`WORLD_ENTITY_UPSERTED(kind, name, owner?, status?, countDelta?, summary?)` 写入 | 进入活体目录、实体渲染与上下文投影；能力关闭或未声明 `kind` 时不可写入 |

**非原著参考轨的 `buckets` 边界**：当 `referenceTimeline: false` 时，`buckets` 仅适合作为轻量文本账本，记录“某日某人留下的一句话”“章节索引备注”等低频附注。它不建议替代上表七类容器作为微件主存储：`buckets` 没有类型化指标、人物/势力作用域、字段白名单或条目数量语义，也不应承担核心规则状态。需要精确数值请选指标或 `metric_map`，需要对象生命周期请选 `worldEntities`，需要持久模组数据请选 `customModules`。

### 最小完整范例 A：回合间 `emitStateEvents` 记账

```html
<div data-widget-example="ledger" style="padding:12px;font-size:12px;">
  <button id="record" type="button">记录 1 点专注</button>
  <div id="result" style="margin-top:8px;color:var(--text-muted);"></div>
</div>
<script>
  const button = document.getElementById('record');
  const result = document.getElementById('result');
  button.onclick = async function () {
    const response = await window.DreamForgeUI.emitStateEvents([
      { type: 'METER_CHANGED', scope: 'protagonist', meterKey: 'focus', delta: 1, reason: '回合间手动记账' }
    ]);
    result.textContent = response.ok ? '已写入当前回合' : response.error;
  };
</script>
```

### 最小完整范例 B：`stageTurnPayload` 暂存并 `submitAction` 直发

```html
<div data-widget-example="turn-action" style="padding:12px;font-size:12px;">
  <button id="stage" type="button">暂存下回合行动</button>
  <button id="submit" type="button" style="margin-left:8px;">暂存并直发</button>
  <div id="result" style="margin-top:8px;color:var(--text-muted);"></div>
</div>
<script>
  const result = document.getElementById('result');
  function basePatch() {
    return {
      text: '集中精神，继续推进当前目标。',
      extensionContext: '玩家在回合开始前额外投入了 1 点专注。',
      extensionBadge: { text: '专注 +1', tone: 'success' },
      stagedStateEvents: [
        { type: 'METER_CHANGED', scope: 'protagonist', meterKey: 'focus', delta: 1, reason: '下回合行动准备' }
      ]
    };
  }
  document.getElementById('stage').onclick = async function () {
    const response = await window.DreamForgeUI.stageTurnPayload({ ...basePatch(), overwriteText: false });
    result.textContent = response.ok ? '已暂存，可补充台词后发送' : response.error;
  };
  document.getElementById('submit').onclick = async function () {
    const response = await window.DreamForgeUI.submitAction(basePatch());
    result.textContent = response.ok ? '已提交' : response.error;
  };
</script>
```

> 两个范例都假定世界包已声明主角指标 `focus`。微件只能写入已声明且通过引用校验的键；非法 `meterKey` 会返回 `{ ok: false, error }`，不会写入脏数据。

---

## 五、最小完整示例（`action_popover` 快捷道具消耗面板）

```html
<div style="padding:10px;font-size:12px;">
  <div style="font-weight:600;color:var(--accent-primary);margin-bottom:8px;">随身道具（点击绑定本回合使用）</div>
  <div id="list" style="display:flex;flex-direction:column;gap:6px;"></div>
  <div id="msg" style="margin-top:8px;font-size:11px;color:var(--text-muted);"></div>
</div>
<script>
  const listEl = document.getElementById('list');
  const msgEl = document.getElementById('msg');

  function render(snap) {
    const owner = snap.worldPack.protagonistName;
    const items = Object.values(snap.state.worldEntities || {}).filter(
      (e) => e.kind === 'item' && e.status === 'active' && (!e.owner || e.owner === owner)
    );
    listEl.innerHTML = '';
    if (items.length === 0) {
      listEl.textContent = '暂无可用道具。';
      return;
    }
    items.forEach((it) => {
      const btn = document.createElement('button');
      btn.style.cssText = 'display:flex;justify-content:space-between;padding:6px 10px;border-radius:8px;border:1px solid var(--border-subtle);background:var(--bg-elevated);color:var(--text-main);cursor:pointer;';
      btn.textContent = `${it.name}（×${it.count ?? 1}）`;
      btn.onclick = async () => {
        const res = await window.DreamForgeUI.stageTurnPayload({
          extensionContext: `本回合使用道具「${it.name}」：${it.summary || ''}`,
          extensionBadge: { text: `使用 ${it.name} -1`, tone: 'neutral' },
          stagedStateEvents: [{ type: 'WORLD_ENTITY_UPSERTED', kind: 'item', name: it.name, countDelta: -1 }],
          text: `取出并使用「${it.name}」。`,
          overwriteText: false,
        });
        msgEl.textContent = res.ok ? `已暂存「${it.name}」，可关闭浮层补充行动后发送` : `暂存失败：${res.error}`;
        if (res.ok) window.DreamForgeUI.closePopover();
      };
      listEl.appendChild(btn);
    });
  }

  render(window.DreamForgeUI.getSnapshot());
  window.DreamForgeUI.onStateChange(render);
</script>
```
