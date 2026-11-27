// Cuaternión [x,y,z,w]: representa una rotación sin saltos de ángulos Euler.
export type Rotation = readonly [number, number, number, number];
export interface DeviceAngles { alpha: number; beta: number; gamma: number }
export const frontRotation: Rotation = [0, 0, 0, 1];
export function multiplyRotation(a: Rotation, b: Rotation): Rotation {
  const [x, y, z, w] = a, [u, v, t, s] = b;
  return [w*u+x*s+y*t-z*v, w*v-x*t+y*s+z*u, w*t+x*v-y*u+z*s, w*s-x*u-y*v-z*t];
}
export function inverseRotation(q: Rotation): Rotation { return [-q[0], -q[1], -q[2], q[3]]; }
export function axisRotation(axis: 'x' | 'y' | 'z', degrees: number): Rotation {
  const h = degrees * Math.PI / 360, s = Math.sin(h), c = Math.cos(h);
  return axis === 'x' ? [s, 0, 0, c] : axis === 'y' ? [0, s, 0, c] : [0, 0, s, c];
}
export function cameraRotation(angles: DeviceAngles, screenDegrees: number): Rotation {
  // W3C: Z(alpha)·X(beta)·Y(gamma). Cambio de base: mundo con Y arriba;
  // luego compensar orientación de pantalla. No son coordenadas de posición.
  const device = multiplyRotation(multiplyRotation(axisRotation('z', angles.alpha), axisRotation('x', angles.beta)), axisRotation('y', angles.gamma));
  return multiplyRotation(multiplyRotation(axisRotation('x', -90), device), axisRotation('z', -screenDegrees));
}
export function relativeRotation(reference: Rotation, current: Rotation): Rotation {
  return multiplyRotation(inverseRotation(reference), current);
}
export function manualRotation(yaw: number, pitch: number): Rotation {
  return multiplyRotation(axisRotation('y', yaw), axisRotation('x', pitch));
}
export function validDeviceAngles(reading: { alpha: number | null; beta: number | null; gamma: number | null }): reading is DeviceAngles {
  return [reading.alpha, reading.beta, reading.gamma].every((n) => typeof n === 'number' && Number.isFinite(n));
}
