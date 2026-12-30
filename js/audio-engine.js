/**
 * Web Audio API Studio & Export Mixer
 * Handles background music upload, validation, volume/mute, real 2-band EQ
 * (Bass/Treble BiquadFilterNodes), fade-in/out gain envelope, A/V sync,
 * real-time spectrum visualization, and MediaStreamAudioDestination for export.
 */

import { APP_CONFIG } from '../config.js?v=3.6';

export class AudioEngine {
  constructor(bgmAudioEl, videoEl, visualizerCanvas) {
    this.bgmEl = bgmAudioEl;
    this.videoEl = videoEl;
    this.canvas = visualizerCanvas;
    this.ctx2d = visualizerCanvas?.getContext('2d') || null;

    this.audioCtx = null;
    this.bgmSource = null;
    this.videoSource = null;
    this.bgmGain = null;
    this.videoGain = null;
    this.bassFilter = null;
    this.trebleFilter = null;
    this.masterGain = null;
    this.analyser = null;
    this.exportDest = null;

    this.bgmObjectUrl = null;
    this.bgmFileMeta = null;
    this.origVolume = 1.0;
    this.bgmVolume = 0.6;
    this.bgmOffset = 0;
    this.bgmLoop = true;
    this.masterMuted = false;
    this.bassDb = 0;
    this.trebleDb = 0;
    this.fadeSec = 0;

    this.vizRaf = null;
    this.onTrackChange = () => {};
    this.onTimeUpdate = () => {};

    if (this.bgmEl) {
      this.bgmEl.loop = this.bgmLoop;
      this.bgmEl.addEventListener('timeupdate', () => {
        this.onTimeUpdate(this.bgmEl.currentTime, this.bgmEl.duration || 0);
      });
      this.bgmEl.addEventListener('ended', () => {
        if (!this.bgmLoop) this.onTrackChange({ playing: false });
      });
    }
  }

  ensureGraph() {
    if (!this.audioCtx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.audioCtx = new AudioCtx();
      this.masterGain = this.audioCtx.createGain();
      this.bgmGain = this.audioCtx.createGain();
      this.videoGain = this.audioCtx.createGain();

      // Real 2-band EQ on master bus
      this.bassFilter = this.audioCtx.createBiquadFilter();
      this.bassFilter.type = 'lowshelf';
      this.bassFilter.frequency.value = 180;
      this.bassFilter.gain.value = this.bassDb;

      this.trebleFilter = this.audioCtx.createBiquadFilter();
      this.trebleFilter.type = 'highshelf';
      this.trebleFilter.frequency.value = 3200;
      this.trebleFilter.gain.value = this.trebleDb;

      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 128;
      this.exportDest = this.audioCtx.createMediaStreamDestination();

      this.bgmGain.connect(this.bassFilter);
      this.videoGain.connect(this.bassFilter);
      this.bassFilter.connect(this.trebleFilter);
      this.trebleFilter.connect(this.masterGain);
      this.masterGain.connect(this.analyser);
      this.analyser.connect(this.audioCtx.destination);
      this.masterGain.connect(this.exportDest);

      this._applyGains();
    }

    if (this.bgmEl && !this.bgmSource) {
      try {
        this.bgmSource = this.audioCtx.createMediaElementSource(this.bgmEl);
        this.bgmSource.connect(this.bgmGain);
      } catch (err) {
        console.warn('[AudioEngine] BGM source already bound:', err);
      }
    }

    if (this.videoEl && !this.videoSource) {
      try {
        this.videoSource = this.audioCtx.createMediaElementSource(this.videoEl);
        this.videoSource.connect(this.videoGain);
      } catch (err) {
        console.warn('[AudioEngine] Video source already bound:', err);
      }
    }

    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }
    return this.audioCtx;
  }

  _applyGains() {
    if (this.masterGain) {
      this.masterGain.gain.value = this.masterMuted ? 0 : 1;
    }
    if (this.videoGain) {
      this.videoGain.gain.value = this.origVolume;
    } else if (this.videoEl) {
      this.videoEl.volume = this.origVolume;
      this.videoEl.muted = this.masterMuted;
    }
    if (this.bgmGain) {
      this.bgmGain.gain.value = this.bgmVolume;
    } else if (this.bgmEl) {
      this.bgmEl.volume = this.bgmVolume;
      this.bgmEl.muted = this.masterMuted;
    }
    if (this.bassFilter) this.bassFilter.gain.value = this.bassDb;
    if (this.trebleFilter) this.trebleFilter.gain.value = this.trebleDb;
  }

  validateAudioFile(file) {
    if (!file) return { ok: false, error: 'No audio file selected.' };
    const extOk = /\.(mp3|wav|ogg|m4a|aac|webm)$/i.test(file.name);
    if (!APP_CONFIG.limits.allowedAudioTypes.includes(file.type) && !extOk) {
      return { ok: false, error: 'Unsupported audio format. Use MP3, WAV, OGG, AAC, or M4A.' };
    }
    if (file.size > APP_CONFIG.limits.maxAudioFileBytes) {
      return { ok: false, error: 'Audio file exceeds the 50 MB limit.' };
    }
    return { ok: true };
  }

  async loadBackgroundMusic(file) {
    const check = this.validateAudioFile(file);
    if (!check.ok) throw new Error(check.error);

    if (this.bgmObjectUrl) URL.revokeObjectURL(this.bgmObjectUrl);
    this.bgmObjectUrl = URL.createObjectURL(file);
    this.bgmEl.src = this.bgmObjectUrl;
    this.bgmEl.loop = this.bgmLoop;

    await new Promise((resolve, reject) => {
      const onLoaded = () => { cleanup(); resolve(); };
      const onError = () => { cleanup(); reject(new Error('Could not decode audio track.')); };
      const cleanup = () => {
        this.bgmEl.removeEventListener('loadedmetadata', onLoaded);
        this.bgmEl.removeEventListener('error', onError);
      };
      this.bgmEl.addEventListener('loadedmetadata', onLoaded);
      this.bgmEl.addEventListener('error', onError);
      this.bgmEl.load();
    });

    this.bgmFileMeta = {
      name: file.name,
      size: file.size,
      type: file.type || 'audio',
      duration: this.bgmEl.duration || 0,
    };
    this.onTrackChange({ loaded: true, playing: false, meta: this.bgmFileMeta });
    return this.bgmFileMeta;
  }

  removeBackgroundMusic() {
    this.stopPreview();
    if (this.bgmObjectUrl) {
      URL.revokeObjectURL(this.bgmObjectUrl);
      this.bgmObjectUrl = null;
    }
    this.bgmEl.removeAttribute('src');
    this.bgmEl.load();
    this.bgmFileMeta = null;
    this.onTrackChange({ loaded: false, playing: false, meta: null });
  }

  hasMusic() {
    return Boolean(this.bgmFileMeta && this.bgmEl?.src);
  }

  setOriginalVolume(pct) {
    this.origVolume = Math.max(0, Math.min(1, Number(pct) / 100));
    this._applyGains();
  }

  setBackgroundVolume(pct) {
    this.bgmVolume = Math.max(0, Math.min(1, Number(pct) / 100));
    this._applyGains();
  }

  setBass(db) {
    this.bassDb = Math.max(-12, Math.min(12, Number(db) || 0));
    this._applyGains();
  }

  setTreble(db) {
    this.trebleDb = Math.max(-12, Math.min(12, Number(db) || 0));
    this._applyGains();
  }

  setFadeDuration(sec) {
    this.fadeSec = Math.max(0, Math.min(5, Number(sec) || 0));
  }

  setMusicOffset(sec) {
    this.bgmOffset = Math.max(0, Number(sec) || 0);
  }

  setLoop(flag) {
    this.bgmLoop = Boolean(flag);
    if (this.bgmEl) this.bgmEl.loop = this.bgmLoop;
  }

  setMasterMute(muted) {
    this.masterMuted = Boolean(muted);
    this._applyGains();
  }

  seekPreview(sec) {
    if (!this.hasMusic()) return;
    const dur = this.bgmEl.duration || 0;
    this.bgmEl.currentTime = Math.max(0, Math.min(dur, Number(sec) || 0));
  }

  async togglePreview() {
    if (!this.hasMusic()) return false;
    this.ensureGraph();
    if (this.bgmEl.paused) {
      if (this.bgmEl.currentTime < this.bgmOffset) {
        this.bgmEl.currentTime = Math.min(this.bgmOffset, Math.max(0, (this.bgmEl.duration || 0) - 0.1));
      }
      await this.bgmEl.play();
      this.startVisualizer();
      this.onTrackChange({ loaded: true, playing: true, meta: this.bgmFileMeta });
      return true;
    }
    this.bgmEl.pause();
    this.onTrackChange({ loaded: true, playing: false, meta: this.bgmFileMeta });
    return false;
  }

  stopPreview() {
    if (this.bgmEl) this.bgmEl.pause();
    this.onTrackChange({ loaded: this.hasMusic(), playing: false, meta: this.bgmFileMeta });
  }

  /**
   * Synchronize background music playback & optional fade-in/out envelope with video trim range.
   */
  syncWithVideoTime(videoTime, trimStart = 0, isPlaying = false, trimEnd = 0) {
    if (!this.hasMusic()) return;
    const duration = this.bgmEl.duration || 0;
    if (duration <= 0) return;

    const elapsed = Math.max(0, videoTime - trimStart);
    let target = this.bgmOffset + elapsed;
    if (this.bgmLoop && duration > 0) {
      target = target % duration;
    } else if (target >= duration) {
      this.bgmEl.pause();
      return;
    }

    // Apply smooth fade-in / fade-out envelope on BGM gain
    if (this.bgmGain) {
      let env = 1;
      if (this.fadeSec > 0 && trimEnd > trimStart) {
        const remaining = Math.max(0, trimEnd - videoTime);
        env = Math.min(1, elapsed / this.fadeSec, remaining / this.fadeSec);
      }
      this.bgmGain.gain.value = this.bgmVolume * Math.max(0, env);
    }

    if (Math.abs(this.bgmEl.currentTime - target) > 0.25) {
      try {
        this.bgmEl.currentTime = target;
      } catch {
        // Ignore seek error while loading
      }
    }

    if (isPlaying && this.bgmEl.paused) {
      this.ensureGraph();
      this.bgmEl.play().catch(() => {});
      this.startVisualizer();
    } else if (!isPlaying && !this.bgmEl.paused) {
      this.bgmEl.pause();
    }
  }

  getMixedAudioStream() {
    const ctx = this.ensureGraph();
    if (!ctx || !this.exportDest) return null;
    const tracks = this.exportDest.stream.getAudioTracks();
    return tracks.length > 0 ? this.exportDest.stream : null;
  }

  startVisualizer() {
    if (!this.canvas || !this.ctx2d || this.vizRaf) return;
    const draw = () => {
      this.vizRaf = requestAnimationFrame(draw);
      const ctx = this.ctx2d;
      const w = this.canvas.width;
      const h = this.canvas.height;
      ctx.fillStyle = '#03060c';
      ctx.fillRect(0, 0, w, h);

      ctx.strokeStyle = 'rgba(0, 210, 255, 0.14)';
      ctx.beginPath();
      ctx.moveTo(0, h / 2);
      ctx.lineTo(w, h / 2);
      ctx.stroke();

      if (!this.analyser) return;
      const bins = this.analyser.frequencyBinCount;
      const data = new Uint8Array(bins);
      this.analyser.getByteFrequencyData(data);

      const barW = (w / bins) * 0.78;
      const gap = (w / bins) * 0.22;

      const grad = ctx.createLinearGradient(0, h, 0, 0);
      grad.addColorStop(0, '#0055ff');
      grad.addColorStop(0.65, '#00b7ff');
      grad.addColorStop(1, '#4df7ff');
      ctx.fillStyle = grad;

      let activeEnergy = 0;
      for (let i = 0; i < bins; i++) {
        const val = data[i];
        activeEnergy += val;
        const barH = Math.max(3, (val / 255) * (h - 20));
        const x = i * (barW + gap) + gap * 0.5;
        ctx.fillRect(x, h - barH - 6, barW, barH);
      }

      if (activeEnergy === 0 && (!this.bgmEl || this.bgmEl.paused) && (!this.videoEl || this.videoEl.paused)) {
        cancelAnimationFrame(this.vizRaf);
        this.vizRaf = null;
      }
    };
    draw();
  }

  renderIdleVisualizer() {
    if (!this.canvas || !this.ctx2d) return;
    const ctx = this.ctx2d;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.fillStyle = '#03060c';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(0, 210, 255, 0.22)';
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();
    ctx.fillStyle = '#6c83a3';
    ctx.font = '500 13px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(this.hasMusic() ? 'Press Play Preview or Video Play for live spectrum' : 'Upload an audio track to visualize frequencies', w / 2, h / 2 - 12);
    ctx.textAlign = 'left';
  }
}
