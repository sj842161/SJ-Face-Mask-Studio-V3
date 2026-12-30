/**
 * SJ Face Mask Studio V3 ULTIMATE — Main Application Controller
 * Brand: Learn Coding with Sunil
 * Founder: Sunil Sanjay Jadhav
 * Code • Learn • Grow
 */

import { APP_CONFIG } from './config.js?v=3.6';
import { FaceEngine } from './js/face-engine.js?v=3.6';
import { FaceTracker } from './js/face-tracking.js?v=3.6';
import { CameraManager } from './js/camera.js?v=3.6';
import { MaskEngine } from './js/mask-engine.js?v=3.6';
import { EffectsEngine, COLOR_FILTERS, EFFECT_DEFINITIONS } from './js/effects.js?v=3.6';
import { AudioEngine } from './js/audio-engine.js?v=3.6';
import { TimelineController, formatTimecode } from './js/timeline.js?v=3.6';
import { VideoEditor } from './js/video-editor.js?v=3.6';
import { ExportEngine } from './js/export-engine.js?v=3.6';

/* ==========================================================================
   View Metadata
   ========================================================================== */
const VIEW_META = {
  home: { title: 'Home Dashboard', subtitle: 'Create Your Identity.' },
  live: { title: 'Live Face Studio', subtitle: 'Real-time MediaPipe Face Landmarker tracking & live mask overlay.' },
  video: { title: 'Video Editor', subtitle: 'Continuous per-frame face tracking, timeline trim, effects & audio sync.' },
  gallery: { title: 'Mask Gallery', subtitle: '7 handcrafted masks + your custom IndexedDB masks.' },
  custom: { title: 'Custom Mask Studio', subtitle: 'Import transparent PNG/WebP/SVG masks & fine-tune alignment.' },
  effects: { title: 'Effects Studio', subtitle: 'Cyberpunk lighting, RGB split, digital glitch, background blur & filters.' },
  audio: { title: 'Audio Studio', subtitle: 'Web Audio API mixer, background music & real-time spectrum visualizer.' },
  export: { title: 'Export Studio', subtitle: 'Local browser encoding with verified codec detection & download.' },
  settings: { title: 'Settings', subtitle: 'AI performance, privacy controls & local storage management.' },
};

const MASK_SLIDER_SPEC = [
  { key: 'size', label: 'Mask Size', min: 0.5, max: 2.0, step: 0.02, unit: '×' },
  { key: 'offsetX', label: 'Position X', min: -150, max: 150, step: 1, unit: 'px' },
  { key: 'offsetY', label: 'Position Y', min: -150, max: 150, step: 1, unit: 'px' },
  { key: 'rotation', label: 'Rotation', min: -45, max: 45, step: 1, unit: '°' },
  { key: 'opacity', label: 'Opacity', min: 0, max: 100, step: 1, unit: '%' },
  { key: 'ledGlow', label: 'LED Glow', min: 0, max: 40, step: 1, unit: 'px' },
  { key: 'brightness', label: 'Brightness', min: 50, max: 200, step: 2, unit: '%' },
  { key: 'horizontalAlign', label: 'Horizontal Alignment', min: -80, max: 80, step: 1, unit: 'px' },
  { key: 'tintStrength', label: 'Color Tint Strength', min: 0, max: 85, step: 1, unit: '%' },
];

const COLOR_SWATCHES = ['#00e5ff', '#0077ff', '#ffffff', '#00ffaa', '#ff2e63', '#ffb84d'];

/* ==========================================================================
   Safe Storage Helpers
   ========================================================================== */
function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : structuredClone(fallback);
  } catch {
    return structuredClone(fallback);
  }
}

function saveJSON(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // Ignore storage quota errors safely
  }
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function syncRangeProgress(slider) {
  if (!slider) return;
  slider.style.setProperty('--attr-min', slider.min || 0);
  slider.style.setProperty('--attr-max', slider.max || 100);
  slider.style.setProperty('--control-value', slider.value);
}

/* ==========================================================================
   Main Application Class
   ========================================================================== */
class SJStudioApp {
  constructor() {
    this.activeView = 'home';
    this.galleryFilter = 'all';
    this.settings = loadJSON(APP_CONFIG.storage.settingsKey, APP_CONFIG.defaultSettings);

    // Core Modules
    this.maskEngine = new MaskEngine();
    this.maskEngine.rememberPerMask = this.settings.rememberPerMask !== false;
    this.maskEngine.setParams(loadJSON(APP_CONFIG.storage.maskParamsKey, APP_CONFIG.defaultMaskParams));

    this.effectsEngine = new EffectsEngine();
    this.effectsEngine.setState(loadJSON(APP_CONFIG.storage.effectsKey, APP_CONFIG.defaultEffects));

    this.faceEngine = new FaceEngine({
      maxFaces: this.settings.maxFaces,
      delegate: this.settings.delegate,
      onStatusChange: (info) => this.handleAIStatus(info),
    });

    this.liveTracker = new FaceTracker(this.settings.smoothing);
    this.exportEngine = new ExportEngine();

    // DOM References
    this.liveVideo = document.getElementById('live-video');
    this.liveCanvas = document.getElementById('live-canvas');
    this.liveCtx = this.liveCanvas.getContext('2d');
    this.editorVideo = document.getElementById('editor-video');
    this.editorCanvas = document.getElementById('video-canvas');
    this.fxPreviewCanvas = document.getElementById('effects-preview-canvas');
    this.customPreviewCanvas = document.getElementById('custom-preview-canvas');

    this.camera = new CameraManager(this.liveVideo, {
      onStateChange: (state) => this.handleCameraState(state),
      onMicChange: (state) => this.handleMicState(state),
    });

    this.audioEngine = new AudioEngine(
      document.getElementById('bgm-audio'),
      this.editorVideo,
      document.getElementById('audio-visualizer-canvas')
    );

    this.timeline = new TimelineController(
      {
        track: document.getElementById('timeline-track'),
        thumbsCanvas: document.getElementById('timeline-thumbs'),
        ruler: document.getElementById('timeline-ruler'),
        maskLeft: document.getElementById('timeline-mask-left'),
        maskRight: document.getElementById('timeline-mask-right'),
        selected: document.getElementById('timeline-selected'),
        handleStart: document.getElementById('trim-handle-start'),
        handleEnd: document.getElementById('trim-handle-end'),
        playhead: document.getElementById('timeline-playhead'),
      },
      {
        onSeek: (t) => {
          if (this.videoEditor?.isLoaded) {
            this.videoEditor.seek(t);
          }
          this.updateTimelineReadouts();
        },
        onTrimChange: () => {
          this.updateTimelineReadouts();
        },
      }
    );

    this.videoEditor = new VideoEditor({
      videoEl: this.editorVideo,
      canvasEl: this.editorCanvas,
      faceEngine: this.faceEngine,
      maskEngine: this.maskEngine,
      effectsEngine: this.effectsEngine,
      audioEngine: this.audioEngine,
      timeline: this.timeline,
      getSettings: () => this.settings,
      onMetaChange: (meta) => this.handleVideoMeta(meta),
      onFrameStats: (stats) => this.handleVideoFrameStats(stats),
      onPlayStateChange: (playing) => this.handleVideoPlayState(playing),
    });

    // Live loop state
    this.liveRaf = null;
    this.livePhotoImg = null;
    this.liveLastFaces = [];
    this.liveLastDetectAt = 0;
    this.lastLiveVideoTime = -1;
    this.liveFpsCounter = { frames: 0, lastAt: performance.now(), value: 0 };
    this.manualOverlay = false;
    this.liveRecordingSession = null;
    this.fxPreviewRaf = null;
    this.pendingCustomMaskData = null;
    this.supportedCodecs = [];
    this.samplePortraitCanvas = this._createStudioPortraitBackdrop();
  }

  async bootstrap() {
    this._setupResponsiveDrawer();
    this._bindNavigation();
    this._bindRangeSyncGlobal();

    await this.maskEngine.init();
    this._renderAllMaskControls();
    this._renderMaskStrips();
    this._renderMaskGallery();
    this._renderEffectsUI();
    this._bindLiveStudio();
    this._bindVideoEditor();
    this._bindCustomMaskStudio();
    this._bindAudioStudio();
    this._bindExportStudio();
    this._applyAccentTheme(this.settings.accentTheme || 'cyan');
    this._bindShortcuts();
    this._bindSettings();
    this._probeAndRenderCodecs();
    this._updateExportChecklist();
    this._updateExportEstimate();
    this._updateDashboardStats();
    this._updateStorageStats();
    this.audioEngine.renderIdleVisualizer();
    this.maskEngine.renderCalibrationPreview(this.customPreviewCanvas);

    // Sync initial topbar mask label
    const activeMask = this.maskEngine.getActiveMask();
    document.getElementById('topbar-mask-label').textContent = activeMask ? activeMask.name : 'None';
    document.getElementById('btn-live-landmarks')?.setAttribute('aria-pressed', String(Boolean(this.settings.showLandmarks)));
    document.getElementById('btn-live-mesh')?.setAttribute('aria-pressed', String(Boolean(this.settings.showMeshWireframe)));
    document.getElementById('btn-live-guides')?.setAttribute('aria-pressed', String(Boolean(this.settings.showCameraGuides)));
    document.getElementById('btn-live-3d')?.setAttribute('aria-pressed', String(this.maskEngine.params.perspective3D !== false));

    this._populateMicDevices();
    window.addEventListener('beforeunload', () => {
      this.exportEngine.cancel();
      this.camera.stop();
    });

    // Handle URL hash route on load
    const initialHash = location.hash.replace('#', '');
    if (VIEW_META[initialHash]) this.switchView(initialHash, false);

    // Sync mobile perf default hint
    if (this.settings.mobilePerfMode && this.settings.maxFaces > 1) {
      this.faceEngine.config.maxFaces = 1;
    }
  }

  /* ==========================================================================
     Responsive Navigation Drawer (Modern Web Guidance popover + scroll-snap)
     ========================================================================== */
  _setupResponsiveDrawer() {
    const drawer = document.getElementById('nav-drawer');
    const openBtn = document.getElementById('drawer-open');
    const closeBtn = document.getElementById('drawer-close');
    const scroller = drawer.querySelector('.Drawer-scroller');
    const sheet = drawer.querySelector('.Drawer-sheet');
    const main = document.getElementById('main-content');
    const topbar = document.getElementById('topbar');

    const mq = window.matchMedia('(max-width: 1023px)');

    const isMobile = () => mq.matches;
    const setDrawerMode = () => {
      if (isMobile()) {
        drawer.setAttribute('popover', 'manual');
        drawer.setAttribute('role', 'dialog');
      } else {
        if (drawer.hasAttribute('aria-modal')) {
          try { drawer.hidePopover?.(); } catch { /* ignore */ }
          drawer.removeAttribute('aria-modal');
          main.inert = false;
          topbar.inert = false;
        }
        drawer.removeAttribute('popover');
        drawer.removeAttribute('role');
        openBtn.setAttribute('aria-expanded', 'false');
      }
    };

    const openDrawer = async () => {
      if (!isMobile()) return;
      drawer.showPopover?.();
      main.inert = true;
      topbar.inert = true;
      drawer.setAttribute('aria-modal', 'true');
      openBtn.setAttribute('aria-expanded', 'true');
      if (!CSS.supports('scroll-initial-target', 'nearest')) {
        scroller.scrollTo({ left: scroller.offsetWidth, behavior: 'instant' });
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      }
      scroller.scrollTo({ left: 0, behavior: 'auto' });
      closeBtn.focus({ preventScroll: true });
    };

    const closeDrawer = () => {
      if (!isMobile() || !drawer.hasAttribute('aria-modal')) return;
      scroller.scrollTo({ left: scroller.offsetWidth, behavior: 'auto' });
    };

    const onDrawerClosed = () => {
      if (!drawer.hasAttribute('aria-modal')) return;
      try { drawer.hidePopover?.(); } catch { /* ignore */ }
      main.inert = false;
      topbar.inert = false;
      drawer.removeAttribute('aria-modal');
      openBtn.setAttribute('aria-expanded', 'false');
      openBtn.focus({ preventScroll: true });
    };

    if ('IntersectionObserver' in window) {
      const visibleThreshold = 1 / Math.max(320, window.innerWidth);
      const observer = new IntersectionObserver(
        (entries) => {
          if (!isMobile()) return;
          const entry = entries.at(-1);
          if (entry.intersectionRatio < visibleThreshold) onDrawerClosed();
        },
        { root: drawer, threshold: [visibleThreshold, 1] }
      );
      observer.observe(sheet);
    }

    if (!CSS.supports('animation-timeline: scroll()')) {
      scroller.addEventListener('scroll', () => {
        if (!isMobile() || !sheet.offsetWidth) return;
        const ratio = Math.max(0, Math.min(1, 1 - scroller.scrollLeft / sheet.offsetWidth));
        drawer.style.setProperty('--drawer-backdrop', String(ratio));
      });
    }

    openBtn.addEventListener('click', openDrawer);
    closeBtn.addEventListener('click', closeDrawer);
    drawer.addEventListener('click', (e) => {
      if (isMobile() && drawer.hasAttribute('aria-modal') && !sheet.contains(e.target)) {
        closeDrawer();
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && drawer.hasAttribute('aria-modal')) closeDrawer();
    });

    this.closeMobileDrawer = closeDrawer;
    setDrawerMode();
    mq.addEventListener('change', setDrawerMode);
  }

  _bindNavigation() {
    document.querySelectorAll('[data-nav]').forEach((el) => {
      el.addEventListener('click', (e) => {
        const target = el.getAttribute('data-nav');
        if (!target || !VIEW_META[target]) return;
        e.preventDefault();
        this.switchView(target);
        this.closeMobileDrawer?.();
      });
    });

    document.getElementById('topbar-quick-live')?.addEventListener('click', () => {
      this.switchView('live');
    });
    document.getElementById('btn-init-ai-home')?.addEventListener('click', () => {
      this.ensureAIInitialized(true);
    });
    document.getElementById('btn-live-goto-effects')?.addEventListener('click', () => {
      this.switchView('effects');
    });
  }

  switchView(viewId, updateHash = true) {
    if (!VIEW_META[viewId]) return;
    this.activeView = viewId;

    document.querySelectorAll('.view').forEach((v) => {
      v.classList.toggle('active', v.dataset.view === viewId);
    });
    document.querySelectorAll('.nav-item, .mnav-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.nav === viewId);
    });

    document.getElementById('active-page-title').textContent = VIEW_META[viewId].title;
    document.getElementById('active-page-subtitle').textContent = VIEW_META[viewId].subtitle;
    if (updateHash) history.replaceState(null, '', `#${viewId}`);

    if (viewId === 'effects') {
      this._startEffectsPreviewLoop();
    } else {
      this._stopEffectsPreviewLoop();
    }
    if (viewId === 'custom') {
      this.maskEngine.renderCalibrationPreview(this.customPreviewCanvas);
    }
    if (viewId === 'gallery') {
      this._renderMaskGallery();
    }
    if (viewId === 'export') {
      this._probeAndRenderCodecs();
      this._updateExportChecklist();
      this._updateExportEstimate();
      this._renderExportHistory();
    }
    if (viewId === 'audio') {
      this.audioEngine.renderIdleVisualizer();
    }
    if (viewId === 'video' && this.videoEditor.isLoaded) {
      this.videoEditor.renderSingleFrame(false);
    }
    if (viewId === 'settings') {
      this._updateStorageStats();
    }
  }

  /* ==========================================================================
     AI Engine Lifecycle
     ========================================================================== */
  async ensureAIInitialized(showToast = false) {
    if (this.faceEngine.isReady()) return true;
    if (this.faceEngine.status === 'loading') return false;
    if (showToast) this.toast('Initializing real MediaPipe Face Landmarker...', 'info');
    const ok = await this.faceEngine.init({
      maxFaces: this.settings.mobilePerfMode ? 1 : this.settings.maxFaces,
      delegate: this.settings.delegate,
    });
    if (showToast) {
      if (ok) this.toast('MediaPipe AI Face Engine is ready.', 'success');
      else this.toast(`AI Engine failed: ${this.faceEngine.lastError?.message || 'Offline'}`, 'error');
    }
    return ok;
  }

  handleAIStatus({ status, detail, delegate }) {
    const labelMap = { idle: 'Standby', loading: 'Loading…', ready: 'Ready', error: 'Error' };
    const dot = document.querySelector('#chip-ai-status .status-dot');
    if (dot) dot.dataset.state = status;
    document.getElementById('topbar-ai-label').textContent = labelMap[status] || status;
    document.getElementById('dash-ai-status').textContent = labelMap[status] || status;
    document.getElementById('dash-ai-detail').textContent = detail || 'MediaPipe Face Landmarker';
    document.getElementById('live-hud-ai').textContent = labelMap[status] || status;
    document.getElementById('diag-delegate').textContent = delegate || '—';
    this._updateExportChecklist();

    if (status === 'error') {
      this._showBanner('live-status-banner', `AI Face Engine Error: ${detail}`);
    } else if (status === 'ready') {
      this._hideBanner('live-status-banner');
    }
  }

  /* ==========================================================================
     Global Range Slider Sync
     ========================================================================== */
  _bindRangeSyncGlobal() {
    document.querySelectorAll('input[type="range"]').forEach((sl) => {
      syncRangeProgress(sl);
      sl.addEventListener('input', () => syncRangeProgress(sl));
    });
  }

  /* ==========================================================================
     Mask Selection, Controls & Gallery
     ========================================================================== */
  _renderAllMaskControls() {
    const containers = [
      document.getElementById('live-mask-controls'),
      document.getElementById('custom-mask-controls'),
    ].filter(Boolean);

    for (const container of containers) {
      container.innerHTML = '';

      for (const spec of MASK_SLIDER_SPEC) {
        const val = this.maskEngine.params[spec.key];
        const grp = document.createElement('div');
        grp.className = 'slider-group';
        const id = `${container.id}-${spec.key}`;
        grp.innerHTML = `
          <label for="${id}">
            <span>${spec.label}</span>
            <output id="${id}-out">${this._formatMaskParam(spec, val)}</output>
          </label>
          <input type="range" id="${id}" data-mask-param="${spec.key}" min="${spec.min}" max="${spec.max}" step="${spec.step}" value="${val}">
        `;
        const input = grp.querySelector('input');
        syncRangeProgress(input);
        input.addEventListener('input', () => {
          const v = Number(input.value);
          this.maskEngine.setParams({ [spec.key]: v });
          saveJSON(APP_CONFIG.storage.maskParamsKey, this.maskEngine.params);
          this._syncMaskControlValues();
          this._refreshActiveCanvases();
        });
        container.appendChild(grp);
      }

      // Color tint picker + quick swatches
      const colorRow = document.createElement('div');
      colorRow.className = 'color-row';
      colorRow.innerHTML = `
        <span style="font-size:0.79rem;color:var(--text-secondary);">Mask Color Tint</span>
        <div class="color-swatches">
          ${COLOR_SWATCHES.map(
            (c) => `<button type="button" class="swatch" data-swatch="${c}" style="background:${c}" title="Tint ${c}" aria-label="Set tint color ${c}"></button>`
          ).join('')}
          <input type="color" data-mask-color value="${this.maskEngine.params.tintColor}" aria-label="Custom tint color">
        </div>
      `;
      const colorInput = colorRow.querySelector('input[type="color"]');
      colorInput.addEventListener('input', () => {
        this.maskEngine.setParams({ tintColor: colorInput.value, tintStrength: Math.max(25, this.maskEngine.params.tintStrength) });
        saveJSON(APP_CONFIG.storage.maskParamsKey, this.maskEngine.params);
        this._syncMaskControlValues();
        this._refreshActiveCanvases();
      });
      colorRow.querySelectorAll('.swatch').forEach((sw) => {
        sw.addEventListener('click', () => {
          this.maskEngine.setParams({ tintColor: sw.dataset.swatch, tintStrength: Math.max(30, this.maskEngine.params.tintStrength) });
          saveJSON(APP_CONFIG.storage.maskParamsKey, this.maskEngine.params);
          this._syncMaskControlValues();
          this._refreshActiveCanvases();
        });
      });
      container.appendChild(colorRow);

      // Horizontal Flip & 3D perspective toggles
      const flipLabel = document.createElement('label');
      flipLabel.className = 'toggle-row';
      flipLabel.innerHTML = `<span>Flip Mask Horizontally</span><input type="checkbox" data-mask-toggle="flipX" ${this.maskEngine.params.flipX ? 'checked' : ''}>`;
      flipLabel.querySelector('input').addEventListener('change', (e) => {
        this.maskEngine.setParams({ flipX: e.target.checked });
        saveJSON(APP_CONFIG.storage.maskParamsKey, this.maskEngine.params);
        this._syncMaskControlValues();
        this._refreshActiveCanvases();
      });
      container.appendChild(flipLabel);

      const blendField = document.createElement('div');
      blendField.className = 'field';
      blendField.style.marginTop = '0.25rem';
      blendField.innerHTML = `<label for="${container.id}-blend">Blend Mode</label><select id="${container.id}-blend" data-mask-blend>${APP_CONFIG.maskBlendModes.map((m) => `<option value="${m.id}" ${this.maskEngine.params.blendMode === m.id ? 'selected' : ''}>${m.label}</option>`).join('')}</select>`;
      blendField.querySelector('select').addEventListener('change', (e) => {
        this.maskEngine.setParams({ blendMode: e.target.value });
        saveJSON(APP_CONFIG.storage.maskParamsKey, this.maskEngine.params);
        this._syncMaskControlValues();
        this._refreshActiveCanvases();
      });
      container.appendChild(blendField);

      const p3dLabel = document.createElement('label');
      p3dLabel.className = 'toggle-row';
      p3dLabel.innerHTML = `<span>3D Head Yaw/Pitch Perspective</span><input type="checkbox" data-mask-toggle="perspective3D" ${this.maskEngine.params.perspective3D ? 'checked' : ''}>`;
      p3dLabel.querySelector('input').addEventListener('change', (e) => {
        this.maskEngine.setParams({ perspective3D: e.target.checked });
        saveJSON(APP_CONFIG.storage.maskParamsKey, this.maskEngine.params);
        this._syncMaskControlValues();
        this._refreshActiveCanvases();
      });
      container.appendChild(p3dLabel);

      const exprLabel = document.createElement('label');
      exprLabel.className = 'toggle-row';
      exprLabel.innerHTML = `<span>Eye Blink &amp; Lip Sync (Blendshapes)</span><input type="checkbox" data-mask-toggle="expressionSync" ${this.maskEngine.params.expressionSync !== false ? 'checked' : ''}>`;
      exprLabel.querySelector('input').addEventListener('change', (e) => {
        this.maskEngine.setParams({ expressionSync: e.target.checked });
        saveJSON(APP_CONFIG.storage.maskParamsKey, this.maskEngine.params);
        this._syncMaskControlValues();
        this._refreshActiveCanvases();
      });
      container.appendChild(exprLabel);
    }

    const rl = document.getElementById('btn-reset-mask-live');
    if (rl && !rl.dataset.bound) { rl.dataset.bound = '1'; rl.addEventListener('click', () => this._resetMaskSettings()); }
    const rc = document.getElementById('btn-reset-mask-custom');
    if (rc && !rc.dataset.bound) { rc.dataset.bound = '1'; rc.addEventListener('click', () => this._resetMaskSettings()); }
  }

  _formatMaskParam(spec, value) {
    if (spec.key === 'size') return `${Number(value).toFixed(2)}${spec.unit}`;
    return `${Math.round(Number(value))}${spec.unit}`;
  }

  _syncMaskControlValues() {
    for (const spec of MASK_SLIDER_SPEC) {
      const val = this.maskEngine.params[spec.key];
      document.querySelectorAll(`[data-mask-param="${spec.key}"]`).forEach((el) => {
        if (String(el.value) !== String(val)) el.value = val;
        syncRangeProgress(el);
        const out = document.getElementById(`${el.id}-out`);
        if (out) out.textContent = this._formatMaskParam(spec, val);
      });
    }
    document.querySelectorAll('[data-mask-color]').forEach((el) => {
      el.value = this.maskEngine.params.tintColor;
    });
    document.querySelectorAll('[data-mask-blend]').forEach((el) => {
      el.value = this.maskEngine.params.blendMode || 'source-over';
    });
    document.querySelectorAll('[data-mask-toggle]').forEach((el) => {
      el.checked = Boolean(this.maskEngine.params[el.dataset.maskToggle]);
    });
    document.getElementById('btn-live-3d')?.setAttribute('aria-pressed', String(this.maskEngine.params.perspective3D !== false));
  }

  _resetMaskSettings() {
    this.maskEngine.resetParams();
    saveJSON(APP_CONFIG.storage.maskParamsKey, this.maskEngine.params);
    this._syncMaskControlValues();
    this._refreshActiveCanvases();
    this.toast('Mask customization reset to defaults.', 'info');
  }

  selectMask(maskId, navigateTo = null) {
    if (maskId) {
      this.maskEngine.setVisible(true);
      this._syncMaskVisUI?.();
    }
    const mask = this.maskEngine.setActiveMask(maskId);
    const label = mask ? mask.name : 'None';
    document.getElementById('topbar-mask-label').textContent = label;
    if (mask) {
      document.getElementById('hero-mask-preview').src = mask.src;
    }
    this._syncMaskControlValues();
    this._renderMaskStrips();
    this._renderMaskGallery();
    this._refreshActiveCanvases();
    this._updateExportChecklist();
    if (navigateTo) this.switchView(navigateTo);
  }

  _renderMaskStrips() {
    const masks = this.maskEngine.getAllMasks();
    const strips = [
      document.getElementById('live-mask-strip'),
      document.getElementById('video-mask-strip'),
    ].filter(Boolean);

    for (const strip of strips) {
      strip.innerHTML = '';
      for (const mask of masks) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `mask-chip ${this.maskEngine.activeMaskId === mask.id ? 'active' : ''}`;
        btn.setAttribute('role', 'listitem');
        btn.title = mask.name;
        btn.innerHTML = `<img src="${escapeHtml(mask.src)}" alt="${escapeHtml(mask.name)}"><span>${escapeHtml(mask.name.replace(/ Mask$/i, ''))}</span>`;
        btn.addEventListener('click', () => this.selectMask(mask.id));
        strip.appendChild(btn);
      }
    }
  }

  _renderMaskGallery() {
    const grid = document.getElementById('mask-gallery-grid');
    if (!grid) return;
    const all = this.maskEngine.getAllMasks();
    const filtered = this.galleryFilter === 'all' ? all : all.filter((m) => m.category === this.galleryFilter);

    grid.innerHTML = '';
    if (filtered.length === 0) {
      grid.innerHTML = `<div class="panel" style="grid-column:1/-1;text-align:center;padding:2rem;">
        <h4>No masks in "${this.galleryFilter}" yet</h4>
        <p class="panel-desc">Import a custom transparent PNG mask in Custom Mask Studio to see it here.</p>
      </div>`;
      return;
    }

    for (const mask of filtered) {
      const card = document.createElement('article');
      card.className = `mask-card ${this.maskEngine.activeMaskId === mask.id ? 'selected' : ''}`;
      card.innerHTML = `
        <div class="mask-card-thumb">
          <span class="mask-cat-tag">${escapeHtml(mask.category)}</span>
          <img src="${escapeHtml(mask.src)}" alt="${escapeHtml(mask.name)}">
        </div>
        <div class="mask-card-body">
          <h4>${escapeHtml(mask.name)}</h4>
          <p>${escapeHtml(mask.description || 'Transparent face mask overlay.')}</p>
          <div class="mask-card-actions">
            <button type="button" class="btn btn-primary btn-sm" data-act="live">Live</button>
            <button type="button" class="btn btn-secondary btn-sm" data-act="video">Video</button>
            ${mask.isCustom ? `<button type="button" class="btn btn-danger btn-sm" data-act="delete" aria-label="Delete ${escapeHtml(mask.name)}">Del</button>` : ''}
          </div>
        </div>
      `;
      card.querySelector('[data-act="live"]').addEventListener('click', () => {
        this.selectMask(mask.id, 'live');
        this.toast(`Applied ${mask.name} to Live Studio.`, 'success');
      });
      card.querySelector('[data-act="video"]').addEventListener('click', () => {
        this.selectMask(mask.id, 'video');
        this.toast(`Applied ${mask.name} to Video Editor.`, 'success');
      });
      card.querySelector('[data-act="delete"]')?.addEventListener('click', async () => {
        const ok = await this.confirmAction('Delete Custom Mask', `Permanently delete "${mask.name}" from IndexedDB?`);
        if (!ok) return;
        await this.maskEngine.deleteCustomMask(mask.id);
        this.selectMask(this.maskEngine.activeMaskId);
        this._updateDashboardStats();
        this._updateStorageStats();
        this.toast('Custom mask deleted.', 'info');
      });
      grid.appendChild(card);
    }

    // Bind filter pills once
    const filterWrap = document.getElementById('gallery-filters');
    if (filterWrap && !filterWrap.dataset.bound) {
      filterWrap.dataset.bound = '1';
      filterWrap.querySelectorAll('.pill').forEach((pill) => {
        pill.addEventListener('click', () => {
          filterWrap.querySelectorAll('.pill').forEach((p) => p.classList.remove('active'));
          pill.classList.add('active');
          this.galleryFilter = pill.dataset.filter;
          this._renderMaskGallery();
        });
      });
    }
  }

  /* ==========================================================================
     Live Face Studio
     ========================================================================== */
  _bindLiveStudio() {
    const startCam = async (facing = this.camera.facingMode, deviceId = null) => {
      this._hideBanner('live-status-banner');
      this.livePhotoImg = null;
      this.lastLiveVideoTime = -1;
      this.liveTracker.reset();
      this._resetExpressionDiagnostics();

      const res = await this.camera.start(facing, deviceId);
      if (!res.ok) {
        this._showBanner('live-status-banner', res.error);
        this.toast(res.error, 'error');
        return;
      }

      document.getElementById('live-empty-state').hidden = true;
      this.liveCanvas.width = this.liveVideo.videoWidth || 1280;
      this.liveCanvas.height = this.liveVideo.videoHeight || 720;
      this._populateCameraDevices();
      this._populateMicDevices();
      this._startLiveLoop();

      // Initialize MediaPipe AI asynchronously right after camera opens
      const aiOk = await this.ensureAIInitialized(false);
      if (aiOk) await this.faceEngine.ensureMode('VIDEO');
    };

    document.getElementById('btn-cam-start').addEventListener('click', () => startCam('user'));
    document.getElementById('btn-live-start-empty').addEventListener('click', () => startCam('user'));
    document.getElementById('btn-cam-front').addEventListener('click', () => startCam('user'));
    document.getElementById('btn-cam-back').addEventListener('click', () => startCam('environment'));
    document.getElementById('live-camera-select')?.addEventListener('change', (e) => {
      const id = e.target.value || null;
      if (id) startCam(this.camera.facingMode, id);
    });
    document.getElementById('live-mic-select')?.addEventListener('change', async (e) => {
      const id = e.target.value || null;
      this.camera.micDeviceId = id;
      if (this.camera.isMicActive()) {
        const res = await this.camera.startMicrophone(id);
        if (!res.ok) this.toast(res.error, 'error');
      }
    });
    document.getElementById('btn-mic-toggle')?.addEventListener('click', async () => {
      if (!this.camera.isMicActive()) {
        const hudMic = document.getElementById('live-hud-mic');
        const micLabel = document.getElementById('btn-mic-label');
        if (hudMic) hudMic.textContent = '...';
        if (micLabel) micLabel.textContent = 'Opening…';
        const res = await this.camera.startMicrophone(this.camera.micDeviceId);
        if (!res.ok) {
          this._showBanner('live-status-banner', res.error);
          this.toast(res.error, 'error');
          return;
        }
        this._hideBanner('live-status-banner');
        this.camera.setMicMuted(false);
        this._populateMicDevices();
        this.toast('Microphone enabled.', 'success');
      } else {
        const nextMuted = this.camera.setMicMuted(!this.camera.micMuted);
        this.liveRecordingSession?.syncMute?.(nextMuted);
        this.toast(nextMuted ? 'Microphone muted.' : 'Microphone unmuted.', 'info');
      }
    });
    const meshBtn = document.getElementById('btn-live-mesh');
    meshBtn?.addEventListener('click', () => {
      this.settings.showMeshWireframe = !this.settings.showMeshWireframe;
      meshBtn.setAttribute('aria-pressed', String(this.settings.showMeshWireframe));
      const setCb = document.getElementById('setting-show-mesh');
      if (setCb) setCb.checked = this.settings.showMeshWireframe;
      saveJSON(APP_CONFIG.storage.settingsKey, this.settings);
      this._refreshActiveCanvases();
    });
    const guidesBtn = document.getElementById('btn-live-guides');
    guidesBtn?.addEventListener('click', () => {
      this.settings.showCameraGuides = !this.settings.showCameraGuides;
      guidesBtn.setAttribute('aria-pressed', String(this.settings.showCameraGuides));
      saveJSON(APP_CONFIG.storage.settingsKey, this.settings);
      this._refreshActiveCanvases();
    });
    const pose3dBtn = document.getElementById('btn-live-3d');
    pose3dBtn?.addEventListener('click', () => {
      const next = this.maskEngine.params.perspective3D === false;
      this.maskEngine.setParams({ perspective3D: next });
      saveJSON(APP_CONFIG.storage.maskParamsKey, this.maskEngine.params);
      this._syncMaskControlValues();
      this._refreshActiveCanvases();
      this.toast(`3D Head Yaw/Pitch Perspective ${next ? 'enabled' : 'disabled'}.`, 'info');
    });

    // Mask ON/OFF preview toggle (keeps selected mask & settings intact)
    const maskToggleBtn = document.getElementById('btn-live-mask-toggle');
    const syncMaskVisUI = () => {
      const on = this.maskEngine.visible;
      if (maskToggleBtn) {
        maskToggleBtn.setAttribute('aria-pressed', String(on));
        maskToggleBtn.textContent = on ? 'Mask: ON' : 'Mask: OFF';
      }
      const pjMask = document.getElementById('pj-btn-mask');
      if (pjMask) {
        pjMask.setAttribute('aria-pressed', String(on));
        pjMask.textContent = on ? 'Mask: ON' : 'Mask: OFF';
      }
    };
    this._syncMaskVisUI = syncMaskVisUI;
    maskToggleBtn?.addEventListener('click', () => {
      this.maskEngine.setVisible(!this.maskEngine.visible);
      syncMaskVisUI();
      this._refreshActiveCanvases();
      this.toast(`Mask preview ${this.maskEngine.visible ? 'ON' : 'OFF'}.`, 'info');
    });

    // Quick custom PNG mask upload directly inside Live Studio
    const qPngInput = document.getElementById('live-quick-png-input');
    document.getElementById('btn-live-quick-png')?.addEventListener('click', () => qPngInput?.click());
    qPngInput?.addEventListener('change', async () => {
      const file = qPngInput.files?.[0];
      qPngInput.value = '';
      if (!file) return;
      const check = this.maskEngine.validateMaskFile(file);
      if (!check.ok) { this.toast(check.error, 'error'); return; }
      try {
        const dataUrl = await this.maskEngine.readFileAsDataURL(file);
        const name = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
        const saved = await this.maskEngine.saveCustomMask({ name, dataUrl });
        this.maskEngine.setVisible(true);
        syncMaskVisUI();
        this.selectMask(saved.id);
        this._updateDashboardStats();
        this._updateStorageStats();
        this.toast(`Uploaded & applied custom mask "${saved.name}".`, 'success');
      } catch (err) {
        this.toast(err.message, 'error');
      }
    });

    // Pre-Join Camera & Mask Preview Modal
    const pjDlg = document.getElementById('prejoin-dialog');
    const pjCanvas = document.getElementById('prejoin-canvas');
    const pjCtx = pjCanvas?.getContext('2d');
    const pjEmpty = document.getElementById('prejoin-empty');
    let pjRaf = null;

    const renderPrejoin = () => {
      if (!pjDlg?.open || !pjCtx) { pjRaf = null; return; }
      pjRaf = requestAnimationFrame(renderPrejoin);
      const hasFeed = this.camera.isActive || Boolean(this.livePhotoImg);
      if (pjEmpty) pjEmpty.hidden = hasFeed;
      const pjCamBtn = document.getElementById('pj-btn-cam');
      if (pjCamBtn) pjCamBtn.textContent = this.camera.isActive ? 'Stop Camera' : 'Start Camera';
      const pjMicBtn = document.getElementById('pj-btn-mic');
      if (pjMicBtn) {
        pjMicBtn.textContent = !this.camera.isMicActive()
          ? 'Mic: Off'
          : (this.camera.micMuted ? 'Mic: Muted' : 'Mic: On');
      }
      if (hasFeed) {
        pjCtx.clearRect(0, 0, pjCanvas.width, pjCanvas.height);
        pjCtx.drawImage(this.liveCanvas, 0, 0, pjCanvas.width, pjCanvas.height);
      }
    };

    document.getElementById('btn-prejoin-preview')?.addEventListener('click', () => {
      syncMaskVisUI();
      if (pjDlg && !pjDlg.open) {
        pjDlg.showModal?.();
        if (!pjRaf) renderPrejoin();
      }
    });
    document.getElementById('pj-btn-cam')?.addEventListener('click', () => {
      if (this.camera.isActive) document.getElementById('btn-cam-stop')?.click();
      else startCam('user');
    });
    document.getElementById('pj-btn-mic')?.addEventListener('click', () => {
      document.getElementById('btn-mic-toggle')?.click();
    });
    document.getElementById('pj-btn-mask')?.addEventListener('click', () => {
      maskToggleBtn?.click();
    });
    document.getElementById('pj-btn-ninja')?.addEventListener('click', () => {
      this.maskEngine.setVisible(true);
      syncMaskVisUI();
      this.selectMask('matte-black-ninja-cloth');
      this.toast('Matte Black Ninja Cloth mask applied (eyes visible).', 'success');
    });
    const closePj = () => {
      if (pjRaf) { cancelAnimationFrame(pjRaf); pjRaf = null; }
      if (pjDlg?.open) pjDlg.close();
    };
    document.getElementById('pj-btn-close')?.addEventListener('click', closePj);
    document.getElementById('pj-btn-enter')?.addEventListener('click', () => {
      closePj();
      this.switchView('live');
    });
    pjDlg?.addEventListener('close', () => {
      if (pjRaf) { cancelAnimationFrame(pjRaf); pjRaf = null; }
    });

    document.getElementById('btn-cam-stop').addEventListener('click', () => {
      if (this.liveRecordingSession) {
        this.exportEngine.stopLiveRecording();
      }
      this.camera.stop();
      this.livePhotoImg = null;
      this.lastLiveVideoTime = -1;
      this.liveLastFaces = [];
      this.liveTracker.reset();
      this._stopLiveLoop();
      this.liveCtx.setTransform(1, 0, 0, 1, 0, 0);
      this.liveCtx.clearRect(0, 0, this.liveCanvas.width, this.liveCanvas.height);
      this._resetExpressionDiagnostics();
      document.getElementById('live-empty-state').hidden = false;
      document.getElementById('live-hud-faces').textContent = '0';
      document.getElementById('live-hud-fps').textContent = '0';
    });

    // Test on Photo (allows real MediaPipe landmark detection even without a webcam!)
    const photoInput = document.getElementById('live-photo-input');
    document.getElementById('btn-live-photo-test').addEventListener('click', () => photoInput.click());
    photoInput.addEventListener('change', async () => {
      const file = photoInput.files?.[0];
      photoInput.value = '';
      if (!file) return;
      await this._loadPhotoTest(file);
    });

    // Screenshot capture
    document.getElementById('btn-live-screenshot').addEventListener('click', async () => {
      try {
        const res = await CameraManager.captureCanvasSnapshot(this.liveCanvas, 'sj-live-mask');
        this.toast(`Saved screenshot (${formatBytes(res.size)})`, 'success');
      } catch (err) {
        this.toast(err.message, 'error');
      }
    });

    // Live Record button
    const recBtn = document.getElementById('btn-live-record');
    recBtn.addEventListener('click', async () => {
      if (this.liveRecordingSession) {
        this.exportEngine.stopLiveRecording();
        return;
      }
      try {
        const wantAudio = document.getElementById('toggle-record-mic')?.checked !== false;
        let audioTrack = null;
        let expectAudio = wantAudio;

        if (wantAudio) {
          if (!this.camera.isMicActive()) {
            const micRes = await this.camera.startMicrophone(this.camera.micDeviceId);
            if (!micRes.ok) {
              this._showBanner('live-status-banner', micRes.error);
              const proceedVideoOnly = await this.confirmAction(
                'Microphone Unavailable',
                `${micRes.error}\n\nDo you want to record VIDEO ONLY (no audio track)?`
              );
              if (!proceedVideoOnly) {
                this.toast('Recording cancelled so audio is not lost.', 'warning');
                return;
              }
              expectAudio = false;
            } else {
              this._hideBanner('live-status-banner');
              this._populateMicDevices();
            }
          }
          audioTrack = expectAudio ? this.camera.getMicTrack() : null;
        }

        const cfg = this._pendingLiveExportConfig || {
          codec: null,
          resolutionKey: document.getElementById('export-res-select')?.value || 'source',
          qualityKey: document.getElementById('export-quality-select')?.value || 'medium',
          fps: Number(document.getElementById('export-fps-select')?.value) || 30,
          filename: document.getElementById('export-filename')?.value || 'sj-live-capture',
        };
        this._pendingLiveExportConfig = null;
        const session = this.exportEngine.startLiveRecording({
          sourceCanvas: this.liveCanvas,
          audioTrack,
          expectAudio,
          codec: cfg.codec,
          resolutionKey: cfg.resolutionKey,
          qualityKey: cfg.qualityKey,
          fps: cfg.fps,
          filename: cfg.filename,
        });
        this.liveRecordingSession = session;
        this.liveRecStartedAt = performance.now();
        recBtn.classList.add('is-recording');
        document.getElementById('btn-live-record-label').textContent = 'Stop Rec';
        document.getElementById('live-hud-rec').textContent = '00:00';
        const modeTxt = session.hasAudioTrack
          ? (this.camera.micMuted ? 'Video + Mic (MUTED)' : 'Video + Mic Audio')
          : 'Video Only';
        this.toast(`Recording started (${session.codec.container} • ${modeTxt}).`, 'info');

        const result = await session.donePromise;
        this.liveRecordingSession = null;
        this.liveRecStartedAt = null;
        recBtn.classList.remove('is-recording');
        document.getElementById('btn-live-record-label').textContent = 'Record';
        document.getElementById('live-hud-rec').textContent = 'OFF';
        this._presentExportResult(result);
        this.switchView('export');
        this.toast(`Recording verified & ready (${formatBytes(result.size)}).`, 'success');
      } catch (err) {
        this.liveRecordingSession = null;
        this.liveRecStartedAt = null;
        recBtn.classList.remove('is-recording');
        document.getElementById('btn-live-record-label').textContent = 'Record';
        document.getElementById('live-hud-rec').textContent = 'OFF';
        this.toast(err.message, 'error');
      }
    });

    // Landmarks HUD toggle
    const lmBtn = document.getElementById('btn-live-landmarks');
    lmBtn.addEventListener('click', () => {
      this.settings.showLandmarks = !this.settings.showLandmarks;
      lmBtn.setAttribute('aria-pressed', String(this.settings.showLandmarks));
      const setCb = document.getElementById('setting-show-landmarks');
      if (setCb) setCb.checked = this.settings.showLandmarks;
      saveJSON(APP_CONFIG.storage.settingsKey, this.settings);
      this._refreshActiveCanvases();
    });

    // Clear Mask
    document.getElementById('btn-live-clear-mask').addEventListener('click', () => {
      this.selectMask(null);
      this.toast('Mask cleared.', 'info');
    });

    // Manual preview toggle (for devices without camera/offline AI)
    document.getElementById('toggle-manual-overlay').addEventListener('change', (e) => {
      this.manualOverlay = e.target.checked;
      this._refreshActiveCanvases();
    });
  }

  async _loadPhotoTest(file) {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) && !/\.(png|jpe?g|webp)$/i.test(file.name)) {
      this.toast('Please upload a PNG, JPG, or WebP photo.', 'error');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      this.toast('Photo file exceeds the 15 MB limit.', 'error');
      return;
    }
    this.liveTracker.reset();
    this.liveLastFaces = [];
    this.lastLiveVideoTime = -1;
    this._resetExpressionDiagnostics();
    document.getElementById('diag-yaw').textContent = '0°';
    document.getElementById('diag-pitch').textContent = '0°';
    document.getElementById('diag-roll').textContent = '0°';
    document.getElementById('diag-latency').textContent = '—';
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = async () => {
      URL.revokeObjectURL(url);
      this.camera.stop();
      this.livePhotoImg = img;
      const maxW = 1280;
      const scale = img.naturalWidth > maxW ? maxW / img.naturalWidth : 1;
      this.liveCanvas.width = Math.round(img.naturalWidth * scale);
      this.liveCanvas.height = Math.round(img.naturalHeight * scale);
      document.getElementById('live-empty-state').hidden = true;
      document.getElementById('btn-live-screenshot').disabled = false;
      document.getElementById('diag-camera').textContent = 'Photo Mode';

      this._renderLivePhotoFrame();
      const ok = await this.ensureAIInitialized(true);
      if (ok) {
        const { faceLandmarks, faceBlendshapes, facialTransformationMatrixes } = await this.faceEngine.detectImage(img);
        this.liveLastFaces = this.liveTracker.update(faceLandmarks, this.liveCanvas.width, this.liveCanvas.height, performance.now(), faceBlendshapes, false, facialTransformationMatrixes);
        this._renderLivePhotoFrame();
        this._updateLiveFaceDiagnostics(this.liveLastFaces[0]);
        document.getElementById('live-hud-faces').textContent = String(this.liveLastFaces.length);
        if (this.liveLastFaces.length > 0) {
          this.toast(`Detected ${this.liveLastFaces.length} face(s) using MediaPipe.`, 'success');
        } else {
          this.toast('No faces detected in photo. Try a clearer front-facing portrait.', 'warning');
        }
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      this.toast('Could not decode image file.', 'error');
    };
    img.src = url;
  }

  _renderLivePhotoFrame() {
    if (!this.livePhotoImg) return;
    const w = this.liveCanvas.width;
    const h = this.liveCanvas.height;
    const facesToDraw = this._getFacesOrManualPreview(w, h);
    this.liveCtx.setTransform(1, 0, 0, 1, 0, 0);
    this.liveCtx.globalAlpha = 1;
    this.liveCtx.globalCompositeOperation = 'source-over';
    this.liveCtx.filter = 'none';
    this.liveCtx.shadowBlur = 0;
    this.liveCtx.clearRect(0, 0, w, h);
    this.effectsEngine.applyBackgroundBlurIfActive(
      this.liveCtx,
      (ctx) => ctx.drawImage(this.livePhotoImg, 0, 0, w, h),
      w,
      h,
      this.liveLastFaces
    );
    this.maskEngine.drawMasksOnFaces(this.liveCtx, facesToDraw);
    this.liveTracker.drawDebugOverlay(this.liveCtx, this.liveLastFaces, {
      showLandmarks: this.settings.showLandmarks,
      showBoundingBox: this.settings.showBoundingBox,
    });
    this.effectsEngine.applyPostEffects(this.liveCtx, w, h, performance.now());
  }

  _getFacesOrManualPreview(w, h) {
    if (this.liveLastFaces.length > 0) return this.liveLastFaces;
    if (!this.manualOverlay) return [];
    return [
      {
        id: 0,
        cx: w * 0.5,
        cy: h * 0.48,
        width: Math.min(w, h) * 0.36,
        height: Math.min(w, h) * 0.48,
        roll: 0,
        yaw: 0,
        pitch: 0,
      },
    ];
  }

  handleCameraState(state) {
    const startBtn = document.getElementById('btn-cam-start');
    const stopBtn = document.getElementById('btn-cam-stop');
    const shotBtn = document.getElementById('btn-live-screenshot');
    const recBtn = document.getElementById('btn-live-record');
    startBtn.disabled = state.active;
    stopBtn.disabled = !state.active;
    shotBtn.disabled = !state.active;
    recBtn.disabled = !state.active;
    document.getElementById('diag-camera').textContent = state.active
      ? `${state.facingMode === 'environment' ? 'Back' : 'Front'} (${state.width}×${state.height})`
      : 'Offline';
  }

  _startLiveLoop() {
    this._stopLiveLoop();
    const tick = () => {
      if (!this.camera.isActive) {
        this.liveRaf = null;
        return;
      }
      this.liveRaf = requestAnimationFrame(tick);

      if (this.liveVideo.readyState < 2 || !this.liveVideo.videoWidth || !this.liveVideo.videoHeight) return;

      // Dynamically sync canvas resolution to real video dimensions (prevents Android rotation/stretch bugs)
      let targetW = this.liveVideo.videoWidth;
      let targetH = this.liveVideo.videoHeight;
      if (this.settings.mobilePerfMode) {
        const maxDim = 960;
        const longSide = Math.max(targetW, targetH);
        if (longSide > maxDim) {
          const s = maxDim / longSide;
          targetW = Math.round(targetW * s);
          targetH = Math.round(targetH * s);
        }
      }
      if (this.liveCanvas.width !== targetW || this.liveCanvas.height !== targetH) {
        this.liveCanvas.width = targetW;
        this.liveCanvas.height = targetH;
        this.liveTracker.reset();
        this.lastLiveVideoTime = -1;
      }

      const w = this.liveCanvas.width;
      const h = this.liveCanvas.height;
      const now = performance.now();

      // Update live microphone input level bar
      const meter = document.getElementById('mic-level-fill');
      if (meter) meter.style.width = `${this.camera.getMicLevel()}%`;
      const shouldMirror = this.settings.mirrorCamera && this.camera.facingMode === 'user';

      // FPS counter
      this.liveFpsCounter.frames++;
      if (now - this.liveFpsCounter.lastAt >= 500) {
        this.liveFpsCounter.value = Math.round((this.liveFpsCounter.frames * 1000) / (now - this.liveFpsCounter.lastAt));
        this.liveFpsCounter.frames = 0;
        this.liveFpsCounter.lastAt = now;
        document.getElementById('live-hud-fps').textContent = String(this.liveFpsCounter.value);
      }

      // Real MediaPipe landmark + blendshape detection on every new camera frame
      const minInterval = this.settings.mobilePerfMode ? 48 : 0;
      const curVideoTime = this.liveVideo.currentTime;
      const isNewFrame = curVideoTime !== this.lastLiveVideoTime;
      if (this.faceEngine.isReady() && this.faceEngine.runningMode === 'VIDEO' && isNewFrame && now - this.liveLastDetectAt >= minInterval) {
        this.lastLiveVideoTime = curVideoTime;
        this.liveLastDetectAt = now;
        const { faceLandmarks, faceBlendshapes, facialTransformationMatrixes } = this.faceEngine.detectVideoFrame(this.liveVideo, now);
        const mirroredLandmarks = shouldMirror
          ? faceLandmarks.map((face) => face.map((pt) => ({ ...pt, x: 1 - pt.x })))
          : faceLandmarks;
        // Feed real 3D transformation matrices + blendshapes + landmarks into tracker
        this.liveLastFaces = this.liveTracker.update(mirroredLandmarks, w, h, now, faceBlendshapes, shouldMirror, facialTransformationMatrixes);
      }

      const drawCamFrame = (ctx) => {
        ctx.save();
        if (shouldMirror) {
          ctx.translate(w, 0);
          ctx.scale(-1, 1);
        }
        ctx.drawImage(this.liveVideo, 0, 0, w, h);
        ctx.restore();
      };

      const facesToDraw = this._getFacesOrManualPreview(w, h);
      // Hard-reset canvas state & clear previous frame completely before drawing new frame
      this.liveCtx.setTransform(1, 0, 0, 1, 0, 0);
      this.liveCtx.globalAlpha = 1;
      this.liveCtx.globalCompositeOperation = 'source-over';
      this.liveCtx.filter = 'none';
      this.liveCtx.shadowBlur = 0;
      this.liveCtx.clearRect(0, 0, w, h);
      this.effectsEngine.applyBackgroundBlurIfActive(this.liveCtx, drawCamFrame, w, h, this.liveLastFaces);
      this.maskEngine.drawMasksOnFaces(this.liveCtx, facesToDraw);
      this.liveTracker.drawDebugOverlay(this.liveCtx, this.liveLastFaces, {
        showLandmarks: this.settings.showLandmarks,
        showMeshWireframe: this.settings.showMeshWireframe,
        showBoundingBox: this.settings.showBoundingBox,
      });
      this.effectsEngine.applyPostEffects(this.liveCtx, w, h, now);
      if (this.settings.showCameraGuides) {
        CameraManager.drawFramingGuides(this.liveCtx, w, h);
      }
      if (this.liveRecordingSession && this.liveRecStartedAt) {
        const secs = Math.floor((now - this.liveRecStartedAt) / 1000);
        const mm = String(Math.floor(secs / 60)).padStart(2, '0');
        const ss = String(secs % 60).padStart(2, '0');
        document.getElementById('live-hud-rec').textContent = `${mm}:${ss}`;
      }
      document.getElementById('diag-latency').textContent = this.faceEngine.lastLatencyMs > 0 ? `${this.faceEngine.lastLatencyMs} ms` : '—';

      document.getElementById('live-hud-faces').textContent = String(this.liveLastFaces.length);
      this._updateLiveFaceDiagnostics(this.liveLastFaces[0] || null);
    };
    this.liveRaf = requestAnimationFrame(tick);
  }

  _stopLiveLoop() {
    if (this.liveRaf) {
      cancelAnimationFrame(this.liveRaf);
      this.liveRaf = null;
    }
  }

  /* ==========================================================================
     Video Editor Binding
     ========================================================================== */
  _bindVideoEditor() {
    const fileInput = document.getElementById('video-file-input');
    const triggerUpload = () => fileInput.click();
    document.getElementById('btn-video-upload').addEventListener('click', triggerUpload);
    document.getElementById('btn-video-upload-empty').addEventListener('click', triggerUpload);

    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (!file) return;
      await this._loadVideoFile(file);
    });

    // Drag & drop directly onto stage
    const stage = document.getElementById('video-stage');
    stage.addEventListener('dragover', (e) => { e.preventDefault(); });
    stage.addEventListener('drop', async (e) => {
      e.preventDefault();
      const file = e.dataTransfer?.files?.[0];
      if (file) await this._loadVideoFile(file);
    });

    document.getElementById('btn-video-play').addEventListener('click', () => this.videoEditor.togglePlay());
    document.getElementById('btn-video-step-back').addEventListener('click', () => this.videoEditor.stepFrame(-1));
    document.getElementById('btn-video-step-fwd').addEventListener('click', () => this.videoEditor.stepFrame(1));

    const muteBtn = document.getElementById('btn-video-mute');
    muteBtn.addEventListener('click', () => {
      const next = !this.audioEngine.masterMuted;
      this.audioEngine.setMasterMute(next);
      muteBtn.setAttribute('aria-pressed', String(next));
      document.getElementById('audio-master-mute').checked = next;
    });

    document.getElementById('video-speed-select').addEventListener('change', (e) => {
      this.videoEditor.setSpeed(e.target.value);
    });

    document.getElementById('btn-video-compare')?.addEventListener('click', (e) => {
      const btn = e.currentTarget;
      const next = !this.videoEditor.compareMode;
      this.videoEditor.setCompareMode(next);
      btn.setAttribute('aria-pressed', String(next));
      document.getElementById('video-compare-bar').hidden = !next;
    });
    const compareRange = document.getElementById('video-compare-range');
    compareRange?.addEventListener('input', () => {
      this.videoEditor.setCompareSplit(Number(compareRange.value) / 100);
      document.getElementById('video-compare-out').textContent = `${compareRange.value}%`;
    });

    const loopBtn = document.getElementById('btn-video-loop');
    loopBtn.addEventListener('click', () => {
      const next = !this.videoEditor.loop;
      this.videoEditor.setLoop(next);
      loopBtn.setAttribute('aria-pressed', String(next));
      loopBtn.textContent = `Loop: ${next ? 'On' : 'Off'}`;
    });

    document.getElementById('btn-video-clear-mask').addEventListener('click', () => {
      this.selectMask(null);
    });

    // Trim controls
    document.getElementById('btn-trim-set-start').addEventListener('click', () => {
      this.timeline.setTrim(this.editorVideo.currentTime, this.timeline.trimEnd);
    });
    document.getElementById('btn-trim-set-end').addEventListener('click', () => {
      this.timeline.setTrim(this.timeline.trimStart, this.editorVideo.currentTime);
    });
    document.getElementById('btn-trim-reset').addEventListener('click', () => {
      this.timeline.resetTrim();
    });
    document.getElementById('input-trim-start').addEventListener('change', (e) => {
      this.timeline.setTrim(Number(e.target.value), this.timeline.trimEnd);
    });
    document.getElementById('input-trim-end').addEventListener('change', (e) => {
      this.timeline.setTrim(this.timeline.trimStart, Number(e.target.value));
    });

    // Synced Volume sliders inside Video Editor
    const origVol = document.getElementById('video-orig-vol');
    const bgmVol = document.getElementById('video-bgm-vol');
    origVol.addEventListener('input', () => {
      this.audioEngine.setOriginalVolume(origVol.value);
      document.getElementById('video-orig-vol-out').textContent = `${origVol.value}%`;
      const mirror = document.getElementById('audio-orig-volume');
      mirror.value = origVol.value;
      syncRangeProgress(mirror);
      document.getElementById('audio-orig-volume-out').textContent = `${origVol.value}%`;
    });
    bgmVol.addEventListener('input', () => {
      this.audioEngine.setBackgroundVolume(bgmVol.value);
      document.getElementById('video-bgm-vol-out').textContent = `${bgmVol.value}%`;
      const mirror = document.getElementById('audio-bgm-volume');
      mirror.value = bgmVol.value;
      syncRangeProgress(mirror);
      document.getElementById('audio-bgm-volume-out').textContent = `${bgmVol.value}%`;
    });
  }

  async _loadVideoFile(file) {
    this._hideBanner('video-status-banner');
    try {
      await this.ensureAIInitialized(false);
      await this.faceEngine.ensureMode('VIDEO');
      await this.videoEditor.loadVideo(file);
      this.toast(`Loaded "${file.name}" for face-tracked editing.`, 'success');
    } catch (err) {
      this._showBanner('video-status-banner', err.message);
      this.toast(err.message, 'error');
    }
  }

  handleVideoMeta(meta) {
    document.getElementById('video-empty-state').hidden = true;
    ['btn-video-play', 'btn-video-step-back', 'btn-video-step-fwd', 'btn-video-mute',
      'btn-trim-set-start', 'btn-trim-set-end', 'btn-trim-reset',
      'input-trim-start', 'input-trim-end'].forEach((id) => {
      document.getElementById(id).disabled = false;
    });

    document.getElementById('vid-info-name').textContent = meta.name;
    document.getElementById('vid-info-res').textContent = `${meta.width}×${meta.height}`;
    document.getElementById('vid-info-size').textContent = formatBytes(meta.size);
    document.getElementById('vid-info-type').textContent = meta.type;
    document.getElementById('tl-duration').textContent = formatTimecode(meta.duration);
    this.updateTimelineReadouts();
    this._updateDashboardStats();
    this._updateExportChecklist();
    this._updateExportEstimate();
  }

  handleVideoFrameStats({ currentTime, faces, trackState }) {
    document.getElementById('video-hud-time').textContent = formatTimecode(currentTime);
    document.getElementById('video-hud-faces').textContent = String(faces);
    document.getElementById('video-hud-track').textContent = trackState;
    document.getElementById('tl-current').textContent = formatTimecode(currentTime);
  }

  handleVideoPlayState(playing) {
    document.getElementById('video-play-label').textContent = playing ? 'Pause' : 'Play';
    document.getElementById('video-play-icon').innerHTML = playing
      ? '<rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/>'
      : '<polygon points="5 3 19 12 5 21 5 3"/>';
  }

  updateTimelineReadouts() {
    const { trimStart, trimEnd, currentTime } = this.timeline;
    document.getElementById('tl-current').textContent = formatTimecode(currentTime);
    document.getElementById('tl-trim-range').textContent = `${formatTimecode(trimStart)} – ${formatTimecode(trimEnd)}`;
    document.getElementById('input-trim-start').value = trimStart.toFixed(1);
    document.getElementById('input-trim-end').value = trimEnd.toFixed(1);
    document.getElementById('output-trim-length').value = formatTimecode(Math.max(0, trimEnd - trimStart));
    this._updateExportEstimate();
  }

  /* ==========================================================================
     Custom Mask Studio
     ========================================================================== */
  _bindCustomMaskStudio() {
    const dropzone = document.getElementById('custom-mask-dropzone');
    const fileInput = document.getElementById('custom-mask-input');
    const form = document.getElementById('custom-upload-form');
    const previewImg = document.getElementById('custom-upload-preview');
    const nameInput = document.getElementById('custom-mask-name');

    const handleFile = async (file) => {
      const check = this.maskEngine.validateMaskFile(file);
      if (!check.ok) {
        this.toast(check.error, 'error');
        return;
      }
      try {
        const dataUrl = await this.maskEngine.readFileAsDataURL(file);
        this.pendingCustomMaskData = dataUrl;
        previewImg.src = dataUrl;
        nameInput.value = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
        form.hidden = false;
      } catch (err) {
        this.toast(err.message, 'error');
      }
    };

    dropzone.addEventListener('click', () => fileInput.click());
    dropzone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); }
    });
    dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('dragover'); });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
      if (e.dataTransfer?.files?.[0]) handleFile(e.dataTransfer.files[0]);
    });
    fileInput.addEventListener('change', () => {
      if (fileInput.files?.[0]) handleFile(fileInput.files[0]);
      fileInput.value = '';
    });

    document.getElementById('btn-save-custom-mask').addEventListener('click', async () => {
      if (!this.pendingCustomMaskData) return;
      try {
        const saved = await this.maskEngine.saveCustomMask({
          name: nameInput.value,
          dataUrl: this.pendingCustomMaskData,
        });
        this.pendingCustomMaskData = null;
        form.hidden = true;
        this.selectMask(saved.id);
        this._updateDashboardStats();
        this._updateStorageStats();
        this.toast(`Saved "${saved.name}" to IndexedDB and applied.`, 'success');
      } catch (err) {
        this.toast(err.message, 'error');
      }
    });

    document.getElementById('btn-cancel-custom-mask').addEventListener('click', () => {
      this.pendingCustomMaskData = null;
      form.hidden = true;
    });

    // Mask Fit Presets
    const presetRow = document.getElementById('mask-fit-presets');
    if (presetRow) {
      presetRow.innerHTML = '';
      for (const preset of APP_CONFIG.maskFitPresets) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'pill';
        b.textContent = preset.label;
        b.addEventListener('click', () => {
          this.maskEngine.setParams(preset.patch);
          saveJSON(APP_CONFIG.storage.maskParamsKey, this.maskEngine.params);
          this._syncMaskControlValues();
          this._refreshActiveCanvases();
          this.toast(`Applied "${preset.label}" fit preset.`, 'info');
        });
        presetRow.appendChild(b);
      }
    }

    // Export Customized Mask as transparent PNG
    document.getElementById('btn-export-custom-mask-png')?.addEventListener('click', async () => {
      try {
        const res = await this.maskEngine.exportCustomizedMaskPNG();
        this.toast(`Exported ${res.filename} (${formatBytes(res.size)})`, 'success');
      } catch (err) {
        this.toast(err.message, 'error');
      }
    });

    // Interactive Drag-to-Position on Calibration Canvas
    const cal = this.customPreviewCanvas;
    let dragging = false;
    let startPt = null;
    let startOff = null;
    cal.addEventListener('pointerdown', (e) => {
      if (!this.maskEngine.activeMaskId) return;
      dragging = true;
      cal.style.cursor = 'grabbing';
      startPt = { x: e.clientX, y: e.clientY };
      startOff = { x: this.maskEngine.params.offsetX, y: this.maskEngine.params.offsetY };
      cal.setPointerCapture?.(e.pointerId);
    });
    cal.addEventListener('pointermove', (e) => {
      if (!dragging || !startPt) return;
      const rect = cal.getBoundingClientRect();
      const sx = cal.width / Math.max(1, rect.width);
      const sy = cal.height / Math.max(1, rect.height);
      const nx = Math.max(-150, Math.min(150, Math.round(startOff.x + (e.clientX - startPt.x) * sx)));
      const ny = Math.max(-150, Math.min(150, Math.round(startOff.y + (e.clientY - startPt.y) * sy)));
      this.maskEngine.setParams({ offsetX: nx, offsetY: ny });
      saveJSON(APP_CONFIG.storage.maskParamsKey, this.maskEngine.params);
      this._syncMaskControlValues();
      this.maskEngine.renderCalibrationPreview(cal);
    });
    const endDrag = () => { dragging = false; cal.style.cursor = 'grab'; };
    cal.addEventListener('pointerup', endDrag);
    cal.addEventListener('pointercancel', endDrag);
  }

  /* ==========================================================================
     Effects Studio
     ========================================================================== */
  _renderEffectsUI() {
    const list = document.getElementById('effects-controls-list');
    const quick = document.getElementById('video-quick-effects');
    const filterGrid = document.getElementById('color-filter-grid');

    list.innerHTML = '';
    quick.innerHTML = '';

    for (const def of EFFECT_DEFINITIONS) {
      const st = this.effectsEngine.getState()[def.key];
      const row = document.createElement('div');
      row.className = 'effect-row';
      row.innerHTML = `
        <div class="effect-row-top">
          <label><input type="checkbox" data-fx-toggle="${def.key}" ${st.enabled ? 'checked' : ''}><span>${def.label}</span></label>
          <output class="mono-cyan" id="fx-out-${def.key}">${st.intensity}%</output>
        </div>
        <div class="effect-row-sub">${def.desc}</div>
        <input type="range" data-fx-range="${def.key}" min="0" max="100" value="${st.intensity}" aria-label="${def.label} intensity">
      `;
      const cb = row.querySelector(`[data-fx-toggle="${def.key}"]`);
      const rg = row.querySelector(`[data-fx-range="${def.key}"]`);
      syncRangeProgress(rg);

      cb.addEventListener('change', () => {
        this.effectsEngine.toggleEffect(def.key, cb.checked);
        this._persistEffects();
      });
      rg.addEventListener('input', () => {
        this.effectsEngine.setEffectIntensity(def.key, rg.value);
        syncRangeProgress(rg);
        document.getElementById(`fx-out-${def.key}`).textContent = `${rg.value}%`;
        if (!cb.checked && Number(rg.value) > 0) {
          cb.checked = true;
          this.effectsEngine.toggleEffect(def.key, true);
        }
        this._persistEffects();
      });
      list.appendChild(row);

      // Quick chips in Video Editor
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `fx-chip ${st.enabled ? 'active' : ''}`;
      chip.dataset.fxChip = def.key;
      chip.textContent = def.label.replace(' Effect', '');
      chip.addEventListener('click', () => {
        const next = !this.effectsEngine.getState()[def.key].enabled;
        this.effectsEngine.toggleEffect(def.key, next);
        this._persistEffects();
        this._syncEffectsUI();
      });
      quick.appendChild(chip);
    }

    // Color Filters grid
    filterGrid.innerHTML = '';
    for (const f of COLOR_FILTERS) {
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = `filter-tile ${this.effectsEngine.getState().colorFilter === f.id ? 'active' : ''}`;
      tile.dataset.colorFilter = f.id;
      tile.innerHTML = `<div class="filter-tile-swatch" style="background:${f.swatch}"></div><span>${f.name}</span>`;
      tile.addEventListener('click', () => {
        this.effectsEngine.setState({ colorFilter: f.id });
        this._persistEffects();
        this._syncEffectsUI();
      });
      filterGrid.appendChild(tile);
    }

    const fInt = document.getElementById('fx-filter-intensity');
    fInt.value = this.effectsEngine.getState().filterIntensity;
    syncRangeProgress(fInt);
    document.getElementById('fx-filter-intensity-out').textContent = `${fInt.value}%`;
    fInt.addEventListener('input', () => {
      this.effectsEngine.setState({ filterIntensity: Number(fInt.value) });
      document.getElementById('fx-filter-intensity-out').textContent = `${fInt.value}%`;
      this._persistEffects();
    });

    const presetRow = document.getElementById('fx-preset-row');
    if (presetRow) {
      presetRow.innerHTML = '';
      for (const p of APP_CONFIG.fxPresets) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'pill';
        b.textContent = p.label;
        b.addEventListener('click', () => {
          this.effectsEngine.applyPreset(p.id);
          this._persistEffects();
          this._syncEffectsUI();
          this.toast(`Applied FX preset: ${p.label}`, 'success');
        });
        presetRow.appendChild(b);
      }
    }

    const pulseCb = document.getElementById('toggle-neon-pulse');
    if (pulseCb) {
      pulseCb.checked = Boolean(this.effectsEngine.getState().neonPulse);
      pulseCb.addEventListener('change', () => {
        this.effectsEngine.setState({ neonPulse: pulseCb.checked });
        this._persistEffects();
      });
    }

    const scanCb = document.getElementById('toggle-scanlines');
    scanCb.checked = Boolean(this.effectsEngine.getState().scanlines);
    scanCb.addEventListener('change', () => {
      this.effectsEngine.setState({ scanlines: scanCb.checked });
      this._persistEffects();
    });

    document.getElementById('btn-reset-effects').addEventListener('click', () => {
      this.effectsEngine.reset();
      this._persistEffects();
      this._syncEffectsUI();
      this.toast('All visual effects reset.', 'info');
    });
  }

  _syncEffectsUI() {
    const s = this.effectsEngine.getState();
    for (const def of EFFECT_DEFINITIONS) {
      const st = s[def.key];
      const cb = document.querySelector(`[data-fx-toggle="${def.key}"]`);
      const rg = document.querySelector(`[data-fx-range="${def.key}"]`);
      const chip = document.querySelector(`[data-fx-chip="${def.key}"]`);
      const out = document.getElementById(`fx-out-${def.key}`);
      if (cb) cb.checked = st.enabled;
      if (rg) { rg.value = st.intensity; syncRangeProgress(rg); }
      if (out) out.textContent = `${st.intensity}%`;
      if (chip) chip.classList.toggle('active', st.enabled);
    }
    document.querySelectorAll('[data-color-filter]').forEach((t) => {
      t.classList.toggle('active', t.dataset.colorFilter === s.colorFilter);
    });
    const fInt = document.getElementById('fx-filter-intensity');
    fInt.value = s.filterIntensity;
    syncRangeProgress(fInt);
    document.getElementById('fx-filter-intensity-out').textContent = `${s.filterIntensity}%`;
    const pulseCbSync = document.getElementById('toggle-neon-pulse');
    if (pulseCbSync) pulseCbSync.checked = Boolean(s.neonPulse);
    document.getElementById('toggle-scanlines').checked = Boolean(s.scanlines);
  }

  _persistEffects() {
    saveJSON(APP_CONFIG.storage.effectsKey, this.effectsEngine.getState());
    this._refreshActiveCanvases();
  }

  _createStudioPortraitBackdrop() {
    const c = document.createElement('canvas');
    c.width = 960;
    c.height = 540;
    const ctx = c.getContext('2d');
    const bg = ctx.createRadialGradient(480, 230, 40, 480, 270, 560);
    bg.addColorStop(0, '#102542');
    bg.addColorStop(0.55, '#07111f');
    bg.addColorStop(1, '#020408');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, c.width, c.height);

    // Subtle studio lighting rings
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.14)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(480, 250, 185, 0, Math.PI * 2);
    ctx.stroke();

    // Stylized head silhouette for effect previews
    ctx.fillStyle = '#0d1a2c';
    ctx.beginPath();
    ctx.ellipse(480, 470, 210, 140, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(480, 245, 98, 128, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0, 200, 255, 0.35)';
    ctx.stroke();
    return c;
  }

  _startEffectsPreviewLoop() {
    this._stopEffectsPreviewLoop();
    const ctx = this.fxPreviewCanvas.getContext('2d');
    const w = this.fxPreviewCanvas.width;
    const h = this.fxPreviewCanvas.height;

    const tick = (now) => {
      if (this.activeView !== 'effects') return;
      this.fxPreviewRaf = requestAnimationFrame(tick);

      let sourceCanvas = this.samplePortraitCanvas;
      let isSynthetic = true;
      if (this.camera.isActive || this.livePhotoImg) {
        sourceCanvas = this.liveCanvas;
        isSynthetic = false;
      } else if (this.videoEditor.isLoaded) {
        sourceCanvas = this.editorCanvas;
        isSynthetic = false;
      }

      document.getElementById('fx-source-badge').textContent = isSynthetic
        ? 'Studio Preview Backdrop'
        : this.camera.isActive
          ? 'Live Camera Feed'
          : 'Active Video/Photo';

      ctx.clearRect(0, 0, w, h);
      if (isSynthetic) {
        this.effectsEngine.applyBackgroundBlurIfActive(ctx, (c) => c.drawImage(sourceCanvas, 0, 0, w, h), w, h, []);
        this.maskEngine.drawMaskOnFace(ctx, { cx: w / 2, cy: 245, width: 196, height: 256, roll: 0, yaw: 0, pitch: 0 });
        this.effectsEngine.applyPostEffects(ctx, w, h, now);
      } else {
        ctx.drawImage(sourceCanvas, 0, 0, w, h);
      }
    };
    this.fxPreviewRaf = requestAnimationFrame(tick);
  }

  _stopEffectsPreviewLoop() {
    if (this.fxPreviewRaf) {
      cancelAnimationFrame(this.fxPreviewRaf);
      this.fxPreviewRaf = null;
    }
  }

  /* ==========================================================================
     Audio Studio Binding
     ========================================================================== */
  _bindAudioStudio() {
    const dropzone = document.getElementById('audio-dropzone');
    const input = document.getElementById('audio-file-input');

    const loadTrack = async (file) => {
      try {
        const meta = await this.audioEngine.loadBackgroundMusic(file);
        document.getElementById('audio-track-card').hidden = false;
        document.getElementById('audio-track-name').textContent = meta.name;
        document.getElementById('audio-track-meta').textContent = `${formatTimecode(meta.duration)} • ${formatBytes(meta.size)}`;
        document.getElementById('video-bgm-name').textContent = `Music: ${meta.name}`;
        this.audioEngine.renderIdleVisualizer();
        this.toast(`Loaded audio track "${meta.name}".`, 'success');
      } catch (err) {
        this.toast(err.message, 'error');
      }
    };

    dropzone.addEventListener('click', () => input.click());
    dropzone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); }
    });
    dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('dragover'); });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
      if (e.dataTransfer?.files?.[0]) loadTrack(e.dataTransfer.files[0]);
    });
    input.addEventListener('change', () => {
      if (input.files?.[0]) loadTrack(input.files[0]);
      input.value = '';
    });

    this.audioEngine.onTrackChange = ({ playing }) => {
      document.getElementById('btn-audio-preview').textContent = playing ? 'Pause Preview' : 'Play Preview';
    };
    this.audioEngine.onTimeUpdate = (cur, dur) => {
      document.getElementById('audio-time-readout').textContent = `${formatTimecode(cur)} / ${formatTimecode(dur)}`;
      const sl = document.getElementById('audio-seek-slider');
      if (sl && dur > 0) {
        sl.disabled = false;
        sl.max = String(dur);
        sl.value = String(cur);
        syncRangeProgress(sl);
        document.getElementById('audio-seek-out').textContent = formatTimecode(cur);
      }
    };

    document.getElementById('btn-audio-preview').addEventListener('click', async () => {
      try {
        await this.audioEngine.togglePreview();
      } catch (err) {
        this.toast(err.message, 'error');
      }
    });

    document.getElementById('btn-audio-remove').addEventListener('click', () => {
      this.audioEngine.removeBackgroundMusic();
      document.getElementById('audio-track-card').hidden = true;
      document.getElementById('video-bgm-name').textContent = 'No music track loaded';
      const sl = document.getElementById('audio-seek-slider');
      if (sl) { sl.disabled = true; sl.value = '0'; syncRangeProgress(sl); }
      document.getElementById('audio-seek-out').textContent = '00:00.00';
      document.getElementById('audio-time-readout').textContent = '00:00.00 / 00:00.00';
      this.audioEngine.renderIdleVisualizer();
      this._updateExportChecklist();
      this.toast('Background audio removed.', 'info');
    });

    const origVol = document.getElementById('audio-orig-volume');
    const bgmVol = document.getElementById('audio-bgm-volume');
    const offset = document.getElementById('audio-bgm-offset');

    origVol.addEventListener('input', () => {
      this.audioEngine.setOriginalVolume(origVol.value);
      document.getElementById('audio-orig-volume-out').textContent = `${origVol.value}%`;
      const mirror = document.getElementById('video-orig-vol');
      mirror.value = origVol.value;
      syncRangeProgress(mirror);
      document.getElementById('video-orig-vol-out').textContent = `${origVol.value}%`;
    });
    bgmVol.addEventListener('input', () => {
      this.audioEngine.setBackgroundVolume(bgmVol.value);
      document.getElementById('audio-bgm-volume-out').textContent = `${bgmVol.value}%`;
      const mirror = document.getElementById('video-bgm-vol');
      mirror.value = bgmVol.value;
      syncRangeProgress(mirror);
      document.getElementById('video-bgm-vol-out').textContent = `${bgmVol.value}%`;
    });
    offset.addEventListener('input', () => {
      this.audioEngine.setMusicOffset(offset.value);
      document.getElementById('audio-bgm-offset-out').textContent = `${Number(offset.value).toFixed(1)}s`;
    });
    document.getElementById('audio-master-mute').addEventListener('change', (e) => {
      this.audioEngine.setMasterMute(e.target.checked);
      document.getElementById('btn-video-mute').setAttribute('aria-pressed', String(e.target.checked));
    });
    document.getElementById('audio-bgm-loop').addEventListener('change', (e) => {
      this.audioEngine.setLoop(e.target.checked);
    });
    const seekSl = document.getElementById('audio-seek-slider');
    seekSl?.addEventListener('input', () => {
      this.audioEngine.seekPreview(seekSl.value);
      document.getElementById('audio-seek-out').textContent = formatTimecode(seekSl.value);
    });
    const bassSl = document.getElementById('audio-eq-bass');
    bassSl?.addEventListener('input', () => {
      this.audioEngine.setBass(bassSl.value);
      document.getElementById('audio-eq-bass-out').textContent = `${Number(bassSl.value) > 0 ? '+' : ''}${bassSl.value} dB`;
    });
    const trebleSl = document.getElementById('audio-eq-treble');
    trebleSl?.addEventListener('input', () => {
      this.audioEngine.setTreble(trebleSl.value);
      document.getElementById('audio-eq-treble-out').textContent = `${Number(trebleSl.value) > 0 ? '+' : ''}${trebleSl.value} dB`;
    });
    const fadeSl = document.getElementById('audio-fade-sec');
    fadeSl?.addEventListener('input', () => {
      this.audioEngine.setFadeDuration(fadeSl.value);
      document.getElementById('audio-fade-sec-out').textContent = `${Number(fadeSl.value).toFixed(1)}s`;
    });

    document.getElementById('btn-audio-sync-test').addEventListener('click', () => {
      if (!this.videoEditor.isLoaded) {
        this.toast('Upload a video in Video Editor first to preview A/V sync.', 'warning');
        return;
      }
      this.switchView('video');
      this.videoEditor.play();
    });
  }

  /* ==========================================================================
     Export Studio Binding
     ========================================================================== */
  _probeAndRenderCodecs() {
    this.supportedCodecs = this.exportEngine.probeSupportedCodecs();
    const listEl = document.getElementById('codec-probe-list');
    const selectEl = document.getElementById('export-format-select');

    listEl.innerHTML = '';
    selectEl.innerHTML = '';

    let supportedCount = 0;
    let hasMP4 = false;

    for (const c of this.supportedCodecs) {
      if (c.supported) {
        supportedCount++;
        if (c.container === 'MP4') hasMP4 = true;
      }
      const li = document.createElement('li');
      li.className = 'codec-item';
      li.innerHTML = `
        <span class="codec-name">${c.label}</span>
        <span class="${c.supported ? 'codec-yes' : 'codec-no'}">${c.supported ? 'Supported' : 'Unavailable'}</span>
      `;
      listEl.appendChild(li);

      const opt = document.createElement('option');
      opt.value = c.id;
      opt.disabled = !c.supported;
      opt.textContent = c.supported ? c.label : `${c.label} — unavailable in this browser`;
      selectEl.appendChild(opt);
    }

    const firstSupported = this.supportedCodecs.find((c) => c.supported);
    if (firstSupported) selectEl.value = firstSupported.id;

    document.getElementById('dash-codec-status').textContent = supportedCount > 0 ? `${supportedCount} Ready` : 'None';
    document.getElementById('dash-codec-detail').textContent =
      supportedCount === 0
        ? 'MediaRecorder unsupported'
        : hasMP4
          ? 'WebM & MP4 encoder available'
          : 'WebM ready (MP4 unavailable)';
  }

  _bindExportStudio() {
    const startBtn = document.getElementById('btn-start-export');
    const cancelBtn = document.getElementById('btn-cancel-export');
    const progressBox = document.getElementById('export-progress-box');
    const fill = document.getElementById('export-progress-fill');
    const bar = document.getElementById('export-progress-bar');
    const pctEl = document.getElementById('export-progress-pct');
    const stageEl = document.getElementById('export-progress-stage');
    const timeEl = document.getElementById('export-progress-time');

    startBtn.addEventListener('click', async () => {
      this._hideBanner('export-error-banner');
      const source = document.getElementById('export-source-select').value;
      const codecId = document.getElementById('export-format-select').value;
      const codec = this.supportedCodecs.find((c) => c.id === codecId && c.supported);

      if (!codec) {
        this._showBanner('export-error-banner', 'No compatible browser video encoder is available.');
        return;
      }

      if (source === 'live') {
        if (!this.camera.isActive) {
          this._showBanner('export-error-banner', 'Start the camera in Live Face Studio first, then click Record.');
          return;
        }
        this._pendingLiveExportConfig = {
          codec,
          resolutionKey: document.getElementById('export-res-select').value,
          qualityKey: document.getElementById('export-quality-select').value,
          fps: Number(document.getElementById('export-fps-select').value) || 30,
          filename: document.getElementById('export-filename').value || 'sj-live-capture',
        };
        this.switchView('live');
        document.getElementById('btn-live-record').click();
        return;
      }

      if (!this.videoEditor.isLoaded) {
        this._showBanner('export-error-banner', 'Please upload a video in the Video Editor before exporting.');
        return;
      }

      startBtn.disabled = true;
      cancelBtn.hidden = false;
      progressBox.hidden = false;
      document.getElementById('export-result-panel').hidden = true;

      try {
        const result = await this.exportEngine.exportEditedVideo({
          videoEditor: this.videoEditor,
          audioEngine: this.audioEngine,
          codec,
          resolutionKey: document.getElementById('export-res-select').value,
          qualityKey: document.getElementById('export-quality-select').value,
          fps: Number(document.getElementById('export-fps-select').value) || 30,
          filename: document.getElementById('export-filename').value,
          onProgress: ({ stage, percent, elapsed, total, etaSec }) => {
            const p = Math.round(percent);
            fill.style.width = `${p}%`;
            bar.setAttribute('aria-valuenow', String(p));
            pctEl.textContent = `${p}%`;
            stageEl.textContent = stage;
            timeEl.textContent = `${formatTimecode(elapsed)} / ${formatTimecode(total)}`;
            const etaEl = document.getElementById('export-progress-eta');
            if (etaEl) etaEl.textContent = etaSec == null ? 'ETA: calculating…' : `ETA: ${Math.ceil(etaSec)}s remaining`;
          },
        });
        this._presentExportResult(result);
        this.toast(`Export verified! Ready to download (${formatBytes(result.size)}).`, 'success');
      } catch (err) {
        this._showBanner('export-error-banner', err.message);
        this.toast(err.message, 'error');
      } finally {
        startBtn.disabled = false;
        cancelBtn.hidden = true;
        progressBox.hidden = true;
      }
    });

    cancelBtn.addEventListener('click', () => {
      this.exportEngine.cancel();
    });

    ['export-quality-select', 'export-res-select', 'export-source-select'].forEach((id) => {
      document.getElementById(id)?.addEventListener('change', () => {
        this._updateExportEstimate();
        this._updateExportChecklist();
      });
    });
    document.getElementById('btn-clear-history')?.addEventListener('click', () => {
      this.exportEngine.clearHistory();
      this._renderExportHistory();
      this.toast('Session export history cleared.', 'info');
    });

    document.getElementById('btn-clear-export').addEventListener('click', () => {
      const player = document.getElementById('export-preview-player');
      player.pause();
      player.removeAttribute('src');
      document.getElementById('export-result-panel').hidden = true;
    });

    document.getElementById('btn-export-snapshot-live').addEventListener('click', async () => {
      if (!this.camera.isActive && !this.livePhotoImg) {
        this.toast('Start the camera or load a photo in Live Face Studio first.', 'warning');
        return;
      }
      try {
        const res = await CameraManager.captureCanvasSnapshot(this.liveCanvas, 'sj-live-frame');
        this.toast(`Downloaded ${res.filename}`, 'success');
      } catch (err) {
        this.toast(err.message, 'error');
      }
    });

    document.getElementById('btn-export-snapshot-video').addEventListener('click', async () => {
      if (!this.videoEditor.isLoaded) {
        this.toast('Load a video in Video Editor first.', 'warning');
        return;
      }
      try {
        const res = await CameraManager.captureCanvasSnapshot(this.editorCanvas, 'sj-video-frame');
        this.toast(`Downloaded ${res.filename}`, 'success');
      } catch (err) {
        this.toast(err.message, 'error');
      }
    });
  }

  _presentExportResult(result) {
    const panel = document.getElementById('export-result-panel');
    const player = document.getElementById('export-preview-player');
    const dl = document.getElementById('btn-download-export');

    player.src = result.url;
    dl.href = result.url;
    dl.download = result.filename;
    document.getElementById('exp-stat-mime').textContent = result.mimeType;
    document.getElementById('exp-stat-size').textContent = formatBytes(result.size);
    document.getElementById('exp-stat-duration').textContent = formatTimecode(result.duration);
    const audioStat = document.getElementById('exp-stat-audio');
    const badge = document.getElementById('exp-audio-badge');
    if (result.hasAudio) {
      if (audioStat) audioStat.textContent = 'Present (Verified)';
      if (badge) { badge.className = 'badge-success'; badge.textContent = 'Audio + Video Verified'; }
    } else {
      if (audioStat) audioStat.textContent = 'None (Video Only)';
      if (badge) { badge.className = 'badge-warning'; badge.textContent = 'Video Only — No Audio'; }
      if (result.requestedAudio) {
        this.toast('Warning: exported file did not contain a detectable audio track.', 'warning');
      }
    }
    panel.hidden = false;
    this._renderExportHistory();
  }

  /* ==========================================================================
     Settings & Local Storage
     ========================================================================== */
  _bindSettings() {
    const maxFaces = document.getElementById('setting-max-faces');
    const delegate = document.getElementById('setting-delegate');
    const smoothing = document.getElementById('setting-smoothing');
    const showLm = document.getElementById('setting-show-landmarks');
    const showMesh = document.getElementById('setting-show-mesh');
    const remPerMask = document.getElementById('setting-remember-per-mask');
    const accentSel = document.getElementById('setting-accent-theme');
    const showBox = document.getElementById('setting-show-bbox');
    const mirror = document.getElementById('setting-mirror-camera');
    const mobilePerf = document.getElementById('setting-mobile-perf');

    maxFaces.value = String(this.settings.maxFaces);
    delegate.value = this.settings.delegate;
    smoothing.value = String(Math.round(this.settings.smoothing * 100));
    syncRangeProgress(smoothing);
    document.getElementById('setting-smoothing-out').textContent = `${smoothing.value}%`;
    showLm.checked = this.settings.showLandmarks;
    if (showMesh) showMesh.checked = Boolean(this.settings.showMeshWireframe);
    if (remPerMask) remPerMask.checked = this.settings.rememberPerMask !== false;
    if (accentSel) accentSel.value = this.settings.accentTheme || 'cyan';
    showBox.checked = this.settings.showBoundingBox;
    mirror.checked = this.settings.mirrorCamera;
    mobilePerf.checked = this.settings.mobilePerfMode;

    const persist = () => {
      saveJSON(APP_CONFIG.storage.settingsKey, this.settings);
      this._updateStorageStats();
    };

    maxFaces.addEventListener('change', () => { this.settings.maxFaces = Number(maxFaces.value); persist(); });
    delegate.addEventListener('change', () => { this.settings.delegate = delegate.value; persist(); });
    smoothing.addEventListener('input', () => {
      const val = Number(smoothing.value) / 100;
      this.settings.smoothing = val;
      this.liveTracker.setSmoothing(val);
      this.videoEditor.setSmoothing(val);
      document.getElementById('setting-smoothing-out').textContent = `${smoothing.value}%`;
      persist();
    });
    showLm.addEventListener('change', () => {
      this.settings.showLandmarks = showLm.checked;
      document.getElementById('btn-live-landmarks').setAttribute('aria-pressed', String(showLm.checked));
      persist();
      this._refreshActiveCanvases();
    });
    showMesh?.addEventListener('change', () => {
      this.settings.showMeshWireframe = showMesh.checked;
      document.getElementById('btn-live-mesh')?.setAttribute('aria-pressed', String(showMesh.checked));
      persist();
      this._refreshActiveCanvases();
    });
    remPerMask?.addEventListener('change', () => {
      this.settings.rememberPerMask = remPerMask.checked;
      this.maskEngine.rememberPerMask = remPerMask.checked;
      persist();
    });
    accentSel?.addEventListener('change', () => {
      this.settings.accentTheme = accentSel.value;
      this._applyAccentTheme(accentSel.value);
      persist();
      this.toast('Accent theme updated.', 'info');
    });
    showBox.addEventListener('change', () => { this.settings.showBoundingBox = showBox.checked; persist(); this._refreshActiveCanvases(); });
    mirror.addEventListener('change', () => { this.settings.mirrorCamera = mirror.checked; persist(); });
    mobilePerf.addEventListener('change', () => { this.settings.mobilePerfMode = mobilePerf.checked; persist(); });

    document.getElementById('btn-apply-ai-settings').addEventListener('click', async () => {
      const ok = await this.faceEngine.init({
        maxFaces: this.settings.mobilePerfMode ? 1 : this.settings.maxFaces,
        delegate: this.settings.delegate,
      });
      if (ok) this.toast('AI Engine reloaded with updated settings.', 'success');
      else this.toast(`AI reload failed: ${this.faceEngine.lastError?.message || 'Error'}`, 'error');
    });

    document.getElementById('btn-clear-custom-masks').addEventListener('click', async () => {
      const ok = await this.confirmAction('Clear Custom Masks', 'Delete all custom masks stored in IndexedDB?');
      if (!ok) return;
      await this.maskEngine.clearAllCustomMasks();
      this.selectMask(this.maskEngine.activeMaskId);
      this._updateDashboardStats();
      this._updateStorageStats();
      this.toast('All custom masks removed.', 'info');
    });

    document.getElementById('btn-reset-all-prefs').addEventListener('click', async () => {
      const ok = await this.confirmAction('Reset Preferences', 'Reset all mask customization, effects, and AI settings to factory defaults?');
      if (!ok) return;
      localStorage.removeItem(APP_CONFIG.storage.settingsKey);
      localStorage.removeItem(APP_CONFIG.storage.maskParamsKey);
      localStorage.removeItem(APP_CONFIG.storage.perMaskParamsKey);
      localStorage.removeItem(APP_CONFIG.storage.effectsKey);
      location.reload();
    });
  }

  _updateDashboardStats() {
    document.getElementById('dash-mask-count').textContent = `${this.maskEngine.builtInMasks.length} Built-in`;
    document.getElementById('dash-custom-mask-count').textContent = `${this.maskEngine.customMasks.length} custom masks in IndexedDB`;
    if (this.videoEditor.isLoaded && this.videoEditor.fileMeta) {
      document.getElementById('dash-video-status').textContent = formatTimecode(this.videoEditor.fileMeta.duration);
      document.getElementById('dash-video-meta').textContent = this.videoEditor.fileMeta.name;
    } else {
      document.getElementById('dash-video-status').textContent = 'None';
      document.getElementById('dash-video-meta').textContent = 'Upload in Video Editor';
    }
  }

  _updateStorageStats() {
    document.getElementById('storage-mask-count').textContent = String(this.maskEngine.customMasks.length);
    let totalBytes = 0;
    for (const k of [APP_CONFIG.storage.settingsKey, APP_CONFIG.storage.maskParamsKey, APP_CONFIG.storage.effectsKey]) {
      totalBytes += (localStorage.getItem(k) || '').length * 2;
    }
    document.getElementById('storage-pref-size').textContent = formatBytes(totalBytes);
  }

  _refreshActiveCanvases() {
    if (this.activeView === 'custom') {
      this.maskEngine.renderCalibrationPreview(this.customPreviewCanvas);
    }
    if (this.livePhotoImg && !this.camera.isActive) {
      this._renderLivePhotoFrame();
    }
    if (this.videoEditor.isLoaded && !this.videoEditor.isPlaying) {
      this.videoEditor.renderFrameNow();
    }
  }

  /* ==========================================================================
     V3 ULTIMATE Helpers (Themes, Shortcuts, Camera List, Export Checklist/History)
     ========================================================================== */
  _resetExpressionDiagnostics() {
    document.getElementById('diag-yaw').textContent = '0°';
    document.getElementById('diag-pitch').textContent = '0°';
    document.getElementById('diag-roll').textContent = '0°';
    const b = document.getElementById('diag-blink');
    const j = document.getElementById('diag-jaw');
    const s = document.getElementById('diag-smile');
    if (b) b.textContent = '0% / 0%';
    if (j) j.textContent = '0%';
    if (s) s.textContent = '0%';
    const ps = document.getElementById('diag-pose-src');
    if (ps) ps.textContent = '—';
  }

  _updateLiveFaceDiagnostics(face) {
    if (!face) {
      this._resetExpressionDiagnostics();
      return;
    }
    const yawDeg = Math.round((face.yaw * 180) / Math.PI);
    const pitchDeg = Math.round((face.pitch * 180) / Math.PI);
    const rollDeg = Math.round((face.roll * 180) / Math.PI);
    const yawDir = Math.abs(yawDeg) < 4 ? 'C' : (yawDeg > 0 ? 'R' : 'L');
    const pitchDir = Math.abs(pitchDeg) < 4 ? 'C' : (pitchDeg > 0 ? 'D' : 'U');
    const rollDir = Math.abs(rollDeg) < 3 ? '' : (rollDeg > 0 ? ' CW' : ' CCW');

    document.getElementById('diag-yaw').textContent = `${yawDeg > 0 ? '+' : ''}${yawDeg}° ${yawDir}`;
    document.getElementById('diag-pitch').textContent = `${pitchDeg > 0 ? '+' : ''}${pitchDeg}° ${pitchDir}`;
    document.getElementById('diag-roll').textContent = `${rollDeg > 0 ? '+' : ''}${rollDeg}°${rollDir}`;
    const ps = document.getElementById('diag-pose-src');
    if (ps) ps.textContent = face.poseSource || 'Landmark Fit';
    const bs = face.blendshapes;
    if (bs) {
      const b = document.getElementById('diag-blink');
      const j = document.getElementById('diag-jaw');
      const s = document.getElementById('diag-smile');
      if (b) b.textContent = `${Math.round(bs.eyeBlinkLeft * 100)}% / ${Math.round(bs.eyeBlinkRight * 100)}%`;
      if (j) j.textContent = `${Math.round((bs.lipOpen ?? bs.jawOpen ?? 0) * 100)}%`;
      if (s) s.textContent = `${Math.round((bs.mouthSmile ?? 0) * 100)}%`;
    }
  }

  _applyAccentTheme(theme) {
    if (!theme || theme === 'cyan') {
      document.documentElement.removeAttribute('data-accent');
    } else {
      document.documentElement.setAttribute('data-accent', theme);
    }
  }

  handleMicState(state) {
    const hudMic = document.getElementById('live-hud-mic');
    const micDot = document.getElementById('mic-dot');
    const micLabel = document.getElementById('btn-mic-label');
    const micBtn = document.getElementById('btn-mic-toggle');
    const diagMic = document.getElementById('diag-mic');
    const meter = document.getElementById('mic-level-fill');

    if (state.error) {
      if (hudMic) hudMic.textContent = 'ERR';
      if (micDot) micDot.dataset.state = 'error';
      if (micLabel) micLabel.textContent = 'Mic Error';
      if (diagMic) diagMic.textContent = 'Denied / Error';
      if (meter) meter.style.width = '0%';
      micBtn?.setAttribute('aria-pressed', 'false');
    } else if (!state.active) {
      if (hudMic) hudMic.textContent = 'OFF';
      if (micDot) micDot.dataset.state = 'off';
      if (micLabel) micLabel.textContent = 'Mic On';
      if (diagMic) diagMic.textContent = 'Off';
      if (meter) meter.style.width = '0%';
      micBtn?.setAttribute('aria-pressed', 'false');
    } else if (state.muted) {
      if (hudMic) hudMic.textContent = 'MUTED';
      if (micDot) micDot.dataset.state = 'muted';
      if (micLabel) micLabel.textContent = 'Unmute';
      if (diagMic) diagMic.textContent = 'Muted';
      if (meter) meter.style.width = '0%';
      micBtn?.setAttribute('aria-pressed', 'true');
    } else {
      if (hudMic) hudMic.textContent = 'ON';
      if (micDot) micDot.dataset.state = 'live';
      if (micLabel) micLabel.textContent = 'Mute Mic';
      if (diagMic) diagMic.textContent = state.label || 'Live';
      micBtn?.setAttribute('aria-pressed', 'false');
    }
    this._updateExportChecklist();
  }

  async _populateMicDevices() {
    const sel = document.getElementById('live-mic-select');
    if (!sel) return;
    const devices = await this.camera.listAudioDevices();
    sel.innerHTML = '';
    if (!devices.length) {
      sel.innerHTML = '<option value="">No Mic Detected</option>';
      return;
    }
    for (const d of devices) {
      const opt = document.createElement('option');
      opt.value = d.deviceId;
      opt.textContent = d.label;
      if (d.deviceId === this.camera.micDeviceId) opt.selected = true;
      sel.appendChild(opt);
    }
  }

  async _populateCameraDevices() {
    const sel = document.getElementById('live-camera-select');
    if (!sel) return;
    const devices = await this.camera.listVideoDevices();
    sel.innerHTML = '';
    if (!devices.length) {
      sel.innerHTML = '<option value="">Default Camera</option>';
      return;
    }
    for (const d of devices) {
      const opt = document.createElement('option');
      opt.value = d.deviceId;
      opt.textContent = d.label;
      if (d.deviceId === this.camera.activeDeviceId) opt.selected = true;
      sel.appendChild(opt);
    }
  }

  _bindShortcuts() {
    const dlg = document.getElementById('shortcuts-dialog');
    document.getElementById('btn-shortcuts')?.addEventListener('click', () => {
      if (dlg && !dlg.open) dlg.showModal?.();
    });

    window.addEventListener('keydown', (e) => {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.ctrlKey || e.metaKey) return;

      if (e.key === '?') {
        if (dlg && !dlg.open) dlg.showModal?.();
        return;
      }
      if (e.key === ' ' && this.activeView === 'video' && this.videoEditor.isLoaded) {
        e.preventDefault();
        this.videoEditor.togglePlay();
      } else if (e.key === 'ArrowLeft' && this.activeView === 'video' && this.videoEditor.isLoaded) {
        e.preventDefault();
        this.videoEditor.stepFrame(-1);
      } else if (e.key === 'ArrowRight' && this.activeView === 'video' && this.videoEditor.isLoaded) {
        e.preventDefault();
        this.videoEditor.stepFrame(1);
      } else if ((e.key === 'i' || e.key === 'I') && this.activeView === 'video' && this.videoEditor.isLoaded) {
        this.timeline.setTrim(this.editorVideo.currentTime, this.timeline.trimEnd);
        this.toast(`Trim In set to ${formatTimecode(this.editorVideo.currentTime)}`, 'info');
      } else if ((e.key === 'o' || e.key === 'O') && this.activeView === 'video' && this.videoEditor.isLoaded) {
        this.timeline.setTrim(this.timeline.trimStart, this.editorVideo.currentTime);
        this.toast(`Trim Out set to ${formatTimecode(this.editorVideo.currentTime)}`, 'info');
      } else if (e.key === 'm' || e.key === 'M') {
        const next = !this.audioEngine.masterMuted;
        this.audioEngine.setMasterMute(next);
        document.getElementById('audio-master-mute').checked = next;
        document.getElementById('btn-video-mute').setAttribute('aria-pressed', String(next));
        this.toast(next ? 'Audio muted.' : 'Audio unmuted.', 'info');
      } else if ((e.key === 'l' || e.key === 'L') && (this.activeView === 'live' || this.activeView === 'video')) {
        document.getElementById('btn-live-landmarks')?.click();
      } else if (e.key === 's' || e.key === 'S') {
        if (this.activeView === 'live' && (this.camera.isActive || this.livePhotoImg)) {
          document.getElementById('btn-live-screenshot')?.click();
        } else if (this.activeView === 'video' && this.videoEditor.isLoaded) {
          document.getElementById('btn-export-snapshot-video')?.click();
        }
      }
    });
  }

  _updateExportEstimate() {
    const el = document.getElementById('export-est-size');
    if (!el) return;
    const src = document.getElementById('export-source-select')?.value;
    const q = document.getElementById('export-quality-select')?.value || 'medium';
    if (src === 'live') {
      const bps = (APP_CONFIG.exportPresets.qualities[q]?.videoBitsPerSecond || 4_000_000) / 8;
      el.textContent = `~${formatBytes(bps * 10)} per 10s`;
      return;
    }
    const dur = Math.max(0, this.timeline.trimEnd - this.timeline.trimStart);
    if (!this.videoEditor.isLoaded || dur <= 0) {
      el.textContent = 'Upload video to estimate';
      return;
    }
    el.textContent = `~${formatBytes(this.exportEngine.estimateFileSizeBytes(dur, q))} (${formatTimecode(dur)})`;
  }

  _updateExportChecklist() {
    const ul = document.getElementById('export-checklist');
    if (!ul) return;
    const src = document.getElementById('export-source-select')?.value || 'video';
    const hasCodec = this.supportedCodecs.some((c) => c.supported);
    const items = [
      {
        label: src === 'live' ? 'Live Camera Active' : 'Video Uploaded',
        ok: src === 'live' ? this.camera.isActive : this.videoEditor.isLoaded,
        text: src === 'live' ? (this.camera.isActive ? 'READY' : 'OFFLINE') : (this.videoEditor.isLoaded ? 'READY' : 'MISSING'),
      },
      {
        label: 'MediaPipe AI Engine',
        ok: this.faceEngine.isReady(),
        text: this.faceEngine.isReady() ? 'READY' : this.faceEngine.status.toUpperCase(),
      },
      {
        label: 'Active Face Mask',
        ok: Boolean(this.maskEngine.activeMaskId),
        text: this.maskEngine.getActiveMask()?.name.replace(/ Mask$/i, '') || 'NONE',
      },
      {
        label: src === 'live' ? 'Microphone Audio' : 'Background Audio',
        ok: src === 'live' ? (this.camera.isMicActive() && !this.camera.micMuted) : this.audioEngine.hasMusic(),
        text: src === 'live'
          ? (this.camera.isMicActive() ? (this.camera.micMuted ? 'MUTED' : 'READY') : 'OFF / ON REC')
          : (this.audioEngine.hasMusic() ? 'ATTACHED' : 'OPTIONAL'),
      },
      {
        label: 'Compatible Encoder',
        ok: hasCodec,
        text: hasCodec ? 'READY' : 'UNAVAILABLE',
      },
    ];
    ul.innerHTML = items
      .map(
        (it) => `<li class="checklist-item"><span>${escapeHtml(it.label)}</span><span class="${it.ok ? 'checklist-ok' : 'checklist-warn'}">${escapeHtml(it.text)}</span></li>`
      )
      .join('');
  }

  _renderExportHistory() {
    const panel = document.getElementById('export-history-panel');
    const ul = document.getElementById('export-history-list');
    if (!panel || !ul) return;
    const items = this.exportEngine.history;
    if (!items.length) {
      panel.hidden = true;
      return;
    }
    panel.hidden = false;
    ul.innerHTML = '';
    for (const item of items) {
      const li = document.createElement('li');
      li.className = 'history-item';
      li.innerHTML = `
        <div class="history-item-top">
          <span>${escapeHtml(item.filename)}</span>
          <span>${escapeHtml(item.createdAt)}</span>
        </div>
        <div class="history-item-meta">
          <span>${formatBytes(item.size)} • ${formatTimecode(item.duration)} • ${item.hasAudio ? 'AUDIO' : 'VIDEO ONLY'}</span>
          <a class="btn-link" href="${escapeHtml(item.url)}" download="${escapeHtml(item.filename)}">Download</a>
        </div>
      `;
      ul.appendChild(li);
    }
  }

  /* ==========================================================================
     UI Helpers (Banners, Toasts, Confirm Dialog)
     ========================================================================== */
  _showBanner(id, message) {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
  }

  _hideBanner(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.hidden = true;
  }

  toast(message, type = 'info') {
    const stack = document.getElementById('toast-stack');
    const div = document.createElement('div');
    div.className = `toast ${type}`;
    div.textContent = message;
    stack.appendChild(div);
    setTimeout(() => {
      div.style.opacity = '0';
      div.style.transition = 'opacity 0.25s ease';
      setTimeout(() => div.remove(), 260);
    }, 3600);
  }

  confirmAction(title, message) {
    const dlg = document.getElementById('confirm-dialog');
    if (!dlg || typeof dlg.showModal !== 'function') {
      return Promise.resolve(window.confirm(message));
    }
    document.getElementById('confirm-dialog-title').textContent = title;
    document.getElementById('confirm-dialog-message').textContent = message;
    return new Promise((resolve) => {
      dlg.addEventListener(
        'close',
        () => resolve(dlg.returnValue === 'confirm'),
        { once: true }
      );
      if (!dlg.open) dlg.showModal();
      else resolve(false);
    });
  }
}

/* ==========================================================================
   Boot Application
   ========================================================================== */
window.addEventListener('DOMContentLoaded', () => {
  const app = new SJStudioApp();
  window.SJ_STUDIO = app;
  app.bootstrap().catch((err) => {
    console.error('[SJ Studio] Fatal boot error:', err);
  });
});
