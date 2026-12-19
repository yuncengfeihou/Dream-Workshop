// HYPNO·LINK 纯函数规则内核：零 Node/DOM 依赖。
// 前端通过 client-asset URL 动态加载本模块时，相对静态 import 会被解析到错误路径；
// 因此用 import.meta.url 推导同源 catalog 资产地址（Node file: 协议下同样适用）。

async function loadCatalog() {
  const self = new URL(import.meta.url);
  if (self.protocol === 'file:') return import(new URL('catalog.mjs', self).href);
  const rel = self.searchParams.get('path') || '';
  const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/') + 1) : '';
  const next = new URL(self.href);
  next.searchParams.set('path', `${dir}catalog.mjs`);
  return import(next.href);
}
const catalog = await loadCatalog();
const {
  SPELLS, SPELL_MAP, MIND_LAYER_MAP, FAIL_MODE_MAP, WORLD_MAP, BODY_MAP,
  POST_RULE_MAP, EXTREME_MODULES, EXTREME_MODULE_MAP, DEFAULT_TRIGGERS,
  DEFAULT_REWRITES, SETTING_DEFAULTS,
} = catalog;

export const MAX_EXTRA_TARGETS = 4;
export const MAX_IMPRINTS = 30;
export const BUDGET_CAPS = { ext: 1800, state: 1600, rules: 1400, suggestions: 800, total: 5600 };

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const str = (v, fallback = '') => (typeof v === 'string' ? v : fallback);
const intOr = (v, fallback) => (Number.isInteger(v) && v >= 0 ? v : fallback);
const numOrNull = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);
const clip = (text, max) => (text.length <= max ? text : max <= 1 ? text.slice(0, max) : `${text.slice(0, max - 1)}…`);
const httpErr = (message, code = 'BAD_REQUEST', status = 400) => Object.assign(new Error(message), { code, status });

function newRuleId(prefix, index) {
  return `${prefix}_${Date.now().toString(36)}${index}_${Math.random().toString(36).slice(2, 6)}`;
}

function fallbackRules(list) {
  return list.map((item) => ({ id: item.id, text: item.text, enabled: item.enabled !== false }));
}

function sanitizeRuleList(raw, prefix, fallback) {
  if (!Array.isArray(raw)) return fallbackRules(fallback);
  const idRe = new RegExp(`^${prefix}_[A-Za-z0-9_-]{1,40}$`);
  const seen = new Set();
  const out = [];
  for (let i = 0; i < raw.length && out.length < 200; i += 1) {
    const item = raw[i];
    const rawText = typeof item === 'string' ? item : isObj(item) ? item.text : '';
    if (typeof rawText !== 'string') continue;
    const text = clip(rawText.trim(), 200);
    if (!text) continue;
    let id = isObj(item) && typeof item.id === 'string' ? item.id.trim() : '';
    if (!idRe.test(id) || seen.has(id)) id = `${prefix}_s${i + 1}`;
    while (seen.has(id)) id = `${prefix}_s${i + 1}_${out.length}`;
    seen.add(id);
    out.push({ id, text, enabled: isObj(item) && typeof item.enabled === 'boolean' ? item.enabled : true });
  }
  return out;
}

export function sanitizeConfig(raw) {
  const src = isObj(raw) ? raw : {};
  const heavySrc = isObj(src.heavyOpts) ? src.heavyOpts : {};
  const heavyOpts = {};
  for (const mod of EXTREME_MODULES) heavyOpts[mod.id] = Boolean(heavySrc[mod.id]);
  return {
    customWorld: str(src.customWorld).trim().slice(0, 500),
    customMedium: str(src.customMedium).trim().slice(0, 500),
    triggers: sanitizeRuleList(src.triggers, 'tr', DEFAULT_TRIGGERS),
    rewrites: sanitizeRuleList(src.rewrites, 'rw', DEFAULT_REWRITES),
    nsfw: Boolean(src.nsfw),
    explicit: Boolean(src.explicit),
    heavy: Boolean(src.heavy),
    heavyNoticeAck: Boolean(src.heavyNoticeAck),
    heavyOpts,
  };
}

const CONFIG_KEYS = new Set(['customWorld', 'customMedium', 'triggers', 'rewrites', 'nsfw', 'explicit', 'heavy', 'heavyNoticeAck', 'heavyOpts']);

function validateRulePatch(raw, prefix) {
  if (!Array.isArray(raw)) throw httpErr('规则列表必须为数组');
  if (raw.length > 200) throw httpErr('规则列表不得超过 200 项');
  const idRe = new RegExp(`^${prefix}_[A-Za-z0-9_-]{1,40}$`);
  const seen = new Set();
  const out = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!isObj(item) && typeof item !== 'string') throw httpErr(`规则第 ${i + 1} 项格式非法`);
    const rawText = isObj(item) ? item.text : item;
    if (typeof rawText !== 'string') throw httpErr(`规则第 ${i + 1} 项文本必须为字符串`);
    const text = rawText.trim();
    if (!text) throw httpErr(`规则第 ${i + 1} 项文本不能为空`);
    if (text.length > 200) throw httpErr(`规则第 ${i + 1} 项文本不得超过 200 字`);
    if (isObj(item) && item.enabled !== undefined && typeof item.enabled !== 'boolean') throw httpErr(`规则第 ${i + 1} 项 enabled 必须为布尔值`);
    let id = isObj(item) && typeof item.id === 'string' ? item.id.trim() : '';
    if (!idRe.test(id) || seen.has(id)) id = newRuleId(prefix, i);
    while (seen.has(id)) id = newRuleId(prefix, i + seen.size);
    seen.add(id);
    out.push({ id, text, enabled: isObj(item) && typeof item.enabled === 'boolean' ? item.enabled : true });
  }
  return out;
}

export function mergeConfigPatch(current, patch) {
  const base = sanitizeConfig(current);
  if (!isObj(patch)) throw httpErr('配置补丁必须为 JSON 对象');
  for (const key of Object.keys(patch)) {
    if (!CONFIG_KEYS.has(key)) throw httpErr(`未知配置字段：${key}`);
  }
  const next = { ...base, heavyOpts: { ...base.heavyOpts } };
  for (const key of ['customWorld', 'customMedium']) {
    if (!(key in patch)) continue;
    const val = patch[key];
    if (val !== null && typeof val !== 'string') throw httpErr(`${key} 必须为字符串或 null`);
    next[key] = (val || '').trim().slice(0, 500);
  }
  if ('triggers' in patch) next.triggers = validateRulePatch(patch.triggers, 'tr');
  if ('rewrites' in patch) next.rewrites = validateRulePatch(patch.rewrites, 'rw');
  for (const key of ['nsfw', 'explicit', 'heavy', 'heavyNoticeAck']) {
    if (!(key in patch)) continue;
    if (typeof patch[key] !== 'boolean') throw httpErr(`${key} 必须为布尔值`);
    next[key] = patch[key];
  }
  if ('heavyOpts' in patch) {
    if (!isObj(patch.heavyOpts)) throw httpErr('heavyOpts 必须为 JSON 对象');
    for (const [key, val] of Object.entries(patch.heavyOpts)) {
      if (!EXTREME_MODULE_MAP[key]) throw httpErr(`未知扩展子项：${key}`);
      if (typeof val !== 'boolean') throw httpErr(`heavyOpts.${key} 必须为布尔值`);
      next.heavyOpts[key] = val;
    }
  }
  return next;
}

export function sanitizeSettings(raw) {
  const src = isObj(raw) ? raw : {};
  const d = SETTING_DEFAULTS;
  const num = (v, def, lo, hi) => {
    const n = Number(v);
    return Number.isFinite(n) && v !== null && v !== '' ? clamp(Math.round(n), lo, hi) : def;
  };
  const pick = (v, allowed, def) => (typeof v === 'string' && allowed.includes(v) ? v : def);
  const bool = (v, def) => (typeof v === 'boolean' ? v : def);
  return {
    defaultSuccessRate: num(src.defaultSuccessRate, d.defaultSuccessRate, 0, 100),
    defaultFailMode: pick(src.defaultFailMode, Object.keys(FAIL_MODE_MAP), d.defaultFailMode),
    wakeSure: bool(src.wakeSure, d.wakeSure),
    postRule: pick(src.postRule, Object.keys(POST_RULE_MAP), d.postRule),
    worldId: pick(src.worldId, Object.keys(WORLD_MAP), d.worldId),
    skin: pick(src.skin, ['modern', 'ancient', 'fantasy', 'cyber'], d.skin),
    skinFollowWorld: bool(src.skinFollowWorld, d.skinFollowWorld),
    body: pick(src.body, Object.keys(BODY_MAP), d.body),
    antiOocGuard: bool(src.antiOocGuard, d.antiOocGuard),
    extractHeart: bool(src.extractHeart, d.extractHeart),
    heartEndpoint: pick(src.heartEndpoint, ['fastRewrite', 'logic'], d.heartEndpoint),
    chatBanner: bool(src.chatBanner, d.chatBanner),
    audioEnabled: bool(src.audioEnabled, d.audioEnabled),
    audioVolume: num(src.audioVolume, d.audioVolume, 5, 100),
    hapticEnabled: bool(src.hapticEnabled, d.hapticEnabled),
  };
}

export function createSlot(name = '') {
  return { name, activeEffects: [], frozen: false, lastOutcome: null };
}

export function createEmptySessionState() {
  return {
    schemaVersion: 1,
    round: 0,
    target: 'char',
    holder: '',
    primarySlot: createSlot(''),
    multiTargets: [],
    groupState: { ...createSlot(''), partial: false },
    imprints: [],
    introPending: false,
    introNote: '',
    hijackState: { active: false, round: null, note: '' },
    lastCastSummary: '',
  };
}

function normalizeOutcome(raw) {
  if (!isObj(raw)) return null;
  return {
    ok: Boolean(raw.ok),
    roll: numOrNull(raw.roll),
    rate: numOrNull(raw.rate),
    failMode: typeof raw.failMode === 'string' ? raw.failMode : null,
    spellId: str(raw.spellId).slice(0, 30),
    spellDisplay: str(raw.spellDisplay).slice(0, 40),
    round: intOr(raw.round, 0),
    summary: str(raw.summary).slice(0, 160),
    ...(raw.partial !== undefined ? { partial: Boolean(raw.partial) } : {}),
  };
}

function normalizeEffect(raw) {
  if (!isObj(raw)) return null;
  const rawId = str(raw.id).trim();
  let spellId = str(raw.spellId).trim();
  if (!SPELL_MAP[spellId]) {
    if (rawId === 'expose') spellId = 'ignore';
    else if (SPELL_MAP[rawId]) spellId = rawId;
    else return null;
  }
  const effectId = rawId === 'expose' ? 'expose' : SPELL_MAP[rawId] ? rawId : spellId;
  const fallbackName = spellId === 'ignore' && effectId === 'expose' ? '定向暴露' : SPELL_MAP[spellId].name;
  return {
    id: effectId,
    spellId,
    spellDisplay: clip(str(raw.spellDisplay).trim() || fallbackName, 40),
    detail: clip(str(raw.detail), 120),
    round: intOr(raw.round, 0),
    attachedCommand: clip(str(raw.attachedCommand), 200),
  };
}

export function normalizeSlot(raw) {
  const src = isObj(raw) ? raw : {};
  const list = [];
  const indexById = new Map();
  if (Array.isArray(src.activeEffects)) {
    for (const item of src.activeEffects) {
      const eff = normalizeEffect(item);
      if (!eff) continue;
      if (indexById.has(eff.id)) list[indexById.get(eff.id)] = eff;
      else {
        indexById.set(eff.id, list.length);
        list.push(eff);
      }
    }
  }
  return {
    name: clip(str(src.name).trim(), 60),
    activeEffects: list,
    frozen: Boolean(src.frozen) || list.some((e) => e.id === 'freeze'),
    lastOutcome: normalizeOutcome(src.lastOutcome),
  };
}

export function normalizeSessionState(raw) {
  const src = isObj(raw) ? raw : {};
  const multi = [];
  const ids = new Set();
  if (Array.isArray(src.multiTargets)) {
    for (let i = 0; i < src.multiTargets.length && multi.length < MAX_EXTRA_TARGETS; i += 1) {
      const rawSlot = src.multiTargets[i];
      const slot = normalizeSlot(rawSlot);
      const rawId = isObj(rawSlot) ? str(rawSlot.id).trim() : '';
      let id = /^mt_[A-Za-z0-9_-]{1,40}$/.test(rawId) && !ids.has(rawId) ? rawId : `mt_${i + 1}`;
      let n = i + 1;
      while (ids.has(id)) {
        n += 1;
        id = `mt_${n}`;
      }
      ids.add(id);
      slot.id = id;
      multi.push(slot);
    }
  }
  const imprints = Array.isArray(src.imprints)
    ? src.imprints.filter(isObj).slice(-MAX_IMPRINTS).map((it, idx) => ({
        id: str(it.id).trim() || `imp_n_${idx}`,
        round: intOr(it.round, 0),
        targetName: clip(str(it.targetName).trim() || '目标', 60),
        spellId: str(it.spellId).slice(0, 30),
        spellDisplay: str(it.spellDisplay).slice(0, 40),
        detail: str(it.detail).slice(0, 120),
      }))
    : [];
  const group = normalizeSlot(src.groupState);
  group.partial = isObj(src.groupState) ? Boolean(src.groupState.partial) : false;
  const hj = isObj(src.hijackState) ? src.hijackState : {};
  return {
    schemaVersion: 1,
    round: intOr(src.round, 0),
    target: src.target === 'user' ? 'user' : 'char',
    holder: clip(str(src.holder).trim(), 60),
    primarySlot: normalizeSlot(src.primarySlot),
    multiTargets: multi,
    groupState: group,
    imprints,
    introPending: Boolean(src.introPending),
    introNote: clip(str(src.introNote).trim(), 300),
    hijackState: { active: Boolean(hj.active), round: Number.isInteger(hj.round) ? hj.round : null, note: clip(str(hj.note).trim(), 120) },
    lastCastSummary: clip(str(src.lastCastSummary), 160),
  };
}

function listSlots(session) {
  return [
    { id: 'primary', slot: session.primarySlot },
    ...session.multiTargets.map((slot) => ({ id: slot.id, slot })),
    { id: 'group', slot: session.groupState },
  ];
}

export function hasAnySlotEffect(sessionInput) {
  const session = normalizeSessionState(sessionInput);
  return listSlots(session).some(({ slot }) => slot.activeEffects.length > 0 || slot.frozen);
}

export function isSessionIdle(sessionInput) {
  const session = normalizeSessionState(sessionInput);
  return !hasAnySlotEffect(session) && !session.introPending;
}

function activeSpellIdsOf(session) {
  const set = new Set();
  for (const { slot } of listSlots(session)) {
    for (const eff of slot.activeEffects) set.add(eff.spellId);
  }
  return SPELLS.map((s) => s.id).filter((id) => set.has(id));
}

export function effectiveRateFor(spellId, targetSlotFrozen, baseRate, wakeSure) {
  if (spellId === 'wake' && wakeSure) return 100;
  if (spellId === 'freeze' && targetSlotFrozen && wakeSure) return 100;
  return clamp(Math.round(Number(baseRate) || 0), 0, 100);
}

export function pickFailureOutcome(roll, rate, failMode) {
  if (failMode && failMode !== 'auto' && FAIL_MODE_MAP[failMode]) return failMode;
  const r = clamp(Math.trunc(Number(roll) || 0), 1, 100);
  const rt = clamp(Math.round(Number(rate) || 0), 0, 100);
  const span = Math.max(1, 100 - rt);
  const ratio = clamp((r - rt) / span, 0, 1);
  if (ratio <= 0.30) return 'weird';
  if (ratio <= 0.60) return 'unknown';
  if (ratio <= 0.88) return 'caught';
  return 'backfire';
}

export function rollCastResult(params = {}) {
  const p = isObj(params) ? params : {};
  const spellId = SPELL_MAP[p.spellId] ? p.spellId : 'obey';
  const frozen = Boolean(p.targetSlotFrozen);
  const rate = effectiveRateFor(spellId, frozen, p.baseRate, p.wakeSure !== false);
  let rawRoll = p.fixedRoll;
  if (Array.isArray(p.fixedRolls) && p.fixedRolls.length > 0) {
    const idx = Number.isInteger(p.rollIndex) ? p.rollIndex : 0;
    rawRoll = p.fixedRolls[((idx % p.fixedRolls.length) + p.fixedRolls.length) % p.fixedRolls.length];
  }
  const hasFixed = rawRoll !== undefined && rawRoll !== null && Number.isFinite(Number(rawRoll));
  const roll = hasFixed ? clamp(Math.trunc(Number(rawRoll)), 1, 100) : Math.floor(Math.random() * 100) + 1;
  const ok = rate >= 100 ? true : rate <= 0 ? false : roll <= rate;
  const failureMode = ok ? null : pickFailureOutcome(roll, rate, p.failMode || 'auto');
  const spellDisplay =
    spellId === 'freeze' && frozen
      ? '解除时停'
      : spellId === 'ignore' && p.ignoreMode === 'expose'
        ? '定向暴露'
        : SPELL_MAP[spellId].name;
  return { spellId, spellDisplay, rate, roll, ok, failMode: failureMode };
}

function appendImprint(session, round, targetName, spellId, spellDisplay, detail) {
  let seq = session.imprints.length;
  let id = `imp_${round}_${seq}_${spellId}`;
  while (session.imprints.some((item) => item.id === id)) {
    seq += 1;
    id = `imp_${round}_${seq}_${spellId}`;
  }
  session.imprints.push({
    id,
    round,
    targetName: clip(targetName || '目标', 60),
    spellId,
    spellDisplay: clip(spellDisplay, 40),
    detail: clip(detail || '', 120),
  });
  if (session.imprints.length > MAX_IMPRINTS) session.imprints = session.imprints.slice(-MAX_IMPRINTS);
}

function setOutcome(slot, ok, roll, rate, failMode, spellId, spellDisplay, round, summary, extra) {
  slot.lastOutcome = {
    ok,
    roll: roll ?? null,
    rate: rate ?? null,
    failMode: failMode ?? null,
    spellId,
    spellDisplay: clip(spellDisplay, 40),
    round,
    summary: clip(summary, 160),
    ...(extra || {}),
  };
}

function applySuccess(session, slot, spellId, spellDisplay, round, opts, ctx) {
  const attachedCommand = opts.attachedCommand || '';
  if (spellId === 'wake') {
    slot.activeEffects = [];
    slot.frozen = false;
    if (ctx.unifiedGroup) {
      for (const item of listSlots(session)) {
        if (item.id === 'group') continue;
        item.slot.activeEffects = [];
        item.slot.frozen = false;
      }
    }
    if (ctx.isPrimary || ctx.unifiedGroup) session.hijackState = { active: false, round: null, note: '' };
    setOutcome(slot, true, ctx.roll, ctx.rate, null, spellId, spellDisplay, round, '唤醒目标并清除全部催眠效果');
    appendImprint(session, round, ctx.targetName, spellId, spellDisplay, '');
    return;
  }
  if (spellId === 'freeze') {
    if (slot.frozen) {
      slot.frozen = false;
      slot.activeEffects = slot.activeEffects.filter((e) => e.id !== 'freeze');
      if (ctx.unifiedGroup) {
        for (const item of listSlots(session)) {
          if (item.slot === slot) continue;
          if (item.slot.frozen || item.slot.activeEffects.some((e) => e.id === 'freeze')) {
            item.slot.frozen = false;
            item.slot.activeEffects = item.slot.activeEffects.filter((e) => e.id !== 'freeze');
          }
        }
      }
      setOutcome(slot, true, ctx.roll, ctx.rate, null, spellId, '解除时停', round, '解除时停');
      appendImprint(session, round, ctx.targetName, spellId, '解除时停', '解除时停');
      return;
    }
    slot.frozen = true;
    slot.activeEffects = slot.activeEffects.filter((e) => e.id !== 'freeze');
    slot.activeEffects.push({ id: 'freeze', spellId: 'freeze', spellDisplay, detail: attachedCommand, round, attachedCommand });
    setOutcome(slot, true, ctx.roll, ctx.rate, null, spellId, spellDisplay, round, '时停冻结生效');
    appendImprint(session, round, ctx.targetName, spellId, spellDisplay, attachedCommand);
    return;
  }
  if (spellId === 'ignore' && opts.ignoreMode === 'expose') {
    const exposeTarget = clip(str(opts.exposeTarget).trim() || '目击者', 60);
    const detail = `定向暴露：${exposeTarget}`;
    slot.activeEffects = slot.activeEffects.filter((e) => e.id !== 'expose');
    slot.activeEffects.push({ id: 'expose', spellId: 'ignore', spellDisplay: '定向暴露', detail, round, attachedCommand });
    setOutcome(slot, true, ctx.roll, ctx.rate, null, spellId, '定向暴露', round, detail);
    appendImprint(session, round, ctx.targetName, spellId, '定向暴露', detail);
    return;
  }
  const detail = attachedCommand || (spellId === 'ignore' ? (opts.ignoreMode === 'blind' ? '遮蔽感知' : '无视对象') : '');
  slot.activeEffects = slot.activeEffects.filter((e) => e.id !== spellId);
  slot.activeEffects.push({ id: spellId, spellId, spellDisplay: clip(spellDisplay, 40), detail, round, attachedCommand });
  setOutcome(slot, true, ctx.roll, ctx.rate, null, spellId, spellDisplay, round, `${SPELL_MAP[spellId].name}生效`);
  appendImprint(session, round, ctx.targetName, spellId, spellDisplay, detail);
}

export function applyOutcomeToSession(sessionInput, castInput) {
  const session = normalizeSessionState(sessionInput);
  const cast = isObj(castInput) ? castInput : {};
  const spellId = SPELL_MAP[cast.spellId] ? cast.spellId : 'obey';
  const round = (session.round += 1);
  if (cast.direction === 'user' || cast.direction === 'char') session.target = cast.direction;
  const targetSlotId = str(cast.targetSlotId, 'primary') || 'primary';
  const targetName = clip(str(cast.targetName).trim(), 60);
  const opts = {
    ignoreMode: cast.ignoreMode === 'expose' ? 'expose' : cast.ignoreMode === 'blind' ? 'blind' : '',
    exposeTarget: cast.exposeTarget,
    attachedCommand: clip(str(cast.attachedCommand).trim(), 200),
  };
  let display = str(cast.spellDisplay).trim() || SPELL_MAP[spellId].name;
  const roll = numOrNull(cast.roll);
  const rate = numOrNull(cast.rate);
  const isEach = targetSlotId === 'all' && cast.groupRollMode === 'each' && Array.isArray(cast.memberResults) && cast.memberResults.length > 0;
  if (isEach) {
    const hits = [];
    const misses = [];
    for (const raw of cast.memberResults) {
      if (!isObj(raw)) continue;
      const mrSlotId = str(raw.slotId, 'primary') || 'primary';
      const mt = mrSlotId.startsWith('mt_') ? session.multiTargets.find((s) => s.id === mrSlotId) : null;
      const named = mrSlotId === 'primary' ? { id: 'primary', slot: session.primarySlot } : mt ? { id: mt.id, slot: mt } : null;
      if (!named) continue;
      const mName = clip(str(raw.name).trim() || named.slot.name || '目标', 60);
      named.slot.name = mName;
      const mSpellId = SPELL_MAP[raw.spellId] ? raw.spellId : spellId;
      const mDisplay = str(raw.spellDisplay).trim() || (mSpellId === 'freeze' && named.slot.frozen ? '解除时停' : SPELL_MAP[mSpellId].name);
      const mRoll = numOrNull(raw.roll);
      const mRate = numOrNull(raw.rate);
      const mFail = str(raw.failMode, 'weird') || 'weird';
      if (Boolean(raw.ok)) {
        hits.push(mName);
        if (mSpellId === 'amnesia') appendImprint(session, round, mName, mSpellId, mDisplay, opts.attachedCommand);
        else applySuccess(session, named.slot, mSpellId, mDisplay, round, { ...opts, ignoreMode: raw.ignoreMode ?? opts.ignoreMode, exposeTarget: raw.exposeTarget ?? opts.exposeTarget }, { targetSlotId: named.id, targetName: mName, roll: mRoll, rate: mRate, isPrimary: named.id === 'primary', unifiedGroup: false });
      } else {
        misses.push(mName);
        setOutcome(named.slot, false, mRoll, mRate, mFail, mSpellId, mDisplay, round, `失败（${FAIL_MODE_MAP[mFail]?.name || mFail}）`);
      }
    }
    const partial = hits.length > 0 && misses.length > 0;
    session.groupState.partial = partial;
    session.groupState.lastOutcome = {
      ok: hits.length > 0 && misses.length === 0,
      partial,
      roll,
      rate,
      failMode: null,
      spellId,
      spellDisplay: clip(display, 40),
      round,
      summary: clip(`群体逐人：命中 ${hits.join('、') || '无'}；漏网 ${misses.join('、') || '无'}`, 160),
    };
    session.lastCastSummary = clip(`${display}·群体逐人（命中${hits.length}/${hits.length + misses.length}）`, 160);
    return session;
  }
  let slot;
  let slotKey;
  if (targetSlotId === 'all') {
    slot = session.groupState;
    slotKey = 'group';
  } else if (targetSlotId.startsWith('mt_')) {
    const found = session.multiTargets.find((s) => s.id === targetSlotId);
    slot = found || session.primarySlot;
    slotKey = found ? found.id : 'primary';
  } else {
    slot = session.primarySlot;
    slotKey = 'primary';
  }
  const label = targetName || (slotKey === 'group' ? '全体' : slot.name) || '目标';
  if (targetName && slotKey !== 'group') slot.name = targetName;
  if (spellId === 'freeze' && slot.frozen) display = '解除时停';
  if (Boolean(cast.ok)) {
    if (spellId === 'amnesia') {
      appendImprint(session, round, label, spellId, display, opts.attachedCommand);
      session.lastCastSummary = clip(`${display}成功·${label}`, 160);
      return session;
    }
    applySuccess(session, slot, spellId, display, round, opts, { targetSlotId, targetName: label, roll, rate, isPrimary: slotKey === 'primary', unifiedGroup: slotKey === 'group' });
    session.lastCastSummary = clip(`${display}成功·${label}`, 160);
  } else {
    const failMode = str(cast.failMode, 'weird') || 'weird';
    setOutcome(slot, false, roll, rate, failMode, spellId, display, round, `失败（${FAIL_MODE_MAP[failMode]?.name || failMode}）`);
    session.lastCastSummary = clip(`${display}失败·${label}`, 160);
  }
  return session;
}

export function clearTargetSlot(sessionInput, slotId, effectId) {
  const session = normalizeSessionState(sessionInput);
  let slot = null;
  if (slotId === 'primary') slot = session.primarySlot;
  else if (slotId === 'group' || slotId === 'all') slot = session.groupState;
  else if (typeof slotId === 'string' && slotId.startsWith('mt_')) slot = session.multiTargets.find((s) => s.id === slotId) || null;
  if (!slot || !effectId) return session;
  slot.activeEffects = slot.activeEffects.filter((e) => e.id !== effectId);
  if (effectId === 'freeze') slot.frozen = false;
  return session;
}

export function clearAllSlots(sessionInput) {
  const session = normalizeSessionState(sessionInput);
  session.primarySlot = createSlot('');
  session.multiTargets = [];
  session.groupState = { ...createSlot(''), partial: false };
  session.hijackState = { active: false, round: null, note: '' };
  session.introPending = false;
  session.introNote = '';
  session.lastCastSummary = '';
  return session;
}

export function clearIntroState(sessionInput) {
  const session = normalizeSessionState(sessionInput);
  session.introPending = false;
  session.introNote = '';
  return session;
}

export function renderMediumTemplate(worldId, configInput) {
  const config = sanitizeConfig(configInput);
  const world = WORLD_MAP[worldId] || WORLD_MAP.modern;
  if (world.id === 'custom') {
    const name = config.customWorld || '自定义世界观';
    const medium = config.customMedium || world.defaultMedium;
    return `【世界观与媒介】${name}：${medium}。${world.guide}`;
  }
  return `【世界观与媒介】${world.name}：${world.defaultMedium}。${world.guide}`;
}

function renderStatePrompt(session) {
  const lines = [`【HYPNO·LINK 状态】第${session.round}轮${session.holder ? ` · 归属：${session.holder}` : ''}`];
  lines.push(session.target === 'user' ? '方向：对方催眠你' : '方向：你催眠对方');
  const pushSlot = (label, slot) => {
    if (!slot.activeEffects.length && !slot.frozen) return;
    const flags = slot.frozen ? '（时停冻结）' : '';
    const effects = slot.activeEffects.map((e) => `${e.spellDisplay}${e.detail ? `（${e.detail}）` : ''}`).join('、');
    lines.push(`- ${label}${flags}：${effects || '无生效术式'}`);
  };
  pushSlot(`主目标${session.primarySlot.name ? `「${session.primarySlot.name}」` : ''}`, session.primarySlot);
  for (const slot of session.multiTargets) pushSlot(`额外目标「${slot.name || '未命名'}」`, slot);
  if (session.groupState.activeEffects.length || session.groupState.frozen || session.groupState.lastOutcome) {
    const groupFx = session.groupState.activeEffects.map((e) => `${e.spellDisplay}${e.detail ? `（${e.detail}）` : ''}`).join('、');
    const partialText = session.groupState.partial ? '（部分命中）' : '';
    lines.push(`- 群体全员${session.groupState.frozen ? '（时停冻结）' : ''}${partialText}：${groupFx || '无生效术式'}`);
  }
  if (session.introPending) lines.push(`【剧情引入】尚未发动催眠${session.introNote ? `：${session.introNote}` : ''}`);
  if (session.hijackState.active) lines.push(`【劫持态】第${session.hijackState.round ?? session.round}轮发生反抗/劫持演出${session.hijackState.note ? `：${session.hijackState.note}` : ''}`);
  if (session.imprints.length) {
    lines.push('【最近档案】');
    for (const item of session.imprints.slice(-3)) {
      lines.push(`- 第${item.round}轮 ${item.targetName}：${item.spellDisplay}${item.detail ? `（${item.detail}）` : ''}`);
    }
  }
  return clip(lines.join('\n'), BUDGET_CAPS.state);
}

function renderRulesPrompt(settings, config, activeSpellIds) {
  const lines = ['【HYPNO·LINK 规则】'];
  lines.push(renderMediumTemplate(settings.worldId, config));
  const body = BODY_MAP[settings.body];
  if (body) lines.push(body.guide);
  const ratings = [];
  if (config.nsfw) ratings.push('允许亲密氛围');
  if (config.explicit) ratings.push('允许更直接的感官描写');
  if (config.heavy) {
    ratings.push('允许高强度扩展档位');
    const opts = EXTREME_MODULES.filter((m) => config.heavyOpts[m.id]).map((m) => m.name);
    if (opts.length) ratings.push(`扩展子项：${opts.join('、')}`);
  }
  if (ratings.length) lines.push(`【尺度档位】${ratings.join('；')}；仍须尊重角色设定与安全边界。`);
  if (settings.antiOocGuard) lines.push('【防出戏守则】保持角色既有性格底色与关系立场，不因催眠而人格崩坏或凭空洗脑。');
  const post = POST_RULE_MAP[settings.postRule];
  if (post) lines.push(post.guide);
  if (activeSpellIds.length) {
    lines.push(`【当前活跃术式】${activeSpellIds.map((id) => SPELL_MAP[id]?.name || id).join('、')}`);
    for (const id of activeSpellIds) {
      const sp = SPELL_MAP[id];
      if (sp) lines.push(`- ${sp.ruleText}`);
    }
  } else {
    lines.push('【当前活跃术式】暂无生效术式，仅保留世界观与尺度设定。');
  }
  return clip(lines.join('\n'), BUDGET_CAPS.rules);
}

function buildSuggestionsPrompt(config, hasTrigger, hasRewrite) {
  const enabledTriggers = hasTrigger ? config.triggers.filter((t) => t.enabled) : [];
  const enabledRewrites = hasRewrite ? config.rewrites.filter((r) => r.enabled) : [];
  if (enabledTriggers.length === 0 && enabledRewrites.length === 0) return null;
  const entries = [];
  if (enabledTriggers.length > 0) {
    entries.push({ type: 'trigger', label: true, text: '【触发词】' });
    for (const t of enabledTriggers) entries.push({ type: 'trigger', text: `- ${t.text}` });
  }
  if (enabledRewrites.length > 0) {
    entries.push({ type: 'rewrite', label: true, text: '【常识改写】' });
    for (const r of enabledRewrites) entries.push({ type: 'rewrite', text: `- ${r.text}` });
  }
  const totalT = enabledTriggers.length;
  const totalR = enabledRewrites.length;
  const header = '【HYPNO·LINK 暗示规则】';
  const pack = (limit) => {
    const parts = [header];
    let len = header.length;
    let keptT = 0;
    let keptR = 0;
    for (const e of entries) {
      const chunk = `\n${e.text}`;
      if (len + chunk.length > limit) break;
      parts.push(chunk);
      len += chunk.length;
      if (!e.label) {
        if (e.type === 'trigger') keptT += 1;
        else keptR += 1;
      }
    }
    return { text: parts.join(''), keptT, keptR };
  };
  const cap = BUDGET_CAPS.suggestions;
  const full = pack(cap);
  if (full.keptT === totalT && full.keptR === totalR) {
    return { text: full.text, triggerCount: totalT, rewriteCount: totalR, truncatedTrigger: 0, truncatedRewrite: 0 };
  }
  const packed = pack(cap - 40);
  const truncatedTrigger = totalT - packed.keptT;
  const truncatedRewrite = totalR - packed.keptR;
  const dropped = truncatedTrigger + truncatedRewrite;
  let text = `${packed.text}${dropped > 0 ? `\n（其余 ${dropped} 条规则因预算未展开）` : ''}`;
  if (text.length > cap) text = clip(text, cap);
  return { text, triggerCount: totalT, rewriteCount: totalR, truncatedTrigger, truncatedRewrite };
}

function buildExtensionPayload(cast) {
  const spellId = SPELL_MAP[cast.spellId] ? cast.spellId : 'obey';
  const ok = Boolean(cast.ok);
  const roll = numOrNull(cast.roll);
  const rate = numOrNull(cast.rate);
  const spellDisplay = clip(str(cast.spellDisplay).trim() || SPELL_MAP[spellId].name, 40);
  const targetName = clip(str(cast.targetName).trim() || '目标', 60);
  const failInfo = FAIL_MODE_MAP[str(cast.failMode)] || FAIL_MODE_MAP.weird;
  const layer = MIND_LAYER_MAP[str(cast.mindLayer)] || MIND_LAYER_MAP.auto;
  const lines = ['【本轮催眠判定】'];
  lines.push(`术式「${spellDisplay}」→ 目标「${targetName}」：${ok ? '成功' : '失败'}（骰点 ${roll ?? '-'} / 有效率 ${rate ?? '-'}%）`);
  lines.push(layer.guide);
  if (ok) {
    let effectText = SPELL_MAP[spellId].ruleText;
    if (spellId === 'ignore' && cast.ignoreMode === 'expose') effectText = `【定向暴露】目标只对「${clip(str(cast.exposeTarget).trim() || '目击者', 60)}」解除无视与遮蔽，其余对象仍被忽略。`;
    else if (spellId === 'ignore') effectText = '【无视】目标对指定对象或感知产生遮蔽，表现自然忽略与自我合理化。';
    else if (spellId === 'freeze') effectText = spellDisplay === '解除时停' ? '【解除时停】目标恢复行动能力，冻结解除。' : '【时停】目标被冻结，无法行动或回应。';
    lines.push(`【术式效果】${effectText}`);
  } else {
    lines.push(`【失败分支·${failInfo.name}】${failInfo.guide}`);
    lines.push('【硬性约束】本轮术式失败：严禁改变目标已有生效术式、冻结状态、记忆与人格立场，只按失败分支演出叙事后果。');
  }
  const attached = clip(str(cast.attachedCommand).trim(), 300);
  if (attached) lines.push(`【附带命令】${attached}`);
  const hitNames = Array.isArray(cast.hitNames) ? cast.hitNames.filter((x) => typeof x === 'string' && x.trim()).slice(0, 8) : [];
  const missNames = Array.isArray(cast.missNames) ? cast.missNames.filter((x) => typeof x === 'string' && x.trim()).slice(0, 8) : [];
  if (hitNames.length || missNames.length) {
    lines.push(`【群体反差名单】命中：${hitNames.join('、') || '无'}；漏网：${missNames.join('、') || '无'}。命中者必须体现术式效果，漏网者保持原状且可察觉异常。`);
  }
  const content = clip(lines.join('\n'), BUDGET_CAPS.ext);
  const tone = ok ? 'success' : failInfo.tone || 'warn';
  return {
    extensionContext: { title: 'HYPNO·LINK 本轮判定', content },
    extensionBadge: { text: clip(`${spellDisplay}·${ok ? '成功' : failInfo.name}`, 60), tone },
    fallbackActionText: clip(`${attached ? `${attached} ` : ''}对${targetName}发动「${spellDisplay}」`, 500),
  };
}

export function compileTurnPayload(input = {}) {
  const src = isObj(input) ? input : {};
  const session = normalizeSessionState(src.session);
  const settings = sanitizeSettings(src.settings);
  const config = sanitizeConfig(src.config);
  const hasCast = isObj(src.cast) && Boolean(SPELL_MAP[src.cast.spellId]);
  const active = activeSpellIdsOf(session);
  const idle = !hasAnySlotEffect(session) && !session.introPending;
  const stateText = idle ? '' : renderStatePrompt(session);
  const rulesValue = {
    worldId: settings.worldId,
    body: settings.body,
    nsfw: config.nsfw,
    explicit: config.explicit,
    heavy: config.heavy,
    heavyOpts: { ...config.heavyOpts },
    antiOocGuard: settings.antiOocGuard,
    postRule: settings.postRule,
    activeSpellIds: active,
  };
  const rulesText = idle ? '' : renderRulesPrompt(settings, config, active);
  const hasTrigger = active.includes('trigger');
  const hasRewrite = active.includes('rewrite');
  const suggestions = hasTrigger || hasRewrite ? buildSuggestionsPrompt(config, hasTrigger, hasRewrite) : null;
  const ext = hasCast ? buildExtensionPayload(src.cast) : { extensionContext: null, extensionBadge: null, fallbackActionText: '' };
  let actionText = typeof src.actionText === 'string' ? clip(src.actionText.trim(), 500) : '';
  if (!actionText && hasCast) actionText = ext.fallbackActionText;
  const pluginStateOps = [
    { stateKey: '01_state', op: 'set', value: session, promptText: stateText },
    idle
      ? { stateKey: '02_rules', op: 'remove' }
      : { stateKey: '02_rules', op: 'set', value: rulesValue, promptText: rulesText },
    suggestions
      ? {
          stateKey: '03_suggestions',
          op: 'set',
          value: {
            triggerCount: suggestions.triggerCount,
            rewriteCount: suggestions.rewriteCount,
            truncatedCount: suggestions.truncatedTrigger + suggestions.truncatedRewrite,
          },
          promptText: suggestions.text,
        }
      : { stateKey: '03_suggestions', op: 'remove' },
  ];
  const budgetReport = {
    extChars: ext.extensionContext ? ext.extensionContext.content.length : 0,
    stateChars: stateText.length,
    rulesChars: rulesText.length,
    suggestionsChars: suggestions ? suggestions.text.length : 0,
    totalChars: 0,
    truncatedTriggerCount: suggestions ? suggestions.truncatedTrigger : 0,
    truncatedRewriteCount: suggestions ? suggestions.truncatedRewrite : 0,
  };
  budgetReport.totalChars = budgetReport.extChars + budgetReport.stateChars + budgetReport.rulesChars + budgetReport.suggestionsChars;
  return {
    pluginStateOps,
    extensionContext: ext.extensionContext,
    extensionBadge: ext.extensionBadge,
    fallbackActionText: actionText,
    budgetReport,
  };
}
