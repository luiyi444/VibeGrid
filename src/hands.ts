// Tipos propios: solo la parte del resultado necesaria para dibujo y diagnóstico.
export interface HandPoint { x: number; y: number; z: number }
export interface HandResult { landmarks: HandPoint[][] }
export interface HandTask {
  detectForVideo(image: HTMLCanvasElement, timestamp: number): HandResult;
  close(): void;
}
export type HandPhase = 'idle' | 'loading' | 'running' | 'paused' | 'error';
export interface HandStatus {
  phase: HandPhase;
  busy: boolean;
  cameraReady: boolean;
  message: string;
  count: number;
  lastMs: number;
  averageMs: number;
  fps: number;
}
export type HandFactory = (signal: AbortSignal, progress: (message: string) => void) => Promise<HandTask>;

export class HandController {
  private task: HandTask | null = null;
  private pending = false;
  private generation = 0;
  private abort: AbortController | null = null;
  private cameraReady = false;
  private phase: HandPhase = 'idle';
  private message = 'Detección cerrada. Inicia la cámara y pulsa Detectar mano.';
  private count = 0;
  private lastMs = 0;
  private totalMs = 0;
  private samples = 0;
  private fps = 0;
  private windowCount = 0;
  private windowStart = 0;
  private lastTimestamp = -Infinity;

  constructor(private readonly factory: HandFactory, private readonly onChange: (state: HandStatus) => void, private readonly maxHands: 1 | 2 = 2) {}

  private publish(): void {
    this.onChange({ phase: this.phase, busy: this.pending, cameraReady: this.cameraReady,
      message: this.message, count: this.count, lastMs: this.lastMs,
      averageMs: this.samples ? this.totalMs / this.samples : 0, fps: this.fps });
  }
  private resetMetrics(): void {
    this.count = this.lastMs = this.totalMs = this.samples = this.fps = this.windowCount = 0;
    this.windowStart = performance.now();
  }
  private release(task: HandTask): void {
    try { task.close(); }
    catch (error) {
      this.phase = 'error';
      this.message = `No se pudo liberar completamente MediaPipe: ${error instanceof Error ? error.message : String(error)}`;
    }
  }
  setCameraReady(value: boolean): void {
    const wasReady = this.cameraReady;
    this.cameraReady = value;
    if (!value && (wasReady || this.task || this.pending)) {
      this.stop('Detección cerrada al detener la cámara o salir de la página.');
    } else this.publish();
  }
  async start(): Promise<void> {
    if (!this.cameraReady || this.pending || this.phase === 'running') return;
    if (this.task) {
      this.phase = 'running';
      this.message = `Procesando hasta ${this.maxHands} mano(s) localmente…`;
      this.resetMetrics();
      this.publish();
      return;
    }
    const operation = ++this.generation;
    this.pending = true;
    this.phase = 'loading';
    this.message = 'Cargando MediaPipe local…';
    this.abort = new AbortController();
    this.publish();
    try {
      const task = await this.factory(this.abort.signal, (message) => {
        if (operation === this.generation) { this.message = message; this.publish(); }
      });
      if (operation !== this.generation || !this.cameraReady) {
        this.release(task);
        return;
      }
      this.task = task;
      this.lastTimestamp = -Infinity;
      this.resetMetrics();
      this.phase = 'running';
      this.message = `Procesando hasta ${this.maxHands} mano(s) localmente…`;
    } catch (error) {
      if (operation === this.generation) {
        this.phase = 'error';
        this.message = `No se pudo cargar manos: ${error instanceof Error ? error.message : String(error)}. Verifica npm run prepare:hands y vuelve a intentar.`;
      }
    } finally {
      this.pending = false;
      this.abort = null;
      if (operation !== this.generation && this.phase !== 'error') this.message = 'Detección cerrada; la carga cancelada ya finalizó.';
      this.publish();
    }
  }
  pause(): void {
    if (this.phase !== 'running') return;
    this.phase = 'paused';
    this.message = 'Detección pausada; el video sigue activo y el modelo permanece en memoria.';
    this.resetMetrics();
    this.publish();
  }
  stop(message = 'Detección cerrada. Modelo liberado.'): void {
    this.generation += 1;
    this.abort?.abort();
    const task = this.task;
    this.task = null;
    this.phase = 'idle';
    this.message = this.pending ? `${message} Esperando finalizar la carga cancelada…` : message;
    this.resetMetrics();
    if (task) this.release(task);
    this.publish();
  }
  detect(image: HTMLCanvasElement, timestamp: number): HandPoint[][] {
    if (this.phase !== 'running' || !this.task || !this.cameraReady) return [];
    try {
      // MediaPipe VIDEO exige timestamps crecientes, también después de una pausa.
      const monotonic = Math.max(timestamp, this.lastTimestamp + 0.001);
      this.lastTimestamp = monotonic;
      const started = performance.now();
      const result = this.task.detectForVideo(image, monotonic);
      this.lastMs = performance.now() - started;
      this.totalMs += this.lastMs;
      this.samples += 1;
      this.windowCount += 1;
      if (started - this.windowStart >= 1000) {
        this.fps = Math.round(this.windowCount * 1000 / (started - this.windowStart));
        this.windowStart = started;
        this.windowCount = 0;
      }
      const points = result.landmarks.slice(0, this.maxHands).map((hand) => hand.map(({ x, y, z }) => ({ x, y, z })));
      this.count = points.length;
      this.message = this.count ? `${this.count} mano(s). Comprueba las cinco puntas de cada mano.` : 'Sin mano detectada. Prueba con la palma visible y buena iluminación.';
      this.publish();
      return points;
    } catch (error) {
      const message = `Falló la inferencia: ${error instanceof Error ? error.message : String(error)}. La cámara sigue disponible.`;
      this.stop(message);
      this.phase = 'error';
      this.publish();
      return [];
    }
  }
}
