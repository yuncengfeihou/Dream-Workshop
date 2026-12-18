/**
 * DreamForge v0.16 应用插件综合压测服务端夹具。
 * 类型参考：plugins/dreamforge-plugin.d.ts（DreamForgeServerSdk）。
 * @typedef {import('../../../plugins/dreamforge-plugin.js').DreamForgeServerSdk} ServerSdk
 */

/** @type {Array<Record<string, unknown>>} */
let eventLog = [];
let counter = 0;

/**
 * @param {ServerSdk} df
 */
export async function activate(df) {
  df.actions.register('ping', async (args) => ({
    pong: true,
    pluginId: df.pluginId,
    apiLabel: df.settings.apiLabel ?? null,
    args: args ?? null,
  }));

  df.actions.register('echo', async (args) => ({
    ok: true,
    echo: args ?? null,
    settings: { ...df.settings },
  }));

  df.actions.register('getState', async () => ({
    counter,
    events: eventLog.slice(),
    settings: { ...df.settings },
    pluginDir: df.pluginDir,
    dataDir: df.dataDir,
  }));

  df.actions.register('resetState', async () => {
    counter = 0;
    eventLog = [];
    return { ok: true };
  });

  df.actions.register('setCounter', async (args) => {
    counter = Number(args?.counter ?? 0);
    return { counter };
  });

  df.actions.register('createToken', async (args) => {
    const token = await df.tasks.createToken({
      saveId: args?.saveId,
      turnId: args?.turnId,
      slotKey: args?.slotKey,
      invalidationPolicy: args?.invalidationPolicy,
    });
    return { token };
  });

  df.actions.register('isTokenValid', async (args) => {
    const valid = await df.tasks.isTokenValid(args?.token, {
      saveId: args?.saveId,
      turnId: args?.turnId,
      expectedProseVersion: args?.expectedProseVersion,
      proseBound: args?.proseBound,
    });
    return { valid };
  });

  df.actions.register('attach', async (args) => df.turn.attach(args || {}));

  df.actions.register('attachNote', async (args) => {
    const saveId = args?.saveId;
    const turnId = args?.turnId;
    const slotKey = args?.slotKey ?? 'note';
    const token = await df.tasks.createToken({
      saveId,
      turnId,
      slotKey,
      invalidationPolicy: args?.invalidationPolicy || 'prose_bound',
    });
    return await df.turn.attach({
      saveId,
      turnId,
      taskToken: token,
      slotKey,
      kind: args?.kind || 'markdown',
      invalidationPolicy: args?.invalidationPolicy || 'prose_bound',
      title: args?.title || '插件小剧场',
      textContent: args?.textContent || '# 小剧场\n\n插件生成的旁路附件内容。',
      expectedProseVersion: args?.expectedProseVersion,
      meta: { source: 'stress-test-plugin' },
    });
  });

  df.actions.register('attachMedia', async (args) => {
    const saveId = args?.saveId;
    const turnId = args?.turnId;
    const slotKey = args?.slotKey ?? 'media';
    const token = await df.tasks.createToken({
      saveId,
      turnId,
      slotKey,
      invalidationPolicy: args?.invalidationPolicy || 'prose_bound',
    });
    const payload = Buffer.from(String(args?.mediaText ?? 'dreamforge-media-bytes'), 'utf8').toString('base64');
    return await df.turn.attach({
      saveId,
      turnId,
      taskToken: token,
      slotKey,
      kind: args?.kind || 'audio',
      invalidationPolicy: args?.invalidationPolicy || 'prose_bound',
      title: args?.title || '插件媒体',
      mimeType: args?.mimeType || 'audio/mpeg',
      mediaBase64: payload,
      mediaExt: args?.mediaExt || 'mp3',
      expectedProseVersion: args?.expectedProseVersion,
    });
  });

  df.actions.register('applyHeadStateOps', async (args) =>
    df.turn.applyHeadStateOps({
      saveId: args?.saveId,
      expectedHeadTurnId: args?.expectedHeadTurnId,
      expectedTimelineRevision: args?.expectedTimelineRevision,
      expectedContentRevision: args?.expectedContentRevision,
      ops: args?.ops || [],
    }),
  );

  df.actions.register('push', async (args) => {
    await df.pushToClient(args?.payload ?? { hello: 'client' });
    return { pushed: true };
  });

  df.actions.register('deadLoop', async () => {
    // 故意阻塞事件循环：用于验证发包计时心跳超时后强杀重启（PL-13）
    const sab = new SharedArrayBuffer(4);
    Atomics.wait(new Int32Array(sab), 0, 0);
    return { never: true };
  });

  df.actions.register('savesInfo', async () => ({
    saves: await df.saves.list(),
    worldpacks: await df.worldpacks.list(),
  }));

  df.actions.register('llmCall', async (args) =>
    df.llm.generate({
      endpoint: args?.endpoint || 'logic',
      system: args?.system || '',
      messages: args?.messages || [{ role: 'user', content: 'ping' }],
      maxTokens: args?.maxTokens || 32,
      timeoutMs: args?.timeoutMs || 5000,
    }),
  );

  df.events.on('turn.committed', (event) => {
    eventLog.push({ type: 'on:turn.committed', turnId: event.turnId ?? null, sequence: event.sequence });
    if (eventLog.length > 200) eventLog = eventLog.slice(-200);
  });
  df.events.on('attachment.updated', (event) => {
    eventLog.push({ type: 'on:attachment.updated', saveId: event.saveId ?? null, sequence: event.sequence });
    if (eventLog.length > 200) eventLog = eventLog.slice(-200);
  });
  df.events.on('*', (event) => {
    eventLog.push({ type: `on:${event.type}`, sequence: event.sequence });
    if (eventLog.length > 200) eventLog = eventLog.slice(-200);
  });

  df.log.info('stress-test-plugin activated', { apiLabel: df.settings.apiLabel });
}

/**
 * @param {ServerSdk} df
 */
export async function deactivate(df) {
  df.log.info('stress-test-plugin deactivated');
}
