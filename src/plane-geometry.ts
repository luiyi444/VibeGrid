export interface PlanePoint { x: number; y: number }
export type Quad = readonly [PlanePoint, PlanePoint, PlanePoint, PlanePoint];
export type Homography = readonly number[];

export function quadArea(points: Quad): number {
  return Math.abs(points.reduce((sum, point, i) => {
    const next = points[(i + 1) % 4];
    return sum + point.x * next.y - point.y * next.x;
  }, 0)) / 2;
}
export function isConvexQuad(points: Quad): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = points[i], b = points[(i + 1) % 4], c = points[(i + 2) % 4];
    if (![a.x, a.y, b.x, b.y, c.x, c.y].every(Number.isFinite)) return false;
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-8) return false;
    if (sign && Math.sign(cross) !== sign) return false;
    sign = Math.sign(cross);
  }
  return true;
}

// Resuelve las ocho incógnitas de H (h33=1) mediante eliminación con pivoteo.
// Trabajamos con coordenadas normalizadas para contener escalas numéricas.
export function homographyFromQuad(destination: Quad): Homography | null {
  if (!isConvexQuad(destination)) return null;
  const source = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
  const matrix: number[][] = [];
  source.forEach(({ x, y }, i) => {
    const { x: u, y: v } = destination[i];
    matrix.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    matrix.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  });
  for (let column = 0; column < 8; column++) {
    let pivot = column;
    for (let row = column + 1; row < 8; row++) if (Math.abs(matrix[row][column]) > Math.abs(matrix[pivot][column])) pivot = row;
    if (Math.abs(matrix[pivot][column]) < 1e-10) return null;
    [matrix[column], matrix[pivot]] = [matrix[pivot], matrix[column]];
    const divisor = matrix[column][column];
    for (let j = column; j < 9; j++) matrix[column][j] /= divisor;
    for (let row = 0; row < 8; row++) {
      if (row === column) continue;
      const factor = matrix[row][column];
      for (let j = column; j < 9; j++) matrix[row][j] -= factor * matrix[column][j];
    }
  }
  const result = matrix.map((row) => row[8]).concat(1);
  return result.every(Number.isFinite) ? result : null;
}
export function projectPlane(h: Homography, point: PlanePoint): PlanePoint | null {
  const denominator = h[6] * point.x + h[7] * point.y + h[8];
  if (!Number.isFinite(denominator) || Math.abs(denominator) < 1e-10) return null;
  const x = (h[0] * point.x + h[1] * point.y + h[2]) / denominator;
  const y = (h[3] * point.x + h[4] * point.y + h[5]) / denominator;
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}


// La inversa permite preguntar dónde cae un punto de la imagen dentro del plano.
// No recupera altura del dedo: solo invierte una proyección planar.
export function invertHomography(h: Homography): Homography | null {
  if (h.length !== 9 || !h.every(Number.isFinite)) return null;
  const [a, b, c, d, e, f, g, i, j] = h;
  const adjugate = [e*j-f*i, c*i-b*j, b*f-c*e, f*g-d*j, a*j-c*g, c*d-a*f, d*i-e*g, b*g-a*i, a*e-b*d];
  const determinant = a*adjugate[0] + b*adjugate[3] + c*adjugate[6];
  if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-12) return null;
  return adjugate.map((value) => value / determinant);
}
