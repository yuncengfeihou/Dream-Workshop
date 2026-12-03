# 造梦工坊 Phase 5 首轮压测报告与二轮记忆架构升维方案

> **编写日期**：2026-11-26 ｜ **引擎当前基线**：`造梦工坊 DreamForge v0.4.2`（已完成 Phase 1–4 ＋ Phase 5 首轮与二轮全量升维、单并发压测与三场千轮真主笔大考封板；P5.2 暂缓）
> **文档用途**：完整归档 **Phase 5 首轮（Round 1）与二轮（Round 2）测试结果、架构升维方案、纯净单并发量化数据、生产暗雷根治与三场千轮真主笔大考验收**。

---

## 一、Phase 5 首轮（Round 1）测试结果与已完成改动归档

### 1.1 首轮构建的双套千轮基准与实测结果
- **数据集构建（[scripts/benchmarks/build-p5-datasets.ts](../../../scripts/benchmarks/build-p5-datasets.ts) + [scripts/benchmarks/lib/p5-dataset-lib.ts](../../../scripts/benchmarks/lib/p5-dataset-lib.ts)）**：
  - 采用离线直接灌库 + 批量 4096 维真实向量化落盘缓存，单套 1000 轮耗时约 `24s`（Embedding `22s` + SQLite `1.2s`），利用 DAG `targetTurnId` 零冗余切片 200 / 500 / 1000 轮：
    - **Dataset A (`stress_synthetic`)**：`data/benchmarks/p5_stress_synthetic_1000.sqlite`（26 精写埋点 + 480+ 同人物/同主题强混淆近邻 + 494 常规推进）；
    - **Dataset B (`canon_hybrid`)**：`data/benchmarks/p5_canon_hybrid_1000.sqlite`（相同 26 埋点 + 只读切分《姜大人》原著 416 章真实自然段落）；
    - 配套 34 题（Direct 4 / Alias 5 / Metaphor 5 / Causal 4 / Multi-Intent 6 / Idle & Hard Pseudo-Idle 10），完整原始 JSON 存于 [data/benchmarks/p5-retrieval-matrix-report.json](../../../data/benchmarks/p5-retrieval-matrix-report.json)。

- **P5.1 Token 曲线与 1000 轮真主笔实测（历史首轮脚本，已由 `bench:exams` 接替）**：
  - 默认 `4→8` 滑窗（`batchSize=4`）在 1000 轮实际产出 **249 卷 L2 不可变卷宗**；
  - 升级前实测（旧估算系数 `0.72 tok/字`）：200 轮 `38.6K–45.3K`、500 轮 `60.4K–71.1K`、1000 轮 `101.4K–118.6K`；真主笔 `spark-x2.6` 实测输入 **`134,255 tokens`**（估算比 `0.798`，低估 `20.2%`），首字 `23.2s` / 全文 `63.4s`；
  - **关键翻车抓获**：在 1000 轮三线算总账高潮题下，旧默认 `rule_0ms + RRF32 → Jev` 只捞到假银案 `[T14, T248, T692]`，**漏捞第 5 回原文**，导致主笔虽写对暗号（来自 L2 卷宗），却对守门哑仆特征**当场脑补出「右耳后黑痣」**（原文实为「左耳缺了一小块耳轮」）。

- **500–1000 轮重排（Reranker）与 6 档 Query Rewrite 同场实测（历史首轮脚本，已由 `bench:r2` 接替）**：

| 1000 轮方案对比 | 高混淆池 Pure R@12 | 高混淆池 Arc R@12 | 多意图(MI) | 原著池 Pure R@12 | 误杀正例 | 闲聊/伪闲聊误报 | P50 耗时 |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `rule_0ms + RRF32 → Jev`（旧默认） | 79.5% | 86.8% | 54.2% | 98.6% | 0 | 0/10 | 0.60s |
| `rule_0ms + RRF24 → RR12 → Jev`（旧窄漏斗） | 78.1% | 86.8% | 54.2% | 98.6% | 0 | 0/10 | 1.25s |
| `rule_0ms + RRF60 → RR32 → Jev`（宽漏斗 A） | **91.3%** | **95.1%** | 70.8% | **100.0%** | 0 | 0/10 | 2.38–5.86s |
| `rule_0ms + RRF80 → RR32 → Jev`（宽漏斗 B） | **92.7%** | **96.5%** | 76.4% | **100.0%** | 0 | 0/10 | 2.98–4.42s |
| `Qwen2.5-7B-Instruct + RRF32`（反面教材） | 74.3% | 77.1% | 69.4% | 75.0% | **5** | 0/10 | 1.90s |
| `Qwen2.5-32B-Instruct [adaptive] + RRF32` | 96.5% | 97.9% | 91.7% | 100.0% | 0 | 0/10 | 2.86s |
| `Qwen3-14B (no-think) [adaptive] + RRF60→RR32` | **100.0%** | **100.0%** | **100.0%** | **100.0%** | **0** | **0/10** | 4.68–7.14s |
| **`Qwen3-30B-A3B-Inst [adaptive] + RRF32`** | **100.0%** | **100.0%** | **100.0%** | **100.0%** | **0** | **0/10** | 3.04–4.03s |
| **`Qwen3-30B-A3B-Inst [adaptive] + RRF60→RR32`** | **100.0%** | **100.0%** | **100.0%** | **100.0%** | **0** | **0/10** | 4.66–7.22s |
| `step-5 (low) + RRF60→RR32` | 99.0% | 100.0% | 95.8% | 100.0% | 0 | 0/10 | 7.84–8.69s (P95 30.5s, 2超时) |

- **补充单并发实测：`Qwen3-Reranker-4B` vs `8B`（60 条文档 × 420 字 vs 1000 字）**：

| 重排模型 | 文档长度上限 | 耗时 | Gold1/Gold2 排名与得分 | 最高噪声分 | 分化度 |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **`Qwen/Qwen3-Reranker-4B`** | 420 字 | `2,088ms` | `#2 (0.9842) / #1 (0.9918)` | `0.0069` | **~143×** |
| **`Qwen/Qwen3-Reranker-4B`** | **1000 字** | **`1,877ms`** | `#2 (0.9729) / #1 (0.9916)` | **`0.0070`** | **~140×** |
| `Qwen/Qwen3-Reranker-8B` | 420 字 | `2,948ms` | `#1 (0.9921) / #2 (0.9825)` | `0.2679` | ~3.7× |
| `Qwen/Qwen3-Reranker-8B` | **1000 字** | **`2,900ms`** | `#2 (0.9750) / #1 (0.9829)` | `0.2662` | ~3.7× |

> **关键反转发现**：把 Reranker 文档从 420 字放宽到 1000 字在单路实测中 **0 额外延迟**！首轮日志中大量 15s 超时的真因是测试脚本开了 `concurrency=3` 连续轰炸硅基流动排队队列 ＋ 15s 超时偏紧，并非文档长度导致！

### 1.2 首轮已落盘的代码改动清单
1. **[src/server/db/save-store.ts](../../../src/server/db/save-store.ts)**：修补三路粗召回向量支路硬截 `32` 与人物共现平局只取最早 `18` 回的暗雷，改为按 `limit` 动态扩扇出并用向量相似度打破同人物平局。
2. **[src/shared/types.ts](../../../src/shared/types.ts)** & **[src/server/config.ts](../../../src/server/config.ts)**：新增 `tiered_auto`、`adaptive`、`wideRerankPoolThreshold=160` 及独立非推理通道 `fastRewrite`（默认复用硅基流动 Key 调 `Qwen/Qwen3-30B-A3B-Instruct-2507`），接入 6 路模型连通体检。
3. **[src/server/llm/retrieval.ts](../../../src/server/llm/retrieval.ts)**：校准 `estimateTokens()` 为 `0.90/0.32`（1000 轮真主笔实测 `est=136,892` vs `actual=138,308`，误差降至 **`1.02%`**）；升级宽漏斗重排为 `RRF60 → Reranker Top-32 → Jev`。
4. **[src/server/llm/query-rewrite.ts](../../../src/server/llm/query-rewrite.ts)** & **[src/server/engine/pass0-compiler.ts](../../../src/server/engine/pass0-compiler.ts)**：落地跨题材中性 `shouldTriggerAdaptiveRewrite`、独立非推理改写、**软降级防误杀闸门**（LLM 判不需要但规则未判纯闲聊时降级走 0.5s `RRF32→Jev` 而非硬跳过），以及多子查询按 `bestRank` 保位合并 RRF。
5. **[src/server/engine/pass2-writer.ts](../../../src/server/engine/pass2-writer.ts)**：抽离纯函数 `assemblePass2WriterPrompt()` 实现生产生成与压测单一真源共用。
6. **[src/server/index.ts](../../../src/server/index.ts)** / **[src/web/api.ts](../../../src/web/api.ts)** / **[src/web/components/InspectorSettingsWorkspace.tsx](../../../src/web/components/InspectorSettingsWorkspace.tsx)**：开放 `wideRerankPoolThreshold`、6 路模型只读展示与连通体检、新精排/改写下拉选项。
7. **首轮回归结果**：`pnpm run typecheck && pnpm run build` 0 错；Phase 3（4/4）、Phase 4（5/5）、Phase 5（4/4，[scripts/suites/verify-phase5.ts](../../../scripts/suites/verify-phase5.ts)）全绿；1000 轮三线高潮真主笔从漏召脑补“右耳黑痣”逆转为 **7/7 轮次＋原文钻取全命中、正文 9/9 零脑补**。

---

## 二、全链路深水区复盘：我们到底在哪里“压得太狠”？

用户敏锐指出：**“1000 轮不到 120K–138K 是不是压得太克制了？300K 以内 180K–230K 反而信息更丰满让人放心；420 字文档会不会太简略？为什么日志里这么多超时？”**

逐行审计全引擎源码后，确认目前确实存在 **7 处过度克制/隐蔽截断**（其中第 7 处更是实锤级的检索 Bug）：

| # | 位置（源码锚点） | 现状（过度压缩 / 隐藏刀） | 真实精度损失 | 二轮升维改造目标（瞄准 180K–240K 黄金丰满区） |
| :-: | :--- | :--- | :--- | :--- |
| **1** | **FTS5 关键词前缀截断 Bug**<br>[save-store.ts:1071](../../../src/server/db/save-store.ts#L1071) & [pass0-compiler.ts:665,827](../../../src/server/engine/pass0-compiler.ts#L665) | `save-store.ts` 只取前 `32` 个 Bigram，而传入的 `searchQuerySurface` 开头是 `当前时空 + 近两回 1320 字剧情`，**把玩家本轮行动挤在 32 个词之后，导致单查询模式 FTS5 基本没搜到玩家输入！** | 暗号、人名、地名全靠向量硬扛，字面精准检索近乎废掉一半 | **必须立刻根治**：把「玩家本轮行动 + 改写子查询 + 焦点人名」置顶喂给 FTS5，过滤日期/套话停用词，并将 Bigram 截断放宽至 **`96–128`**！ |
| **2** | **重排与 Jev 终审的“盲人摸象”截断**<br>[retrieval.ts:50,73-101,241,248](../../../src/server/llm/retrieval.ts#L50) | ① `formatFloorMemoryForRerank` 每项只取前 2 条，且**彻底丢弃 `keyActions` 和 `privateNotes`**；<br>② Reranker 被砍到 `420` 字；<br>③ **Jev 终审每条记忆被 `.slice(0, 360)` 砍断**，查询面被砍到 `1800` 字！ | 排在 360 字之后的原话、行动、主角暗算，**Reranker 和 Jev 压根看不见**，直接误杀漏召 | ① 补全 `keyActions` + `privateNotes` + 全量原话/承诺/知情传递；<br>② Reranker 文档放宽至 **`1,500–2,000` 字**（已实测 1000 字 0 额外延迟）；<br>③ Jev 单条记忆放宽至 **`1,200` 字**，`state` 查询面放宽至 **`3,600` 字**！ |
| **3** | **场记 `FloorMemory` 索引定位与细节防漏**<br>[pass3-aftermath.ts:332,337,400-429](../../../src/server/engine/pass3-aftermath.ts#L332) | 送场记正文截断 `7200` 字；`summary` 硬压 `100–180 字`；缺专门记录外貌/物件/数字/禁忌的锚点字段 | 过度追求短摘要会丢配角特征、道具暗记与微妙细节；但反过来把摘要写到 800+ 字又会稀释向量信噪比 | **索引与载荷解耦**：送场记正文放宽至 **`16,000` 字**；`summary` 弹性 **`200–350 字`**（不注水，仅作高纯度检索索引），配合结构化 `keyActions/exactQuotes/commitments/infoTransfers/privateNotes` ＋ **新增 `notableDetails: string[]`（外貌/物件/数字/印记/禁忌微锚点）**，单张完整索引卡达 **`600–1,000 字`**高信噪比！ |
| **4** | **主笔记忆载荷（Payload）与原文回捞机制**<br>[retrieval.ts:120-150](../../../src/server/llm/retrieval.ts#L120) & [pass0-compiler.ts:884-908](../../../src/server/engine/pass0-compiler.ts#L884) | ① 注入主笔时截断条目且**从未输出 `privateNotes`**；<br>② 原文钻取只抠 `320` 字断句，且纯靠 Bigram 易钻偏；<br>③ 注入按 `jevScore` 乱序排列，旧约可能压过新约 | 无论摘要写 300 还是 800 字，二道转述永远无法 100% 替代原文；320 字断句丢失上下文；时间乱序易导致旧约覆盖新约 | **核心命中直出整篇无损原文（0 转述失真）**：<br>① **核心高相关命中（`jev ≥ 0.75` 或 Top-5~8）直接从 SQLite `turns` 表拉出 100% 完整无损原始正文（含当时 `userInput`）喂给主笔**（5–8 篇仅占 `15K–24K tok`！）；<br>② 次相关与长事件弧其余节点注入完整结构化富卡（含 `privateNotes` 与 `notableDetails`）＋ 扩展原段；<br>③ **新增第 4 路本地 `turns_prose_fts` 原始正文全文索引（0ms 零向量成本）**，哪怕场记漏记了某个冷门微细节也能直接把原回合捞进宽漏斗候选池；<br>④ **所有召回记忆注入主笔前强制按 `turnIndex` 升序排列**，显式声明以较晚回合为最新事实，根治时序穿帮！ |
| **5** | **L1 近期高清原文滑窗偏窄**<br>[config.ts:191-192](../../../src/server/config.ts#L191) | 默认 `4→8` 轮（低谷只剩 4 轮完整正文，仅占 `~10K tok`） | 一场 6–10 轮连续大戏中途就被踢出高清窗，刚发生不久的站位与措辞退化成摘要 | 默认升级为 **`6→12` 轮**（开放 `4→8` / `6→12` / `8→16` 三档快捷切换）：6–12 轮完整原文占 `18K–36K tok`，场内连贯性与 KV 缓存连续命中双赢。 |
| **6** | **L2 阶段卷宗防“Context Rot 注意力稀释”**<br>[pass3-aftermath.ts:542](../../../src/server/engine/pass3-aftermath.ts#L542) | 每 4 轮压 `320–520` 字（1000 轮 249 卷 ≈ `95K tok`，已占总上下文 70%） | **独立反直觉判断**：L2 中 85% 是与当前回合无关的远古日常，若把每卷硬拉胖到 850+ 字只会制造 160K 无关流水账、加剧大模型“中间迷失（Context Rot）”！ | **L2 坚持“轻骨架宏观史纲”定位**，随滑窗升为 `6→12`（每 6 轮 1 卷，1000 轮约 `165` 卷），每卷控制在 **`450–600 字`高密度里程碑体**（总计稳守 **`80K–95K tok`**），把省出来的宝贵注意力预算全部砸给 **Layer 2 近期高清原文** 和 **Layer 5 核心命中的整篇无损历史原稿**！ |
| **7** | **CSE 演变史 / 知情矩阵 / 活体目录 / 实体上限偏紧**<br>[pass0-compiler.ts:228,314,335,349,528,1142](../../../src/server/engine/pass0-compiler.ts#L228) | `cseHistory.slice(-3)`、`activatedEntities.slice(0, 20)`、`publicFacts.slice(-30)`、`generalLocal.slice(-12)`、`livingCharLines.slice(0, 42)` | 千轮核心人物心路转折被砍到只剩 3 条；早期公开铁律事实超过 30 条被丢弃；大场面超过 20 个实体被截 | `cseHistory` 放宽至 **`8` 条**；`activatedEntities` 放宽至 **`32` 条**；`private/local/public` 事实放宽至 **`100 / 100+24 / 80`**；活体目录人物/据点/线索放宽至 **`80 / 40 / 24`**；宽漏斗粗搜池放宽至 **`四路 RRF Top-80 → Reranker Top-36~38 → Jev`**！ |

### 升级后 1000 轮 Token 构成（高信噪比“好脂肪”而非无关流水账）
- **Layer 0 极冷基座**：`~9K – 13K` tokens（精炼公理与预设，不注水）
- **Layer 1 不可变 L2 宏观史纲**（`6→12` 约 165 卷 × 450–600 字里程碑体）：`~80K – 95K` tokens（守住宏观时间线、避免 160K 流水账稀释注意力）
- **Layer 2 近期高清原文滑窗**（`6→12` 轮完整 3000 字正文）：`~18K – 36K` tokens
- **Layer 3–4 完整活体目录 / 知情防火墙 / ≤32 详卡与 8 条 CSE 史**：`~12K – 18K` tokens
- **Layer 5 远古核心命中无损整篇原稿（Top 5–8 篇整文）＋ 次相关富卡 ＋ 全量 Open Loops**：
  - 常规回合（0–2 篇远古回捞）：`~5K – 12K` tokens → 总计 **`~125K – 170K`**
  - 多线大高潮（6–10 篇远古整篇无损原稿回捞）：**`~25K – 45K` tokens** → 总计 **`~155K – 210K` tokens**
- **核心收益**：每一分增加的上下文都 100% 落在**与当前回合强相关的无损原稿与近期完整戏份**上，而非无关背景水词！

---

## 三、全链路超时加固 ＋ `Qwen3-Reranker-4B` / `8B` ＋ 前端全模型可配置改造清单

### 3.1 全链路超时全面放宽（拒绝因超时草率降级丢记忆）

| 通道 | 首轮旧超时 | 二轮目标默认超时 | 备注 |
| :--- | :---: | :---: | :--- |
| **Jev 路由与记忆终审** (`jev.ts` / `config.ts`) | `6,000ms` | **`20,000ms`** | 前端可调；保留 1 次 `connection: close` 重试 |
| **Reranker 交叉重排** (`retrieval.ts`) | `7s → 15s` | **`35,000ms`** | 前端可调；支持 `Qwen/Qwen3-Reranker-4B` 与 `8B` 自由切换 |
| **Query Rewrite 改写** (`query-rewrite.ts`) | `12s / 15s` | **`25,000ms`**（若切思考模型自动 `45,000ms`） | 前端可调；非推理通道默认 `Qwen/Qwen3-30B-A3B-Instruct-2507` |
| **Embedding 向量嵌入** (`embedding.ts`) | `15,000ms` | **`30,000ms`** | 批量向量化防高峰抖动 |
| **Pass 2 流式主笔** (`pass2-writer.ts`) | `240,000ms` | **`300,000ms`（5 分钟）** | 适配 200K+ 大上下文内置深度思考 |
| **Pass 3 后台场记 / L2 卷宗** (`pass3-aftermath.ts`) | `150s / 90s` | **`180,000ms / 120,000ms`** | 0ms 阻塞玩家，宁慢勿断 |

### 3.2 前端「透视镜与引擎设置」升级为全模型可视化配置台
当前前端设置页的 6 路模型卡片仅为只读脱敏展示；二轮全部升级为**可直接编辑并持久化至 `data/engine-settings.json`（不污染代码、不进 Git）**：
1. **全部 6 路模型独立可配**：`writer`（主笔）、`logic`（导演/场记/终审）、`fastRewrite`（**查询改写模型**）、`jev`（语义路由与终审）、`embedding`（向量嵌入）、`rerank`（**重排模型**）；
2. **每路模型表单字段**：
   - `Base URL`、`Model`（为高频项提供快捷切换下拉 + 自定义输入：如 `rerank` 内置 `Qwen/Qwen3-Reranker-8B` / `Qwen/Qwen3-Reranker-4B`；`fastRewrite` 内置 `Qwen/Qwen3-30B-A3B-Instruct-2507` / `Qwen/Qwen3-14B` / `Qwen/Qwen2.5-32B-Instruct` / `复用 logic 模型`）；
   - `API Key`（脱敏展示当前尾号，留空不改、输入即覆盖，支持一键“复用硅基流动 Key”）；
   - `Timeout (ms)` 与专属项（`logic` 的 `effort / fastEffort`、`fastRewrite` 的协议类型与 `disableThinking` 开关）；
   - 保存后实时热生效（刷新 `cachedConfig` 无需重启服务端），直接点「测连通」即时验证。
3. **检索与上下文丰满度参数全透明可调**：
   - 滑窗档位（`4→8` / `6→12` / `8→16`）、宽漏斗粗搜池大小（`wideRerankCandidates = 80`）、宽漏斗重排输出条数（`wideRerankTopN = 36`）、宽漏斗开启阈值（`wideRerankPoolThreshold`）、原文钻取模式（紧凑 320 字 / 丰满上下文 900 字）、以及 Jev 终审卡片长度上限。

---

## 四、二轮（Round 2）高逼真、高区分度千轮测试数据集与测试流程设计

### 4.1 诚实复盘首轮测试集的 4 个失真短板
1. **画风割裂导致 B 场过易**：首轮 Dataset B 背景是原著剧情（姜念之/林惊鹤/西菜市），埋点却是独立支线（南姊/梧桐巷/乌兰马帮），词分布天然隔绝，所以 B 场连最简单的 `RRF32` 都轻松 98.6%，测不出真差距；
2. **缺少“时序演化与旧约覆盖”**：真实长篇里同一条线会经历“初约 → 改期/改地点 → 翻脸/已了结”，漏捞最新演化节点就会导致穿帮；
3. **缺少真实 3,000 字长正文中的“深埋针”**：首轮非窗口回合原文仅 200–400 字，没有真正考验 3,000 字长文第 15 段深埋细节（且摘要里未写）时的原文钻取精度；
4. **缺少“零历史关键词、纯靠前两轮语境触发的隐式回忆”与“并发排队污染隔离”**：首轮基准脚本 3 并发轰炸导致 Reranker 延迟被排队拉爆失真。

### 4.2 二轮黄金基准（Round 2 Benchmark v2）精细构建方案
1. **统一“同源高密度现实千轮档”（`p5_r2_realistic_1000.sqlite`）＋ 真实体积全还原**：
   - **全部关键回合与强混淆回合采用真实 2,400–3,400 字完整长文**（借助原著真实语段风格＋结构化高混淆同源事件编织，埋点人物/地点/主题与背景 **100% 同源交错**，消除画风隔离捷径）；
   - 同步保留原著 416 章自然分布对照集，但在原著人物/事件本体上埋设**原生融合型考题**（直接考原著真实人物与反复出现的地点/毒药/银钱/书院事件，不再搞外挂支线）；
   - 按新默认 **`6→12` 滑窗 ＋ 550–850 字高保真 L2 卷宗 ＋ 220–360 字富 FloorMemory（含 `privateNotes`）** 灌库，真实把 1000 轮上下文拉至 **`180K–230K` 丰满实战态**。
2. **扩充至 48 道高区分度评测题（7 大维度，直击真实游玩痛点）**：
   - `D` 直接回溯（4 题）
   - `A` 别称/跨百轮纯代词（6 题）
   - `M` 无共词隐喻/暗语（6 题）
   - `C` 跨百轮多节点因果链（5 条 = 15 节点）
   - **`T` 时序演化与旧约覆盖（5 题 · 新增！）**：同一件事在第 40 → 380 → 810 回三次变动/推翻，严检能否**完整召回演进链与最新有效版本**；
   - **`B` 深埋长文微细节（6 题 · 新增！）**：细节（数字/疤痕/忌口/暗戳/私密心算 `privateNotes`）刻意埋在 3000 字正文深处且摘要略写，专门考核「420 字旧切片 + 320 字 Bigram」vs「1500 字富档案 + 上下文原文钻取」的真实差距；
   - **`I` 零关键词隐式语境触发 + 多意图复合（6 题 · 新增加强！）**；
   - `N` 纯闲聊 + 极高迷惑伪闲聊负例（10 题，保住 0 误报底线）。
3. **二轮严格测试流程（杜绝并发失真，单路实测真实玩家体感）**：
   - **Stage 1（检索与精排纯净单并发 A/B）**：`concurrency = 1`（或隔 200ms 稳态限流），同场对比：
     - FTS5 前置截断 Bug 修复前 vs 修复后；
     - `RRF32 → Jev` vs `RRF60 → Rerank32 → Jev` vs `RRF80 → Rerank36 → Jev` vs `RRF100 → Rerank38 → Jev`；
     - **`Qwen3-Reranker-4B` vs `Qwen3-Reranker-8B`**（完整 1500 字档案 vs 420 字截断档案同场量化对比！）；
     - `rule_0ms` vs `Qwen3-30B-A3B-Instruct` vs `Qwen3-14B (no-think)` vs `step-5 (low)`；
   - **Stage 2（200K 丰满态主笔 3 场端到端实机大考）**：在 ~200K 上下文下真实调 3 次主笔 `spark-x2.6`：
     - 考题 1：**时序覆盖防穿帮**（是否严格执行第 810 回新约定而非第 40 回过期旧约）；
     - 考题 2：**深埋 3000 字长文微细节 ＋ `privateNotes` 保真**（零脑补）；
     - 考题 3：**多线算总账 ＋ 局部秘密信息差防火墙**（在场不知情角色 0 泄密穿帮）。

---

## 五、下个会话直接执行施工顺序（Step-by-Step）

1. **后端架构升维与 Bug 根治**：
   - 修补 `save-store.ts` FTS5 Bigram 前置截断 Bug（玩家输入与子查询置顶 + 放宽至 128），并新增第 4 路本地 **`turns_prose_fts` 原始正文全文索引**（0ms 捞起场记漏记的深埋细节）；
   - 落地 **「索引 vs 载荷彻底解耦」**：`FloorMemory` 保持高信噪比结构化索引（弹性 200–350 字摘要 + 新增 `notableDetails` 微锚点 + 完整 `keyActions/quotes/commitments/infoTransfers/privateNotes`，喂给 Reranker/Jev 时放宽至 1200–2000 字不截断）；**核心高相关命中（Top 5–8）直接从 SQLite 拉出 100% 完整无损原始正文喂给主笔**，全部召回按 `turnIndex` 升序排列防旧约压新约；
   - 默认滑窗升为 `6→12`（L2 卷宗守住 450–600 字轻骨架防注意力稀释）、放宽 CSE 史/知情矩阵/活体目录/实体上限，并把全链路超时调大至 `20s / 30s / 35s / 25s / 300s`。
2. **前端设置台全模型可视化配置落地**：
   - 扩展 `config.ts` + `/api/settings` 支持持久化保存全部 6 路模型参数（URL / Model / Key / Timeout / 思考开关）与丰满度参数，并在 `InspectorSettingsWorkspace.tsx` 落地可编辑模型表单（含 `Qwen3-Reranker-4B/8B` 与 `fastRewrite` 查询改写模型快捷切换）+ 浏览器实机 QA 验收。
3. **构建二轮黄金千轮数据集并跑完 Round 2 全套单并发对比评测 + 200K 真主笔 3 场端到端大考**，拿二轮真实量化数据定最终参数并更新经验库与交接档。

---

## 六、Phase 5 二轮（Round 2）实施成果与量化验收归档（2026-11-26 · 100% 全绿封板）

### 6.1 二轮核心架构升维与前端 6 路模型配置台落地
1. **FTS5 前置截断 Bug 根治 ＋ 第 4 路 `turns_prose_fts` 原始正文全文索引**：
   - 新增 100% 跨题材中性 `extractFtsBigrams(priorityText, secondaryText, 180)`（[src/shared/calendar.ts](../../../src/shared/calendar.ts)），将玩家输入、改写子查询与焦点人名置顶并过滤停用 2-gram，彻底根治旧版 `slice(0, 32)` 把玩家行动挤掉的严重漏召；
   - 在 [src/server/db/save-store.ts](../../../src/server/db/save-store.ts) 新增第 4 路 0ms 本地信号 `turns_prose_fts`（带自动懒回填 `ensureProseFtsIndexed()` 与写入/编辑同步，RRF 权重 `0.95`），连同 `notable_details_json`、`privateNotes` 一起纳入索引。
2. **索引与载荷彻底解耦 ＋ 时序升序铁律**：
   - 索引端：[src/server/llm/retrieval.ts](../../../src/server/llm/retrieval.ts) 补全 `keyActions / notableDetails / privateNotes / exactQuotes / commitments / infoTransfers` 完整富卡，Reranker 放宽至 `1600` 字、Jev 放宽至 `1200` 字（`state` `3600` 字）；场记输入放宽至 `16,000` 字，`summary` 弹性 `200–350` 字 + `notableDetails` 微锚点；
   - 载荷端：核心高相关命中（默认 Top-6 ＋ 同事件弧最新节点升级）直接从 SQLite `turns` 表拉出 **100% 完整无损历史原稿（含当时玩家行动）**直出给主笔，其余次相关节点输出完整富卡 ＋ 900 字上下文扩展原段；全部召回严格按 **`turnIndex` 升序排列**并声明较晚回合覆盖早期旧约。
3. **`6→12` 黄金丰满区 ＋ 全链路超时放宽**：
   - 默认滑窗升为 **`6→12`**（L2 卷宗守住 `450–600` 字轻骨架防 Context Rot，千轮约 `165` 卷）；放宽 `cseHistory(8)`、`activatedEntities(32)`、`epistemicFacts(100/100+24/80)`、`liveDirectory(80/40/24)`、`relations(24)`；
   - 全通道超时提升为 `Jev 20s / Embedding 30s / Rerank 35s / Rewrite 25s(思考自动45s) / Writer 300s / Chronicler 180s / L2 120s`。
4. **前端 6 路模型全可视化配置台 ＋ 实机浏览器 QA**：
   - [src/server/config.ts](../../../src/server/config.ts) 与 `/api/settings` 持久化全 6 路模型端点及丰满度参数至 gitignored `data/engine-settings.json`（保存即热重载并自动重置熔断器）；
   - [src/web/components/InspectorSettingsWorkspace.tsx](../../../src/web/components/InspectorSettingsWorkspace.tsx) 落地 6 张可编辑模型卡（含 `Qwen3-Reranker-8B/4B` 与 `Qwen3-14B(关思考·推荐)/Qwen3-30B-A3B/Qwen2.5-32B/复用logic` 快捷切换、一键复用硅基 Key、单路保存+测连通、三档滑窗与丰满度控件、透视镜 `无损原稿直出` / `原文FTS #N` 徽章），Chromium 实机 QA 0 控制台/网络报错（热切 `4B` 体检 `218ms` 通过后恢复默认 `8B`）。

### 6.2 二轮同源千轮基准纯净单并发（`concurrency = 1`）五组实验实测总表
- 数据集：[scripts/benchmarks/lib/p5-r2-dataset-lib.ts](../../../scripts/benchmarks/lib/p5-r2-dataset-lib.ts) + [scripts/benchmarks/build-p5-r2-dataset.ts](../../../scripts/benchmarks/build-p5-r2-dataset.ts) → `data/benchmarks/p5_r2_realistic_1000.sqlite`（1,000 轮、42 篇 2,500–3,300 字真实长文同源埋点融入《姜大人》416 章、165 卷 `6→12` L2 卷宗、4096 维真实向量、48 题 8 维度 `D/A/M/C/T/B/I/N`）；
- 原始报告：[data/benchmarks/p5-r2-eval-report.json](../../../data/benchmarks/p5-r2-eval-report.json)（Exp 1–5 对照）与 [data/benchmarks/p5-r2-final-prod48-report.json](../../../data/benchmarks/p5-r2-final-prod48-report.json)（三项生产暗雷根治后最终生产管线全量 48 题实测）：

| 实验与方案（单并发 `concurrency=1` · 990 可召回池 · 48 题 8 维度） | CoarseR | Pure R@16 | Arc R | NDCG@12 | C 因果 | T 全链(最新) | B 深埋 | I 隐式多意图 | 闲聊误报 | 超时 | P50 / P95 |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :-: | :---: |
| **Exp 1 · 旧 FTS32 + RRF36 → Jev(360)** | 96.3% | 92.8% | 95.1% | 0.934 | 86.7% | 100%(10/10) | 66.7%/100% | 100%/64.4% | 1/10 | 0 | 468 / 889ms |
| **Exp 1 · Fix-1 FTS 置顶 + Jev(1200)** | 98.6% | 96.0% | 96.0% | 0.962 | **100%** | 100%(10/10) | 66.7%/100% | 100%/82.2% | 1/10 | 0 | 487 / 1338ms |
| **Exp 1 · Fix-2 + `turns_prose_fts` 第 4 路** | 98.9% | 96.3% | 96.8% | 0.958 | **100%** | 100%(10/10) | 66.7%/100% | 100%/86.7% | 1/10 | 0 | 494 / 815ms |
| **Exp 2 · `RRF60 → RR8B(32, 1600)`** | 98.9% | 93.7% | 94.2% | 0.932 | 100% | 100%(10/10) | 33.3%/100% | 100%/86.7% | 1/10 | 0 | 2.61 / 3.83s (`RR 2.05/3.27s`) |
| **Exp 2 · `RRF80 → RR8B(36, 1600)` [默认]** | 98.9% | **94.6%** | **95.1%** | **0.948** | 100% | 100%(10/10) | 66.7%/100% | 100%/64.4% | 1/10 | 0 | 5.15 / 13.43s (`RR 4.01/12.09s`) |
| **Exp 2 · `RRF100 → RR8B(38, 1600)`** | 99.5% | 96.0% | 96.0% | 0.957 | 100% | 100%(10/10) | 66.7%/100% | 100%/82.2% | 1/10 | 0 | 7.36 / 20.32s (`RR 6.03/19.06s`) |
| **Exp 3 · `RR-4B × 420字(+Jev360)`** | 98.9% | 93.7% | 94.2% | 0.940 | 100% | 100%(10/10) | 66.7%/100% | 100%/53.3% | 1/10 | 0 | 2.37 / 4.40s (`RR 1.74/3.84s`) |
| **Exp 3 · `RR-4B × 1600字(+Jev1200)`** | 98.9% | 92.8% | 93.3% | 0.932 | 100% | 100%(10/10) | 33.3%/100% | 100%/75.6% | 1/10 | 0 | 2.43 / 5.11s (`RR 1.90/3.93s`) |
| **Exp 3 · `RR-8B × 420字(+Jev360)`** | 98.9% | 91.9% | 92.5% | 0.920 | 100% | 100%(10/10) | 33.3%/100% | 100%/64.4% | 1/10 | 0 | 2.93 / 4.13s (`RR 2.37/3.60s`) |
| **Exp 3 · `RR-8B × 1600字(+Jev1200)` [优胜]** | 98.9% | **94.6%** | **95.1%** | **0.948** | 100% | 100%(10/10) | 66.7%/100% | 100%/64.4% | 1/10 | 0 | 5.15 / 13.43s (`RR 4.01/12.09s`) |
| **Exp 4 · `Qwen3-30B-A3B-Inst [adaptive]`** | 99.1% | 96.0% | 96.8% | 0.960 | 100% | 93.3%(10/10) | 66.7%/100% | 100%/93.3% | 1/10 | **1** | 8.11 / 16.69s |
| **Exp 4 · `Qwen3-14B(no-think) [adaptive]` [新默认]** | **100.0%** | **96.8%** | **96.8%** | **0.967** | **100%** | **100%(10/10)** | 66.7%/100% | 100%/93.3% | 1/10 | **0** | **7.30 / 10.68s** |
| **Exp 4 · `step-5(low) [adaptive]`** | 100.0% | 96.8% | 96.8% | 0.966 | 100% | 100%(10/10) | 66.7%/100% | 100%/93.3% | 1/10 | 0 | 12.22 / 23.97s |
| **🏆 最终生产管线（补齐 3 项暗雷修复后全量 48 题实测）** | **100.0%** | **100.0%** | **100.0%** | **0.999** | **100%** | **100%(10/10)** | **100.0%** | **100.0%** | **0/10** | **0** | **8.12 / 15.09s（闲聊 0.48s）** |

> **关键量化结论**：
> - **最终生产管线 48/48 全量通关**：38/38 正例 **100.0% Pure Recall**（`NDCG@12 = 0.999`）、**38/38 深埋微细节针送达（100.0%）**、**48/48 严格时间升序**、**0/10 闲聊误报**（闲聊中位仅 `477ms`）、**0 超时**；
> - **`Qwen/Qwen3-14B (enable_thinking: false)` 全面反超 `Qwen3-30B-A3B-Instruct-2507` 与 `step-5(low)`**：单并发下 Coarse `100%`、T 全链 `100%`、`0` 超时、`P95 10.7s`（比 `30B-A3B` 快 `6s` 且无超时，比 `step-5` 快一倍），已升级为默认 `fastRewrite.model`；
> - **`Qwen/Qwen3-Reranker-8B × 1600字`** 精度领先 `8B-420`（`+2.7%`）与 `4B-1600`（`+1.8%`），锁定为默认质量档；`4B-1600`（重排中位仅 `1.9s`）在设置台保留一键极速切换。

### 6.3 二轮实测顺手抓获并根治的 3 大生产级深水暗雷
1. **暗雷 1 · `turns_prose_fts` 排名 `#1` 却被 Reranker 误杀（`B1/B2/B3`）**：摘要故意略写 3,000 字长文第 15 段深埋细节时，第 4 路 `turns_prose_fts` 已将目标 `T47` 排到 **990 轮第 `#1` 名**，但 Reranker 只看 `FloorMemory` 卡片打出 `0.000` 直接误杀。→ **根治**：在 `pass0-compiler.ts` 对 `proseFtsRank ≤ 12` 候选 0ms 提前抠出命中原段（`proseHitSnippetByTurnId`）贴入 Reranker 与 Jev 候选卡，实测 `T47` 重排分从 `0.000 → 0.9994`、`B_buried` 从 `66.7% → 100.0%`！
2. **暗雷 2 · 多意图快改写偶发漏拆某条子线索（大考 3 首次漏 `T910`）**：当单轮塞入 4 条独立线索时，快模型偶发漏掉第 4 条，且旧版多查询分支完全不搜玩家原话、连 `rerankQuery` 也丢弃了原话。→ **根治**：多查询分支追加 1 次 **0ms 本地原文 FTS + `turns_prose_fts` 保底锚点**，`rerankQuery` 始终保留玩家原话，`extractFtsBigrams` 放宽至 `180`、改写子查询放宽至 `1–5` 条（`max_tokens: 560`）。
3. **暗雷 3 · 跨场景切换时前两回无关长文淹没 Jev 终审（`C2` 得分 `0.78 → 0.23` 暴跌）**：`pass0-compiler.ts` 把前两回长达 `1,320` 字的无关旧场景正文直接塞进 `Jev` `queryContext`，导致玩家切场景复盘旧案时被无关正文稀释分数。→ **根治**：拆出行动优先去噪版 `cleanMemoryQueryContext`（仅附 ≤260 字上回尾声）并保持中性线索提示头 ＋ `EXPLICIT_NO_BUSINESS_RE` 0ms 显式拒谈闲聊闸门，`C2 / D3` 瞬间恢复 `100%` 且 `N1–N10` 保持 `0/10` 误报！

### 6.4 `6→12` Token 曲线与三场 1000 轮真主笔（`spark-x2.6`）端到端大考成绩
- 脚本与报告：[scripts/benchmarks/eval-p5-r2-writer-exams.ts](../../../scripts/benchmarks/eval-p5-r2-writer-exams.ts) → [data/benchmarks/p5-r2-writer-exams.v042-spark.json](../../../data/benchmarks/p5-r2-writer-exams.v042-spark.json)
- **`6→12` 黄金丰满区 Token 曲线**（0 重叠、0 缺口）：`200 轮`（32 卷 L2 + 8 轮窗）= `63,229 tok (21.1%)`｜`500 轮`（82 卷 L2 + 8 轮窗）= `90,939 tok (30.3%)`｜`999 轮`（165 卷 L2 + 9 轮窗 + 3 篇无损远古原稿）= `140,009 tok (46.7%)`。

| 真主笔大考（1000 轮深度 · `spark-x2.6` · `6→12` 滑窗） | 估算 / 真实 API Token（误差） | 首字 / 全文耗时 | 召回与无损原稿 | 核心核验项 | 结果 |
| :--- | :---: | :---: | :---: | :--- | :-: |
| **大考 1 · 时序覆盖防穿帮**（T1 秋税 3 阶段演进） | `142,915` / **`136,684`** (`4.56%`) | `15.7s` / `49.5s`（2,129 字） | `[42, 386, 812]`（3 篇整文） | 严格执行第 812 回（北门破土地庙 + 寒江雪满弓 + 虎头铜印 + 不带现银），明确作废旧茶坊/旧盐仓 | **7/7 ✅** |
| **大考 2 · 深埋 3,000 字微细节 ＋ `privateNotes`**（B1+B4） | `139,986` / **`134,055`** (`4.42%`) | `9.1s` / `45.3s`（2,373 字） | `[47, 578]`（2 篇整文） | 0 脑补写准老孙头缺半截无名指 + 三点梅花针眼 + 禁硫磺防发黑 + 外祖母名下 + 寅字暗库二号钥 + 紫檀砚盒 | **7/7 ✅** |
| **大考 3 · 四线算总账 ＋ 局部秘密信息差防火墙**（4 人同场） | `151,424` / **`144,635`** (`4.69%`) | `16.8s` / `60.6s`（3,020 字） | `[66,156,412,540,728,824,892,910]`（4 篇整文） | 明面写准青竹坊清铮居 + 红漆匣墨梅私章；暗心理记准宣德四年缺页压痕 + 慈恩寺青瓷笔洗；陆荷/林惊鹤 **0 泄密** | **6/6 ✅** |

### 6.5 最终锁定的生产默认参数（`DreamForge v0.4.2`）
- **滑窗与卷宗**：`windowMinTurns = 6`、`windowBatchSize = 6`（`6→12` 轮完整高清正文；L2 卷宗维持 `450–600` 字轻骨架里程碑体）；
- **记忆精排与改写**：`memoryRerankMode = 'tiered_auto'`（`≤36` 直投 Jev / `37–160` 走四路 `RRF36→Jev` / `>160` 升挡宽漏斗 `四路 RRF80 → Qwen/Qwen3-Reranker-8B(Top-36, 1600字) → Jev(1200字)` ＋ `proseHitSnippet` 透传）＋ `queryRewriteMode = 'adaptive'`（默认 `Qwen/Qwen3-14B` `enable_thinking: false`，0ms 显式拒谈/纯闲聊闸门 + 软降级保护 + 0ms 原文保底锚点）；
- **载荷送达**：`fullProseTopK = 6`（核心高相关命中 100% 完整无损原稿直出，余下附 900 字上下文钻取 `rich_900`，强制按 `turnIndex` 升序排列）；
- **回归全绿**：`pnpm run typecheck && pnpm run build` 0 错；Phase 3（4/4）、Phase 4（5/5）、Phase 5（4/4，49 源码文件 0 硬编码，原 ST 产线 100% 冻结完好）。
