/**
 * Mask Engine & IndexedDB Custom Mask Store
 * - True dual-axis automatic face fitting (width + forehead-to-chin height).
 * - Perspective-aware yaw/pitch scaling & rotation.
 * - Alpha-safe offscreen compositing (zero black edge fringes, zero transparency bugs).
 * - Clips reactive blink & lip-sync overlays strictly inside the mask alpha channel.
 * - Avoids combining CSS canvas filters with shadowBlur (prevents Android Chrome artifacts).
 */

import { APP_CONFIG } from '../config.js?v=3.5';

export class MaskEngine {
  constructor() {
    this.builtInMasks = APP_CONFIG.builtInMasks.map((m) => ({ ...m, isCustom: false }));
    this.customMasks = [];
    this.imageCache = new Map();
    this.workCanvas = document.createElement('canvas');
    this.workCtx = this.workCanvas.getContext('2d');
    this.activeMaskId = this.builtInMasks[0]?.id ?? null;
    this.visible = true;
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
      // Only set crossOrigin for external http(s) URLs; avoids edge/taint quirks on local SVGs & data URIs
      if (/^https?:\/\//i.test(mask.src) && !mask.src.startsWith(location.origin)) {
        img.crossOrigin = 'anonymous';
      }
      img.decoding = 'async';
      img.onload = () => {
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          this.imageCache.set(mask.id, img);
          resolve(img);
        } else {
          resolve(null);
        }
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

  setVisible(flag) {
    this.visible = Boolean(flag);
    return this.visible;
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

  /**
   * Prepare the mask on an isolated alpha-clean offscreen canvas:
   * - Applies color tint strictly inside mask alpha (source-atop)
   * - Applies brightness cleanly without combining filter+shadowBlur (prevents black boxes)
   * - Draws reactive eye-blink & lip-sync strictly inside mask alpha (no bleeding onto transparent edges!)
   */
  _prepareMaskCanvas(img, drawW, drawH, p, blendshapes) {
    const tw = Math.max(64, Math.min(768, Math.round(drawW)));
    const th = Math.max(64, Math.min(768, Math.round(drawH)));
    if (this.workCanvas.width !== tw || this.workCanvas.height !== th) {
      this.workCanvas.width = tw;
      this.workCanvas.height = th;
    }

    const tctx = this.workCtx;
    tctx.setTransform(1, 0, 0, 1, 0, 0);
    tctx.globalCompositeOperation = 'source-over';
    tctx.globalAlpha = 1;
    tctx.filter = 'none';
    tctx.shadowBlur = 0;
    tctx.clearRect(0, 0, tw, th);
    tctx.imageSmoothingEnabled = true;
    tctx.imageSmoothingQuality = 'high';

    const brightness = Math.max(20, Math.min(250, Number(p.brightness) ?? 100));
    if (brightness !== 100) {
      tctx.filter = `brightness(${brightness}%)`;
    }
    tctx.drawImage(img, 0, 0, tw, th);
    tctx.filter = 'none';

    const tintStrength = Number(p.tintStrength) || 0;
    if (tintStrength > 0) {
      tctx.globalCompositeOperation = 'source-atop';
      tctx.globalAlpha = Math.max(0, Math.min(1, tintStrength / 100));
      tctx.fillStyle = p.tintColor || '#00e5ff';
      tctx.fillRect(0, 0, tw, th);
      tctx.globalAlpha = 1;
    }

    // Clip expression overlays strictly to the mask's own alpha channel
    if (p.expressionSync !== false && blendshapes) {
      tctx.save();
      tctx.globalCompositeOperation = 'source-atop';
      tctx.translate(tw / 2, th / 2);
      if (p._maskStyle === 'cloth') {
        this._drawClothSpeakingCrease(tctx, tw, th, blendshapes);
      } else {
        this._drawExpressionOverlay(tctx, tw, th, blendshapes, p.tintColor || '#00e5ff', p.ledGlow, p.flipX);
      }
      tctx.restore();
    }

    tctx.globalCompositeOperation = 'source-over';
    tctx.globalAlpha = 1;
    return this.workCanvas;
  }

  _drawExpressionOverlay(ctx, drawW, drawH, bs, accentColor, ledGlow = 14, flipX = false) {
    const blinkL = Math.max(0, Math.min(1, flipX ? bs.eyeBlinkRight : bs.eyeBlinkLeft));
    const blinkR = Math.max(0, Math.min(1, flipX ? bs.eyeBlinkLeft : bs.eyeBlinkRight));
    const squintL = Math.max(0, Math.min(1, flipX ? bs.eyeSquintRight : bs.eyeSquintLeft));
    const squintR = Math.max(0, Math.min(1, flipX ? bs.eyeSquintLeft : bs.eyeSquintRight));
    const lipOpen = Math.max(0, Math.min(1, bs.lipOpen ?? bs.jawOpen ?? 0));
    const funnel = Math.max(0, Math.min(1, bs.mouthFunnel ?? 0));
    const pucker = Math.max(0, Math.min(1, bs.mouthPucker ?? 0));
    const smile = Math.max(0, Math.min(1, bs.mouthSmile ?? 0));

    // 1. Eye Blink Shutters + Neon Visor Slits
    const eyeY = -drawH * 0.102;
    const eyeOffX = drawW * 0.165;
    const eyeW = drawW * 0.2;
    const eyeH = drawH * 0.082;

    const renderEyeBlink = (cx, blink, squint) => {
      const closure = Math.max(blink, squint * 0.35);
      if (closure < 0.16) return;

      const lidH = eyeH * Math.min(1, closure * 1.15);
      ctx.save();
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(cx - eyeW / 2, eyeY - eyeH / 2, eyeW, eyeH, eyeH * 0.44);
      } else {
        ctx.ellipse(cx, eyeY, eyeW / 2, eyeH / 2, 0, 0, Math.PI * 2);
      }
      ctx.clip();

      ctx.shadowBlur = 0;
      ctx.fillStyle = 'rgba(5, 8, 14, 0.9)';
      ctx.fillRect(cx - eyeW / 2, eyeY - eyeH / 2, eyeW, lidH * 0.6);
      ctx.fillRect(cx - eyeW / 2, eyeY + eyeH / 2 - lidH * 0.46, eyeW, lidH * 0.46);

      ctx.strokeStyle = accentColor;
      ctx.lineWidth = Math.max(2, drawH * (0.006 + closure * 0.005));
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx - eyeW * 0.36, eyeY);
      ctx.lineTo(cx + eyeW * 0.36, eyeY);
      ctx.stroke();
      ctx.restore();
    };

    renderEyeBlink(-eyeOffX, blinkL, squintL);
    renderEyeBlink(eyeOffX, blinkR, squintR);

    // 2. Lip-Sync / Speaking Vocal Aperture & Reactive Equalizer Bars
    if (lipOpen > 0.07 || funnel > 0.2 || pucker > 0.2 || smile > 0.24) {
      const mouthY = drawH * 0.23;
      const roundFactor = Math.max(pucker, funnel);
      const mouthW = drawW * (0.24 + smile * 0.075 - roundFactor * 0.08);
      const mouthH = Math.max(
        drawH * 0.022,
        drawH * (0.018 + lipOpen * 0.1 + roundFactor * 0.025)
      );
      const cornerLift = smile * drawH * 0.022;

      ctx.save();
      ctx.fillStyle = 'rgba(4, 7, 13, 0.86)';
      ctx.strokeStyle = accentColor;
      ctx.lineWidth = Math.max(1.5, drawW * 0.0055);
      ctx.beginPath();
      ctx.moveTo(-mouthW / 2, mouthY - cornerLift);
      ctx.quadraticCurveTo(0, mouthY - mouthH * 0.62, mouthW / 2, mouthY - cornerLift);
      ctx.quadraticCurveTo(0, mouthY + mouthH * 0.72, -mouthW / 2, mouthY - cornerLift);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      const bars = 7;
      const innerW = mouthW * 0.74;
      const gap = innerW / bars;
      const barW = Math.max(2, gap * 0.56);
      const t = performance.now() / 75;
      ctx.fillStyle = accentColor;

      for (let i = 0; i < bars; i++) {
        const distFromCenter = Math.abs(i - (bars - 1) / 2) / ((bars - 1) / 2);
        const envelope = 1 - distFromCenter * 0.52;
        const microWave = lipOpen > 0.08 ? 0.8 + 0.2 * Math.sin(t + i * 1.4) : 0.62;
        const barH = Math.max(2, mouthH * 0.7 * envelope * (0.28 + lipOpen * 0.82) * microWave);
        const bx = -innerW / 2 + i * gap + (gap - barW) / 2;
        const by = mouthY - barH / 2;
        ctx.beginPath();
        if (typeof ctx.roundRect === 'function') {
          ctx.roundRect(bx, by, barW, barH, barW * 0.45);
        } else {
          ctx.rect(bx, by, barW, barH);
        }
        ctx.fill();
      }
      ctx.restore();
    }
  }

  /**
   * Realistic subtle fabric movement over the mouth when speaking on a plain matte-black cloth mask.
   * Never draws glowing sci-fi bars or covers eyes.
   */
  _drawClothSpeakingCrease(ctx, drawW, drawH, bs) {
    const lipOpen = Math.max(0, Math.min(1, bs.lipOpen ?? bs.jawOpen ?? 0));
    if (lipOpen < 0.08) return;
    ctx.save();
    const my = drawH * 0.08;
    const mw = drawW * (0.26 + lipOpen * 0.08);
    const mh = drawH * (0.04 + lipOpen * 0.12);
    const grad = ctx.createRadialGradient(0, my, 2, 0, my, Math.max(mw, mh));
    grad.addColorStop(0, `rgba(48, 52, 60, ${(0.22 * lipOpen).toFixed(3)})`);
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(0, my, mw, mh, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /**
   * Automatic dual-axis mask fit onto a detected face pose.
   * - lower-face mode (matte-black Ninja cloth): spans strictly nose bridge (#6/#168) -> chin (#152), keeping eyes 100% open.
   * - full-face mode: blends cheekbone/temple width with forehead (#10) -> chin (#152) height.
   */
  computeAutoFitSize(face, mask, img, sizeMultiplier = 1.0) {
    const aspect = img.naturalHeight / img.naturalWidth;
    const scaleFactor = mask.scaleFactor || 1.22;

    if (mask.anchorMode === 'lower-face') {
      // Lower-face Ninja cloth: cover nose bridge (#6/#168) through chin (#152) without blocking eyes
      const lowerH = this._getLowerFaceSpan(face).height;
      const fitFromW = face.width * 1.14;
      const fitFromH = (lowerH * 1.16) / Math.max(0.35, aspect);
      const blendedW = fitFromW * 0.62 + fitFromH * 0.38;
      // Preserve gentle size adjustment around 1.0 without over-expanding onto eyes
      const effMult = 0.85 + (sizeMultiplier / 1.15) * 0.15 + (sizeMultiplier - 1.15) * 0.5;
      const drawW = Math.max(24, blendedW * Math.max(0.55, effMult));
      return { drawW, drawH: drawW * aspect };
    }

    const fitFromW = face.width * scaleFactor;
    const targetH = face.height * 1.16;
    const fitFromH = targetH / Math.max(0.35, aspect);
    const blendedW = fitFromW * 0.58 + fitFromH * 0.42;
    const drawW = Math.max(24, blendedW * sizeMultiplier);
    return { drawW, drawH: drawW * aspect };
  }

  _getLowerFaceSpan(face) {
    const w = face.canvasWidth;
    const h = face.canvasHeight;
    if (face.landmarks && w && h) {
      // MediaPipe landmark #6 (upper nose bridge below eyes) & #152 (chin tip)
      const bridge = face.landmarks[6] || face.landmarks[168];
      const chin = face.landmarks[152];
      if (bridge && chin) {
        const bx = bridge.x * w;
        const by = bridge.y * h;
        const cx = chin.x * w;
        const cy = chin.y * h;
        const span = Math.max(16, Math.hypot(cx - bx, cy - by));
        return {
          anchorX: (bx + cx) * 0.5,
          anchorY: (by + cy) * 0.5 + span * 0.04,
          height: span,
        };
      }
    }
    // Fallback for synthetic calibration preview
    return {
      anchorX: face.cx,
      anchorY: face.cy + face.height * 0.17,
      height: face.height * 0.56,
    };
  }

  drawMaskOnFace(ctx, face, overrides = {}) {
    if (!this.visible && !overrides.forceVisible) return false;
    const mask = this.getActiveMask();
    if (!mask) return false;
    const img = this.imageCache.get(mask.id);
    if (!img || !img.complete || !img.naturalWidth || !img.naturalHeight) return false;

    const p = { ...this.params, ...overrides, _maskStyle: mask.maskStyle || 'neon' };
    const { drawW, drawH } = this.computeAutoFitSize(face, mask, img, Number(p.size) || 1.15);

    const yaw = Number(face.yaw) || 0;
    const pitch = Number(face.pitch) || 0;
    const isLowerFace = mask.anchorMode === 'lower-face';
    const isCloth = mask.maskStyle === 'cloth';
    const yawShiftX = p.perspective3D ? Math.sin(yaw) * face.width * (isLowerFace ? 0.06 : 0.08) : 0;
    const pitchShiftY = p.perspective3D ? Math.sin(pitch) * face.height * (isLowerFace ? 0.03 : 0.05) : 0;

    const lower = isLowerFace ? this._getLowerFaceSpan(face) : null;
    const baseCx = lower ? lower.anchorX : face.cx;
    const baseCy = lower ? lower.anchorY : face.cy;

    // For lower-face cloth masks, ignore default -8px full-face nudge so top edge stays strictly below eyes
    const userOffY = isLowerFace && Number(p.offsetY) === APP_CONFIG.defaultMaskParams.offsetY ? 0 : (Number(p.offsetY) || 0);
    const offsetX = (Number(p.offsetX) || 0) + (Number(p.horizontalAlign) || 0) + yawShiftX;
    const offsetY = userOffY + (isLowerFace ? 0 : face.height * (mask.yOffsetFactor || -0.04)) + pitchShiftY;
    const rotation = (face.roll || 0) + ((Number(p.rotation) || 0) * Math.PI) / 180;

    const needsOffscreen =
      (Number(p.tintStrength) || 0) > 0 ||
      (Number(p.brightness) ?? 100) !== 100 ||
      (p.expressionSync !== false && Boolean(face.blendshapes));

    const source = needsOffscreen
      ? this._prepareMaskCanvas(img, drawW, drawH, p, face.blendshapes)
      : img;

    const userAlpha = Math.max(0, Math.min(1, (Number(p.opacity) ?? 100) / 100));
    const holdAlpha = Math.max(0, Math.min(1, face.holdAlpha ?? 1));

    ctx.save();
    ctx.translate(baseCx + offsetX, baseCy + offsetY);
    ctx.rotate(rotation);
    if (p.flipX) ctx.scale(-1, 1);
    ctx.globalAlpha = userAlpha * holdAlpha;
    ctx.globalCompositeOperation = p.blendMode || 'source-over';
    ctx.filter = 'none';
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    // Matte cloth uses subtle realistic dark contact shadow; neon masks use electric LED glow
    if (isCloth) {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.52)';
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 3;
    } else {
      const glow = Number(p.ledGlow) || 0;
      if (glow > 0) {
        ctx.shadowColor = p.tintColor || '#00d9ff';
        ctx.shadowBlur = Math.min(36, glow * 1.1);
      } else {
        ctx.shadowBlur = 0;
      }
    }

    const effectiveYaw = p.flipX ? -yaw : yaw;
    if (p.perspective3D && (Math.abs(effectiveYaw) > 0.04 || Math.abs(pitch) > 0.04)) {
      this._drawPerspectiveMask(ctx, source, drawW, drawH, effectiveYaw, pitch);
    } else {
      ctx.drawImage(source, -drawW / 2, -drawH / 2, drawW, drawH);
    }

    ctx.restore();
    return true;
  }

  /**
   * 12-strip pseudo-3D cylindrical perspective mesh warp driven by real MediaPipe yaw & pitch.
   * Near side expands gently, far side foreshortens and wraps smoothly around cheekbone depth.
   */
  _drawPerspectiveMask(ctx, source, drawW, drawH, yawRad, pitchRad) {
    const srcW = source.naturalWidth || source.width;
    const srcH = source.naturalHeight || source.height;
    if (!srcW || !srcH) return;

    const yaw = Math.max(-0.98, Math.min(0.98, yawRad));
    const pitch = Math.max(-0.75, Math.min(0.75, pitchRad));
    const strips = 12;
    const cosY = Math.cos(yaw * 0.72);
    const sinY = Math.sin(yaw * 0.72);
    const pitchScaleY = Math.max(0.74, Math.cos(pitch * 0.52));

    // Precompute projected X & local perspective height factor at each strip boundary
    const halfW = drawW * 0.5;
    const curveRadius = drawW * 0.34;
    const projX = new Array(strips + 1);
    const depthScale = new Array(strips + 1);

    for (let i = 0; i <= strips; i++) {
      const u = i / strips; // 0..1
      const theta = (u - 0.5) * Math.PI * 0.62; // Curved face arc
      const lx = Math.sin(theta) * halfW / Math.sin(Math.PI * 0.31);
      const lz = (Math.cos(theta) - Math.cos(Math.PI * 0.31)) * curveRadius;

      // Rotate around Y-axis by real head yaw
      const rx = lx * cosY + lz * sinY;
      const rz = -lx * sinY + lz * cosY;

      const persp = 1 / Math.max(0.55, 1 - rz / (drawW * 2.15));
      projX[i] = rx * persp;
      // Combine yaw depth scale with subtle pitch keystone offset
      depthScale[i] = Math.max(0.68, Math.min(1.24, persp)) * pitchScaleY;
    }

    const pitchSkewY = Math.sin(pitch) * drawH * 0.08;

    for (let i = 0; i < strips; i++) {
      const sx = (i / strips) * srcW;
      const sw = srcW / strips;
      const dx = projX[i];
      const dw = projX[i + 1] - projX[i];
      if (dw <= 0.1) continue;

      const avgScale = (depthScale[i] + depthScale[i + 1]) * 0.5;
      const dh = drawH * avgScale;
      const centerCurveY = (1 - Math.abs((i + 0.5) / strips - 0.5) * 2) * pitchSkewY;
      const dy = -dh / 2 + centerCurveY;

      // 1.2px horizontal overlap eliminates hairline seams between adjacent perspective strips
      ctx.drawImage(source, sx, 0, sw, srcH, dx - 0.6, dy, dw + 1.2, dh);
    }
  }

  drawMasksOnFaces(ctx, faces) {
    if (!faces?.length || !this.activeMaskId) return 0;
    let drawn = 0;
    for (const face of faces) {
      if (this.drawMaskOnFace(ctx, face)) drawn++;
    }
    return drawn;
  }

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
      holdAlpha: 1,
    }, { offsetX: 0, offsetY: 0, horizontalAlign: 0, size: 1.05, expressionSync: false });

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
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.filter = 'none';
    ctx.shadowBlur = 0;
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
    // Subtle eye silhouettes on guide so user can verify lower-face Ninja mask keeps eyes 100% visible
    ctx.fillStyle = 'rgba(0, 229, 255, 0.35)';
    ctx.beginPath(); ctx.ellipse(w / 2 - 38, h / 2 - 22, 16, 8, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(w / 2 + 38, h / 2 - 22, 16, 8, 0, 0, Math.PI * 2); ctx.fill();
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
      holdAlpha: 1,
    }, { forceVisible: true });
  }
}
