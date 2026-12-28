/**
 * Real AI Face Detection Engine powered by Google MediaPipe Face Landmarker.
 * No simulated face tracking: reports exact initialization/error states and real inference latency.
 */

import { APP_CONFIG } from '../config.js';

export class FaceEngine {
  constructor(options = {}) {
    this.landmarker = null;
    this.visionModule = null;
    this.filesetResolver = null;
    this.runningMode = 'VIDEO';
    this.delegateUsed = null;
    this.status = 'idle'; // 'idle' | 'loading' | 'ready' | 'error'
    this.lastError = null;
    this.lastTimestampMs = -1;
    this.lastLatencyMs = 0;
    this.config = {
      maxFaces: options.maxFaces ?? 2,
      delegate: options.delegate ?? 'auto',
    };
    this.onStatusChange = options.onStatusChange ?? (() => {});
  }

  _setStatus(status, detail = '') {
    this.status = status;
    this.onStatusChange({ status, detail, delegate: this.delegateUsed });
  }

  async init(overrides = {}) {
    this.config = { ...this.config, ...overrides };

    if (this.landmarker) {
      try {
        this.landmarker.close();
      } catch {
        // Ignore close error during re-init
      }
      this.landmarker = null;
    }

    this.lastError = null;
    this.lastTimestampMs = -1;
    this.lastLatencyMs = 0;
    this._setStatus('loading', 'Loading MediaPipe Vision WASM...');

    try {
      if (!this.visionModule) {
        this.visionModule = await import(APP_CONFIG.mediapipe.visionBundleUrl);
      }

      const { FilesetResolver, FaceLandmarker } = this.visionModule;
      if (!this.filesetResolver) {
        this.filesetResolver = await FilesetResolver.forVisionTasks(APP_CONFIG.mediapipe.wasmRootUrl);
      }

      const preferredDelegates =
        this.config.delegate === 'GPU'
          ? ['GPU']
          : this.config.delegate === 'CPU'
            ? ['CPU']
            : ['GPU', 'CPU'];

      let created = null;
      let lastErr = null;

      for (const delegate of preferredDelegates) {
        try {
          this._setStatus('loading', `Initializing Face Landmarker (${delegate})...`);
          created = await FaceLandmarker.createFromOptions(this.filesetResolver, {
            baseOptions: {
              modelAssetPath: APP_CONFIG.mediapipe.modelAssetPath,
              delegate,
            },
            runningMode: this.runningMode,
            numFaces: Math.max(1, Math.min(4, Number(this.config.maxFaces) || 2)),
            minFaceDetectionConfidence: 0.45,
            minFacePresenceConfidence: 0.45,
            minTrackingConfidence: 0.45,
            outputFaceBlendshapes: false,
            outputFacialTransformationMatrixes: false,
          });
          this.delegateUsed = delegate;
          break;
        } catch (err) {
          lastErr = err;
          console.warn(`[FaceEngine] Delegate ${delegate} failed:`, err);
        }
      }

      if (!created) {
        throw lastErr || new Error('Failed to initialize MediaPipe FaceLandmarker.');
      }

      this.landmarker = created;
      this._setStatus('ready', `${this.delegateUsed} • Max ${this.config.maxFaces} faces`);
      return true;
    } catch (err) {
      this.lastError = err;
      const msg = err?.message || 'Unable to load MediaPipe Face Landmarker. Check network connection.';
      this._setStatus('error', msg);
      console.error('[FaceEngine] Initialization error:', err);
      return false;
    }
  }

  async ensureMode(mode) {
    if (!this.landmarker) return false;
    if (this.runningMode === mode) return true;
    try {
      await this.landmarker.setOptions({ runningMode: mode });
      this.runningMode = mode;
      this.lastTimestampMs = -1;
      return true;
    } catch (err) {
      console.warn('[FaceEngine] Mode switch failed, reinitializing:', err);
      this.runningMode = mode;
      return this.init();
    }
  }

  /**
   * Detect faces in a video frame (camera or HTMLVideoElement).
   * Strictly enforces monotonically increasing timestamps for MediaPipe VIDEO mode.
   */
  detectVideoFrame(videoEl, timestampMs = performance.now()) {
    if (this.status !== 'ready' || !this.landmarker) return [];
    if (!videoEl || videoEl.readyState < 2 || !videoEl.videoWidth || !videoEl.videoHeight) {
      return [];
    }
    if (this.runningMode !== 'VIDEO') return [];

    let ts = Math.round(timestampMs);
    if (ts <= this.lastTimestampMs) {
      ts = this.lastTimestampMs + 1;
    }
    this.lastTimestampMs = ts;

    try {
      const t0 = performance.now();
      const result = this.landmarker.detectForVideo(videoEl, ts);
      this.lastLatencyMs = Math.round((performance.now() - t0) * 10) / 10;
      return result?.faceLandmarks ?? [];
    } catch (err) {
      console.warn('[FaceEngine] detectForVideo warning:', err);
      return [];
    }
  }

  /**
   * Detect faces in a static image or canvas element.
   */
  async detectImage(sourceEl) {
    if (this.status !== 'ready' || !this.landmarker) return [];
    await this.ensureMode('IMAGE');
    try {
      const t0 = performance.now();
      const result = this.landmarker.detect(sourceEl);
      this.lastLatencyMs = Math.round((performance.now() - t0) * 10) / 10;
      return result?.faceLandmarks ?? [];
    } catch (err) {
      console.warn('[FaceEngine] detect image warning:', err);
      return [];
    }
  }

  isReady() {
    return this.status === 'ready' && Boolean(this.landmarker);
  }

  dispose() {
    if (this.landmarker) {
      try {
        this.landmarker.close();
      } catch {
        // Ignore
      }
      this.landmarker = null;
    }
    this._setStatus('idle', 'Disposed');
  }
}
