import { projectPoint } from './hand-overlay';
import { projectPlane } from './plane-geometry';
import type { ImageRectangle } from './hand-overlay';
import type { SurfaceState } from './surface-tracker';
export function drawSurface(ctx: CanvasRenderingContext2D, state: SurfaceState, rect: ImageRectangle): void {
  ctx.save(); ctx.beginPath(); ctx.rect(rect.x, rect.y, rect.width, rect.height); ctx.clip();
  if (state.phase === 'tracking' && state.homography) {
    const at = (u: number, v: number) => { const p = projectPlane(state.homography!, { x: u, y: v }); return p ? projectPoint(p, rect) : null; };
    const corners = [at(0, 0), at(1, 0), at(1, 1), at(0, 1)];
    if (corners.every(Boolean)) {
      ctx.beginPath(); corners.forEach((p, i) => { if (i === 0) ctx.moveTo(p!.x, p!.y); else ctx.lineTo(p!.x, p!.y); }); ctx.closePath();
      ctx.fillStyle = 'rgba(30,180,210,.16)'; ctx.fill(); ctx.strokeStyle = '#fff17c'; ctx.lineWidth = 3; ctx.stroke();
      ctx.strokeStyle = '#7ce6ca'; ctx.lineWidth = 1;
      for (const t of [.2, .4, .6, .8]) for (const [a, b] of [[at(t, 0), at(t, 1)], [at(0, t), at(1, t)]]) {
        if (!a || !b) continue;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      }
    }
    ctx.fillStyle = '#fff17c';
    for (const point of state.points) { const p = projectPoint(point, rect); ctx.beginPath(); ctx.arc(p.x, p.y, 2, 0, 2 * Math.PI); ctx.fill(); }
  }
  if (state.phase === 'selecting' || state.phase === 'rejected') for (const [i, point] of state.selected.entries()) {
    const p = projectPoint(point, rect);
    ctx.beginPath(); ctx.arc(p.x, p.y, 7, 0, Math.PI * 2); ctx.fillStyle = state.phase === 'rejected' ? '#ff8f8f' : '#fff17c'; ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = 'bold 16px system-ui'; ctx.fillText(String(i + 1), p.x + 10, p.y - 8);
  }
  ctx.restore();
}
