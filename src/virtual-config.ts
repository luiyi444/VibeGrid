export interface VirtualPlacement { distance: number; height: number; tilt: number; scale?: number }
export const virtualConfig = {
  maxPixelRatio: 1.5,
  maxFramesPerSecond: 30,
  sensorTimeoutMs: 2000,
  splitGapPixels: 16,
  handTimeoutMs: 400,
  initialTimeoutMs: 5000,
  defaultPlacement: { distance: 2.8, height: -.15, tilt: 35, scale: 1 } as VirtualPlacement,
};

// Parámetros del gesto, independientes del dibujo y de la cámara.
export const virtualPianoConfig = {
  fingers: ['index', 'middle', 'ring'] as const,
  raisedDelta: 8, pressedDelta: 22,
  confirmationMs: 70, minSamples: 2, keyGraceMs: 400,
  maxWristJump: .22, closeWrists: .09, ambiguityMargin: .025,
  calibrationWindowMs: 900, calibrationSamples: 5, calibrationSpread: 14,
  leaseSeconds: .4, maxHoldSeconds: 3, releaseSeconds: .045,
};
export const virtualNotes = ['Do', 'Do♯', 'Re', 'Re♯', 'Mi', 'Fa', 'Fa♯', 'Sol', 'Sol♯', 'La', 'La♯', 'Si'];

// Configuración de la batería: golpes percusivos transitorios.
export const virtualDrumConfig = {
  // Piezas y su velocidad máxima de golpeo (para estimación de velocidad).
  pieces: ['kick', 'snare', 'tom1', 'tom2', 'floortom', 'hihat', 'crash', 'ride'] as const,
  // Debounce: misma pieza + misma mano + mismo dedo en 80ms = un solo golpe.
  hitDebounceMs: 80,
  // Cooldown mínimo entre golpes en la misma pieza.
  hitCooldownMs: 50,
  // Umbrales de flexión para "golpear" (reutiliza lógica del piano).
  pressDelta: 22,
  releaseDelta: 8,
  confirmationMs: 70,
  minSamples: 2,
  // Distancia máxima de salto de muñeca entre frames.
  maxWristJump: .22,
  closeWrists: .09,
  ambiguityMargin: .025,
  // Rango de calibración.
  calibrationWindowMs: 900,
  calibrationSamples: 5,
  calibrationSpread: 14,
} as const;
