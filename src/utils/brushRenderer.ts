import type { DrawItem, NormalizedLandmark } from '../types/studio';

export const HAND_BONES: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];

function seededRandom(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * Renders any freehand stroke, eraser sweep, or geometric shape onto a 2D canvas context.
 */
export function renderDrawItem(
  ctx: CanvasRenderingContext2D,
  item: DrawItem,
  width: number,
  height: number
): void {
  const { points, tool, color, size, isEraser } = item;
  if (points.length === 0) return;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const scaleFactor = Math.max(0.75, width / 760);
  const lineWidth = size * scaleFactor;

  if (isEraser) {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.strokeStyle = 'rgba(0,0,0,1)';
    ctx.fillStyle = 'rgba(0,0,0,1)';
    const eraserWidth = lineWidth * 3.8;
    ctx.lineWidth = eraserWidth;

    if (points.length === 1) {
      ctx.beginPath();
      ctx.arc(points[0].x * width, points[0].y * height, eraserWidth / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(points[0].x * width, points[0].y * height);
      for (let i = 1; i < points.length - 1; i++) {
        const midX = ((points[i].x + points[i + 1].x) / 2) * width;
        const midY = ((points[i].y + points[i + 1].y) / 2) * height;
        ctx.quadraticCurveTo(points[i].x * width, points[i].y * height, midX, midY);
      }
      const last = points[points.length - 1];
      ctx.lineTo(last.x * width, last.y * height);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  ctx.globalCompositeOperation = 'source-over';
  ctx.strokeStyle = color;
  ctx.fillStyle = color;

  // Geometric Shapes (start -> end anchor)
  if (
    tool === 'line' ||
    tool === 'circle' ||
    tool === 'square' ||
    tool === 'triangle' ||
    tool === 'star'
  ) {
    const start = points[0];
    const end = points[points.length - 1];
    const x1 = start.x * width;
    const y1 = start.y * height;
    const x2 = end.x * width;
    const y2 = end.y * height;
    ctx.lineWidth = Math.max(2, lineWidth * 0.85);

    if (tool === 'line') {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    } else if (tool === 'circle') {
      const cx = (x1 + x2) / 2;
      const cy = (y1 + y2) / 2;
      const rx = Math.abs(x2 - x1) / 2;
      const ry = Math.abs(y2 - y1) / 2;
      ctx.beginPath();
      ctx.ellipse(cx, cy, Math.max(2, rx), Math.max(2, ry), 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (tool === 'square') {
      ctx.beginPath();
      ctx.rect(
        Math.min(x1, x2),
        Math.min(y1, y2),
        Math.abs(x2 - x1),
        Math.abs(y2 - y1)
      );
      ctx.stroke();
    } else if (tool === 'triangle') {
      const left = Math.min(x1, x2);
      const right = Math.max(x1, x2);
      const top = Math.min(y1, y2);
      const bottom = Math.max(y1, y2);
      const midX = (left + right) / 2;
      ctx.beginPath();
      ctx.moveTo(midX, top);
      ctx.lineTo(right, bottom);
      ctx.lineTo(left, bottom);
      ctx.closePath();
      ctx.stroke();
    } else if (tool === 'star') {
      const cx = (x1 + x2) / 2;
      const cy = (y1 + y2) / 2;
      const outerR = Math.max(6, Math.hypot(x2 - x1, y2 - y1) / 2);
      const innerR = outerR * 0.44;
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const angle = (i * Math.PI) / 5 - Math.PI / 2;
        const r = i % 2 === 0 ? outerR : innerR;
        const px = cx + Math.cos(angle) * r;
        const py = cy + Math.sin(angle) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.stroke();
    }

    ctx.restore();
    return;
  }

  // Spray Brush (organic fine mist)
  if (tool === 'spray') {
    const radius = lineWidth * 2.2;
    const dotsPerPoint = 12;
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      const cx = p.x * width;
      const cy = p.y * height;
      const baseSeed = (p.seed ?? i * 19.7) + i * 2.3;
      for (let d = 0; d < dotsPerPoint; d++) {
        const angle = seededRandom(baseSeed + d * 1.37) * Math.PI * 2;
        const r = Math.pow(seededRandom(baseSeed + d * 2.91), 0.72) * radius;
        const dotSize = Math.max(1, seededRandom(baseSeed + d * 4.19) * (lineWidth * 0.28));
        ctx.globalAlpha = 0.22 + seededRandom(baseSeed + d * 5.73) * 0.45;
        ctx.beginPath();
        ctx.arc(cx + Math.cos(angle) * r, cy + Math.sin(angle) * r, dotSize, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
    return;
  }

  // Default: Pen (smooth crisp fountain ink)
  ctx.lineWidth = lineWidth;
  if (points.length === 1) {
    ctx.beginPath();
    ctx.arc(points[0].x * width, points[0].y * height, lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.moveTo(points[0].x * width, points[0].y * height);
    for (let i = 1; i < points.length - 1; i++) {
      const midX = ((points[i].x + points[i + 1].x) / 2) * width;
      const midY = ((points[i].y + points[i + 1].y) / 2) * height;
      ctx.quadraticCurveTo(points[i].x * width, points[i].y * height, midX, midY);
    }
    const last = points[points.length - 1];
    ctx.lineTo(last.x * width, last.y * height);
    ctx.stroke();
  }

  ctx.restore();
}

/**
 * Draw only the newest segment incrementally onto the offscreen committed canvas
 * for zero-lag freehand drawing.
 */
export function stampLatestSegment(
  ctx: CanvasRenderingContext2D,
  item: DrawItem,
  width: number,
  height: number
): void {
  const len = item.points.length;
  if (len === 0) return;

  if (item.tool === 'spray') {
    const p = item.points[len - 1];
    renderDrawItem(ctx, { ...item, points: [p] }, width, height);
    return;
  }

  if (len === 1) {
    renderDrawItem(ctx, item, width, height);
    return;
  }

  const subset = len >= 3 ? item.points.slice(len - 3) : item.points.slice(len - 2);
  renderDrawItem(ctx, { ...item, points: subset }, width, height);
}

/**
 * Subtle luxury hand skeleton overlay on the live tracking pane.
 */
export function drawHandSkeleton(
  ctx: CanvasRenderingContext2D,
  landmarks: NormalizedLandmark[],
  width: number,
  height: number,
  accentColor: string
): void {
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.lineWidth = 1.6;
  ctx.lineCap = 'round';

  for (const [start, end] of HAND_BONES) {
    ctx.beginPath();
    ctx.moveTo(landmarks[start].x * width, landmarks[start].y * height);
    ctx.lineTo(landmarks[end].x * width, landmarks[end].y * height);
    ctx.stroke();
  }

  landmarks.forEach((lm, idx) => {
    const isActiveTip = idx === 8 || idx === 12;
    const isOtherTip = idx === 4 || idx === 16 || idx === 20;
    ctx.beginPath();
    ctx.arc(
      lm.x * width,
      lm.y * height,
      isActiveTip ? 4.5 : isOtherTip ? 3 : 2,
      0,
      Math.PI * 2
    );
    ctx.fillStyle = isActiveTip ? accentColor : 'rgba(255, 255, 255, 0.78)';
    ctx.fill();
  });

  ctx.restore();
}
