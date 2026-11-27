import { handConfig } from './config';
import type { HandFactory } from './hands';

// La biblioteca pesada se carga solo tras pulsar Detectar mano.
export function createHandTaskFactory(numHands: 1 | 2): HandFactory {
  return async (signal, progress) => {
    progress('Cargando biblioteca MediaPipe 1.2.2…');
    const { FilesetResolver, HandLandmarker } = await import('@mediapipe/tasks-vision');
    signal.throwIfAborted();
    progress('Cargando modelo desde este mismo sitio…');
    const response = await fetch(handConfig.modelPath, { signal });
    if (!response.ok) throw new Error(`Modelo local: HTTP ${response.status}`);
    const model = new Uint8Array(await response.arrayBuffer());
    signal.throwIfAborted();
    if (model.length < 1000000) throw new Error('Modelo ausente o incompleto; vuelve a preparar los recursos.');
    progress('Inicializando WASM y modelo local (CPU)…');
    const vision = await FilesetResolver.forVisionTasks(handConfig.wasmPath);
    signal.throwIfAborted();
    // Esta inicialización no permite abortar internamente. El controlador cierra
    // cualquier instancia que llegue tarde después de una cancelación.
    return HandLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetBuffer: model, delegate: 'CPU' },
      runningMode: 'VIDEO',
      numHands,
      minHandDetectionConfidence: handConfig.minHandDetectionConfidence,
      minHandPresenceConfidence: handConfig.minHandPresenceConfidence,
      minTrackingConfidence: handConfig.minTrackingConfidence,
    });
  };
}

// Laboratorio anterior conserva dos manos; escena 12B pide solo una.
export const loadHandTask = createHandTaskFactory(2);
export const loadSingleHandTask = createHandTaskFactory(1);
