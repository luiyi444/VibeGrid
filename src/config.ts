// Preferencias, no garantías: el navegador elige los valores que soporta.
export const cameraConstraints: MediaStreamConstraints = {
  audio: false,
  video: {
    facingMode: { ideal: 'environment' },
    width: { ideal: 1280 },
    height: { ideal: 720 },
    frameRate: { ideal: 30, max: 30 },
  },
};

export const viewerConfig = {
  maxFramesPerSecond: 30,
  maxPixelRatio: 1.5,
  splitGapPixels: 16,
};


export const handConfig = {
  wasmPath: '/mediapipe/wasm',
  modelPath: '/mediapipe/hand_landmarker.task',
  maxFramesPerSecond: 12,
  maxInputWidth: 640,
  minHandDetectionConfidence: 0.6,
  minHandPresenceConfidence: 0.6,
  minTrackingConfidence: 0.6,
};


export const interactionConfig = {
  target: { x: 0.34, y: 0.32, width: 0.32, height: 0.22 },
  pinchCloseRatio: 0.3,
  pinchOpenRatio: 0.55,
  confirmationMs: 100,
  confirmationSamples: 2,
  minActivationIntervalMs: 400,
  maxFrameGapMs: 400,
  minPalmFraction: 0.04,
  feedbackMs: 500,
};


export const pianoConfig = {
  label: 'Do4',
  frequencyHz: 261.625565,
  defaultVolume: 0.08,
  maxVolume: 0.25,
  attackSeconds: 0.01,
  releaseSeconds: 0.04,
  gestureLeaseMs: 400,
  maxHoldMs: 3000,
};


export const markerConfig = {
  analysisMaxSide: 320,
  minComponentPixels: 6,
  maxComponentFraction: 0.06,
  minAreaFraction: 0.02,
  maxBlobAreaRatio: 5,
  confirmationFrames: 3,
  maxCornerJump: 0.15,
  maxSampleGapMs: 500,
};


export const registeredPianoConfig = {
  // Zona coplanar a la derecha: la mano no debería tapar el marcador.
  target: { x: 1.1, y: 0.25, width: 0.6, height: 0.5 },
};


// Coordenadas del plano relativas a los centros de color, no a metros.
// Los patrones distintos evitan aceptar un SVG con el perfil equivocado.
export const pianoReferences = {
  integrated: {
    label: 'Piano integrado (10A)', pattern: 'inverse' as const,
    svg: '/piano-plano.svg',
    origin: { x: 50, y: 30 }, axes: { x: 600, y: 80 },
    row: { x: -20 / 600, y: 110 / 80, width: 640 / 600, height: 200 / 80 },
  },
  lateral: {
    label: 'Marcador lateral (Fase 9)', pattern: 'checker' as const,
    svg: '/piano-lateral.svg',
    origin: { x: 60, y: 60 }, axes: { x: 280, y: 180 },
    row: { x: 1.25, y: .2, width: .9, height: .65 },
  },
};
export type PianoReferenceId = keyof typeof pianoReferences;

export const miniPianoConfig = {
  keys: [
    { label: 'Do4', frequencyHz: 261.625565 },
    { label: 'Re4', frequencyHz: 293.664768 },
    { label: 'Mi4', frequencyHz: 329.627557 },
    { label: 'Fa4', frequencyHz: 349.228231 },
    { label: 'Sol4', frequencyHz: 391.995436 },
  ],
  fixed: { x: 0.08, y: 0.28, width: 0.84, height: 0.38 },
  registered: pianoReferences.integrated.row,
  keyGapFraction: 0.04,
  defaultRaisedAngle: 170,
  pressDeltaDegrees: 25,
  releaseDeltaDegrees: 10,
  pressConfirmationMs: 100,
  releaseConfirmationMs: 100,
  confirmationSamples: 2,
  minPressIntervalMs: 250,
  maxFrameGapMs: 400,
  armedKeyMaxAgeMs: 650,
  calibrationWindowMs: 500,
  calibrationMinSamples: 3,
  calibrationMaxSpreadDegrees: 12,
};

// Asociación conservadora por muñeca; no representa identidad anatómica.
export const multiHandConfig = { maxWristJump: 0.2, ambiguityMargin: 0.04, closeWrists: 0.12 };

// Laboratorio sin marcador: parámetros iniciales, sujetos a prueba en iPhone.
export const surfaceConfig = {
  maxSide: 256,
  maxFeatures: 40,
  minFeatures: 16,
  minInliers: 12,
  minRetainedFraction: .6,
  minInlierFraction: .75,
  patchRadius: 3,
  searchRadius: 6,
  minCorrelation: .86,
  minUniqueness: .035,
  reprojectionPixels: 1.8,
  ransacTrials: 96,
  maxGapMs: 500,
  minArea: .06,
  maxCornerStep: .12,
};
