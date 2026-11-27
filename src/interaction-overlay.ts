import { interactionConfig, pianoConfig, registeredPianoConfig } from './config';
import { projectPoint } from './hand-overlay';
import { projectPlane } from './plane-geometry';
import type { Homography } from './plane-geometry';
import type { ImageRectangle } from './hand-overlay';
import type { InteractionState } from './interaction';

export function drawInteraction(ctx: CanvasRenderingContext2D, state: InteractionState, rect: ImageRectangle, sounding = false, plane?: Homography): void {
  const target = plane ? registeredPianoConfig.target : interactionConfig.target;
  const toPixel = (x: number, y: number) => {
    const point = plane ? projectPlane(plane, { x, y }) : { x, y };
    return point ? projectPoint(point, rect) : null;
  };
  const corners = [toPixel(target.x, target.y), toPixel(target.x + target.width, target.y),
    toPixel(target.x + target.width, target.y + target.height), toPixel(target.x, target.y + target.height)];
  const center = toPixel(target.x + target.width / 2, target.y + target.height / 2);
  if (!center || corners.some((point) => !point)) return;
  const width = Math.min(Math.hypot(corners[1]!.x - corners[0]!.x, corners[1]!.y - corners[0]!.y), Math.hypot(corners[2]!.x - corners[3]!.x, corners[2]!.y - corners[3]!.y));
  if (width < 8) return;
  const active = state.enabled && state.available;
  ctx.save();
  ctx.beginPath(); ctx.rect(rect.x, rect.y, rect.width, rect.height); ctx.clip();
  ctx.fillStyle = !active ? 'rgba(35,45,60,.85)' : state.activated ? '#fff17c' : state.hovering ? '#7ce6ca' : 'rgba(21,34,54,.85)';
  ctx.strokeStyle = sounding ? '#fff17c' : state.hovering && active ? '#ffffff' : '#7ce6ca';
  ctx.lineWidth = 2;
  ctx.beginPath();
  corners.forEach((point, i) => { if (i === 0) ctx.moveTo(point!.x, point!.y); else ctx.lineTo(point!.x, point!.y); });
  ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.fillStyle = active && (state.hovering || state.activated) ? '#0c1422' : '#ffffff';
  ctx.font = `600 ${Math.max(10, Math.min(24, width / 7))}px system-ui`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(`${pianoConfig.label}${sounding ? " ♪" : ""} · ${state.count}`, center.x, center.y, width - 8);
  if (active && state.cursor) {
    const cursor = projectPoint(state.cursor, rect);
    ctx.beginPath(); ctx.arc(cursor.x, cursor.y, Math.max(5, rect.width * .012), 0, 2 * Math.PI);
    ctx.fillStyle = state.phase === 'pressed' ? '#d5c3ff' : state.phase === 'ready' ? '#7ce6ca' : '#ffffff';
    ctx.fill(); ctx.strokeStyle = '#0c1422'; ctx.lineWidth = 2; ctx.stroke();
  }
  ctx.restore();
}
