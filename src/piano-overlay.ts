import { miniPianoConfig } from './config';
import { keyRectangle } from './piano-layout';
import type { PianoRow } from './piano-layout';
import { projectPoint } from './hand-overlay';
import { projectPlane } from './plane-geometry';
import type { Homography } from './plane-geometry';
import type { ImageRectangle } from './hand-overlay';
import type { FingerPianoState } from './finger-piano';
import type { MultiPianoState } from './multi-hand-piano';

export function drawPiano(ctx: CanvasRenderingContext2D, state: FingerPianoState | MultiPianoState, rect: ImageRectangle, soundingKey: number | number[] | null, plane?: Homography, registeredRow: PianoRow = miniPianoConfig.registered): void {
  const fingers = 'fingers' in state ? state.fingers : [state];
  const sounding = Array.isArray(soundingKey) ? soundingKey : soundingKey === null ? [] : [soundingKey];
  const row = plane ? registeredRow : miniPianoConfig.fixed;
  const toPixel = (x: number, y: number) => { const point = plane ? projectPlane(plane, { x, y }) : { x, y }; return point ? projectPoint(point, rect) : null; };
  ctx.save(); ctx.beginPath(); ctx.rect(rect.x, rect.y, rect.width, rect.height); ctx.clip();
  const active = state.enabled && state.available;
  miniPianoConfig.keys.forEach((key, index) => {
    const target = keyRectangle(index, row);
    const corners = [toPixel(target.x, target.y), toPixel(target.x + target.width, target.y), toPixel(target.x + target.width, target.y + target.height), toPixel(target.x, target.y + target.height)];
    const center = toPixel(target.x + target.width / 2, target.y + target.height * .8);
    if (!center || corners.some((point) => !point)) return;
    const width = Math.min(Math.hypot(corners[1]!.x - corners[0]!.x, corners[1]!.y - corners[0]!.y), Math.hypot(corners[2]!.x - corners[3]!.x, corners[2]!.y - corners[3]!.y));
    if (width < 5) return;
    ctx.fillStyle = !active ? 'rgba(130,140,155,.75)' : fingers.some((finger) => finger.pressedKey === index) ? '#d5c3ff' : fingers.some((finger) => finger.selectedKey === index) ? '#7ce6ca' : 'rgba(245,247,250,.9)';
    ctx.strokeStyle = sounding.includes(index) ? '#fff17c' : '#152236'; ctx.lineWidth = sounding.includes(index) ? 3 : 1;
    ctx.beginPath(); corners.forEach((point, i) => { if (i === 0) ctx.moveTo(point!.x, point!.y); else ctx.lineTo(point!.x, point!.y); }); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#10231f'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = `600 ${Math.max(8, Math.min(20, width / 3.5))}px system-ui`;
    ctx.fillText(`${key.label}${sounding.includes(index) ? ' ♪' : ''}`, center.x, center.y, Math.max(1, width - 3));
  });
  for (const finger of fingers) {
    if (!active || !finger.cursor) continue;
    const cursor = projectPoint(finger.cursor, rect);
    ctx.beginPath(); ctx.arc(cursor.x, cursor.y, Math.max(4, rect.width * .01), 0, 2 * Math.PI);
    ctx.fillStyle = finger.phase === 'pressed' ? '#d5c3ff' : finger.phase === 'ready' ? '#7ce6ca' : '#fff'; ctx.fill(); ctx.strokeStyle = '#10231f'; ctx.lineWidth = 2; ctx.stroke();
    if ('label' in finger) {
      ctx.font = '10px system-ui'; ctx.textAlign = 'center'; ctx.fillStyle = '#fff';
      ctx.fillText(String(finger.label), cursor.x, cursor.y - 12);
    }
  }
  ctx.restore();
}
