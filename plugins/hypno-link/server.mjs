/**
 * HYPNO·LINK 服务端插件入口（server.mjs）。
 * 类型参考：plugins/dreamforge-plugin.d.ts（DreamForgeServerSdk）。
 * @typedef {import('../dreamforge-plugin.js').DreamForgeServerSdk} ServerSdk
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  compileTurnPayload,
  sanitizeConfig,
  sanitizeSettings,
  mergeConfigPatch,
  normalizeSessionState,
  clearAllSlots,
  clearIntroState,
  hasAnySlotEffect,
} from './shared/rules.mjs';

const HEART_SLOT = 'hypno-heart';
const HEART_TITLE = '潜意识心声';
const HEART_SYSTEM = '你是文字冒险游戏中的“潜意识心声”生成器。只输出角色内心深处一闪而过的第一人称心声文本，简洁、含蓄，1–3 句；不写旁白、不加标题、不照抄正文原句。';

/** @type {ServerSdk | null} */
let sdkRef = null;
const state = {
  active: false,
  config: sanitizeConfig(null),
  configPath: '',
  configDir: '',
  writeChain: Promise.resolve(),
  headChain: Promise.resolve(),
  offs: [],
};

function httpError(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function emptyArgsOk(args) {
  if (args === null || args === undefined) return {};
  if (!isPlainObject(args)) throw httpError(400, 'BAD_REQUEST', '参数必须为 JSON 对象');
  return args;
}

function requireObject(args) {
  if (!isPlainObject(args)) throw httpError(400, 'BAD_REQUEST', '参数必须为 JSON 对象');
  return args;
}

function loadInitialConfig(df) {
  const configPath = path.join(df.dataDir, 'config.json');
  try {
    if (!fs.existsSync(configPath)) return sanitizeConfig(null);
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    return sanitizeConfig(raw);
  } catch (err) {
    df.log.warn('hypno-link 配置文件损坏或不可读，已回落默认规则库', {
      error: err instanceof Error ? err.message : String(err),
    });
    return sanitizeConfig(null);
  }
}

function enqueueConfigUpdate(buildNext) {
  const df = sdkRef;
  if (!df) return Promise.reject(httpError(502, 'PLUGIN_NOT_ACTIVE', '插件未激活'));
  const run = state.writeChain.then(async () => {
    const next = await buildNext(state.config);
    const serialized = JSON.stringify(next, null, 2);
    await fs.promises.mkdir(state.configDir, { recursive: true });
    const tmp = path.join(
      state.configDir,
      `.config.tmp_${process.pid}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    );
    try {
      await fs.promises.writeFile(tmp, serialized, 'utf8');
      await fs.promises.rename(tmp, state.configPath);
    } catch (err) {
      await fs.promises.unlink(tmp).catch((cleanupErr) => {
        df.log.warn('hypno-link 清理配置临时文件失败', { error: String(cleanupErr) });
      });
      throw err;
    }
    state.config = next;
    return next;
  });
  state.writeChain = run.then(() => undefined, () => undefined);
  return run;
}

async function broadcastConfig(config) {
  const df = sdkRef;
  if (!df) return;
  try {
    await df.pushToClient({ type: 'config_updated', config });
  } catch (err) {
    df.log.warn('hypno-link 配置更新广播失败', { error: err instanceof Error ? err.message : String(err) });
  }
}

function enqueueHeadTask(task) {
  const run = state.headChain.catch(() => undefined).then(task);
  state.headChain = run.then(() => undefined, () => undefined);
  return run;
}

function cleanHeartText(raw) {
  let text = String(raw || '').trim();
  text = text.replace(/^```[a-zA-Z]*\s*/, '').replace(/\s*```$/, '').trim();
  if (!text) return '';
  text = text.replace(/^(?:潜意识)?心声[：:]\s*/, '').trim();
  if (!text) return '';
  if ((text.startsWith('“') && text.endsWith('”')) || (text.startsWith('"') && text.endsWith('"'))) {
    text = text.slice(1, -1).trim();
  }
  return text.slice(0, 1200);
}

async function readTurnSession(df, saveId, turnId) {
  const states = await df.saves.getPluginStates(saveId, { turnId });
  const s01 = Array.isArray(states) ? states.find((s) => s.stateKey === '01_state') : null;
  return normalizeSessionState(s01?.value);
}

async function requestHeartText(df, turn, session) {
  const settings = sanitizeSettings(df.settings);
  const compiled = compileTurnPayload({ session, settings, config: state.config });
  const stateOp = compiled.pluginStateOps.find((op) => op.stateKey === '01_state');
  const stateText = stateOp && typeof stateOp.promptText === 'string' ? stateOp.promptText : '';
  const prose = String(turn.proseText || '').trim();
  const excerpt = prose.length > 1600 ? prose.slice(-1600) : prose;
  const prompt = [
    '【当前剧情片段】',
    excerpt || '（本回合暂无正文）',
    '',
    '【催眠与暗示状态】',
    stateText || '暂无生效术式或剧情引入。',
    '',
    '请写出此刻角色潜意识深处一闪而过的心声：',
  ].join('\n');
  const res = await df.llm.generate({
    endpoint: settings.heartEndpoint === 'logic' ? 'logic' : 'fastRewrite',
    system: HEART_SYSTEM,
    messages: [{ role: 'user', content: prompt }],
    maxTokens: 240,
    temperature: 0.75,
    timeoutMs: 30000,
  });
  const rawText = res && typeof res === 'object' && typeof res.text === 'string' ? res.text : '';
  return cleanHeartText(rawText);
}

async function generateAndAttachHeart({ saveId, turnId, manual }) {
  const df = sdkRef;
  if (!df || !state.active) throw httpError(502, 'PLUGIN_NOT_ACTIVE', '插件未激活');
  let meta = null;
  try {
    meta = await df.saves.getMeta(saveId);
  } catch (err) {
    throw httpError(404, 'NOT_FOUND', `存档不存在：${saveId}`);
  }
  if (!meta) throw httpError(404, 'NOT_FOUND', `存档不存在：${saveId}`);
  const turn = await df.saves.getTurn(saveId, turnId);
  if (!turn) throw httpError(404, 'NOT_FOUND', `目标回合不存在：${turnId}`);
  const session = await readTurnSession(df, saveId, turnId);
  const token = await df.tasks.createToken({
    saveId,
    turnId,
    slotKey: HEART_SLOT,
    invalidationPolicy: 'prose_bound',
  });
  let heartText = '';
  try {
    heartText = await requestHeartText(df, turn, session);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (manual) throw httpError(502, 'LLM_FAILED', `潜意识心声生成失败：${message}`);
    df.log.warn('hypno-link 异步心声生成失败', { saveId, turnId, error: message });
    return null;
  }
  if (!heartText) {
    if (manual) throw httpError(502, 'LLM_FAILED', '潜意识心声生成返回空响应');
    df.log.warn('hypno-link 心声生成返回空响应，已跳过附件写入', { saveId, turnId });
    return null;
  }
  const result = await df.turn.attach({
    saveId,
    turnId,
    taskToken: token,
    slotKey: HEART_SLOT,
    kind: 'markdown',
    invalidationPolicy: 'prose_bound',
    title: HEART_TITLE,
    textContent: heartText,
    expectedProseVersion: turn.proseVersion,
    meta: { source: 'hypno-link', manual: Boolean(manual) },
  });
  if (!result || result.ok !== true) {
    const code = result && typeof result.code === 'string' ? result.code : 'ATTACH_FAILED';
    if (code === 'STALE_TASK_TOKEN' || code === 'STALE_PROSE_VERSION') {
      if (manual) return { ok: false, code };
      return null;
    }
    if (manual) throw httpError(502, code, result?.error || '潜意识心声附件写入失败');
    df.log.warn('hypno-link 心声附件写入失败', { saveId, turnId, code, error: result?.error });
    return null;
  }
  try {
    await df.pushToClient({ type: 'heart_ready', saveId, turnId, attachment: result.attachment, heartText });
  } catch (err) {
    df.log.warn('hypno-link 心声广播失败', { error: err instanceof Error ? err.message : String(err) });
  }
  if (manual) return { ok: true, attachment: result.attachment, heartText };
  return null;
}

async function handleHeartEvent(event) {
  const df = sdkRef;
  if (!df || !state.active) return;
  const settings = sanitizeSettings(df.settings);
  if (settings.extractHeart !== true) return;
  const saveId = event && typeof event.saveId === 'string' ? event.saveId.trim() : '';
  const turnId = event && typeof event.turnId === 'string' ? event.turnId.trim() : '';
  if (!saveId || !turnId) return;
  try {
    const turn = await df.saves.getTurn(saveId, turnId);
    if (!turn) return;
    const states = await df.saves.getPluginStates(saveId, { turnId });
    const s01 = Array.isArray(states) ? states.find((s) => s.stateKey === '01_state') : null;
    const session = normalizeSessionState(s01?.value);
    const contexts = turn.actionIntent && Array.isArray(turn.actionIntent.extensionContexts)
      ? turn.actionIntent.extensionContexts
      : [];
    const hasOwnContext = contexts.some(
      (item) => item && item.extensionId === df.pluginId && item.source === 'application_plugin',
    );
    if (!hasAnySlotEffect(session) && !session.introPending && !hasOwnContext) return;
    await generateAndAttachHeart({ saveId, turnId, manual: false });
  } catch (err) {
    df.log.warn('hypno-link 异步心声管线异常', {
      saveId,
      turnId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

function validateClearArgs(args) {
  const src = requireObject(args);
  const saveId = typeof src.saveId === 'string' ? src.saveId.trim() : '';
  const expectedHeadTurnId = typeof src.expectedHeadTurnId === 'string' ? src.expectedHeadTurnId.trim() : '';
  const mode = src.mode;
  const et = src.expectedTimelineRevision;
  const ec = src.expectedContentRevision;
  if (
    !saveId ||
    !expectedHeadTurnId ||
    !Number.isInteger(et) || et < 0 ||
    !Number.isInteger(ec) || ec < 0 ||
    (mode !== 'all' && mode !== 'intro_only')
  ) {
    throw httpError(400, 'BAD_REQUEST', 'clearSessionHead 参数非法或缺少快照字段');
  }
  return { saveId, expectedHeadTurnId, expectedTimelineRevision: et, expectedContentRevision: ec, mode };
}

/**
 * @param {ServerSdk} df
 */
export async function activate(df) {
  sdkRef = df;
  state.active = true;
  state.configPath = path.join(df.dataDir, 'config.json');
  state.configDir = df.dataDir;
  state.writeChain = Promise.resolve();
  state.headChain = Promise.resolve();
  state.offs = [];
  state.config = loadInitialConfig(df);

  df.actions.register('getConfig', async (args) => {
    emptyArgsOk(args);
    return { ok: true, config: state.config };
  });

  df.actions.register('saveConfig', async (args) => {
    requireObject(args);
    const next = await enqueueConfigUpdate((current) => mergeConfigPatch(current, args));
    await broadcastConfig(next);
    return { ok: true, config: next };
  });

  df.actions.register('resetConfig', async (args) => {
    emptyArgsOk(args);
    const next = await enqueueConfigUpdate(() => sanitizeConfig(null));
    await broadcastConfig(next);
    return { ok: true, config: next };
  });

  df.actions.register('generateHeartNow', async (args) => {
    const src = requireObject(args);
    const saveId = typeof src.saveId === 'string' ? src.saveId.trim() : '';
    const turnId = typeof src.turnId === 'string' ? src.turnId.trim() : '';
    if (!saveId || !turnId) throw httpError(400, 'BAD_REQUEST', 'generateHeartNow 需要 saveId 与 turnId');
    const result = await generateAndAttachHeart({ saveId, turnId, manual: true });
    return result || { ok: false, code: 'LLM_FAILED' };
  });

  df.actions.register('clearSessionHead', async (args) => {
    const payload = validateClearArgs(args);
    return enqueueHeadTask(async () => {
      const states = await df.saves.getPluginStates(payload.saveId);
      const s01 = Array.isArray(states) ? states.find((s) => s.stateKey === '01_state') : null;
      const current = normalizeSessionState(s01?.value);
      const nextSession = payload.mode === 'all' ? clearAllSlots(current) : clearIntroState(current);
      const compiled = compileTurnPayload({ session: nextSession, settings: df.settings, config: state.config });
      const result = await df.turn.applyHeadStateOps({
        saveId: payload.saveId,
        expectedHeadTurnId: payload.expectedHeadTurnId,
        expectedTimelineRevision: payload.expectedTimelineRevision,
        expectedContentRevision: payload.expectedContentRevision,
        ops: compiled.pluginStateOps,
      });
      return { ok: true, states: result.states, contentRevision: result.contentRevision };
    });
  });

  state.offs.push(
    df.events.on('turn.committed', (event) => {
      void handleHeartEvent(event);
    }),
    df.events.on('turn.replaced', (event) => {
      void handleHeartEvent(event);
    }),
  );
  df.log.info('hypno-link server activated');
  return () => {
    state.active = false;
    for (const off of state.offs.splice(0)) {
      try {
        off();
      } catch (err) {
        df.log.warn('hypno-link 取消事件订阅失败', { error: String(err) });
      }
    }
  };
}

/**
 * @param {ServerSdk} df
 */
export async function deactivate(df) {
  state.active = false;
  for (const off of state.offs.splice(0)) {
    try {
      off();
    } catch (err) {
      df.log.warn('hypno-link 取消事件订阅失败', { error: String(err) });
    }
  }
  await state.writeChain.catch(() => undefined);
  df.log.info('hypno-link server deactivated');
}
