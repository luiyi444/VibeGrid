import { surfaceConfig as cfg } from './config';
import { homographyFromQuad, invertHomography, projectPlane, quadArea } from './plane-geometry';
import type { PlanePoint, Quad, Homography } from './plane-geometry';
import { surfaceFeatures, validSurfaceQuad, featureCoverage, matchSurface, robustSurfaceHomography, multiplyHomographies, grayImage } from './surface-vision';
import type { GrayImage, SurfaceFeature } from './surface-vision';

export interface SurfaceState {
  phase: 'idle' | 'selecting' | 'rejected' | 'acquiring' | 'tracking' | 'lost';
  message: string; selected: PlanePoint[]; homography: Homography | null;
  points: PlanePoint[]; total: number; matched: number; inliers: number;
  error: number; lastMs: number;
}
const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1];
export class SurfaceTracker {
  private latest: GrayImage | null = null;
  private reference: GrayImage | null = null;
  private quad: Quad | null = null;
  private features: SurfaceFeature[] = [];
  private motion: Homography = identity;
  private previousQuad: Quad | null = null;
  private lastTime = -Infinity;
  private hits = 0;
  private state: SurfaceState = { phase: 'idle', message: 'Inicia cámara y selecciona una superficie con textura.', selected: [], homography: null, points: [], total: 0, matched: 0, inliers: 0, error: 0, lastMs: 0 };
  constructor(private readonly onChange: (state: SurfaceState) => void) {}
  private publish(): void { this.onChange({ ...this.state, selected: [...this.state.selected], points: [...this.state.points] }); }
  reset(message = 'Selecciona de nuevo una superficie con textura.'): void {
    this.latest = null; this.reference = null; this.quad = null; this.features = [];
    this.motion = identity; this.previousQuad = null; this.lastTime = -Infinity; this.hits = 0;
    this.state = { phase: 'idle', message, selected: [], homography: null, points: [], total: 0, matched: 0, inliers: 0, error: 0, lastMs: 0 };
    this.publish();
  }
  private reject(message: string, total = 0): void {
    // Rechazo terminal: no borrar cuatro toques ni reiniciar silenciosamente
    // sobre el mismo frame. La imagen queda congelada, sin ancla confirmada.
    this.state = { ...this.state, phase: 'rejected', total, matched: 0, inliers: 0,
      homography: null, points: [],
      message: `Selección rechazada: ${message} No se ha iniciado seguimiento. Usa Volver al vídeo o Seleccionar superficie para corregir los puntos.` };
    this.publish();
  }
  private lose(message: string): void {
    const stage = this.state.phase === 'acquiring' ? 'Confirmación inicial fallida' : 'Seguimiento perdido';
    this.reference = null; this.features = []; this.quad = null; this.previousQuad = null;
    this.state = { ...this.state, phase: 'lost', message: `${stage}: ${message} Lienzo oculto; selecciona de nuevo.`, homography: null, points: [], selected: [] };
    this.publish();
  }
  beginSelection(): boolean {
    if (!this.latest) { this.state.message = 'Espera una imagen de cámara antes de seleccionar.'; this.publish(); return false; }
    const frozen = this.latest;
    this.reset(); this.latest = frozen; this.reference = frozen;
    this.state.phase = 'selecting'; this.state.message = 'Imagen congelada. Toca: superior izquierda → superior derecha → inferior derecha → inferior izquierda. Mantén el teléfono quieto.';
    this.publish(); return true;
  }
  addCorner(point: PlanePoint, now: number): void {
    if (this.state.phase !== 'selecting' || !this.reference || ![point.x, point.y].every(Number.isFinite)) return;
    if (point.x < .02 || point.x > .98 || point.y < .02 || point.y > .98) { this.state.message = 'Elige puntos dentro de la imagen, separados del borde.'; this.publish(); return; }
    this.state.selected.push({ ...point });
    if (this.state.selected.length < 4) { this.publish(); return; }
    const quad = this.state.selected as unknown as Quad;
    if (!validSurfaceQuad(quad)) {
      this.reject('zona cruzada, pequeña, demasiado estrecha o cerca del borde. Marca cuatro esquinas en orden alrededor de una zona amplia.'); return;
    }
    const features = surfaceFeatures(this.reference, quad), inverse = invertHomography(homographyFromQuad(quad)!);
    if (features.length < cfg.minFeatures || !inverse) {
      this.reject(`se encontraron ${features.length} detalles interiores; se necesitan al menos ${cfg.minFeatures}. El contraste del contorno no basta si el interior es uniforme.`, features.length); return;
    }
    if (!featureCoverage(features.map((f) => f.point), inverse)) {
      this.reject(`hay ${features.length} detalles, pero no están repartidos por los cuatro cuadrantes (mínimo dos por cuadrante).`, features.length); return;
    }
    this.quad = [...quad] as unknown as Quad; this.features = features; this.previousQuad = this.quad;
    this.motion = identity; this.lastTime = now; this.hits = 0;
    this.state = { ...this.state, phase: 'acquiring', message: 'Reanudando vídeo. Confirmando detalles; mantén quieto el teléfono.', selected: [], total: features.length, matched: 0, inliers: 0, homography: null };
    this.publish();
  }
  expire(now: number): void {
    if ((this.state.phase === 'tracking' || this.state.phase === 'acquiring') && now - this.lastTime > cfg.maxGapMs) this.lose('Sin observaciones recientes.');
  }
  accept(image: GrayImage, now: number): void {
    if (this.state.phase === 'selecting' || this.state.phase === 'rejected') return;
    this.latest = image;
    if (!this.reference || !this.quad || !this.previousQuad) return;
    if (!Number.isFinite(now) || now <= this.lastTime) return;
    if (now - this.lastTime > cfg.maxGapMs) { this.lose('Intervalo de cámara demasiado largo.'); return; }
    this.lastTime = now;
    if (image.width !== this.reference.width || image.height !== this.reference.height) { this.lose('Cambió el tamaño/orientación de la imagen.'); return; }
    const started = performance.now();
    const matches = matchSurface(this.features, image, this.motion);
    this.state.matched = matches.length;
    const estimate = robustSurfaceHomography(matches, image.width, image.height);
    const inverse = invertHomography(homographyFromQuad(this.quad)!);
    if (!estimate || estimate.inliers.length < this.features.length * cfg.minRetainedFraction || !inverse || !featureCoverage(estimate.inliers.map((m) => m.from), inverse)) {
      this.state.lastMs = performance.now() - started; this.state.inliers = estimate?.inliers.length ?? 0;
      this.lose('Pocas coincidencias fiables o detalles mal repartidos.'); return;
    }
    const moved = this.quad.map((point) => projectPlane(estimate.homography, point));
    if (moved.some((p) => !p)) { this.lose('Proyección inválida.'); return; }
    const nextQuad: Quad = [moved[0]!, moved[1]!, moved[2]!, moved[3]!];
    const ratio = quadArea(nextQuad) / quadArea(this.quad);
    if (!validSurfaceQuad(nextQuad) || ratio < .45 || ratio > 2.2 || nextQuad.some((p, i) => Math.hypot(p.x - this.previousQuad![i].x, p.y - this.previousQuad![i].y) > cfg.maxCornerStep)) {
      this.lose('Cambio de perspectiva/tamaño fuera del rango de esta prueba.'); return;
    }
    this.motion = estimate.homography; this.previousQuad = nextQuad; this.hits++;
    const tracking = this.hits >= 2;
    this.state = { ...this.state, phase: tracking ? 'tracking' : 'acquiring',
      homography: tracking ? multiplyHomographies(this.motion, homographyFromQuad(this.quad)!) : null,
      points: tracking ? estimate.inliers.map((m) => m.to) : [], inliers: estimate.inliers.length,
      error: estimate.error, lastMs: performance.now() - started,
      message: tracking ? 'Lienzo seguido por textura. Movimiento lento; no es profundidad métrica ni ancla persistente.' : 'Confirmando otra observación de textura…' };
    this.publish();
  }
}
export function createSurfaceProcessor(onChange: (state: SurfaceState) => void) {
  const tracker = new SurfaceTracker(onChange);
  let canvas: HTMLCanvasElement | null = null;
  let context: CanvasRenderingContext2D | null = null;
  return {
    tracker,
    process(source: HTMLCanvasElement, now: number) {
      try {
        if (!canvas) { canvas = document.createElement('canvas'); context = canvas.getContext('2d', { willReadFrequently: true }); }
        if (!context) throw new Error('Canvas de textura no disponible.');
        const scale = Math.min(1, cfg.maxSide / Math.max(source.width, source.height));
        const width = Math.max(8, Math.round(source.width * scale)), height = Math.max(8, Math.round(source.height * scale));
        if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
        context.drawImage(source, 0, 0, width, height);
        tracker.accept(grayImage(width, height, context.getImageData(0, 0, width, height).data), now);
      } catch (error) { tracker.reset(`No se pudo analizar la superficie: ${error instanceof Error ? error.message : String(error)}`); }
    },
    reset(message?: string) { tracker.reset(message); if (canvas) { canvas.width = 1; canvas.height = 1; } },
  };
}
