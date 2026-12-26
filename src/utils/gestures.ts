import type { GestureMode, NormalizedLandmark } from '../types/studio';

/**
 * MediaPipe Hand Landmark indices:
 * 0: wrist
 * 1..4: thumb (cmc, mcp, ip, tip)
 * 5..8: index (mcp, pip, dip, tip)
 * 9..12: middle (mcp, pip, dip, tip)
 * 13..16: ring (mcp, pip, dip, tip)
 * 17..20: pinky (mcp, pip, dip, tip)
 */

function dist(a: NormalizedLandmark, b: NormalizedLandmark): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Computes cosine of the joint bend angle at `mid` between `prev -> mid` and `mid -> next`.
 * Close to +1.0 means straight finger, close to 0 or negative means curled.
 */
function jointStraightness(
  prev: NormalizedLandmark,
  mid: NormalizedLandmark,
  next: NormalizedLandmark
): number {
  const v1x = mid.x - prev.x;
  const v1y = mid.y - prev.y;
  const v2x = next.x - mid.x;
  const v2y = next.y - mid.y;
  const m1 = Math.hypot(v1x, v1y);
  const m2 = Math.hypot(v2x, v2y);
  if (m1 < 1e-5 || m2 < 1e-5) return 0;
  return (v1x * v2x + v1y * v2y) / (m1 * m2);
}

/**
 * Continuous extension score for a finger (~0.7 curled, ~1.8–2.2 straight).
 * Uses wrist distance normalized by MCP distance combined with PIP straightness
 * so tilted or slightly relaxed hands still read with crisp separation.
 */
function fingerExtensionScore(
  lms: NormalizedLandmark[],
  mcpIdx: number,
  pipIdx: number,
  tipIdx: number
): number {
  const wrist = lms[0];
  const tipToWrist = dist(lms[tipIdx], wrist);
  const pipToWrist = dist(lms[pipIdx], wrist);
  const mcpToWrist = Math.max(dist(lms[mcpIdx], wrist), 0.04);

  const ratio = tipToWrist / mcpToWrist;
  const straight = jointStraightness(lms[mcpIdx], lms[pipIdx], lms[tipIdx]);
  const tipBeyondPip = tipToWrist > pipToWrist * 1.02 ? 0.14 : -0.22;

  return ratio + straight * 0.35 + tipBeyondPip;
}

export interface RawGestureResult {
  gesture: GestureMode;
  extendedCount: number;
  rawCursor: { x: number; y: number };
}

/**
 * Fast, reliable 4-pose gesture classifier:
 * - 1 finger (index)        -> 'select'  (point & hold on any button/swatch)
 * - 2 fingers (index+mid)   -> 'draw'    (write, paint, spray, or draw shapes)
 * - Closed fist (0 fingers) -> 'erase'   (sweep to erase)
 * - Open palm (3-4 fingers) -> 'pause'   (move freely without drawing)
 */
export function classifyHandGesture(
  landmarks: NormalizedLandmark[],
  mirror: boolean
): RawGestureResult {
  const indexScore = fingerExtensionScore(landmarks, 5, 6, 8);
  const middleScore = fingerExtensionScore(landmarks, 9, 10, 12);
  const ringScore = fingerExtensionScore(landmarks, 13, 14, 16);
  const pinkyScore = fingerExtensionScore(landmarks, 17, 18, 20);

  // Typical curled score: < 1.25; typical extended score: > 1.75
  const EXTENDED_THRESHOLD = 1.55;

  const indexUp = indexScore > EXTENDED_THRESHOLD;
  const middleUp = middleScore > EXTENDED_THRESHOLD;
  const ringUp = ringScore > EXTENDED_THRESHOLD;
  const pinkyUp = pinkyScore > EXTENDED_THRESHOLD;

  const extendedCount =
    (indexUp ? 1 : 0) + (middleUp ? 1 : 0) + (ringUp ? 1 : 0) + (pinkyUp ? 1 : 0);

  let gesture: GestureMode = 'pause';
  let cursorPoint = landmarks[8];

  // Clear separation for 1 finger vs 2 fingers even when middle finger relaxes slightly
  if (
    indexUp &&
    !ringUp &&
    !pinkyUp &&
    (!middleUp || indexScore - middleScore > 0.36)
  ) {
    gesture = 'select';
    cursorPoint = landmarks[8];
  } else if (
    indexUp &&
    middleUp &&
    !ringUp &&
    !pinkyUp &&
    middleScore > 1.48
  ) {
    gesture = 'draw';
    // Weighted toward index tip so writing feels precise & natural
    cursorPoint = {
      x: landmarks[8].x * 0.65 + landmarks[12].x * 0.35,
      y: landmarks[8].y * 0.65 + landmarks[12].y * 0.35,
      z: landmarks[8].z,
    };
  } else if (
    extendedCount === 0 &&
    indexScore < 1.5 &&
    middleScore < 1.5 &&
    ringScore < 1.5 &&
    pinkyScore < 1.5
  ) {
    gesture = 'erase';
    // Center of palm / knuckles for natural wide erasing
    cursorPoint = {
      x: (landmarks[0].x + landmarks[5].x + landmarks[9].x + landmarks[13].x) / 4,
      y: (landmarks[0].y + landmarks[5].y + landmarks[9].y + landmarks[13].y) / 4,
      z: 0,
    };
  } else {
    gesture = 'pause';
    cursorPoint = landmarks[9];
  }

  const x = mirror ? 1 - cursorPoint.x : cursorPoint.x;
  const y = cursorPoint.y;

  return {
    gesture,
    extendedCount,
    rawCursor: {
      x: Math.min(1, Math.max(0, x)),
      y: Math.min(1, Math.max(0, y)),
    },
  };
}

/**
 * Snappy 4-frame majority stabilizer so transitions between 1 and 2 fingers feel instant
 * without single-frame flicker.
 */
export class GestureStabilizer {
  private buffer: GestureMode[] = [];
  private current: GestureMode = 'none';
  private readonly windowSize: number;

  constructor(windowSize = 4) {
    this.windowSize = windowSize;
  }

  update(next: GestureMode): GestureMode {
    if (next === 'none') {
      this.buffer = [];
      this.current = 'none';
      return 'none';
    }

    this.buffer.push(next);
    if (this.buffer.length > this.windowSize) {
      this.buffer.shift();
    }

    // Immediate lock on first frames so hand appears right away
    if (this.current === 'none') {
      this.current = next;
      return next;
    }

    const counts = new Map<GestureMode, number>();
    for (const g of this.buffer) {
      counts.set(g, (counts.get(g) ?? 0) + 1);
    }

    const needed = Math.max(2, Math.ceil(this.buffer.length * 0.6));
    for (const [g, count] of counts.entries()) {
      if (count >= needed) {
        this.current = g;
        break;
      }
    }

    return this.current;
  }

  reset(): void {
    this.buffer = [];
    this.current = 'none';
  }
}

/**
 * Low-latency adaptive Exponential Moving Average cursor smoother.
 */
export class CursorSmoother {
  private x: number | null = null;
  private y: number | null = null;

  smooth(rawX: number, rawY: number): { x: number; y: number } {
    if (this.x === null || this.y === null) {
      this.x = rawX;
      this.y = rawY;
      return { x: rawX, y: rawY };
    }

    const delta = Math.hypot(rawX - this.x, rawY - this.y);
    const alpha = Math.min(0.78, Math.max(0.24, delta * 11));

    this.x = this.x + (rawX - this.x) * alpha;
    this.y = this.y + (rawY - this.y) * alpha;

    return { x: this.x, y: this.y };
  }

  reset(): void {
    this.x = null;
    this.y = null;
  }
}
