import { FingerPianoController, pianoFingers } from './finger-piano';
import type { FingerPianoState } from './finger-piano';
import type { HandPoint } from './hands';
import type { PianoPoint, PianoRow } from './piano-layout';
import { miniPianoConfig, multiHandConfig } from './config';

export interface PianoFingerState extends FingerPianoState { id: string; label: string }
export interface MultiPianoState {
  enabled: boolean; available: boolean; fingers: PianoFingerState[];
  count: number; counts: number[]; message: string;
}
type Slot = { wrist: PianoPoint | null; controllers: FingerPianoController[]; states: PianoFingerState[] };
const distance = (a: PianoPoint, b: PianoPoint) => Math.hypot(a.x - b.x, a.y - b.y);

// No confiar en el orden de resultados del detector: se asocian las muñecas
// entre fotogramas. Ante cruce/ambigüedad se libera todo y se exige rearmar.
export class MultiHandPianoController {
  private enabled = true;
  private available = false;
  private count = 0;
  private counts = miniPianoConfig.keys.map(() => 0);
  private slots: Slot[];
  private lastTime = -Infinity;
  private message = 'Muestra ambas manos y eleva los dedos antes de tocar.';
  constructor(private readonly onChange: (state: MultiPianoState) => void) {
    this.slots = [this.createSlot(0), this.createSlot(1)];
  }
  private createSlot(index: number): Slot {
    const slot: Slot = { wrist: null, controllers: [], states: [] };
    slot.controllers = pianoFingers.map((finger, f) => new FingerPianoController((state) => {
      const previous = slot.states[f];
      const delta = Math.max(0, state.count - (previous?.count ?? 0));
      this.count += delta;
      state.counts.forEach((value, key) => { this.counts[key] += Math.max(0, value - (previous?.counts[key] ?? 0)); });
      slot.states[f] = { ...state, id: `${index}:${finger.id}`, label: `Mano ${index + 1} · ${finger.label}` };
    }, finger.id));
    slot.controllers.forEach((controller) => { controller.setEnabled(this.enabled); controller.setAvailable(this.available); });
    return slot;
  }
  private publish(): void {
    this.onChange({ enabled: this.enabled, available: this.available,
      fingers: this.slots.flatMap((slot) => slot.states), count: this.count, counts: [...this.counts], message: this.message });
  }
  resetTracking(message = 'Eleva los dedos para volver a preparar las pulsaciones.'): void {
    this.slots.forEach((slot) => { slot.wrist = null; slot.controllers.forEach((controller) => controller.resetTracking()); });
    this.lastTime = -Infinity; this.message = message; this.publish();
  }
  setAvailable(value: boolean): void {
    if (value === this.available) return;
    this.available = value;
    this.slots.forEach((slot) => slot.controllers.forEach((controller) => controller.setAvailable(value)));
    this.resetTracking(value ? 'Eleva los dedos; detección disponible.' : 'Pausado o sin referencia: todas las notas liberadas.');
  }
  setEnabled(value: boolean): void {
    this.enabled = value;
    this.slots.forEach((slot) => slot.controllers.forEach((controller) => controller.setEnabled(value)));
    this.resetTracking();
  }
  resetCount(): void {
    this.slots.forEach((slot) => slot.controllers.forEach((controller) => controller.resetCount()));
    this.count = 0; this.counts.fill(0); this.resetTracking('Contadores reiniciados. Eleva los dedos.');
  }
  calibrate(now = performance.now()): void {
    this.slots.filter((slot) => slot.wrist).forEach((slot) => slot.controllers.forEach((controller) => controller.calibrate(now)));
    this.message = 'Calibración por dedo: consulta los resultados individuales. Solo se aceptan muestras estables.';
    this.publish();
  }
  update(hands: HandPoint[][], width: number, height: number, now: number,
    project: ((point: PianoPoint) => PianoPoint | null) | undefined, row: PianoRow): void {
    if (!this.available || !this.enabled) return;
    if (!Number.isFinite(now)) { this.resetTracking(); return; }
    if (now <= this.lastTime) return;
    if (now - this.lastTime > miniPianoConfig.maxFrameGapMs) this.resetTracking();
    this.lastTime = now;
    const valid = hands.slice(0, 2).filter((hand) => hand.length === 21 && hand.every((p) => [p.x, p.y, p.z].every(Number.isFinite)));
    if (valid.length === 2 && distance(valid[0][0], valid[1][0]) < multiHandConfig.closeWrists) {
      this.resetTracking('Muñecas demasiado próximas: separa las manos y eleva los dedos.'); return;
    }
    const active = this.slots.map((slot, index) => ({ slot, index })).filter(({ slot }) => slot.wrist);
    // Enumerar las dos correspondencias posibles permite conservar identidad
    // aunque MediaPipe cambie el orden. Descartar las que saltan demasiado.
    const assignments: { pairs: [number, number][]; cost: number }[] = [];
    const visit = (n: number, used: Set<number>, pairs: [number, number][], cost: number) => {
      if (n === active.length) { assignments.push({ pairs, cost }); return; }
      visit(n + 1, used, pairs, cost + multiHandConfig.maxWristJump);
      valid.forEach((hand, h) => {
        if (used.has(h)) return;
        const d = distance(active[n].slot.wrist!, hand[0]);
        if (d > multiHandConfig.maxWristJump) return;
        visit(n + 1, new Set([...used, h]), [...pairs, [active[n].index, h]], cost + d);
      });
    };
    visit(0, new Set(), [], 0);
    assignments.sort((a, b) => a.cost - b.cost);
    if (assignments.length > 1 && assignments[1].cost - assignments[0].cost < multiHandConfig.ambiguityMargin) {
      this.resetTracking('Asociación de manos ambigua: notas liberadas. Separa y eleva los dedos.'); return;
    }
    const pairs = assignments[0].pairs;
    const matchedSlots = new Set(pairs.map(([s]) => s)), usedHands = new Set(pairs.map(([, h]) => h));
    this.slots.forEach((slot, s) => {
      if (!matchedSlots.has(s) && slot.wrist) { slot.wrist = null; slot.controllers.forEach((controller) => controller.resetTracking()); }
    });
    valid.forEach((_, h) => {
      if (usedHands.has(h)) return;
      const s = this.slots.findIndex((slot, i) => !slot.wrist && !pairs.some(([index]) => index === i));
      if (s < 0) return;
      // Nueva identidad: no heredar calibración de otra mano que salió de vista.
      this.slots[s] = this.createSlot(s); pairs.push([s, h]);
    });
    for (const [s, h] of pairs) {
      const slot = this.slots[s], hand = valid[h]; slot.wrist = hand[0];
      slot.controllers.forEach((controller, f) => {
        const tip = hand[pianoFingers[f].joints[3]];
        controller.update(hand, width, height, now, project ? project(tip) : undefined, row);
      });
    }
    this.message = valid.length ? `${valid.length} mano(s), cinco dedos por mano. Elevar prepara; bajar/flexionar pulsa. Sin contacto métrico.` : 'Sin manos: notas liberadas.';
    this.publish();
  }
}
