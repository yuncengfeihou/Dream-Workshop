// HYPNO·LINK 前端控制器（client.mjs）：动态装载子模块、按 saveId 隔离的运行时 Store、
// 三通道动作（now / arm / 回合间 head ops）、5 秒读条与持久化 UI 槽位句柄。

const activeRuntimes = new Map();

export async function activate(df) {
  const [catalog, rules, audioCanvas, uiRender] = await Promise.all([
    import(df.assetUrl('shared/catalog.mjs')),
    import(df.assetUrl('shared/rules.mjs')),
    import(df.assetUrl('client/audio-canvas.mjs')),
    import(df.assetUrl('client/ui-render.mjs')),
  ]);
  const runtime = createRuntime(df, { catalog, rules, audioCanvas, uiRender });
  activeRuntimes.set(df.pluginId, runtime);
  await runtime.boot();
  return runtime.cleanup;
}

export async function deactivate(df) {
  const runtime = activeRuntimes.get(df.pluginId);
  if (runtime) runtime.cleanup();
}

function createRuntime(df, mods) {
  const { catalog, rules, audioCanvas, uiRender } = mods;
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, Number(n) || 0));

  let disposed = false;
  let settings = rules.sanitizeSettings(df.settings.get().settings);
  let config = rules.sanitizeConfig(null);
  let session = rules.createEmptySessionState();
  let snapshot = df.getSnapshot();
  let saveId = snapshot.saveId || null;
  let hasSave = Boolean(saveId);
  let lastStateSig = '';
  let pendingSession = null;
  let pendingBaseSig = '';
  let pendingPrev = null;
  let pendingCheckTimer = null;
  let settingsTimer = null;
  let prefs = defaultPrefs();
  let tab = 'cast';
  let pureMode = false;
  let medallionStyle = 'face';
  let logs = [];
  let hearts = [];
  let latestHeart = null;
  let logSeq = 0;
  let charge = null;
  let busy = false;
  let notice = '';
  let noticeTone = 'neutral';
  let attachedCommand = '';
  let introNoteDraft = null;
  let draftDirty = false;
  let draftPersistTimer = null;
  let skin = null;
  let skinVars = {};
  const skins = new Map();
  const skinLoads = new Map();
  const footerSummaryCache = new Map();
  const mountedFooters = new Set();
  const timers = new Set();
  const offs = [];
  let headQueue = Promise.resolve();
  let configQueue = Promise.resolve();
  let view = null;
  let popoverView = null;
  const audio = new audioCanvas.HypnoAudio({
    volume: settings.audioVolume,
    enabled: settings.audioEnabled,
    haptic: settings.hapticEnabled,
  });

  function defaultPrefs() {
    return {
      selectedSpell: 'obey',
      mindLayer: 'auto',
      baseRate: settings.defaultSuccessRate,
      failMode: settings.defaultFailMode,
      ignoreMode: 'blind',
      exposeTarget: '',
      selectedTargetId: 'primary',
      groupRollMode: 'unified',
      skinOverride: '',
      introPreset: 'drop',
      targetDir: 'char',
    };
  }

  function schedule(fn, ms) {
    const id = setTimeout(() => {
      timers.delete(id);
      if (!disposed) fn();
    }, ms);
    timers.add(id);
    return id;
  }

  function safeNotify(message, tone = 'neutral') {
    if (!message) return;
    try {
      df.ui.notify(message, tone);
    } catch (err) {
      console.warn('[hypno-link] notify 失败', err);
    }
  }

  function setNotice(message, tone = 'neutral') {
    notice = message || '';
    noticeTone = tone;
  }

  function addLog(text, tone = 'neutral') {
    logs.push({ id: 'log_' + (logSeq += 1), text: String(text || ''), tone });
    if (logs.length > 40) logs = logs.slice(-40);
  }

  async function persistKv(key, value) {
    if (!saveId) return;
    try {
      if (value === null || value === undefined || value === '') await df.kv.delete(key);
      else await df.kv.set(key, value);
    } catch (err) {
      console.warn('[hypno-link] kv 写入失败', key, err);
    }
  }

  function effectiveSkinId() {
    if (prefs.skinOverride && catalog.SKIN_MAP[prefs.skinOverride]) return prefs.skinOverride;
    if (settings.skin && catalog.SKIN_MAP[settings.skin]) return settings.skin;
    return 'modern';
  }

  function applyAudioSettings() {
    audio.setEnabled(settings.audioEnabled);
    audio.setVolume(settings.audioVolume);
    audio.setHaptic(settings.hapticEnabled);
  }

  async function ensureSkin(id) {
    const key = catalog.SKIN_MAP[id] ? id : 'modern';
    if (skins.has(key)) {
      if (effectiveSkinId() === key) {
        skin = skins.get(key);
        skinVars = skin.vars || {};
      }
      return skins.get(key);
    }
    if (skinLoads.has(key)) return skinLoads.get(key);
    const fallbackMeta = catalog.SKIN_MAP[key] || catalog.SKIN_MAP.modern;
    const promise = fetch(df.assetUrl('assets/skins/' + key + '.json'), { cache: 'no-store' })
      .then((res) => {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then((data) => {
        const loaded = {
          id: key,
          name: typeof data.name === 'string' ? data.name : fallbackMeta.name,
          badge: typeof data.badge === 'string' ? data.badge : fallbackMeta.badge,
          canvasPreset: typeof data.canvasPreset === 'string' ? data.canvasPreset : fallbackMeta.canvasPreset,
          swatches: Array.isArray(data.swatches) ? data.swatches : fallbackMeta.swatches || [],
          vars: data.vars && typeof data.vars === 'object' ? data.vars : {},
        };
        skins.set(key, loaded);
        if (effectiveSkinId() === key) {
          skin = loaded;
          skinVars = loaded.vars;
          refreshViews();
        }
        return loaded;
      })
      .catch((err) => {
        console.warn('[hypno-link] 皮肤资产加载失败，使用内置回退色板', key, err);
        const fallback = { id: key, name: fallbackMeta.name, badge: fallbackMeta.badge, canvasPreset: fallbackMeta.canvasPreset, vars: {} };
        skins.set(key, fallback);
        if (effectiveSkinId() === key) {
          skin = fallback;
          skinVars = {};
        }
        return fallback;
      });
    skinLoads.set(key, promise);
    return promise;
  }

  function state01Value(snap) {
    const list = snap && Array.isArray(snap.pluginStates) ? snap.pluginStates : [];
    const item = list.find((s) => s && s.pluginId === df.pluginId && s.stateKey === '01_state');
    return item && item.value !== undefined ? item.value : null;
  }

  function findOurState(states, key) {
    const list = Array.isArray(states) ? states : [];
    return list.find((s) => s && s.pluginId === df.pluginId && s.stateKey === key) || null;
  }

  function applyStatesToStore(states) {
    pendingSession = null;
    pendingBaseSig = '';
    pendingPrev = null;
    draftDirty = false;
    cancelDraftPersist();
    const s01 = findOurState(states, '01_state');
    if (s01 && s01.value !== undefined) {
      lastStateSig = JSON.stringify(s01.value);
      session = rules.normalizeSessionState(s01.value);
    } else {
      lastStateSig = '';
      session = rules.createEmptySessionState();
    }
  }

  function schedulePendingRollbackCheck() {
    if (pendingCheckTimer) return;
    pendingCheckTimer = schedule(() => {
      pendingCheckTimer = null;
      if (!pendingSession || disposed) return;
      const snapNow = df.getSnapshot();
      const val = state01Value(snapNow);
      const sigNow = val === null ? '' : JSON.stringify(val);
      if (sigNow === pendingBaseSig && !snapNow.streaming && !snapNow.aftermathPending) {
        session = pendingPrev || session;
        pendingSession = null;
        pendingBaseSig = '';
        pendingPrev = null;
        if (draftDirty) scheduleDraftRetry(150);
        setNotice('回合未落盘，已恢复上一次催眠状态', 'warn');
        refreshViews();
      }
    }, 650);
  }

  function syncSessionFromSnapshot(snap) {
    const value = state01Value(snap);
    const sig = value === null ? '' : JSON.stringify(value);
    if (pendingSession) {
      if (sig !== pendingBaseSig) {
        pendingSession = null;
        pendingBaseSig = '';
        pendingPrev = null;
        draftDirty = false;
        cancelDraftPersist();
        lastStateSig = sig;
        session = value === null ? rules.createEmptySessionState() : rules.normalizeSessionState(value);
      } else if (!snap.streaming && !snap.aftermathPending) {
        schedulePendingRollbackCheck();
      }
      return;
    }
    if (sig !== lastStateSig) {
      lastStateSig = sig;
      draftDirty = false;
      cancelDraftPersist();
      session = value === null ? rules.createEmptySessionState() : rules.normalizeSessionState(value);
    }
  }

  function mapHeartAttachment(att) {
    return {
      id: String(att.id || ''),
      turnId: String(att.turnId || ''),
      text: typeof att.textContent === 'string' ? att.textContent : '',
      stale: Boolean(att.stale),
      title: att.title || '潜意识心声',
      createdAt: Number(att.createdAt) || 0,
    };
  }

  function sortHearts() {
    hearts.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    latestHeart = hearts[0] || null;
  }

  function pushHeartAttachment(att, fallbackText) {
    if (!att) return;
    const mapped = mapHeartAttachment(att);
    if (!mapped.text && typeof fallbackText === 'string') mapped.text = fallbackText;
    const idx = hearts.findIndex((h) => h.id === mapped.id);
    if (idx >= 0) hearts[idx] = mapped;
    else hearts.push(mapped);
    sortHearts();
  }

  function syncHeartsFromSnapshot(snap) {
    const list = (snap && Array.isArray(snap.attachments) ? snap.attachments : [])
      .filter((a) => a && a.pluginId === df.pluginId && (a.slotKey === 'hypno-heart' || a.title === '潜意识心声'))
      .map(mapHeartAttachment);
    hearts = list;
    sortHearts();
  }

  async function loadFooterSummary(turnId, targetSaveId) {
    const key = targetSaveId + ':' + turnId;
    if (footerSummaryCache.has(key)) return footerSummaryCache.get(key);
    try {
      const states = await df.state.fetch(turnId);
      if (disposed || saveId !== targetSaveId) return '';
      const list = Array.isArray(states) ? states : [];
      const s01 = list.find((s) => s && s.pluginId === df.pluginId && s.stateKey === '01_state');
      const st = rules.normalizeSessionState(s01 ? s01.value : null);
      const active = flattenActiveEffects(st).length;
      const summary = active > 0 || st.introPending || st.round > 0 || st.imprints.length > 0
        ? '第 ' + st.round + ' 轮 · 生效 ' + active + ' 项' + (st.introPending ? ' · 引入待发动' : '')
        : '';
      if (footerSummaryCache.size >= 200) {
        const firstKey = footerSummaryCache.keys().next().value;
        if (firstKey !== undefined) footerSummaryCache.delete(firstKey);
      }
      footerSummaryCache.set(key, summary);
      return summary;
    } catch (err) {
      console.warn('[hypno-link] 读取回合战报状态失败', err);
      return '';
    }
  }

  function flattenActiveEffects(state) {
    const out = [];
    const push = (slotId, label, slot) => {
      if (!slot) return;
      for (const eff of slot.activeEffects || []) {
        out.push({
          slotId,
          slotLabel: label,
          effectId: eff.id,
          spellDisplay: eff.spellDisplay,
          detail: eff.detail || '',
          frozen: Boolean(slot.frozen),
        });
      }
    };
    push('primary', '主目标' + (state.primarySlot.name ? '「' + state.primarySlot.name + '」' : ''), state.primarySlot);
    for (const mt of state.multiTargets || []) push(mt.id, '额外目标「' + (mt.name || '未命名') + '」', mt);
    push('group', '群体全员' + (state.groupState.partial ? '（部分命中）' : ''), state.groupState);
    return out;
  }

  function buildVm() {
    const s = session;
    const activeEffects = flattenActiveEffects(s);
    const spellId = catalog.SPELL_MAP[prefs.selectedSpell] ? prefs.selectedSpell : 'obey';
    const selectedIdRaw = s.target === 'user' ? 'primary' : prefs.selectedTargetId || 'primary';
    const validSelected = selectedIdRaw === 'primary' || selectedIdRaw === 'all' || (s.multiTargets || []).some((m) => m.id === selectedIdRaw) ? selectedIdRaw : 'primary';
    let frozen = false;
    let lastOutcome = null;
    if (validSelected === 'primary') {
      frozen = Boolean(s.primarySlot.frozen);
      lastOutcome = s.primarySlot.lastOutcome || null;
    } else if (validSelected === 'all') {
      frozen = Boolean(s.groupState.frozen);
      lastOutcome = s.groupState.lastOutcome || null;
    } else {
      const mt = (s.multiTargets || []).find((m) => m.id === validSelected);
      frozen = Boolean(mt?.frozen);
      lastOutcome = mt?.lastOutcome || null;
    }
    const baseRate = Number.isFinite(Number(prefs.baseRate)) ? clamp(Math.round(Number(prefs.baseRate)), 0, 100) : settings.defaultSuccessRate;
    const effRate = rules.effectiveRateFor(spellId, frozen, baseRate, settings.wakeSure);
    const compiled = rules.compileTurnPayload({ session: s, settings, config });
    const staged = df.getStagedPayload ? df.getStagedPayload() : null;
    const chars = snapshot.state && snapshot.state.characters ? snapshot.state.characters : {};
    const candidates = Object.entries(chars)
      .map(([name, c]) => ({
        name,
        dead: Boolean(c && (c.dead === true || c.isDead === true || /已故|死亡|亡故/.test(String(c.status || '')))),
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'zh'));
    const skinMeta = skin || {
      id: effectiveSkinId(),
      name: catalog.SKIN_MAP[effectiveSkinId()]?.name || '现代霓虹',
      badge: catalog.SKIN_MAP[effectiveSkinId()]?.badge || 'HYPNO·LINK',
      canvasPreset: catalog.SKIN_MAP[effectiveSkinId()]?.canvasPreset || 'rings',
    };
    const ui = {
      tab,
      selectedSpell: spellId,
      mindLayer: catalog.MIND_LAYER_MAP[prefs.mindLayer] ? prefs.mindLayer : 'auto',
      baseRate,
      failMode: catalog.FAIL_MODE_MAP[prefs.failMode] ? prefs.failMode : settings.defaultFailMode,
      ignoreMode: prefs.ignoreMode === 'expose' ? 'expose' : 'blind',
      exposeTarget: prefs.exposeTarget || '',
      selectedTargetId: validSelected,
      groupRollMode: prefs.groupRollMode === 'each' ? 'each' : 'unified',
      primaryName: s.primarySlot.name || '',
      attachedCommand,
      introPreset: catalog.INTRO_PRESETS.some((p) => p.id === prefs.introPreset) ? prefs.introPreset : 'drop',
      introNote: introNoteDraft !== null ? introNoteDraft : s.introNote || '',
    };
    return {
      hasSave,
      busy,
      streaming: Boolean(snapshot.streaming),
      aftermathPending: Boolean(snapshot.aftermathPending),
      settings,
      config,
      session: s,
      ui,
      skinId: effectiveSkinId(),
      skin: skinMeta,
      skinVars,
      pureMode,
      medallionStyle,
      lastOutcome,
      effectiveRate: effRate,
      selectedTargetFrozen: frozen,
      activeEffects,
      candidates,
      catalog,
      charge: charge ? { active: true, mode: charge.mode, progress: charge.progress } : { active: false, mode: 'now', progress: 0 },
      budgetReport: compiled.budgetReport,
      ruleBudget: {
        truncatedTriggerCount: compiled.budgetReport.truncatedTriggerCount,
        truncatedRewriteCount: compiled.budgetReport.truncatedRewriteCount,
      },
      latestHeart,
      latestHeartTurnHint: latestHeart ? '共 ' + hearts.length + ' 条心声' : '',
      logs,
      staged: staged
        ? { active: true, summary: (staged.extensionBadge && staged.extensionBadge.text) || '本回合载荷已挂起' }
        : { active: false, summary: '' },
      notice,
      noticeTone,
    };
  }

  function refreshViews() {
    if (disposed) return;
    try {
      const vm = buildVm();
      if (view && typeof view.update === 'function') view.update(vm);
      if (popoverView && typeof popoverView.update === 'function') popoverView.update(vm);
      for (const syncFooter of mountedFooters) {
        try {
          syncFooter();
        } catch (err) {
          console.warn('[hypno-link] 回合尾战报条刷新失败', err);
        }
      }
    } catch (err) {
      console.warn('[hypno-link] 视图刷新失败', err);
    }
  }

  function handleOpError(err) {
    const status = err && typeof err.status === 'number' ? err.status : 0;
    const code = err && typeof err.code === 'string' ? err.code : '';
    let msg;
    if (status === 409 && code === 'REVISION_CONFLICT') msg = '版本冲突：存档已变化，请刷新后重试';
    else if (status === 409 && code === 'AFTERMATH_BUSY') msg = '后台场记正在结算，请稍候再试';
    else msg = '操作失败：' + (err instanceof Error ? err.message : String(err));
    setNotice(msg, 'danger');
    addLog(msg, 'danger');
    safeNotify(msg, 'danger');
    void refreshStatesFromServer();
  }

  async function refreshStatesFromServer() {
    const opSaveId = saveId;
    if (!opSaveId) return;
    try {
      const states = await df.state.fetch();
      if (disposed || saveId !== opSaveId) return;
      applyStatesToStore(states);
      refreshViews();
    } catch (err) {
      if (disposed || saveId !== opSaveId) return;
      console.warn('[hypno-link] 状态重新同步失败', err);
    }
  }

  function waitForRevision(target) {
    if (target === null || target === undefined) return Promise.resolve();
    if (df.getSnapshot().contentRevision === target) return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      let timer = null;
      let off = null;
      const finish = () => {
        if (done) return;
        done = true;
        if (off) off();
        if (timer) {
          clearTimeout(timer);
          timers.delete(timer);
        }
        resolve();
      };
      off = df.subscribeSnapshot((s) => {
        if (s.contentRevision === target) finish();
      });
      timer = schedule(finish, 1200);
    });
  }

  function runHeadTask(task) {
    const run = headQueue.catch(() => undefined).then(task);
    headQueue = run.then(() => undefined, () => undefined);
    return run;
  }

  function cancelDraftPersist() {
    if (!draftPersistTimer) return;
    clearTimeout(draftPersistTimer);
    timers.delete(draftPersistTimer);
    draftPersistTimer = null;
  }

  function scheduleDraftRetry(ms) {
    if (disposed || !hasSave || !draftDirty || draftPersistTimer) return;
    draftPersistTimer = schedule(() => {
      draftPersistTimer = null;
      void persistDraftSession();
    }, ms);
  }

  function markDraftDirty() {
    if (!hasSave || disposed) return;
    draftDirty = true;
    cancelDraftPersist();
    draftPersistTimer = schedule(() => {
      draftPersistTimer = null;
      void persistDraftSession();
    }, 350);
  }

  async function persistDraftSession() {
    if (disposed || !hasSave || !draftDirty) return true;
    const opSaveId = saveId;
    const snapNow = df.getSnapshot();
    if (busy || charge || snapNow.streaming || snapNow.aftermathPending) {
      scheduleDraftRetry(350);
      return false;
    }
    return runHeadTask(async () => {
      if (disposed || !hasSave || !draftDirty || saveId !== opSaveId) return true;
      const liveSnap = df.getSnapshot();
      if (busy || charge || liveSnap.streaming || liveSnap.aftermathPending) {
        scheduleDraftRetry(350);
        return false;
      }
      busy = true;
      refreshViews();
      try {
        const target = rules.normalizeSessionState(session);
        const compiled = rules.compileTurnPayload({ session: target, settings, config });
        const res = await df.state.applyHeadOps(compiled.pluginStateOps);
        if (disposed || saveId !== opSaveId) return false;
        applyStatesToStore(res.states);
        if (typeof res.contentRevision === 'number') await waitForRevision(res.contentRevision);
        if (disposed || saveId !== opSaveId) return false;
        return true;
      } catch (err) {
        if (disposed || saveId !== opSaveId) return false;
        if (err && err.code === 'AFTERMATH_BUSY') {
          scheduleDraftRetry(500);
          return false;
        }
        draftDirty = false;
        handleOpError(err);
        return false;
      } finally {
        if (!disposed && saveId === opSaveId) {
          busy = false;
          refreshViews();
        }
      }
    });
  }

  async function applyHeadMutation(mutator, message, tone = 'success') {
    if (!hasSave) {
      setNotice('请先进入存档', 'warn');
      safeNotify('请先进入存档', 'warn');
      refreshViews();
      return false;
    }
    const opSaveId = saveId;
    return runHeadTask(async () => {
      if (busy || disposed || saveId !== opSaveId) return false;
      try {
        busy = true;
        const next = mutator(rules.normalizeSessionState(session));
        const compiled = rules.compileTurnPayload({ session: next, settings, config });
        refreshViews();
        const res = await df.state.applyHeadOps(compiled.pluginStateOps);
        if (disposed || saveId !== opSaveId) return false;
        applyStatesToStore(res.states);
        if (message) {
          setNotice(message, tone);
          addLog(message, tone);
        }
        if (typeof res.contentRevision === 'number') await waitForRevision(res.contentRevision);
        if (disposed || saveId !== opSaveId) return false;
        return true;
      } catch (err) {
        if (disposed || saveId !== opSaveId) return false;
        handleOpError(err);
        return false;
      } finally {
        if (!disposed && saveId === opSaveId) {
          busy = false;
          refreshViews();
        }
      }
    });
  }

  async function clearSessionHead(mode) {
    if (!hasSave) {
      setNotice('请先进入存档', 'warn');
      safeNotify('请先进入存档', 'warn');
      refreshViews();
      return false;
    }
    const opSaveId = saveId;
    if (draftDirty) {
      const flushed = await persistDraftSession();
      if (disposed || saveId !== opSaveId) return false;
      if (!flushed) {
        setNotice('目标草稿尚在保存或保存失败，请稍后重试清空', 'warn');
        refreshViews();
        return false;
      }
    }
    return runHeadTask(async () => {
      if (busy || disposed || saveId !== opSaveId) return false;
      try {
        busy = true;
        const snap = df.getSnapshot();
        if (!snap.saveId || !snap.headTurnId || typeof snap.timelineRevision !== 'number' || typeof snap.contentRevision !== 'number') {
          throw new Error('当前存档快照不完整，无法清空');
        }
        refreshViews();
        const res = await df.invoke('clearSessionHead', {
          saveId: snap.saveId,
          expectedHeadTurnId: snap.headTurnId,
          expectedTimelineRevision: snap.timelineRevision,
          expectedContentRevision: snap.contentRevision,
          mode,
        });
        if (disposed || saveId !== opSaveId) return false;
        if (res && res.ok) {
          applyStatesToStore(res.states);
          const msg = mode === 'all' ? '已清空全部催眠槽位' : '已清除剧情引入态';
          setNotice(msg, 'success');
          addLog(msg, 'success');
          if (typeof res.contentRevision === 'number') await waitForRevision(res.contentRevision);
          if (disposed || saveId !== opSaveId) return false;
          return true;
        }
        const msg = '清空失败：' + (res && (res.error || res.code) ? res.error || res.code : '未知错误');
        setNotice(msg, 'danger');
        addLog(msg, 'danger');
        safeNotify(msg, 'danger');
        return false;
      } catch (err) {
        if (disposed || saveId !== opSaveId) return false;
        handleOpError(err);
        return false;
      } finally {
        if (!disposed && saveId === opSaveId) {
          busy = false;
          refreshViews();
        }
      }
    });
  }

  function clearChargeTimers() {
    if (!charge) return;
    if (charge.timer) clearTimeout(charge.timer);
    if (charge.progressTimer) clearInterval(charge.progressTimer);
    if (charge.tickTimer) clearInterval(charge.tickTimer);
    charge.timer = null;
    charge.progressTimer = null;
    charge.tickTimer = null;
  }

  function cancelCharge() {
    if (!charge) return;
    clearChargeTimers();
    charge = null;
    setNotice('已取消施法读条（未掷骰、未写入状态、未调用模型）', 'warn');
    refreshViews();
  }

  function finishCharge() {
    if (!charge) return;
    const mode = charge.mode;
    clearChargeTimers();
    charge = null;
    void performCast(mode);
  }

  function fastForwardCharge() {
    if (!charge) return;
    const mode = charge.mode;
    clearChargeTimers();
    charge = null;
    void performCast(mode);
  }

  function requestCast(mode) {
    if (disposed) return;
    if (!hasSave) {
      setNotice('请先进入存档再发动或挂起', 'warn');
      safeNotify('请先进入存档', 'warn');
      refreshViews();
      return;
    }
    if (charge) return;
    if (busy || snapshot.streaming || snapshot.aftermathPending) {
      setNotice('宿主正在流式生成或场记结算，暂不能发动/挂起', 'warn');
      safeNotify('当前正在生成或场记结算中，请稍候', 'warn');
      refreshViews();
      return;
    }
    charge = { mode: mode === 'arm' ? 'arm' : 'now', startedAt: Date.now(), progress: 0, timer: null, progressTimer: null, tickTimer: null };
    if (settings.audioEnabled) audio.tick();
    charge.tickTimer = setInterval(() => {
      if (charge && settings.audioEnabled) audio.tick();
    }, 1000);
    charge.progressTimer = setInterval(() => {
      if (!charge) return;
      charge.progress = Math.min(1, (Date.now() - charge.startedAt) / 5000);
      refreshViews();
    }, 100);
    charge.timer = setTimeout(() => finishCharge(), 5000);
    refreshViews();
  }

  function validTargetSlotId(state) {
    if (state.target === 'user') return 'primary';
    const id = prefs.selectedTargetId || 'primary';
    if (id === 'primary' || id === 'all') return id;
    if ((state.multiTargets || []).some((m) => m.id === id)) return id;
    return 'primary';
  }

  function buildCastInput(state, spellId) {
    const baseRate = Number.isFinite(Number(prefs.baseRate)) ? clamp(Math.round(Number(prefs.baseRate)), 0, 100) : settings.defaultSuccessRate;
    const failMode = catalog.FAIL_MODE_MAP[prefs.failMode] ? prefs.failMode : settings.defaultFailMode || 'auto';
    const wakeSure = settings.wakeSure !== false;
    const mindLayer = catalog.MIND_LAYER_MAP[prefs.mindLayer] ? prefs.mindLayer : 'auto';
    const ignoreMode = prefs.ignoreMode === 'expose' ? 'expose' : 'blind';
    const exposeTarget = prefs.exposeTarget || '';
    const command = attachedCommand.trim().slice(0, 200);
    const targetSlotId = validTargetSlotId(state);
    const groupRollMode = prefs.groupRollMode === 'each' ? 'each' : 'unified';
    const namedMembers = [];
    if (state.target !== 'user' && targetSlotId === 'all') {
      if (state.primarySlot.name && state.primarySlot.name.trim()) {
        namedMembers.push({ slotId: 'primary', name: state.primarySlot.name.trim(), frozen: Boolean(state.primarySlot.frozen) });
      }
      for (const mt of state.multiTargets || []) {
        if (mt.name && mt.name.trim()) namedMembers.push({ slotId: mt.id, name: mt.name.trim(), frozen: Boolean(mt.frozen) });
      }
    }
    if (state.target !== 'user' && targetSlotId === 'all' && groupRollMode === 'each' && namedMembers.length >= 2) {
      const memberResults = namedMembers.map((m, idx) => {
        const res = rules.rollCastResult({ spellId, targetSlotFrozen: m.frozen, baseRate, wakeSure, failMode, ignoreMode, rollIndex: idx });
        return {
          slotId: m.slotId,
          name: m.name,
          ok: res.ok,
          roll: res.roll,
          rate: res.rate,
          failMode: res.failMode,
          spellDisplay: res.spellDisplay,
        };
      });
      const hitNames = memberResults.filter((m) => m.ok).map((m) => m.name);
      const missNames = memberResults.filter((m) => !m.ok).map((m) => m.name);
      const first = memberResults[0];
      const firstFail = memberResults.find((m) => !m.ok);
      const cast = {
        spellId,
        direction: state.target,
        targetSlotId: 'all',
        targetName: '全体',
        ignoreMode,
        exposeTarget,
        attachedCommand: command,
        groupRollMode: 'each',
        memberResults,
        hitNames,
        missNames,
        ok: hitNames.length > 0,
        roll: first.roll,
        rate: first.rate,
        failMode: firstFail ? firstFail.failMode : null,
        spellDisplay: catalog.SPELL_MAP[spellId].name,
        mindLayer,
      };
      return { cast, targetName: '全体 ' + namedMembers.length + ' 人' };
    }
    let targetSlot;
    let targetName;
    let frozen = false;
    if (targetSlotId === 'all') {
      targetSlot = state.groupState;
      targetName = '全体';
      frozen = Boolean(state.groupState.frozen);
    } else if (targetSlotId.startsWith('mt_')) {
      targetSlot = (state.multiTargets || []).find((m) => m.id === targetSlotId) || state.primarySlot;
      targetName = targetSlot.name && targetSlot.name.trim() ? targetSlot.name.trim() : '目标';
      frozen = Boolean(targetSlot.frozen);
    } else {
      targetSlot = state.primarySlot;
      targetName = targetSlot.name && targetSlot.name.trim() ? targetSlot.name.trim() : '目标';
      frozen = Boolean(targetSlot.frozen);
    }
    const res = rules.rollCastResult({ spellId, targetSlotFrozen: frozen, baseRate, wakeSure, failMode, ignoreMode });
    const cast = {
      spellId,
      direction: state.target,
      targetSlotId,
      targetName,
      ignoreMode,
      exposeTarget,
      attachedCommand: command,
      groupRollMode: 'unified',
      ok: res.ok,
      roll: res.roll,
      rate: res.rate,
      failMode: res.failMode,
      spellDisplay: res.spellDisplay,
      mindLayer,
    };
    if (targetSlotId === 'all' && namedMembers.length >= 2) {
      const names = namedMembers.map((m) => m.name);
      if (res.ok) cast.hitNames = names;
      else cast.missNames = names;
    }
    return { cast, targetName };
  }

  function playCastSound(cast, ok) {
    if (!settings.audioEnabled) return;
    applyAudioSettings();
    if (ok && (cast.spellId === 'wake' || (cast.spellId === 'freeze' && cast.spellDisplay === '解除时停'))) audio.unfreeze();
    else if (ok) audio.success();
    else audio.fail();
  }

  async function performCast(mode) {
    if (disposed) return;
    if (!hasSave) {
      setNotice('请先进入存档再发动或挂起', 'warn');
      refreshViews();
      return;
    }
    if (busy) return;
    if (snapshot.streaming || snapshot.aftermathPending) {
      setNotice('宿主正在流式生成或场记结算，暂不能发动/挂起', 'warn');
      safeNotify('当前正在生成或场记结算中，请稍候', 'warn');
      refreshViews();
      return;
    }
    const opSaveId = saveId;
    cancelDraftPersist();
    const spellId = catalog.SPELL_MAP[prefs.selectedSpell] ? prefs.selectedSpell : 'obey';
    const stateBefore = rules.normalizeSessionState(session);
    const { cast, targetName } = buildCastInput(stateBefore, spellId);
    const nextSession = rules.applyOutcomeToSession(stateBefore, cast);
    const compiled = rules.compileTurnPayload({ session: nextSession, settings, config, cast });
    const actionText = compiled.fallbackActionText || '对' + targetName + '发动「' + cast.spellDisplay + '」';
    const ok = Boolean(cast.ok);
    const failName = cast.failMode ? catalog.FAIL_MODE_MAP[cast.failMode]?.name || cast.failMode : '未生效';
    const summary = '第' + nextSession.round + '轮 ' + cast.spellDisplay + ' → ' + targetName + '：' + (ok ? '成功' : '失败·' + failName);
    if (mode === 'arm') {
      try {
        const res = await df.stageTurnPayload({
          extensionContext: compiled.extensionContext,
          extensionBadge: compiled.extensionBadge,
          pluginStateOps: compiled.pluginStateOps,
          text: actionText,
          overwriteText: false,
        });
        if (disposed || saveId !== opSaveId) return;
        if (res && res.ok) {
          addLog(summary + '（已挂起，等待提交）', ok ? 'success' : 'warn');
          setNotice('已挂起：' + cast.spellDisplay + '（提交回合后生效）', ok ? 'success' : 'warn');
          playCastSound(cast, ok);
          safeNotify('HYPNO·LINK 已挂起本回合载荷', ok ? 'success' : 'warn');
        } else {
          const msg = '挂起失败：' + (res && res.error ? res.error : '未知错误');
          if (draftDirty) scheduleDraftRetry(150);
          addLog(msg, 'danger');
          setNotice(msg, 'danger');
          safeNotify(msg, 'danger');
        }
      } catch (err) {
        if (disposed || saveId !== opSaveId) return;
        const msg = '挂起失败：' + (err instanceof Error ? err.message : String(err));
        if (draftDirty) scheduleDraftRetry(150);
        addLog(msg, 'danger');
        setNotice(msg, 'danger');
        safeNotify(msg, 'danger');
      } finally {
        if (!disposed && saveId === opSaveId) refreshViews();
      }
      return;
    }
    busy = true;
    pendingPrev = stateBefore;
    pendingSession = nextSession;
    pendingBaseSig = lastStateSig;
    session = nextSession;
    refreshViews();
    try {
      const res = await df.submitAction({
        text: actionText,
        extensionContext: compiled.extensionContext,
        extensionBadge: compiled.extensionBadge,
        pluginStateOps: compiled.pluginStateOps,
      });
      if (disposed || saveId !== opSaveId) return;
      if (res && res.ok) {
        addLog(summary, ok ? 'success' : 'warn');
        setNotice('已发动：' + cast.spellDisplay + '（本轮判定已随回合提交）', ok ? 'success' : 'warn');
        playCastSound(cast, ok);
        safeNotify('HYPNO·LINK 已发动「' + cast.spellDisplay + '」', ok ? 'success' : 'warn');
      } else {
        const msg = '发动失败：' + (res && res.error ? res.error : '未知错误');
        session = stateBefore;
        pendingSession = null;
        pendingBaseSig = '';
        pendingPrev = null;
        if (draftDirty) scheduleDraftRetry(150);
        addLog(msg, 'danger');
        setNotice(msg, 'danger');
        safeNotify(msg, 'danger');
      }
    } catch (err) {
      if (disposed || saveId !== opSaveId) return;
      const msg = '发动失败：' + (err instanceof Error ? err.message : String(err));
      session = stateBefore;
      pendingSession = null;
      pendingBaseSig = '';
      pendingPrev = null;
      if (draftDirty) scheduleDraftRetry(150);
      addLog(msg, 'danger');
      setNotice(msg, 'danger');
      safeNotify(msg, 'danger');
    } finally {
      if (!disposed && saveId === opSaveId) {
        busy = false;
        refreshViews();
      }
    }
  }

  async function updateSettings(patch) {
    try {
      const res = await df.settings.update(patch);
      settings = rules.sanitizeSettings(res && res.settings ? res.settings : Object.assign({}, settings, patch));
      if ((Object.prototype.hasOwnProperty.call(patch, 'worldId') || patch.skinFollowWorld === true) && settings.skinFollowWorld) {
        const rec = catalog.WORLD_MAP[settings.worldId] && catalog.WORLD_MAP[settings.worldId].recSkin;
        if (rec && catalog.SKIN_MAP[rec]) {
          prefs.skinOverride = rec;
          await persistKv('skinOverride', rec);
        }
      }
      applyAudioSettings();
      void ensureSkin(effectiveSkinId());
      refreshViews();
    } catch (err) {
      const msg = '设置更新失败：' + (err instanceof Error ? err.message : String(err));
      setNotice(msg, 'danger');
      addLog(msg, 'danger');
      safeNotify(msg, 'danger');
      refreshViews();
    }
  }

  function queueConfigUpdate(mutator, successMessage) {
    const run = configQueue.catch(() => undefined).then(async () => {
      try {
        const patch = mutator(rules.sanitizeConfig(config));
        if (!patch || typeof patch !== 'object' || Object.keys(patch).length === 0) return;
        const res = await df.invoke('saveConfig', patch);
        if (res && res.ok && res.config) {
          config = rules.sanitizeConfig(res.config);
          if (successMessage) setNotice(successMessage, 'success');
        } else {
          const msg = '规则库保存失败：' + (res && res.error ? res.error : '未知错误');
          setNotice(msg, 'danger');
          addLog(msg, 'danger');
          safeNotify(msg, 'danger');
        }
      } catch (err) {
        const msg = '规则库保存失败：' + (err instanceof Error ? err.message : String(err));
        setNotice(msg, 'danger');
        addLog(msg, 'danger');
        safeNotify(msg, 'danger');
      } finally {
        refreshViews();
      }
    });
    configQueue = run.then(() => undefined, () => undefined);
    return run;
  }

  function resetConfig() {
    const run = configQueue.catch(() => undefined).then(async () => {
      try {
        const res = await df.invoke('resetConfig', {});
        if (res && res.ok && res.config) {
          config = rules.sanitizeConfig(res.config);
          setNotice('全局规则库已重置为默认中性配置', 'success');
          addLog('全局规则库已重置', 'success');
        }
      } catch (err) {
        const msg = '重置规则库失败：' + (err instanceof Error ? err.message : String(err));
        setNotice(msg, 'danger');
        safeNotify(msg, 'danger');
      } finally {
        refreshViews();
      }
    });
    configQueue = run.then(() => undefined, () => undefined);
    return run;
  }

  function newRuleId(prefix) {
    return prefix + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  async function clearStaged() {
    if (disposed || !hasSave || typeof df.clearStagedPayload !== 'function') return false;
    const opSaveId = saveId;
    try {
      const res = await df.clearStagedPayload();
      if (disposed || saveId !== opSaveId) return false;
      if (res && res.ok) {
        setNotice('已取消本回合挂起载荷', 'warn');
        addLog('已取消挂起载荷', 'warn');
        safeNotify('HYPNO·LINK 已取消挂起载荷', 'neutral');
        return true;
      }
      const msg = '取消挂起失败：' + (res && res.error ? res.error : '未知错误');
      setNotice(msg, 'danger');
      safeNotify(msg, 'danger');
      return false;
    } catch (err) {
      if (disposed || saveId !== opSaveId) return false;
      const msg = '取消挂起失败：' + (err instanceof Error ? err.message : String(err));
      setNotice(msg, 'danger');
      safeNotify(msg, 'danger');
      return false;
    } finally {
      if (!disposed && saveId === opSaveId) refreshViews();
    }
  }

  function addRule(kind, text) {
    if (kind !== 'triggers' && kind !== 'rewrites') return false;
    const val = String(text || '').trim();
    if (!val) {
      setNotice('规则文本不能为空', 'warn');
      refreshViews();
      return false;
    }
    if (val.length > 200) {
      setNotice('单条规则不得超过 200 字', 'warn');
      refreshViews();
      return false;
    }
    if ((config[kind] || []).length >= 200) {
      setNotice('规则列表不得超过 200 项', 'warn');
      refreshViews();
      return false;
    }
    void queueConfigUpdate((cur) => {
      if ((cur[kind] || []).length >= 200) {
        setNotice('规则列表不得超过 200 项', 'warn');
        return null;
      }
      const prefix = kind === 'triggers' ? 'tr' : 'rw';
      return { [kind]: [...(cur[kind] || []), { id: newRuleId(prefix), text: val, enabled: true }] };
    }, '已新增规则');
    return true;
  }

  function updateRule(kind, id, patch) {
    if (kind !== 'triggers' && kind !== 'rewrites') return;
    const nextPatch = Object.assign({}, patch || {});
    if (typeof nextPatch.text === 'string') {
      nextPatch.text = nextPatch.text.trim();
      if (!nextPatch.text || nextPatch.text.length > 200) {
        setNotice(!nextPatch.text ? '规则文本不能为空' : '单条规则不得超过 200 字', 'warn');
        config = rules.sanitizeConfig(config);
        refreshViews();
        return;
      }
    }
    void queueConfigUpdate((cur) => ({
      [kind]: (cur[kind] || []).map((item) => (item.id === id ? Object.assign({}, item, nextPatch) : item)),
    }), '规则已更新');
  }

  function removeRule(kind, id) {
    if (kind !== 'triggers' && kind !== 'rewrites') return;
    void queueConfigUpdate((cur) => ({
      [kind]: (cur[kind] || []).filter((item) => item.id !== id),
    }), '规则已删除');
  }

  function setSkin(id) {
    if (!catalog.SKIN_MAP[id]) return;
    prefs.skinOverride = id;
    void persistKv('skinOverride', id);
    void ensureSkin(id);
    refreshViews();
  }

  function handleHeavyToggle(checked) {
    if (!checked) {
      void queueConfigUpdate(() => ({ heavy: false }), '已关闭高强度扩展档位');
      return;
    }
    if (!config.heavyNoticeAck) {
      const ok = typeof window !== 'undefined' && typeof window.confirm === 'function'
        ? window.confirm('高强度扩展档位包含更强烈的描写开关，请确认已了解并同意继续。')
        : false;
      if (!ok) {
        refreshViews();
        return;
      }
    }
    void queueConfigUpdate(() => ({ heavy: true, heavyNoticeAck: true }), '已开启高强度扩展档位');
  }

  function setField(field, value) {
    switch (field) {
      case 'primaryName':
        session = Object.assign({}, session, { primarySlot: Object.assign({}, session.primarySlot, { name: String(value || '').trim().slice(0, 60) }) });
        markDraftDirty();
        refreshViews();
        break;
      case 'holder':
        session = Object.assign({}, session, { holder: String(value || '').trim().slice(0, 60) });
        markDraftDirty();
        refreshViews();
        break;
      case 'selectedSpell':
        if (catalog.SPELL_MAP[value]) {
          prefs.selectedSpell = value;
          void persistKv('selectedSpell', value);
        }
        refreshViews();
        break;
      case 'mindLayer':
        if (catalog.MIND_LAYER_MAP[value]) {
          prefs.mindLayer = value;
          void persistKv('mindLayer', value);
        }
        refreshViews();
        break;
      case 'baseRate': {
        const n = clamp(Math.round(Number(value) || 0), 0, 100);
        prefs.baseRate = n;
        void persistKv('baseRate', n);
        refreshViews();
        break;
      }
      case 'failMode':
        if (catalog.FAIL_MODE_MAP[value]) {
          prefs.failMode = value;
          void persistKv('failMode', value);
        }
        refreshViews();
        break;
      case 'ignoreMode':
        prefs.ignoreMode = value === 'expose' ? 'expose' : 'blind';
        void persistKv('ignoreMode', prefs.ignoreMode);
        refreshViews();
        break;
      case 'exposeTarget':
        prefs.exposeTarget = String(value || '').trim().slice(0, 60);
        void persistKv('exposeTarget', prefs.exposeTarget || null);
        refreshViews();
        break;
      case 'selectedTarget':
        if (session.target === 'user') return;
        prefs.selectedTargetId = String(value || 'primary');
        void persistKv('selectedTargetId', prefs.selectedTargetId);
        refreshViews();
        break;
      case 'groupRollMode':
        prefs.groupRollMode = value === 'each' ? 'each' : 'unified';
        void persistKv('groupRollMode', prefs.groupRollMode);
        refreshViews();
        break;
      case 'attachedCommand':
        attachedCommand = String(value || '').slice(0, 200);
        refreshViews();
        break;
      case 'introPreset':
        if (catalog.INTRO_PRESETS.some((p) => p.id === value)) prefs.introPreset = value;
        void persistKv('introPreset', prefs.introPreset);
        refreshViews();
        break;
      case 'introNote':
        introNoteDraft = String(value || '').slice(0, 300);
        refreshViews();
        break;
      case 'postRule':
        if (catalog.POST_RULE_MAP[value]) void updateSettings({ postRule: value });
        break;
      case 'worldId':
        if (catalog.WORLD_MAP[value]) void updateSettings({ worldId: value });
        break;
      case 'body':
        if (catalog.BODY_MAP[value]) void updateSettings({ body: value });
        break;
      case 'heartEndpoint':
        if (value === 'logic' || value === 'fastRewrite') void updateSettings({ heartEndpoint: value });
        break;
      case 'customWorld':
      case 'customMedium': {
        const val = String(value || '');
        void queueConfigUpdate(() => ({ [field]: val }), '自定义世界观与介质已保存');
        break;
      }
      case 'skinFollowWorld':
      case 'antiOocGuard':
      case 'extractHeart':
      case 'chatBanner':
      case 'audioEnabled':
      case 'hapticEnabled':
        void updateSettings({ [field]: Boolean(value) });
        break;
      case 'audioVolume':
        void updateSettings({ audioVolume: clamp(Math.round(Number(value) || 45), 5, 100) });
        break;
      case 'nsfw':
      case 'explicit':
        void queueConfigUpdate(() => ({ [field]: Boolean(value) }), field === 'nsfw' ? '亲密氛围开关已更新' : '直接感官开关已更新');
        break;
      case 'heavy':
        handleHeavyToggle(Boolean(value));
        break;
      default:
        break;
    }
  }

  function setTargetDir(dir) {
    if (dir !== 'char' && dir !== 'user') return;
    if (session.target === dir) return;
    session = Object.assign({}, session, { target: dir });
    prefs.targetDir = dir;
    void persistKv('targetDir', dir);
    if (dir === 'user') {
      prefs.selectedTargetId = 'primary';
      void persistKv('selectedTargetId', 'primary');
    }
    refreshViews();
  }

  function addTarget(name) {
    const trimmed = String(name || '').trim().slice(0, 60);
    if (!trimmed) {
      setNotice('请输入额外目标名', 'warn');
      refreshViews();
      return false;
    }
    if ((session.multiTargets || []).length >= rules.MAX_EXTRA_TARGETS) {
      setNotice('额外具名目标最多 4 个', 'warn');
      refreshViews();
      return false;
    }
    const slot = rules.normalizeSlot({ name: trimmed });
    slot.id = 'mt_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    session = Object.assign({}, session, { multiTargets: [...(session.multiTargets || []), slot] });
    markDraftDirty();
    setNotice('已添加额外目标：' + trimmed, 'success');
    refreshViews();
    return true;
  }

  function renameTarget(id, name) {
    const nextName = String(name || '').trim().slice(0, 60);
    session = Object.assign({}, session, {
      multiTargets: (session.multiTargets || []).map((mt) => (mt.id === id ? Object.assign({}, mt, { name: nextName }) : mt)),
    });
    markDraftDirty();
    refreshViews();
  }

  function removeTarget(id) {
    session = Object.assign({}, session, { multiTargets: (session.multiTargets || []).filter((mt) => mt.id !== id) });
    markDraftDirty();
    if (prefs.selectedTargetId === id) {
      prefs.selectedTargetId = 'primary';
      void persistKv('selectedTargetId', 'primary');
    }
    refreshViews();
  }

  function clearEffect(slotId, effectId) {
    if (!hasSave) return;
    const label = effectId === 'expose' ? '定向暴露' : (catalog.SPELL_MAP[effectId]?.name || effectId);
    void applyHeadMutation((s) => rules.clearTargetSlot(s, slotId, effectId), '已解除效果：' + label, 'success').then((ok) => {
      if (ok && effectId === 'freeze' && settings.audioEnabled) audio.unfreeze();
    });
  }

  function clearAll() {
    void clearSessionHead('all').then((ok) => {
      if (ok && settings.audioEnabled) audio.unfreeze();
    });
  }

  function applyIntro() {
    const preset = catalog.INTRO_PRESETS.find((p) => p.id === prefs.introPreset) || catalog.INTRO_PRESETS[0];
    const note = (introNoteDraft !== null ? introNoteDraft : '').trim() || preset.text;
    void applyHeadMutation((s) => {
      const next = rules.normalizeSessionState(s);
      next.introPending = true;
      next.introNote = note.slice(0, 300);
      return next;
    }, '已写入剧情引入态', 'success').then((ok) => {
      if (ok) {
        introNoteDraft = null;
        refreshViews();
      }
    });
  }

  function clearIntro() {
    void clearSessionHead('intro_only');
  }

  function triggerHijack() {
    if (!hasSave || session.target !== 'user') return;
    const wasActive = Boolean(session.hijackState && session.hijackState.active);
    void applyHeadMutation((s) => {
      const next = rules.normalizeSessionState(s);
      next.hijackState = wasActive
        ? { active: false, round: null, note: '' }
        : { active: true, round: next.round, note: (attachedCommand.trim() || '目标试图反抗劫持').slice(0, 120) };
      return next;
    }, wasActive ? '已结束反抗劫持演出' : '已触发反抗劫持演出', wasActive ? 'success' : 'warn').then((ok) => {
      if (ok && settings.audioEnabled) {
        applyAudioSettings();
        if (wasActive) audio.unfreeze();
        else audio.fail();
      }
      refreshViews();
    });
  }

  function sceneTemplate(id) {
    const tpl = catalog.SCENE_TEMPLATES.find((t) => t.id === id);
    if (!tpl) return;
    attachedCommand = tpl.command.slice(0, 200);
    tab = 'cast';
    void persistKv('tab', 'cast');
    setNotice('已填入场景模板命令：' + tpl.name, 'success');
    refreshViews();
  }

  async function regenerateHeart() {
    const snap = df.getSnapshot();
    if (!snap.saveId || !snap.headTurnId) {
      setNotice('请先进入存档并确保存在当前回合', 'warn');
      refreshViews();
      return;
    }
    if (busy || disposed) return;
    const opSaveId = snap.saveId;
    busy = true;
    refreshViews();
    try {
      const res = await df.invoke('generateHeartNow', { saveId: opSaveId, turnId: snap.headTurnId });
      if (disposed || saveId !== opSaveId) return;
      if (res && res.ok) {
        if (res.attachment) pushHeartAttachment(res.attachment, res.heartText);
        setNotice('潜意识心声已重新生成', 'success');
        addLog('潜意识心声已重新生成', 'success');
      } else if (res && res.code === 'STALE_TASK_TOKEN') {
        setNotice('心声任务已被新任务覆盖，本次结果已丢弃', 'warn');
      } else {
        const msg = '心声生成失败：' + (res && (res.error || res.code) ? res.error || res.code : '未知错误');
        setNotice(msg, 'danger');
        addLog(msg, 'danger');
        safeNotify(msg, 'danger');
      }
    } catch (err) {
      if (disposed || saveId !== opSaveId) return;
      const msg = '心声生成失败：' + (err instanceof Error ? err.message : String(err));
      setNotice(msg, 'danger');
      addLog(msg, 'danger');
      safeNotify(msg, 'danger');
    } finally {
      if (!disposed && saveId === opSaveId) {
        busy = false;
        refreshViews();
      }
    }
  }

  async function deleteHeartCurrent() {
    if (!latestHeart || !hasSave || busy) return;
    const opSaveId = saveId;
    const id = latestHeart.id;
    busy = true;
    refreshViews();
    try {
      await df.attachments.delete(id);
      if (disposed || saveId !== opSaveId) return;
      hearts = hearts.filter((h) => h.id !== id);
      sortHearts();
      setNotice('潜意识心声附件已删除', 'success');
      addLog('潜意识心声附件已删除', 'success');
    } catch (err) {
      if (disposed || saveId !== opSaveId) return;
      const msg = '删除心声失败：' + (err instanceof Error ? err.message : String(err));
      setNotice(msg, 'danger');
      safeNotify(msg, 'danger');
    } finally {
      if (!disposed && saveId === opSaveId) {
        busy = false;
        refreshViews();
      }
    }
  }

  function openConsole() {
    const opened = df.ui.openFloatingPanel('console');
    if (!opened) safeNotify('无法打开 HYPNO·LINK 控制台', 'warn');
  }

  function quickArm(spellId) {
    if (!hasSave) {
      safeNotify('请先进入存档', 'warn');
      return;
    }
    if (busy || snapshot.streaming || snapshot.aftermathPending) {
      safeNotify('当前正在生成或场记结算中，请稍候', 'warn');
      return;
    }
    if (catalog.SPELL_MAP[spellId]) {
      prefs.selectedSpell = spellId;
      void persistKv('selectedSpell', spellId);
    }
    refreshViews();
    void performCast('arm');
  }

  async function loadPrefsFromKv(targetSaveId) {
    if (!targetSaveId) return;
    try {
      const kv = await df.kv.getAll();
      if (disposed || saveId !== targetSaveId || !kv || typeof kv !== 'object') return;
      if (catalog.SPELL_MAP[kv.selectedSpell]) prefs.selectedSpell = kv.selectedSpell;
      if (catalog.MIND_LAYER_MAP[kv.mindLayer]) prefs.mindLayer = kv.mindLayer;
      if (catalog.FAIL_MODE_MAP[kv.failMode]) prefs.failMode = kv.failMode;
      const br = Number(kv.baseRate);
      if (Number.isFinite(br)) prefs.baseRate = clamp(Math.round(br), 0, 100);
      if (kv.ignoreMode === 'expose' || kv.ignoreMode === 'blind') prefs.ignoreMode = kv.ignoreMode;
      if (typeof kv.exposeTarget === 'string') prefs.exposeTarget = kv.exposeTarget.slice(0, 60);
      if (typeof kv.selectedTargetId === 'string') prefs.selectedTargetId = kv.selectedTargetId;
      if (kv.groupRollMode === 'each' || kv.groupRollMode === 'unified') prefs.groupRollMode = kv.groupRollMode;
      if (typeof kv.tab === 'string' && ['cast', 'suggest', 'live', 'settings'].includes(kv.tab)) tab = kv.tab;
      if (catalog.SKIN_MAP[kv.skinOverride]) prefs.skinOverride = kv.skinOverride;
      if (catalog.INTRO_PRESETS.some((p) => p.id === kv.introPreset)) prefs.introPreset = kv.introPreset;
      if (kv.targetDir === 'char' || kv.targetDir === 'user') {
        if (lastStateSig === '') {
          prefs.targetDir = kv.targetDir;
          session = Object.assign({}, session, { target: kv.targetDir });
        } else {
          prefs.targetDir = session.target;
        }
      }
      void ensureSkin(effectiveSkinId());
      refreshViews();
    } catch (err) {
      console.warn('[hypno-link] 读取存档界面偏好失败', err);
    }
  }

  function resetSaveScoped() {
    cancelCharge();
    cancelDraftPersist();
    busy = false;
    draftDirty = false;
    footerSummaryCache.clear();
    session = rules.createEmptySessionState();
    lastStateSig = '';
    pendingSession = null;
    pendingBaseSig = '';
    pendingPrev = null;
    logs = [];
    logSeq = 0;
    hearts = [];
    latestHeart = null;
    tab = 'cast';
    pureMode = false;
    notice = '';
    noticeTone = 'neutral';
    attachedCommand = '';
    introNoteDraft = null;
    prefs = defaultPrefs();
  }

  function handleSnapshot(snap) {
    if (disposed) return;
    const prevSaveId = saveId;
    snapshot = snap || df.getSnapshot();
    saveId = snapshot.saveId || null;
    hasSave = Boolean(saveId);
    if (saveId !== prevSaveId) {
      resetSaveScoped();
      syncSessionFromSnapshot(snapshot);
      syncHeartsFromSnapshot(snapshot);
      if (saveId) {
        void loadPrefsFromKv(saveId);
        void ensureSkin(effectiveSkinId());
      }
      refreshViews();
      return;
    }
    if (!hasSave) {
      session = rules.createEmptySessionState();
      lastStateSig = '';
      draftDirty = false;
      cancelDraftPersist();
      hearts = [];
      latestHeart = null;
      refreshViews();
      return;
    }
    syncSessionFromSnapshot(snapshot);
    syncHeartsFromSnapshot(snapshot);
    if (draftDirty && !draftPersistTimer && !busy && !charge && !snapshot.streaming && !snapshot.aftermathPending) {
      const staged = typeof df.getStagedPayload === 'function' ? df.getStagedPayload() : null;
      if (!staged) scheduleDraftRetry(120);
    }
    refreshViews();
  }

  function handlePluginPush(event) {
    if (disposed || !event || typeof event !== 'object') return;
    const payload = event.payload && typeof event.payload === 'object' ? event.payload : null;
    if (!payload) return;
    if (payload.type === 'config_updated') {
      config = rules.sanitizeConfig(payload.config);
      refreshViews();
    } else if (payload.type === 'heart_ready') {
      if (payload.saveId && payload.saveId !== saveId) return;
      if (payload.attachment) pushHeartAttachment(payload.attachment, payload.heartText);
      const text = typeof payload.heartText === 'string' && payload.heartText.trim()
        ? '潜意识心声已生成：' + payload.heartText.trim().slice(0, 40)
        : '潜意识心声已生成';
      addLog(text, 'success');
      setNotice('潜意识心声已生成', 'success');
      refreshViews();
    }
  }

  function scheduleSettingsReload(allowFallbackRetry = true) {
    if (settingsTimer) {
      clearTimeout(settingsTimer);
      timers.delete(settingsTimer);
    }
    const delay = allowFallbackRetry ? 250 : 800;
    settingsTimer = schedule(() => {
      settingsTimer = null;
      const prevWorldId = settings.worldId;
      const prevFollow = settings.skinFollowWorld;
      const next = rules.sanitizeSettings(df.settings.get().settings);
      if (JSON.stringify(next) === JSON.stringify(settings)) {
        if (allowFallbackRetry) scheduleSettingsReload(false);
        return;
      }
      settings = next;
      applyAudioSettings();
      if (next.skinFollowWorld && (next.worldId !== prevWorldId || !prevFollow)) {
        const rec = catalog.WORLD_MAP[next.worldId] && catalog.WORLD_MAP[next.worldId].recSkin;
        if (rec && catalog.SKIN_MAP[rec] && prefs.skinOverride !== rec) {
          prefs.skinOverride = rec;
          void persistKv('skinOverride', rec);
        }
      }
      void ensureSkin(effectiveSkinId());
      refreshViews();
    }, delay);
  }

  const actions = {
    setTab(nextTab) {
      if (!['cast', 'suggest', 'live', 'settings'].includes(nextTab)) return;
      tab = nextTab;
      void persistKv('tab', tab);
      refreshViews();
    },
    setTargetDir,
    setSpell(id) {
      setField('selectedSpell', id);
    },
    setIgnoreMode(mode) {
      setField('ignoreMode', mode);
    },
    setBaseRate(value, persist = true) {
      const n = clamp(Math.round(Number(value) || 0), 0, 100);
      prefs.baseRate = n;
      if (persist) void persistKv('baseRate', n);
      refreshViews();
    },
    setField,
    clearStaged,
    setHeavyOpt(opt, val) {
      if (!catalog.EXTREME_MODULE_MAP[opt]) return;
      if (!config.heavy) {
        refreshViews();
        return;
      }
      void queueConfigUpdate(() => ({ heavyOpts: { [opt]: Boolean(val) } }), '扩展子项已更新');
    },
    addTarget,
    renameTarget,
    removeTarget,
    requestCast,
    fastForwardCharge,
    cancelCharge,
    triggerHijack,
    clearEffect,
    clearAll,
    applyIntro,
    clearIntro,
    sceneTemplate,
    addRule,
    updateRule,
    removeRule,
    regenerateHeart,
    deleteHeartCurrent,
    setSkin,
    resetConfig,
    openConsole,
    quickArm,
    togglePureMode() {
      pureMode = !pureMode;
      refreshViews();
    },
    toggleMedallionStyle() {
      medallionStyle = medallionStyle === 'heart' ? 'face' : 'heart';
      refreshViews();
    },
    jumpToIntro() {
      tab = 'live';
      void persistKv('tab', 'live');
      refreshViews();
    },
    createStage(canvas) {
      const meta = catalog.SKIN_MAP[effectiveSkinId()] || catalog.SKIN_MAP.modern;
      return new audioCanvas.HypnoCanvasStage(canvas, {
        preset: (skin && skin.canvasPreset) || meta.canvasPreset,
        accent: skinVars['--hl-canvas-a'] || skinVars['--hl-pink'] || '#ff83bc',
        accent2: skinVars['--hl-canvas-b'] || '#ffffff',
        accent3: skinVars['--hl-canvas-c'] || skinVars['--hl-pink-deep'] || '#e5488f',
        glow: skinVars['--hl-glow'],
      });
    },
  };

  async function boot() {
    snapshot = df.getSnapshot();
    saveId = snapshot.saveId || null;
    hasSave = Boolean(saveId);
    try {
      const res = await df.invoke('getConfig', {});
      if (res && res.ok && res.config) config = rules.sanitizeConfig(res.config);
    } catch (err) {
      console.warn('[hypno-link] 初次读取规则库失败，已使用默认配置', err);
      config = rules.sanitizeConfig(null);
    }
    if (hasSave) syncSessionFromSnapshot(snapshot);
    if (saveId) await loadPrefsFromKv(saveId);
    await ensureSkin(effectiveSkinId());
    applyAudioSettings();
    syncHeartsFromSnapshot(snapshot);
    if (disposed) return;
    const offPanel = df.ui.mountFloatingPanel('console', (shadowRoot, ctx) => {
      const instance = uiRender.createConsoleView(shadowRoot, Object.assign({}, actions));
      view = instance;
      refreshViews();
      return {
        update() {
          refreshViews();
        },
        unmount() {
          if (view === instance) view = null;
          instance.unmount();
        },
      };
    });
    const offPopover = df.ui.mountActionPopover('quick', (shadowRoot) => {
      const instance = uiRender.createPopoverView(shadowRoot, Object.assign({}, actions));
      popoverView = instance;
      refreshViews();
      return {
        update() {
          refreshViews();
        },
        unmount() {
          if (popoverView === instance) popoverView = null;
          instance.unmount();
        },
      };
    });
    const offFooter = df.ui.registerTurnFooterRenderer('hypno_banner', (shadowRoot, ctx) => {
      let footerCancelled = false;
      let cleanupFooter = null;
      let lastFooterSig = '';
      const turnId = ctx && typeof ctx.turnId === 'string' ? ctx.turnId : '';
      const heartsForTurn = ((ctx && ctx.attachments) || [])
        .filter((a) => a && a.pluginId === df.pluginId && (a.slotKey === 'hypno-heart' || a.title === '潜意识心声'))
        .map((a) => ({ text: a.textContent || '', stale: Boolean(a.stale) }));
      let historicSummary = '';
      const targetSaveId = saveId;
      const renderFooter = (force = false) => {
        if (footerCancelled) return;
        const snapNow = df.getSnapshot();
        const isHead = Boolean(turnId && snapNow.headTurnId === turnId);
        let summary = historicSummary;
        let currentHearts = heartsForTurn;
        if (isHead) {
          const s = session;
          const activeCount = flattenActiveEffects(s).length;
          currentHearts = hearts.filter((h) => h.turnId === turnId);
          summary =
            hasSave && (activeCount > 0 || s.introPending || Boolean(s.lastCastSummary) || currentHearts.length > 0)
              ? '第 ' + (s.round ?? 0) + ' 轮 · 生效 ' + activeCount + ' 项' + (s.introPending ? ' · 引入待发动' : '')
              : '';
        }
        const enabled = settings.chatBanner !== false;
        const badge = (skin && skin.badge) || 'HYPNO·LINK';
        const nextSig = JSON.stringify({ enabled, badge, summary, currentHearts, skinVars });
        if (!force && nextSig === lastFooterSig) return;
        lastFooterSig = nextSig;
        if (cleanupFooter) {
          try {
            cleanupFooter();
          } catch (err) {
            console.warn('[hypno-link] 清理回合战报失败', err);
          }
          cleanupFooter = null;
        }
        cleanupFooter = uiRender.renderTurnFooterBanner(shadowRoot, Object.assign({}, ctx, {
          hypno: {
            enabled,
            badge,
            summary,
            hearts: currentHearts,
            skinVars,
            hooks: { openConsole },
          },
        }));
      };
      const syncFooter = () => renderFooter(false);
      mountedFooters.add(syncFooter);
      renderFooter(true);
      const snap = df.getSnapshot();
      if (!(turnId && snap.headTurnId === turnId) && settings.chatBanner !== false && turnId && targetSaveId && heartsForTurn.length > 0) {
        void loadFooterSummary(turnId, targetSaveId).then((res) => {
          if (footerCancelled || saveId !== targetSaveId || res === historicSummary) return;
          historicSummary = res;
          renderFooter(false);
        });
      }
      return () => {
        footerCancelled = true;
        mountedFooters.delete(syncFooter);
        if (cleanupFooter) {
          try {
            cleanupFooter();
          } catch (err) {
            console.warn('[hypno-link] 清理回合战报失败', err);
          }
          cleanupFooter = null;
        }
      };
    });
    offs.push(offPanel, offPopover, offFooter);
    offs.push(df.subscribeSnapshot((snap) => handleSnapshot(snap)));
    offs.push(df.events.on('plugin.push', handlePluginPush));
    offs.push(df.events.on('plugin.settings_changed', (ev) => {
      if (ev && ev.pluginId && ev.pluginId !== df.pluginId) return;
      scheduleSettingsReload();
    }));
    refreshViews();
  }

  function cleanup() {
    if (disposed) return;
    disposed = true;
    if (charge) {
      clearChargeTimers();
      charge = null;
    }
    for (const t of timers) {
      clearTimeout(t);
      clearInterval(t);
    }
    timers.clear();
    settingsTimer = null;
    pendingCheckTimer = null;
    draftPersistTimer = null;
    draftDirty = false;
    footerSummaryCache.clear();
    mountedFooters.clear();
    pendingSession = null;
    pendingBaseSig = '';
    pendingPrev = null;
    for (const off of offs.splice(0)) {
      try {
        if (typeof off === 'function') off();
      } catch (err) {
        console.warn('[hypno-link] 取消订阅失败', err);
      }
    }
    try {
      if (view && typeof view.unmount === 'function') view.unmount();
    } catch (err) {
      console.warn('[hypno-link] 卸载控制台视图失败', err);
    }
    view = null;
    try {
      if (popoverView && typeof popoverView.unmount === 'function') popoverView.unmount();
    } catch (err) {
      console.warn('[hypno-link] 卸载快捷浮层失败', err);
    }
    popoverView = null;
    audio.dispose();
    if (activeRuntimes.get(df.pluginId) === runtime) activeRuntimes.delete(df.pluginId);
  }

  const runtime = { boot, cleanup };
  return runtime;
}
