import { handConfig } from './config';
import { virtualConfig } from './virtual-config';
import type { HandPoint } from './hands';

export interface VirtualHandFrame {
  points: HandPoint[];
  hands?: HandPoint[][];
  width: number;
  height: number;
  timestamp: number;
}
interface FrameSource { readyState: number; videoWidth: number; videoHeight: number; currentTime: number }
export class VirtualHandPipeline {
  private active = false;
  private snapshot: HTMLCanvasElement | null = null;
  private context: CanvasRenderingContext2D | null = null;
  private lastProcess = -Infinity;
  private lastVideoTime = -1;
  private lastValid = -Infinity;
  private hasFrame = false;
  constructor(private readonly video: FrameSource,
    private readonly infer: (image: HTMLCanvasElement, timestamp: number) => HandPoint[][],
    private readonly onFrame: (frame: VirtualHandFrame | null) => void,
    private readonly makeCanvas: () => HTMLCanvasElement = () => document.createElement('canvas')) {}
  invalidate(): void { this.hasFrame = false; this.onFrame(null); }
  setActive(value: boolean): void {
    if (this.active === value) return;
    this.active = value; this.lastProcess = -Infinity; this.lastVideoTime = -1;
    this.invalidate();
    if (!value && this.snapshot) { this.snapshot.width = 1; this.snapshot.height = 1; }
  }
  tick(now: number): void {
    if (!this.active || !Number.isFinite(now)) return;
    if (this.hasFrame && now - this.lastValid > virtualConfig.handTimeoutMs) this.invalidate();
    if (now - this.lastProcess < 1000 / handConfig.maxFramesPerSecond || this.video.readyState < 2
      || !this.video.videoWidth || !this.video.videoHeight || this.video.currentTime === this.lastVideoTime) return;
    this.lastProcess = now; this.lastVideoTime = this.video.currentTime;
    if (!this.snapshot) { this.snapshot = this.makeCanvas(); this.context = this.snapshot.getContext('2d', { alpha: false }); }
    if (!this.context) throw new Error('No se pudo crear el fotograma de entrada para manos.');
    const scale = Math.min(1, handConfig.maxInputWidth / this.video.videoWidth);
    const width = Math.max(1, Math.round(this.video.videoWidth * scale)), height = Math.max(1, Math.round(this.video.videoHeight * scale));
    if (this.snapshot.width !== width || this.snapshot.height !== height) { this.snapshot.width = width; this.snapshot.height = height; }
    // Una captura/inferencia por fotograma aceptado, antes de dibujar ambos ojos.
    this.context.drawImage(this.video as CanvasImageSource, 0, 0, width, height);
    const detected = this.infer(this.snapshot, now).slice(0, 2);
    // Un error de modelo puede haber desactivado la sesión durante infer().
    if (!this.active) return;
    const valid = detected.filter((points) => points.length === 21 && points.every((p) => [p.x, p.y, p.z].every(Number.isFinite)));
    if (!valid.length) { this.invalidate(); return; }
    const hands = valid.map((points) => points.map((point) => ({ ...point })));
    this.lastValid = now; this.hasFrame = true;
    this.onFrame({ points: hands[0], hands, width, height, timestamp: now });
  }
}
