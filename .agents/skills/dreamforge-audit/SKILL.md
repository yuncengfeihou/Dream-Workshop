---
name: dreamforge-audit
description: >-
  Audits DreamForge (造梦工坊) design proposals, code changes, or the full application against
  real source code and CONTEXT_AND_WORLDPACK_CONTRACT.md. Use when the user asks to review,
  audit, or evaluate a DreamForge design doc, PR/diff, subsystem, or the whole app for bugs,
  contract violations, concurrency/lifecycle gaps, or over-engineering without falling into
  nitpicking or endless paper-review spirals.
---

# DreamForge 专项工程审查规程（dreamforge-audit）

本技能面向 **造梦工坊（DreamForge）** 的两类审查：**模式 A（设计方案审查）**与**模式 B（源码/应用全面审查）**。核心目标：**源码实证抓真 Bug、狠砍过度设计、杜绝鸡蛋里挑骨头与脱离实操的纸面审查死循环**。

---

## 一、审查前必读与检索铁律

1. **按需定点先读真源**：
   - 必读 [AGENTS.md](../../../AGENTS.md) 与 [CONTEXT_AND_WORLDPACK_CONTRACT.md](../../../docs/design/CONTEXT_AND_WORLDPACK_CONTRACT.md)；
   - 仅定位与本次审查主题直接相关的源码文件，**严禁不读代码凭文档字面脑补 Bug**。
2. **全仓引用必须递归检索（防 Windows 浅层漏检）**：
   - 检查路由删除、类型变更、导出符号或测试套件依赖时，**严禁**在 PowerShell 使用浅层 `src\**\*.ts`（会漏检 `src/web/components/`、`src/server/importers/` 等深层目录）；
   - 必须使用递归检索：`Get-ChildItem -Path src,scripts,package.json,docs -Recurse -Include *.ts,*.tsx,*.json,*.md | Select-String -Pattern "<正则>"`。
3. **重度跨模块全仓审计的分工**：
   - 若审查覆盖超过 10 个核心模块或需梳理长调用链，优先直连 `qoder-subagent`（`preset: "code-review"` 或 `"arch"`，`mode: "readonly_script"`）做并发初筛，再对每条疑点由主代理实读源码复核定级。

---

## 二、模式 A：设计方案审查（Plan Audit）

按以下 4 步执行，输出直给结论：

1. **先审过度设计（一票减法审查）**：
   - 是否在引擎内核里硬编码特定玩法（如骰子/战斗）或新增内置前端玩法微件模板？（引擎只给通用底座接口与文档，具体玩法归创作者）；
   - 是否引入了横跨 `domain_events.layer = 0/1/2`、Pass 3 异步场记与人工干预的多入口状态机？（优先检查能否用单一触发点吃掉 80%+ 收益）；
   - 是否为“尚未在实机中爆发的假设痛点”提前铺了重型表单、双路由或向后兼容包袱？（项目零向后兼容，拒留旧路由与死别名）。
2. **对照现行源码核验 6 大高频真坑面**：
   - **缓存与契约边界**：是否污染 Pass 2 `L0_cold` / `L1` 或 Pass 3 `system`？是否违背 6 条数学不变量或 Copilot 防剧透边界？
   - **事件分层与生命周期**：在 `appendTurn`、`replaceTurnSuffixAtomic`（重续）、`deleteTurn`（物理回滚）、`resyncTurnAftermath`（重抽场记）、`forkSave`（分叉）五条链路下是否自洽？
   - **异步 Pass 3 窗口期（`backgroundAftermath: true`）**：正文刚出完但 Pass 3 仍在后台跑 10–30 秒时，前端快照、微件写入、状态抽屉与并发锁是否会超时、撞 409 或读到滞后诊断态？
   - **前后端异步协议对称性**：SSE 握手建连 vs 流结束的时序、失败/409/中止时输入框草稿与附加状态是否同步无损恢复、前端 `saveStateReducer` 单调 revision 是否完整合入？
   - **入口强校验与投影器口径**：用户/微件/LLM 入口是否拦截非法 `moduleId / meterKey / op / target`，投影器是否会静默造幽灵脏字段或绕过 `destroyed` / `allowChroniclerDecrease` 防线？
   - **依赖方向与全仓回归冲击**：复用函数是否引发 `orchestrator.ts ↔ index.ts` 循环依赖？删改路由/模板/类型是否影响 `scripts/suites/verify-*.ts` 与 `package.json`？
3. **严格三级分类，拒绝制造纸面审查死循环**：
   - **① 架构级 / 真实逻辑 Bug（必须改方案）**：会在正常日常游玩/写卡中触发数据错乱、双发奖、跳过剧情、超时死锁或破坏契约的实锤问题；
   - **② 常规施工细节（5–10 行代码量级）**：开工写代码时顺手写掉即可，**严禁**把此类细节包装成“方案仍有很多 Bug”去强推 `revN` 整篇重写；
   - **③ 极端低概率假设**：直接略过，不列入问题清单。
4. **必须给出明确的「收口裁决」**：
   - 明确回答：**「建议瘦身后开工」**、**「仅需微调 X 句即可封盘开工」**，或 **「已彻底收敛，停止纸面审查、立即开工」**。

---

## 三、模式 B：代码 / 应用全面审查（App & Code Audit）

适用于阶段交付验收、上线前排查或全仓健康体检：

1. **按三层证据格式逐条定级（遵循 `AGENTS.md` Rule 8）**：
   - 每条发现必须写明：**① 代码事实**（精确文件路径 + 行号 + 稳定复现条件）；**② 触发与生命周期**（单点快照 / 持续污染 / 能否自愈）；**③ 产品定级**（`P0 阻断数据损坏或安全漏洞` / `P1 违背契约或日常高频功能损坏` / `P2 体验或局部边界缺口` / `顺手优化`）。
   - 严禁把单点提示瑕疵夸大为 P0/P1；严禁把未核实猜测当实锤。
2. **必查清单（按需勾选本轮涉及范围）**：
   - **核心不变量与零硬编码**：推荐一键离线全量门禁 `pnpm run verify:all`（覆盖 `typecheck`、`lint:worldpack`、`test:invariants`、`test:batch-d`、`test:lifecycle`、`test:rollback`、`test:v2`、`test:phase3`、`test:phase4` 与 `vite build`），重启服务与健康核验统一使用 `pnpm run server:restart`；
   - **并发与写策略收口**：确认 `src/server/index.ts` 路由层未绕过 `SaveLifecycleService` 散写取消/锁顺序；
   - **安全与隐私隔离**：无硬编码密钥、无浏览器 `localStorage`/`IndexedDB` 业务存储（除 `src/web/logger.ts` 断网缓冲例外）、iframe 保持 `sandbox="allow-scripts"` 无 `allow-same-origin`、无作品名硬编码；
   - **历史包袱与死代码**：检查是否存在无人消费的配置项、双路由、废弃类型别名或滞后契约文档。
3. **验证透明边界**：
   - 报告末尾必须单列 **「已实测 / 夹具复现 / 仅源码推断」** 与 **「未覆盖范围」**；
   - 如需跑真实 API 或真实存档冒烟，必须用 `VACUUM INTO` 热备副本 + 隔离临时目录，严禁写入用户原存档。

---

## 四、统一输出模板（简洁直给）

```markdown
## 审查结论（一句话定性 + 是否可封盘/放行）

### 1. 必改项（架构级 / P0-P1 真 Bug）
- （无则明确写「无架构级或 P0/P1 缺陷」）
- [文件名:行号] 代码事实 → 触发与影响 → 最小修法

### 2. 反过度设计 / 减法建议（仅在确有冗余时列出）
- …

### 3. 施工顺手细节（≤10 行级，无需重写方案）
- …

### 4. 已验证范围与未覆盖清单
- 已实测 / 仅源码核验 / 未覆盖项
```
