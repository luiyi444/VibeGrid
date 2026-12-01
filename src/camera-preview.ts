/**
 * Camera preview renderer — draws video frames to a small canvas for lighting checks.
 * Throttled to ~10 FPS to minimize CPU impact on hand detection pipeline.
 */

export class CameraPreview {
  private rafId: number | null = null;
  private lastDraw = -Infinity;
  private readonly drawInterval = 100; // ~10 FPS max

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly canvas: HTMLCanvasElement,
  ) {}

  /** Start the preview render loop. */
  start(): void {
    if (this.rafId !== null) return;
    this.loop();
  }

  /** Stop the preview render loop. */
  stop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  /** Enable or disable the preview. */
  setEnabled(enabled: boolean): void {
    if (enabled) this.start(); else this.stop();
  }

  private loop(): void {
    const now = performance.now();
    if (now - this.lastDraw >= this.drawInterval && this.video.readyState >= 2) {
      this.lastDraw = now;
      const ctx = this.canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(this.video, 0, 0, this.canvas.width, this.canvas.height);
      }
    }
    this.rafId = requestAnimationFrame(() => this.loop());
  }
}