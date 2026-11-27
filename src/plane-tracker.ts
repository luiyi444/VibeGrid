import { markerConfig } from './config';
import { detectMarker } from './marker-detector';
import type { MarkerDetection, MarkerResult, MarkerPattern } from './marker-detector';

export type PlanePhase = 'off' | 'searching' | 'acquiring' | 'tracking' | 'lost' | 'error';
export interface PlaneState {
  phase: PlanePhase;
  message: string;
  detection: MarkerDetection | null;
  colorsFound: number;
  lastMs: number;
}
export class PlaneTracker {
  private hits = 0;
  private previous: MarkerDetection | null = null;
  private lastTime = -Infinity;
  private wasTracking = false;
  constructor(private readonly onChange: (state: PlaneState) => void) {}
  reset(message = 'Registro de plano desactivado.'): void {
    this.hits = 0; this.previous = null; this.lastTime = -Infinity; this.wasTracking = false;
    this.onChange({ phase: 'off', message, detection: null, colorsFound: 0, lastMs: 0 });
  }
  accept(result: MarkerResult, now: number, lastMs: number): void {
    if (!Number.isFinite(now) || now <= this.lastTime) return;
    if (now - this.lastTime > markerConfig.maxSampleGapMs) { this.hits = 0; this.previous = null; }
    this.lastTime = now;
    const detection = result.detection;
    if (!detection) {
      this.hits = 0; this.previous = null;
      this.onChange({ phase: this.wasTracking ? 'lost' : 'searching', message: `${this.wasTracking ? 'Referencia perdida. ' : ''}${result.message}`, detection: null, colorsFound: result.colorsFound, lastMs });
      return;
    }
    const previous = this.previous;
    const close = previous && detection.corners.every((point, i) => Math.hypot(point.x - previous.corners[i].x, point.y - previous.corners[i].y) <= markerConfig.maxCornerJump);
    this.hits = close ? this.hits + 1 : 1;
    this.previous = detection;
    const confirmed = this.hits >= markerConfig.confirmationFrames;
    if (confirmed) this.wasTracking = true;
    this.onChange({ phase: confirmed ? 'tracking' : 'acquiring', message: confirmed ? 'Plano registrado por referencia visual. No es profundidad métrica.' : `Confirmando marcador ${this.hits}/${markerConfig.confirmationFrames}…`, detection: confirmed ? detection : null, colorsFound: result.colorsFound, lastMs });
  }
}

export function createPlaneProcessor(onChange: (state: PlaneState) => void) {
  const tracker = new PlaneTracker(onChange);
  let pattern: MarkerPattern = 'checker';
  let canvas: HTMLCanvasElement | null = null;
  let context: CanvasRenderingContext2D | null = null;
  return {
    setPattern(value: MarkerPattern) {
      if (pattern === value) return;
      pattern = value;
      tracker.reset('Referencia cambiada. Confirma el patrón del SVG seleccionado.');
    },
    process(source: HTMLCanvasElement, timestamp: number) {
      const started = performance.now();
      try {
        if (!canvas) { canvas = document.createElement('canvas'); context = canvas.getContext('2d', { willReadFrequently: true }); }
        if (!context) throw new Error('Canvas de análisis no disponible.');
        const scale = Math.min(1, markerConfig.analysisMaxSide / Math.max(source.width, source.height));
        const width = Math.max(8, Math.round(source.width * scale)), height = Math.max(8, Math.round(source.height * scale));
        if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
        context.drawImage(source, 0, 0, width, height);
        const result = detectMarker(context.getImageData(0, 0, width, height), pattern);
        tracker.accept(result, timestamp, performance.now() - started);
      } catch (error) {
        tracker.reset();
        onChange({ phase: 'error', message: `Error de registro: ${error instanceof Error ? error.message : String(error)}`, detection: null, colorsFound: 0, lastMs: 0 });
      }
    },
    reset(message?: string) {
      tracker.reset(message);
      if (canvas) { canvas.width = 1; canvas.height = 1; }
    },
  };
}
