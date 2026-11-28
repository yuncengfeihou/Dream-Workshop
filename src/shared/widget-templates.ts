import type { WorldPackUiExtension } from './types.js';

/**
 * 造梦工坊 P4.2 标杆参考沙盒微件范本库（100% 通用数据驱动，零作品硬编码）：
 * 1. 古风定制黑金卷轴状态面板（sidebar_tab）
 * 2. 现代手机聊天 / 情报终端 Demo（sidebar_tab）
 * 3. 正文内嵌通讯终端卡片（inline_widget，matchTag: 'intel_phone'）
 */

const CLASSIC_SCROLL_PANEL_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<style>
  body {
    padding: 10px 10px 16px;
    font-family: var(--font-serif, "Noto Serif SC", "Songti SC", Georgia, serif);
    color: var(--text-main, #ece4d6);
    background: transparent;
  }
  .scroll-wrap {
    position: relative;
    border: 1px solid var(--border-strong, rgba(213, 172, 103, 0.45));
    border-radius: 12px;
    background:
      radial-gradient(circle at 88% 8%, rgba(213, 172, 103, 0.14), transparent 46%),
      linear-gradient(180deg, var(--bg-page, #141419) 0%, var(--bg-panel, #111116) 100%);
    overflow: hidden;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
  }
  .scroll-wrap::before,
  .scroll-wrap::after {
    content: "";
    display: block;
    height: 6px;
    background: linear-gradient(90deg, transparent, var(--accent-primary, #d5ac67), transparent);
    opacity: 0.55;
  }
  .scroll-header {
    padding: 12px 14px 10px;
    border-bottom: 1px solid var(--border-subtle, rgba(213, 172, 103, 0.2));
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
  }
  .scroll-phase {
    font-size: 11px;
    letter-spacing: 0.16em;
    color: var(--accent-primary, #d5ac67);
    font-weight: 700;
  }
  .scroll-era {
    margin-top: 3px;
    font-size: 15px;
    font-weight: 700;
    color: var(--text-main, #ece4d6);
  }
  .scroll-loc {
    margin-top: 2px;
    font-size: 11px;
    color: var(--text-muted, #958c7e);
    font-family: var(--font-sans, sans-serif);
  }
  .seal {
    flex-shrink: 0;
    border: 1.5px solid var(--accent-danger, #d15a5a);
    color: var(--accent-danger, #d15a5a);
    background: var(--accent-danger-soft, rgba(209, 90, 90, 0.12));
    border-radius: 6px;
    padding: 3px 6px;
    font-size: 10px;
    font-weight: 700;
    line-height: 1.25;
    text-align: center;
    letter-spacing: 0.08em;
  }
  .section {
    padding: 11px 14px;
    border-bottom: 1px dashed var(--border-subtle, rgba(213, 172, 103, 0.18));
  }
  .section:last-child { border-bottom: 0; }
  .sec-title {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.12em;
    color: var(--accent-primary, #d5ac67);
    margin-bottom: 8px;
  }
  .sec-sub {
    font-size: 10px;
    font-weight: 400;
    letter-spacing: 0;
    color: var(--text-muted, #958c7e);
    font-family: var(--font-sans, sans-serif);
  }
  .protag-box {
    background: var(--bg-elevated, #1c1b22);
    border: 1px solid var(--border-subtle, rgba(213, 172, 103, 0.18));
    border-radius: 8px;
    padding: 9px 11px;
  }
  .protag-top {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }
  .protag-name {
    font-size: 14px;
    font-weight: 700;
  }
  .protag-age {
    font-size: 11px;
    color: var(--accent-secondary, #68b8a0);
    font-family: var(--font-sans, sans-serif);
  }
  .protag-rank {
    margin-top: 3px;
    font-size: 11px;
    color: var(--text-muted, #958c7e);
    font-family: var(--font-sans, sans-serif);
  }
  .protag-focus {
    margin-top: 6px;
    font-size: 11.5px;
    line-height: 1.55;
    color: var(--text-secondary, #cdc3b3);
  }
  .meters {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 7px;
    margin-top: 8px;
  }
  .meter-card {
    background: var(--bg-page, #141419);
    border: 1px solid var(--border-subtle, rgba(213, 172, 103, 0.16));
    border-radius: 7px;
    padding: 6px 8px;
    font-family: var(--font-sans, sans-serif);
  }
  .meter-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 10.5px;
  }
  .meter-label { color: var(--text-muted, #958c7e); }
  .meter-val { font-weight: 700; color: var(--accent-primary, #d5ac67); }
  .meter-val.jade { color: var(--accent-secondary, #68b8a0); }
  .meter-val.crimson { color: var(--accent-danger, #d15a5a); }
  .meter-bar {
    margin-top: 5px;
    height: 4px;
    border-radius: 99px;
    background: var(--bg-app, #0c0c0f);
    overflow: hidden;
  }
  .meter-fill {
    height: 100%;
    border-radius: 99px;
    background: linear-gradient(90deg, var(--accent-primary, #d5ac67), var(--accent-secondary, #68b8a0));
    transition: width 260ms ease;
  }
  .char-list {
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .char-card {
    background: var(--bg-elevated, #1c1b22);
    border: 1px solid var(--border-subtle, rgba(213, 172, 103, 0.16));
    border-radius: 8px;
    padding: 8px 10px;
    transition: border-color 150ms ease;
  }
  .char-card.dead {
    opacity: 0.62;
    border-color: var(--accent-danger-soft, rgba(209, 90, 90, 0.24));
  }
  .char-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    cursor: pointer;
  }
  .char-name {
    font-size: 13px;
    font-weight: 700;
  }
  .pill {
    font-family: var(--font-sans, sans-serif);
    font-size: 10px;
    padding: 1px 6px;
    border-radius: 99px;
    background: var(--accent-secondary-soft, rgba(104, 184, 160, 0.15));
    color: var(--accent-secondary, #68b8a0);
  }
  .pill.dead {
    background: var(--accent-danger-soft, rgba(209, 90, 90, 0.15));
    color: var(--accent-danger, #d15a5a);
  }
  .pill.idle {
    background: var(--bg-page, #141419);
    color: var(--text-muted, #958c7e);
  }
  .char-role {
    margin-top: 2px;
    font-size: 10.5px;
    color: var(--text-muted, #958c7e);
    font-family: var(--font-sans, sans-serif);
  }
  .char-sit {
    margin-top: 4px;
    font-size: 11px;
    line-height: 1.48;
    color: var(--text-secondary, #cdc3b3);
    font-family: var(--font-sans, sans-serif);
  }
  .char-cse {
    margin-top: 6px;
    padding-top: 6px;
    border-top: 1px solid var(--border-subtle, rgba(213, 172, 103, 0.15));
    font-size: 10.5px;
    line-height: 1.5;
    color: var(--text-muted, #958c7e);
    font-family: var(--font-sans, sans-serif);
  }
  .char-cse div { margin-bottom: 3px; }
  .char-actions {
    margin-top: 7px;
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }
  .btn {
    border: 1px solid var(--border-strong, rgba(213, 172, 103, 0.42));
    background: var(--accent-primary-soft, rgba(213, 172, 103, 0.14));
    color: var(--accent-primary, #d5ac67);
    border-radius: 6px;
    padding: 3px 8px;
    font-size: 10.5px;
    font-family: var(--font-sans, sans-serif);
    cursor: pointer;
    transition: filter 140ms ease, transform 100ms ease;
  }
  .btn:hover:not(:disabled) { filter: brightness(1.12); }
  .btn:active:not(:disabled) { transform: translateY(0.5px); }
  .btn:disabled { opacity: 0.4; cursor: not-allowed; }
  .btn.jade {
    border-color: var(--accent-secondary, #68b8a0);
    background: var(--accent-secondary-soft, rgba(104, 184, 160, 0.15));
    color: var(--accent-secondary, #68b8a0);
  }
  .loop-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    background: var(--bg-elevated, #1c1b22);
    border: 1px solid var(--border-subtle, rgba(213, 172, 103, 0.14));
    border-radius: 7px;
    padding: 6px 9px;
    margin-bottom: 6px;
    font-family: var(--font-sans, sans-serif);
  }
  .loop-item:last-child { margin-bottom: 0; }
  .loop-title { font-size: 11px; font-weight: 600; color: var(--text-main, #ece4d6); }
  .loop-detail { font-size: 10px; color: var(--text-muted, #958c7e); margin-top: 2px; }
  .tomb-chip {
    display: inline-block;
    margin: 0 5px 5px 0;
    padding: 2px 7px;
    border-radius: 5px;
    font-size: 10px;
    font-family: var(--font-sans, sans-serif);
    background: var(--accent-danger-soft, rgba(209, 90, 90, 0.14));
    color: var(--accent-danger, #d15a5a);
  }
  .footer-sync {
    padding: 8px 14px;
    background: var(--bg-app, #0c0c0f);
    font-family: var(--font-mono, monospace);
    font-size: 10px;
    color: var(--text-muted, #958c7e);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  .toast {
    position: fixed;
    left: 14px;
    right: 14px;
    bottom: 10px;
    padding: 6px 10px;
    border-radius: 8px;
    font-size: 11px;
    font-family: var(--font-sans, sans-serif);
    background: var(--bg-elevated, #1c1b22);
    border: 1px solid var(--accent-primary, #d5ac67);
    color: var(--accent-primary, #d5ac67);
    text-align: center;
    opacity: 0;
    pointer-events: none;
    transition: opacity 180ms ease;
  }
  .toast.show { opacity: 1; }
</style>
</head>
<body>
<div id="app"></div>
<div id="toast" class="toast"></div>
<script>
(function () {
  var expanded = {};
  var syncCount = 0;
  var toastTimer = null;

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(msg) {
    var el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2000);
  }

  function render(snap) {
    if (!snap || !snap.state) return;
    syncCount += 1;
    var st = snap.state;
    var wp = snap.worldPack || {};
    var meters = wp.meters || [];
    var skills = wp.explicitSkills || [];
    var targetSkill = null;
    for (var si = 0; si < skills.length; si++) {
      if (skills[si].requiresTarget) { targetSkill = skills[si]; break; }
    }
    var nonTargetSkill = null;
    for (var sj = 0; sj < skills.length; sj++) {
      if (!skills[sj].requiresTarget) { nonTargetSkill = skills[sj]; break; }
    }

    var meterHtml = meters.map(function (m) {
      var val = Number((st.protagonist && st.protagonist.meters && st.protagonist.meters[m.key]) || 0);
      var min = m.min != null ? m.min : 0;
      var max = m.max != null ? m.max : 100;
      var pct = max > min ? Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100)) : 0;
      var cls = m.color === 'jade' ? 'jade' : m.color === 'crimson' ? 'crimson' : '';
      return '<div class="meter-card">'
        + '<div class="meter-row"><span class="meter-label">' + esc(m.label) + '</span>'
        + '<span class="meter-val ' + cls + '">' + esc(val) + esc(m.unit || '') + '</span></div>'
        + '<div class="meter-bar"><div class="meter-fill" style="width:' + pct + '%"></div></div>'
        + '</div>';
    }).join('');

    var charEntries = Object.entries(st.characters || {}).filter(function (pair) {
      return pair[1] && pair[1].tier !== 'minor';
    });
    var tierOrder = { core: 0, vip: 1, promoted: 2, minor: 3 };
    charEntries.sort(function (a, b) {
      var da = a[1].status === '已故' ? 9 : (tierOrder[a[1].tier] != null ? tierOrder[a[1].tier] : 5);
      var db = b[1].status === '已故' ? 9 : (tierOrder[b[1].tier] != null ? tierOrder[b[1].tier] : 5);
      return da - db;
    });

    var charsHtml = charEntries.slice(0, 10).map(function (pair) {
      var name = pair[0];
      var c = pair[1];
      var isDead = c.status === '已故';
      var isOpen = Boolean(expanded[name]);
      var pillCls = isDead ? 'dead' : (c.status === '活跃' ? '' : 'idle');
      var canAffordTargetSkill = targetSkill
        ? Number((st.protagonist.meters || {})[targetSkill.costMeterKey] || 0) >= targetSkill.cost
        : false;
      return '<div class="char-card ' + (isDead ? 'dead' : '') + '">'
        + '<div class="char-head" data-toggle="' + esc(name) + '">'
        + '<span class="char-name">' + esc(name) + (c.tier === 'promoted' ? ' · 晋升' : '') + '</span>'
        + '<span class="pill ' + pillCls + '">' + esc(c.status) + '</span>'
        + '</div>'
        + '<div class="char-role">' + esc(c.role || '') + (c.title ? '｜' + esc(c.title) : '') + '</div>'
        + '<div class="char-sit">' + esc((c.cse && c.cse.situational) || c.delta || '') + '</div>'
        + (isOpen && c.cse
          ? '<div class="char-cse">'
            + '<div><strong>核心：</strong>' + esc(c.cse.core) + '</div>'
            + '<div><strong>倾向：</strong>' + esc(c.cse.adaptive) + '</div>'
            + '</div>'
          : '')
        + (!isDead
          ? '<div class="char-actions">'
            + '<button class="btn" data-fill="' + esc('寻机试探' + name + '近况，观其言色与真实意图。') + '">试探动向</button>'
            + (targetSkill
              ? '<button class="btn jade" ' + (canAffordTargetSkill ? '' : 'disabled') + ' data-skill="' + esc(targetSkill.id) + '" data-target="' + esc(name) + '">✦ ' + esc(targetSkill.label) + '</button>'
              : '')
            + '</div>'
          : '')
        + '</div>';
    }).join('');

    var openLoops = (st.openLoops || []).filter(function (l) {
      return l.status === 'open' || l.status === 'progressed';
    });
    var loopsHtml = openLoops.length === 0
      ? '<div style="font-size:11px;color:var(--text-muted);font-family:var(--font-sans)">眼下风平浪静，暂无未决因果。</div>'
      : openLoops.slice(0, 6).map(function (l) {
        var due = l.triggerAfterDay != null
          ? (st.world.elapsedDays >= l.triggerAfterDay ? '【已到时】' : '第' + l.triggerAfterDay + '日')
          : '';
        return '<div class="loop-item">'
          + '<div style="min-width:0;flex:1">'
          + '<div class="loop-title">' + esc(l.title) + (due ? ' <span style="color:var(--accent-primary)">' + esc(due) + '</span>' : '') + '</div>'
          + '<div class="loop-detail">' + esc(l.detail) + '</div>'
          + '</div>'
          + '<button class="btn" data-fill="' + esc('着手处理未决事项「' + l.title + '」：') + '">落子</button>'
          + '</div>';
      }).join('');

    var tombHtml = (st.tombstones || []).length > 0
      ? '<div class="section">'
        + '<div class="sec-title"><span>永久碑录</span><span class="sec-sub">' + st.tombstones.length + ' 条</span></div>'
        + '<div>' + st.tombstones.map(function (t) { return '<span class="tomb-chip">' + esc(t) + '</span>'; }).join('') + '</div>'
        + '</div>'
      : '';

    var skillQuickBar = nonTargetSkill
      ? '<button class="btn jade" data-skill="' + esc(nonTargetSkill.id) + '">✦ ' + esc(nonTargetSkill.label) + '</button>'
      : '';

    var html = '<div class="scroll-wrap">'
      + '<div class="scroll-header">'
      + '<div>'
      + '<div class="scroll-phase">' + esc(st.world.phaseName || wp.title || '锦匣卷轴') + '</div>'
      + '<div class="scroll-era">' + esc(st.world.eraDate) + ' · ' + esc(st.world.weather) + '</div>'
      + '<div class="scroll-loc">' + esc(st.world.location) + '（已历 ' + esc(snap.age.elapsedYears) + ' 年 / ' + esc(snap.age.elapsedDays) + ' 日）</div>'
      + '</div>'
      + '<div class="seal">第' + esc(snap.turnIndex) + '回<br/>' + esc(snap.branchName || '主线') + '</div>'
      + '</div>'

      + '<div class="section">'
      + '<div class="sec-title"><span>命盘与度衡</span>' + skillQuickBar + '</div>'
      + '<div class="protag-box">'
      + '<div class="protag-top">'
      + '<span class="protag-name">' + esc(st.protagonist.name) + '</span>'
      + '<span class="protag-age">' + esc(snap.age.protagonistAge) + ' 岁</span>'
      + '</div>'
      + (st.protagonist.rankTitle ? '<div class="protag-rank">' + esc(st.protagonist.rankTitle) + '</div>' : '')
      + '<div class="protag-focus">' + esc(st.protagonist.currentFocus || '') + '</div>'
      + (meterHtml ? '<div class="meters">' + meterHtml + '</div>' : '')
      + '</div>'
      + '</div>'

      + '<div class="section">'
      + '<div class="sec-title"><span>群像玉牌</span><span class="sec-sub">点击姓名展开 CSE 心境</span></div>'
      + '<div class="char-list">' + (charsHtml || '<div style="font-size:11px;color:var(--text-muted)">暂无核心人物记录</div>') + '</div>'
      + '</div>'

      + '<div class="section">'
      + '<div class="sec-title"><span>未决因果卷</span><span class="sec-sub">' + openLoops.length + ' 项活跃</span></div>'
      + loopsHtml
      + '</div>'

      + tombHtml

      + '<div class="footer-sync">'
      + '<span>NODE ' + esc((snap.headTurnId || '').slice(-8)) + '</span>'
      + '<span>SDK v' + esc(snap.version) + ' · SYNC #' + syncCount + '</span>'
      + '</div>'
      + '</div>';

    var root = document.getElementById('app');
    root.innerHTML = html;

    root.querySelectorAll('[data-toggle]').forEach(function (el) {
      el.addEventListener('click', function () {
        var name = el.getAttribute('data-toggle');
        expanded[name] = !expanded[name];
        render(window.DreamForgeUI.getSnapshot());
      });
    });
    root.querySelectorAll('[data-fill]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var txt = btn.getAttribute('data-fill') || '';
        window.DreamForgeUI.fillInput(txt).then(function (r) {
          showToast(r && r.ok ? '已填入行动框，可微调后发送' : '填入失败');
        });
      });
    });
    root.querySelectorAll('[data-skill]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var skId = btn.getAttribute('data-skill') || '';
        var tgt = btn.getAttribute('data-target') || undefined;
        window.DreamForgeUI.triggerSkill(skId, tgt).then(function (r) {
          if (r && r.ok) showToast('已锁定技能' + (tgt ? ' → ' + tgt : ''));
          else showToast((r && r.error) || '资源不足或技能不可用');
        });
      });
    });

    window.DreamForgeUI.reportHeight();
  }

  render(window.DreamForgeUI.getSnapshot());
  window.DreamForgeUI.onStateChange(render);
})();
</script>
</body>
</html>`;

const MODERN_INTEL_TERMINAL_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<style>
  body {
    padding: 10px 10px 14px;
    font-family: var(--font-sans, "Inter", "PingFang SC", sans-serif);
    color: var(--text-main, #e2f4ff);
    background: transparent;
  }
  .phone-shell {
    border: 1.5px solid var(--border-strong, rgba(34, 211, 238, 0.45));
    border-radius: 22px;
    background: var(--bg-page, #0a101e);
    box-shadow: 0 12px 28px rgba(0, 0, 0, 0.36);
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
  .status-bar {
    padding: 8px 14px;
    background: var(--bg-app, #050811);
    border-bottom: 1px solid var(--border-subtle, rgba(34, 211, 238, 0.16));
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-family: var(--font-mono, monospace);
    font-size: 10px;
    color: var(--text-muted, #6f93b0);
  }
  .status-dot {
    display: inline-block;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--accent-secondary, #34d399);
    margin-right: 5px;
    vertical-align: middle;
  }
  .status-dot.busy {
    background: var(--accent-primary, #22d3ee);
  }
  .app-head {
    padding: 10px 14px;
    border-bottom: 1px solid var(--border-subtle, rgba(34, 211, 238, 0.16));
    background: var(--bg-panel, #080d19);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .app-title {
    font-size: 13px;
    font-weight: 700;
    color: var(--accent-primary, #22d3ee);
  }
  .app-sub {
    font-size: 10px;
    color: var(--text-muted, #6f93b0);
    margin-top: 2px;
  }
  .turn-badge {
    font-family: var(--font-mono, monospace);
    font-size: 10px;
    padding: 3px 8px;
    border-radius: 99px;
    background: var(--accent-primary-soft, rgba(34, 211, 238, 0.14));
    color: var(--accent-primary, #22d3ee);
    border: 1px solid var(--border-strong, rgba(34, 211, 238, 0.35));
    white-space: nowrap;
  }
  .tab-bar {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    background: var(--bg-panel, #080d19);
    border-bottom: 1px solid var(--border-subtle, rgba(34, 211, 238, 0.16));
  }
  .tab-btn {
    border: 0;
    background: transparent;
    color: var(--text-muted, #6f93b0);
    padding: 8px 4px;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    border-bottom: 2px solid transparent;
  }
  .tab-btn.active {
    color: var(--accent-primary, #22d3ee);
    border-bottom-color: var(--accent-primary, #22d3ee);
    background: var(--accent-primary-soft, rgba(34, 211, 238, 0.08));
  }
  .screen {
    padding: 11px 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-height: 220px;
  }
  .bubble {
    max-width: 92%;
    border-radius: 14px;
    padding: 8px 11px;
    font-size: 11.5px;
    line-height: 1.5;
    border: 1px solid var(--border-subtle, rgba(34, 211, 238, 0.18));
    background: var(--bg-elevated, #101a2e);
    color: var(--text-main, #e2f4ff);
  }
  .bubble.me {
    align-self: flex-end;
    background: var(--accent-primary-soft, rgba(34, 211, 238, 0.16));
    border-color: var(--border-strong, rgba(34, 211, 238, 0.4));
  }
  .bubble-meta {
    font-size: 10px;
    color: var(--accent-secondary, #c084fc);
    font-weight: 600;
    margin-bottom: 3px;
    display: flex;
    justify-content: space-between;
    gap: 8px;
  }
  .contact-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 10px;
    border-radius: 12px;
    background: var(--bg-elevated, #101a2e);
    border: 1px solid var(--border-subtle, rgba(34, 211, 238, 0.15));
  }
  .contact-name { font-size: 12px; font-weight: 700; }
  .contact-role { font-size: 10px; color: var(--text-muted, #6f93b0); margin-top: 2px; }
  .quick-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    padding: 0 12px 8px;
  }
  .chip {
    border: 1px solid var(--border-subtle, rgba(34, 211, 238, 0.22));
    background: var(--bg-elevated, #101a2e);
    color: var(--text-secondary, #b2d4ea);
    border-radius: 99px;
    padding: 3px 9px;
    font-size: 10.5px;
    cursor: pointer;
  }
  .chip:hover { border-color: var(--accent-primary, #22d3ee); color: var(--accent-primary, #22d3ee); }
  .composer {
    padding: 9px 10px 10px;
    border-top: 1px solid var(--border-subtle, rgba(34, 211, 238, 0.16));
    background: var(--bg-panel, #080d19);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .composer-input {
    width: 100%;
    border: 1px solid var(--border-subtle, rgba(34, 211, 238, 0.24));
    background: var(--bg-page, #0a101e);
    color: var(--text-main, #e2f4ff);
    border-radius: 10px;
    padding: 7px 10px;
    font-size: 11.5px;
    outline: none;
  }
  .composer-input:focus { border-color: var(--accent-primary, #22d3ee); }
  .composer-actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  .btn {
    border: 1px solid var(--border-strong, rgba(34, 211, 238, 0.4));
    background: var(--bg-elevated, #101a2e);
    color: var(--text-main, #e2f4ff);
    border-radius: 8px;
    padding: 5px 9px;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
  }
  .btn.primary {
    background: var(--accent-primary, #22d3ee);
    color: var(--accent-primary-contrast, #03131a);
    border-color: transparent;
  }
  .btn:disabled { opacity: 0.42; cursor: not-allowed; }
  .mini-log {
    font-family: var(--font-mono, monospace);
    font-size: 9.5px;
    color: var(--text-muted, #6f93b0);
    padding: 5px 12px 7px;
    background: var(--bg-app, #050811);
    display: flex;
    justify-content: space-between;
  }
</style>
</head>
<body>
<div id="root"></div>
<script>
(function () {
  var activeTab = 'feed';
  var draftMsg = '';
  var feedback = '';
  var syncSeq = 0;

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function render(snap) {
    if (!snap || !snap.state) return;
    syncSeq += 1;
    var st = snap.state;
    var wp = snap.worldPack || {};
    var metersSummary = (wp.meters || []).slice(0, 2).map(function (m) {
      return m.label + ':' + ((st.protagonist.meters || {})[m.key] != null ? st.protagonist.meters[m.key] : 0) + (m.unit || '');
    }).join(' · ');

    var screenHtml = '';
    if (activeTab === 'feed') {
      var msgs = [];
      if (snap.latestTurn && snap.latestTurn.userInput) {
        msgs.push({ me: true, who: st.protagonist.name, tag: '第' + snap.turnIndex + '节', text: snap.latestTurn.userInput });
      }
      var activeLoops = (st.openLoops || []).filter(function (l) { return l.status === 'open' || l.status === 'progressed'; });
      activeLoops.slice(0, 4).forEach(function (l) {
        msgs.push({
          me: false,
          who: l.counterparty || l.owner || '加密任务频道',
          tag: l.kind,
          text: '【' + l.title + '】' + l.detail + (l.exactQuote ? ' ——“' + l.exactQuote + '”' : ''),
        });
      });
      (st.epistemicFacts || []).slice(-3).forEach(function (f) {
        msgs.push({
          me: false,
          who: f.visibility === 'private' ? '私密备忘' : '情报广播',
          tag: f.visibility,
          text: f.summary,
        });
      });
      if (msgs.length === 0) {
        msgs.push({
          me: false,
          who: '终端中控',
          tag: '在线',
          text: '已接入当前时间线（' + st.world.location + '）。输入消息可直接向剧情发起通讯或行动。',
        });
      }
      screenHtml = msgs.map(function (m) {
        return '<div class="bubble ' + (m.me ? 'me' : '') + '">'
          + '<div class="bubble-meta"><span>' + esc(m.who) + '</span><span>' + esc(m.tag) + '</span></div>'
          + '<div>' + esc(m.text) + '</div>'
          + '</div>';
      }).join('');
    } else if (activeTab === 'contacts') {
      var chars = Object.entries(st.characters || {});
      var firstSkill = (wp.explicitSkills || [])[0] || null;
      screenHtml = chars.length === 0
        ? '<div style="font-size:11px;color:var(--text-muted)">通讯录暂无已登记联系人。</div>'
        : chars.slice(0, 8).map(function (pair) {
          var name = pair[0];
          var c = pair[1];
          var alive = c.status !== '已故';
          return '<div class="contact-row">'
            + '<div style="min-width:0;flex:1">'
            + '<div class="contact-name">' + esc(name) + ' <span style="font-size:10px;color:' + (alive ? 'var(--accent-secondary)' : 'var(--accent-danger)') + '">[' + esc(c.status) + ']</span></div>'
            + '<div class="contact-role">' + esc(c.role || '') + '</div>'
            + '</div>'
            + (alive
              ? '<div style="display:flex;gap:4px;flex-shrink:0">'
                + '<button class="btn" data-contact-msg="' + esc(name) + '">发讯</button>'
                + (firstSkill ? '<button class="btn" data-contact-skill="' + esc(firstSkill.id) + '" data-target="' + esc(name) + '">技能</button>' : '')
                + '</div>'
              : '')
            + '</div>';
        }).join('');
    } else {
      var evs = snap.latestEvents || [];
      screenHtml = '<div style="font-size:11px;color:var(--text-muted)">本节点最近事件快照（随分支/Swipe 实时同步）：</div>'
        + (evs.length === 0
          ? '<div class="bubble">当前节点暂无附加事件记录。</div>'
          : evs.map(function (e) {
            return '<div class="bubble" style="opacity:' + (e.enabled ? '1' : '0.45') + ';text-decoration:' + (e.enabled ? 'none' : 'line-through') + '">'
              + '<div class="bubble-meta"><span>' + esc(e.type) + '</span><span>' + (e.enabled ? '生效' : '已撤销') + '</span></div>'
              + '<div>' + esc(e.badge) + '</div></div>';
          }).join(''));
    }

    var opts = (snap.latestTurn && snap.latestTurn.options) || [];
    var quickHtml = opts.slice(0, 3).map(function (o) {
      return '<button class="chip" data-chip="' + esc(o.actionText) + '">' + esc(o.label) + '</button>';
    }).join('')
      + '<button class="chip" data-chip="' + esc('打开终端核查当前地点「' + st.world.location + '」的最新情报动向。') + '">速查情报</button>';

    var html = '<div class="phone-shell">'
      + '<div class="status-bar">'
      + '<span><span class="status-dot ' + (snap.streaming ? 'busy' : '') + '"></span>' + (snap.streaming ? 'SYNCING' : '5G · ENC') + '</span>'
      + '<span>' + esc(st.world.eraDate) + '</span>'
      + '</div>'
      + '<div class="app-head">'
      + '<div style="min-width:0">'
      + '<div class="app-title">随身情报终端</div>'
      + '<div class="app-sub">' + esc(st.world.location) + (metersSummary ? ' · ' + esc(metersSummary) : '') + '</div>'
      + '</div>'
      + '<div class="turn-badge">' + esc(snap.branchName) + ' #' + esc(snap.turnIndex) + '</div>'
      + '</div>'
      + '<div class="tab-bar">'
      + '<button class="tab-btn ' + (activeTab === 'feed' ? 'active' : '') + '" data-tab="feed">密讯流</button>'
      + '<button class="tab-btn ' + (activeTab === 'contacts' ? 'active' : '') + '" data-tab="contacts">联系人</button>'
      + '<button class="tab-btn ' + (activeTab === 'events' ? 'active' : '') + '" data-tab="events">时间线日志</button>'
      + '</div>'
      + '<div class="screen">' + screenHtml + '</div>'
      + '<div class="quick-chips">' + quickHtml + '</div>'
      + '<div class="composer">'
      + '<input id="msgInput" class="composer-input" type="text" value="' + esc(draftMsg) + '" placeholder="通过终端发送消息或触发行动…" />'
      + '<div class="composer-actions">'
      + '<button id="btnFill" class="btn">填入草稿</button>'
      + '<button id="btnSend" class="btn primary" ' + (snap.streaming ? 'disabled' : '') + '>直发行动 ▸</button>'
      + '</div>'
      + (feedback ? '<div style="font-size:10px;color:var(--accent-secondary)">' + esc(feedback) + '</div>' : '')
      + '</div>'
      + '<div class="mini-log"><span>HEAD:' + esc((snap.headTurnId || '').slice(-8)) + '</span><span>SYNC #' + syncSeq + '</span></div>'
      + '</div>';

    var root = document.getElementById('root');
    root.innerHTML = html;

    root.querySelectorAll('[data-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        activeTab = btn.getAttribute('data-tab') || 'feed';
        render(window.DreamForgeUI.getSnapshot());
      });
    });
    root.querySelectorAll('[data-chip]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        draftMsg = btn.getAttribute('data-chip') || '';
        render(window.DreamForgeUI.getSnapshot());
      });
    });
    root.querySelectorAll('[data-contact-msg]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var name = btn.getAttribute('data-contact-msg') || '';
        draftMsg = '通过加密终端联系' + name + '：你那边眼下情况如何？';
        activeTab = 'feed';
        render(window.DreamForgeUI.getSnapshot());
      });
    });
    root.querySelectorAll('[data-contact-skill]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var skId = btn.getAttribute('data-contact-skill') || '';
        var target = btn.getAttribute('data-target') || undefined;
        window.DreamForgeUI.triggerSkill(skId, target).then(function (res) {
          feedback = res && res.ok ? '已锁定技能 → ' + (target || '') : ((res && res.error) || '技能触发失败');
          render(window.DreamForgeUI.getSnapshot());
        });
      });
    });

    var input = document.getElementById('msgInput');
    if (input) {
      input.addEventListener('input', function () { draftMsg = input.value; });
    }
    var btnFill = document.getElementById('btnFill');
    if (btnFill) {
      btnFill.addEventListener('click', function () {
        var txt = (draftMsg || '').trim();
        if (!txt) { feedback = '请先输入或点选一条快捷消息'; render(window.DreamForgeUI.getSnapshot()); return; }
        window.DreamForgeUI.fillInput(txt).then(function (r) {
          feedback = r && r.ok ? '已同步填入主行动框' : '填入失败';
          render(window.DreamForgeUI.getSnapshot());
        });
      });
    }
    var btnSend = document.getElementById('btnSend');
    if (btnSend) {
      btnSend.addEventListener('click', function () {
        var txt = (draftMsg || '').trim();
        if (!txt) { feedback = '请输入要发送的指令'; render(window.DreamForgeUI.getSnapshot()); return; }
        window.DreamForgeUI.submitAction({ text: txt }).then(function (r) {
          if (r && r.ok) {
            draftMsg = '';
            feedback = '已通过终端提交行动';
          } else {
            feedback = (r && r.error) || '当前正在推演中，请稍候';
          }
          render(window.DreamForgeUI.getSnapshot());
        });
      });
    }
    window.DreamForgeUI.reportHeight();
  }

  render(window.DreamForgeUI.getSnapshot());
  window.DreamForgeUI.onStateChange(render);
})();
</script>
</body>
</html>`;

const INLINE_INTEL_PHONE_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<style>
  body {
    padding: 4px 2px 6px;
    font-family: var(--font-sans, "Inter", "PingFang SC", sans-serif);
    color: var(--text-main, #eef1f7);
    background: transparent;
  }
  .card {
    border: 1px solid var(--border-strong, rgba(34, 211, 238, 0.42));
    border-radius: 14px;
    background: linear-gradient(135deg, var(--bg-elevated, #101a2e), var(--bg-page, #0a101e));
    overflow: hidden;
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--border-subtle, rgba(148, 163, 196, 0.16));
    background: var(--accent-primary-soft, rgba(34, 211, 238, 0.1));
  }
  .sender {
    font-size: 12px;
    font-weight: 700;
    color: var(--accent-primary, #22d3ee);
  }
  .meta {
    font-family: var(--font-mono, monospace);
    font-size: 10px;
    color: var(--text-muted, #8892a8);
  }
  .body {
    padding: 11px 13px;
    font-size: 13px;
    line-height: 1.68;
    white-space: pre-wrap;
    color: var(--text-main, #eef1f7);
  }
  .foot {
    padding: 8px 12px;
    border-top: 1px solid var(--border-subtle, rgba(148, 163, 196, 0.14));
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  .reply-row {
    display: flex;
    flex: 1;
    gap: 6px;
    min-width: 180px;
  }
  .reply-input {
    flex: 1;
    border: 1px solid var(--border-subtle, rgba(148, 163, 196, 0.22));
    background: var(--bg-app, #050811);
    color: var(--text-main, #eef1f7);
    border-radius: 8px;
    padding: 5px 9px;
    font-size: 11.5px;
    outline: none;
  }
  .btn {
    border: 1px solid var(--border-strong, rgba(34, 211, 238, 0.4));
    background: var(--bg-elevated, #181c28);
    color: var(--text-main, #eef1f7);
    border-radius: 8px;
    padding: 5px 10px;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
  }
  .btn.primary {
    background: var(--accent-primary, #22d3ee);
    color: var(--accent-primary-contrast, #03131a);
    border-color: transparent;
  }
  .tip {
    font-size: 10.5px;
    color: var(--accent-secondary, #34d399);
    padding: 0 12px 8px;
  }
</style>
</head>
<body>
<div id="mount"></div>
<script>
(function () {
  var replyText = '';
  var tip = '';

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function render(snap) {
    if (!snap) return;
    var ctx = snap.inlineContext || { tag: 'intel_phone', attributes: {}, innerText: '' };
    var attrs = ctx.attributes || {};
    var sender = attrs.sender || attrs.from || attrs.speaker || '匿名联络人';
    var channel = attrs.channel || attrs.title || '加密来讯';
    var status = attrs.status || (snap.state && snap.state.world ? snap.state.world.eraDate : '在线');

    var mount = document.getElementById('mount');
    mount.innerHTML = '<div class="card">'
      + '<div class="head">'
      + '<span class="sender">📱 ' + esc(sender) + ' · ' + esc(channel) + '</span>'
      + '<span class="meta">' + esc(status) + '</span>'
      + '</div>'
      + '<div class="body">' + esc(ctx.innerText || '（空讯息）') + '</div>'
      + '<div class="foot">'
      + '<div class="reply-row">'
      + '<input id="inlineReply" class="reply-input" value="' + esc(replyText) + '" placeholder="回复 ' + esc(sender) + '…" />'
      + '<button id="btnInlineFill" class="btn">填入回复</button>'
      + '<button id="btnInlineSend" class="btn primary" ' + (snap.streaming ? 'disabled' : '') + '>直发回复</button>'
      + '</div>'
      + '</div>'
      + (tip ? '<div class="tip">' + esc(tip) + '</div>' : '')
      + '</div>';

    var inp = document.getElementById('inlineReply');
    if (inp) inp.addEventListener('input', function () { replyText = inp.value; });

    var btnFill = document.getElementById('btnInlineFill');
    if (btnFill) {
      btnFill.addEventListener('click', function () {
        var msg = (replyText || '收到，我立刻赶去核实情况。').trim();
        window.DreamForgeUI.fillInput('向' + sender + '回复加密讯息：“' + msg + '”').then(function (r) {
          tip = r && r.ok ? '已将回复填入主行动框' : '填入失败';
          render(window.DreamForgeUI.getSnapshot());
        });
      });
    }

    var btnSend = document.getElementById('btnInlineSend');
    if (btnSend) {
      btnSend.addEventListener('click', function () {
        var msg = (replyText || '收到，保持频道畅通，我马上行动。').trim();
        window.DreamForgeUI.submitAction({ text: '向' + sender + '回复加密讯息：“' + msg + '”' }).then(function (r) {
          if (r && r.ok) {
            replyText = '';
            tip = '已直接提交回复行动';
          } else {
            tip = (r && r.error) || '推演进行中，稍后再试';
          }
          render(window.DreamForgeUI.getSnapshot());
        });
      });
    }
    window.DreamForgeUI.reportHeight();
  }

  render(window.DreamForgeUI.getSnapshot());
  window.DreamForgeUI.onStateChange(render);
})();
</script>
</body>
</html>`;

export function buildClassicScrollPanelExtension(
  overrides?: Partial<WorldPackUiExtension>,
): WorldPackUiExtension {
  return {
    id: 'classic_scroll_panel',
    slot: 'sidebar_tab',
    title: '黑金卷轴',
    enabled: true,
    description: '古风定制黑金卷轴状态面板：响应式展示命盘度衡、群像玉牌 CSE 心境、未决因果卷与永久碑录，支持一键填入试探与发动目标技能',
    minHeight: 460,
    htmlBundle: CLASSIC_SCROLL_PANEL_HTML,
    ...overrides,
  };
}

export function buildModernIntelTerminalExtension(
  overrides?: Partial<WorldPackUiExtension>,
): WorldPackUiExtension {
  return {
    id: 'modern_intel_terminal',
    slot: 'sidebar_tab',
    title: '情报终端',
    enabled: true,
    description: '现代手机聊天 / 情报终端 Demo：支持密讯流、通讯录、时间线日志三视图，可在微件内直接向主引擎填入草稿或提交行动，并随 DAG 回溯与 Swipe 100% 原子同步',
    minHeight: 480,
    htmlBundle: MODERN_INTEL_TERMINAL_HTML,
    ...overrides,
  };
}

export function buildInlineIntelPhoneExtension(
  overrides?: Partial<WorldPackUiExtension>,
): WorldPackUiExtension {
  return {
    id: 'inline_intel_phone',
    slot: 'inline_widget',
    title: '通讯终端来讯',
    matchTag: 'intel_phone',
    enabled: true,
    description: '正文内嵌交互式手机来讯微件：匹配 <intel_phone sender="..." channel="...">正文</intel_phone>，支持楼层内直接输入回复并驱动行动，导出 Markdown 自动降级为整洁引用块',
    minHeight: 170,
    htmlBundle: INLINE_INTEL_PHONE_HTML,
    ...overrides,
  };
}

export interface BuiltinWidgetTemplateMeta {
  key: string;
  label: string;
  slot: WorldPackUiExtension['slot'];
  summary: string;
  create: () => WorldPackUiExtension;
}

export const BUILTIN_WIDGET_TEMPLATES: BuiltinWidgetTemplateMeta[] = [
  {
    key: 'classic_scroll_panel',
    label: '古风黑金卷轴状态面板',
    slot: 'sidebar_tab',
    summary: '适配古风/权谋/武侠世界包的侧栏黑金卷轴面板，实时同步命盘、CSE 玉牌与未决因果并支持快捷发动技能',
    create: () => buildClassicScrollPanelExtension(),
  },
  {
    key: 'modern_intel_terminal',
    label: '现代手机聊天 / 情报终端',
    slot: 'sidebar_tab',
    summary: '适配赛博/现代/刑侦世界包的侧栏拟真手机终端，支持反向提交行动、联系人和时间线日志原子同步',
    create: () => buildModernIntelTerminalExtension(),
  },
  {
    key: 'inline_intel_phone',
    label: '正文内嵌通讯终端 (<intel_phone>)',
    slot: 'inline_widget',
    summary: '在正文楼层内把 <intel_phone sender="...">...</intel_phone> 渲染为可交互回复的沙盒来讯卡片',
    create: () => buildInlineIntelPhoneExtension(),
  },
];
