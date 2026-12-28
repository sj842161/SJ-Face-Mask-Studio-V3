/**
 * Camera & Microphone Manager (WebRTC getUserMedia)
 * - Supports Front/Back camera switching & exact video/audio deviceId selection.
 * - Real microphone capture with permission error handling, mute/unmute, live level meter.
 * - Strict track cleanup on stop/switch so camera/mic LEDs always turn off cleanly.
 */

export class CameraManager {
  constructor(videoEl, options = {}) {
    this.videoEl = videoEl;
    this.stream = null; // Video-only MediaStream for <video>
    this.micStream = null; // Dedicated Microphone MediaStream for live recording
    this.micMuted = false;
    this.micEnabledPref = true;
    this.micDeviceId = null;
    this.micAudioCtx = null;
    this.micAnalyser = null;
    this.micSource = null;
    this.micDataArray = null;

    this.facingMode = 'user'; // 'user' | 'environment'
    this.activeDeviceId = null;
    this.isActive = false;
    this.onStateChange = options.onStateChange ?? (() => {});
    this.onMicChange = options.onMicChange ?? (() => {});
  }

  _friendlyError(err, kind = 'camera') {
    const label = kind === 'mic' ? 'Microphone' : 'Camera';
    if (!err) return `Unable to access ${label.toLowerCase()}.`;
    switch (err.name) {
      case 'NotAllowedError':
      case 'PermissionDeniedError':
        return `${label} permission denied. Please allow ${label.toLowerCase()} access in your browser site settings and retry.`;
      case 'NotFoundError':
      case 'DevicesNotFoundError':
        return kind === 'mic'
          ? 'No microphone detected on this device.'
          : 'No camera device found on this system. You can still use "Test on Photo" or the Video Editor.';
      case 'NotReadableError':
      case 'TrackStartError':
        return `${label} is currently in use by another app or tab. Close it and retry.`;
      case 'OverconstrainedError':
        return kind === 'mic'
          ? 'Selected microphone is unavailable.'
          : `Requested camera (${this.facingMode}) is unavailable on this device.`;
      case 'SecurityError':
        return `${label} requires a secure origin (HTTPS or http://localhost).`;
      default:
        return err.message || `${label} initialization failed.`;
    }
  }

  async listVideoDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      return devices
        .filter((d) => d.kind === 'videoinput')
        .map((d, i) => ({
          deviceId: d.deviceId,
          label: d.label || `Camera ${i + 1}`,
        }));
    } catch {
      return [];
    }
  }

  async listAudioDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      return devices
        .filter((d) => d.kind === 'audioinput')
        .map((d, i) => ({
          deviceId: d.deviceId,
          label: d.label || `Microphone ${i + 1}`,
        }));
    } catch {
      return [];
    }
  }

  async hasMicrophoneDevice() {
    const mics = await this.listAudioDevices();
    return mics.length > 0;
  }

  async start(facingMode = this.facingMode, deviceId = null) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      const msg = 'Your browser does not support WebRTC camera access (requires HTTPS or localhost).';
      this.onStateChange({ active: false, facingMode, error: msg });
      return { ok: false, error: msg, errorName: 'UnsupportedError' };
    }

    this.stopVideoOnly();
    this.facingMode = facingMode;
    this.activeDeviceId = deviceId || null;

    const videoConstraint = deviceId
      ? { deviceId: { exact: deviceId }, width: { ideal: 1280, max: 1920 }, height: { ideal: 720, max: 1080 } }
      : { facingMode: { ideal: facingMode }, width: { ideal: 1280, max: 1920 }, height: { ideal: 720, max: 1080 } };

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: videoConstraint });
    } catch (primaryErr) {
      if (primaryErr.name === 'OverconstrainedError') {
        try {
          this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
        } catch (fallbackErr) {
          const msg = this._friendlyError(fallbackErr, 'camera');
          this.onStateChange({ active: false, facingMode, error: msg });
          return { ok: false, error: msg, errorName: fallbackErr.name };
        }
      } else {
        const msg = this._friendlyError(primaryErr, 'camera');
        this.onStateChange({ active: false, facingMode, error: msg });
        return { ok: false, error: msg, errorName: primaryErr.name };
      }
    }

    this.videoEl.srcObject = this.stream;
    this.videoEl.playsInline = true;
    this.videoEl.muted = true;

    try {
      await this.videoEl.play();
    } catch (playErr) {
      const msg = `Could not start video playback: ${playErr.message}`;
      this.stopVideoOnly();
      this.onStateChange({ active: false, facingMode, error: msg });
      return { ok: false, error: msg, errorName: playErr.name };
    }

    // Handle Android Chrome / desktop webcam reporting 0 dimensions right after play()
    if (!this.videoEl.videoWidth || !this.videoEl.videoHeight) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1200);
        const onMeta = () => {
          clearTimeout(timer);
          this.videoEl.removeEventListener('loadedmetadata', onMeta);
          resolve();
        };
        this.videoEl.addEventListener('loadedmetadata', onMeta);
      });
    }

    this.isActive = true;
    const track = this.stream.getVideoTracks()[0];
    const settings = track?.getSettings?.() || {};
    this.activeDeviceId = settings.deviceId || deviceId || null;

    track?.addEventListener('ended', () => {
      if (this.isActive) {
        this.stop();
      }
    });

    this.onStateChange({
      active: true,
      facingMode: this.facingMode,
      deviceId: this.activeDeviceId,
      label: track?.label || `${this.facingMode === 'environment' ? 'Back' : 'Front'} Camera`,
      width: this.videoEl.videoWidth || settings.width || 1280,
      height: this.videoEl.videoHeight || settings.height || 720,
      error: null,
    });
    return { ok: true };
  }

  /**
   * Request dedicated microphone stream with echo cancellation & noise suppression.
   * Returns { ok, track, error, errorName } — never hides permission errors.
   */
  async startMicrophone(deviceId = this.micDeviceId) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      const msg = 'Microphone capture is unavailable in this browser (requires HTTPS or localhost).';
      this.onMicChange({ active: false, muted: this.micMuted, label: '', error: msg });
      return { ok: false, track: null, error: msg, errorName: 'UnsupportedError' };
    }

    this.stopMicrophone();
    this.micDeviceId = deviceId || null;

    // Give immediate feedback & fast-fail when no audio input device exists on the system
    const devices = await this.listAudioDevices();
    if (devices.length === 0) {
      const msg = 'No microphone detected on this device.';
      this.onMicChange({ active: false, muted: this.micMuted, label: '', error: msg });
      return { ok: false, track: null, error: msg, errorName: 'NotFoundError' };
    }

    const audioConstraint = deviceId
      ? {
          deviceId: { exact: deviceId },
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        }
      : {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        };

    let micTimer;
    try {
      this.micStream = await Promise.race([
        navigator.mediaDevices.getUserMedia({ audio: audioConstraint, video: false }),
        new Promise((_, reject) => {
          micTimer = setTimeout(() => reject(Object.assign(new Error('Microphone permission timed out.'), { name: 'NotAllowedError' })), 12000);
        }),
      ]);
    } catch (err) {
      if (err.name === 'OverconstrainedError' && deviceId) {
        try {
          this.micStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        } catch (fallbackErr) {
          const msg = this._friendlyError(fallbackErr, 'mic');
          this.onMicChange({ active: false, muted: this.micMuted, label: '', error: msg });
          return { ok: false, track: null, error: msg, errorName: fallbackErr.name };
        }
      } else {
        const msg = this._friendlyError(err, 'mic');
        this.onMicChange({ active: false, muted: this.micMuted, label: '', error: msg });
        return { ok: false, track: null, error: msg, errorName: err.name };
      }
    } finally {
      clearTimeout(micTimer);
    }

    const track = this.micStream.getAudioTracks()[0];
    if (!track) {
      this.stopMicrophone();
      const msg = 'Microphone opened without an active audio track.';
      this.onMicChange({ active: false, muted: this.micMuted, label: '', error: msg });
      return { ok: false, track: null, error: msg, errorName: 'NotFoundError' };
    }

    track.enabled = !this.micMuted;
    const settings = track.getSettings?.() || {};
    this.micDeviceId = settings.deviceId || deviceId || null;

    track.addEventListener('ended', () => {
      this.stopMicrophone();
    });

    // Attach lightweight level meter analyser
    this._setupMicMeter();

    this.onMicChange({
      active: true,
      muted: this.micMuted,
      deviceId: this.micDeviceId,
      label: track.label || 'Microphone',
      error: null,
    });
    return { ok: true, track };
  }

  _setupMicMeter() {
    this._teardownMicMeter();
    if (!this.micStream) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      this.micAudioCtx = new AudioCtx();
      this.micSource = this.micAudioCtx.createMediaStreamSource(this.micStream);
      this.micAnalyser = this.micAudioCtx.createAnalyser();
      this.micAnalyser.fftSize = 256;
      this.micDataArray = new Uint8Array(this.micAnalyser.frequencyBinCount);
      this.micSource.connect(this.micAnalyser);
      if (this.micAudioCtx.state === 'suspended') {
        this.micAudioCtx.resume().catch(() => {});
      }
    } catch {
      // Meter is optional; never block real audio recording
    }
  }

  _teardownMicMeter() {
    try { this.micSource?.disconnect(); } catch { /* ignore */ }
    this.micSource = null;
    this.micAnalyser = null;
    this.micDataArray = null;
    if (this.micAudioCtx) {
      this.micAudioCtx.close().catch(() => {});
      this.micAudioCtx = null;
    }
  }

  /**
   * Returns live microphone input level (0..100). Returns 0 when inactive or muted.
   */
  getMicLevel() {
    if (!this.isMicActive() || this.micMuted || !this.micAnalyser || !this.micDataArray) {
      return 0;
    }
    this.micAnalyser.getByteTimeDomainData(this.micDataArray);
    let sumSq = 0;
    for (let i = 0; i < this.micDataArray.length; i++) {
      const v = (this.micDataArray[i] - 128) / 128;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / this.micDataArray.length);
    return Math.min(100, Math.round(rms * 260));
  }

  isMicActive() {
    const t = this.micStream?.getAudioTracks?.()[0];
    return Boolean(t && t.readyState === 'live');
  }

  getMicTrack() {
    const t = this.micStream?.getAudioTracks?.()[0];
    return t && t.readyState === 'live' ? t : null;
  }

  setMicMuted(muted) {
    this.micMuted = Boolean(muted);
    const t = this.getMicTrack();
    if (t) t.enabled = !this.micMuted;
    this.onMicChange({
      active: this.isMicActive(),
      muted: this.micMuted,
      deviceId: this.micDeviceId,
      label: t?.label || '',
      error: null,
    });
    return this.micMuted;
  }

  stopMicrophone() {
    this._teardownMicMeter();
    if (this.micStream) {
      for (const track of this.micStream.getTracks()) {
        try { track.stop(); } catch { /* ignore */ }
      }
      this.micStream = null;
    }
    this.onMicChange({
      active: false,
      muted: this.micMuted,
      deviceId: this.micDeviceId,
      label: '',
      error: null,
    });
  }

  stopVideoOnly() {
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try { track.stop(); } catch { /* ignore */ }
      }
      this.stream = null;
    }
    if (this.videoEl) {
      this.videoEl.pause();
      this.videoEl.srcObject = null;
    }
    const wasActive = this.isActive;
    this.isActive = false;
    if (wasActive) {
      this.onStateChange({ active: false, facingMode: this.facingMode, deviceId: null, error: null });
    }
  }

  stop() {
    this.stopVideoOnly();
    this.stopMicrophone();
  }

  static drawFramingGuides(ctx, w, h) {
    ctx.save();
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.24)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(w / 3, 0); ctx.lineTo(w / 3, h);
    ctx.moveTo((2 * w) / 3, 0); ctx.lineTo((2 * w) / 3, h);
    ctx.moveTo(0, h / 3); ctx.lineTo(w, h / 3);
    ctx.moveTo(0, (2 * h) / 3); ctx.lineTo(w, (2 * h) / 3);
    ctx.stroke();

    ctx.setLineDash([7, 7]);
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.38)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(w * 0.5, h * 0.47, Math.min(w, h) * 0.21, Math.min(w, h) * 0.31, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  static captureCanvasSnapshot(canvasEl, prefix = 'sj-mask-snapshot') {
    return new Promise((resolve, reject) => {
      if (!canvasEl || !canvasEl.width || !canvasEl.height) {
        reject(new Error('Canvas is empty. Start the camera or load media first.'));
        return;
      }
      canvasEl.toBlob(
        (blob) => {
          if (!blob || blob.size === 0) {
            reject(new Error('Failed to encode snapshot image.'));
            return;
          }
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
          a.href = url;
          a.download = `${prefix}-${stamp}.png`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 4000);
          resolve({ size: blob.size, filename: a.download });
        },
        'image/png',
        1.0
      );
    });
  }
}
