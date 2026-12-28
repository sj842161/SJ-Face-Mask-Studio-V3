/**
 * Camera Manager (WebRTC getUserMedia)
 * Supports Front/Back switching, exact deviceId selection, permission error handling,
 * framing alignment guides, and high-res PNG snapshots.
 */

export class CameraManager {
  constructor(videoEl, options = {}) {
    this.videoEl = videoEl;
    this.stream = null;
    this.facingMode = 'user'; // 'user' | 'environment'
    this.activeDeviceId = null;
    this.isActive = false;
    this.onStateChange = options.onStateChange ?? (() => {});
  }

  _friendlyError(err) {
    if (!err) return 'Unable to access camera.';
    switch (err.name) {
      case 'NotAllowedError':
      case 'PermissionDeniedError':
        return 'Camera permission denied. Please allow camera access in your browser settings and try again.';
      case 'NotFoundError':
      case 'DevicesNotFoundError':
        return 'No camera device found on this system. You can still use "Test on Photo" or the Video Editor.';
      case 'NotReadableError':
      case 'TrackStartError':
        return 'Camera is currently in use by another app or tab. Close it and retry.';
      case 'OverconstrainedError':
        return `Requested camera (${this.facingMode}) is unavailable on this device.`;
      case 'SecurityError':
        return 'Camera requires a secure origin (HTTPS or http://localhost).';
      default:
        return err.message || 'Camera initialization failed.';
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

  async start(facingMode = this.facingMode, deviceId = null) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      const msg = 'Your browser does not support WebRTC camera access (requires HTTPS or localhost).';
      this.onStateChange({ active: false, facingMode, error: msg });
      return { ok: false, error: msg };
    }

    this.stop();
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
          const msg = this._friendlyError(fallbackErr);
          this.onStateChange({ active: false, facingMode, error: msg });
          return { ok: false, error: msg };
        }
      } else {
        const msg = this._friendlyError(primaryErr);
        this.onStateChange({ active: false, facingMode, error: msg });
        return { ok: false, error: msg };
      }
    }

    this.videoEl.srcObject = this.stream;
    this.videoEl.playsInline = true;
    this.videoEl.muted = true;

    try {
      await this.videoEl.play();
    } catch (playErr) {
      const msg = `Could not start video playback: ${playErr.message}`;
      this.stop();
      this.onStateChange({ active: false, facingMode, error: msg });
      return { ok: false, error: msg };
    }

    this.isActive = true;
    const track = this.stream.getVideoTracks()[0];
    const settings = track?.getSettings?.() || {};
    this.activeDeviceId = settings.deviceId || deviceId || null;
    this.onStateChange({
      active: true,
      facingMode: this.facingMode,
      deviceId: this.activeDeviceId,
      label: track?.label || `${this.facingMode === 'environment' ? 'Back' : 'Front'} Camera`,
      width: settings.width || this.videoEl.videoWidth,
      height: settings.height || this.videoEl.videoHeight,
      error: null,
    });
    return { ok: true };
  }

  stop() {
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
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

  /**
   * Optional rule-of-thirds + center face framing guide overlay (preview only, excluded from snapshots/exports if desired).
   */
  static drawFramingGuides(ctx, w, h) {
    ctx.save();
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.24)';
    ctx.lineWidth = 1;
    // Rule of thirds
    ctx.beginPath();
    ctx.moveTo(w / 3, 0); ctx.lineTo(w / 3, h);
    ctx.moveTo((2 * w) / 3, 0); ctx.lineTo((2 * w) / 3, h);
    ctx.moveTo(0, h / 3); ctx.lineTo(w, h / 3);
    ctx.moveTo(0, (2 * h) / 3); ctx.lineTo(w, (2 * h) / 3);
    ctx.stroke();

    // Subtle portrait reticle oval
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
