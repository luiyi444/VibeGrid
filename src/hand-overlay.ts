import type { HandPoint } from './hands';

// Índices oficiales: muñeca 0, pulgar 1–4 y los otros dedos en grupos de cuatro.
const connections: readonly (readonly [number, number])[] = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];
export interface ImageRectangle { x: number; y: number; width: number; height: number }
export function projectPoint(point: Pick<HandPoint, 'x' | 'y'>, rect: ImageRectangle) {
  return { x: rect.x + point.x * rect.width, y: rect.y + point.y * rect.height };
}
export function drawHandOverlay(ctx: CanvasRenderingContext2D, hands: HandPoint[][], rect: ImageRectangle): void {
  ctx.save();
  ctx.beginPath(); ctx.rect(rect.x, rect.y, rect.width, rect.height); ctx.clip();
  ctx.strokeStyle = '#7ce6ca';
  ctx.fillStyle = '#fff17c';
  ctx.lineWidth = 2;
  for (const hand of hands) {
    const points = hand.map((point) => projectPoint(point, rect));
    ctx.beginPath();
    for (const [a, b] of connections) {
      if (!points[a] || !points[b]) continue;
      ctx.moveTo(points[a].x, points[a].y); ctx.lineTo(points[b].x, points[b].y);
    }
    ctx.stroke();
    for (const point of points) {
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
      ctx.beginPath(); ctx.arc(point.x, point.y, 3, 0, 2 * Math.PI); ctx.fill();
    }
  }
  ctx.restore();
}
