/**
 * Face Tracking, One-Euro Adaptive Filtering, Real Blendshapes & Multi-Face Association
 * - Graceful temporary face-loss hold (<= 3 frames) with smooth alpha decay to eliminate flicker.
 * - Automatic face reacquisition & spike rejection to prevent sudden mask jumps.
 * - Dual-axis face fit geometry using forehead, temples, cheeks, eyes, nose bridge & chin.
 * - Swaps Left/Right expression scores cleanly when front camera mirroring is enabled.
 */

export const FACE_OVAL_INDICES = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288,
  397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136,
  172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
];
export const LEFT_EYE_INDICES = [33, 160, 158, 133, 153, 144];
export const RIGHT_EYE_INDICES = [362, 385, 387, 263, 373, 380];
export const LEFT_BROW_INDICES = [70, 63, 105, 66, 107];
export const RIGHT_BROW_INDICES = [336, 296, 334, 293, 300];
export const NOSE_BRIDGE_INDICES = [168, 6, 197, 195, 5, 4, 1];
export const LIPS_OUTER_INDICES = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185];

const DEFAULT_BLENDSHAPES = {
  eyeBlinkLeft: 0,
  eyeBlinkRight: 0,
  eyeSquintLeft: 0,
  eyeSquintRight: 0,
  jawOpen: 0,
  mouthClose: 0,
  mouthFunnel: 0,
  mouthPucker: 0,
  mouthSmileLeft: 0,
  mouthSmileRight: 0,
  mouthStretchLeft: 0,
  mouthStretchRight: 0,
  mouthSmile: 0,
  lipOpen: 0,
};

const HOLD_ALPHA_BY_MISS = [1.0, 0.94, 0.80, 0.60];

export function extractBlendshapes(rawBlendshapeEntry, mirrored = false) {
  const categories = rawBlendshapeEntry?.categories;
  if (!categories || !categories.length) {
    return { ...DEFAULT_BLENDSHAPES };
  }

  const map = Object.create(null);
  for (const cat of categories) {
    map[cat.categoryName] = Math.max(0, Math.min(1, Number(cat.score) || 0));
  }

  const bL = mirrored ? (map.eyeBlinkRight ?? 0) : (map.eyeBlinkLeft ?? 0);
  const bR = mirrored ? (map.eyeBlinkLeft ?? 0) : (map.eyeBlinkRight ?? 0);
  const sL = mirrored ? (map.eyeSquintRight ?? 0) : (map.eyeSquintLeft ?? 0);
  const sR = mirrored ? (map.eyeSquintLeft ?? 0) : (map.eyeSquintRight ?? 0);
  const smL = mirrored ? (map.mouthSmileRight ?? 0) : (map.mouthSmileLeft ?? 0);
  const smR = mirrored ? (map.mouthSmileLeft ?? 0) : (map.mouthSmileRight ?? 0);
  const stL = mirrored ? (map.mouthStretchRight ?? 0) : (map.mouthStretchLeft ?? 0);
  const stR = mirrored ? (map.mouthStretchLeft ?? 0) : (map.mouthStretchRight ?? 0);

  const jawOpen = map.jawOpen ?? 0;
  const mouthClose = map.mouthClose ?? 0;
  const mouthFunnel = map.mouthFunnel ?? 0;
  const mouthPucker = map.mouthPucker ?? 0;

  const lipOpen = Math.max(0, Math.min(1, jawOpen - mouthClose * 0.45 + mouthFunnel * 0.15));
  const mouthSmile = (smL + smR) * 0.5;

  return {
    eyeBlinkLeft: bL,
    eyeBlinkRight: bR,
    eyeSquintLeft: sL,
    eyeSquintRight: sR,
    jawOpen,
    mouthClose,
    mouthFunnel,
    mouthPucker,
    mouthSmileLeft: smL,
    mouthSmileRight: smR,
    mouthStretchLeft: stL,
    mouthStretchRight: stR,
    mouthSmile,
    lipOpen,
  };
}

/**
 * Extract true 3D head Euler angles (yaw, pitch, roll in radians) from MediaPipe's
 * 4x4 column-major facialTransformationMatrixes entry.
 * Automatically flips yaw & roll sign when front-camera mirroring is enabled.
 */
export function extractEulerFromMatrix(matrixEntry, mirrored = false) {
  const m = matrixEntry?.data;
  if (!m || m.length < 11) return null;

  // Column-major 3x3 rotation block (MediaPipe right-handed: +X right, +Y up, +Z toward viewer)
  const r00 = m[0];
  const r10 = m[1];
  const r02 = m[8];
  const r12 = m[9];
  const r22 = m[10];

  // MediaPipe unmirrored video:
  //   Person looks to their LEFT  (viewer's RIGHT) -> +yaw
  //   Person tilts head to viewer's RIGHT (CW)     -> +roll
  //   Person looks DOWN                            -> +pitch
  // When front camera is mirrored horizontally (CSS/canvas flipX):
  //   Both yaw & roll negate cleanly to match screen-space direction!
  let pitch = Math.asin(-Math.max(-1, Math.min(1, r12)));
  let yaw = Math.atan2(r02, r22);
  let roll = -Math.atan2(r10, r00);

  if (mirrored) {
    yaw = -yaw;
    roll = -roll;
  }

  return {
    yaw: Math.max(-1.05, Math.min(1.05, yaw)),
    pitch: Math.max(-0.82, Math.min(0.82, pitch)),
    roll: Math.max(-Math.PI, Math.min(Math.PI, roll)),
  };
}

class OneEuroFilter {
  constructor(minCutoff = 1.2, beta = 0.02, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.xPrev = null;
    this.dxPrev = 0;
    this.tPrev = null;
  }

  setParams(minCutoff, beta) {
    this.minCutoff = minCutoff;
    this.beta = beta;
  }

  _alpha(cutoff, dt) {
    const tau = 1 / (2 * Math.PI * Math.max(0.01, cutoff));
    return 1 / (1 + tau / Math.max(0.001, dt));
  }

  filter(value, timestampSec) {
    if (this.xPrev === null || this.tPrev === null) {
      this.xPrev = value;
      this.tPrev = timestampSec;
      this.dxPrev = 0;
      return value;
    }

    const dt = Math.max(1 / 240, Math.min(0.25, timestampSec - this.tPrev));
    const dx = (value - this.xPrev) / dt;
    const aD = this._alpha(this.dCutoff, dt);
    const dxHat = aD * dx + (1 - aD) * this.dxPrev;
    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const aX = this._alpha(cutoff, dt);
    const xHat = aX * value + (1 - aX) * this.xPrev;

    this.xPrev = xHat;
    this.dxPrev = dxHat;
    this.tPrev = timestampSec;
    return xHat;
  }
}

export class FaceTracker {
  constructor(smoothing = 0.65, options = {}) {
    this.smoothing = smoothing;
    this.tracks = new Map();
    this.nextId = 1;
    // Graceful temporary loss hold prevents 1-3 frame mask flicker during fast turns/blur
    this.holdFrames = options.holdFrames ?? 3;
    this.maxMissedFrames = 8; // Retain ID memory slightly longer for smooth reacquisition
  }

  _getFilterParams() {
    const s = Math.max(0, Math.min(0.95, this.smoothing));
    const minCutoff = 0.65 + (1 - s) * 5.0;
    const beta = 0.012 + (1 - s) * 0.095;
    return { minCutoff, beta };
  }

  setSmoothing(value) {
    this.smoothing = Math.max(0, Math.min(0.95, Number(value) || 0));
    const { minCutoff, beta } = this._getFilterParams();
    for (const track of this.tracks.values()) {
      if (track._filters) {
        Object.values(track._filters).forEach((f) => f.setParams(minCutoff, beta));
      }
    }
  }

  reset() {
    this.tracks.clear();
    this.nextId = 1;
  }

  /**
   * Compute full-face alignment geometry from forehead, temples, cheeks, eyes, nose & chin.
   */
  computePose(landmarks, width, height) {
    const px = (idx) => {
      const pt = landmarks[idx] || landmarks[1] || { x: 0.5, y: 0.5, z: 0 };
      return { x: pt.x * width, y: pt.y * height, z: (pt.z ?? 0) * width };
    };

    const forehead = px(10);
    const chin = px(152);
    const leftCheek = px(234);
    const rightCheek = px(454);
    const leftTemple = px(127);
    const rightTemple = px(356);
    const leftEyeOuter = px(33);
    const rightEyeOuter = px(263);
    const noseBridge = px(168);
    const noseTip = px(1);

    // Blend cheekbone & temple width (actual projected face width)
    const cheekSpan = Math.hypot(rightCheek.x - leftCheek.x, rightCheek.y - leftCheek.y);
    const templeSpan = Math.hypot(rightTemple.x - leftTemple.x, rightTemple.y - leftTemple.y);
    const rawWidth = Math.max(16, cheekSpan * 0.65 + templeSpan * 0.35);
    const rawHeight = Math.max(20, Math.hypot(chin.x - forehead.x, chin.y - forehead.y));

    const eyeMid = {
      x: (leftEyeOuter.x + rightEyeOuter.x) * 0.5,
      y: (leftEyeOuter.y + rightEyeOuter.y) * 0.5,
    };

    // Anchor center symmetrically between cheeks & forehead/chin (prevents drifting sideways when turned)
    const cheekMidX = (leftCheek.x + rightCheek.x) * 0.5;
    const cheekMidY = (leftCheek.y + rightCheek.y) * 0.5;
    const spineMidX = (forehead.x + chin.x) * 0.5;
    const spineMidY = (forehead.y + chin.y) * 0.5;

    const cx = cheekMidX * 0.55 + spineMidX * 0.25 + eyeMid.x * 0.2;
    const cy = cheekMidY * 0.3 + spineMidY * 0.52 + noseBridge.y * 0.18;

    // Head roll from outer eye corners (order by screen X so mirrored landmarks never invert roll by 180°)
    const screenLeftEye = leftEyeOuter.x <= rightEyeOuter.x ? leftEyeOuter : rightEyeOuter;
    const screenRightEye = leftEyeOuter.x <= rightEyeOuter.x ? rightEyeOuter : leftEyeOuter;
    const roll = Math.atan2(screenRightEye.y - screenLeftEye.y, screenRightEye.x - screenLeftEye.x);

    // Head yaw from nose tip asymmetry relative to cheeks (note: mirrored landmarks already flip x!)
    const yawRatio = (noseTip.x - cheekMidX) / Math.max(1, rawWidth * 0.5);
    const yaw = Math.max(-1.0, Math.min(1.0, yawRatio)) * 0.92;

    // Head pitch from nose tip vertical ratio between eyes and chin
    const verticalSpan = Math.max(1, chin.y - eyeMid.y);
    const pitchRatio = ((noseTip.y - eyeMid.y) / verticalSpan - 0.42) * 1.9;
    const pitch = Math.max(-0.72, Math.min(0.72, pitchRatio));

    return {
      cx,
      cy,
      width: rawWidth,
      height: rawHeight,
      roll,
      yaw,
      pitch,
      forehead,
      chin,
      eyeMid,
      leftEyeOuter,
      rightEyeOuter,
      noseBridge,
      noseTip,
      landmarks,
      canvasWidth: width,
      canvasHeight: height,
    };
  }

  _createFilterBank() {
    const { minCutoff, beta } = this._getFilterParams();
    return {
      cx: new OneEuroFilter(minCutoff, beta),
      cy: new OneEuroFilter(minCutoff, beta),
      width: new OneEuroFilter(minCutoff, beta),
      height: new OneEuroFilter(minCutoff, beta),
      roll: new OneEuroFilter(minCutoff, beta),
      yaw: new OneEuroFilter(minCutoff, beta),
      pitch: new OneEuroFilter(minCutoff, beta),
    };
  }

  _smoothBlendshapes(prevBs, nextBs) {
    if (!prevBs) return nextBs;
    const a = 0.62;
    const out = {};
    for (const k of Object.keys(DEFAULT_BLENDSHAPES)) {
      const p = prevBs[k] ?? 0;
      const n = nextBs[k] ?? 0;
      out[k] = p + (n - p) * a;
    }
    return out;
  }

  /**
   * Associate detected faces with persistent tracks, apply One-Euro adaptive filtering
   * and spike clamping, gracefully hold brief occlusions (<= holdFrames) with smooth fade,
   * and automatically reacquire returning faces.
   */
  update(landmarksList, width, height, timestampMs = performance.now(), blendshapesList = [], mirrored = false, matricesList = []) {
    const tsSec = timestampMs / 1000;
    const poses = (landmarksList || [])
      .filter((lm) => Array.isArray(lm) && lm.length >= 300)
      .map((lm, idx) => {
        const base = this.computePose(lm, width, height);
        const euler = extractEulerFromMatrix(matricesList?.[idx], mirrored);
        if (euler) {
          base.yaw = euler.yaw;
          base.pitch = euler.pitch;
          base.roll = euler.roll;
          base.poseSource = '3D Matrix';
        } else {
          base.poseSource = 'Landmark Fit';
        }
        return {
          pose: base,
          blendshapes: extractBlendshapes(blendshapesList?.[idx], mirrored),
        };
      });

    const landmarkAlpha = 1 - this.smoothing;
    const matchedTrackIds = new Set();
    const results = [];

    for (const { pose, blendshapes } of poses) {
      let bestId = null;
      let bestDist = Infinity;

      for (const [id, track] of this.tracks.entries()) {
        if (matchedTrackIds.has(id)) continue;
        // Wider reacquisition gate when recovering from brief detection loss
        const gateFactor = track.missed > 0 ? 1.45 : 0.95;
        const maxMatchDist = Math.max(105, Math.max(pose.width, track.width) * gateFactor);
        const d = Math.hypot(pose.cx - track.cx, pose.cy - track.cy);
        if (d < bestDist && d < maxMatchDist) {
          bestDist = d;
          bestId = id;
        }
      }

      if (bestId === null) {
        const id = this.nextId++;
        const filters = this._createFilterBank();
        const state = {
          id,
          ...pose,
          cx: filters.cx.filter(pose.cx, tsSec),
          cy: filters.cy.filter(pose.cy, tsSec),
          width: filters.width.filter(pose.width, tsSec),
          height: filters.height.filter(pose.height, tsSec),
          roll: filters.roll.filter(pose.roll, tsSec),
          yaw: filters.yaw.filter(pose.yaw, tsSec),
          pitch: filters.pitch.filter(pose.pitch, tsSec),
          blendshapes,
          missed: 0,
          holdAlpha: 1.0,
          _filters: filters,
        };
        this.tracks.set(id, state);
        matchedTrackIds.add(id);
        results.push(state);
      } else {
        const prev = this.tracks.get(bestId);
        const f = prev._filters || this._createFilterBank();

        // Clamp absurd single-frame width/height spikes so masks never explode or vanish
        const safeW = prev.width > 0
          ? Math.max(prev.width * 0.72, Math.min(prev.width * 1.38, pose.width))
          : pose.width;
        const safeH = prev.height > 0
          ? Math.max(prev.height * 0.72, Math.min(prev.height * 1.38, pose.height))
          : pose.height;

        let targetRoll = pose.roll;
        const prevRoll = prev.roll;
        while (targetRoll - prevRoll > Math.PI) targetRoll -= Math.PI * 2;
        while (targetRoll - prevRoll < -Math.PI) targetRoll += Math.PI * 2;

        let smoothedLandmarks = pose.landmarks;
        if (prev.landmarks && prev.landmarks.length === pose.landmarks.length && this.smoothing > 0.05) {
          smoothedLandmarks = pose.landmarks.map((pt, i) => ({
            x: prev.landmarks[i].x + (pt.x - prev.landmarks[i].x) * landmarkAlpha,
            y: prev.landmarks[i].y + (pt.y - prev.landmarks[i].y) * landmarkAlpha,
            z: (prev.landmarks[i].z ?? 0) + ((pt.z ?? 0) - (prev.landmarks[i].z ?? 0)) * landmarkAlpha,
          }));
        }

        const updated = {
          id: bestId,
          cx: f.cx.filter(pose.cx, tsSec),
          cy: f.cy.filter(pose.cy, tsSec),
          width: f.width.filter(safeW, tsSec),
          height: f.height.filter(safeH, tsSec),
          roll: f.roll.filter(targetRoll, tsSec),
          yaw: f.yaw.filter(pose.yaw, tsSec),
          pitch: f.pitch.filter(pose.pitch, tsSec),
          poseSource: pose.poseSource,
          forehead: pose.forehead,
          chin: pose.chin,
          eyeMid: pose.eyeMid,
          leftEyeOuter: pose.leftEyeOuter,
          rightEyeOuter: pose.rightEyeOuter,
          noseBridge: pose.noseBridge,
          noseTip: pose.noseTip,
          landmarks: smoothedLandmarks,
          blendshapes: this._smoothBlendshapes(prev.blendshapes, blendshapes),
          canvasWidth: width,
          canvasHeight: height,
          missed: 0,
          holdAlpha: 1.0,
          _filters: f,
        };
        this.tracks.set(bestId, updated);
        matchedTrackIds.add(bestId);
        results.push(updated);
      }
    }

    // Graceful temporary face-loss hold (<= holdFrames) with smooth fade; hard prune after
    for (const [id, track] of this.tracks.entries()) {
      if (!matchedTrackIds.has(id)) {
        track.missed += 1;
        if (track.missed > this.maxMissedFrames) {
          this.tracks.delete(id);
        } else if (track.missed <= this.holdFrames && track.canvasWidth === width && track.canvasHeight === height) {
          track.holdAlpha = HOLD_ALPHA_BY_MISS[track.missed] ?? 0.5;
          results.push({ ...track });
        }
      }
    }

    return results;
  }

  _drawContour(ctx, landmarks, indices, w, h, close = false) {
    ctx.beginPath();
    indices.forEach((idx, i) => {
      const pt = landmarks[idx];
      if (!pt) return;
      if (i === 0) ctx.moveTo(pt.x * w, pt.y * h);
      else ctx.lineTo(pt.x * w, pt.y * h);
    });
    if (close) ctx.closePath();
    ctx.stroke();
  }

  drawDebugOverlay(ctx, faces, { showLandmarks = false, showMeshWireframe = false, showBoundingBox = false } = {}) {
    if (!faces?.length || (!showLandmarks && !showMeshWireframe && !showBoundingBox)) return;

    ctx.save();
    for (const face of faces) {
      if (face.missed > 0) continue; // Don't draw stale debug dots while holding brief occlusion
      const w = face.canvasWidth;
      const h = face.canvasHeight;

      if (showBoundingBox) {
        ctx.save();
        ctx.translate(face.cx, face.cy);
        ctx.rotate(face.roll);
        ctx.strokeStyle = 'rgba(0, 229, 255, 0.85)';
        ctx.lineWidth = 2;
        ctx.setLineDash([8, 6]);
        ctx.strokeRect(-face.width * 0.54, -face.height * 0.54, face.width * 1.08, face.height * 1.08);
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(0, 229, 255, 0.94)';
        ctx.font = '600 12px "JetBrains Mono", monospace';
        const yawDeg = Math.round((face.yaw * 180) / Math.PI);
        const lipPct = Math.round((face.blendshapes?.lipOpen ?? 0) * 100);
        ctx.fillText(`FACE #${face.id}  YAW ${yawDeg}°  LIP ${lipPct}%`, -face.width * 0.54, -face.height * 0.54 - 7);
        ctx.restore();
      }

      if (showMeshWireframe && face.landmarks) {
        ctx.strokeStyle = 'rgba(0, 229, 255, 0.58)';
        ctx.lineWidth = 1.4;
        this._drawContour(ctx, face.landmarks, FACE_OVAL_INDICES, w, h, true);
        this._drawContour(ctx, face.landmarks, LEFT_EYE_INDICES, w, h, true);
        this._drawContour(ctx, face.landmarks, RIGHT_EYE_INDICES, w, h, true);
        this._drawContour(ctx, face.landmarks, LEFT_BROW_INDICES, w, h, false);
        this._drawContour(ctx, face.landmarks, RIGHT_BROW_INDICES, w, h, false);
        this._drawContour(ctx, face.landmarks, NOSE_BRIDGE_INDICES, w, h, false);
        this._drawContour(ctx, face.landmarks, LIPS_OUTER_INDICES, w, h, true);
      }

      if (showLandmarks && face.landmarks) {
        if (!showMeshWireframe) {
          ctx.strokeStyle = 'rgba(0, 229, 255, 0.35)';
          ctx.lineWidth = 1.2;
          this._drawContour(ctx, face.landmarks, FACE_OVAL_INDICES, w, h, true);
        }
        ctx.fillStyle = '#00f6ff';
        for (let i = 0; i < face.landmarks.length; i += 3) {
          const pt = face.landmarks[i];
          ctx.beginPath();
          ctx.arc(pt.x * w, pt.y * h, 1.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.restore();
  }
}

export function traceFaceOvalPath(ctx, face, expandRatio = 1.12) {
  if (!face?.landmarks) return false;
  const w = face.canvasWidth;
  const h = face.canvasHeight;
  ctx.beginPath();
  FACE_OVAL_INDICES.forEach((idx, i) => {
    const pt = face.landmarks[idx];
    if (!pt) return;
    const x = face.cx + (pt.x * w - face.cx) * expandRatio;
    const y = face.cy + (pt.y * h - face.cy) * expandRatio;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.closePath();
  return true;
}
