/**
 * Real Browser Export Engine (MediaRecorder API + Web Audio API)
 * - Probes real MediaRecorder.isTypeSupported() capabilities.
 * - Enables MP4 ONLY when a compatible browser encoder is genuinely available.
 * - Provides real output size estimate, live ETA, Cancel, and session Export History.
 * - Never emits fake success messages: validates Blob size > 0 and recorder errors.
 */

import { APP_CONFIG } from '../config.js';

const CODEC_CANDIDATES = [
  { id: 'webm-vp9-opus', label: 'WebM (VP9 + Opus)', mimeType: 'video/webm;codecs=vp9,opus', ext: 'webm', container: 'WebM' },
  { id: 'webm-vp8-opus', label: 'WebM (VP8 + Opus)', mimeType: 'video/webm;codecs=vp8,opus', ext: 'webm', container: 'WebM' },
  { id: 'webm-default', label: 'WebM (Browser Default)', mimeType: 'video/webm', ext: 'webm', container: 'WebM' },
  { id: 'mp4-h264-aac', label: 'MP4 (H.264 + AAC)', mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4', container: 'MP4' },
  { id: 'mp4-avc', label: 'MP4 (AVC / H.264)', mimeType: 'video/mp4;codecs=avc1', ext: 'mp4', container: 'MP4' },
  { id: 'mp4-default', label: 'MP4 (Browser Default)', mimeType: 'video/mp4', ext: 'mp4', container: 'MP4' },
];

export class ExportEngine {
  constructor() {
    this.mediaRecorder = null;
    this.chunks = [];
    this.isExporting = false;
    this.cancelRequested = false;
    this.exportCanvas = document.createElement('canvas');
    this.exportCtx = this.exportCanvas.getContext('2d');
    this.history = []; // session-verified exports
  }

  probeSupportedCodecs() {
    const hasMR = typeof window.MediaRecorder !== 'undefined';
    return CODEC_CANDIDATES.map((c) => {
      let supported = false;
      if (hasMR && typeof MediaRecorder.isTypeSupported === 'function') {
        try {
          supported = MediaRecorder.isTypeSupported(c.mimeType);
        } catch {
          supported = false;
        }
      }
      return { ...c, supported };
    });
  }

  getBestDefaultCodec() {
    const list = this.probeSupportedCodecs();
    return list.find((c) => c.supported) || null;
  }

  estimateFileSizeBytes(durationSec, qualityKey = 'medium') {
    const dur = Math.max(0, Number(durationSec) || 0);
    const q = APP_CONFIG.exportPresets.qualities[qualityKey] || APP_CONFIG.exportPresets.qualities.medium;
    const totalBps = (q.videoBitsPerSecond + q.audioBitsPerSecond) * 0.85; // VBR typical factor
    return Math.round((totalBps * dur) / 8);
  }

  computeTargetDimensions(srcW, srcH, presetKey) {
    const preset = APP_CONFIG.exportPresets.resolutions[presetKey];
    if (!preset || presetKey === 'source' || preset.width === 0) {
      return { width: srcW - (srcW % 2), height: srcH - (srcH % 2) };
    }
    const aspect = srcW / Math.max(1, srcH);
    let outW = preset.width;
    let outH = Math.round(outW / aspect);
    if (outH > preset.height) {
      outH = preset.height;
      outW = Math.round(outH * aspect);
    }
    outW = Math.max(160, outW - (outW % 2));
    outH = Math.max(120, outH - (outH % 2));
    return { width: outW, height: outH };
  }

  _recordHistory(item) {
    this.history.unshift({
      ...item,
      id: `exp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    });
    if (this.history.length > 8) {
      const removed = this.history.pop();
      try {
        URL.revokeObjectURL(removed.url);
      } catch {
        // Ignore
      }
    }
  }

  clearHistory() {
    for (const item of this.history) {
      try { URL.revokeObjectURL(item.url); } catch { /* ignore */ }
    }
    this.history = [];
  }

  async exportEditedVideo({
    videoEditor,
    audioEngine,
    codec,
    resolutionKey = '720p',
    qualityKey = 'medium',
    fps = 30,
    filename = 'sj-mask-studio-export',
    onProgress = () => {},
  }) {
    if (this.isExporting) throw new Error('An export is already in progress.');
    if (!videoEditor?.isLoaded) throw new Error('No video loaded in Video Editor. Please upload a video first.');
    if (!codec || !codec.supported) throw new Error('Selected video codec is not supported by this browser.');

    const srcCanvas = videoEditor.canvasEl;
    const { width, height } = this.computeTargetDimensions(srcCanvas.width, srcCanvas.height, resolutionKey);
    this.exportCanvas.width = width;
    this.exportCanvas.height = height;

    const quality = APP_CONFIG.exportPresets.qualities[qualityKey] || APP_CONFIG.exportPresets.qualities.medium;
    const trimStart = videoEditor.timeline.trimStart;
    const trimEnd = videoEditor.timeline.trimEnd;
    const clipDuration = Math.max(0.2, trimEnd - trimStart);

    if (typeof this.exportCanvas.captureStream !== 'function') {
      throw new Error('Canvas stream capture (captureStream) is not supported in this browser.');
    }

    const canvasStream = this.exportCanvas.captureStream(Number(fps) || 30);
    const tracks = [...canvasStream.getVideoTracks()];

    try {
      const mixedAudio = audioEngine.getMixedAudioStream();
      if (mixedAudio) {
        for (const aTrack of mixedAudio.getAudioTracks()) {
          tracks.push(aTrack);
        }
      }
    } catch (audioErr) {
      console.warn('[ExportEngine] Proceeding without mixed audio track:', audioErr);
    }

    const combinedStream = new MediaStream(tracks);
    this.chunks = [];
    this.cancelRequested = false;
    this.isExporting = true;
    videoEditor.isExporting = true;

    const origLoop = videoEditor.loop;
    videoEditor.setLoop(false);
    videoEditor.pause();

    await new Promise((resolve) => {
      if (Math.abs(videoEditor.videoEl.currentTime - trimStart) < 0.03) { resolve(); return; }
      const timer = setTimeout(() => { videoEditor.videoEl.removeEventListener('seeked', done); resolve(); }, 1500);
      const done = () => { clearTimeout(timer); videoEditor.videoEl.removeEventListener('seeked', done); resolve(); };
      videoEditor.videoEl.addEventListener('seeked', done);
      videoEditor.videoEl.currentTime = trimStart;
    });
    videoEditor.renderFrameNow();
    this.exportCtx.drawImage(srcCanvas, 0, 0, width, height);

    const recorderOptions = {
      mimeType: codec.mimeType,
      videoBitsPerSecond: quality.videoBitsPerSecond,
      audioBitsPerSecond: quality.audioBitsPerSecond,
    };

    let recorder;
    try {
      recorder = new MediaRecorder(combinedStream, recorderOptions);
    } catch {
      recorder = new MediaRecorder(combinedStream);
    }
    this.mediaRecorder = recorder;
    const wallStart = performance.now();

    return new Promise((resolve, reject) => {
      let pumpRaf = null;
      let recorderErr = null;
      let finished = false;

      const cleanup = () => {
        if (pumpRaf) cancelAnimationFrame(pumpRaf);
        pumpRaf = null;
        this.isExporting = false;
        videoEditor.isExporting = false;
        videoEditor.setLoop(origLoop);
        videoEditor.pause();
        audioEngine.syncWithVideoTime(videoEditor.videoEl.currentTime, trimStart, false, trimEnd);
        canvasStream.getTracks().forEach((t) => t.stop());
      };

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) this.chunks.push(event.data);
      };

      recorder.onerror = (event) => {
        recorderErr = event.error || new Error('MediaRecorder encoding error occurred.');
      };

      recorder.onstop = () => {
        cleanup();
        if (this.cancelRequested) {
          reject(new Error('Export cancelled by user.'));
          return;
        }
        if (recorderErr) {
          reject(recorderErr);
          return;
        }
        const blob = new Blob(this.chunks, { type: recorder.mimeType || codec.mimeType });
        if (!blob || blob.size === 0) {
          reject(new Error('Export finished with an empty file (0 bytes). Try WebM (VP8) or lower resolution.'));
          return;
        }
        const url = URL.createObjectURL(blob);
        const safeName = String(filename || 'sj-mask-studio-export').replace(/[^a-zA-Z0-9_-]+/g, '-');
        const result = {
          blob,
          url,
          size: blob.size,
          mimeType: blob.type || codec.mimeType,
          filename: `${safeName}.${codec.ext}`,
          duration: clipDuration,
          width,
          height,
        };
        this._recordHistory(result);
        resolve(result);
      };

      const pumpFrame = () => {
        if (finished || this.cancelRequested) return;
        const cur = videoEditor.videoEl.currentTime;
        videoEditor.renderFrameNow();
        this.exportCtx.drawImage(srcCanvas, 0, 0, width, height);

        const elapsed = Math.max(0, Math.min(clipDuration, cur - trimStart));
        const pct = Math.min(99, (elapsed / clipDuration) * 100);
        const wallElapsedSec = Math.max(0.1, (performance.now() - wallStart) / 1000);
        const etaSec = elapsed > 0.25 ? Math.max(0, (clipDuration - elapsed) * (wallElapsedSec / elapsed)) : null;

        onProgress({
          stage: 'Encoding frames & audio...',
          percent: pct,
          elapsed,
          total: clipDuration,
          etaSec,
        });

        if (cur >= trimEnd - 0.04 || videoEditor.videoEl.ended) {
          finished = true;
          onProgress({ stage: 'Finalizing container...', percent: 100, elapsed: clipDuration, total: clipDuration, etaSec: 0 });
          videoEditor.pause();
          setTimeout(() => {
            if (recorder.state !== 'inactive') recorder.stop();
          }, 120);
          return;
        }
        pumpRaf = requestAnimationFrame(pumpFrame);
      };

      recorder.start(250);
      audioEngine.syncWithVideoTime(trimStart, trimStart, true, trimEnd);
      videoEditor.videoEl.play()
        .then(() => {
          pumpFrame();
        })
        .catch((playErr) => {
          this.cancelRequested = true;
          if (recorder.state !== 'inactive') recorder.stop();
          else cleanup();
          reject(new Error(`Browser prevented playback for export: ${playErr.message}`));
        });
    });
  }

  startLiveRecording(sourceCanvas, codec, qualityKey = 'medium', fps = 30) {
    if (this.isExporting) throw new Error('A recording/export is already running.');
    const chosen = codec || this.getBestDefaultCodec();
    if (!chosen) throw new Error('MediaRecorder is unavailable in this browser.');

    const quality = APP_CONFIG.exportPresets.qualities[qualityKey] || APP_CONFIG.exportPresets.qualities.medium;
    const stream = sourceCanvas.captureStream(Number(fps) || 30);
    this.chunks = [];
    this.isExporting = true;

    let recorder;
    try {
      recorder = new MediaRecorder(stream, {
        mimeType: chosen.mimeType,
        videoBitsPerSecond: quality.videoBitsPerSecond,
      });
    } catch {
      recorder = new MediaRecorder(stream);
    }
    this.mediaRecorder = recorder;
    const startedAt = performance.now();

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this.chunks.push(e.data);
    };

    const donePromise = new Promise((resolve, reject) => {
      recorder.onerror = (e) => {
        this.isExporting = false;
        stream.getTracks().forEach((t) => t.stop());
        reject(e.error || new Error('Live recording failed.'));
      };
      recorder.onstop = () => {
        this.isExporting = false;
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(this.chunks, { type: recorder.mimeType || chosen.mimeType });
        if (!blob.size) {
          reject(new Error('Recorded clip is empty.'));
          return;
        }
        const url = URL.createObjectURL(blob);
        const result = {
          blob,
          url,
          size: blob.size,
          mimeType: blob.type || chosen.mimeType,
          filename: `sj-live-capture-${Date.now()}.${chosen.ext}`,
          duration: (performance.now() - startedAt) / 1000,
        };
        this._recordHistory(result);
        resolve(result);
      };
    });

    recorder.start(250);
    return { codec: chosen, donePromise };
  }

  stopLiveRecording() {
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      this.mediaRecorder.stop();
    }
  }

  cancel() {
    this.cancelRequested = true;
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      this.mediaRecorder.stop();
    }
  }
}
