/**
 * Real Browser Export Engine (MediaRecorder API + Web Audio API)
 * - Probes real MediaRecorder.isTypeSupported() capabilities (prefers WebM VP9/VP8 + Opus for audio).
 * - Combines canvas video track + microphone / mixed audio track into one synchronized MediaStream.
 * - Never renames WebM to MP4: derives container extension strictly from actual blob MIME type.
 * - Verifies actual audio track presence inside the final exported Blob via container inspection.
 * - Handles 1080p, 720p, 480p & source resolution while preserving original aspect ratio.
 */

import { APP_CONFIG } from '../config.js?v=3.5';

const CODEC_CANDIDATES = [
  { id: 'webm-vp9-opus', label: 'WebM (VP9 + Opus)', mimeType: 'video/webm;codecs=vp9,opus', ext: 'webm', container: 'WebM', supportsAudio: true },
  { id: 'webm-vp8-opus', label: 'WebM (VP8 + Opus)', mimeType: 'video/webm;codecs=vp8,opus', ext: 'webm', container: 'WebM', supportsAudio: true },
  { id: 'webm-default', label: 'WebM (Browser Default)', mimeType: 'video/webm', ext: 'webm', container: 'WebM', supportsAudio: true },
  { id: 'mp4-h264-aac', label: 'MP4 (H.264 + AAC)', mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4', container: 'MP4', supportsAudio: true },
  { id: 'mp4-avc', label: 'MP4 (AVC / H.264)', mimeType: 'video/mp4;codecs=avc1', ext: 'mp4', container: 'MP4', supportsAudio: false },
  { id: 'mp4-default', label: 'MP4 (Browser Default)', mimeType: 'video/mp4', ext: 'mp4', container: 'MP4', supportsAudio: true },
];

/**
 * Derive actual file extension strictly from the recorder's real MIME type.
 * Never falsely names a WebM blob as .mp4!
 */
export function resolveActualExtension(mimeType) {
  const m = String(mimeType || '').toLowerCase();
  if (m.includes('mp4')) return 'mp4';
  if (m.includes('webm')) return 'webm';
  if (m.includes('matroska') || m.includes('mkv')) return 'mkv';
  if (m.includes('ogg')) return 'ogv';
  return 'webm';
}

function bytesContainAscii(bytes, needle) {
  const nLen = needle.length;
  for (let i = 0; i <= bytes.length - nLen; i++) {
    let ok = true;
    for (let j = 0; j < nLen; j++) {
      if (bytes[i + j] !== needle.charCodeAt(j)) { ok = false; break; }
    }
    if (ok) return true;
  }
  return false;
}

/**
 * Inspect actual exported Blob header bytes (up to 512 KB) to verify whether
 * a real audio track is muxed inside the container (EBML WebM / ISO BMFF MP4).
 */
export async function verifyContainerHasAudio(blob) {
  if (!blob || blob.size < 32) return false;
  try {
    const slice = blob.slice(0, Math.min(blob.size, 512 * 1024));
    const buf = await slice.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const mime = String(blob.type || '').toLowerCase();

    if (mime.includes('mp4')) {
      return bytesContainAscii(bytes, 'soun') || bytesContainAscii(bytes, 'mp4a') || bytesContainAscii(bytes, 'Opus');
    }
    // WebM / Matroska audio codec IDs or TrackType=2 element (0x83 0x81 0x02)
    if (
      bytesContainAscii(bytes, 'A_OPUS') ||
      bytesContainAscii(bytes, 'A_VORBIS') ||
      bytesContainAscii(bytes, 'A_AAC') ||
      bytesContainAscii(bytes, 'A_PCM')
    ) {
      return true;
    }
    for (let i = 0; i < bytes.length - 3; i++) {
      if (bytes[i] === 0x83 && bytes[i + 1] === 0x81 && bytes[i + 2] === 0x02) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

export class ExportEngine {
  constructor() {
    this.mediaRecorder = null;
    this.chunks = [];
    this.isExporting = false;
    this.cancelRequested = false;
    this.exportCanvas = document.createElement('canvas');
    this.exportCtx = this.exportCanvas.getContext('2d');
    this.liveScaleRaf = null;
    this.history = [];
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

  /**
   * Pick the best supported codec, strongly preferring WebM VP9/VP8 + Opus when audio is required.
   */
  getBestDefaultCodec(requireAudio = true) {
    const list = this.probeSupportedCodecs();
    if (requireAudio) {
      const preferredOrder = ['webm-vp9-opus', 'webm-vp8-opus', 'mp4-h264-aac', 'webm-default', 'mp4-default'];
      for (const id of preferredOrder) {
        const hit = list.find((c) => c.id === id && c.supported);
        if (hit) return hit;
      }
    }
    return list.find((c) => c.supported) || null;
  }

  estimateFileSizeBytes(durationSec, qualityKey = 'medium') {
    const dur = Math.max(0, Number(durationSec) || 0);
    const q = APP_CONFIG.exportPresets.qualities[qualityKey] || APP_CONFIG.exportPresets.qualities.medium;
    const totalBps = (q.videoBitsPerSecond + q.audioBitsPerSecond) * 0.85;
    return Math.round((totalBps * dur) / 8);
  }

  computeTargetDimensions(srcW, srcH, presetKey) {
    const w = Math.max(2, Number(srcW) || 1280);
    const h = Math.max(2, Number(srcH) || 720);
    const preset = APP_CONFIG.exportPresets.resolutions[presetKey];
    if (!preset || presetKey === 'source' || preset.width === 0) {
      return { width: w - (w % 2), height: h - (h % 2) };
    }
    const aspect = w / h;
    // Handle portrait mobile videos properly (don't crush 720x1280 to 480x720 sideways)
    const maxLong = preset.width;
    const maxShort = preset.height;
    let outW;
    let outH;
    if (w >= h) {
      outW = maxLong;
      outH = Math.round(outW / aspect);
      if (outH > maxShort) {
        outH = maxShort;
        outW = Math.round(outH * aspect);
      }
    } else {
      outH = maxLong;
      outW = Math.round(outH * aspect);
      if (outW > maxShort) {
        outW = maxShort;
        outH = Math.round(outW / aspect);
      }
    }
    outW = Math.max(160, outW - (outW % 2));
    outH = Math.max(160, outH - (outH % 2));
    return { width: outW, height: outH };
  }

  _createRecorder(stream, codec, quality, hasAudioTrack) {
    const attempts = [];
    if (codec?.supported && codec.mimeType) {
      attempts.push({
        mimeType: codec.mimeType,
        videoBitsPerSecond: quality.videoBitsPerSecond,
        ...(hasAudioTrack ? { audioBitsPerSecond: quality.audioBitsPerSecond } : {}),
      });
    }
    if (hasAudioTrack) {
      for (const fallbackMime of ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']) {
        if (MediaRecorder.isTypeSupported?.(fallbackMime) && fallbackMime !== codec?.mimeType) {
          attempts.push({
            mimeType: fallbackMime,
            videoBitsPerSecond: quality.videoBitsPerSecond,
            audioBitsPerSecond: quality.audioBitsPerSecond,
          });
        }
      }
    }

    for (const opts of attempts) {
      try {
        return new MediaRecorder(stream, opts);
      } catch {
        // Try next supported codec option
      }
    }
    return new MediaRecorder(stream);
  }

  _recordHistory(item) {
    this.history.unshift({
      ...item,
      id: `exp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    });
    if (this.history.length > 8) {
      const removed = this.history.pop();
      try { URL.revokeObjectURL(removed.url); } catch { /* ignore */ }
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
    this.exportCtx.imageSmoothingEnabled = true;
    this.exportCtx.imageSmoothingQuality = 'high';

    const quality = APP_CONFIG.exportPresets.qualities[qualityKey] || APP_CONFIG.exportPresets.qualities.medium;
    const trimStart = videoEditor.timeline.trimStart;
    const trimEnd = videoEditor.timeline.trimEnd;
    const clipDuration = Math.max(0.2, trimEnd - trimStart);

    if (typeof this.exportCanvas.captureStream !== 'function') {
      throw new Error('Canvas stream capture (captureStream) is not supported in this browser.');
    }

    const canvasStream = this.exportCanvas.captureStream(Number(fps) || 30);
    const tracks = [...canvasStream.getVideoTracks()];
    let attachedAudioTrack = false;

    try {
      const mixedAudio = audioEngine.getMixedAudioStream();
      if (mixedAudio) {
        const aTracks = mixedAudio.getAudioTracks();
        if (aTracks.length > 0) {
          for (const aTrack of aTracks) {
            tracks.push(aTrack);
          }
          attachedAudioTrack = true;
        }
      }
    } catch (audioErr) {
      console.warn('[ExportEngine] Audio track attachment warning:', audioErr);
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
    this.exportCtx.clearRect(0, 0, width, height);
    this.exportCtx.drawImage(srcCanvas, 0, 0, width, height);

    const recorder = this._createRecorder(combinedStream, codec, quality, attachedAudioTrack);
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

      recorder.onstop = async () => {
        cleanup();
        if (this.cancelRequested) {
          reject(new Error('Export cancelled by user.'));
          return;
        }
        if (recorderErr) {
          reject(recorderErr);
          return;
        }
        const actualMime = recorder.mimeType || codec.mimeType || 'video/webm';
        const blob = new Blob(this.chunks, { type: actualMime });
        if (!blob || blob.size === 0) {
          reject(new Error('Export finished with an empty file (0 bytes). Try WebM (VP8 + Opus) or lower resolution.'));
          return;
        }
        const actualExt = resolveActualExtension(blob.type || actualMime);
        const hasAudioInFile = await verifyContainerHasAudio(blob);
        const url = URL.createObjectURL(blob);
        const safeName = String(filename || 'sj-mask-studio-export').replace(/[^a-zA-Z0-9_-]+/g, '-');
        const result = {
          blob,
          url,
          size: blob.size,
          mimeType: blob.type || actualMime,
          filename: `${safeName}.${actualExt}`,
          duration: clipDuration,
          width,
          height,
          hasAudio: hasAudioInFile,
          requestedAudio: attachedAudioTrack,
        };
        this._recordHistory(result);
        resolve(result);
      };

      const pumpFrame = () => {
        if (finished || this.cancelRequested) return;
        const cur = videoEditor.videoEl.currentTime;
        videoEditor.renderFrameNow();
        this.exportCtx.clearRect(0, 0, width, height);
        this.exportCtx.drawImage(srcCanvas, 0, 0, width, height);

        const elapsed = Math.max(0, Math.min(clipDuration, cur - trimStart));
        const pct = Math.min(99, (elapsed / clipDuration) * 100);
        const wallElapsedSec = Math.max(0.1, (performance.now() - wallStart) / 1000);
        const etaSec = elapsed > 0.25 ? Math.max(0, (clipDuration - elapsed) * (wallElapsedSec / elapsed)) : null;

        onProgress({
          stage: attachedAudioTrack ? 'Encoding video & synchronized audio...' : 'Encoding video frames...',
          percent: pct,
          elapsed,
          total: clipDuration,
          etaSec,
        });

        if (cur >= trimEnd - 0.04 || videoEditor.videoEl.ended) {
          finished = true;
          onProgress({ stage: 'Finalizing & verifying audio track...', percent: 100, elapsed: clipDuration, total: clipDuration, etaSec: 0 });
          videoEditor.pause();
          setTimeout(() => {
            if (recorder.state !== 'inactive') recorder.stop();
          }, 150);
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

  /**
   * Real-time Live Camera + Microphone recording.
   * Combines the rendered mask canvas stream with the live microphone MediaStreamTrack.
   * Refuses to silently drop audio when expectAudio=true.
   */
  startLiveRecording({
    sourceCanvas,
    audioTrack = null,
    expectAudio = true,
    codec = null,
    resolutionKey = 'source',
    qualityKey = 'medium',
    fps = 30,
    filename = 'sj-live-capture',
  }) {
    if (this.isExporting) throw new Error('A recording/export is already running.');
    if (!sourceCanvas || !sourceCanvas.width || !sourceCanvas.height) {
      throw new Error('Live canvas is empty. Start the camera first.');
    }

    const hasLiveAudio = Boolean(audioTrack && audioTrack.readyState === 'live');
    if (expectAudio && !hasLiveAudio) {
      throw new Error('Microphone audio track is unavailable. Grant microphone permission or choose Record Video Only.');
    }

    const chosen = (codec && codec.supported ? codec : null) || this.getBestDefaultCodec(hasLiveAudio);
    if (!chosen) throw new Error('MediaRecorder is unavailable in this browser.');

    const quality = APP_CONFIG.exportPresets.qualities[qualityKey] || APP_CONFIG.exportPresets.qualities.medium;

    // Optional live resolution scaling (preserving exact source aspect ratio)
    const { width, height } = this.computeTargetDimensions(sourceCanvas.width, sourceCanvas.height, resolutionKey);
    const needsScale = width !== sourceCanvas.width || height !== sourceCanvas.height;
    let captureTarget = sourceCanvas;

    if (needsScale) {
      this.exportCanvas.width = width;
      this.exportCanvas.height = height;
      this.exportCtx.imageSmoothingEnabled = true;
      this.exportCtx.imageSmoothingQuality = 'high';
      this.exportCtx.drawImage(sourceCanvas, 0, 0, width, height);
      captureTarget = this.exportCanvas;
    }

    const canvasStream = captureTarget.captureStream(Number(fps) || 30);
    const combinedTracks = [...canvasStream.getVideoTracks()];
    let clonedAudioTrack = null;

    if (hasLiveAudio) {
      // Clone track so stopping the recording does NOT kill the user's live mic monitor if desired
      clonedAudioTrack = audioTrack.clone();
      clonedAudioTrack.enabled = audioTrack.enabled;
      combinedTracks.push(clonedAudioTrack);
    }

    const combinedStream = new MediaStream(combinedTracks);
    this.chunks = [];
    this.isExporting = true;

    const recorder = this._createRecorder(combinedStream, chosen, quality, hasLiveAudio);
    this.mediaRecorder = recorder;
    const startedAt = performance.now();

    // If scaling live frames, continuously pump frames onto exportCanvas
    const pumpLive = () => {
      if (!this.isExporting || !needsScale) return;
      this.exportCtx.clearRect(0, 0, width, height);
      this.exportCtx.drawImage(sourceCanvas, 0, 0, width, height);
      this.liveScaleRaf = requestAnimationFrame(pumpLive);
    };
    if (needsScale) {
      this.liveScaleRaf = requestAnimationFrame(pumpLive);
    }

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this.chunks.push(e.data);
    };

    const stopStreams = () => {
      if (this.liveScaleRaf) {
        cancelAnimationFrame(this.liveScaleRaf);
        this.liveScaleRaf = null;
      }
      canvasStream.getTracks().forEach((t) => {
        try { t.stop(); } catch { /* ignore */ }
      });
      if (clonedAudioTrack) {
        try { clonedAudioTrack.stop(); } catch { /* ignore */ }
      }
    };

    const donePromise = new Promise((resolve, reject) => {
      recorder.onerror = (e) => {
        this.isExporting = false;
        stopStreams();
        reject(e.error || new Error('Live recording failed.'));
      };
      recorder.onstop = async () => {
        this.isExporting = false;
        stopStreams();
        const actualMime = recorder.mimeType || chosen.mimeType || 'video/webm';
        const blob = new Blob(this.chunks, { type: actualMime });
        if (!blob.size) {
          reject(new Error('Recorded clip is empty (0 bytes).'));
          return;
        }
        const actualExt = resolveActualExtension(blob.type || actualMime);
        const hasAudioInFile = await verifyContainerHasAudio(blob);
        const url = URL.createObjectURL(blob);
        const safeName = String(filename || 'sj-live-capture').replace(/[^a-zA-Z0-9_-]+/g, '-');
        const result = {
          blob,
          url,
          size: blob.size,
          mimeType: blob.type || actualMime,
          filename: `${safeName}-${Date.now()}.${actualExt}`,
          duration: (performance.now() - startedAt) / 1000,
          width,
          height,
          hasAudio: hasAudioInFile,
          requestedAudio: hasLiveAudio,
        };
        this._recordHistory(result);
        resolve(result);
      };
    });

    // Keep live mute synced dynamically to clonedAudioTrack when recording
    const syncMute = (muted) => {
      if (clonedAudioTrack) clonedAudioTrack.enabled = !muted;
    };

    recorder.start(250);
    return {
      codec: chosen,
      actualMimeType: recorder.mimeType || chosen.mimeType,
      hasAudioTrack: hasLiveAudio,
      syncMute,
      donePromise,
    };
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
