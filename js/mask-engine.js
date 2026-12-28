/**
 * Mask Engine & IndexedDB Custom Mask Store
 * Renders built-in SVG masks & user-uploaded transparent PNG/WebP/SVG masks
 * aligned accurately to real MediaPipe facial landmarks.
 * Supports per-mask saved calibration, blend modes, and transparent PNG mask export.
 */

import { APP_CONFIG } from '../config.js';

export class MaskEngine {
  constructor() {
    this.builtInMasks = APP_CONFIG.builtInMasks.map((m) => ({ ...m, isCustom: false }));
    this.customMasks = [];
    this.imageCache = new Map(); // id -> HTMLImageElement
    this.tintCanvas = document.createElement('canvas');
    this.tintCtx = this.tintCanvas.getContext('2d');
    this.activeMaskId = this.builtInMasks[0]?.id ?? null;
    this.params = { ...APP_CONFIG.defaultMaskParams };
    this.perMaskParams = this._loadPerMaskParams();
    this.rememberPerMask = true;
    this.db = null;
  }

  _loadPerMaskParams() {
    try {
      const raw = localStorage.getItem(APP_CONFIG.storage.perMaskParamsKey);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  _savePerMaskParams() {
    if (!this.rememberPerMask || !this.activeMaskId) return;
    try {
      this.perMaskParams[this.activeMaskId] = { ...this.params };
      localStorage.setItem(APP_CONFIG.storage.perMaskParamsKey, JSON.stringify(this.perMaskParams));
    } catch {
      // Ignore quota errors
    }
  }

  async init() {
    await this._openDB();
    await this.loadCustomMasks();
    await Promise.allSettled(this.builtInMasks.map((m) => this._loadImage(m)));
    await Promise.allSettled(this.customMasks.map((m) => this._loadImage(m)));
    return this.getAllMasks();
  }

  _openDB() {
    return new Promise((resolve) => {
      if (!('indexedDB' in window)) {
        resolve(null);
        return;
      }
      const req = indexedDB.open(APP_CONFIG.storage.dbName, APP_CONFIG.storage.dbVersion);
      req.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(APP_CONFIG.storage.customMasksStore)) {
          db.createObjectStore(APP_CONFIG.storage.customMasksStore, { keyPath: 'id' });
        }
      };
      req.onsuccess = (event) => {
        this.db = event.target.result;
        resolve(this.db);
      };
      req.onerror = () => {
        console.warn('[MaskEngine] IndexedDB unavailable; custom masks will stay in session memory.');
        resolve(null);
      };
    });
  }

  async loadCustomMasks() {
    if (!this.db) return this.customMasks;
    return new Promise((resolve) => {
      try {
        const tx = this.db.transaction(APP_CONFIG.storage.customMasksStore, 'readonly');
        const store = tx.objectStore(APP_CONFIG.storage.customMasksStore);
        const req = store.getAll();
        req.onsuccess = () => {
          this.customMasks = (req.result || []).map((item) => ({
            ...item,
            category: 'Custom',
            isCustom: true,
          }));
          resolve(this.customMasks);
        };
        req.onerror = () => resolve(this.customMasks);
      } catch {
        resolve(this.customMasks);
      }
    });
  }

  _loadImage(mask) {
    if (!mask?.src) return Promise.resolve(null);
    return new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        this.imageCache.set(mask.id, img);
        resolve(img);
      };
      img.onerror = () => {
        console.warn(`[MaskEngine] Failed to load mask image: ${mask.name}`);
        resolve(null);
      };
      img.src = mask.src;
    });
  }

  getAllMasks() {
    return [...this.builtInMasks, ...this.customMasks];
  }

  getMaskById(id) {
    if (!id) return null;
    return this.getAllMasks().find((m) => m.id === id) || null;
  }

  getActiveMask() {
    return this.getMaskById(this.activeMaskId);
  }

  setActiveMask(id) {
    this.activeMaskId = id || null;
    const mask = this.getActiveMask();
    if (mask) {
      if (this.rememberPerMask && this.perMaskParams[mask.id]) {
        this.params = { ...APP_CONFIG.defaultMaskParams, ...this.perMaskParams[mask.id] };
      }
      if (mask.src && !this.imageCache.has(mask.id)) {
        this._loadImage(mask);
      }
    }
    return mask;
  }

  setParams(partial) {
    this.params = { ...this.params, ...partial };
    this._savePerMaskParams();
  }

  resetParams() {
    this.params = { ...APP_CONFIG.defaultMaskParams };
    this._savePerMaskParams();
    return { ...this.params };
  }

  validateMaskFile(file) {
    if (!file) return { ok: false, error: 'No file selected.' };
    const extOk = /\.(png|webp|svg)$/i.test(file.name);
    if (!APP_CONFIG.limits.allowedMaskTypes.includes(file.type) && !extOk) {
      return { ok: false, error: 'Invalid format. Please upload a transparent PNG, WebP, or SVG mask.' };
    }
    if (file.size > APP_CONFIG.limits.maxMaskFileBytes) {
      return { ok: false, error: 'Mask file exceeds the 10 MB limit.' };
    }
    return { ok: true };
  }

  async readFileAsDataURL(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Could not read image file.'));
      reader.readAsDataURL(file);
    });
  }

  async saveCustomMask({ name, dataUrl }) {
    const cleanName = String(name || 'Custom Mask').trim().slice(0, 40) || 'Custom Mask';
    const mask = {
      id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: cleanName,
      category: 'Custom',
      src: dataUrl,
      description: 'User imported transparent mask stored locally in IndexedDB.',
      recommendedGlow: 10,
      scaleFactor: 1.22,
      yOffsetFactor: -0.04,
      isCustom: true,
      createdAt: Date.now(),
    };

    const img = await this._loadImage(mask);
    if (!img) {
      throw new Error('Image could not be decoded. Please upload a valid PNG, WebP, or SVG.');
    }

    if (this.db) {
      await new Promise((resolve, reject) => {
        const tx = this.db.transaction(APP_CONFIG.storage.customMasksStore, 'readwrite');
        tx.objectStore(APP_CONFIG.storage.customMasksStore).put(mask);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('Failed to store custom mask in IndexedDB.'));
      });
    }

    this.customMasks.push(mask);
    this.activeMaskId = mask.id;
    return mask;
  }

  async deleteCustomMask(id) {
    const idx = this.customMasks.findIndex((m) => m.id === id);
    if (idx === -1) return false;

    if (this.db) {
      await new Promise((resolve) => {
        const tx = this.db.transaction(APP_CONFIG.storage.customMasksStore, 'readwrite');
        tx.objectStore(APP_CONFIG.storage.customMasksStore).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    }

    this.customMasks.splice(idx, 1);
    this.imageCache.delete(id);
    delete this.perMaskParams[id];
    try { localStorage.setItem(APP_CONFIG.storage.perMaskParamsKey, JSON.stringify(this.perMaskParams)); } catch { /* ignore */ }
    if (this.activeMaskId === id) {
      this.activeMaskId = this.builtInMasks[0]?.id ?? null;
    }
    return true;
  }

  async clearAllCustomMasks() {
    if (this.db) {
      await new Promise((resolve) => {
        const tx = this.db.transaction(APP_CONFIG.storage.customMasksStore, 'readwrite');
        tx.objectStore(APP_CONFIG.storage.customMasksStore).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    }
    for (const m of this.customMasks) {
      this.imageCache.delete(m.id);
      delete this.perMaskParams[m.id];
    }
    try { localStorage.setItem(APP_CONFIG.storage.perMaskParamsKey, JSON.stringify(this.perMaskParams)); } catch { /* ignore */ }
    this.customMasks = [];
    if (this.activeMaskId?.startsWith('custom-')) {
      this.activeMaskId = this.builtInMasks[0]?.id ?? null;
    }
  }

  _getPreparedSource(img, w, h, tintColor, tintStrength) {
    if (!tintStrength || tintStrength <= 0) return img;
    const tw = Math.max(32, Math.min(512, Math.round(w)));
    const th = Math.max(32, Math.min(512, Math.round(h)));
    if (this.tintCanvas.width !== tw || this.tintCanvas.height !== th) {
      this.tintCanvas.width = tw;
      this.tintCanvas.height = th;
    }
    const tctx = this.tintCtx;
    tctx.clearRect(0, 0, tw, th);
    tctx.globalCompositeOperation = 'source-over';
    tctx.globalAlpha = 1;
    tctx.drawImage(img, 0, 0, tw, th);

    tctx.globalCompositeOperation = 'source-atop';
    tctx.globalAlpha = Math.max(0, Math.min(1, tintStrength / 100));
    tctx.fillStyle = tintColor || '#00e5ff';
    tctx.fillRect(0, 0, tw, th);
    tctx.globalAlpha = 1;
    tctx.globalCompositeOperation = 'source-over';
    return this.tintCanvas;
  }

  drawMaskOnFace(ctx, face, overrides = {}) {
    const mask = this.getActiveMask();
    if (!mask) return false;
    const img = this.imageCache.get(mask.id);
    if (!img || !img.naturalWidth || !img.naturalHeight) return false;

    const p = { ...this.params, ...overrides };
    const aspect = img.naturalHeight / img.naturalWidth;

    const baseWidth = face.width * (mask.scaleFactor || 1.22) * p.size;
    const drawW = Math.max(16, baseWidth);
    const drawH = drawW * aspect;

    const yawFactor = p.perspective3D ? Math.max(0.55, Math.cos(face.yaw * 0.72)) : 1;
    const yawShiftX = p.perspective3D ? Math.sin(face.yaw) * face.width * 0.08 : 0;
    const pitchShiftY = p.perspective3D ? Math.sin(face.pitch) * face.height * 0.05 : 0;

    const offsetX = (Number(p.offsetX) || 0) + (Number(p.horizontalAlign) || 0) + yawShiftX;
    const offsetY = (Number(p.offsetY) || 0) + face.height * (mask.yOffsetFactor || -0.05) + pitchShiftY;
    const rotation = face.roll + ((Number(p.rotation) || 0) * Math.PI) / 180;

    const source = this._getPreparedSource(img, drawW, drawH, p.tintColor, Number(p.tintStrength) || 0);

    ctx.save();
    ctx.translate(face.cx + offsetX, face.cy + offsetY);
    ctx.rotate(rotation);
    ctx.scale((p.flipX ? -1 : 1) * yawFactor, 1);

    ctx.globalAlpha = Math.max(0, Math.min(1, (Number(p.opacity) ?? 100) / 100));
    ctx.globalCompositeOperation = p.blendMode || 'source-over';

    const brightness = Math.max(20, Math.min(250, Number(p.brightness) ?? 100));
    ctx.filter = brightness !== 100 ? `brightness(${brightness}%)` : 'none';

    const glow = Number(p.ledGlow) || 0;
    if (glow > 0) {
      ctx.shadowColor = p.tintColor || '#00d9ff';
      ctx.shadowBlur = glow * 1.4;
    } else {
      ctx.shadowBlur = 0;
    }

    ctx.drawImage(source, -drawW / 2, -drawH / 2, drawW, drawH);

    // Real-time MediaPipe blendshape reactivity: eye blinking & lip-sync directly on the mask
    if (p.expressionSync !== false && face.blendshapes) {
      this._drawExpressionOverlay(ctx, drawW, drawH, face.blendshapes, p.tintColor || '#00e5ff', p.ledGlow, p.flipX);
    }

    ctx.restore();
    return true;
  }

  /**
   * Draw reactive eyelid blink shutters/neon slits and lip-sync vocal aperture
   * using real MediaPipe blendshape scores inside mask-local coordinates.
   */
  _drawExpressionOverlay(ctx, drawW, drawH, bs, accentColor, ledGlow = 14, flipX = false) {
    // When mask canvas scaleX is flipped (-1), flip L/R blink scores back so screen left stays left
    const blinkL = Math.max(0, Math.min(1, flipX ? bs.eyeBlinkRight : bs.eyeBlinkLeft));
    const blinkR = Math.max(0, Math.min(1, flipX ? bs.eyeBlinkLeft : bs.eyeBlinkRight));
    const squintL = Math.max(0, Math.min(1, flipX ? bs.eyeSquintRight : bs.eyeSquintLeft));
    const squintR = Math.max(0, Math.min(1, flipX ? bs.eyeSquintLeft : bs.eyeSquintRight));
    const lipOpen = Math.max(0, Math.min(1, bs.lipOpen ?? bs.jawOpen ?? 0));
    const funnel = Math.max(0, Math.min(1, bs.mouthFunnel ?? 0));
    const pucker = Math.max(0, Math.min(1, bs.mouthPucker ?? 0));
    const smile = Math.max(0, Math.min(1, bs.mouthSmile ?? 0));

    ctx.save();
    ctx.filter = 'none';
    ctx.globalCompositeOperation = 'source-over';

    // 1. Eye Blink Shutters + Neon Visor Slits (Left & Right independently)
    const eyeY = -drawH * 0.102;
    const eyeOffX = drawW * 0.165;
    const eyeW = drawW * 0.21;
    const eyeH = drawH * 0.088;

    const renderEyeBlink = (cx, blink, squint) => {
      const closure = Math.max(blink, squint * 0.38);
      if (closure < 0.12) return;

      const lidH = eyeH * Math.min(1, closure * 1.15);
      // Dark obsidian upper/lower eyelids closing over mask eye socket
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(cx - eyeW / 2, eyeY - eyeH / 2, eyeW, eyeH, eyeH * 0.42);
      ctx.clip();

      ctx.shadowBlur = 0;
      ctx.fillStyle = 'rgba(5, 8, 14, 0.94)';
      ctx.fillRect(cx - eyeW / 2, eyeY - eyeH / 2, eyeW, lidH * 0.62);
      ctx.fillRect(cx - eyeW / 2, eyeY + eyeH / 2 - lidH * 0.48, eyeW, lidH * 0.48);

      // Glowing compressed neon slit line tracking eyelid closure
      const slitGap = Math.max(2, eyeH * (1 - Math.min(0.96, closure)) * 0.8);
      ctx.shadowColor = accentColor;
      ctx.shadowBlur = Math.max(6, (Number(ledGlow) || 14) * (0.65 + closure * 0.55));
      ctx.strokeStyle = accentColor;
      ctx.lineWidth = Math.max(2, drawH * (0.006 + closure * 0.005));
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx - eyeW * 0.38, eyeY);
      ctx.quadraticCurveTo(cx, eyeY + (closure > 0.72 ? slitGap * 0.3 : 0), cx + eyeW * 0.38, eyeY);
      ctx.stroke();
      ctx.restore();
    };

    renderEyeBlink(-eyeOffX, blinkL, squintL);
    renderEyeBlink(eyeOffX, blinkR, squintR);

    // 2. Lip-Sync / Speaking Mouth Aperture & Reactive Vocal Equalizer
    if (lipOpen > 0.05 || funnel > 0.18 || pucker > 0.18 || smile > 0.2) {
      const mouthY = drawH * 0.23;
      const roundFactor = Math.max(pucker, funnel);
      const mouthW = drawW * (0.25 + smile * 0.08 - roundFactor * 0.085);
      const mouthH = Math.max(
        drawH * 0.022,
        drawH * (0.018 + lipOpen * 0.105 + roundFactor * 0.028)
      );
      const cornerLift = smile * drawH * 0.024;

      // Dark contoured vocal aperture
      ctx.save();
      ctx.shadowBlur = 0;
      ctx.fillStyle = 'rgba(4, 7, 13, 0.88)';
      ctx.strokeStyle = accentColor;
      ctx.lineWidth = Math.max(1.5, drawW * 0.0055);
      ctx.beginPath();
      ctx.moveTo(-mouthW / 2, mouthY - cornerLift);
      ctx.quadraticCurveTo(0, mouthY - mouthH * 0.62, mouthW / 2, mouthY - cornerLift);
      ctx.quadraticCurveTo(0, mouthY + mouthH * 0.72, -mouthW / 2, mouthY - cornerLift);
      ctx.closePath();
      ctx.fill();
      ctx.shadowColor = accentColor;
      ctx.shadowBlur = Math.max(6, (Number(ledGlow) || 14) * (0.5 + lipOpen * 0.75));
      ctx.stroke();

      // 7 animated voice/lip-sync equalizer bars inside aperture
      const bars = 7;
      const innerW = mouthW * 0.74;
      const gap = innerW / bars;
      const barW = Math.max(2, gap * 0.56);
      const t = performance.now() / 75;
      ctx.fillStyle = accentColor;

      for (let i = 0; i < bars; i++) {
        const distFromCenter = Math.abs(i - (bars - 1) / 2) / ((bars - 1) / 2);
        const envelope = 1 - distFromCenter * 0.52;
        const microWave = lipOpen > 0.08 ? 0.78 + 0.22 * Math.sin(t + i * 1.4) : 0.6;
        const barH = Math.max(2, mouthH * 0.72 * envelope * (0.28 + lipOpen * 0.82) * microWave);
        const bx = -innerW / 2 + i * gap + (gap - barW) / 2;
        const by = mouthY - barH / 2;
        ctx.beginPath();
        ctx.roundRect(bx, by, barW, barH, barW * 0.45);
        ctx.fill();
      }
      ctx.restore();
    }

    ctx.restore();
  }

  drawMasksOnFaces(ctx, faces) {
    if (!faces?.length || !this.activeMaskId) return 0;
    let drawn = 0;
    for (const face of faces) {
      if (this.drawMaskOnFace(ctx, face)) drawn++;
    }
    return drawn;
  }

  /**
   * Export the currently active & customized mask (tint, glow, brightness, rotation, flip)
   * as a standalone transparent PNG file.
   */
  exportCustomizedMaskPNG() {
    const mask = this.getActiveMask();
    if (!mask) return Promise.reject(new Error('No mask selected.'));
    const img = this.imageCache.get(mask.id);
    if (!img) return Promise.reject(new Error('Mask image is still loading.'));

    const c = document.createElement('canvas');
    c.width = 800;
    c.height = 960;
    const ctx = c.getContext('2d');
    this.drawMaskOnFace(ctx, {
      cx: 400,
      cy: 480,
      width: 480,
      height: 580,
      roll: 0,
      yaw: 0,
      pitch: 0,
    }, { offsetX: 0, offsetY: 0, horizontalAlign: 0, size: 1.05 });

    return new Promise((resolve, reject) => {
      c.toBlob((blob) => {
        if (!blob || !blob.size) {
          reject(new Error('Failed to export customized mask PNG.'));
          return;
        }
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${mask.id}-custom.png`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        resolve({ filename: a.download, size: blob.size });
      }, 'image/png', 1.0);
    });
  }

  renderCalibrationPreview(canvasEl) {
    if (!canvasEl) return;
    const ctx = canvasEl.getContext('2d');
    const w = canvasEl.width;
    const h = canvasEl.height;
    ctx.clearRect(0, 0, w, h);

    ctx.save();
    ctx.strokeStyle = 'rgba(0, 210, 255, 0.28)';
    ctx.fillStyle = 'rgba(10, 22, 40, 0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(w / 2, h / 2, 112, 148, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.setLineDash([4, 5]);
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.32)';
    ctx.beginPath();
    ctx.moveTo(w / 2 - 140, h / 2 - 22);
    ctx.lineTo(w / 2 + 140, h / 2 - 22);
    ctx.moveTo(w / 2, h / 2 - 170);
    ctx.lineTo(w / 2, h / 2 + 170);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    this.drawMaskOnFace(ctx, {
      cx: w / 2,
      cy: h / 2,
      width: 224,
      height: 296,
      roll: 0,
      yaw: 0,
      pitch: 0,
    });
  }
}
