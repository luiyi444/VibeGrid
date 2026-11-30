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
