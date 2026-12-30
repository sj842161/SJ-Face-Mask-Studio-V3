/**
 * Mask Engine & IndexedDB Custom Mask Store
 * - True dual-axis automatic face fitting (width + forehead-to-chin height).
 * - Perspective-aware yaw/pitch scaling & rotation.
 * - Alpha-safe offscreen compositing (zero black edge fringes, zero transparency bugs).
 * - Clips reactive blink & lip-sync overlays strictly inside the mask alpha channel.
 * - Avoids combining CSS canvas filters with shadowBlur (prevents Android Chrome artifacts).
 */

import { APP_CONFIG } from '../config.js?v=3.6';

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
      } else if (mask.maskStyle === 'cloth') {
        this.params = {
          ...this.params,
          size: 1.0,
          offsetX: 0,
          offsetY: 0,
          tintStrength: 0,
          ledGlow: 0,
        };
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
    const scaleFactor = mask.scaleFactor || 1.14;

    if (mask.anchorMode === 'lower-face') {
      // Lower-face Ninja cloth: cover nose bridge (#197) through chin (#152) without blocking eyes
      const lowerH = this._getLowerFaceSpan(face).height;
      const fitFromW = face.width * 1.08;
      const fitFromH = (lowerH * 1.08) / Math.max(0.35, aspect);
      const blendedW = fitFromW * 0.6 + fitFromH * 0.4;
      const effMult = 1 + (sizeMultiplier - 1.0) * 0.55;
      const drawW = Math.max(24, blendedW * Math.max(0.55, effMult));
      return { drawW, drawH: drawW * aspect };
    }

    const fitFromW = face.width * scaleFactor;
    const targetH = face.height * 1.08;
    const fitFromH = targetH / Math.max(0.35, aspect);
    const blendedW = fitFromW * 0.56 + fitFromH * 0.44;
    const drawW = Math.max(24, blendedW * sizeMultiplier);
    return { drawW, drawH: drawW * aspect };
  }

  _getLowerFaceSpan(face) {
    const w = face.canvasWidth;
    const h = face.canvasHeight;
    if (face.landmarks && w && h) {
      // MediaPipe landmark #197 (mid-upper nose bridge cleanly below eyes) & #152 (chin tip)
      const bridge = face.landmarks[197] || face.landmarks[6] || face.landmarks[168];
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
    // Fallback for synthetic calibration preview (eyes sit ~ -0.075*height from center)
    return {
      anchorX: face.cx,
      anchorY: face.cy + face.height * 0.22,
      height: face.height * 0.54,
    };
  }

  drawMaskOnFace(ctx, face, overrides = {}) {
    if (!this.visible && !overrides.forceVisible) return false;
    const mask = this.getActiveMask();
    if (!mask) return false;

    const p = { ...this.params, ...overrides, _maskStyle: mask.maskStyle || 'neon' };
    const userAlpha = Math.max(0, Math.min(1, (Number(p.opacity) ?? 100) / 100));
    const holdAlpha = Math.max(0, Math.min(1, face.holdAlpha ?? 1));
    const alpha = userAlpha * holdAlpha;

    // REAL LANDMARK-LOCKED MATTE-BLACK CLOTH NINJA GAITER (matches Image 2 exactly!)
    if (mask.id === 'matte-black-ninja-cloth' && face.landmarks && face.canvasWidth && face.canvasHeight && !overrides.forceSvg) {
      this._drawRealisticClothNinjaMask(ctx, face, alpha, p);
      return true;
    }

    const img = this.imageCache.get(mask.id);
    if (!img || !img.complete || !img.naturalWidth || !img.naturalHeight) return false;

    const { drawW, drawH } = this.computeAutoFitSize(face, mask, img, Number(p.size) || 1.0);

    const yaw = Number(face.yaw) || 0;
    const pitch = Number(face.pitch) || 0;
    const isLowerFace = mask.anchorMode === 'lower-face';
    const isCloth = mask.maskStyle === 'cloth';

    const lower = isLowerFace ? this._getLowerFaceSpan(face) : null;
    const baseCx = lower ? lower.anchorX : face.cx;
    const baseCy = lower ? lower.anchorY : face.cy;

    // Ignore legacy -8px default nudge on lower-face masks so top edge stays strictly below eyes
    const rawOffY = Number(p.offsetY) || 0;
    const userOffY = isLowerFace && rawOffY === -8 ? 0 : rawOffY;
    const offsetX = (Number(p.offsetX) || 0) + (Number(p.horizontalAlign) || 0);
    const offsetY = userOffY + (isLowerFace ? 0 : face.height * (mask.yOffsetFactor || 0.0));
    const rotation = (face.roll || 0) + ((Number(p.rotation) || 0) * Math.PI) / 180;

    // Smooth single-pass foreshortening (zero vertical seam lines or stair-stepping!)
    const yawScaleX = p.perspective3D ? Math.max(0.62, Math.cos(yaw * 0.58)) : 1;
    const pitchScaleY = p.perspective3D ? Math.max(0.76, Math.cos(pitch * 0.45)) : 1;

    const needsOffscreen =
      (Number(p.tintStrength) || 0) > 0 ||
      (Number(p.brightness) ?? 100) !== 100 ||
      (p.expressionSync !== false && Boolean(face.blendshapes));

    const source = needsOffscreen
      ? this._prepareMaskCanvas(img, drawW, drawH, p, face.blendshapes)
      : img;

    ctx.save();
    ctx.translate(baseCx + offsetX, baseCy + offsetY);
    ctx.rotate(rotation);
    ctx.scale((p.flipX ? -1 : 1) * yawScaleX, pitchScaleY);
    ctx.globalAlpha = alpha;
    ctx.globalCompositeOperation = p.blendMode || 'source-over';
    ctx.filter = 'none';
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    if (isCloth) {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.52)';
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 3;
    } else {
      const glow = Number(p.ledGlow) || 0;
      if (glow > 0) {
        ctx.shadowColor = p.tintColor || '#00d9ff';
        ctx.shadowBlur = Math.min(28, glow * 0.9);
      } else {
        ctx.shadowBlur = 0;
      }
    }

    ctx.drawImage(source, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();
    return true;
  }

  /**
   * Draw a realistic plain matte-black woven cloth Ninja neck-gaiter mask locked DIRECTLY
   * to live MediaPipe face landmarks:
   *  - Top edge sits cleanly across nose bridge (#197) & under both lower eyelids (#116..#121, #345..#350)
   *  - Eyes, eyebrows & ears stay 100% open & visible
   *  - Covers nose, cheeks, mouth, jaw, chin (#152) AND drapes naturally over the neck with soft cloth folds
   *  - Zero seam lines, zero floating, zero drift — wraps accurately as you turn left, right, up, down or tilt!
   */
  _drawRealisticClothNinjaMask(ctx, face, alpha, p) {
    const lm = face.landmarks;
    const w = face.canvasWidth;
    const h = face.canvasHeight;
    const pt = (idx) => {
      const l = lm[idx];
      return l ? { x: l.x * w, y: l.y * h } : { x: face.cx, y: face.cy };
    };

    const ox = (Number(p.offsetX) || 0) + (Number(p.horizontalAlign) || 0);
    const rawOffY = Number(p.offsetY) || 0;
    const oy = rawOffY === -8 ? 0 : rawOffY;
    const sizeScale = Math.max(0.75, Math.min(1.25, 1 + ((Number(p.size) || 1.0) - 1.0) * 0.45));

    const anchorBase = pt(1); // Scale gently around nose tip so top edge stays anchored nicely
    const shift = (p0) => ({
      x: anchorBase.x + (p0.x - anchorBase.x) * sizeScale + ox,
      y: anchorBase.y + (p0.y - anchorBase.y) * sizeScale + oy,
    });

    // Canonical symmetric MediaPipe under-eye nose-bridge contour (keeps eyes 100% open!)
    const noseBridge = shift(pt(197));
    const noseTip = shift(pt(1));
    const chin = shift(pt(152));
    const leftCheek = shift(pt(234));
    const rightCheek = shift(pt(454));
    const leftJaw = shift(pt(172));
    const rightJaw = shift(pt(397));
    const leftNeckTop = shift(pt(132));
    const rightNeckTop = shift(pt(361));

    // Head downward axis vector (chin minus nose bridge) so neck drape tilts accurately with head!
    const downX = chin.x - noseBridge.x;
    const downY = chin.y - noseBridge.y;
    const lowerH = Math.max(24, Math.hypot(downX, downY));
    const ux = downX / lowerH;
    const uy = downY / lowerH;
    // Slight inward taper for neck gaiter collar (matching real reference photo)
    const neckDrop = lowerH * 0.62;
    const faceMidX = (leftJaw.x + rightJaw.x) * 0.5;
    const faceMidY = (leftJaw.y + rightJaw.y) * 0.5;

    const neckPt = (anchor, taperRatio = 0.08, dropMult = 1.0) => ({
      x: anchor.x + ux * neckDrop * dropMult + (faceMidX - anchor.x) * taperRatio,
      y: anchor.y + uy * neckDrop * dropMult + (faceMidY - anchor.y) * taperRatio,
    });

    const topPts = [
      leftCheek,
      shift(pt(116)),
      shift(pt(117)),
      shift(pt(118)),
      shift(pt(119)),
      shift(pt(120)),
      shift(pt(121)),
      noseBridge,
      shift(pt(350)),
      shift(pt(349)),
      shift(pt(348)),
      shift(pt(347)),
      shift(pt(346)),
      shift(pt(345)),
      rightCheek,
    ];

    const leftNeckBot = neckPt(leftNeckTop, 0.14, 0.88);
    const leftCollar = neckPt(leftJaw, 0.1, 1.04);
    const centerCollar = { x: chin.x + ux * neckDrop * 0.96, y: chin.y + uy * neckDrop * 0.96 };
    const rightCollar = neckPt(rightJaw, 0.1, 1.04);
    const rightNeckBot = neckPt(rightNeckTop, 0.14, 0.88);

    // Exact axis-aligned bounding box across ALL vertices (safe for mirrored front camera & 90° tilt!)
    const allPts = [...topPts, leftNeckTop, rightNeckTop, leftNeckBot, rightNeckBot, leftCollar, rightCollar, centerCollar, chin, noseTip];
    let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
    for (const q of allPts) {
      if (q.x < minX) minX = q.x;
      if (q.y < minY) minY = q.y;
      if (q.x > maxX) maxX = q.x;
      if (q.y > maxY) maxY = q.y;
    }
    const pad = Math.max(24, lowerH * 0.18);
    const bx = minX - pad;
    const by = minY - pad;
    const bw = maxX - minX + pad * 2;
    const bh = maxY - minY + pad * 2;

    const traceClothPath = (targetCtx) => {
      targetCtx.beginPath();
      targetCtx.moveTo(topPts[0].x, topPts[0].y);
      for (let i = 1; i < topPts.length - 1; i++) {
        const mx = (topPts[i].x + topPts[i + 1].x) * 0.5;
        const my = (topPts[i].y + topPts[i + 1].y) * 0.5;
        targetCtx.quadraticCurveTo(topPts[i].x, topPts[i].y, mx, my);
      }
      targetCtx.lineTo(topPts[topPts.length - 1].x, topPts[topPts.length - 1].y);

      // Right cheek -> jaw -> draped neck collar -> left jaw -> left cheek
      targetCtx.quadraticCurveTo(rightNeckTop.x, rightNeckTop.y, rightNeckBot.x, rightNeckBot.y);
      targetCtx.quadraticCurveTo(rightCollar.x, rightCollar.y, centerCollar.x, centerCollar.y);
      targetCtx.quadraticCurveTo(leftCollar.x, leftCollar.y, leftNeckBot.x, leftNeckBot.y);
      targetCtx.quadraticCurveTo(leftNeckTop.x, leftNeckTop.y, topPts[0].x, topPts[0].y);
      targetCtx.closePath();
    };

    // Cached fine matte cotton weave pattern
    if (!this._clothPattern) {
      const pc = document.createElement('canvas');
      pc.width = 6;
      pc.height = 6;
      const pctx = pc.getContext('2d');
      pctx.fillStyle = 'rgba(255,255,255,0.028)';
      pctx.fillRect(0, 1, 6, 1);
      pctx.fillRect(0, 4, 6, 1);
      pctx.fillStyle = 'rgba(0,0,0,0.22)';
      pctx.fillRect(1, 0, 1, 6);
      pctx.fillRect(4, 0, 1, 6);
      this._clothPattern = ctx.createPattern(pc, 'repeat');
    }

    const brightScale = Math.max(0.45, Math.min(1.8, (Number(p.brightness) ?? 100) / 100));
    const tone = (r, g, b) =>
      `rgb(${Math.min(255, Math.round(r * brightScale))},${Math.min(255, Math.round(g * brightScale))},${Math.min(255, Math.round(b * brightScale))})`;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.globalCompositeOperation = 'source-over';
    ctx.filter = 'none';

    // Soft ambient shadow seated on skin directly behind mask
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.62)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 2;
    traceClothPath(ctx);
    ctx.fillStyle = tone(9, 10, 12);
    ctx.fill();
    ctx.restore();

    // Clip all fabric texture, 3D yaw shading & neck folds strictly inside the mask contour
    ctx.save();
    traceClothPath(ctx);
    ctx.clip();

    // 1. Directional matte charcoal-to-black gradient centered on real nose tip (3D depth!)
    const yaw = Number(face.yaw) || 0;
    const yawLight = Math.max(-0.35, Math.min(0.35, yaw * 0.45));
    const gradR = Math.max(40, face.width * 0.85 * sizeScale);
    const baseGrad = ctx.createRadialGradient(
      noseTip.x + yawLight * face.width * 0.38,
      noseTip.y - lowerH * 0.08,
      gradR * 0.08,
      noseTip.x,
      chin.y + lowerH * 0.14,
      gradR * 1.48
    );
    baseGrad.addColorStop(0, tone(34, 36, 41));
    baseGrad.addColorStop(0.38, tone(19, 21, 24));
    baseGrad.addColorStop(0.76, tone(9, 10, 12));
    baseGrad.addColorStop(1, tone(4, 5, 7));
    ctx.fillStyle = baseGrad;
    ctx.fillRect(bx, by, bw, bh);

    // 2. Subtle matte cotton fabric weave
    if (this._clothPattern) {
      ctx.fillStyle = this._clothPattern;
      ctx.fillRect(bx, by, bw, bh);
    }

    // 3. Soft realistic 3D nose-bridge highlight aligned with actual head cheeks (mirror-safe!)
    const lipOpen = face.blendshapes ? (face.blendshapes.lipOpen ?? face.blendshapes.jawOpen ?? 0) : 0;
    const cheekA = leftCheek.x <= rightCheek.x ? leftCheek : rightCheek;
    const cheekB = leftCheek.x <= rightCheek.x ? rightCheek : leftCheek;
    const bridgeGrad = ctx.createLinearGradient(cheekA.x, cheekA.y, cheekB.x, cheekB.y);
    bridgeGrad.addColorStop(0, 'rgba(0,0,0,0.44)');
    bridgeGrad.addColorStop(0.46, 'rgba(58,62,72,0.14)');
    bridgeGrad.addColorStop(0.54, 'rgba(58,62,72,0.14)');
    bridgeGrad.addColorStop(1, 'rgba(0,0,0,0.44)');
    ctx.fillStyle = bridgeGrad;
    ctx.fillRect(bx, by, bw, bh);

    // 4. Soft gathered neck-gaiter cloth folds below chin (matching Image 2, rotates cleanly with head!)
    const yawSpan = Math.max(0.45, Math.cos(yaw * 0.48));
    const px = -uy;
    const py = ux;
    const drawFold = (yFrac, opacity, thickness) => {
      const fx = chin.x + ux * lowerH * yFrac;
      const fy = chin.y + uy * lowerH * yFrac;
      const halfSpan = face.width * sizeScale * (0.43 - yFrac * 0.08) * yawSpan;
      const lift = lowerH * 0.04;
      const dip = lowerH * 0.06;
      const lEndX = fx - px * halfSpan - ux * lift;
      const lEndY = fy - py * halfSpan - uy * lift;
      const rEndX = fx + px * halfSpan - ux * lift;
      const rEndY = fy + py * halfSpan - uy * lift;
      const midX = fx + ux * dip;
      const midY = fy + uy * dip;

      ctx.strokeStyle = `rgba(0, 0, 0, ${opacity})`;
      ctx.lineWidth = Math.max(2, thickness);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(lEndX, lEndY);
      ctx.quadraticCurveTo(midX, midY, rEndX, rEndY);
      ctx.stroke();

      ctx.strokeStyle = `rgba(62, 66, 76, ${(opacity * 0.34).toFixed(3)})`;
      ctx.lineWidth = Math.max(0.8, thickness * 0.28);
      ctx.beginPath();
      ctx.moveTo(lEndX + ux * lowerH * 0.015, lEndY + uy * lowerH * 0.015);
      ctx.quadraticCurveTo(midX + ux * lowerH * 0.015, midY + uy * lowerH * 0.015, rEndX + ux * lowerH * 0.015, rEndY + uy * lowerH * 0.015);
      ctx.stroke();
    };

    drawFold(0.08 + lipOpen * 0.04, 0.45, lowerH * 0.045);
    drawFold(0.24, 0.52, lowerH * 0.055);
    drawFold(0.42, 0.46, lowerH * 0.05);

    ctx.restore();

    // Subtle crisp top cloth edge rim (nose wire curve below eyes)
    ctx.strokeStyle = 'rgba(46, 50, 60, 0.56)';
    ctx.lineWidth = Math.max(1, lowerH * 0.012);
    ctx.beginPath();
    ctx.moveTo(topPts[0].x, topPts[0].y);
    for (let i = 1; i < topPts.length - 1; i++) {
      const mx = (topPts[i].x + topPts[i + 1].x) * 0.5;
      const my = (topPts[i].y + topPts[i + 1].y) * 0.5;
      ctx.quadraticCurveTo(topPts[i].x, topPts[i].y, mx, my);
    }
    ctx.lineTo(topPts[topPts.length - 1].x, topPts[topPts.length - 1].y);
    ctx.stroke();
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
    ctx.fillStyle = 'rgba(0, 229, 255, 0.55)';
    ctx.beginPath(); ctx.ellipse(w / 2 - 38, h / 2 - 38, 16, 8, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(w / 2 + 38, h / 2 - 38, 16, 8, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.32)';
    ctx.beginPath();
    ctx.moveTo(w / 2 - 140, h / 2 - 38);
    ctx.lineTo(w / 2 + 140, h / 2 - 38);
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
