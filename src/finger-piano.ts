import { miniPianoConfig, interactionConfig } from './config';
import { keyAtPoint, withinStrikeZone } from './piano-layout';
import type { PianoPoint, PianoRow } from './piano-layout';
import type { HandPoint } from './hands';

export interface FingerPianoState {
  enabled: boolean;
  available: boolean;
  phase: 'unarmed' | 'ready' | 'pressed';
  cursor: PianoPoint | null;
  selectedKey: number | null;
  pressedKey: number | null;
  angle: number | null;
  baselineAngle: number;
  calibrated: boolean;
  calibrationMessage: string;
  count: number;
  counts: number[];
  message: string;
}

function degreesFromCosine(value: number): number {
  const cosine = Math.max(-1, Math.min(1, value));
  // acos amplifica ruido numérico cerca de ±1: una postura recta debe
  // conservarse recta después de trasladar/rotar los datos sintéticos.
  if (cosine > 1 - 1e-12) return 0;
  if (cosine < -1 + 1e-12) return 180;
  return Math.acos(cosine) * 180 / Math.PI;
}
function jointAngle(a: number[], b: number[], c: number[]): number | null {
  const u = a.map((value, i) => value - b[i]), v = c.map((value, i) => value - b[i]);
  const length = Math.hypot(...u) * Math.hypot(...v);
  if (length < 1e-8) return null;
  const dot = u.reduce((sum, value, i) => sum + value * v[i], 0) / length;
  return degreesFromCosine(dot);
}
export const pianoFingers = [
  { id: 'thumb', label: 'Pulgar', joints: [1, 2, 3, 4] },
  { id: 'index', label: 'Dedo', joints: [5, 6, 7, 8] },
  { id: 'middle', label: 'Medio', joints: [9, 10, 11, 12] },
  { id: 'ring', label: 'Anular', joints: [13, 14, 15, 16] },
  { id: 'little', label: 'Meñique', joints: [17, 18, 19, 20] },
] as const;
export type PianoFinger = typeof pianoFingers[number]['id'];

export function measureIndexFlexion(hand: HandPoint[], width: number, height: number) {
  return measureFingerFlexion(hand, width, height, 'index');
}
export function measureFingerFlexion(hand: HandPoint[], width: number, height: number, finger: PianoFinger) {
  const definition = pianoFingers.find((item) => item.id === finger)!;
  const [base, first, second, tip] = definition.joints;

  if (hand.length !== 21 || ![width, height].every((value) => Number.isFinite(value) && value > 0)) return null;
  if (hand.some((point) => ![point.x, point.y, point.z].every(Number.isFinite))) return null;
  // z es una estimación relativa de MediaPipe con escala similar a x; solo se
  // usa para ángulos locales del dedo, jamás como distancia a una mesa.
  const points = hand.map(({ x, y, z }) => [x * width, y * height, z * width]);
  const distance = (a: number, b: number) => Math.hypot(...points[a].map((value, i) => value - points[b][i]));
  const palm = Math.max(distance(0, 9), distance(5, 17));
  if (palm < interactionConfig.minPalmFraction * Math.max(width, height)) return null;
  if ([distance(base, first), distance(first, second), distance(second, tip)].some((length) => length < 1e-4 * Math.max(width, height))) return null;
  const pip = jointAngle(points[base], points[first], points[second]);
  const dip = jointAngle(points[first], points[second], points[tip]);
  const cursor = { x: hand[tip].x, y: hand[tip].y };
  if (pip === null || dip === null || cursor.x < 0 || cursor.x > 1 || cursor.y < 0 || cursor.y > 1) return null;
  // El pulgar tiene otro eje de movimiento: usar sus dos articulaciones,
  // sin restar orientación respecto a los otros dedos. Calibrarlo por separado.
  if (finger === 'thumb') return { cursor, angle: pip * .75 + dip * .25 };
  // Incluye bajar el dedo desde su base sin encoger las articulaciones IP:
  // compara falange proximal con eje muñeca->base del dedo medio.
  const lateral = points[17].map((value, i) => value - points[5][i]);
  const lateralLength = Math.hypot(...lateral);
  if (lateralLength < 1e-8) return null;
  const axis = lateral.map((value) => value / lateralLength);
  const withoutLateral = (vector: number[]) => {
    const amount = vector.reduce((sum, value, i) => sum + value * axis[i], 0);
    return vector.map((value, i) => value - amount * axis[i]);
  };
  // Quitar la componente de anchura de palma reduce confundir separación
  // lateral del dedo con bajarlo/flexionarlo.
  const palmAxis = withoutLateral(points[9].map((value, i) => value - points[0][i]));
  const proximal = withoutLateral(points[first].map((value, i) => value - points[base][i]));
  const lengths = Math.hypot(...palmAxis) * Math.hypot(...proximal);
  if (lengths < 1e-8) return null;
  const alignment = degreesFromCosine(palmAxis.reduce((sum, value, i) => sum + value * proximal[i], 0) / lengths);
  // Dedo de extensión combinado, no un ángulo anatómico calibrado.
  return { cursor, angle: Math.max(0, pip * 0.75 + dip * 0.25 - alignment) };
}

export class FingerPianoController {
  private enabled = true;
  private available = false;
  private phase: FingerPianoState['phase'] = 'unarmed';
  private cursor: PianoPoint | null = null;
  private selectedKey: number | null = null;
  private pressedKey: number | null = null;
  private angle: number | null = null;
  private baseline = miniPianoConfig.defaultRaisedAngle;
  private calibrated = false;
  private calibrationMessage = 'Reposo inicial. Puedes calibrar con el dedo elevado y quieto.';
  private count = 0;
  private counts = miniPianoConfig.keys.map(() => 0);
  private lastTime = -Infinity;
  private lastPress = -Infinity;
  private armedKey: number | null = null;
  private armedAt = -Infinity;
  private candidate: { kind: 'up' | 'down'; since: number; samples: number; key: number | null; eligible: boolean } | null = null;
  private recent: { time: number; angle: number }[] = [];
  private angleEMA: number | null = null;
  private readonly EMA_ALPHA = 0.8;
  private pressStartTime = -Infinity;
  private message = 'Inicia la detección y eleva/extiende el dedo.';

  constructor(private readonly onChange: (state: FingerPianoState) => void, private readonly finger: PianoFinger = 'index') {}
  private publish(): void {
    this.onChange({ enabled: this.enabled, available: this.available, phase: this.phase, cursor: this.cursor,
      selectedKey: this.selectedKey, pressedKey: this.pressedKey, angle: this.angle,
      baselineAngle: this.baseline, calibrated: this.calibrated, calibrationMessage: this.calibrationMessage, count: this.count, counts: [...this.counts], message: this.message });
  }
  resetTracking(message = 'Eleva/extiende el dedo antes de pulsar.'): void {
    this.phase = 'unarmed'; this.cursor = null; this.selectedKey = null; this.pressedKey = null; this.angle = null;
    this.lastTime = -Infinity; this.armedKey = null; this.armedAt = -Infinity; this.candidate = null; this.recent = [];
    this.angleEMA = null; this.pressStartTime = -Infinity;
    this.message = !this.enabled ? 'Pulsación con dedo desactivada.' : !this.available ? 'Inicia/reanuda manos y, si usas registro, recupera el marcador.' : message;
    this.publish();
  }
  setAvailable(value: boolean): void { if (this.available !== value) { this.available = value; this.resetTracking(); } }
  setEnabled(value: boolean): void { this.enabled = value; this.resetTracking(); }
  resetCount(): void { this.count = 0; this.counts.fill(0); this.lastPress = -Infinity; this.resetTracking('Contadores reiniciados. Extiende el dedo.'); }
  calibrate(now = performance.now()): void {
    const samples = this.recent.filter((sample) => now - sample.time <= miniPianoConfig.calibrationWindowMs && now >= sample.time).map((sample) => sample.angle).sort((a, b) => a - b);
    if (!this.available || samples.length < miniPianoConfig.calibrationMinSamples || Math.max(...samples) - Math.min(...samples) > miniPianoConfig.calibrationMaxSpreadDegrees) {
      this.calibrationMessage = 'No se cambió el reposo: mantén el dedo elevado y quieto medio segundo con detección válida.'; this.message = this.calibrationMessage; this.publish(); return;
    }
    const baseline = samples[Math.floor(samples.length / 2)];
    if (baseline < 100) { this.calibrationMessage = 'No se cambió el reposo: extiende un poco más el dedo antes de calibrar.'; this.message = this.calibrationMessage; this.publish(); return; }
    this.baseline = baseline; this.calibrated = true;
    this.calibrationMessage = `Reposo calibrado: ${baseline.toFixed(1)}° estimados. No es altura sobre mesa.`;
    this.resetTracking(`Reposo calibrado (${baseline.toFixed(0)}° estimados). Mantén elevado para preparar la pulsación.`);
  }
  private confirm(kind: 'up' | 'down', now: number, selection: PianoPoint, row: PianoRow): boolean {
    if (this.candidate?.kind !== kind) {
      this.candidate = { kind, since: now, samples: 1, key: this.armedKey,
        eligible: this.armedKey !== null && now - this.armedAt <= miniPianoConfig.armedKeyMaxAgeMs && withinStrikeZone(selection, this.armedKey, row) };
    } else {
      this.candidate.samples++;
      if (kind === 'down') this.candidate.eligible = this.candidate.eligible && this.candidate.key !== null && withinStrikeZone(selection, this.candidate.key, row);
    }
    const delay = kind === 'up' ? miniPianoConfig.releaseConfirmationMs : miniPianoConfig.pressConfirmationMs;
    return this.candidate.samples >= miniPianoConfig.confirmationSamples && now - this.candidate.since >= delay;
  }
  update(hand: HandPoint[] | undefined, width: number, height: number, now: number, targetCursor?: PianoPoint | null, row: PianoRow = miniPianoConfig.fixed): void {
    if (!this.enabled || !this.available) return;
    if (!Number.isFinite(now)) { this.resetTracking(); return; }
    if (now <= this.lastTime) return;
    if (now - this.lastTime > miniPianoConfig.maxFrameGapMs) this.resetTracking();
    this.lastTime = now;
    const measurement = hand ? measureFingerFlexion(hand, width, height, this.finger) : null;
    if (!measurement) { this.resetTracking('Sin dedo válido. Muéstralo elevado para volver.'); return; }
    const selection = targetCursor === undefined ? measurement.cursor : targetCursor;
    if (!selection || ![selection.x, selection.y].every(Number.isFinite)) { this.resetTracking('Sin proyección válida del dedo. Recupera referencia y extiéndelo.'); return; }
    this.cursor = measurement.cursor;
    // EMA smoothing to reduce landmark jitter
    const rawAngle = measurement.angle;
    const prevEMA = this.angleEMA ?? rawAngle;
    const smoothedAngle = prevEMA + this.EMA_ALPHA * (rawAngle - prevEMA);
    this.angleEMA = smoothedAngle;
    this.angle = smoothedAngle;
    this.selectedKey = keyAtPoint(selection, row);
    this.recent.push({ time: now, angle: smoothedAngle });
    this.recent = this.recent.filter((sample) => now - sample.time <= miniPianoConfig.calibrationWindowMs).slice(-8);
    const up = smoothedAngle >= this.baseline - miniPianoConfig.releaseDeltaDegrees;
    const down = smoothedAngle <= this.baseline - miniPianoConfig.pressDeltaDegrees;
    if (up) {
      // Liberar al detectar extensión; confirmar antes de permitir otra nota.
      this.pressedKey = null;
      const wasPressed = this.phase === 'pressed';
      if (this.confirm('up', now, selection, row)) {
        this.phase = 'ready'; this.candidate = null;
        // Minimum press duration guard: reject flicker presses
        if (wasPressed && this.pressStartTime !== -Infinity) {
          const pressDuration = now - this.pressStartTime;
          if (pressDuration < miniPianoConfig.minPressIntervalMs) {
            // Flicker: discard press, revert count
            this.count = Math.max(0, this.count - 1);
            if (this.pressedKey !== null) this.counts[this.pressedKey] = Math.max(0, this.counts[this.pressedKey] - 1);
          }
        }
        this.pressStartTime = -Infinity;
      }
      if (this.phase === 'ready') { this.armedKey = this.selectedKey; this.armedAt = now; }
    } else if (down && this.phase === 'ready') {
      if (this.confirm('down', now, selection, row)) {
        const key = this.candidate?.eligible ? this.candidate.key : null;
        this.phase = 'pressed'; this.candidate = null; this.pressedKey = null;
        this.pressStartTime = now;
        if (key !== null && key !== undefined && now - this.lastPress >= miniPianoConfig.minPressIntervalMs) {
          this.pressedKey = key; this.count++; this.counts[key]++; this.lastPress = now;
        }
      }
    } else this.candidate = null;
    if (this.pressedKey !== null && !withinStrikeZone(selection, this.pressedKey, row)) this.pressedKey = null;
    this.message = this.phase === 'unarmed' ? 'Eleva/extiende el dedo para preparar la pulsación; calibra si hace falta.'
      : this.phase === 'pressed' ? 'Dedo flexionado. Extiéndelo antes de tocar otra nota.'
      : this.selectedKey !== null ? `${miniPianoConfig.keys[this.selectedKey].label} seleccionada. Flexiona el dedo para pulsar.`
      : 'Dedo preparado. Apunta a una tecla sin flexionarlo.';
    this.publish();
  }
}
