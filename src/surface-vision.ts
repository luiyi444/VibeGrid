import { surfaceConfig as cfg } from './config';
import { projectPlane, invertHomography, homographyFromQuad, isConvexQuad, quadArea } from './plane-geometry';
import type { PlanePoint, Quad, Homography } from './plane-geometry';

export interface GrayImage { width: number; height: number; pixels: Float32Array }
export interface SurfaceFeature { point: PlanePoint; values: number[]; energy: number }
export interface SurfaceMatch { from: PlanePoint; to: PlanePoint; correlation: number }
export function grayImage(width: number, height: number, rgba: ArrayLike<number>): GrayImage {
  const pixels = new Float32Array(width * height);
  for (let i = 0; i < pixels.length; i++) pixels[i] = .2126 * rgba[i * 4] + .7152 * rgba[i * 4 + 1] + .0722 * rgba[i * 4 + 2];
  return { width, height, pixels };
}
function sample(image: GrayImage, x: number, y: number): number | null {
  if (x < 0 || y < 0 || x >= image.width - 1 || y >= image.height - 1) return null;
  const ix = Math.floor(x), iy = Math.floor(y), dx = x - ix, dy = y - iy, p = image.pixels, i = iy * image.width + ix;
  return p[i] * (1 - dx) * (1 - dy) + p[i + 1] * dx * (1 - dy) + p[i + image.width] * (1 - dx) * dy + p[i + image.width + 1] * dx * dy;
}
function centered(values: number[]): { values: number[]; energy: number } {
  const mean = values.reduce((sum, n) => sum + n, 0) / values.length;
  const result = values.map((n) => n - mean);
  return { values: result, energy: Math.hypot(...result) };
}
export function validSurfaceQuad(quad: Quad): boolean {
  return isConvexQuad(quad) && quadArea(quad) >= cfg.minArea && quad.every((p) => p.x >= .02 && p.x <= .98 && p.y >= .02 && p.y <= .98)
    && quad.every((p, i) => Math.hypot(p.x - quad[(i + 1) % 4].x, p.y - quad[(i + 1) % 4].y) >= .12);
}
export function surfaceFeatures(image: GrayImage, quad: Quad): SurfaceFeature[] {
  if (!validSurfaceQuad(quad)) return [];
  const inverse = invertHomography(homographyFromQuad(quad)!);
  if (!inverse) return [];
  const candidates: { x: number; y: number; score: number }[] = [];
  const { width, height, pixels: p } = image;
  // Tensor de gradientes: exigir variación en dos direcciones evita seguir
  // un borde largo donde la posición a lo largo del borde es ambigua.
  for (let y = 6; y < height - 6; y += 2) for (let x = 6; x < width - 6; x += 2) {
    const uv = projectPlane(inverse, { x: x / width, y: y / height });
    if (!uv || uv.x < .06 || uv.x > .94 || uv.y < .06 || uv.y > .94) continue;
    let xx = 0, xy = 0, yy = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const i = (y + dy) * width + x + dx;
      const gx = (p[i + 1] - p[i - 1]) / 2, gy = (p[i + width] - p[i - width]) / 2;
      xx += gx * gx; xy += gx * gy; yy += gy * gy;
    }
    const score = (xx + yy - Math.hypot(xx - yy, 2 * xy)) / 2;
    if (score > 80) candidates.push({ x, y, score });
  }
  candidates.sort((a, b) => b.score - a.score);
  const features: SurfaceFeature[] = [];
  for (const candidate of candidates) {
    if (candidate.score < (candidates[0]?.score ?? 0) * .015) break;
    if (features.some((f) => Math.hypot(f.point.x * width - candidate.x, f.point.y * height - candidate.y) < 10)) continue;
    const values: number[] = [];
    for (let dy = -cfg.patchRadius; dy <= cfg.patchRadius; dy++) for (let dx = -cfg.patchRadius; dx <= cfg.patchRadius; dx++) values.push(p[(candidate.y + dy) * width + candidate.x + dx]);
    const patch = centered(values);
    if (patch.energy < 40) continue;
    features.push({ point: { x: candidate.x / width, y: candidate.y / height }, ...patch });
    if (features.length >= cfg.maxFeatures) break;
  }
  return features;
}
export function featureCoverage(points: PlanePoint[], inversePlane: Homography): boolean {
  const cells = [0, 0, 0, 0];
  for (const point of points) {
    const uv = projectPlane(inversePlane, point);
    if (uv && uv.x >= 0 && uv.x <= 1 && uv.y >= 0 && uv.y <= 1) cells[(uv.x >= .5 ? 1 : 0) + (uv.y >= .5 ? 2 : 0)]++;
  }
  return cells.every((count) => count >= 2);
}
export function matchSurface(features: SurfaceFeature[], image: GrayImage, prediction: Homography): SurfaceMatch[] {
  const matches: SurfaceMatch[] = [];
  for (const feature of features) {
    // Parches del primer fotograma: no sustituirlos por imágenes sucesivas,
    // lo cual permitiría que una textura incorrecta se convierta en referencia.
    const positions: PlanePoint[] = [];
    for (let dy = -cfg.patchRadius; dy <= cfg.patchRadius; dy++) for (let dx = -cfg.patchRadius; dx <= cfg.patchRadius; dx++) {
      const p = projectPlane(prediction, { x: feature.point.x + dx / image.width, y: feature.point.y + dy / image.height });
      if (p) positions.push({ x: p.x * image.width, y: p.y * image.height });
    }
    if (positions.length !== feature.values.length) continue;
    const scoreAt = (dx: number, dy: number): number => {
      let sum = 0, square = 0, dot = 0;
      for (let i = 0; i < positions.length; i++) {
        const value = sample(image, positions[i].x + dx, positions[i].y + dy);
        if (value === null) return -1;
        sum += value; square += value * value; dot += feature.values[i] * value;
      }
      const energy = Math.sqrt(Math.max(0, square - sum * sum / positions.length));
      return energy > 30 ? dot / (feature.energy * energy) : -1;
    };
    const scores: { x: number; y: number; score: number }[] = [];
    for (let dy = -cfg.searchRadius; dy <= cfg.searchRadius; dy++) for (let dx = -cfg.searchRadius; dx <= cfg.searchRadius; dx++) scores.push({ x: dx, y: dy, score: scoreAt(dx, dy) });
    scores.sort((a, b) => b.score - a.score);
    const coarse = scores[0];
    if (!coarse || coarse.score < .6 || Math.abs(coarse.x) === cfg.searchRadius || Math.abs(coarse.y) === cfg.searchRadius) continue;
    let best = coarse;
    // Movimiento real no ocurre en saltos enteros de píxel. Refinar el pico
    // evita redondear cada punto en una dirección distinta y deformar H.
    for (let dy = -.75; dy <= .75; dy += .25) for (let dx = -.75; dx <= .75; dx += .25) {
      const x = coarse.x + dx, y = coarse.y + dy, score = scoreAt(x, y);
      if (score > best.score) best = { x, y, score };
    }
    const other = scores.find((s) => Math.hypot(s.x - best.x, s.y - best.y) > 2);
    if (best.score < cfg.minCorrelation || best.score - (other?.score ?? -1) < cfg.minUniqueness) continue;
    const p = projectPlane(prediction, feature.point);
    if (p) matches.push({ from: feature.point, to: { x: p.x + best.x / image.width, y: p.y + best.y / image.height }, correlation: best.score });
  }
  return matches;
}
// Ajuste por mínimos cuadrados de H (h33=1); coordenadas normalizadas.
export function fitSurfaceHomography(matches: SurfaceMatch[]): Homography | null {
  if (matches.length < 4) return null;
  const normal = Array.from({ length: 8 }, () => Array<number>(9).fill(0));
  for (const { from: { x, y }, to: { x: u, y: v } } of matches) {
    const rows = [[x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]];
    for (const row of rows) for (let a = 0; a < 8; a++) for (let b = 0; b < 9; b++) normal[a][b] += row[a] * row[b];
  }
  for (let col = 0; col < 8; col++) {
    let pivot = col;
    for (let row = col + 1; row < 8; row++) if (Math.abs(normal[row][col]) > Math.abs(normal[pivot][col])) pivot = row;
    if (Math.abs(normal[pivot][col]) < 1e-10) return null;
    [normal[col], normal[pivot]] = [normal[pivot], normal[col]];
    const scale = normal[col][col];
    for (let j = col; j < 9; j++) normal[col][j] /= scale;
    for (let row = 0; row < 8; row++) if (row !== col) {
      const factor = normal[row][col];
      for (let j = col; j < 9; j++) normal[row][j] -= factor * normal[col][j];
    }
  }
  const result = normal.map((row) => row[8]).concat(1);
  return result.every(Number.isFinite) && invertHomography(result) ? result : null;
}
export function robustSurfaceHomography(matches: SurfaceMatch[], width: number, height: number) {
  if (matches.length < cfg.minInliers) return null;
  let best: SurfaceMatch[] = [], seed = 117;
  const error = (h: Homography, m: SurfaceMatch) => {
    const p = projectPlane(h, m.from);
    return p ? Math.hypot((p.x - m.to.x) * width, (p.y - m.to.y) * height) : Infinity;
  };
  for (let trial = 0; trial < cfg.ransacTrials; trial++) {
    const indices = new Set<number>();
    while (indices.size < 4) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; indices.add(Math.floor(seed / 4294967296 * matches.length)); }
    const h = fitSurfaceHomography([...indices].map((i) => matches[i]));
    if (!h) continue;
    const inliers = matches.filter((m) => error(h, m) <= cfg.reprojectionPixels);
    if (inliers.length > best.length) best = inliers;
  }
  if (best.length < cfg.minInliers || best.length / matches.length < cfg.minInlierFraction) return null;
  let h = fitSurfaceHomography(best);
  if (!h) return null;
  best = matches.filter((m) => error(h!, m) <= cfg.reprojectionPixels);
  h = fitSurfaceHomography(best);
  if (!h || best.length < cfg.minInliers || best.length / matches.length < cfg.minInlierFraction) return null;
  return { homography: h, inliers: best, error: best.reduce((sum, m) => sum + error(h!, m), 0) / best.length };
}
export function multiplyHomographies(a: Homography, b: Homography): Homography {
  return Array.from({ length: 9 }, (_, index) => {
    const row = Math.floor(index / 3), col = index % 3;
    return a[row * 3] * b[col] + a[row * 3 + 1] * b[3 + col] + a[row * 3 + 2] * b[6 + col];
  });
}
