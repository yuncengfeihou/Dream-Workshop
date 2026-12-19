// HYPNO·LINK 视听子模块：WebAudio 合成提示音与 Canvas 2D 动态舞台（零宿主 DOM 依赖）。

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, Number(n) || 0));

export class HypnoAudio {
  constructor(options = {}) {
    this.volume = clamp(options.volume ?? 45, 5, 100);
    this.enabled = options.enabled !== false;
    this.haptic = options.haptic !== false;
    this.ctx = null;
    this.disposed = false;
  }

  setVolume(volume) {
    this.volume = clamp(volume, 5, 100);
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
  }

  setHaptic(enabled) {
    this.haptic = Boolean(enabled);
  }

  _context() {
    if (this.disposed) return null;
    const Ctor = typeof globalThis !== 'undefined' ? globalThis.AudioContext || globalThis.webkitAudioContext : null;
    if (typeof Ctor !== 'function') return null;
    if (!this.ctx) {
      try {
        this.ctx = new Ctor();
      } catch (err) {
        console.warn('[hypno-link] AudioContext 创建失败', err);
        return null;
      }
    }
    if (this.ctx.state === 'suspended' && typeof this.ctx.resume === 'function') {
      void this.ctx.resume().catch((err) => console.warn('[hypno-link] AudioContext resume 失败', err));
    }
    return this.ctx;
  }

  _tone(freq, start, duration, type = 'sine', gainScale = 1) {
    const ctx = this._context();
    if (!ctx) return;
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const peak = Math.max(0.0001, (this.volume / 100) * 0.2 * gainScale);
      osc.type = type;
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(peak, start + Math.min(0.03, duration * 0.25));
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + duration + 0.03);
    } catch (err) {
      console.warn('[hypno-link] 合成提示音失败', err);
    }
  }

  vibrate(pattern) {
    if (!this.haptic) return;
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(pattern);
      }
    } catch (err) {
      console.warn('[hypno-link] 震动反馈不可用', err);
    }
  }

  tick() {
    if (!this.enabled) return;
    const ctx = this._context();
    if (!ctx) return;
    this._tone(520, ctx.currentTime, 0.14, 'sine', 0.45);
    this.vibrate(14);
  }

  success() {
    if (!this.enabled) return;
    const ctx = this._context();
    if (!ctx) return;
    const now = ctx.currentTime;
    this._tone(523.25, now, 0.28, 'sine', 0.78);
    this._tone(659.25, now + 0.08, 0.32, 'triangle', 0.65);
    this._tone(783.99, now + 0.16, 0.42, 'sine', 0.72);
    this.vibrate([18, 24, 36]);
  }

  fail() {
    if (!this.enabled) return;
    const ctx = this._context();
    if (!ctx) return;
    const now = ctx.currentTime;
    this._tone(240, now, 0.24, 'sawtooth', 0.55);
    this._tone(160, now + 0.11, 0.32, 'square', 0.42);
    this.vibrate([36, 40, 72]);
  }

  unfreeze() {
    if (!this.enabled) return;
    const ctx = this._context();
    if (!ctx) return;
    const now = ctx.currentTime;
    this._tone(1046.5, now, 0.26, 'sine', 0.7);
    this._tone(1318.5, now + 0.05, 0.24, 'triangle', 0.55);
    this.vibrate(20);
  }

  dispose() {
    this.disposed = true;
    const ctx = this.ctx;
    this.ctx = null;
    if (ctx && typeof ctx.close === 'function') {
      try {
        void ctx.close().catch((err) => console.warn('[hypno-link] AudioContext 关闭失败', err));
      } catch (err) {
        console.warn('[hypno-link] AudioContext 关闭异常', err);
      }
    }
  }
}

const CANVAS_PRESETS = ['rings', 'mirror', 'pendulum', 'matrix'];

export class HypnoCanvasStage {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.ctx = canvas && typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
    this.preset = CANVAS_PRESETS.includes(options.preset) ? options.preset : 'rings';
    this.intensity = clamp(options.intensity ?? 0.35, 0, 1);
    this.colors = {
      accent: options.accent || '#ff83bc',
      accent2: options.accent2 || '#ffffff',
      accent3: options.accent3 || '#e5488f',
      glow: options.glow || 'rgba(255,131,188,0.28)',
    };
    this.state = {
      frozen: false,
      isUser: false,
      casting: false,
      castProgress: 0,
      isFail: false,
      flow: 'out',
    };
    this.origin = null;
    this.ringPhase = 0;
    this.lastFrame = 0;
    this.disposed = false;
    this.raf = null;
    this.observer = null;
    this.w = 360;
    this.h = 176;
    this.reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this._loop = this._loop.bind(this);
    this._onResize = () => this.resize();
    if (typeof window !== 'undefined') window.addEventListener('resize', this._onResize);
    if (typeof ResizeObserver === 'function' && canvas && canvas.parentElement) {
      this.observer = new ResizeObserver(this._onResize);
      this.observer.observe(canvas.parentElement);
    }
    this.resize();
    this._draw(0, 0.016);
    if (typeof requestAnimationFrame === 'function' && !this.reducedMotion) {
      this.raf = requestAnimationFrame(this._loop);
    }
  }

  setPreset(name) {
    if (CANVAS_PRESETS.includes(name)) this.preset = name;
  }

  setIntensity(value) {
    this.intensity = clamp(value, 0, 1);
  }

  setColors(colors = {}) {
    this.colors = {
      accent: colors.accent || this.colors.accent,
      accent2: colors.accent2 || this.colors.accent2,
      accent3: colors.accent3 || this.colors.accent3,
      glow: colors.glow || this.colors.glow,
    };
  }

  setState(next = {}) {
    this.state = {
      frozen: Boolean(next.frozen),
      isUser: Boolean(next.isUser),
      casting: Boolean(next.casting),
      castProgress: clamp(next.castProgress ?? 0, 0, 1),
      isFail: Boolean(next.isFail),
      flow: next.flow === 'in' ? 'in' : 'out',
    };
    if (this.reducedMotion && !this.disposed) this._draw(0, 0.016);
  }

  setOrigin(cx, cy) {
    if (Number.isFinite(cx) && Number.isFinite(cy)) {
      this.origin = { cx, cy };
    } else {
      this.origin = null;
    }
  }

  resize() {
    if (this.disposed || !this.canvas) return;
    const rect = typeof this.canvas.getBoundingClientRect === 'function'
      ? this.canvas.getBoundingClientRect()
      : { width: this.canvas.clientWidth || 360, height: this.canvas.clientHeight || 176 };
    const dpr = typeof window !== 'undefined' && Number(window.devicePixelRatio) > 0 ? Math.min(2, Number(window.devicePixelRatio)) : 1;
    const nextW = Math.max(180, Math.floor(rect.width || this.canvas.clientWidth || 360));
    const nextH = Math.max(120, Math.floor(rect.height || this.canvas.clientHeight || 176));
    if (nextW === this.w && nextH === this.h && this.canvas.width === Math.floor(nextW * dpr) && this.canvas.height === Math.floor(nextH * dpr)) return;
    this.w = nextW;
    this.h = nextH;
    this.canvas.width = Math.floor(this.w * dpr);
    this.canvas.height = Math.floor(this.h * dpr);
    if (this.ctx) this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  _loop(now) {
    if (this.disposed) return;
    const ts = Number(now) || 0;
    const dt = this.lastFrame ? Math.min(0.05, Math.max(0.008, (ts - this.lastFrame) / 1000)) : 0.016;
    this.lastFrame = ts;
    this._draw(ts / 1000, dt);
    if (typeof requestAnimationFrame === 'function') this.raf = requestAnimationFrame(this._loop);
  }

  _draw(t, dt) {
    const ctx = this.ctx;
    if (!ctx) return;
    const w = this.w;
    const h = this.h;
    const st = this.state;
    const cx = this.origin ? clamp(this.origin.cx, 28, w - 28) : (w > 260 ? Math.min(112, w * 0.28) : w * 0.5);
    const cy = this.origin ? clamp(this.origin.cy, 24, h - 24) : h * 0.52;

    const speed = st.frozen && !st.casting
      ? 0.04
      : st.casting
        ? 0.72 + st.castProgress * 1.45
        : 0.22 + this.intensity * 0.35;
    const dir = st.isUser || st.flow === 'in' ? -1 : 1;
    this.ringPhase = (this.ringPhase + dt * speed * dir + 100) % 1;

    if (this.preset === 'rings') {
      const band = h > 240 ? 18 : 14;
      const pair = band * 2;
      const ringCol = st.isFail && !st.casting
        ? '#f43f5e'
        : st.frozen && !st.casting
          ? '#7ecdf8'
          : st.isUser
            ? '#e64676'
            : this.colors.accent;
      const bgCol = st.isFail && !st.casting
        ? '#fff1f2'
        : st.frozen && !st.casting
          ? '#f2faff'
          : st.isUser
            ? '#ffe8f0'
            : this.colors.accent2;
      ctx.fillStyle = bgCol;
      ctx.fillRect(0, 0, w, h);
      const maxR = Math.hypot(Math.max(cx, w - cx), Math.max(cy, h - cy)) + pair * 2;
      const off = this.ringPhase * pair;
      ctx.lineWidth = band;
      ctx.strokeStyle = ringCol;
      for (let r = off - pair; r <= maxR; r += pair) {
        if (r + band * 0.5 <= 0) continue;
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(0.5, r), 0, Math.PI * 2);
        ctx.stroke();
      }
      const glowAmt = st.casting ? 0.18 + st.castProgress * 0.32 : 0.08 + this.intensity * 0.14;
      const gr = ctx.createRadialGradient(cx, cy, 8, cx, cy, Math.max(w, h) * 0.72);
      gr.addColorStop(0, `rgba(255,255,255,${glowAmt.toFixed(3)})`);
      gr.addColorStop(0.55, st.isFail ? 'rgba(223,56,90,0.18)' : 'rgba(255,131,188,0.18)');
      gr.addColorStop(1, 'rgba(255,131,188,0)');
      ctx.fillStyle = gr;
      ctx.fillRect(0, 0, w, h);
      return;
    }

    if (this.preset === 'mirror') {
      ctx.fillStyle = st.isUser ? '#f9ecea' : '#f4ecdb';
      ctx.fillRect(0, 0, w, h);
      const baseR = Math.max(w, h) * 0.85;
      const gr = ctx.createRadialGradient(cx, cy, 10, cx, cy, baseR);
      gr.addColorStop(0, 'rgba(255,252,244,0.92)');
      gr.addColorStop(0.55, 'rgba(46,125,107,0.12)');
      gr.addColorStop(1, 'rgba(184,59,50,0.08)');
      ctx.fillStyle = gr;
      ctx.fillRect(0, 0, w, h);
      ctx.save();
      ctx.translate(cx, cy);
      const ringCol = st.isFail ? '#b83b32' : st.frozen ? '#3b8ea5' : '#2e7d6b';
      for (let i = 0; i < 4; i += 1) {
        const r = 34 + i * 26 + Math.sin(t * 1.4 + i) * 3;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.strokeStyle = i === 1 ? '#b83b32' : ringCol;
        ctx.globalAlpha = 0.22 + (3 - i) * 0.08;
        ctx.lineWidth = i === 0 ? 2.5 : 1.5;
        ctx.setLineDash(i % 2 === 1 ? [8, 6] : []);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.rotate(t * (st.casting ? 1.2 : 0.25) * dir);
      for (let k = 0; k < 8; k += 1) {
        const a = (k / 8) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * 48, Math.sin(a) * 48);
        ctx.lineTo(Math.cos(a) * (w * 0.55), Math.sin(a) * (w * 0.55));
        ctx.strokeStyle = k % 2 === 0 ? ringCol : '#b83b32';
        ctx.globalAlpha = 0.14;
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
      ctx.restore();
      return;
    }

    if (this.preset === 'pendulum') {
      ctx.fillStyle = st.isUser ? '#f9ece6' : '#f7eedc';
      ctx.fillRect(0, 0, w, h);
      const gr = ctx.createRadialGradient(cx, cy, 8, cx, cy, Math.max(w, h) * 0.78);
      gr.addColorStop(0, 'rgba(255,253,245,0.92)');
      gr.addColorStop(0.6, 'rgba(186,134,80,0.16)');
      gr.addColorStop(1, 'rgba(94,129,159,0.12)');
      ctx.fillStyle = gr;
      ctx.fillRect(0, 0, w, h);
      ctx.save();
      for (let i = 0; i < 4; i += 1) {
        const r = 42 + i * 28;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.strokeStyle = i % 2 === 0 ? '#ba8650' : '#5e819f';
        ctx.globalAlpha = 0.24;
        ctx.lineWidth = i === 0 ? 2 : 1.2;
        ctx.setLineDash(i === 1 ? [3, 6] : []);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      const px = w > 240 ? w * 0.78 : w * 0.5;
      const angle = Math.sin(t * (st.casting ? 2.6 : 1.35)) * 0.42;
      const len = h * 0.62;
      const bx = px + Math.sin(angle) * len;
      const by = 8 + Math.cos(angle) * len;
      ctx.beginPath();
      ctx.moveTo(px, 8);
      ctx.lineTo(bx, by);
      ctx.strokeStyle = '#a8733b';
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(bx, by, 13, 0, Math.PI * 2);
      ctx.fillStyle = '#fcf8ef';
      ctx.globalAlpha = 0.92;
      ctx.fill();
      ctx.strokeStyle = '#ba8650';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.restore();
      return;
    }

    // matrix: deep-sea turquoise holographic retinal scanner
    ctx.fillStyle = '#071a33';
    ctx.fillRect(0, 0, w, h);
    const gr = ctx.createRadialGradient(cx, cy, 10, cx, cy, Math.max(w, h) * 0.8);
    gr.addColorStop(0, 'rgba(76,226,218,0.22)');
    gr.addColorStop(0.55, 'rgba(10,186,181,0.08)');
    gr.addColorStop(1, 'rgba(7,26,51,0)');
    ctx.fillStyle = gr;
    ctx.fillRect(0, 0, w, h);
    ctx.save();
    ctx.strokeStyle = 'rgba(76,226,218,0.12)';
    ctx.lineWidth = 1;
    for (let x = 0; x < w; x += 24) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    }
    for (let y = 0; y < h; y += 24) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }
    const scanCol = st.isFail ? '#fb7185' : st.isUser ? '#f472b6' : '#0abab5';
    for (let i = 0; i < 4; i += 1) {
      const r = 34 + i * 26 + ((this.ringPhase * 26) % 26);
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.strokeStyle = i % 2 === 0 ? scanCol : '#4ce2da';
      ctx.globalAlpha = 0.36 - i * 0.06;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
    const sweep = t * (st.casting ? 2.4 : 0.9) * dir;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, Math.max(w, h) * 0.65, sweep, sweep + 0.55);
    ctx.closePath();
    ctx.fillStyle = st.isFail ? 'rgba(251,113,133,0.16)' : 'rgba(76,226,218,0.14)';
    ctx.fill();
    ctx.restore();
  }

  dispose() {
    this.disposed = true;
    if (this.raf !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.raf);
    }
    this.raf = null;
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
    if (typeof window !== 'undefined') window.removeEventListener('resize', this._onResize);
    this.ctx = null;
  }
}
