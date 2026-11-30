import { toChineseBigrams } from '../../shared/calendar.js';
import { selectActiveOpenLoops } from '../../shared/open-loops.js';
import { sanitizeProseForPrompt } from '../../shared/text-rules.js';
import { cleanEntityDisplayName } from '../../shared/world-capabilities.js';
import type {
  FloorMemoryRecord,
  LiveWorldState,
  OpenLoopItem,
  QueryRewriteMode,
  TurnRecord,
  WorldPackEntity,
} from '../../shared/types.js';
import { getEngineConfig } from '../config.js';
import { loggedFetch } from '../logger.js';
import { callAnthropicJson } from './anthropic.js';

export interface QueryRewriteResult {
  mode: QueryRewriteMode;
  needsLongTermRecall: boolean;
  /** 软降级信号：LLM 判不需长记忆但规则未认定为纯闲聊，下游应走快速 RRF36→Jev 兜底而非硬跳过（防误杀极隐蔽隐喻） */
  softGateDowngrade?: boolean;
  rewrittenQueries: string[];
  augmentedSurface: string;
  focusEntities: string[];
  latencyMs: number;
  usedModel?: string;
  thinkingChars?: number;
  outputTokens?: number;
  error?: string;
}

const PRONOUN_OR_VAGUE_REF_RE =
  /(她|他|它|那位|那人|这人|对方|先前|之前|上次|当初|那回|那件事|那个约定|那份|那枚|那张|那封|那句|那处|那桩|那东西|暗号|口令|暗记|密码|密语|信物|退路|线索|旧账|旧事|旧案|旧物|约定|承诺|答应|说过|提过|照旧|按规矩|老样子|兑现|履约|改口|反悔|变卦)/;

const MULTI_INTENT_CUE_RE =
  /(以及|同时|一并|顺便|外加|另外|一则.*二则|先.*再|不仅.*还|还有|两桩|三桩|两件|三件|两条|三条|两起|并案|一起)/;

const IDLE_CHITCHAT_HINT_RE =
  /^[^？?]{0,90}(?:泡[一]?壶|喝杯?茶|喝杯?咖啡|喝杯?奶茶|温[一]?壶[^？?]{0,12}酒|翻半本闲书|看[半一]?本闲书|刷(?:会儿)?手机|打(?:会儿)?游戏|看(?:场)?电影|听(?:会儿)?歌|逛(?:会儿)?街|遛(?:会儿)?弯|吹吹风|晒太阳|赏[花桂月雪梅景]|发会?儿呆|歇歇|小憩|休息|放松|打个盹|散散步|吃[点顿]点心|吃顿舒心饭|纯粹[^？?]{0,12}(?:听雪|闲聊|聊天|喝茶|喝咖啡|赏)|听雪[^？?]{0,12}(?:闲聊|煮梅酒)|煮梅酒|逗逗[^？?]{0,8}猫|懒得管|一概不管|不管外[面头]|不办任何公干|不办正事|不聊工作|不谈公事|不管公事|半句[^？?]{0,16}也不提)[^？?]{0,90}$/;

const EXPLICIT_NO_BUSINESS_RE =
  /(?:绝不提|不许提|别提|半句[^。！!？?]{0,16}(?:也不提|不谈)|一个字都不(?:许)?提|不问任何|不聊任何(?:正事|工作|公事)|既不找[^。！!？?]{0,16}也不问|纯(?:粹)?(?:闲聊|歇|休息|赏|聊|请|为看|陪|听雪|散步|喝咖啡)[^？?]{0,30}(?:不提|不谈|不翻|不管|不问|不聊|闲聊|趣事))/;

/**
 * 100% 跨题材中性的自适应触发判别器（Phase 5 Round 2 升级）：
 * - 小池 ≤36 走 0ms 直通；
 * - 玩家明确声明不提旧账/不办正事或纯居家休闲且无回溯指代词时直接走 0ms 规则闸门；
 * - 长档在多意图、模糊代词/隐式旧约回溯（长度 ≥6 即可触发，覆盖“按她上次说的办”等短句）、或复杂长句时触发改写。
 */
export function shouldTriggerAdaptiveRewrite(
  userInput: string,
  poolSize: number,
  smallPoolLimit = 36,
): boolean {
  if (poolSize <= smallPoolLimit) return false;
  const trimmed = userInput.trim();
  if (!trimmed) return false;
  if (EXPLICIT_NO_BUSINESS_RE.test(trimmed) && !/[？?]/.test(trimmed)) return false;
  if (IDLE_CHITCHAT_HINT_RE.test(trimmed) && !PRONOUN_OR_VAGUE_REF_RE.test(trimmed)) return false;

  const hasMultiIntent =
    MULTI_INTENT_CUE_RE.test(trimmed) ||
    (trimmed.match(/[？?]/g) || []).length >= 2 ||
    (trimmed.match(/[；;、]/g) || []).length >= 2;
  const hasVagueRef = PRONOUN_OR_VAGUE_REF_RE.test(trimmed) && trimmed.length >= 6;
  const isComplexLong = trimmed.length >= 42;
  return hasMultiIntent || hasVagueRef || isComplexLong;
}

/**
 * 0ms 规则补全：利用上轮在场人物、WorldPack 别名表与活跃未决事项，将代词/隐含对象无幻觉补全进查询面。
 */
export function buildRuleAugmentedQuery(params: {
  userInput: string;
  location: string;
  recentTurns: TurnRecord[];
  state: LiveWorldState;
  entities?: WorldPackEntity[];
  activeOpenLoops?: OpenLoopItem[];
  prevPresentEntities?: string[];
}): QueryRewriteResult {
  const startedAt = Date.now();
  const { userInput, location, recentTurns, state, entities = [], activeOpenLoops = [], prevPresentEntities = [] } =
    params;

  const recentText = recentTurns
    .slice(-2)
    .map((t) => `${t.userInput ? `${t.userInput}\n` : ''}${sanitizeProseForPrompt(t.proseText).slice(-600)}`)
    .join('\n');

  const knownCharNames = Object.keys(state.characters);
  const activeWorldEntityNames = Object.values(state.worldEntities || {})
    .filter((we) => we.status === 'active' && we.name.trim().length >= 2)
    .map((we) => we.name.trim());
  const allKnownNames = Array.from(new Set([...knownCharNames, ...activeWorldEntityNames]));
  const directHits = new Set<string>();
  const aliasToCanonical = new Map<string, string>();
  const canonicalToAliases = new Map<string, string[]>();

  for (const e of entities) {
    const canonical = e.mvuNames[0] || cleanEntityDisplayName(e);
    const allNames = Array.from(
      new Set([...(canonical ? [canonical] : []), ...e.mvuNames, ...e.aliases].filter((x) => x && x.length >= 2)),
    );
    if (canonical) canonicalToAliases.set(canonical, allNames);
    for (const alias of allNames) {
      aliasToCanonical.set(alias, canonical);
    }
  }

  for (const name of allKnownNames) {
    if (userInput.includes(name)) directHits.add(name);
  }
  for (const [alias, canonical] of aliasToCanonical.entries()) {
    if (userInput.includes(alias)) {
      directHits.add(canonical);
    }
  }

  // 若玩家输入含代词/回溯指代词，将上轮在场人物补全进焦点集合（绝不凭空编造未出场人物）
  const hasVagueRef = PRONOUN_OR_VAGUE_REF_RE.test(userInput);
  const recentHits = new Set<string>(prevPresentEntities.filter((n) => n && n !== state.protagonist.name));
  for (const name of allKnownNames) {
    if (name !== state.protagonist.name && recentText.includes(name)) {
      recentHits.add(name);
    }
  }

  const focusSet = new Set<string>(directHits);
  if (hasVagueRef || focusSet.size === 0) {
    for (const r of recentHits) focusSet.add(r);
  }

  // 收集与焦点实体相关的别名，扩展 Bigram 召回面
  const expandedAliases: string[] = [];
  for (const f of focusSet) {
    const als = canonicalToAliases.get(f);
    if (als) {
      for (const a of als.slice(0, 4)) {
        if (a !== f && !userInput.includes(a)) expandedAliases.push(a);
      }
    }
  }

  // 检查是否与活跃 Open Loops 有显著关键词重合（≥2 个 2-gram 命中或直接包含标题片段）
  const inputBigrams = new Set(toChineseBigrams(userInput).split(/\s+/).filter((x) => x.length >= 2));
  const matchedLoops: string[] = [];
  for (const loop of activeOpenLoops) {
    const loopBigrams = toChineseBigrams(`${loop.title} ${loop.counterparty || ''} ${loop.detail.slice(0, 40)}`)
      .split(/\s+/)
      .filter((x) => x.length >= 2);
    let overlap = 0;
    for (const bg of loopBigrams) {
      if (inputBigrams.has(bg)) overlap += 1;
    }
    if (overlap >= 2 || (loop.counterparty && focusSet.has(loop.counterparty) && hasVagueRef)) {
      matchedLoops.push(`${loop.title}${loop.counterparty ? `(${loop.counterparty})` : ''}`);
    }
  }

  const focusList = [...focusSet].slice(0, 8);
  const augParts = [userInput.trim()];
  if (focusList.length > 0) augParts.push(`关联人物：${focusList.join('、')}`);
  if (expandedAliases.length > 0) augParts.push(`别称线索：${expandedAliases.slice(0, 8).join('、')}`);
  if (matchedLoops.length > 0) augParts.push(`相关未决：${matchedLoops.slice(0, 3).join('；')}`);
  if (location) augParts.push(`地点：${location}`);

  const augmented = augParts.join(' ｜ ');
  const trimmedInput = userInput.trim();
  const explicitNoBusiness = EXPLICIT_NO_BUSINESS_RE.test(trimmedInput) && !/[？?]/.test(trimmedInput);
  const looksPureIdle =
    explicitNoBusiness ||
    (!hasVagueRef &&
      directHits.size === 0 &&
      matchedLoops.length === 0 &&
      IDLE_CHITCHAT_HINT_RE.test(trimmedInput));

  return {
    mode: 'rule_0ms',
    needsLongTermRecall: !looksPureIdle,
    rewrittenQueries: [augmented],
    augmentedSurface: augmented,
    focusEntities: focusList,
    latencyMs: Date.now() - startedAt,
  };
}

/**
 * 独立非推理快模型 Query Rewrite（Round 2 升维）：
 * - 默认超时放宽至 25s（若配置为思考模型自动抬升至 45s），杜绝排队误降级；
 * - 强化对「零历史关键词、纯靠前两轮语境唤醒」与「时序演进旧约变更」的拆解能力；
 * - 保留软降级闸门防误杀极隐蔽隐喻。
 */
export async function rewriteMemoryQueryWithFastLlm(params: {
  userInput: string;
  location: string;
  recentTurns: TurnRecord[];
  state: LiveWorldState;
  entities?: WorldPackEntity[];
  activeOpenLoops?: OpenLoopItem[];
  prevPresentEntities?: string[];
  timeoutMs?: number;
  modeLabel?: QueryRewriteMode;
  /** turn = 主线写作检索；copilot = 戏外考据提问（强制全量召回，不设闸门） */
  mode?: 'turn' | 'copilot';
  signal?: AbortSignal;
}): Promise<QueryRewriteResult> {
  const startedAt = Date.now();
  const cfg = getEngineConfig();
  const ruleFallback = buildRuleAugmentedQuery(params);
  const modeLabel: QueryRewriteMode = params.modeLabel || 'fast_llm';
  const isCopilot = params.mode === 'copilot';

  if (params.signal?.aborted) {
    return { ...ruleFallback, mode: modeLabel, error: 'aborted' };
  }

  const hasFastRewrite = Boolean(cfg.fastRewrite.apiKey);
  const hasLogicFallback = Boolean(cfg.logic.apiKey);
  if (!hasFastRewrite && !hasLogicFallback) {
    return { ...ruleFallback, mode: modeLabel, error: 'missing_fast_rewrite_and_logic_api_key' };
  }

  const recentDigest = params.recentTurns
    .slice(-2)
    .map((t) => {
      const cleanProse = sanitizeProseForPrompt(t.proseText);
      const tail = cleanProse.length > 520 ? cleanProse.slice(-520) : cleanProse;
      return `[第${t.turnIndex}回]${t.userInput ? ` 玩家:${t.userInput.slice(0, 120)} |` : ''} ${tail}`;
    })
    .join('\n');

  const knownPresent = Array.from(
    new Set([
      ...(params.prevPresentEntities || []),
      ...ruleFallback.focusEntities,
    ]),
  ).slice(0, 10);

  const aliasHints = (params.entities || [])
    .filter((e) => {
      const displayName = cleanEntityDisplayName(e);
      return (
        e.aliases.length > 0 &&
        (e.mvuNames.some((n) => knownPresent.includes(n)) ||
          (displayName && knownPresent.includes(displayName)) ||
          e.aliases.some((a) => params.userInput.includes(a)))
      );
    })
    .slice(0, 12)
    .map((e) => `${e.mvuNames[0] || cleanEntityDisplayName(e)}(别名:${e.aliases.slice(0, 4).join('/')})`)
    .join('；');

  const prioritizedLoops = selectActiveOpenLoops(
    params.activeOpenLoops && params.activeOpenLoops.length > 0
      ? params.activeOpenLoops
      : params.state.openLoops,
    params.state.world.elapsedDays,
    15,
  ).active;
  const loopDigest = prioritizedLoops
    .map((l) => `${l.title}${l.counterparty ? `(${l.counterparty})` : ''}`)
    .join('；');

  const systemPrompt = isCopilot
    ? `你是长篇交互小说的「戏外考据检索改写器」。玩家正站在故事之外向陪聊搭子提问、复盘或推演，可能跨地区、跨数十上百回考据旧案。只输出一行严格合法 JSON，绝不输出 Markdown 代码块或任何多余文字。
任务：
1. 玩家提问一律需要回溯长期历史记忆（needsLongTermRecall 恒为 true），绝不判定为闲聊而跳过检索。
2. 将提问中的代词（她/他/那位/上次/那东西）与别称还原为上下文已存在的规范名，并按所有独立线索逐一拆成 1-5 条精炼检索子查询（每条 12-45 字，不可合并遗漏任何独立事件、地点、物件、承诺、暗线秘密或人物关系）。
3. 若提问涉及「接下来怎么办 / 怎么破局」，请同时拆出与当前局面相关的旧承诺、旧恩怨、未决线索与关键人物的检索词。
4. 硬禁令：严禁脑补未在下方上下文出现的新人名、地名或剧情事实！
JSON 格式：{"needsLongTermRecall":true,"rewrittenQueries":["..."],"focusEntities":["..."]}`
    : `你是长篇交互小说的记忆检索前置改写器。只输出一行严格合法 JSON，绝不输出 Markdown 代码块或任何多余文字。
任务：
1. 判断玩家本轮行动是否需要回溯「长期历史记忆」（如旧承诺、暗号、旧案、远期恩怨、过去约定及后续改期/翻脸变更、跨轮因果链、旧物来源、人物暗算与微细节）。
   注意：
   - 即使玩家本轮措辞极短或不含历史关键词，只要其明显是在呼应「近两回尾声」中刚刚提到的旧人、旧物、旧约或悬念，也必须设 needsLongTermRecall=true，并从近两回上下文提炼出具体检索线索！
   - 若玩家仅在当下闲聊、吃喝歇息、赏景，或明确声明“不办正事/不提旧账”，即使出现了熟人或地名，必须设 needsLongTermRecall=false。
2. 若需要回溯，将输入中的代词（她/他/那位/上次/那东西）与别称还原为上下文已存在的规范名，并按所有独立线索逐一拆成 1-5 条精炼检索子查询（每条 12-45 字，不可合并遗漏任何独立事件、地点、物件、承诺或暗线秘密），用于并发向量与全文检索；涉及旧约履约/变更时请把“初约、变更与最新方案”一并囊括进检索词。
3. 硬禁令：严禁脑补未在下方上下文出现的新人名、地名或剧情事实！
JSON 格式：{"needsLongTermRecall":boolean,"rewrittenQueries":["..."],"focusEntities":["..."]}`;

  const userPrompt = isCopilot
    ? `当前地点：${params.location}
已知人物：${knownPresent.join('、') || '无'}
${aliasHints ? `别名对照：${aliasHints}\n` : ''}${loopDigest ? `活跃未决事项：${loopDigest}\n` : ''}最近正文尾声（仅辅助还原代词，不代表提问重心）：
${recentDigest || '无'}

玩家戏外提问：${params.userInput}`
    : `地点：${params.location}
近期在场/提及人物：${knownPresent.join('、') || '无'}
${aliasHints ? `别名对照：${aliasHints}\n` : ''}${loopDigest ? `活跃未决事项：${loopDigest}\n` : ''}近两回尾声：
${recentDigest || '无'}

玩家本轮行动：${params.userInput}`;

  const buildOutput = (
    parsed: { needsLongTermRecall?: boolean; rewrittenQueries?: string[]; focusEntities?: string[] },
    usedModel: string,
    outputTokens?: number,
  ): QueryRewriteResult => {
    const modelNeedsRecall = typeof parsed.needsLongTermRecall === 'boolean' ? parsed.needsLongTermRecall : true;
    const queries = Array.isArray(parsed.rewrittenQueries)
      ? parsed.rewrittenQueries.map((q) => String(q || '').trim()).filter(Boolean).slice(0, 5)
      : [];
    const focus = Array.isArray(parsed.focusEntities)
      ? parsed.focusEntities.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 8)
      : ruleFallback.focusEntities;

    // 软降级保护：仅当规则也判定为纯闲聊时才允许硬跳过；若模型判 false 但规则未判纯闲聊，降级走快 RRF→Jev 兜底防误杀隐喻
    // copilot 戏外考据模式强制全量召回，绝不允许闸门跳过
    const hardSkip = !isCopilot && !modelNeedsRecall && !ruleFallback.needsLongTermRecall;
    const softGateDowngrade = !isCopilot && !modelNeedsRecall && ruleFallback.needsLongTermRecall;
    const finalQueries = queries.length > 0 ? queries : [ruleFallback.augmentedSurface];

    return {
      mode: modeLabel,
      needsLongTermRecall: isCopilot ? true : !hardSkip,
      softGateDowngrade: isCopilot ? false : softGateDowngrade,
      rewrittenQueries: finalQueries,
      augmentedSurface: `${params.userInput.trim()}\n${finalQueries.join('\n')}`,
      focusEntities: Array.from(new Set([...focus, ...ruleFallback.focusEntities])).slice(0, 10),
      latencyMs: Date.now() - startedAt,
      usedModel,
      outputTokens,
    };
  };

  try {
    if (hasFastRewrite && cfg.fastRewrite.protocol === 'openai') {
      const ep = cfg.fastRewrite;
      const isThinkingModel = !ep.disableThinking && /(?:step-5|r1|qwq|thinking|reasoner)/i.test(ep.model);
      const resolvedTimeout =
        params.timeoutMs ?? (isThinkingModel ? Math.max(45_000, ep.timeoutMs) : ep.timeoutMs || 25_000);
      const res = await loggedFetch('fast_rewrite', ep.baseUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${ep.apiKey}`,
        },
        body: JSON.stringify({
          model: ep.model,
          temperature: 0.1,
          max_tokens: 560,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          ...(ep.disableThinking ? { enable_thinking: false } : {}),
        }),
        signal: params.signal
          ? AbortSignal.any([AbortSignal.timeout(resolvedTimeout), params.signal])
          : AbortSignal.timeout(resolvedTimeout),
      });
      if (!res.ok) {
        throw new Error(`fast_rewrite HTTP ${res.status}`);
      }
      const body = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
        usage?: { completion_tokens?: number };
      };
      const raw = (body.choices?.[0]?.message?.content || '').trim();
      const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
      const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
      const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : cleaned) as {
        needsLongTermRecall?: boolean;
        rewrittenQueries?: string[];
        focusEntities?: string[];
      };
      return buildOutput(parsed, ep.model, body.usage?.completion_tokens);
    }

    const endpoint = hasFastRewrite ? cfg.fastRewrite : cfg.logic;
    const baseTimeout = hasFastRewrite ? cfg.fastRewrite.timeoutMs : cfg.logic.timeoutMs;
    const resolvedTimeout = params.timeoutMs ?? Math.max(45_000, baseTimeout || 45_000);
    const res = await callAnthropicJson<{
      needsLongTermRecall?: boolean;
      rewrittenQueries?: string[];
      focusEntities?: string[];
    }>({
      endpoint,
      system: [{ text: systemPrompt }],
      messages: [{ role: 'user', content: userPrompt }],
      effort: cfg.logic.fastEffort,
      timeoutMs: resolvedTimeout,
      signal: params.signal,
    });
    return buildOutput(res.data, endpoint.model, res.usage.outputTokens);
  } catch (err) {
    return {
      ...ruleFallback,
      mode: modeLabel,
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * 证据粒度增强：段落级上下文原文钻取（0ms 本地计算，用于补足次相关/事件弧 FloorMemory 的长文深埋细节）：
 * - 当 `snippetMaxChars >= 500`（默认丰满模式 900 字）时，自动向命中段落前后扩展紧邻语境段，不再断章取义；
 * - 同时融合 `notableDetails` 与 `privateNotes` 作为定位锚点，大幅提高 3,000 字长文深埋针的命中率。
 */
export function extractFuzzyProseSnippets(params: {
  queryText: string;
  memories: FloorMemoryRecord[];
  proseByTurnId: Map<string, string>;
  maxPerMemory?: number;
  snippetMaxChars?: number;
}): Array<{
  turnId: string;
  turnIndex: number;
  snippet: string;
  overlapScore: number;
}> {
  const maxPerMemory = params.maxPerMemory ?? 2;
  const snippetMaxChars = params.snippetMaxChars ?? 900;
  const expandNeighbors = snippetMaxChars >= 500;
  const queryBigrams = new Set(
    toChineseBigrams(params.queryText)
      .split(/\s+/)
      .filter((bg) => bg.length >= 2),
  );
  if (queryBigrams.size === 0) return [];

  const out: Array<{ turnId: string; turnIndex: number; snippet: string; overlapScore: number }> = [];

  for (const mem of params.memories) {
    const prose = params.proseByTurnId.get(mem.turnId);
    if (!prose || prose.length < 40) continue;

    const paragraphs = prose
      .split(/\n+/)
      .map((p) => p.trim())
      .filter((p) => p.length >= 12 && !/^〔.*〕$/.test(p));
    if (paragraphs.length === 0) continue;

    const memAnchorBigrams = new Set(
      toChineseBigrams(
        [
          ...mem.exactQuotes.map((q) => q.quote),
          ...mem.commitments,
          ...mem.keyActions.map((a) => `${a.actor} ${a.action} ${a.outcome}`),
          ...(mem.notableDetails || []),
          mem.privateNotes || '',
        ].join(' '),
      )
        .split(/\s+/)
        .filter((bg) => bg.length >= 2),
    );

    const scored = paragraphs
      .map((para, idx) => {
        const pBigrams = toChineseBigrams(para).split(/\s+/).filter((bg) => bg.length >= 2);
        if (pBigrams.length === 0) return { idx, para, score: 0 };
        const uniquePB = new Set(pBigrams);
        let qHits = 0;
        let anchorHits = 0;
        for (const bg of uniquePB) {
          if (queryBigrams.has(bg)) qHits += 1;
          if (memAnchorBigrams.has(bg)) anchorHits += 1;
        }
        const norm = Math.sqrt(Math.max(8, uniquePB.size));
        const score = (qHits * 1.5 + anchorHits * 0.55) / norm;
        return { idx, para, score };
      })
      .filter((x) => x.score > 0.16)
      .sort((a, b) => b.score - a.score);

    const usedIndices = new Set<number>();
    let added = 0;
    for (const s of scored) {
      if (added >= maxPerMemory) break;
      if (usedIndices.has(s.idx)) continue;

      let text = s.para;
      usedIndices.add(s.idx);

      if (expandNeighbors && text.length < snippetMaxChars) {
        // 先尝试并入紧随其后的下一段（承接回应/细节补充），若仍有余量再并入前一段
        if (s.idx + 1 < paragraphs.length && !usedIndices.has(s.idx + 1)) {
          const nextPara = paragraphs[s.idx + 1];
          if (text.length + nextPara.length + 1 <= snippetMaxChars) {
            text = `${text}\n${nextPara}`;
            usedIndices.add(s.idx + 1);
          }
        }
        if (s.idx - 1 >= 0 && !usedIndices.has(s.idx - 1)) {
          const prevPara = paragraphs[s.idx - 1];
          if (prevPara.length + text.length + 1 <= snippetMaxChars) {
            text = `${prevPara}\n${text}`;
            usedIndices.add(s.idx - 1);
          }
        }
      }

      out.push({
        turnId: mem.turnId,
        turnIndex: mem.turnIndex,
        snippet: text.length > snippetMaxChars ? `${text.slice(0, snippetMaxChars)}…` : text,
        overlapScore: Number(s.score.toFixed(3)),
      });
      added += 1;
    }
  }

  return out;
}
