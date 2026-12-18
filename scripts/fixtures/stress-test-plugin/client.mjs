/**
 * DreamForge v0.16 应用插件综合压测客户端夹具。
 * 类型参考：plugins/dreamforge-plugin.d.ts（DreamForgeClientSdk）。
 * @typedef {import('../../../plugins/dreamforge-plugin.js').DreamForgeClientSdk} ClientSdk
 */

/**
 * @param {ClientSdk} df
 */
export async function activate(df) {
  const cleanups = [];
  const statusEls = new Set();

  function setStatus(text) {
    for (const el of statusEls) {
      if (el && el.isConnected) el.textContent = text;
    }
  }

  // 1) 回合底部渲染器（Shadow DOM 内挂载）
  cleanups.push(
    df.ui.registerTurnFooterRenderer('stress_footer', (root, ctx) => {
      const wrap = document.createElement('div');
      wrap.className = 'df-plugin-fixture';
      wrap.dataset.dfPlugin = df.pluginId;
      wrap.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;align-items:center;font-size:12px;';

      const status = document.createElement('span');
      status.dataset.pluginStatus = 'true';
      status.textContent = '压测插件就绪';
      statusEls.add(status);

      const stageBtn = document.createElement('button');
      stageBtn.type = 'button';
      stageBtn.dataset.pluginAction = 'stage-payload';
      stageBtn.textContent = '暂存插件载荷';
      stageBtn.style.cssText = 'min-height:32px;padding:4px 10px;border-radius:8px;border:1px solid currentColor;background:transparent;color:inherit;';
      stageBtn.addEventListener('click', async () => {
        const res = await df.stageTurnPayload({
          extensionContext: { title: '压测上下文', content: `插件在回合 ${ctx.turnIndex ?? '?'} 暂存的上下文` },
          extensionBadge: { text: '压测徽章', tone: 'success' },
          pluginStateOps: [
            {
              stateKey: 'stress_buff',
              op: 'set',
              value: { stacks: 1 },
              promptText: '压测增益生效中（持续 3 回合）',
              expiresAfterTurnIndex: (ctx.turnIndex ?? 0) + 2,
            },
          ],
        });
        setStatus(res.ok ? '已暂存本回合插件载荷' : `暂存失败：${res.error || '未知错误'}`);
      });

      const submitBtn = document.createElement('button');
      submitBtn.type = 'button';
      submitBtn.dataset.pluginAction = 'direct-submit';
      submitBtn.textContent = '插件直发';
      submitBtn.style.cssText = stageBtn.style.cssText;
      submitBtn.addEventListener('click', async () => {
        const res = await df.submitAction({
          text: '插件直发行动：发动压测脉冲',
          extensionContext: { title: '直发上下文', content: '来自插件直发入口的上下文' },
          extensionBadge: { text: '直发徽章', tone: 'accent' },
          pluginStateOps: [
            { stateKey: 'direct_pulse', op: 'set', value: { pulse: true }, promptText: '直发脉冲已激活', expiresAfterTurnIndex: (ctx.turnIndex ?? 0) + 1 },
          ],
        });
        setStatus(res.ok ? '插件直发已提交' : `直发失败：${res.error || '未知错误'}`);
      });

      const pingBtn = document.createElement('button');
      pingBtn.type = 'button';
      pingBtn.dataset.pluginAction = 'invoke-ping';
      pingBtn.textContent = '调用服务端';
      pingBtn.style.cssText = stageBtn.style.cssText;
      pingBtn.addEventListener('click', async () => {
        try {
          const res = await df.invoke('ping', { from: 'client', turnId: ctx.turnId });
          setStatus(`服务端回响：${JSON.stringify(res)}`);
        } catch (err) {
          setStatus(`调用失败：${err instanceof Error ? err.message : String(err)}`);
        }
      });

      wrap.append(stageBtn, submitBtn, pingBtn, status);
      root.append(wrap);
      return () => {
        statusEls.delete(status);
        wrap.remove();
      };
    }),
  );

  // 2) 悬浮窗内容（移动端自动收拢为底部抽屉）
  cleanups.push(
    df.ui.mountFloatingPanel('stress_float', (root) => {
      const box = document.createElement('div');
      box.className = 'df-plugin-fixture';
      box.dataset.dfPlugin = df.pluginId;
      box.style.cssText = 'padding:12px;font-size:12px;display:flex;flex-direction:column;gap:8px;';
      const title = document.createElement('div');
      title.textContent = '压测悬浮窗已加载';
      const status = document.createElement('div');
      status.dataset.pluginStatus = 'true';
      status.textContent = '等待操作';
      statusEls.add(status);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.pluginAction = 'float-ping';
      btn.textContent = '悬浮窗回响';
      btn.style.cssText = 'min-height:32px;padding:4px 10px;border-radius:8px;border:1px solid currentColor;background:transparent;color:inherit;';
      btn.addEventListener('click', async () => {
        try {
          const res = await df.invoke('ping', { from: 'floating-panel' });
          status.textContent = `回响：${JSON.stringify(res)}`;
        } catch (err) {
          status.textContent = `失败：${err instanceof Error ? err.message : String(err)}`;
        }
      });
      const snapBtn = document.createElement('button');
      snapBtn.type = 'button';
      snapBtn.dataset.pluginAction = 'float-snapshot';
      snapBtn.textContent = '读取快照';
      snapBtn.style.cssText = btn.style.cssText;
      snapBtn.addEventListener('click', () => {
        const snap = df.getSnapshot();
        status.textContent = `快照：${snap.saveId || '无存档'} / 第${snap.headTurnId || '-'}回`;
      });
      box.append(title, btn, snapBtn, status);
      root.append(box);
      return () => {
        statusEls.delete(status);
        box.remove();
      };
    }),
  );

  // 3) 沙盘侧栏页签
  cleanups.push(
    df.ui.mountSidebarTab('stress_tab', (root) => {
      const box = document.createElement('div');
      box.className = 'df-plugin-fixture';
      box.dataset.dfPlugin = df.pluginId;
      box.style.cssText = 'padding:12px;font-size:12px;';
      box.textContent = `侧栏压测面板 · 插件 ${df.pluginId}`;
      root.append(box);
      return () => box.remove();
    }),
  );

  // 4) 行动栏弹层
  cleanups.push(
    df.ui.mountActionPopover('stress_popover', (root) => {
      const box = document.createElement('div');
      box.className = 'df-plugin-fixture';
      box.dataset.dfPlugin = df.pluginId;
      box.style.cssText = 'padding:12px;font-size:12px;display:flex;flex-direction:column;gap:8px;';
      const label = document.createElement('div');
      label.textContent = '压测动作弹层';
      const fillBtn = document.createElement('button');
      fillBtn.type = 'button';
      fillBtn.dataset.pluginAction = 'popover-fill';
      fillBtn.textContent = '填入行动草稿';
      fillBtn.style.cssText = 'min-height:32px;padding:4px 10px;border-radius:8px;border:1px solid currentColor;background:transparent;color:inherit;';
      fillBtn.addEventListener('click', () => {
        void df.fillInput('来自插件弹层填入的行动草稿');
      });
      const readOnlyPreview = document.createElement('div');
      readOnlyPreview.dataset.pluginSandbox = 'readonly';
      const iframe = df.ui.renderSandboxedHtml(
        '<!doctype html><html><body style="margin:0;font:12px sans-serif;color:#333">只读沙盒 HTML</body></html>',
      );
      iframe.style.cssText = 'width:100%;height:48px;border:1px dashed currentColor;border-radius:8px;';
      readOnlyPreview.append(iframe);
      box.append(label, fillBtn, readOnlyPreview);
      root.append(box);
      return () => box.remove();
    }),
  );

  // 5) 事件订阅 + KV
  cleanups.push(
    df.events.on('turn.committed', (event) => {
      setStatus(`收到回合提交事件 #${event.sequence}`);
      const saveId = df.getSnapshot().saveId;
      if (saveId) void df.kv.set('lastTurnCommitted', event.turnId || null).catch(() => undefined);
    }),
  );

  df.ui.notify('压测插件客户端已加载', 'info');
  return () => {
    for (const fn of cleanups) {
      try {
        if (typeof fn === 'function') fn();
      } catch {
        // ignore cleanup error
      }
    }
  };
}
