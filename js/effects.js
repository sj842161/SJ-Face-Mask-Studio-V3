/**
 * Advanced Canvas Effects Pipeline
 * Blue Neon Glow, Neon Pulse, Cyberpunk, RGB Split, Digital Glitch,
 * Futuristic Lighting, Background Blur (face-oval cutout), Color Filters & CRT Scanlines.
 */

import { APP_CONFIG } from '../config.js?v=3.5';
import { traceFaceOvalPath } from './face-tracking.js?v=3.5';

export const COLOR_FILTERS = [
  { id: 'none', name: 'Original', swatch: 'linear-gradient(135deg,#2a3547,#121822)', css: '' },
  { id: 'cyber-noir', name: 'Cyber Noir', swatch: 'linear-gradient(135deg,#091e33,#00a6ff)', css: 'contrast(1.22) saturate(1.15) brightness(0.92)' },
  { id: 'electric-blue', name: 'Electric Blue', swatch: 'linear-gradient(135deg,#0044ff,#00f2ff)', css: 'contrast(1.18) saturate(1.35) hue-rotate(8deg)' },
  { id: 'matrix-slate', name: 'Matrix Slate', swatch: 'linear-gradient(135deg,#0a2b2e,#00e6a8)', css: 'contrast(1.15) saturate(1.2) hue-rotate(-25deg)' },
  { id: 'synth-chrome', name: 'Synth Chrome', swatch: 'linear-gradient(135deg,#1d2d44,#89c2ff)', css: 'contrast(1.28) saturate(0.7) brightness(1.06)' },
  { id: 'warm-amber', name: 'Warm Amber', swatch: 'linear-gradient(135deg,#3d220a,#ff9d00)', css: 'sepia(0.38) contrast(1.12) saturate(1.28)' },
  { id: 'mono-pro', name: 'Mono Pro', swatch: 'linear-gradient(135deg,#141414,#b9c2cf)', css: 'grayscale(1) contrast(1.26)' },
];

export const EFFECT_DEFINITIONS = [
  { key: 'blueNeonGlow', label: 'Blue Neon Glow', desc: 'Adds electric-blue atmospheric bloom pass' },
  { key: 'cyberpunk', label: 'Cyberpunk Effect', desc: 'High-contrast cyan/blue shadow & highlight grading' },
  { key: 'rgbSplit', label: 'RGB Effect', desc: 'Chromatic aberration horizontal channel offset' },
  { key: 'digitalGlitch', label: 'Digital Glitch', desc: 'Periodic horizontal slice jitter & neon flash bars' },
  { key: 'futuristicLight', label: 'Futuristic Lighting', desc: 'Directional electric-blue rim light & vignette' },
  { key: 'backgroundBlur', label: 'Background Blur', desc: 'Softens background while keeping detected faces crisp' },
];

export class EffectsEngine {
  constructor() {
    this.state = structuredClone(APP_CONFIG.defaultEffects);
    this.scratchCanvas = document.createElement('canvas');
    this.scratchCtx = this.scratchCanvas.getContext('2d');
    this.blurCanvas = document.createElement('canvas');
    this.blurCtx = this.blurCanvas.getContext('2d');
    this.glitchSeed = 0;
  }

  getState() {
    return this.state;
  }

  setState(next) {
    this.state = {
      ...this.state,
      ...next,
    };
  }

  applyPreset(presetId) {
    const preset = APP_CONFIG.fxPresets.find((p) => p.id === presetId);
    if (!preset) return this.state;
    this.state = structuredClone(preset.state);
    return this.state;
  }

  toggleEffect(key, enabled) {
    if (!this.state[key]) return;
    this.state[key].enabled = Boolean(enabled);
  }

  setEffectIntensity(key, intensity) {
    if (!this.state[key]) return;
    this.state[key].intensity = Math.max(0, Math.min(100, Number(intensity) || 0));
  }

  reset() {
    this.state = structuredClone(APP_CONFIG.defaultEffects);
    return this.state;
  }

  _ensureSize(canvas, w, h) {
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  }

  applyBackgroundBlurIfActive(ctx, sourceDrawFn, w, h, faces) {
    const fx = this.state.backgroundBlur;
    if (!fx?.enabled || fx.intensity <= 0) {
      sourceDrawFn(ctx);
      return;
    }

    const blurPx = Math.max(2, (fx.intensity / 100) * 18);
    this._ensureSize(this.blurCanvas, w, h);
    const bctx = this.blurCtx;
    bctx.clearRect(0, 0, w, h);
    bctx.filter = 'none';
    sourceDrawFn(bctx);

    ctx.save();
    ctx.filter = `blur(${blurPx.toFixed(1)}px)`;
    ctx.drawImage(this.blurCanvas, -blurPx, -blurPx, w + blurPx * 2, h + blurPx * 2);
    ctx.restore();

    ctx.save();
    let clipped = false;
    if (faces?.length) {
      for (const face of faces) {
        if (traceFaceOvalPath(ctx, face, 1.48)) {
          clipped = true;
          ctx.save();
          ctx.clip();
          ctx.drawImage(this.blurCanvas, 0, 0, w, h);
          ctx.restore();
        }
      }
    }
    if (!clipped) {
      ctx.beginPath();
      ctx.ellipse(w * 0.5, h * 0.48, w * 0.24, h * 0.38, 0, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(this.blurCanvas, 0, 0, w, h);
    }
    ctx.restore();
  }

  applyPostEffects(ctx, w, h, timestampMs = performance.now()) {
    const s = this.state;
    const anyActive =
      s.colorFilter !== 'none' ||
      s.blueNeonGlow?.enabled ||
      s.cyberpunk?.enabled ||
      s.rgbSplit?.enabled ||
      s.digitalGlitch?.enabled ||
      s.futuristicLight?.enabled ||
      s.scanlines ||
      s.neonPulse;

    if (!anyActive || w <= 0 || h <= 0) return;

    const pulseMod = s.neonPulse ? 0.72 + 0.28 * Math.sin(timestampMs / 360) : 1;

    // 1. Color Filter grading
    if (s.colorFilter && s.colorFilter !== 'none') {
      const def = COLOR_FILTERS.find((f) => f.id === s.colorFilter);
      if (def?.css && (s.filterIntensity ?? 75) > 0) {
        const strength = Math.max(0, Math.min(1, (s.filterIntensity ?? 75) / 100));
        this._ensureSize(this.scratchCanvas, w, h);
        this.scratchCtx.clearRect(0, 0, w, h);
        this.scratchCtx.drawImage(ctx.canvas, 0, 0, w, h);

        ctx.save();
        ctx.globalAlpha = strength;
        ctx.filter = def.css;
        ctx.drawImage(this.scratchCanvas, 0, 0, w, h);
        ctx.restore();
      }
    }

    // 2. Cyberpunk dual-tone grading
    if (s.cyberpunk?.enabled) {
      const amt = ((s.cyberpunk.intensity ?? 55) / 100) * pulseMod;
      ctx.save();
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, `rgba(0, 212, 255, ${(0.28 * amt).toFixed(3)})`);
      grad.addColorStop(0.55, 'rgba(0, 30, 90, 0.08)');
      grad.addColorStop(1, `rgba(0, 88, 255, ${(0.3 * amt).toFixed(3)})`);
      ctx.globalCompositeOperation = 'screen';
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      ctx.globalCompositeOperation = 'overlay';
      ctx.fillStyle = `rgba(0, 25, 45, ${(0.22 * amt).toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }

    // 3. Blue Neon Glow bloom pass (or animated neonPulse even if base glow off)
    if (s.blueNeonGlow?.enabled || s.neonPulse) {
      const baseAmt = s.blueNeonGlow?.enabled ? (s.blueNeonGlow.intensity ?? 45) / 100 : 0.3;
      const amt = baseAmt * pulseMod;
      this._ensureSize(this.scratchCanvas, w, h);
      this.scratchCtx.clearRect(0, 0, w, h);
      this.scratchCtx.drawImage(ctx.canvas, 0, 0, w, h);

      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = 0.22 + amt * 0.45;
      ctx.filter = `blur(${(6 + amt * 16).toFixed(1)}px) brightness(1.22)`;
      ctx.drawImage(this.scratchCanvas, 0, 0, w, h);

      ctx.filter = 'none';
      ctx.globalAlpha = amt * 0.24;
      const halo = ctx.createRadialGradient(w * 0.5, h * 0.5, Math.min(w, h) * 0.2, w * 0.5, h * 0.5, Math.max(w, h) * 0.72);
      halo.addColorStop(0, 'rgba(0, 229, 255, 0)');
      halo.addColorStop(1, 'rgba(0, 180, 255, 0.92)');
      ctx.fillStyle = halo;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }

    // 4. RGB Chromatic Split
    if (s.rgbSplit?.enabled) {
      const shift = Math.max(2, ((s.rgbSplit.intensity ?? 35) / 100) * 18);
      this._ensureSize(this.scratchCanvas, w, h);
      this.scratchCtx.clearRect(0, 0, w, h);
      this.scratchCtx.drawImage(ctx.canvas, 0, 0, w, h);

      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = 0.28;
      ctx.drawImage(this.scratchCanvas, -shift, 0, w, h);
      ctx.globalAlpha = 0.22;
      ctx.filter = 'hue-rotate(180deg)';
      ctx.drawImage(this.scratchCanvas, shift, 0, w, h);
      ctx.restore();
    }

    // 5. Digital Glitch horizontal slice displacement
    if (s.digitalGlitch?.enabled) {
      const amt = (s.digitalGlitch.intensity ?? 30) / 100;
      const tick = Math.floor(timestampMs / 85);
      if (tick !== this.glitchSeed) this.glitchSeed = tick;
      this._ensureSize(this.scratchCanvas, w, h);
      this.scratchCtx.clearRect(0, 0, w, h);
      this.scratchCtx.drawImage(ctx.canvas, 0, 0, w, h);

      const slices = Math.max(2, Math.round(amt * 8));
      ctx.save();
      for (let i = 0; i < slices; i++) {
        const hash = Math.sin((this.glitchSeed + 1) * (i + 1) * 78.233) * 43758.5453;
        const r = hash - Math.floor(hash);
        if (r < 0.35) continue;
        const sy = Math.floor(r * h);
        const sh = Math.max(4, Math.floor(4 + r * (28 * amt + 8)));
        const dx = (r - 0.5) * 48 * amt;
        ctx.drawImage(this.scratchCanvas, 0, sy, w, sh, dx, sy, w, sh);
        if (r > 0.78) {
          ctx.fillStyle = `rgba(0, 229, 255, ${(0.18 * amt).toFixed(3)})`;
          ctx.fillRect(0, sy, w, Math.max(2, sh * 0.25));
        }
      }
      ctx.restore();
    }

    // 6. Futuristic Rim Lighting & Vignette
    if (s.futuristicLight?.enabled) {
      const amt = ((s.futuristicLight.intensity ?? 45) / 100) * pulseMod;
      ctx.save();
      const keyLeft = ctx.createRadialGradient(w * 0.08, h * 0.32, 0, w * 0.08, h * 0.32, w * 0.58);
      keyLeft.addColorStop(0, `rgba(0, 240, 255, ${(0.34 * amt).toFixed(3)})`);
      keyLeft.addColorStop(1, 'rgba(0, 240, 255, 0)');
      ctx.globalCompositeOperation = 'screen';
      ctx.fillStyle = keyLeft;
      ctx.fillRect(0, 0, w, h);

      const keyRight = ctx.createRadialGradient(w * 0.94, h * 0.22, 0, w * 0.94, h * 0.22, w * 0.54);
      keyRight.addColorStop(0, `rgba(0, 102, 255, ${(0.38 * amt).toFixed(3)})`);
      keyRight.addColorStop(1, 'rgba(0, 102, 255, 0)');
      ctx.fillStyle = keyRight;
      ctx.fillRect(0, 0, w, h);

      ctx.globalCompositeOperation = 'source-over';
      const vig = ctx.createRadialGradient(w * 0.5, h * 0.5, Math.min(w, h) * 0.32, w * 0.5, h * 0.5, Math.max(w, h) * 0.72);
      vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
      vig.addColorStop(1, `rgba(2, 6, 14, ${(0.62 * amt).toFixed(3)})`);
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }

    // 7. CRT Scanlines
    if (s.scanlines) {
      ctx.save();
      ctx.fillStyle = 'rgba(0, 12, 24, 0.22)';
      for (let y = 0; y < h; y += 4) {
        ctx.fillRect(0, y, w, 1.5);
      }
      ctx.restore();
    }
  }
}
