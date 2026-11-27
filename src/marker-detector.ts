import { markerConfig } from './config';
import { homographyFromQuad, isConvexQuad, projectPlane, quadArea } from './plane-geometry';
import type { Quad, Homography } from './plane-geometry';

export interface PixelImage { width: number; height: number; data: Uint8ClampedArray }
export interface MarkerDetection { corners: Quad; homography: Homography; area: number }
export interface MarkerResult { detection: MarkerDetection | null; colorsFound: number; message: string }
export type MarkerPattern = 'checker' | 'inverse';
interface Blob { x: number; y: number; area: number }

// Rangos HSV iniciales para NUESTRO marcador. 0=fondo; 1=M, 2=C, 3=V, 4=N.
export function markerColor(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min;
  if (max < 65 || delta < 45 || delta / max < 0.45) return 0;
  let hue = max === r ? 60 * (((g - b) / delta) % 6) : max === g ? 60 * ((b - r) / delta + 2) : 60 * ((r - g) / delta + 4);
  if (hue < 0) hue += 360;
  if (hue >= 285 && hue <= 335) return 1;
  if (hue >= 170 && hue <= 210) return 2;
  if (hue >= 95 && hue <= 155) return 3;
  if (hue >= 15 && hue <= 45) return 4;
  return 0;
}
function components(image: PixelImage): Blob[][] {
  const { width, height, data } = image;
  const labels = new Uint8Array(width * height);
  for (let i = 0; i < labels.length; i++) labels[i] = data[4 * i + 3] < 128 ? 0 : markerColor(data[4 * i], data[4 * i + 1], data[4 * i + 2]);
  const blobs: Blob[][] = [[], [], [], []];
  const queue = new Int32Array(labels.length);
  for (let origin = 0; origin < labels.length; origin++) {
    const color = labels[origin];
    if (!color) continue;
    let head = 0, tail = 1, sumX = 0, sumY = 0;
    let minX = width, minY = height, maxX = 0, maxY = 0;
    queue[0] = origin; labels[origin] = 0;
    while (head < tail) {
      const index = queue[head++], x = index % width, y = Math.floor(index / width);
      sumX += x; sumY += y;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      const visit = (neighbor: number) => { if (labels[neighbor] === color) { labels[neighbor] = 0; queue[tail++] = neighbor; } };
      if (x > 0) visit(index - 1);
      if (x + 1 < width) visit(index + 1);
      if (y > 0) visit(index - width);
      if (y + 1 < height) visit(index + width);
    }
    const aspect = (maxX - minX + 1) / (maxY - minY + 1);
    if (minX > 0 && minY > 0 && maxX < width - 1 && maxY < height - 1 && tail >= markerConfig.minComponentPixels && tail <= labels.length * markerConfig.maxComponentFraction && aspect > 0.25 && aspect < 4) {
      blobs[color - 1].push({ x: (sumX / tail + 0.5) / width, y: (sumY / tail + 0.5) / height, area: tail });
    }
  }
  // Hasta tres candidatos por color: costo de combinaciones acotado (3^4).
  return blobs.map((group) => group.sort((a, b) => b.area - a.area).slice(0, 3));
}
function patternMatches(image: PixelImage, h: Homography, pattern: MarkerPattern): boolean {
  const dark: number[] = [], light: number[] = [];
  for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) {
    const point = projectPlane(h, { x: 0.3 + col * 0.2, y: 0.3 + row * 0.2 });
    if (!point) return false;
    const x = Math.round(point.x * image.width - 0.5), y = Math.round(point.y * image.height - 0.5);
    if (x < 1 || y < 1 || x >= image.width - 1 || y >= image.height - 1) return false;
    let luminance = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const index = ((y + dy) * image.width + x + dx) * 4;
      luminance += 0.2126 * image.data[index] + 0.7152 * image.data[index + 1] + 0.0722 * image.data[index + 2];
    }
    const expectedDark = ((row + col) % 2 === 0) !== (pattern === 'inverse');
    (expectedDark ? dark : light).push(luminance / 9);
  }
  const mean = (items: number[]) => items.reduce((sum, n) => sum + n, 0) / items.length;
  return mean(light) > 100 && mean(dark) < 160 && Math.min(...light) - Math.max(...dark) > 30 && mean(light) - mean(dark) > 60;
}
export function detectMarker(image: PixelImage, pattern: MarkerPattern = 'checker'): MarkerResult {
  if (!Number.isInteger(image.width) || !Number.isInteger(image.height) || image.width < 8 || image.height < 8 || image.data.length !== image.width * image.height * 4) return { detection: null, colorsFound: 0, message: 'Imagen de análisis inválida.' };
  const groups = components(image);
  const colorsFound = groups.filter((group) => group.length).length;
  if (colorsFound !== 4) return { detection: null, colorsFound, message: `Buscando marcador completo: ${colorsFound}/4 colores.` };
  let best: MarkerDetection | null = null;
  for (const a of groups[0]) for (const b of groups[1]) for (const c of groups[2]) for (const d of groups[3]) {
    const corners: Quad = [a, b, c, d];
    const area = quadArea(corners);
    const sizes = [a.area, b.area, c.area, d.area];
    if (!isConvexQuad(corners) || area < markerConfig.minAreaFraction || Math.max(...sizes) / Math.min(...sizes) > markerConfig.maxBlobAreaRatio) continue;
    const homography = homographyFromQuad(corners);
    if (!homography || !patternMatches(image, homography, pattern)) continue;
    if (!best || area > best.area) best = { corners, homography, area };
  }
  return { detection: best, colorsFound, message: best ? 'Marcador candidato válido.' : 'Cuatro colores encontrados, pero patrón central o geometría no válidos.' };
}
