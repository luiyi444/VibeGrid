import { viewerConfig, handConfig, miniPianoConfig } from './config';
import { drawHandOverlay } from './hand-overlay';
import { drawPlane } from './plane-overlay';
import { drawSurface } from './surface-overlay';
import type { SurfaceState } from './surface-tracker';
import type { PlaneState } from './plane-tracker';
import { drawPiano } from './piano-overlay';
import type { MultiPianoState } from './multi-hand-piano';
import type { PianoRow } from './piano-layout';
import type { HandPoint } from './hands';

export type FrameProcessor = (image: HTMLCanvasElement, timestamp: number) => HandPoint[][];

// Mantiene proporciones sin recortar: las bandas negras son deliberadas.
export function fitRectangle(sourceWidth: number, sourceHeight: number, width: number, height: number) {
  const scale = Math.min(width / sourceWidth, height / sourceHeight);
  const fittedWidth = sourceWidth * scale;
  const fittedHeight = sourceHeight * scale;
  return { x: (width - fittedWidth) / 2, y: (height - fittedHeight) / 2, width: fittedWidth, height: fittedHeight };
}

export function createViewer(video: HTMLVideoElement, canvas: HTMLCanvasElement, onRate: (fps: number) => void) {
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('No se pudo crear el contexto Canvas 2D.');
  const ctx = context;
  let split = false;
  let processor: FrameProcessor | null = null;
  let overlayVisible = true;
  let interactionState: MultiPianoState | null = null;
  let soundingKey: number[] = [];
  let surfaceState: SurfaceState | null = null;
  let pianoVisible = true;
  let frozen = false;
  let repaint = false;
  let watchdog: ((now: number) => void) | null = null;
  let lastHands: HandPoint[][] = [];
  let planeEnabled = false;
  let registeredRow: PianoRow = miniPianoConfig.registered;
  let planeState: PlaneState | null = null;
  let snapshot: HTMLCanvasElement | null = null;
  let snapshotContext: CanvasRenderingContext2D | null = null;
  let running = false;
  let callbackId: number | null = null;
  let lastTime = -Infinity;
  let lastVideoTime = -1;
  let count = 0;
  let sampleStart = 0;

  function clear(): void {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  function resize(): void {
    const rect = canvas.getBoundingClientRect();
    const ratio = Math.min(window.devicePixelRatio || 1, viewerConfig.maxPixelRatio);
    canvas.width = Math.max(1, Math.round(rect.width * ratio));
    canvas.height = Math.max(1, Math.round(rect.height * ratio));
    if (!frozen) lastVideoTime = -1;
    repaint = true;
    clear();
  }

  function drawRegion(source: CanvasImageSource, sourceWidth: number, sourceHeight: number, hands: HandPoint[][], x: number, width: number): void {
    const fit = fitRectangle(sourceWidth, sourceHeight, width, canvas.height);
    const rect = { ...fit, x: x + fit.x };
    ctx.drawImage(source, rect.x, rect.y, rect.width, rect.height);
    if (overlayVisible && hands.length) drawHandOverlay(ctx, hands, rect);
    if (planeEnabled && planeState) drawPlane(ctx, planeState, rect);
    if (surfaceState) drawSurface(ctx, surfaceState, rect);
    if (interactionState && pianoVisible) {
      if (!planeEnabled) drawPiano(ctx, interactionState, rect, soundingKey);
      else if (planeState?.phase === 'tracking' && planeState.detection) drawPiano(ctx, interactionState, rect, soundingKey, planeState.detection.homography, registeredRow);
    }
  }

  function frame(now: number): void {
    if (!running) return;
    callbackId = requestAnimationFrame(frame);
    watchdog?.(now);
    const maxFps = processor ? Math.min(viewerConfig.maxFramesPerSecond, handConfig.maxFramesPerSecond) : viewerConfig.maxFramesPerSecond;
    if (now - lastTime < 1000 / maxFps || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
    const fresh = !frozen && video.currentTime !== lastVideoTime;
    if (!fresh && !repaint) return;
    lastTime = now;
    if (fresh) lastVideoTime = video.currentTime;
    repaint = false;
    try {
      let source: CanvasImageSource = video;
      let sourceWidth = video.videoWidth;
      let sourceHeight = video.videoHeight;
      let hands: HandPoint[][] = lastHands;
      if (!fresh && snapshot && snapshot.width > 1) {
        source = snapshot; sourceWidth = snapshot.width; sourceHeight = snapshot.height;
      }
      if (processor && fresh) {
        if (!snapshot) {
          snapshot = document.createElement('canvas');
          snapshotContext = snapshot.getContext('2d', { alpha: false });
        }
        if (!snapshotContext) throw new Error('No se pudo crear Canvas de entrada para manos.');
        const scale = Math.min(1, handConfig.maxInputWidth / video.videoWidth);
        const width = Math.max(1, Math.round(video.videoWidth * scale));
        const height = Math.max(1, Math.round(video.videoHeight * scale));
        if (snapshot.width !== width || snapshot.height !== height) { snapshot.width = width; snapshot.height = height; }
        // Una copia en memoria fija el fotograma para inferencia y ambas vistas.
        // Así no dibujamos puntos antiguos encima de un video más reciente.
        snapshotContext.drawImage(video, 0, 0, width, height);
        source = snapshot; sourceWidth = width; sourceHeight = height;
        hands = processor(snapshot, now);
        lastHands = hands;
      }
      clear();
      if (split) {
        const gap = Math.min(viewerConfig.splitGapPixels, canvas.width / 4);
        const width = (canvas.width - gap) / 2;
        // Ambas regiones usan el mismo video en esta misma ejecución, sin otra captura.
        drawRegion(source, sourceWidth, sourceHeight, hands, 0, width);
        drawRegion(source, sourceWidth, sourceHeight, hands, width + gap, width);
      } else {
        drawRegion(source, sourceWidth, sourceHeight, hands, 0, canvas.width);
      }
      count += 1;
      if (now - sampleStart >= 1000) {
        onRate(Math.round(count * 1000 / (now - sampleStart)));
        sampleStart = now;
        count = 0;
      }
    } catch (error) {
      stop();
      throw error; // No ocultar un fallo de dibujo; main escucha el error global.
    }
  }

  function stop(): void {
    running = false;
    if (callbackId !== null) cancelAnimationFrame(callbackId);
    callbackId = null;
    frozen = false; repaint = false; lastHands = [];
    clear();
    if (snapshot) { snapshot.width = 1; snapshot.height = 1; }
    onRate(0);
  }

  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  video.addEventListener('resize', resize);
  resize();

  return {
    start() {
      if (running) return;
      running = true;
      lastTime = -Infinity;
      lastVideoTime = -1;
      count = 0;
      sampleStart = performance.now();
      callbackId = requestAnimationFrame(frame);
    },
    stop,
    setSurfaceState(value: SurfaceState | null) { surfaceState = value; repaint = true; },
    setPianoVisible(value: boolean) { pianoVisible = value; repaint = true; },
    setFrozen(value: boolean) { frozen = value; repaint = true; },
    setWatchdog(value: ((now: number) => void) | null) { watchdog = value; },
    imagePoint(clientX: number, clientY: number) {
      if (split || !snapshot || snapshot.width <= 1) return null;
      const bounds = canvas.getBoundingClientRect();
      const rect = fitRectangle(snapshot.width, snapshot.height, canvas.width, canvas.height);
      const x = ((clientX - bounds.left) * canvas.width / bounds.width - rect.x) / rect.width;
      const y = ((clientY - bounds.top) * canvas.height / bounds.height - rect.y) / rect.height;
      return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null;
    },
    setRegisteredRow(value: PianoRow) { registeredRow = value; lastVideoTime = -1; },
    setPlaneEnabled(value: boolean) { planeEnabled = value; lastVideoTime = -1; },
    setPlaneState(value: PlaneState) { planeState = value; },
    setSoundingKeys(value: number[]) { soundingKey = value; },
    setInteraction(state: MultiPianoState) { interactionState = state; },
    setProcessor(value: FrameProcessor | null) {
      if (processor === value) return;
      processor = value;
      lastVideoTime = -1;
      lastTime = -Infinity;
      count = 0;
      sampleStart = performance.now();
      onRate(0);
    },
    setOverlayVisible(value: boolean) { overlayVisible = value; lastVideoTime = -1; },
    setSplit(value: boolean) { split = value; lastVideoTime = -1; },
  };
}
