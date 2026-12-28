/**
 * Interactive Video Timeline & Trim Range Controller
 * Extracts real thumbnail filmstrip + optional audio waveform envelope from the uploaded video
 * and provides pointer-friendly scrubbing + draggable Trim In / Trim Out handles.
 */

export function formatTimecode(seconds) {
  const s = Math.max(0, Number(seconds) || 0);
  const mins = Math.floor(s / 60);
  const secs = Math.floor(s % 60);
  const centis = Math.floor((s - Math.floor(s)) * 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(centis).padStart(2, '0')}`;
}

export class TimelineController {
  constructor(elements, callbacks = {}) {
    this.track = elements.track;
    this.thumbsCanvas = elements.thumbsCanvas;
    this.ruler = elements.ruler;
    this.maskLeft = elements.maskLeft;
    this.maskRight = elements.maskRight;
    this.selected = elements.selected;
    this.handleStart = elements.handleStart;
    this.handleEnd = elements.handleEnd;
    this.playhead = elements.playhead;

    this.onSeek = callbacks.onSeek ?? (() => {});
    this.onTrimChange = callbacks.onTrimChange ?? (() => {});

    this.duration = 0;
    this.currentTime = 0;
    this.trimStart = 0;
    this.trimEnd = 0;
    this.dragMode = null;
    this._thumbGenId = 0;

    this._bindEvents();
  }

  _bindEvents() {
    if (!this.track) return;

    const getRatio = (clientX) => {
      const rect = this.track.getBoundingClientRect();
      if (!rect.width) return 0;
      return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    };

    const onPointerMove = (e) => {
      if (!this.dragMode || this.duration <= 0) return;
      const t = getRatio(e.clientX) * this.duration;
      const minGap = Math.min(0.25, this.duration * 0.05);

      if (this.dragMode === 'scrub') {
        this.currentTime = Math.max(this.trimStart, Math.min(this.trimEnd, t));
        this.render();
        this.onSeek(this.currentTime);
      } else if (this.dragMode === 'start') {
        this.trimStart = Math.max(0, Math.min(this.trimEnd - minGap, t));
        if (this.currentTime < this.trimStart) {
          this.currentTime = this.trimStart;
          this.onSeek(this.currentTime);
        }
        this.render();
        this.onTrimChange(this.trimStart, this.trimEnd);
      } else if (this.dragMode === 'end') {
        this.trimEnd = Math.min(this.duration, Math.max(this.trimStart + minGap, t));
        if (this.currentTime > this.trimEnd) {
          this.currentTime = this.trimEnd;
          this.onSeek(this.currentTime);
        }
        this.render();
        this.onTrimChange(this.trimStart, this.trimEnd);
      }
    };

    const onPointerUp = () => {
      this.dragMode = null;
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };

    const startDrag = (mode, e) => {
      if (this.duration <= 0) return;
      e.preventDefault();
      e.stopPropagation();
      this.dragMode = mode;
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      if (mode === 'scrub') onPointerMove(e);
    };

    this.handleStart?.addEventListener('pointerdown', (e) => startDrag('start', e));
    this.handleEnd?.addEventListener('pointerdown', (e) => startDrag('end', e));
    this.track.addEventListener('pointerdown', (e) => startDrag('scrub', e));
  }

  setDuration(duration) {
    this.duration = Math.max(0, Number(duration) || 0);
    this.trimStart = 0;
    this.trimEnd = this.duration;
    this.currentTime = 0;
    this._renderRuler();
    this.render();
  }

  setCurrentTime(time) {
    this.currentTime = Math.max(0, Math.min(this.duration || 0, Number(time) || 0));
    this.render();
  }

  setTrim(start, end) {
    if (this.duration <= 0) return;
    const minGap = Math.min(0.25, this.duration * 0.05);
    const s = Math.max(0, Math.min(this.duration - minGap, Number(start) || 0));
    const e = Math.min(this.duration, Math.max(s + minGap, Number(end) || this.duration));
    this.trimStart = s;
    this.trimEnd = e;
    if (this.currentTime < s) this.currentTime = s;
    if (this.currentTime > e) this.currentTime = e;
    this.render();
    this.onTrimChange(this.trimStart, this.trimEnd);
  }

  resetTrim() {
    if (this.duration <= 0) return;
    this.trimStart = 0;
    this.trimEnd = this.duration;
    this.render();
    this.onTrimChange(this.trimStart, this.trimEnd);
  }

  _renderRuler() {
    if (!this.ruler) return;
    this.ruler.innerHTML = '';
    if (this.duration <= 0) return;
    const tickCount = 8;
    for (let i = 0; i <= tickCount; i++) {
      const ratio = i / tickCount;
      const tick = document.createElement('div');
      tick.className = 'ruler-tick';
      tick.style.left = `${(ratio * 100).toFixed(2)}%`;
      tick.textContent = formatTimecode(ratio * this.duration).slice(0, 5);
      this.ruler.appendChild(tick);
    }
  }

  render() {
    if (!this.track) return;
    const dur = this.duration > 0 ? this.duration : 1;
    const startPct = (this.trimStart / dur) * 100;
    const endPct = (this.trimEnd / dur) * 100;
    const playPct = (this.currentTime / dur) * 100;

    if (this.maskLeft) this.maskLeft.style.width = `${startPct}%`;
    if (this.maskRight) this.maskRight.style.width = `${Math.max(0, 100 - endPct)}%`;
    if (this.selected) {
      this.selected.style.left = `${startPct}%`;
      this.selected.style.right = `${Math.max(0, 100 - endPct)}%`;
    }
    if (this.playhead) this.playhead.style.left = `${playPct}%`;
  }

  async generateThumbnails(videoUrl, fileSizeBytes = 0) {
    if (!this.thumbsCanvas || !videoUrl) return;
    const genId = ++this._thumbGenId;
    const ctx = this.thumbsCanvas.getContext('2d');
    const w = this.thumbsCanvas.width;
    const h = this.thumbsCanvas.height;
    ctx.fillStyle = '#070b12';
    ctx.fillRect(0, 0, w, h);

    const probe = document.createElement('video');
    probe.muted = true;
    probe.playsInline = true;
    probe.preload = 'auto';
    probe.src = videoUrl;

    await new Promise((resolve) => {
      probe.onloadedmetadata = resolve;
      probe.onerror = resolve;
    });

    const dur = probe.duration;
    if (!dur || !Number.isFinite(dur)) return;

    const frames = 12;
    const cellW = w / frames;

    for (let i = 0; i < frames; i++) {
      if (genId !== this._thumbGenId) { probe.removeAttribute('src'); probe.load(); return; }
      const targetTime = Math.min(dur - 0.05, (i + 0.5) * (dur / frames));
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1200);
        probe.onseeked = () => {
          clearTimeout(timer);
          try {
            ctx.drawImage(probe, i * cellW, 0, cellW, h);
          } catch {
            // Skip frame if unavailable
          }
          resolve();
        };
        try {
          probe.currentTime = Math.max(0, targetTime);
        } catch {
          clearTimeout(timer);
          resolve();
        }
      });
    }
    probe.removeAttribute('src');
    probe.load();

    // Overlay real audio waveform envelope decoded from the video file (capped at 40 MB to prevent mobile OOM)
    if (genId !== this._thumbGenId || (fileSizeBytes && fileSizeBytes > 40 * 1024 * 1024)) return;
    try {
      const res = await fetch(videoUrl);
      const buf = await res.arrayBuffer();
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ac = new AudioCtx();
      const decoded = await ac.decodeAudioData(buf);
      if (genId !== this._thumbGenId) { ac.close().catch(() => {}); return; }
      const ch = decoded.getChannelData(0);
      const bins = 240;
      const step = Math.max(1, Math.floor(ch.length / bins));
      ctx.save();
      ctx.fillStyle = 'rgba(0, 229, 255, 0.42)';
      const barW = w / bins;
      for (let i = 0; i < bins; i++) {
        let peak = 0;
        const start = i * step;
        for (let j = 0; j < step; j += Math.max(1, Math.floor(step / 64))) {
          const v = Math.abs(ch[start + j] || 0);
          if (v > peak) peak = v;
        }
        const barH = Math.max(1, peak * (h * 0.46));
        ctx.fillRect(i * barW, h - barH, Math.max(1, barW - 1), barH);
      }
      ctx.restore();
      ac.close().catch(() => {});
    } catch {
      // Silently skip waveform when video has no audio track or unsupported codec
    }
  }
}
