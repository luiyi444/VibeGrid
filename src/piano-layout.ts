import { miniPianoConfig } from './config';
export interface PianoRow { x: number; y: number; width: number; height: number }
export interface PianoPoint { x: number; y: number }
export function keyRectangle(index: number, row: PianoRow): PianoRow {
  const slot = row.width / miniPianoConfig.keys.length;
  const gap = slot * miniPianoConfig.keyGapFraction;
  return { x: row.x + slot * index + gap / 2, y: row.y, width: slot - gap, height: row.height };
}
export function keyAtPoint(point: PianoPoint | null, row: PianoRow): number | null {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) || point.y < row.y || point.y > row.y + row.height) return null;
  const index = Math.floor((point.x - row.x) / (row.width / miniPianoConfig.keys.length));
  if (index < 0 || index >= miniPianoConfig.keys.length) return null;
  const rect = keyRectangle(index, row);
  return point.x >= rect.x && point.x <= rect.x + rect.width ? index : null;
}
export function withinStrikeZone(point: PianoPoint, index: number, row: PianoRow): boolean {
  const rect = keyRectangle(index, row);
  // Permitir desplazamiento vertical de la punta al doblarse, sin elegir otra tecla.
  return point.x >= rect.x - rect.width * 0.1 && point.x <= rect.x + rect.width * 1.1
    && point.y >= rect.y - rect.height * 0.3 && point.y <= rect.y + rect.height * 1.3;
}
