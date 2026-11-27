import { interactionConfig } from './config';
import type { HandPoint } from './hands';

export type GesturePhase = 'unarmed' | 'ready' | 'pressed';
export interface InteractionState {
  enabled: boolean;
  available: boolean;
  phase: GesturePhase;
  cursor: { x: number; y: number } | null;
  hovering: boolean;
  ratio: number | null;
  count: number;
  activated: boolean;
  message: string;
}

// Las distancias se calculan en píxeles de entrada: x/y normalizadas no tienen
// la misma escala cuando la imagen es rectangular.
export function measurePinch(hand: HandPoint[], width: number, height: number) {
  if (hand.length !== 21 || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  if (hand.some((point) => !Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.z))) return null;
  const distance = (a: number, b: number) => Math.hypot((hand[a].x - hand[b].x) * width, (hand[a].y - hand[b].y) * height);
  const palm = Math.max(distance(0, 9), distance(5, 17));
  if (palm < interactionConfig.minPalmFraction * Math.max(width, height)) return null;
  const cursor = { x: hand[8].x, y: hand[8].y };
  if (cursor.x < 0 || cursor.x > 1 || cursor.y < 0 || cursor.y > 1) return null;
  return { cursor, ratio: distance(4, 8) / palm };
}

export class InteractionController {
  private enabled = true;
  private available = false;
  private phase: GesturePhase = 'unarmed';
  private cursor: InteractionState['cursor'] = null;
  private hovering = false;
  private ratio: number | null = null;
  private count = 0;
  private lastTime = -Infinity;
  private lastActivation = -Infinity;
  private flashUntil = -Infinity;
  private candidate: { kind: 'open' | 'close'; since: number; samples: number; inside: boolean } | null = null;
  private message = 'Inicia cámara y detección para probar la interacción.';

  constructor(private readonly onChange: (state: InteractionState) => void) {}

  private publish(now = Infinity): void {
    this.onChange({ enabled: this.enabled, available: this.available, phase: this.phase,
      cursor: this.cursor, hovering: this.hovering, ratio: this.ratio, count: this.count,
      activated: now < this.flashUntil, message: this.message });
  }
  resetTracking(message = 'Abre pulgar e índice para preparar una pulsación.'): void {
    this.phase = 'unarmed';
    this.cursor = null;
    this.hovering = false;
    this.ratio = null;
    this.candidate = null;
    this.lastTime = -Infinity;
    this.flashUntil = -Infinity;
    this.message = !this.enabled ? 'Interacción desactivada.' : !this.available
      ? 'Interacción detenida. Inicia o reanuda la detección de manos.' : message;
    this.publish();
  }
  setAvailable(value: boolean): void {
    if (this.available === value) return;
    this.available = value;
    this.resetTracking();
  }
  setEnabled(value: boolean): void {
    this.enabled = value;
    this.resetTracking();
  }
  resetCount(): void {
    this.count = 0;
    this.lastActivation = -Infinity;
    this.resetTracking('Contador reiniciado. Abre los dedos antes de activar.');
  }
  private confirmed(kind: 'open' | 'close', now: number): boolean {
    if (this.candidate?.kind !== kind) {
      this.candidate = { kind, since: now, samples: 1, inside: this.hovering };
    } else {
      this.candidate.samples += 1;
      this.candidate.inside = this.candidate.inside && this.hovering;
    }
    return this.candidate.samples >= interactionConfig.confirmationSamples && now - this.candidate.since >= interactionConfig.confirmationMs;
  }
  update(hand: HandPoint[] | undefined, width: number, height: number, now: number, targetCursor?: { x: number; y: number } | null, target = interactionConfig.target): void {
    if (!this.enabled || !this.available) return;
    if (!Number.isFinite(now)) { this.resetTracking('Tiempo de muestra inválido. Abre los dedos.'); return; }
    if (now <= this.lastTime) return; // La misma muestra no confirma un gesto dos veces.
    if (now - this.lastTime > interactionConfig.maxFrameGapMs) this.resetTracking();
    this.lastTime = now;
    const measurement = hand ? measurePinch(hand, width, height) : null;
    if (!measurement) {
      this.resetTracking('Sin mano válida. Muéstrala abierta para continuar.');
      return;
    }
    this.cursor = measurement.cursor;
    this.ratio = measurement.ratio;
    // El pinch y el cursor visible siguen en la imagen. Solo la selección
    // usa coordenadas del plano cuando se proporciona una homografía inversa.
    const selection = targetCursor === undefined ? this.cursor : targetCursor;
    if (!selection || !Number.isFinite(selection.x) || !Number.isFinite(selection.y)) {
      this.resetTracking('Sin proyección válida sobre el plano. Abre los dedos al recuperar referencia.');
      return;
    }
    this.hovering = selection.x >= target.x && selection.x <= target.x + target.width
      && selection.y >= target.y && selection.y <= target.y + target.height;

    if (this.ratio >= interactionConfig.pinchOpenRatio) {
      if (this.confirmed('open', now)) { this.phase = 'ready'; this.candidate = null; }
    } else if (this.ratio <= interactionConfig.pinchCloseRatio) {
      if (this.phase === 'ready' && this.confirmed('close', now)) {
        // Cerrar fuera y entrar ya cerrado no debe activar: el objetivo debe
        // contener el cursor durante toda la confirmación del cierre.
        const eligible = this.candidate?.inside && this.hovering;
        this.phase = 'pressed';
        this.candidate = null;
        if (eligible && now - this.lastActivation >= interactionConfig.minActivationIntervalMs) {
          this.count += 1;
          this.lastActivation = now;
          this.flashUntil = now + interactionConfig.feedbackMs;
        }
      } else if (this.phase !== 'ready') this.candidate = null;
    } else this.candidate = null;

    this.message = this.phase === 'unarmed' ? 'Abre pulgar e índice para preparar la pulsación.'
      : this.phase === 'pressed' ? 'Pinch cerrado. Separa los dedos antes de otra pulsación.'
      : this.hovering ? 'Sobre el objetivo: junta pulgar e índice para activar.'
      : 'Listo: lleva el cursor al objetivo manteniendo los dedos abiertos.';
    this.publish(now);
  }
}
