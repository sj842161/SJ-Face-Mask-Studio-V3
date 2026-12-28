/**
 * Video Editor Engine
 * Uploads & validates video files, runs continuous AI face tracking on every
 * video frame (not just the first frame), applies masks/effects, supports
 * live Before/After Split Comparison, and syncs audio + fade envelopes.
 */

import { APP_CONFIG } from '../config.js?v=3.5';
import { FaceTracker } from './face-tracking.js?v=3.5';

export class VideoEditor {
  constructor(deps) {
    this.videoEl = deps.videoEl;
    this.canvasEl = deps.canvasEl;
    this.ctx = deps.canvasEl.getContext('2d');
    this.rawCanvas = document.createElement('canvas');
    this.rawCtx = this.rawCanvas.getContext('2d');
    this.faceEngine = deps.faceEngine;
    this.maskEngine = deps.maskEngine;
    this.effectsEngine = deps.effectsEngine;
    this.audioEngine = deps.audioEngine;
    this.timeline = deps.timeline;
    this.getSettings = deps.getSettings ?? (() => APP_CONFIG.defaultSettings);

    this.tracker = new FaceTracker(0.65);
    this.objectUrl = null;
    this.fileMeta = null;
    this.loop = true;
    this.rafId = null;
    this.isLoaded = false;
    this.isPlaying = false;
    this.isExporting = false;
    this.compareMode = false;
    this.compareSplit = 0.5;
    this.lastFaces = [];
    this.lastDetectAt = 0;
    this.lastVideoTime = -1;

    this.onMetaChange = deps.onMetaChange ?? (() => {});
    this.onFrameStats = deps.onFrameStats ?? (() => {});
    this.onPlayStateChange = deps.onPlayStateChange ?? (() => {});

    this._bindVideoEvents();
  }

  _bindVideoEvents() {
    this.videoEl.addEventListener('play', () => {
      this.isPlaying = true;
      this.audioEngine.ensureGraph();
      this.audioEngine.startVisualizer();
      this.onPlayStateChange(true);
      this._startLoop();
    });

    this.videoEl.addEventListener('pause', () => {
      this.isPlaying = false;
      this.audioEngine.syncWithVideoTime(this.videoEl.currentTime, this.timeline.trimStart, false, this.timeline.trimEnd);
      this.onPlayStateChange(false);
    });

    this.videoEl.addEventListener('ended', () => {
      if (this.isExporting) return;
      if (this.loop) {
        this.videoEl.currentTime = this.timeline.trimStart;
        this.videoEl.play().catch(() => {});
      } else {
        this.isPlaying = false;
        this.audioEngine.syncWithVideoTime(this.videoEl.currentTime, this.timeline.trimStart, false, this.timeline.trimEnd);
        this.onPlayStateChange(false);
      }
    });

    this.videoEl.addEventListener('seeked', () => {
      if (this.isLoaded && !this.isPlaying) {
        this.renderSingleFrame(true);
      }
    });
  }

  validateVideoFile(file) {
    if (!file) return { ok: false, error: 'No video file selected.' };
    const extOk = /\.(mp4|webm|mov|ogg|mkv)$/i.test(file.name);
    if (!APP_CONFIG.limits.allowedVideoTypes.includes(file.type) && !extOk) {
      return { ok: false, error: 'Unsupported video format. Please upload MP4, WebM, MOV, OGG, or MKV.' };
    }
    if (file.size > APP_CONFIG.limits.maxVideoFileBytes) {
      return { ok: false, error: 'Video file exceeds the 500 MB limit.' };
    }
    return { ok: true };
  }

  async loadVideo(file) {
    const check = this.validateVideoFile(file);
    if (!check.ok) throw new Error(check.error);

    this.stopLoop();
    this.videoEl.pause();
    this.tracker.reset();

    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);

    this.objectUrl = URL.createObjectURL(file);
    this.videoEl.src = this.objectUrl;
    this.videoEl.playsInline = true;

    await new Promise((resolve, reject) => {
      const onReady = () => { cleanup(); resolve(); };
      const onError = () => { cleanup(); reject(new Error('Could not decode video. Try MP4 (H.264) or WebM.')); };
      const cleanup = () => {
        this.videoEl.removeEventListener('loadeddata', onReady);
        this.videoEl.removeEventListener('error', onError);
      };
      this.videoEl.addEventListener('loadeddata', onReady);
      this.videoEl.addEventListener('error', onError);
      this.videoEl.load();
    });

    const vw = this.videoEl.videoWidth || 1280;
    const vh = this.videoEl.videoHeight || 720;
    this.canvasEl.width = vw;
    this.canvasEl.height = vh;
    this.rawCanvas.width = vw;
    this.rawCanvas.height = vh;

    this.isLoaded = true;
    this.fileMeta = {
      name: file.name,
      size: file.size,
      type: file.type || 'video',
      width: vw,
      height: vh,
      duration: this.videoEl.duration || 0,
      url: this.objectUrl,
    };

    this.timeline.setDuration(this.fileMeta.duration);
    this.timeline.generateThumbnails(this.objectUrl, this.fileMeta.size).catch(() => {});

    this.onMetaChange(this.fileMeta);
    await this.renderSingleFrame(true);
    return this.fileMeta;
  }

  play() {
    if (!this.isLoaded) return;
    if (this.videoEl.currentTime < this.timeline.trimStart || this.videoEl.currentTime >= this.timeline.trimEnd - 0.05) {
      this.videoEl.currentTime = this.timeline.trimStart;
    }
    if (this.faceEngine.isReady() && this.faceEngine.runningMode !== 'VIDEO') {
      this.faceEngine.ensureMode('VIDEO').catch(() => {});
    }
    this.audioEngine.ensureGraph();
    this.videoEl.play().catch((err) => {
      console.warn('[VideoEditor] Play blocked:', err);
    });
  }

  pause() {
    this.videoEl.pause();
  }

  togglePlay() {
    if (!this.isLoaded) return;
    if (this.videoEl.paused) this.play();
    else this.pause();
  }

  seek(timeSec) {
    if (!this.isLoaded) return;
    const clamped = Math.max(0, Math.min(this.fileMeta?.duration || 0, Number(timeSec) || 0));
    this.videoEl.currentTime = clamped;
    this.timeline.setCurrentTime(clamped);
    this.audioEngine.syncWithVideoTime(clamped, this.timeline.trimStart, !this.videoEl.paused, this.timeline.trimEnd);
  }

  stepFrame(direction = 1) {
    if (!this.isLoaded) return;
    this.pause();
    const frameStep = 1 / 30;
    const next = Math.max(
      this.timeline.trimStart,
      Math.min(this.timeline.trimEnd, this.videoEl.currentTime + direction * frameStep)
    );
    this.seek(next);
  }

  setSpeed(rate) {
    const r = Number(rate) || 1;
    this.videoEl.playbackRate = r;
    if (this.audioEngine.bgmEl) this.audioEngine.bgmEl.playbackRate = r;
  }

  setLoop(enabled) {
    this.loop = Boolean(enabled);
  }

  setSmoothing(val) {
    this.tracker.setSmoothing(val);
  }

  setCompareMode(enabled) {
    this.compareMode = Boolean(enabled);
    if (this.isLoaded && !this.isPlaying) this.renderFrameNow();
  }

  setCompareSplit(ratio) {
    this.compareSplit = Math.max(0.05, Math.min(0.95, Number(ratio) || 0.5));
    if (this.isLoaded && !this.isPlaying) this.renderFrameNow();
  }

  _startLoop() {
    if (this.rafId) return;
    const tick = () => {
      if (!this.isLoaded) {
        this.rafId = null;
        return;
      }

      if (!this.isExporting && this.isPlaying && this.timeline.trimEnd > 0 && this.videoEl.currentTime >= this.timeline.trimEnd) {
        if (this.loop) {
          this.videoEl.currentTime = this.timeline.trimStart;
        } else {
          this.videoEl.pause();
          this.videoEl.currentTime = this.timeline.trimEnd;
        }
      }

      this.renderFrameNow();
      this.timeline.setCurrentTime(this.videoEl.currentTime);
      this.audioEngine.syncWithVideoTime(
        this.videoEl.currentTime,
        this.timeline.trimStart,
        !this.videoEl.paused,
        this.timeline.trimEnd
      );

      if (this.isPlaying || this.isExporting) {
        this.rafId = requestAnimationFrame(tick);
      } else {
        this.rafId = null;
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  stopLoop() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  renderFrameNow() {
    if (!this.isLoaded || this.videoEl.readyState < 2) return;
    const w = this.canvasEl.width;
    const h = this.canvasEl.height;
    const settings = this.getSettings();
    const now = performance.now();

    let trackState = 'No AI';
    const minInterval = settings.mobilePerfMode ? 45 : 0;

    if (this.faceEngine.isReady() && this.faceEngine.runningMode === 'VIDEO') {
      const curTime = this.videoEl.currentTime;
      const isNewFrame = curTime !== this.lastVideoTime;
      if (isNewFrame && (now - this.lastDetectAt >= minInterval || this.isExporting)) {
        this.lastVideoTime = curTime;
        this.lastDetectAt = now;
        const { faceLandmarks, faceBlendshapes, facialTransformationMatrixes } = this.faceEngine.detectVideoFrame(this.videoEl, now);
        // Replace old frame landmarks immediately & feed true 3D transformation matrices
        this.lastFaces = this.tracker.update(faceLandmarks, w, h, now, faceBlendshapes, false, facialTransformationMatrixes);
      }
      trackState = this.lastFaces.length > 0 ? 'Tracking' : 'Scanning';
    } else if (this.faceEngine.status === 'loading') {
      trackState = 'Loading AI';
    } else if (this.faceEngine.status === 'error') {
      trackState = 'AI Offline';
    }

    const drawSource = (targetCtx) => {
      targetCtx.drawImage(this.videoEl, 0, 0, w, h);
    };

    if (this.compareMode && !this.isExporting) {
      this.rawCtx.drawImage(this.videoEl, 0, 0, w, h);
    }

    // Hard reset canvas transform/state and clear previous frame completely before redrawing
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.globalAlpha = 1;
    this.ctx.globalCompositeOperation = 'source-over';
    this.ctx.filter = 'none';
    this.ctx.shadowBlur = 0;
    this.ctx.clearRect(0, 0, w, h);
    this.effectsEngine.applyBackgroundBlurIfActive(this.ctx, drawSource, w, h, this.lastFaces);
    this.maskEngine.drawMasksOnFaces(this.ctx, this.lastFaces);
    this.tracker.drawDebugOverlay(this.ctx, this.lastFaces, {
      showLandmarks: settings.showLandmarks,
      showMeshWireframe: settings.showMeshWireframe,
      showBoundingBox: settings.showBoundingBox,
    });
    this.effectsEngine.applyPostEffects(this.ctx, w, h, now);

    // Draw Before/After Split Comparison divider on preview only (never on exported video)
    if (this.compareMode && !this.isExporting) {
      const splitX = Math.round(w * this.compareSplit);
      this.ctx.save();
      this.ctx.beginPath();
      this.ctx.rect(0, 0, splitX, h);
      this.ctx.clip();
      this.ctx.drawImage(this.rawCanvas, 0, 0, w, h);
      this.ctx.restore();

      this.ctx.save();
      this.ctx.strokeStyle = '#00e5ff';
      this.ctx.lineWidth = Math.max(2, w / 480);
      this.ctx.beginPath();
      this.ctx.moveTo(splitX, 0);
      this.ctx.lineTo(splitX, h);
      this.ctx.stroke();

      this.ctx.font = `600 ${Math.max(12, Math.round(w / 62))}px "JetBrains Mono", monospace`;
      this.ctx.fillStyle = 'rgba(4, 8, 16, 0.8)';
      this.ctx.fillRect(14, h - 42, 86, 26);
      this.ctx.fillRect(w - 110, h - 42, 96, 26);
      this.ctx.fillStyle = '#eef6ff';
      this.ctx.fillText('BEFORE', 24, h - 24);
      this.ctx.fillStyle = '#00e5ff';
      this.ctx.fillText('AFTER FX', w - 98, h - 24);
      this.ctx.restore();
    }

    this.onFrameStats({
      currentTime: this.videoEl.currentTime,
      faces: this.lastFaces.length,
      trackState,
      latencyMs: this.faceEngine.lastLatencyMs,
    });
  }

  async renderSingleFrame(forceDetect = false) {
    if (!this.isLoaded || this.videoEl.readyState < 2) return;
    if (forceDetect && this.faceEngine.isReady()) {
      await this.faceEngine.ensureMode('VIDEO');
      this.lastDetectAt = 0;
      this.lastVideoTime = -1;
    }
    this.renderFrameNow();
    this.timeline.setCurrentTime(this.videoEl.currentTime);
  }
}
