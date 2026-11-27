import { projectPlane } from './plane-geometry';
import { projectPoint } from './hand-overlay';
import type { ImageRectangle } from './hand-overlay';
import type { PlaneState } from './plane-tracker';

export function drawPlane(ctx: CanvasRenderingContext2D, state: PlaneState, rect: ImageRectangle): void {
  if (state.phase !== 'tracking' || !state.detection) return;
  const h = state.detection.homography;
  const pixel = (u: number, v: number) => {
    const point = projectPlane(h, { x: u, y: v });
    return point ? projectPoint(point, rect) : null;
  };
  const corners = [pixel(0, 0), pixel(1, 0), pixel(1, 1), pixel(0, 1)];
  if (corners.some((point) => !point)) return;
  ctx.save(); ctx.beginPath(); ctx.rect(rect.x, rect.y, rect.width, rect.height); ctx.clip();
  ctx.beginPath();
  corners.forEach((point, i) => { if (i === 0) ctx.moveTo(point!.x, point!.y); else ctx.lineTo(point!.x, point!.y); });
  ctx.closePath(); ctx.fillStyle = 'rgba(80,170,255,.14)'; ctx.fill();
  ctx.strokeStyle = '#fff17c'; ctx.lineWidth = 3; ctx.stroke();
  ctx.lineWidth = 1; ctx.strokeStyle = '#67d8ff';
  for (const t of [0.25, 0.5, 0.75]) {
    for (const pair of [[pixel(t, 0), pixel(t, 1)], [pixel(0, t), pixel(1, t)]]) {
      if (!pair[0] || !pair[1]) continue;
      ctx.beginPath(); ctx.moveTo(pair[0].x, pair[0].y); ctx.lineTo(pair[1].x, pair[1].y); ctx.stroke();
    }
  }
  ctx.restore();
}
