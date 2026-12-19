// HYPNO·LINK 前端视图子模块：Shadow DOM 视觉对齐原版糖果粉白操控台 × 三段式黏性布局 × 4 态变脸徽章。
// 禁止相对静态 import；本模块由 client.mjs 经 df.assetUrl 动态加载。

const CSS_LINES = [
  '@keyframes hlHeroShake{0%,100%{transform:translateX(0)}20%{transform:translateX(-5px)}40%{transform:translateX(5px)}60%{transform:translateX(-3px)}80%{transform:translateX(3px)}}',
  '@keyframes hlStripe{from{background-position:0 0}to{background-position:28px 0}}',
  '@keyframes hlPulse{0%{transform:scale(.62);opacity:.9}100%{transform:scale(1.55);opacity:0}}',
  '@keyframes hlSpin{to{transform:rotate(360deg)}}',
  '@keyframes hlBeat{0%,100%{transform:scale(1)}50%{transform:scale(1.16)}}',
  '@keyframes hlGlitch{0%,100%{transform:translate(0,0)}25%{transform:translate(-3px,1px)}50%{transform:translate(3px,-1px)}75%{transform:translate(-2px,-1px)}}',
  ':host{display:block;width:100%;max-width:100%;min-width:0;box-sizing:border-box;}',
  '.hl-shell{box-sizing:border-box;position:relative;width:100%;max-width:100%;min-width:0;min-height:100%;display:flex;flex-direction:column;overflow-x:hidden;color:var(--hl-ink,#341526);background:var(--hl-bg-grad,linear-gradient(180deg,#fffafd 0%,#fff2f8 58%,#ffeaf4 100%));font:12px/1.5 "PingFang SC","HarmonyOS Sans SC","Hiragino Sans GB","Microsoft YaHei",system-ui,-apple-system,sans-serif;-webkit-font-smoothing:antialiased;--hl-r:15px;}',
  '.hl-shell.tgt-user{--hl-bg-grad:linear-gradient(180deg,#fff5f8 0%,#ffe6ee 58%,#ffd8e4 100%);--hl-pink:#e64676;--hl-pink-deep:#b81f4d;--hl-pink-soft:#ffdde7;--hl-pink-a12:rgba(230,70,118,.12);--hl-pink-a22:rgba(230,70,118,.22);--hl-pink-a38:rgba(230,70,118,.38);--hl-line:rgba(184,31,77,.24);--hl-line-2:rgba(184,31,77,.44);--hl-ink:#36101c;--hl-dim:#853b52;--hl-dim-2:#aa697d;}',
  '.hl-shell *,.hl-shell *::before,.hl-shell *::after{box-sizing:border-box;min-width:0;}',
  '.hl-shell [hidden]{display:none!important;}',
  '.hl-shell button,.hl-shell input,.hl-shell select,.hl-shell textarea{font-family:inherit;color:inherit;}',
  '.hl-shell button{min-height:34px;border:1.5px solid var(--hl-line-2,rgba(229,72,143,.36));border-radius:10px;padding:4px 9px;background:var(--hl-card-2,#fff3f9);color:var(--hl-ink,#341526);font-size:11.5px;font-weight:700;cursor:pointer;touch-action:manipulation;transition:transform .12s,box-shadow .16s,background .16s,border-color .16s;}',
  '.hl-shell button:active:not(:disabled){transform:scale(.96);}',
  '.hl-shell button:disabled{opacity:.48;cursor:not-allowed;}',
  '.hl-shell button.is-active{background:linear-gradient(135deg,var(--hl-pink,#ff83bc),var(--hl-pink-deep,#e5488f));border-color:var(--hl-pink-deep,#e5488f);color:#fff;box-shadow:0 3px 10px var(--hl-pink-a38,rgba(255,131,188,.38));}',
  '.hl-shell input,.hl-shell select,.hl-shell textarea{min-height:34px;width:100%;max-width:100%;padding:5px 9px;border-radius:10px;border:1.5px solid var(--hl-line-2,rgba(229,72,143,.36));background:var(--hl-input-bg,#fff);color:var(--hl-ink,#341526);font-size:11.5px;outline:none;}',
  '.hl-shell input:focus,.hl-shell select:focus,.hl-shell textarea:focus{border-color:var(--hl-pink-deep,#e5488f);box-shadow:0 0 0 3px var(--hl-pink-a12,rgba(255,131,188,.14));}',
  '.hl-shell input[type=range]{padding:0;min-height:24px;height:6px;border:0;background:var(--hl-line-2,rgba(229,72,143,.28));border-radius:99px;-webkit-appearance:none;appearance:none;box-shadow:none;}',
  '.hl-shell input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:18px;height:18px;border-radius:50%;background:var(--hl-pink-deep,#e5488f);border:2.5px solid #fff;box-shadow:0 2px 7px var(--hl-pink-a38,rgba(229,72,143,.42));cursor:pointer;}',

  // 顶栏
  '.hl-bar{flex:none;z-index:8;display:flex;align-items:center;gap:7px;padding:7px 10px;background:var(--hl-bar-bg,rgba(255,252,254,.92));border-bottom:1.5px solid var(--hl-line,rgba(229,72,143,.18));backdrop-filter:blur(10px);}',
  '.hl-brand{display:flex;align-items:center;gap:7px;min-width:0;flex:1;}',
  '.hl-logo{width:28px;height:28px;flex:none;display:grid;place-items:center;border-radius:50%;background:#fff;border:2px solid var(--hl-pink-deep,#e5488f);box-shadow:0 2px 6px var(--hl-pink-a22,rgba(229,72,143,.22));}',
  '.hl-logo svg{width:22px;height:22px;display:block;}',
  '.hl-brand-txt{display:flex;flex-direction:column;min-width:0;line-height:1.15;}',
  '.hl-badge{font-size:12px;letter-spacing:.1em;font-weight:900;color:var(--hl-ink,#341526);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
  '.hl-brand-sub{font-size:10px;color:var(--hl-dim,#794c63);font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
  '.hl-pill-stat{font-size:10px;padding:3px 8px;border-radius:999px;white-space:nowrap;font-weight:800;background:var(--hl-input-bg,#fff);border:1.5px solid var(--hl-line-2,rgba(229,72,143,.36));color:var(--hl-dim,#794c63);display:inline-flex;align-items:center;gap:4px;}',
  '.hl-pill-stat i{width:6px;height:6px;border-radius:50%;background:var(--hl-dim-2,#a2768c);display:block;}',
  '.hl-pill-stat.is-casting{border-color:var(--hl-pink-deep,#e5488f);color:var(--hl-pink-deep,#e5488f);background:var(--hl-pink-soft,#ffe8f3);}',
  '.hl-pill-stat.is-casting i{background:var(--hl-pink-deep,#e5488f);box-shadow:0 0 8px var(--hl-pink,#ff83bc);}',
  '.hl-pill-stat.is-live{border-color:var(--hl-ok,#1b9c68);color:var(--hl-ok,#1b9c68);background:var(--hl-ok-a14,rgba(27,156,104,.12));}',
  '.hl-pill-stat.is-live i{background:var(--hl-ok,#1b9c68);}',
  '.hl-pill-stat.is-fail{border-color:var(--hl-danger,#df385a);color:var(--hl-danger,#df385a);background:var(--hl-danger-a14,rgba(223,56,90,.12));}',
  '.hl-pill-stat.is-fail i{background:var(--hl-danger,#df385a);}',
  '.hl-bar-btn{width:32px;min-width:32px;min-height:32px;padding:0;border-radius:9px;display:grid;place-items:center;font-size:14px;background:var(--hl-input-bg,#fff);color:var(--hl-ink,#341526);}',
  '.hl-nosave{margin:6px 10px 0;padding:6px 10px;border-radius:10px;background:rgba(251,191,36,.16);border:1px solid rgba(217,119,6,.45);color:#92400e;font-size:11px;font-weight:700;}',

  // 主内容舞台
  '.hl-stage{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;display:flex;flex-direction:column;gap:8px;padding:8px 10px 10px;min-width:0;}',
  '.hl-panel-tab{display:flex;flex-direction:column;gap:8px;min-width:0;}',

  // 两段切换条
  '.hl-tgtbar{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px;padding:3px;border-radius:12px;background:var(--hl-card,rgba(255,255,255,.92));border:1.5px solid var(--hl-line-2,rgba(229,72,143,.36));}',
  '.hl-tgtbar button{min-height:34px;border:0;background:transparent;color:var(--hl-dim,#794c63);border-radius:9px;font-size:11.5px;font-weight:800;}',
  '.hl-tgtbar button.is-active{background:linear-gradient(135deg,var(--hl-pink,#ff83bc),var(--hl-pink-deep,#e5488f));color:#fff;box-shadow:0 2px 8px var(--hl-pink-a38,rgba(255,131,188,.38));}',

  // 核心英雄视窗
  '.hl-hero{position:relative;height:158px;flex:none;border-radius:18px;overflow:hidden;border:2px solid var(--hl-hero-border,#341526);background:var(--hl-card,#fff);box-shadow:0 8px 20px var(--hl-pink-a22,rgba(229,72,143,.2));display:flex;align-items:center;justify-content:center;transition:box-shadow .22s,border-color .22s,height .22s;}',
  '.hl-hero.is-casting{border-color:var(--hl-pink-deep,#e5488f);box-shadow:0 0 0 4px var(--hl-pink-a38,rgba(255,131,188,.45)),0 10px 26px var(--hl-pink-a38,rgba(229,72,143,.3));}',
  '.hl-hero.is-success{border-color:var(--hl-ok,#1b9c68);box-shadow:0 0 0 3px var(--hl-ok-a14,rgba(27,156,104,.28)),0 10px 24px rgba(27,156,104,.18);}',
  '.hl-hero.is-fail{border-color:var(--hl-danger,#df385a);box-shadow:0 0 0 3px var(--hl-danger-a14,rgba(223,56,90,.3)),0 10px 24px rgba(223,56,90,.2);animation:hlHeroShake .42s ease;}',
  '.hl-shell.pure-mode .hl-tgtbar,.hl-shell.pure-mode .hl-console-controls,.hl-shell.pure-mode .hl-subject-deck,.hl-shell.pure-mode .hl-pwr-wrap{display:none!important;}',
  '.hl-shell.pure-mode .hl-hero{height:340px;}',
  '.hl-shell.pure-mode .hl-hero-row{flex-direction:column;gap:12px;}',
  '.hl-shell.pure-mode .hl-hero-txt{align-items:center;text-align:center;max-width:280px;}',
  '.hl-canvas{position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;}',
  '.hl-hero-inner{position:relative;z-index:2;width:100%;height:100%;padding:8px 10px;display:flex;flex-direction:column;align-items:center;justify-content:center;}',
  '.hl-hero-badges{position:absolute;top:7px;left:9px;right:9px;display:flex;justify-content:space-between;align-items:center;gap:6px;}',
  '.hl-hero-pill{font-size:10px;font-weight:800;padding:2.5px 8px;border-radius:999px;background:rgba(255,255,255,.92);border:1.5px solid var(--hl-line-2,rgba(229,72,143,.36));color:#341526;box-shadow:0 2px 6px rgba(0,0,0,.1);white-space:nowrap;}',
  '.hl-hero-pill.frozen{background:#eef8ff;border-color:#5eb8eb;color:#1b6fa3;}',
  '.hl-hero-row{display:flex;align-items:center;gap:12px;margin-top:8px;max-width:100%;}',
  '.hl-medallion-wrap{position:relative;width:94px;height:94px;flex:none;display:grid;place-items:center;}',
  '.hl-medallion-ring{position:absolute;inset:-5px;width:calc(100% + 10px);height:calc(100% + 10px);pointer-events:none;transform:rotate(-90deg);}',
  '.hl-medallion-ring circle{fill:none;stroke-linecap:round;}',
  '.hl-medallion-ring .trk{stroke:rgba(255,255,255,.82);stroke-width:5.5;}',
  '.hl-medallion-ring .cast-arc{stroke:var(--hl-pink-deep,#e5488f);stroke-width:6;transition:stroke .2s;}',
  '.hl-hero.is-success .hl-medallion-ring .cast-arc{stroke:var(--hl-ok,#1b9c68);}',
  '.hl-hero.is-fail .hl-medallion-ring .cast-arc{stroke:var(--hl-danger,#df385a);}',
  '.hl-medallion{position:relative;width:84px;height:84px;border-radius:50%;background:#fff;border:3px solid var(--hl-hero-border,#341526);box-shadow:0 6px 16px rgba(0,0,0,.18),inset 0 0 0 2.5px var(--hl-pink-soft,#ffe8f3);display:grid;place-items:center;overflow:hidden;}',
  '.hl-medallion svg{width:74px;height:74px;display:block;}',
  '.hl-pct-float{position:absolute;bottom:-6px;left:50%;transform:translateX(-50%);padding:1px 8px;border-radius:999px;font-size:10.5px;font-weight:800;background:#341526;color:#fff;border:2px solid #fff;white-space:nowrap;font-variant-numeric:tabular-nums;}',
  '.hl-hero-txt{display:flex;flex-direction:column;align-items:flex-start;min-width:0;max-width:205px;}',
  '.hl-comic-caption{font-size:19px;font-weight:900;letter-spacing:.04em;color:#fff;line-height:1.18;text-shadow:-2px -2px 0 #341526,2px -2px 0 #341526,-2px 2px 0 #341526,2px 2px 0 #341526,0 -2px 0 #341526,0 2px 0 #341526,-2px 0 0 #341526,2px 0 0 #341526,0 4px 10px rgba(0,0,0,.35);}',
  '.hl-comic-sub{margin-top:5px;padding:2.5px 9px;border-radius:999px;font-size:10.5px;font-weight:700;background:rgba(255,255,255,.94);color:#341526;border:1.5px solid var(--hl-line-2,rgba(229,72,143,.36));overflow-wrap:anywhere;}',
  '.hl-charge{position:absolute;left:8px;right:8px;bottom:7px;z-index:4;display:flex;align-items:center;gap:5px;background:rgba(255,255,255,.88);padding:3px 6px;border-radius:999px;border:1.5px solid var(--hl-line-2,rgba(229,72,143,.36));}',
  '.hl-progress{flex:1 1 80px;height:9px;border-radius:999px;background:rgba(52,21,38,.16);border:1px solid #fff;overflow:hidden;}',
  '.hl-progress-bar{height:100%;width:0;border-radius:999px;background:repeating-linear-gradient(-45deg,var(--hl-pink,#ff83bc) 0 7px,var(--hl-pink-deep,#e5488f) 7px 14px);background-size:28px 28px;animation:hlStripe .7s linear infinite;transition:width .08s linear;}',
  '.hl-charge button{min-height:32px;padding:2px 8px;border-radius:999px;font-size:10.5px;background:#fff;color:var(--hl-pink-deep,#e5488f);}',

  // 通用卡片
  '.hl-card{padding:10px 11px;border-radius:var(--hl-r);background:var(--hl-card,rgba(255,255,255,.94));border:1.5px solid var(--hl-line,rgba(229,72,143,.18));box-shadow:0 3px 12px var(--hl-pink-a12,rgba(229,72,143,.07));display:flex;flex-direction:column;gap:7px;min-width:0;}',
  '.hl-card-hd{display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:11.5px;font-weight:800;color:var(--hl-ink,#341526);}',
  '.hl-hd-badge{font-size:10px;font-weight:700;padding:2px 8px;border-radius:999px;background:var(--hl-pink-soft,#ffe8f3);border:1px solid var(--hl-line-2,rgba(229,72,143,.36));color:var(--hl-pink-deep,#e5488f);white-space:nowrap;}',
  '.hl-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0;}',
  '.hl-grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;}',
  '.hl-label{display:flex;flex-direction:column;gap:3px;font-size:10.5px;font-weight:700;color:var(--hl-dim,#794c63);min-width:0;}',
  '.hl-mode-desc{padding:6px 8px;border-radius:10px;background:var(--hl-pink-soft,#ffe8f3);border:1px solid var(--hl-line,rgba(229,72,143,.2));font-size:10.5px;color:var(--hl-dim,#794c63);line-height:1.45;overflow-wrap:anywhere;}',
  '.hl-note{font-size:10.5px;color:var(--hl-dim,#794c63);overflow-wrap:anywhere;line-height:1.45;}',
  '.hl-note.hl-warn{color:#b45309;}',
  '.hl-note.hl-danger{color:var(--hl-danger,#df385a);font-weight:700;}',
  '.hl-subject-deck{display:flex;flex-direction:column;gap:6px;}',
  '.hl-group-bar{padding:6px 8px;border-radius:10px;border:1px dashed var(--hl-line-2,rgba(229,72,143,.36));background:var(--hl-card-2,#fff3f9);}',

  // 8 术式彩色网格
  '.hl-spells{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:5px;}',
  '.hl-sp-btn{min-height:48px;padding:5px 2px;border-radius:11px;background:var(--hl-card-2,#fff3f9);border:1.5px solid var(--hl-line,rgba(229,72,143,.2));display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;color:var(--hl-dim,#794c63);font-size:10px;font-weight:800;line-height:1.15;text-align:center;}',
  '.hl-sp-btn .hl-sp-ico{font-size:15px;line-height:1;color:var(--hl-pink-deep,#e5488f);}',
  '.hl-sp-btn.is-active{background:linear-gradient(135deg,var(--hl-pink,#ff83bc),var(--hl-pink-deep,#e5488f));border-color:var(--hl-pink-deep,#e5488f);color:#fff;box-shadow:0 4px 10px var(--hl-pink-a38,rgba(255,131,188,.38));}',
  '.hl-sp-btn.is-active .hl-sp-ico{color:#fff;}',
  '.hl-sp-btn.ice .hl-sp-ico{color:#2185c5;}',
  '.hl-sp-btn.ice.is-active{background:linear-gradient(135deg,#66bdf0,#2185c5);border-color:#2185c5;box-shadow:0 4px 10px rgba(33,133,197,.32);}',
  '.hl-sp-btn.purp .hl-sp-ico{color:var(--hl-acc,#9e42d9);}',
  '.hl-sp-btn.purp.is-active{background:linear-gradient(135deg,#b568e8,#8d32cf);border-color:#8d32cf;box-shadow:0 4px 10px rgba(141,50,207,.32);}',
  '.hl-sp-btn.wake .hl-sp-ico{color:#d97706;}',
  '.hl-sp-btn.wake.is-active{background:linear-gradient(135deg,#f59e0b,#d97706);border-color:#d97706;box-shadow:0 4px 10px rgba(217,119,6,.32);}',

  // 生效药丸 & 失败警报条
  '.hl-active-strip{padding:7px 9px;border-radius:12px;background:var(--hl-card,rgba(255,255,255,.94));border:1.5px solid var(--hl-line,rgba(229,72,143,.2));display:flex;flex-direction:column;gap:5px;}',
  '.hl-pills{display:flex;flex-wrap:wrap;gap:5px;min-width:0;}',
  '.hl-pill{display:inline-flex;align-items:center;gap:4px;padding:1px 2px 1px 8px;border-radius:999px;background:var(--hl-pink-soft,#ffe8f3);border:1px solid var(--hl-line-2,rgba(229,72,143,.36));color:var(--hl-pink-deep,#e5488f);font-size:10.5px;font-weight:800;max-width:100%;overflow-wrap:anywhere;}',
  '.hl-pill.is-ice{background:#eef8ff;border-color:#5eb8eb;color:#1b6fa3;}',
  '.hl-pill button{min-height:32px;min-width:32px;padding:0;border:0;border-radius:999px;background:transparent;color:var(--hl-dim,#794c63);font-size:12px;box-shadow:none;}',
  '.hl-fail-alert{padding:8px 10px;border-radius:12px;background:var(--hl-danger-a14,rgba(223,56,90,.12));border:1.5px solid rgba(223,56,90,.42);color:var(--hl-danger,#df385a);font-size:11px;line-height:1.45;}',

  // 成功率大数字
  '.hl-rate-row{display:flex;align-items:center;gap:10px;}',
  '.hl-rate-num{font-size:21px;font-weight:900;color:var(--hl-pink-deep,#e5488f);min-width:52px;font-variant-numeric:tabular-nums;line-height:1;}',
  '.hl-rate-num.ok{color:var(--hl-ok,#1b9c68);}',
  '.hl-rate-num.low{color:var(--hl-danger,#df385a);}',
  '.hl-chips{display:flex;flex-wrap:wrap;gap:5px;}',
  '.hl-chip{min-height:32px;padding:3px 9px;border-radius:9px;font-size:10.5px;font-weight:700;background:var(--hl-card-2,#fff3f9);border:1.5px solid var(--hl-line,rgba(229,72,143,.2));color:var(--hl-dim,#794c63);}',

  // 列表 / 规则 / 档案 / 流水 / 皮肤卡
  '.hl-list{display:flex;flex-direction:column;gap:5px;min-width:0;}',
  '.hl-item{display:flex;align-items:center;gap:6px;padding:6px 8px;border:1.5px solid var(--hl-line,rgba(229,72,143,.2));border-radius:11px;background:var(--hl-input-bg,#fff);min-width:0;}',
  '.hl-item input[type=text]{flex:1 1 110px;border:1px solid var(--hl-line,rgba(229,72,143,.22));min-height:32px;}',
  '.hl-imprint{padding:6px 8px;border-radius:9px;background:var(--hl-input-bg,#fff);border:1px solid var(--hl-line,rgba(229,72,143,.2));font-size:10.5px;overflow-wrap:anywhere;}',
  '.hl-heart-box{padding:8px 10px;border-radius:11px;background:var(--hl-acc-a14,rgba(158,66,217,.1));border:1.5px solid var(--hl-acc-a38,rgba(158,66,217,.36));font-size:11.5px;color:var(--hl-ink,#341526);white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.55;}',
  '.hl-log-line{padding:6px 9px;border-radius:10px;border:1px solid var(--hl-line,rgba(229,72,143,.2));border-left:3px solid var(--hl-pink-deep,#e5488f);background:var(--hl-input-bg,#fff);font-size:11px;overflow-wrap:anywhere;}',
  '.hl-log-line.hl-warn{border-left-color:#d97706;background:rgba(251,191,36,.08);}',
  '.hl-log-line.hl-danger{border-left-color:var(--hl-danger,#df385a);background:var(--hl-danger-a14,rgba(223,56,90,.08));}',
  '.hl-tpl-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;}',
  '.hl-tpl-btn{min-height:42px;text-align:left;padding:6px 8px;border-radius:10px;background:var(--hl-input-bg,#fff);border:1.5px solid var(--hl-line,rgba(229,72,143,.2));font-size:10.5px;font-weight:700;color:var(--hl-ink,#341526);line-height:1.35;}',
  '.hl-skin-card{display:flex;align-items:center;gap:8px;padding:7px 9px;border-radius:12px;background:var(--hl-card-2,#fff3f9);border:1.5px solid var(--hl-line,rgba(229,72,143,.2));width:100%;text-align:left;}',
  '.hl-skin-card.is-active{background:linear-gradient(135deg,var(--hl-pink,#ff83bc),var(--hl-pink-deep,#e5488f));border-color:var(--hl-pink-deep,#e5488f);color:#fff;}',
  '.hl-swatches{display:flex;align-items:center;flex:none;}',
  '.hl-swatches i{width:14px;height:14px;border-radius:50%;border:1.5px solid rgba(255,255,255,.92);box-shadow:0 1px 3px rgba(0,0,0,.22);margin-left:-4px;display:block;}',
  '.hl-swatches i:first-child{margin-left:0;}',
  '.hl-skin-meta{flex:1 1 auto;display:flex;flex-direction:column;min-width:0;line-height:1.25;}',
  '.hl-skin-meta b{font-size:11px;font-weight:800;}',
  '.hl-skin-meta small{font-size:9.5px;opacity:.78;font-weight:500;}',

  // iOS 拨动开关（原生 checkbox 驱动，兼容现有 data-input 契约）
  '.hl-sw-row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 0;min-height:34px;font-size:11.5px;font-weight:700;color:var(--hl-ink,#341526);cursor:pointer;}',
  '.hl-sw-row input[type=checkbox]{appearance:none;-webkit-appearance:none;flex:none;width:42px;min-width:42px;height:24px;min-height:24px;border-radius:99px;margin:0;padding:0;background:rgba(124,74,100,.24);border:1.5px solid var(--hl-line-2,rgba(229,72,143,.32));position:relative;cursor:pointer;transition:background .18s,border-color .18s;}',
  '.hl-sw-row input[type=checkbox]::after{content:"";position:absolute;top:2px;left:2px;width:17px;height:17px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.24);transition:transform .18s;}',
  '.hl-sw-row input[type=checkbox]:checked{background:var(--hl-pink-deep,#e5488f);border-color:var(--hl-pink-deep,#e5488f);}',
  '.hl-sw-row input[type=checkbox]:checked::after{transform:translateX(18px);}',
  '.hl-sw-row input[type=checkbox]:disabled{opacity:.45;cursor:not-allowed;}',
  '.hl-heavy-drawer{padding:8px 9px;border-radius:12px;background:var(--hl-acc-a14,rgba(158,66,217,.1));border:1.5px solid var(--hl-acc-a38,rgba(158,66,217,.36));display:flex;flex-direction:column;gap:5px;}',

  // 底部黏性操作栏 & App 导航
  '.hl-dock{flex:none;z-index:8;display:flex;flex-direction:column;gap:4px;padding:5px 10px 6px;border-top:1.5px solid var(--hl-line-2,rgba(229,72,143,.28));background:var(--hl-dock-bg,rgba(255,255,255,.96));backdrop-filter:blur(10px);}',
  '.hl-pwr-wrap{display:flex;flex-direction:column;gap:4px;}',
  '.hl-draft-box{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:3px 8px;border-radius:9px;background:var(--hl-pink-soft,#ffe8f3);border:1px solid var(--hl-line-2,rgba(229,72,143,.32));font-size:10px;color:var(--hl-ink,#341526);overflow-wrap:anywhere;}',
  '.hl-draft-box.is-armed{background:var(--hl-ok-a14,rgba(27,156,104,.13));border-color:rgba(27,156,104,.46);color:var(--hl-ok,#1b9c68);}',
  '.hl-draft-box.is-danger{background:var(--hl-danger-a14,rgba(223,56,90,.12));border-color:rgba(223,56,90,.42);color:var(--hl-danger,#df385a);}',
  '.hl-say-row{display:flex;align-items:center;gap:5px;}',
  '.hl-say-row input{flex:1 1 auto;min-height:32px;padding:4px 8px;}',
  '.hl-intro-jump{flex:none;white-space:nowrap;min-height:32px;background:var(--hl-pink-soft,#ffe8f3);color:var(--hl-pink-deep,#e5488f);padding:2px 8px;font-size:11px;}',
  '.hl-pwr-row{display:grid;grid-template-columns:1.4fr 1fr;gap:5px;}',
  '.hl-pwr-main{min-height:34px;background:linear-gradient(135deg,var(--hl-pink,#ff83bc),var(--hl-pink-deep,#e5488f));border-color:var(--hl-pink-deep,#e5488f);color:#fff;font-size:11.5px;font-weight:800;box-shadow:0 3px 10px var(--hl-pink-a38,rgba(255,131,188,.36));}',
  '.hl-pwr-sub{min-height:34px;background:var(--hl-pink-soft,#ffe8f3);border-color:var(--hl-line-2,rgba(229,72,143,.36));color:var(--hl-pink-deep,#e5488f);font-size:11px;font-weight:800;}',
  '.hl-hijack-btn{min-height:32px;background:linear-gradient(135deg,#ff6eb4,#c82368)!important;border-color:#c82368!important;color:#fff!important;animation:hlGlitch .34s linear 2;}',
  '.hl-tabs{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:4px;}',
  '.hl-tab{min-height:36px;border:0;border-radius:9px;background:transparent;color:var(--hl-dim,#794c63);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;padding:2px;font-size:10px;font-weight:800;}',
  '.hl-tab b{font-size:14px;line-height:1;}',
  '.hl-tab.is-active{background:var(--hl-pink-soft,#ffe8f3);color:var(--hl-pink-deep,#e5488f);box-shadow:none;border:1px solid var(--hl-line-2,rgba(229,72,143,.3));}',
  '.hl-danger-ghost{background:var(--hl-danger-a14,rgba(223,56,90,.12));border-color:rgba(223,56,90,.36);color:var(--hl-danger,#df385a);}',
  '.hl-budget-track{width:100%;height:7px;border-radius:999px;background:var(--hl-line,rgba(229,72,143,.2));overflow:hidden;}',
  '.hl-budget-fill{height:100%;width:0;border-radius:999px;background:linear-gradient(90deg,var(--hl-pink,#ff83bc),var(--hl-pink-deep,#e5488f));transition:width .18s;}',

  // 快捷浮层专用
  '.hl-pop-root{padding:10px;display:flex;flex-direction:column;gap:8px;min-height:0;}',
  '.hl-pop-hd{display:flex;align-items:center;gap:7px;}',
  '@media (max-width:640px){.hl-hero{height:164px;}.hl-comic-caption{font-size:17px;}.hl-medallion-wrap{width:84px;height:84px;}.hl-medallion{width:76px;height:76px;}.hl-grid2{grid-template-columns:minmax(0,1fr);}}',
];

export function buildShadowStyles(vars = {}) {
  const varLines = Object.entries(vars || {})
    .filter(([key]) => String(key).startsWith('--'))
    .map(([key, value]) => String(key) + ':' + String(value) + ';')
    .join('');
  return (varLines ? '.hl-shell{' + varLines + '}\n' : '') + CSS_LINES.join('\n');
}

const LOGO_SVG =
  '<svg viewBox="0 0 28 28" aria-hidden="true">' +
  '<circle cx="14" cy="14" r="12" fill="#fff"/>' +
  '<circle cx="14" cy="14" r="10.2" fill="none" stroke="var(--hl-pink,#ff83bc)" stroke-width="2.4"/>' +
  '<circle cx="14" cy="14" r="6" fill="none" stroke="var(--hl-pink,#ff83bc)" stroke-width="2.2"/>' +
  '<path d="M14 16.8s-3.6-2.3-3.6-4.4a2 2 0 0 1 3.6-1.2 2 2 0 0 1 3.6 1.2c0 2.1-3.6 4.4-3.6 4.4z" fill="var(--hl-pink-deep,#e5488f)"/>' +
  '</svg>';

function medallionSvg(mode, frozen, isUser, style) {
  const pink = mode === 'fail' ? '#df385a' : frozen ? '#3b9bd9' : isUser ? '#d42e60' : '#e5488f';
  const soft = mode === 'fail' ? '#ffe0e7' : frozen ? '#d9f2ff' : '#ffcce5';
  if (style === 'heart') {
    return (
      '<svg viewBox="0 0 80 80" aria-hidden="true">' +
      '<circle cx="40" cy="40" r="34" fill="#fff"/>' +
      '<circle cx="40" cy="40" r="28" fill="none" stroke="' + soft + '" stroke-width="5"/>' +
      '<circle cx="40" cy="40" r="19" fill="none" stroke="' + pink + '" stroke-width="2.4" stroke-dasharray="6 4"/>' +
      (mode === 'fail'
        ? '<path d="M27 27 L53 53 M53 27 L27 53" stroke="#df385a" stroke-width="6" stroke-linecap="round"/>'
        : '<path d="M40 55 C27 46 21 38 21 30.5 A9.5 9.5 0 0 1 40 27 A9.5 9.5 0 0 1 59 30.5 C59 38 53 46 40 55 Z" fill="' + pink + '" stroke="#341526" stroke-width="2.4"/><circle cx="33" cy="31" r="2.6" fill="#fff" opacity=".88"/>') +
      '</svg>'
    );
  }
  let eyeL = '';
  let eyeR = '';
  let brow = '';
  let mouth = '';
  let blushOp = '0.22';
  if (mode === 'casting') {
    blushOp = '0.58';
    eyeL = '<circle cx="28" cy="38" r="7.5" fill="#fff" stroke="#341526" stroke-width="2"/><circle cx="28" cy="38" r="4.8" fill="none" stroke="' + pink + '" stroke-width="2"/><circle cx="28" cy="38" r="1.9" fill="' + pink + '"/>';
    eyeR = '<circle cx="52" cy="38" r="7.5" fill="#fff" stroke="#341526" stroke-width="2"/><circle cx="52" cy="38" r="4.8" fill="none" stroke="' + pink + '" stroke-width="2"/><circle cx="52" cy="38" r="1.9" fill="' + pink + '"/>';
    mouth = '<ellipse cx="40" cy="54" rx="4" ry="4.4" fill="' + pink + '" stroke="#341526" stroke-width="2"/>';
  } else if (mode === 'success') {
    blushOp = '0.82';
    eyeL = '<circle cx="28" cy="38" r="7.6" fill="#341526"/><path d="M28 42.5 C24.6 39.8 23.2 37.8 23.2 35.8 A2.5 2.5 0 0 1 28 34.8 A2.5 2.5 0 0 1 32.8 35.8 C32.8 37.8 31.4 39.8 28 42.5 Z" fill="#ff78b8"/>';
    eyeR = '<circle cx="52" cy="38" r="7.6" fill="#341526"/><path d="M52 42.5 C48.6 39.8 47.2 37.8 47.2 35.8 A2.5 2.5 0 0 1 52 34.8 A2.5 2.5 0 0 1 56.8 35.8 C56.8 37.8 55.4 39.8 52 42.5 Z" fill="#ff78b8"/>';
    mouth = '<path d="M34 51 Q40 60 46 51 Q40 53 34 51 Z" fill="' + pink + '" stroke="#341526" stroke-width="2"/>';
  } else if (mode === 'fail') {
    blushOp = '0.15';
    brow = '<path d="M20 28 L35 33 M60 28 L45 33" stroke="#341526" stroke-width="2.6" stroke-linecap="round"/>';
    eyeL = '<circle cx="28" cy="39" r="6.6" fill="#fff" stroke="#341526" stroke-width="2.2"/><circle cx="28" cy="39" r="2.6" fill="#df385a"/>';
    eyeR = '<circle cx="52" cy="39" r="6.6" fill="#fff" stroke="#341526" stroke-width="2.2"/><circle cx="52" cy="39" r="2.6" fill="#df385a"/>';
    mouth = '<path d="M33 55 Q40 49 47 55" fill="none" stroke="#341526" stroke-width="2.4" stroke-linecap="round"/>';
  } else {
    eyeL = '<circle cx="28" cy="38" r="6.2" fill="#341526"/><circle cx="26.2" cy="36" r="2.1" fill="#fff"/>';
    eyeR = '<circle cx="52" cy="38" r="6.2" fill="#341526"/><circle cx="50.2" cy="36" r="2.1" fill="#fff"/>';
    mouth = '<path d="M35 53 Q40 51 45 53" fill="none" stroke="#341526" stroke-width="2.4" stroke-linecap="round"/>';
  }
  return (
    '<svg viewBox="0 0 80 80" aria-hidden="true">' +
    '<circle cx="40" cy="40" r="36" fill="' + (mode === 'fail' ? '#fff5f7' : '#fff7fb') + '"/>' +
    '<ellipse cx="20" cy="46" rx="6.5" ry="3.8" fill="#ff7db8" opacity="' + blushOp + '"/>' +
    '<ellipse cx="60" cy="46" rx="6.5" ry="3.8" fill="#ff7db8" opacity="' + blushOp + '"/>' +
    brow + eyeL + eyeR + mouth +
    '</svg>'
  );
}

const SKELETON_LINES = [
  '<div class="hl-shell" data-ref="root">',
  '  <header class="hl-bar">',
  '    <div class="hl-brand">',
  '      <div class="hl-logo">' + LOGO_SVG + '</div>',
  '      <div class="hl-brand-txt">',
  '        <b data-ref="badge" class="hl-badge">HYPNO·LINK</b>',
  '        <small data-ref="summary" class="hl-brand-sub">第 0 轮 · 生效 0 项</small>',
  '      </div>',
  '    </div>',
  '    <span data-ref="runPill" class="hl-pill-stat"><i></i><span data-ref="runPillTxt">待施术</span></span>',
  '    <button type="button" class="hl-bar-btn" data-action="toggle-pure" data-ref="pureBtn" title="纯屏放映">◎</button>',
  '  </header>',
  '  <div data-ref="noSave" class="hl-nosave" hidden>请先进入存档；当前仅展示只读预览，发动 / 挂起 / 解槽 / 引入已禁用。</div>',
  '  <main class="hl-stage">',
  '    <section class="hl-panel-tab" data-panel="cast">',
  '      <div class="hl-tgtbar">',
  '        <button type="button" data-action="set-target" data-target="char" data-ref="targetChar">你催眠 TA</button>',
  '        <button type="button" data-action="set-target" data-target="user" data-ref="targetUser">TA 催眠你</button>',
  '      </div>',
  '      <div class="hl-hero" data-ref="heroCard">',
  '        <canvas data-ref="canvas" class="hl-canvas"></canvas>',
  '        <div class="hl-hero-inner">',
  '          <div class="hl-hero-badges">',
  '            <span data-ref="heroSpellTag" class="hl-hero-pill">术式：绝对服从</span>',
  '            <span data-ref="heroRateTag" class="hl-hero-pill">成功率 75%</span>',
  '          </div>',
  '          <div class="hl-hero-row">',
  '            <div class="hl-medallion-wrap">',
  '              <svg class="hl-medallion-ring" viewBox="0 0 146 146" aria-hidden="true">',
  '                <circle class="trk" cx="73" cy="73" r="66"></circle>',
  '                <circle class="cast-arc" data-ref="ringCast" cx="73" cy="73" r="66"></circle>',
  '              </svg>',
  '              <div class="hl-medallion" data-ref="medallion"></div>',
  '              <div class="hl-pct-float" data-ref="heroPct">75%</div>',
  '            </div>',
  '            <div class="hl-hero-txt">',
  '              <div class="hl-comic-caption" data-ref="heroCaption">准备施术~</div>',
  '              <div class="hl-comic-sub" data-ref="heroSub">选好术式与意识层次，5 秒直出成败</div>',
  '            </div>',
  '          </div>',
  '        </div>',
  '        <div class="hl-charge" data-ref="chargeBox" hidden>',
  '          <div class="hl-progress"><div data-ref="chargeBar" class="hl-progress-bar"></div></div>',
  '          <span data-ref="chargeText" class="hl-note"></span>',
  '          <button type="button" data-action="fast-forward">快进</button>',
  '          <button type="button" data-action="cancel-charge">取消</button>',
  '        </div>',
  '      </div>',
  '      <div class="hl-subject-deck hl-card">',
  '        <div class="hl-grid2">',
  '          <label class="hl-label">主目标<input data-input="primaryName" list="hl-char-list" placeholder="输入或选择目标名" /></label>',
  '          <label class="hl-label">当前作用对象<select data-input="selectedTarget" data-ref="selectedTarget"></select></label>',
  '        </div>',
  '        <datalist id="hl-char-list" data-ref="charList"></datalist>',
  '        <div data-ref="multiList" class="hl-list"></div>',
  '        <div class="hl-row"><input data-input="newTarget" placeholder="新增额外目标（最多 4 个）" style="flex:1 1 130px;" /><button type="button" data-action="add-target">+ 加人</button></div>',
  '        <div class="hl-group-bar" data-ref="groupModeRow" hidden><label class="hl-label">群体判定<select data-input="groupRollMode" data-ref="groupRollMode"><option value="unified">全体统一判定</option><option value="each">逐人独立判定（可出漏网）</option></select></label></div>',
  '        <label class="hl-label">归属标记<input data-input="holder" placeholder="可留空" /></label>',
  '      </div>',
  '      <div class="hl-console-controls" style="display:flex;flex-direction:column;gap:8px;">',
  '        <div class="hl-active-strip" data-ref="activeStrip">',
  '          <div class="hl-card-hd"><span>当前已生效催眠</span><button type="button" class="hl-danger-ghost" data-action="clear-all" data-ref="clearAllBtn" style="min-height:32px;padding:2px 8px;font-size:10.5px;">一键清空</button></div>',
  '          <div data-ref="effectPills" class="hl-pills"></div>',
  '          <span data-ref="pillEmpty" class="hl-note">暂无生效术式</span>',
  '        </div>',
  '        <div class="hl-fail-alert" data-ref="failAlert" hidden></div>',
  '        <div class="hl-card">',
  '          <div class="hl-card-hd"><span>选择催眠术式</span><span data-ref="spellBadge" class="hl-hd-badge">绝对服从</span></div>',
  '          <div class="hl-spells" data-ref="spellGrid"></div>',
  '          <div data-ref="spellDesc" class="hl-mode-desc"></div>',
  '          <div class="hl-row" data-ref="ignoreRow" hidden>',
  '            <span class="hl-note" style="font-weight:800;">认知蒙蔽</span>',
  '            <button type="button" class="hl-chip" data-action="ignore-mode" data-mode="blind" data-ref="ignoreBlind">遮蔽</button>',
  '            <button type="button" class="hl-chip" data-action="ignore-mode" data-mode="expose" data-ref="ignoreExpose">定向暴露</button>',
  '            <input data-input="exposeTarget" data-ref="exposeInput" placeholder="定向暴露目标名（默认目击者）" />',
  '          </div>',
  '          <div class="hl-grid2">',
  '            <label class="hl-label">意识层<select data-input="mindLayer" data-ref="mindLayer"></select></label>',
  '            <label class="hl-label">失败模式<select data-input="failMode" data-ref="failMode"></select></label>',
  '          </div>',
  '        </div>',
  '        <div class="hl-card">',
  '          <div class="hl-card-hd"><span>施术成功率</span><span data-ref="effRate" class="hl-hd-badge">有效 75%</span></div>',
  '          <div class="hl-rate-row">',
  '            <div data-ref="rateVal" class="hl-rate-num">75%</div>',
  '            <input type="range" data-input="baseRate" data-ref="baseRate" min="0" max="100" step="1" style="flex:1;" />',
  '          </div>',
  '          <div class="hl-chips">',
  '            <button type="button" class="hl-chip" data-action="rate-quick" data-rate="100">100%</button>',
  '            <button type="button" class="hl-chip" data-action="rate-quick" data-rate="75">75%</button>',
  '            <button type="button" class="hl-chip" data-action="rate-quick" data-rate="50">50%</button>',
  '            <button type="button" class="hl-chip" data-action="rate-quick" data-rate="25">25%</button>',
  '            <button type="button" class="hl-chip" data-action="rate-quick" data-rate="0">0%</button>',
  '          </div>',
  '        </div>',
  '      </div>',
  '    </section>',
  '    <section class="hl-panel-tab" data-panel="suggest" hidden>',
  '      <div class="hl-card">',
  '        <div class="hl-card-hd"><span>后催眠触发词库</span></div>',
  '        <div class="hl-row"><input data-input="newRule_triggers" placeholder="输入新触发词（≤200字）" style="flex:1 1 130px;" /><button type="button" data-action="add-rule" data-kind="triggers">新增</button></div>',
  '        <div data-ref="triggerList" class="hl-list"></div>',
  '      </div>',
  '      <div class="hl-card">',
  '        <div class="hl-card-hd"><span>常识改写规则库</span></div>',
  '        <div class="hl-row"><input data-input="newRule_rewrites" placeholder="输入新改写（≤200字）" style="flex:1 1 130px;" /><button type="button" data-action="add-rule" data-kind="rewrites">新增</button></div>',
  '        <div data-ref="rewriteList" class="hl-list"></div>',
  '      </div>',
  '      <div class="hl-card">',
  '        <label class="hl-label">醒后记忆残留规则<select data-input="postRule" data-ref="postRule"></select></label>',
  '        <div data-ref="budgetHint" class="hl-note"></div>',
  '      </div>',
  '      <div class="hl-card">',
  '        <div class="hl-card-hd"><span>潜意识已刻录档案</span><span data-ref="imprintCnt" class="hl-hd-badge">0 条</span></div>',
  '        <div data-ref="imprintList" class="hl-list"></div>',
  '        <div data-ref="imprintEmpty" class="hl-note">暂无已刻录档案（上限 30 条，快照取最近 3 条）。</div>',
  '      </div>',
  '    </section>',
  '    <section class="hl-panel-tab" data-panel="live" hidden>',
  '      <div class="hl-card">',
  '        <div class="hl-card-hd"><span>❖ 剧情引入前戏</span></div>',
  '        <label class="hl-label">引入预设 4 选 1<select data-input="introPreset" data-ref="introPreset"></select></label>',
  '        <label class="hl-label">引入备注<input data-input="introNote" placeholder="可写一段引入备注" /></label>',
  '        <div class="hl-row"><button type="button" class="is-active" data-action="apply-intro" data-ref="applyIntroBtn">写入引入态</button><button type="button" data-action="clear-intro" data-ref="clearIntroBtn">清除引入态</button></div>',
  '      </div>',
  '      <div class="hl-card">',
  '        <div class="hl-card-hd"><span>场景导演模板</span><span class="hl-hd-badge">一键填入</span></div>',
  '        <div data-ref="sceneList" class="hl-tpl-grid"></div>',
  '      </div>',
  '      <div class="hl-card">',
  '        <div class="hl-card-hd"><span>最新潜意识心声</span><span data-ref="heartMeta" class="hl-hd-badge">异步附件</span></div>',
  '        <div data-ref="heartCard" class="hl-heart-box">尚无潜意识心声附件。</div>',
  '        <div class="hl-row"><button type="button" data-action="regen-heart" data-ref="regenHeartBtn">手动重新生成心声</button><button type="button" class="hl-danger-ghost" data-action="delete-heart" data-ref="deleteHeartBtn">删除心声</button></div>',
  '      </div>',
  '      <div class="hl-card">',
  '        <div class="hl-card-hd"><span>实况流水</span></div>',
  '        <div data-ref="logList" class="hl-list"></div>',
  '        <div data-ref="logEmpty" class="hl-note">暂无实况流水。</div>',
  '      </div>',
  '    </section>',
  '    <section class="hl-panel-tab" data-panel="settings" hidden>',
  '      <div class="hl-card">',
  '        <div class="hl-card-hd"><span>世界观介质 &amp; 整套皮肤</span></div>',
  '        <label class="hl-label">世界观与催眠介质<select data-input="worldId" data-ref="worldSelect"></select></label>',
  '        <div class="hl-grid2">',
  '          <label class="hl-label">自定义世界观<input data-input="customWorld" placeholder="世界名（可留空）" /></label>',
  '          <label class="hl-label">自定义催眠媒介<input data-input="customMedium" placeholder="媒介描述（可留空）" /></label>',
  '        </div>',
  '        <label class="hl-sw-row"><span>随世界观自动换肤</span><input type="checkbox" data-input="skinFollowWorld" /></label>',
  '        <div data-ref="skinList" class="hl-list"></div>',
  '      </div>',
  '      <div class="hl-card">',
  '        <div class="hl-card-hd"><span>感官联动与中心徽章</span></div>',
  '        <div class="hl-grid2">',
  '          <label class="hl-label">生理适配<select data-input="body" data-ref="body"></select></label>',
  '          <label class="hl-label">心声模型通道<select data-input="heartEndpoint" data-ref="heartEndpoint"></select></label>',
  '        </div>',
  '        <label class="hl-sw-row"><span>防出戏角色底色守则</span><input type="checkbox" data-input="antiOocGuard" /></label>',
  '        <label class="hl-sw-row"><span>异步生成潜意识心声</span><input type="checkbox" data-input="extractHeart" /></label>',
  '        <label class="hl-sw-row"><span>回合尾显示状态战报条</span><input type="checkbox" data-input="chatBanner" /></label>',
  '        <label class="hl-sw-row"><span>WebAudio 合成提示音</span><input type="checkbox" data-input="audioEnabled" /></label>',
  '        <label class="hl-sw-row"><span>移动震动反馈</span><input type="checkbox" data-input="hapticEnabled" /></label>',
  '        <label class="hl-label">提示音音量<input type="range" data-input="audioVolume" data-ref="audioVolume" min="5" max="100" step="1" /></label>',
  '        <div class="hl-row"><button type="button" data-action="toggle-medallion" data-ref="medallionStyleBtn">徽章：变脸眼眸</button></div>',
  '      </div>',
  '      <div class="hl-card">',
  '        <div class="hl-card-hd"><span>扩展档位确认</span></div>',
  '        <label class="hl-sw-row"><span>亲密氛围（NSFW）</span><input type="checkbox" data-input="nsfw" /></label>',
  '        <label class="hl-sw-row"><span>直接感官描写</span><input type="checkbox" data-input="explicit" /></label>',
  '        <label class="hl-sw-row"><span>高强度扩展档位</span><input type="checkbox" data-input="heavy" /></label>',
  '        <div class="hl-heavy-drawer" data-ref="heavyOpts"></div>',
  '      </div>',
  '      <div class="hl-card">',
  '        <div class="hl-card-hd"><span>L2 字符预算</span></div>',
  '        <div data-ref="budgetMeter" class="hl-note"></div>',
  '        <div class="hl-budget-track"><div data-ref="budgetBar" class="hl-budget-fill"></div></div>',
  '        <div class="hl-row"><button type="button" class="hl-danger-ghost" data-action="reset-config">重置全局规则库</button></div>',
  '      </div>',
  '    </section>',
  '  </main>',
  '  <footer class="hl-dock">',
  '    <div class="hl-pwr-wrap">',
  '      <div class="hl-draft-box" data-ref="draftBox">',
  '        <span data-ref="statusLine" class="hl-note" style="flex:1 1 auto;">待施术</span>',
  '        <button type="button" data-action="clear-staged" data-ref="clearStagedBtn" hidden style="flex:none;min-height:32px;padding:2px 8px;font-size:10.5px;">取消挂起</button>',
  '      </div>',
  '      <button type="button" class="hl-hijack-btn" data-action="hijack" data-ref="hijackBtn" hidden>反抗劫持演出</button>',
  '      <div class="hl-say-row">',
  '        <input data-input="attachedCommand" data-ref="attachedCommand" placeholder="附一句催眠命令或情境提示（选填）…" />',
  '        <button type="button" class="hl-intro-jump" data-action="jump-intro">❖ 引入</button>',
  '      </div>',
  '      <div class="hl-pwr-row">',
  '        <button type="button" class="hl-pwr-main" data-action="cast-now" data-ref="castNow">✦ 发动催眠（5秒直出）</button>',
  '        <button type="button" class="hl-pwr-sub" data-action="cast-arm" data-ref="castArm">✎ 挂起到下轮</button>',
  '      </div>',
  '    </div>',
  '    <nav class="hl-tabs" data-ref="tabs">',
  '      <button type="button" class="hl-tab" data-action="tab" data-tab="cast"><b>◎</b>施术</button>',
  '      <button type="button" class="hl-tab" data-action="tab" data-tab="suggest"><b>✦</b>暗示</button>',
  '      <button type="button" class="hl-tab" data-action="tab" data-tab="live"><b>◈</b>实况</button>',
  '      <button type="button" class="hl-tab" data-action="tab" data-tab="settings"><b>⚙</b>设置</button>',
  '    </nav>',
  '  </footer>',
  '</div>',
];

function setText(el, text) {
  if (!el) return;
  const next = text == null ? '' : String(text);
  if (el.textContent !== next) el.textContent = next;
}

function setHidden(el, hidden) {
  if (!el) return;
  if (el.hidden !== Boolean(hidden)) el.hidden = Boolean(hidden);
}

function syncKeyed(container, items, keyOf, create, update) {
  if (!container) return;
  const existing = new Map();
  for (const child of [...container.children]) existing.set(child.dataset.key || '', child);
  const ordered = [];
  for (const item of items) {
    const key = String(keyOf(item));
    let node = existing.get(key);
    if (!node) {
      node = create(item);
      node.dataset.key = key;
    } else {
      existing.delete(key);
    }
    update(node, item);
    ordered.push(node);
  }
  for (const node of existing.values()) node.remove();
  for (let i = 0; i < ordered.length; i += 1) {
    const node = ordered[i];
    if (container.children[i] !== node) container.insertBefore(node, container.children[i] || null);
  }
}

function fillSelect(select, options, value) {
  if (!select) return;
  const sig = JSON.stringify(options.map((o) => [o.value, o.label]));
  if (select.dataset.sig !== sig) {
    select.dataset.sig = sig;
    select.replaceChildren();
    for (const o of options) {
      const opt = document.createElement('option');
      opt.value = o.value;
      opt.textContent = o.label;
      select.appendChild(opt);
    }
  }
  const next = value == null ? '' : String(value);
  if (select.value !== next) select.value = next;
}

function syncInputValue(shadowRoot, input, value) {
  if (!input) return;
  if (shadowRoot.activeElement === input) return;
  const next = value == null ? '' : String(value);
  if (input.value !== next) input.value = next;
}

function setSpellBtnContent(btn, sp, isUnfreeze) {
  const displayName = isUnfreeze ? '解除时停' : (sp.name || sp.id);
  const ico = btn.querySelector('.hl-sp-ico');
  const lbl = btn.querySelector('.hl-sp-lbl');
  if (ico && lbl) {
    setText(ico, sp.icon || '◎');
    setText(lbl, displayName);
  } else {
    setText(btn, (sp.icon ? sp.icon + ' ' : '') + displayName);
  }
}

export function createConsoleView(shadowRoot, actions) {
  const style = document.createElement('style');
  style.textContent =
    buildShadowStyles() +
    '\n:host{display:flex;flex-direction:column;width:100%;height:100%;min-height:0;overflow:hidden;}' +
    '\n.hl-shell-wrap{display:flex;flex-direction:column;flex:1 1 auto;width:100%;height:100%;min-height:0;overflow:hidden;}' +
    '\n.hl-shell{flex:1 1 auto;height:100%;min-height:0;overflow:hidden;}';
  const root = document.createElement('div');
  root.className = 'hl-shell-wrap';
  root.innerHTML = SKELETON_LINES.join('\n');
  shadowRoot.append(style, root);
  const ref = (name) => root.querySelector('[data-ref="' + name + '"]');
  const canvas = ref('canvas');
  const stage = canvas && typeof actions.createStage === 'function' ? actions.createStage(canvas) : null;
  let disposed = false;
  let lastMedallionSig = '';

  function onClick(event) {
    const target = event.target;
    const btn = target && typeof target.closest === 'function' ? target.closest('[data-action]') : null;
    if (!btn || !root.contains(btn)) return;
    const action = btn.dataset.action;
    if (action === 'tab') actions.setTab(btn.dataset.tab);
    else if (action === 'set-target') actions.setTargetDir(btn.dataset.target);
    else if (action === 'add-target') {
      const input = root.querySelector('[data-input="newTarget"]');
      const name = input ? input.value.trim() : '';
      if (actions.addTarget(name) && input) input.value = '';
    } else if (action === 'remove-target') actions.removeTarget(btn.dataset.id);
    else if (action === 'set-spell') actions.setSpell(btn.dataset.spell);
    else if (action === 'ignore-mode') actions.setIgnoreMode(btn.dataset.mode);
    else if (action === 'rate-quick') actions.setBaseRate(Number(btn.dataset.rate));
    else if (action === 'cast-now') actions.requestCast('now');
    else if (action === 'cast-arm') actions.requestCast('arm');
    else if (action === 'clear-staged') actions.clearStaged();
    else if (action === 'fast-forward') actions.fastForwardCharge();
    else if (action === 'cancel-charge') actions.cancelCharge();
    else if (action === 'hijack') actions.triggerHijack();
    else if (action === 'clear-all') actions.clearAll();
    else if (action === 'clear-effect') actions.clearEffect(btn.dataset.slot, btn.dataset.effect);
    else if (action === 'add-rule') {
      const kind = btn.dataset.kind;
      const input = root.querySelector('[data-input="newRule_' + kind + '"]');
      const text = input ? input.value.trim() : '';
      if (actions.addRule(kind, text) && input) input.value = '';
    } else if (action === 'remove-rule') actions.removeRule(btn.dataset.kind, btn.dataset.id);
    else if (action === 'apply-intro') actions.applyIntro();
    else if (action === 'clear-intro') actions.clearIntro();
    else if (action === 'scene') actions.sceneTemplate(btn.dataset.id);
    else if (action === 'regen-heart') actions.regenerateHeart();
    else if (action === 'delete-heart') actions.deleteHeartCurrent();
    else if (action === 'set-skin') actions.setSkin(btn.dataset.skin);
    else if (action === 'reset-config') actions.resetConfig();
    else if (action === 'toggle-pure') {
      if (typeof actions.togglePureMode === 'function') actions.togglePureMode();
    } else if (action === 'toggle-medallion') {
      if (typeof actions.toggleMedallionStyle === 'function') actions.toggleMedallionStyle();
    } else if (action === 'jump-intro') {
      if (typeof actions.jumpToIntro === 'function') actions.jumpToIntro();
      else actions.setTab('live');
    }
  }

  function onChange(event) {
    const el = event.target;
    if (!el || !el.dataset) return;
    if (el.dataset.ruleKind && el.dataset.id) {
      if (el.dataset.field === 'enabled') actions.updateRule(el.dataset.ruleKind, el.dataset.id, { enabled: Boolean(el.checked) });
      else actions.updateRule(el.dataset.ruleKind, el.dataset.id, { text: el.value });
      return;
    }
    const field = el.dataset.input;
    if (!field) return;
    if (field === 'selectedTarget') actions.setField('selectedTarget', el.value);
    else if (field === 'primaryName') actions.setField('primaryName', el.value);
    else if (field === 'holder') actions.setField('holder', el.value);
    else if (field === 'mindLayer') actions.setField('mindLayer', el.value);
    else if (field === 'failMode') actions.setField('failMode', el.value);
    else if (field === 'baseRate') actions.setBaseRate(Number(el.value));
    else if (field === 'groupRollMode') actions.setField('groupRollMode', el.value);
    else if (field === 'exposeTarget') actions.setField('exposeTarget', el.value);
    else if (field === 'attachedCommand') actions.setField('attachedCommand', el.value);
    else if (field === 'introPreset') actions.setField('introPreset', el.value);
    else if (field === 'introNote') actions.setField('introNote', el.value);
    else if (field === 'postRule') actions.setField('postRule', el.value);
    else if (field === 'worldId') actions.setField('worldId', el.value);
    else if (field === 'customWorld') actions.setField('customWorld', el.value);
    else if (field === 'customMedium') actions.setField('customMedium', el.value);
    else if (field === 'body') actions.setField('body', el.value);
    else if (field === 'heartEndpoint') actions.setField('heartEndpoint', el.value);
    else if (field === 'skinFollowWorld' || field === 'antiOocGuard' || field === 'extractHeart' || field === 'chatBanner' || field === 'audioEnabled' || field === 'hapticEnabled' || field === 'nsfw' || field === 'explicit' || field === 'heavy') actions.setField(field, Boolean(el.checked));
    else if (field === 'audioVolume') actions.setField('audioVolume', Number(el.value));
    else if (field === 'heavyOpt') actions.setHeavyOpt(el.dataset.opt, Boolean(el.checked));
    else if (el.dataset.targetEdit) actions.renameTarget(el.dataset.targetEdit, el.value);
  }

  function onInput(event) {
    const el = event.target;
    if (!el || !el.dataset) return;
    const field = el.dataset.input;
    if (field === 'baseRate') actions.setBaseRate(Number(el.value), false);
    else if (field === 'attachedCommand') actions.setField('attachedCommand', el.value);
    else if (field === 'introNote') actions.setField('introNote', el.value);
    else if (field === 'exposeTarget') actions.setField('exposeTarget', el.value);
  }

  root.addEventListener('click', onClick);
  root.addEventListener('change', onChange);
  root.addEventListener('input', onInput);

  function buildStaticControls(catalog) {
    const grid = ref('spellGrid');
    if (grid && grid.children.length === 0) {
      for (const spell of catalog.SPELLS || []) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'hl-sp-btn' + (spell.cls ? ' ' + spell.cls : '');
        btn.dataset.action = 'set-spell';
        btn.dataset.spell = spell.id;
        btn.title = spell.description || spell.name;
        const ico = document.createElement('span');
        ico.className = 'hl-sp-ico';
        ico.textContent = spell.icon || '◎';
        const lbl = document.createElement('span');
        lbl.className = 'hl-sp-lbl';
        lbl.textContent = spell.name;
        btn.append(ico, lbl);
        grid.appendChild(btn);
      }
    }
    const skinList = ref('skinList');
    if (skinList && skinList.children.length === 0) {
      for (const sk of catalog.SKIN_CATALOG || []) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'hl-skin-card';
        btn.dataset.action = 'set-skin';
        btn.dataset.skin = sk.id;
        const sw = document.createElement('span');
        sw.className = 'hl-swatches';
        for (const col of sk.swatches || ['#fff7fb', '#ff83bc', '#e5488f']) {
          const dot = document.createElement('i');
          dot.style.background = col;
          sw.appendChild(dot);
        }
        const meta = document.createElement('span');
        meta.className = 'hl-skin-meta';
        const b = document.createElement('b');
        b.textContent = sk.name;
        const sm = document.createElement('small');
        sm.textContent = sk.description || '';
        meta.append(b, sm);
        btn.append(sw, meta);
        skinList.appendChild(btn);
      }
    }
    const heavyOpts = ref('heavyOpts');
    if (heavyOpts && heavyOpts.children.length === 0) {
      for (const mod of catalog.EXTREME_MODULES || []) {
        const label = document.createElement('label');
        label.className = 'hl-sw-row';
        const span = document.createElement('span');
        span.textContent = mod.name;
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.dataset.input = 'heavyOpt';
        box.dataset.opt = mod.id;
        label.append(span, box);
        label.title = mod.guide || mod.name;
        heavyOpts.appendChild(label);
      }
    }
    const sceneList = ref('sceneList');
    if (sceneList && sceneList.children.length === 0) {
      for (const scene of catalog.SCENE_TEMPLATES || []) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'hl-tpl-btn';
        btn.dataset.action = 'scene';
        btn.dataset.id = scene.id;
        btn.textContent = scene.name + ' · ' + scene.command;
        sceneList.appendChild(btn);
      }
    }
  }

  function update(vm) {
    if (disposed || !vm) return;
    buildStaticControls(vm.catalog || {});
    const shell = ref('root');
    const vars = vm.skinVars || {};
    if (shell) {
      for (const [key, value] of Object.entries(vars)) {
        if (String(key).startsWith('--')) shell.style.setProperty(key, String(value));
      }
    }
    const ui = vm.ui || {};
    const session = vm.session || { primarySlot: { name: '' }, multiTargets: [], groupState: {}, target: 'char' };
    const isUserDir = session.target === 'user';
    const charge = vm.charge || {};
    const chargeActive = Boolean(charge.active);
    const frozen = Boolean(vm.selectedTargetFrozen);
    const lastOutcome = vm.lastOutcome || null;
    const activeEffects = vm.activeEffects || [];
    const effectCount = activeEffects.length;
    const staged = vm.staged || {};
    const isFailState = Boolean(!chargeActive && lastOutcome && !lastOutcome.ok);
    const isSuccessState = Boolean(!chargeActive && ((lastOutcome && lastOutcome.ok && lastOutcome.spellId !== 'wake') || effectCount > 0));
    const medMode = chargeActive ? 'casting' : isFailState ? 'fail' : isSuccessState ? 'success' : 'idle';

    shell?.classList.toggle('tgt-user', isUserDir);
    shell?.classList.toggle('pure-mode', Boolean(vm.pureMode));

    const skin = vm.skin || { id: 'modern', name: '现代 · 糖果粉白', badge: 'HYPNO·LINK', canvasPreset: 'rings' };
    setText(ref('badge'), skin.badge || 'HYPNO·LINK');
    setText(ref('summary'), '第 ' + (session.round ?? 0) + ' 轮 · 生效 ' + effectCount + ' 项' + (session.introPending ? ' · 引入待发动' : ''));
    setHidden(ref('noSave'), vm.hasSave);

    const runPill = ref('runPill');
    if (runPill) {
      runPill.classList.toggle('is-casting', chargeActive);
      runPill.classList.toggle('is-live', !chargeActive && effectCount > 0 && !isFailState);
      runPill.classList.toggle('is-fail', isFailState);
    }
    setText(ref('runPillTxt'), chargeActive ? '施术中' : staged.active ? '已挂载' : isFailState ? '上次失败' : effectCount > 0 ? effectCount + ' 项生效' : '待施术');
    ref('pureBtn')?.classList.toggle('is-active', Boolean(vm.pureMode));

    const heroCard = ref('heroCard');
    if (heroCard) {
      heroCard.classList.toggle('is-casting', chargeActive);
      heroCard.classList.toggle('is-success', isSuccessState && !isFailState);
      heroCard.classList.toggle('is-fail', isFailState);
    }
    const spellObj = (vm.catalog?.SPELLS || []).find((s) => s.id === (ui.selectedSpell || 'obey')) || { name: '服从' };
    const spellDisplayName = spellObj.id === 'freeze' && frozen ? '解除时停' : spellObj.name;
    const heroSpellTag = ref('heroSpellTag');
    if (heroSpellTag) {
      setText(heroSpellTag, frozen && !chargeActive ? '❄ 时间停止中' : '术式：' + spellDisplayName);
      heroSpellTag.classList.toggle('frozen', frozen && !chargeActive);
    }
    const baseRate = Number(ui.baseRate ?? vm.settings?.defaultSuccessRate ?? 75);
    const effRate = Number(vm.effectiveRate ?? baseRate);
    setText(ref('heroRateTag'), '成功率 ' + effRate + '%');
    setText(ref('heroPct'), chargeActive ? Math.round(Number(charge.progress || 0) * 100) + '%' : isFailState ? '失败✕' : isSuccessState ? '成功✓' : effRate + '%');
    setText(ref('heroCaption'), chargeActive ? '施术蓄能中…' : isFailState ? '催眠失败！' : frozen ? '时间停止❄' : isSuccessState ? '催眠成功♥' : '准备施术~');
    setText(ref('heroSub'), chargeActive ? '5 秒判定进行中，可点右侧快进或取消' : isFailState ? (lastOutcome.summary || '未改变原有生效术式') : isSuccessState ? (session.lastCastSummary || ('当前生效 ' + effectCount + ' 项术式')) : '选好术式与意识层次，5 秒直出成败');

    const arc = ref('ringCast');
    if (arc && typeof arc.setAttribute === 'function') {
      const ratio = chargeActive ? Math.min(1, Math.max(0, Number(charge.progress || 0))) : lastOutcome ? 1 : effRate / 100;
      arc.setAttribute('stroke-dasharray', (414.7 * ratio).toFixed(1) + ' 414.7');
    }
    const medEl = ref('medallion');
    const medSig = medMode + '|' + (frozen ? 1 : 0) + '|' + (isUserDir ? 1 : 0) + '|' + (vm.medallionStyle || 'face');
    if (medEl && medSig !== lastMedallionSig) {
      lastMedallionSig = medSig;
      medEl.innerHTML = medallionSvg(medMode, frozen && !chargeActive, isUserDir, vm.medallionStyle || 'face');
    }

    if (stage) {
      stage.setPreset(skin.canvasPreset || 'rings');
      stage.setColors({
        accent: vars['--hl-canvas-a'] || vars['--hl-pink'] || '#ff83bc',
        accent2: vars['--hl-canvas-b'] || '#ffffff',
        accent3: vars['--hl-canvas-c'] || vars['--hl-pink-deep'] || '#e5488f',
        glow: vars['--hl-glow'],
      });
      if (typeof stage.setState === 'function') {
        stage.setState({
          frozen: frozen && !chargeActive,
          isUser: isUserDir,
          casting: chargeActive,
          castProgress: Number(charge.progress || 0),
          isFail: isFailState,
          flow: isUserDir ? 'in' : 'out',
        });
      }
      stage.setIntensity(chargeActive ? 0.5 + Number(charge.progress || 0) * 0.5 : Math.min(1, 0.28 + effectCount * 0.14 + (session.hijackState?.active ? 0.3 : 0)));
      stage.resize();
      if (typeof stage.setOrigin === 'function' && canvas && medEl && typeof canvas.getBoundingClientRect === 'function' && typeof medEl.getBoundingClientRect === 'function') {
        const cr = canvas.getBoundingClientRect();
        const mr = medEl.getBoundingClientRect();
        if (cr.width > 0 && mr.width > 0) {
          stage.setOrigin(mr.left + mr.width * 0.5 - cr.left, mr.top + mr.height * 0.5 - cr.top);
        }
      }
    }

    for (const btn of root.querySelectorAll('[data-action="tab"]')) btn.classList.toggle('is-active', btn.dataset.tab === ui.tab);
    for (const panel of root.querySelectorAll('[data-panel]')) setHidden(panel, panel.dataset.panel !== ui.tab);

    const disabledBusy = Boolean(vm.busy || vm.streaming || vm.aftermathPending);
    const lockGameplay = !vm.hasSave || disabledBusy || chargeActive;
    const disableTargetInput = !vm.hasSave || chargeActive;
    const disableMultiInput = !vm.hasSave || chargeActive || isUserDir;
    const setDisabled = (selector, flag) => {
      const el = root.querySelector(selector);
      if (el) el.disabled = Boolean(flag);
    };
    setDisabled('[data-input="primaryName"]', disableTargetInput);
    setDisabled('[data-input="holder"]', disableTargetInput);
    setDisabled('[data-input="selectedTarget"]', !vm.hasSave || chargeActive || isUserDir);
    setDisabled('[data-input="newTarget"]', disableMultiInput);
    setDisabled('[data-action="add-target"]', lockGameplay || isUserDir);

    setText(ref('targetChar'), '你催眠 TA');
    setText(ref('targetUser'), 'TA 催眠你');
    ref('targetChar')?.classList.toggle('is-active', !isUserDir);
    ref('targetUser')?.classList.toggle('is-active', isUserDir);
    syncInputValue(shadowRoot, root.querySelector('[data-input="primaryName"]'), ui.primaryName ?? session.primarySlot?.name ?? '');
    syncInputValue(shadowRoot, root.querySelector('[data-input="holder"]'), session.holder || '');

    const targetOptions = [{ value: 'primary', label: '主目标' + (session.primarySlot?.name ? '：' + session.primarySlot.name : '') }];
    for (const mt of session.multiTargets || []) targetOptions.push({ value: mt.id, label: '额外目标：' + (mt.name || '未命名') });
    targetOptions.push({ value: 'all', label: '全员槽（群体）' });
    const selectedTarget = isUserDir ? 'primary' : (ui.selectedTargetId || 'primary');
    fillSelect(ref('selectedTarget'), targetOptions, targetOptions.some((o) => o.value === selectedTarget) ? selectedTarget : 'primary');
    fillSelect(ref('mindLayer'), (vm.catalog.MIND_LAYERS || []).map((m) => ({ value: m.id, label: m.name })), ui.mindLayer);
    fillSelect(ref('failMode'), (vm.catalog.FAIL_MODES || []).map((m) => ({ value: m.id, label: m.name })), ui.failMode);
    fillSelect(ref('postRule'), (vm.catalog.POST_RULES || []).map((m) => ({ value: m.id, label: m.name })), vm.settings?.postRule);
    fillSelect(ref('introPreset'), (vm.catalog.INTRO_PRESETS || []).map((m) => ({ value: m.id, label: m.name })), ui.introPreset);
    fillSelect(ref('worldSelect'), (vm.catalog.WORLDS || []).map((m) => ({ value: m.id, label: (m.ico ? m.ico + ' ' : '') + m.name })), vm.settings?.worldId);
    fillSelect(ref('body'), (vm.catalog.BODIES || []).map((m) => ({ value: m.id, label: m.name })), vm.settings?.body);
    fillSelect(ref('heartEndpoint'), [{ value: 'fastRewrite', label: '轻量改写 fastRewrite' }, { value: 'logic', label: '逻辑模型 logic' }], vm.settings?.heartEndpoint);

    const dl = ref('charList');
    if (dl) {
      const sig = (vm.candidates || []).map((c) => c.name + (c.dead ? '1' : '0')).join('|');
      if (dl.dataset.sig !== sig) {
        dl.dataset.sig = sig;
        dl.replaceChildren();
        for (const c of vm.candidates || []) {
          const opt = document.createElement('option');
          opt.value = c.name;
          opt.label = c.dead ? c.name + ' [已故]' : c.name;
          dl.appendChild(opt);
        }
      }
    }

    syncKeyed(ref('multiList'), session.multiTargets || [], (mt) => mt.id, (mt) => {
      const row = document.createElement('div');
      row.className = 'hl-item';
      row.dataset.id = mt.id;
      const input = document.createElement('input');
      input.type = 'text';
      input.dataset.targetEdit = mt.id;
      input.placeholder = '目标名';
      input.maxLength = 60;
      const del = document.createElement('button');
      del.type = 'button';
      del.dataset.action = 'remove-target';
      del.dataset.id = mt.id;
      del.textContent = '移除';
      row.append(input, del);
      return row;
    }, (row, mt) => {
      row.dataset.id = mt.id;
      const input = row.querySelector('input');
      if (input) {
        input.dataset.targetEdit = mt.id;
        input.disabled = disableMultiInput;
        syncInputValue(shadowRoot, input, mt.name || '');
      }
      const del = row.querySelector('button');
      if (del) {
        del.dataset.id = mt.id;
        del.disabled = lockGameplay || isUserDir;
      }
    });

    setHidden(ref('groupModeRow'), isUserDir || selectedTarget !== 'all');
    fillSelect(ref('groupRollMode'), [{ value: 'unified', label: '全体统一判定' }, { value: 'each', label: '逐人独立判定（可出漏网）' }], ui.groupRollMode || 'unified');
    if (ref('groupRollMode')) ref('groupRollMode').disabled = isUserDir;

    const spellId = ui.selectedSpell || 'obey';
    setText(ref('spellBadge'), spellDisplayName);
    setText(ref('spellDesc'), spellObj.description || '');
    for (const btn of root.querySelectorAll('[data-action="set-spell"]')) {
      btn.classList.toggle('is-active', btn.dataset.spell === spellId);
      btn.disabled = chargeActive;
      const sp = (vm.catalog.SPELLS || []).find((s) => s.id === btn.dataset.spell);
      if (sp) setSpellBtnContent(btn, sp, sp.id === 'freeze' && frozen);
    }

    setHidden(ref('ignoreRow'), spellId !== 'ignore');
    ref('ignoreBlind')?.classList.toggle('is-active', ui.ignoreMode !== 'expose');
    ref('ignoreExpose')?.classList.toggle('is-active', ui.ignoreMode === 'expose');
    const exposeInput = ref('exposeInput');
    if (exposeInput) {
      syncInputValue(shadowRoot, exposeInput, ui.exposeTarget || '');
      exposeInput.disabled = ui.ignoreMode !== 'expose' || chargeActive;
      setHidden(exposeInput, ui.ignoreMode !== 'expose');
    }

    syncInputValue(shadowRoot, ref('baseRate'), baseRate);
    const rateNum = ref('rateVal');
    setText(rateNum, effRate + '%');
    if (rateNum) {
      rateNum.classList.toggle('ok', effRate >= 75);
      rateNum.classList.toggle('low', effRate <= 30);
    }
    setText(ref('effRate'), effRate === 100 ? '100% 必成' : effRate === 0 ? '0% 必败' : '有效 ' + effRate + '%');
    for (const chip of root.querySelectorAll('[data-action="rate-quick"]')) {
      chip.classList.toggle('is-active', Number(chip.dataset.rate) === baseRate);
    }

    syncInputValue(shadowRoot, root.querySelector('[data-input="attachedCommand"]'), ui.attachedCommand || '');
    setHidden(ref('chargeBox'), !chargeActive);
    if (ref('chargeBar')) ref('chargeBar').style.width = Math.round(Math.min(1, Math.max(0, Number(charge.progress || 0))) * 100) + '%';
    setText(ref('chargeText'), chargeActive ? '5s ' + (charge.mode === 'arm' ? '挂起' : '发动') : '');

    if (ref('castNow')) ref('castNow').disabled = lockGameplay;
    if (ref('castArm')) ref('castArm').disabled = lockGameplay;
    setHidden(ref('hijackBtn'), !isUserDir);
    if (ref('hijackBtn')) ref('hijackBtn').disabled = lockGameplay;
    if (ref('clearAllBtn')) ref('clearAllBtn').disabled = lockGameplay;

    const failAlert = ref('failAlert');
    setHidden(failAlert, !isFailState);
    if (failAlert && isFailState) {
      setText(failAlert, '✕ 上次施术失败（骰点 ' + (lastOutcome.roll ?? '-') + ' / ' + (lastOutcome.rate ?? '-') + '%）：' + (lastOutcome.summary || '未改变既有术式'));
    }

    const pills = ref('effectPills');
    if (pills) {
      syncKeyed(pills, activeEffects, (item) => item.slotId + ':' + item.effectId, (item) => {
        const span = document.createElement('span');
        span.className = 'hl-pill' + (item.effectId === 'freeze' ? ' is-ice' : '');
        const text = document.createElement('span');
        const del = document.createElement('button');
        del.type = 'button';
        del.dataset.action = 'clear-effect';
        del.textContent = '×';
        del.title = '解除该项效果';
        span.append(text, del);
        return span;
      }, (span, item) => {
        span.dataset.key = item.slotId + ':' + item.effectId;
        span.classList.toggle('is-ice', item.effectId === 'freeze');
        setText(span.firstChild, item.slotLabel + ' · ' + item.spellDisplay + (item.detail ? '（' + item.detail + '）' : '') + (item.frozen ? ' [冻结]' : ''));
        const del = span.querySelector('button');
        if (del) {
          del.dataset.slot = item.slotId;
          del.dataset.effect = item.effectId;
          del.disabled = lockGameplay;
        }
      });
    }
    setHidden(ref('pillEmpty'), effectCount > 0);

    const draftBox = ref('draftBox');
    if (draftBox) {
      draftBox.classList.toggle('is-armed', Boolean(staged.active));
      draftBox.classList.toggle('is-danger', Boolean(!staged.active && vm.noticeTone === 'danger'));
    }
    setHidden(ref('clearStagedBtn'), !staged.active);
    if (ref('clearStagedBtn')) ref('clearStagedBtn').disabled = !vm.hasSave || disabledBusy;
    setText(ref('statusLine'), staged.active ? '已挂起下轮：' + (staged.summary || '可在行动栏查看或取消') : (vm.notice || ('待施术：' + spellDisplayName + '（' + effRate + '%）')));
    ref('statusLine')?.classList.toggle('hl-danger', Boolean(vm.noticeTone === 'danger'));
    ref('statusLine')?.classList.toggle('hl-warn', Boolean(staged.active || vm.noticeTone === 'warn'));

    syncKeyed(ref('triggerList'), vm.config?.triggers || [], (item) => item.id, (item) => makeRuleRow('triggers', item), (row, item) => updateRuleRow(row, 'triggers', item));
    syncKeyed(ref('rewriteList'), vm.config?.rewrites || [], (item) => item.id, (item) => makeRuleRow('rewrites', item), (row, item) => updateRuleRow(row, 'rewrites', item));
    const rb = vm.ruleBudget || {};
    const tt = Number(rb.truncatedTriggerCount || 0);
    const rt = Number(rb.truncatedRewriteCount || 0);
    setText(ref('budgetHint'), tt || rt ? '预算提示：触发词截断 ' + tt + ' 条，常识改写截断 ' + rt + ' 条。' : '规则预算充足，全部启用项均已展开。');
    ref('budgetHint')?.classList.toggle('hl-warn', tt > 0 || rt > 0);
    setText(ref('imprintCnt'), (session.imprints || []).length + ' 条');
    syncKeyed(ref('imprintList'), [...(session.imprints || [])].reverse(), (it) => it.id, () => {
      const div = document.createElement('div');
      div.className = 'hl-imprint';
      return div;
    }, (div, it) => setText(div, '第 ' + it.round + ' 轮 · ' + it.targetName + '：' + it.spellDisplay + (it.detail ? '（' + it.detail + '）' : '')));
    setHidden(ref('imprintEmpty'), (session.imprints || []).length > 0);

    syncInputValue(shadowRoot, root.querySelector('[data-input="introNote"]'), ui.introNote || '');
    if (ref('applyIntroBtn')) ref('applyIntroBtn').disabled = lockGameplay;
    if (ref('clearIntroBtn')) ref('clearIntroBtn').disabled = lockGameplay;
    const heart = vm.latestHeart || null;
    const heartCard = ref('heartCard');
    if (heartCard) {
      if (heart) {
        const title = heart.stale ? '潜意识心声（正文已编辑 · 已过期）' : '潜意识心声';
        heartCard.textContent = title + '：\n' + (heart.text || '');
        heartCard.classList.toggle('hl-warn', Boolean(heart.stale));
      } else {
        heartCard.textContent = '尚无潜意识心声附件。';
        heartCard.classList.remove('hl-warn');
      }
    }
    setText(ref('heartMeta'), vm.latestHeartTurnHint || (heart ? '已生成' : '异步附件'));
    if (ref('regenHeartBtn')) ref('regenHeartBtn').disabled = !vm.hasSave || Boolean(vm.busy) || chargeActive;
    if (ref('deleteHeartBtn')) ref('deleteHeartBtn').disabled = !heart || !vm.hasSave || Boolean(vm.busy);
    syncKeyed(ref('logList'), [...(vm.logs || [])].slice(-20).reverse(), (it) => it.id, () => {
      const div = document.createElement('div');
      div.className = 'hl-log-line';
      return div;
    }, (div, it) => {
      div.classList.toggle('hl-danger', it.tone === 'danger');
      div.classList.toggle('hl-warn', it.tone === 'warn');
      setText(div, it.text);
    });
    setHidden(ref('logEmpty'), (vm.logs || []).length > 0);

    syncInputValue(shadowRoot, root.querySelector('[data-input="customWorld"]'), vm.config?.customWorld || '');
    syncInputValue(shadowRoot, root.querySelector('[data-input="customMedium"]'), vm.config?.customMedium || '');
    for (const btn of root.querySelectorAll('[data-action="set-skin"]')) btn.classList.toggle('is-active', btn.dataset.skin === vm.skinId);
    const s = vm.settings || {};
    const setChecked = (name, val) => {
      const box = root.querySelector('[data-input="' + name + '"]');
      if (box && box.checked !== Boolean(val)) box.checked = Boolean(val);
    };
    setChecked('skinFollowWorld', s.skinFollowWorld);
    setChecked('antiOocGuard', s.antiOocGuard);
    setChecked('extractHeart', s.extractHeart);
    setChecked('chatBanner', s.chatBanner);
    setChecked('audioEnabled', s.audioEnabled);
    setChecked('hapticEnabled', s.hapticEnabled);
    setChecked('nsfw', vm.config?.nsfw);
    setChecked('explicit', vm.config?.explicit);
    setChecked('heavy', vm.config?.heavy);
    syncInputValue(shadowRoot, ref('audioVolume'), s.audioVolume ?? 45);
    setText(ref('medallionStyleBtn'), vm.medallionStyle === 'heart' ? '徽章：经典爱心旋纹' : '徽章：变脸眼眸');
    for (const box of root.querySelectorAll('[data-input="heavyOpt"]')) {
      box.checked = Boolean(vm.config?.heavyOpts?.[box.dataset.opt]);
      box.disabled = !vm.config?.heavy;
    }
    const br = vm.budgetReport || { extChars: 0, stateChars: 0, rulesChars: 0, suggestionsChars: 0, totalChars: 0 };
    setText(ref('budgetMeter'), '总预算 ' + br.totalChars + '/5600 ｜ 判定 ' + br.extChars + '/1800 ｜ 状态 ' + br.stateChars + '/1600 ｜ 规则 ' + br.rulesChars + '/1400 ｜ 暗示 ' + br.suggestionsChars + '/800');
    if (ref('budgetBar')) ref('budgetBar').style.width = Math.min(100, Math.round((Number(br.totalChars || 0) / 5600) * 100)) + '%';
  }

  function makeRuleRow(kind, item) {
    const row = document.createElement('div');
    row.className = 'hl-item';
    row.dataset.id = item.id;
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.dataset.ruleKind = kind;
    box.dataset.id = item.id;
    box.dataset.field = 'enabled';
    box.title = '启用/停用';
    const input = document.createElement('input');
    input.type = 'text';
    input.maxLength = 200;
    input.dataset.ruleKind = kind;
    input.dataset.id = item.id;
    input.dataset.field = 'text';
    input.placeholder = '规则文本（≤200字）';
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'hl-danger-ghost';
    del.dataset.action = 'remove-rule';
    del.dataset.kind = kind;
    del.dataset.id = item.id;
    del.textContent = '删除';
    row.append(box, input, del);
    return row;
  }

  function updateRuleRow(row, kind, item) {
    row.dataset.id = item.id;
    const box = row.querySelector('input[type="checkbox"]');
    const input = row.querySelector('input[type="text"]');
    const del = row.querySelector('button');
    if (box) {
      box.dataset.id = item.id;
      if (box.checked !== Boolean(item.enabled)) box.checked = Boolean(item.enabled);
    }
    if (input) {
      input.dataset.id = item.id;
      syncInputValue(shadowRoot, input, item.text || '');
    }
    if (del) {
      del.dataset.kind = kind;
      del.dataset.id = item.id;
    }
  }

  function unmount() {
    if (disposed) return;
    disposed = true;
    root.removeEventListener('click', onClick);
    root.removeEventListener('change', onChange);
    root.removeEventListener('input', onInput);
    if (stage && typeof stage.dispose === 'function') stage.dispose();
    root.remove();
    style.remove();
  }

  return { update, unmount };
}

export function createPopoverView(shadowRoot, actions) {
  const style = document.createElement('style');
  style.textContent = buildShadowStyles();
  const root = document.createElement('div');
  root.innerHTML = [
    '<div class="hl-shell hl-pop-root" data-ref="root">',
    '  <div class="hl-pop-hd"><div class="hl-logo">' + LOGO_SVG + '</div><div class="hl-brand-txt"><b class="hl-badge">HYPNO·LINK</b><small data-ref="summary" class="hl-brand-sub"></small></div></div>',
    '  <div class="hl-note">常用术式快选（点击立即挂起）：</div>',
    '  <div class="hl-spells" data-ref="grid"></div>',
    '  <button type="button" class="hl-pwr-main" data-action="open-console" data-ref="openBtn">✦ 打开完整控制台</button>',
    '  <div data-ref="hint" class="hl-note"></div>',
    '</div>',
  ].join('\n');
  shadowRoot.append(style, root);
  const ref = (name) => root.querySelector('[data-ref="' + name + '"]');
  let disposed = false;
  let lastSpells = [];
  function onClick(event) {
    const target = event.target;
    const btn = target && typeof target.closest === 'function' ? target.closest('[data-action]') : null;
    if (!btn || !root.contains(btn)) return;
    if (btn.dataset.action === 'open-console') actions.openConsole();
    else if (btn.dataset.spell) actions.quickArm(btn.dataset.spell);
  }
  root.addEventListener('click', onClick);
  function update(vm) {
    if (disposed || !vm) return;
    const shell = ref('root');
    if (shell) {
      for (const [key, value] of Object.entries(vm.skinVars || {})) {
        if (String(key).startsWith('--')) shell.style.setProperty(key, String(value));
      }
      shell.classList.toggle('tgt-user', vm.session?.target === 'user');
    }
    const grid = ref('grid');
    const spells = (vm.catalog && vm.catalog.SPELLS) || [];
    const sig = spells.map((s) => s.id + ':' + s.name).join('|');
    if (grid && sig !== lastSpells.join('|')) {
      lastSpells = spells.map((s) => s.id + ':' + s.name);
      grid.replaceChildren();
      for (const spell of spells) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'hl-sp-btn' + (spell.cls ? ' ' + spell.cls : '');
        btn.dataset.action = 'quick-arm';
        btn.dataset.spell = spell.id;
        btn.title = spell.description || spell.name;
        const ico = document.createElement('span');
        ico.className = 'hl-sp-ico';
        ico.textContent = spell.icon || '◎';
        const lbl = document.createElement('span');
        lbl.className = 'hl-sp-lbl';
        lbl.textContent = spell.name;
        btn.append(ico, lbl);
        grid.appendChild(btn);
      }
    }
    const session = vm.session || { round: 0, target: 'char' };
    const count = (vm.activeEffects || []).length;
    setText(ref('summary'), vm.hasSave
      ? '第 ' + (session.round ?? 0) + ' 轮 · 生效 ' + count + ' 项 · ' + (session.target === 'user' ? 'TA 催眠你' : '你催眠 TA') + (session.introPending ? ' · 引入待发动' : '')
      : '未打开存档（只读预览）');
    const busy = Boolean(vm.busy || vm.streaming || vm.aftermathPending);
    for (const btn of grid ? grid.querySelectorAll('button') : []) {
      btn.classList.toggle('is-active', btn.dataset.spell === vm.ui?.selectedSpell);
      btn.disabled = !vm.hasSave || busy;
      const sp = spells.find((s) => s.id === btn.dataset.spell);
      if (sp) setSpellBtnContent(btn, sp, sp.id === 'freeze' && vm.selectedTargetFrozen);
    }
    setText(ref('hint'), !vm.hasSave ? '请先进入存档再发动或挂起。' : busy ? '宿主正在流式生成或场记结算，请稍候。' : '快捷挂起只暂存本回合载荷，不改数据库。');
  }
  function unmount() {
    if (disposed) return;
    disposed = true;
    root.removeEventListener('click', onClick);
    root.remove();
    style.remove();
  }
  return { update, unmount };
}

export function renderTurnFooterBanner(shadowRoot, ctx) {
  const hypno = ctx && ctx.hypno ? ctx.hypno : null;
  if (!hypno || hypno.enabled === false) return () => undefined;
  const hearts = Array.isArray(hypno.hearts) ? hypno.hearts : [];
  if (!hypno.summary && hearts.length === 0) return () => undefined;
  const style = document.createElement('style');
  style.textContent =
    '@keyframes hlfxPulse{0%{transform:scale(.68);opacity:.9}100%{transform:scale(1.45);opacity:0}}' +
    '@keyframes hlfxSpin{to{transform:rotate(360deg)}}' +
    '@keyframes hlfxBeat{0%,100%{transform:scale(1)}50%{transform:scale(1.16)}}' +
    '.hl-banner{box-sizing:border-box;width:100%;max-width:100%;display:flex;flex-direction:column;gap:7px;padding:9px 11px;border-radius:14px;border:1.5px solid var(--hl-line-2,rgba(229,72,143,.42));background:var(--hl-bg-grad,linear-gradient(135deg,rgba(255,250,253,.96),rgba(255,232,244,.94)));color:var(--hl-ink,#341526);font:12px/1.5 "PingFang SC","Microsoft YaHei",system-ui,sans-serif;box-shadow:0 5px 16px var(--hl-pink-a22,rgba(229,72,143,.16));overflow-wrap:anywhere;}' +
    '.hl-b-top{display:flex;align-items:center;gap:9px;flex-wrap:wrap;}' +
    '.hl-b-orb{position:relative;width:30px;height:30px;flex:none;border-radius:50%;background:#fff;border:2px solid var(--hl-hero-border,#341526);display:grid;place-items:center;}' +
    '.hl-b-orb i{position:absolute;inset:-4px;border-radius:50%;border:2px solid var(--hl-pink,#ff83bc);opacity:.55;animation:hlfxPulse 1.6s ease-out infinite;pointer-events:none;}' +
    '.hl-b-orb svg{width:20px;height:20px;display:block;}' +
    '.hl-b-orb .dash{transform-origin:50% 50%;animation:hlfxSpin 4.2s linear infinite;}' +
    '.hl-b-orb .heart{transform-origin:50% 50%;animation:hlfxBeat 1.2s ease-in-out infinite;}' +
    '.hl-b-main{flex:1 1 160px;min-width:0;display:flex;flex-direction:column;gap:2px;}' +
    '.hl-b-title{font-size:12px;font-weight:900;color:var(--hl-pink-deep,#c92472);}' +
    '.hl-b-badge{font-size:10px;font-weight:800;padding:1px 7px;border-radius:999px;background:var(--hl-input-bg,#fff);border:1px solid var(--hl-line-2,rgba(229,72,143,.36));color:var(--hl-dim,#7c4a64);margin-left:5px;white-space:nowrap;}' +
    '.hl-b-heart{padding:6px 9px;border-radius:9px;background:var(--hl-acc-a14,rgba(158,66,217,.1));border:1px solid var(--hl-acc-a38,rgba(158,66,217,.34));font-size:11px;color:var(--hl-ink,#341526);line-height:1.45;}' +
    '.hl-b-stale{color:var(--hl-warn,#d97706);}' +
    '.hl-banner button{min-height:32px;padding:3px 10px;border-radius:999px;border:1.5px solid var(--hl-line-2,rgba(229,72,143,.42));background:var(--hl-input-bg,#fff);color:var(--hl-pink-deep,#c92472);font:inherit;font-size:11px;font-weight:800;cursor:pointer;white-space:nowrap;}';
  const box = document.createElement('div');
  box.className = 'hl-banner';
  if (hypno.skinVars && typeof hypno.skinVars === 'object') {
    for (const [key, value] of Object.entries(hypno.skinVars)) {
      if (String(key).startsWith('--')) box.style.setProperty(key, String(value));
    }
  }
  const top = document.createElement('div');
  top.className = 'hl-b-top';
  const orb = document.createElement('div');
  orb.className = 'hl-b-orb';
  orb.innerHTML =
    '<i></i><svg viewBox="0 0 28 28" aria-hidden="true">' +
    '<circle cx="14" cy="14" r="11" fill="none" stroke="var(--hl-pink-deep,#e5488f)" stroke-width="2" opacity=".35"/>' +
    '<circle class="dash" cx="14" cy="14" r="8" fill="none" stroke="var(--hl-pink-deep,#e5488f)" stroke-width="2" stroke-dasharray="5 3"/>' +
    '<path class="heart" d="M14 18.2 C10.8 15.8 9.2 13.8 9.2 12 A2.6 2.6 0 0 1 14 10.9 A2.6 2.6 0 0 1 18.8 12 C18.8 13.8 17.2 15.8 14 18.2 Z" fill="var(--hl-pink-deep,#e5488f)"/>' +
    '</svg>';
  const main = document.createElement('div');
  main.className = 'hl-b-main';
  const titleRow = document.createElement('div');
  const title = document.createElement('span');
  title.className = 'hl-b-title';
  title.textContent = hypno.badge || 'HYPNO·LINK';
  titleRow.append(title);
  if (hypno.summary) {
    const badge = document.createElement('span');
    badge.className = 'hl-b-badge';
    badge.textContent = hypno.summary;
    titleRow.append(badge);
  }
  main.append(titleRow);
  const openBtn = document.createElement('button');
  openBtn.type = 'button';
  openBtn.textContent = hearts.length ? '查看心声' : '打开面板';
  const onOpen = () => {
    if (hypno.hooks && typeof hypno.hooks.openConsole === 'function') hypno.hooks.openConsole();
  };
  openBtn.addEventListener('click', onOpen);
  top.append(orb, main, openBtn);
  box.append(top);
  for (const heart of hearts) {
    const line = document.createElement('div');
    line.className = 'hl-b-heart' + (heart.stale ? ' hl-b-stale' : '');
    line.textContent = (heart.stale ? '【心声已过期】' : '【潜意识心声】') + String(heart.text || '').slice(0, 140);
    box.append(line);
  }
  shadowRoot.append(style, box);
  return () => {
    openBtn.removeEventListener('click', onOpen);
    box.remove();
    style.remove();
  };
}
