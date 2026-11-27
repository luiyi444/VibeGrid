import { measureFingerFlexion } from './finger-piano';
import { virtualPianoConfig as config } from './virtual-config';
import type { VirtualHandFrame } from './virtual-hand';
import type { HandPoint } from './hands';

export type VirtualFinger = typeof config.fingers[number];
export interface VirtualKeyHit { hand: number; finger: VirtualFinger; key: number | null }
type FingerState = {
  phase: 'unarmed' | 'ready' | 'pressed'; key: number | null; pressed: number | null;
  baseline: number; downDelta: number; upDelta: number; angle: number | null;
  since: number; samples: number; candidate: string; lastRaised: number;
  recent: { time: number; angle: number }[];
};
type Slot = { wrist: HandPoint | null; fingers: FingerState[] };
const freshFinger = (): FingerState => ({ phase: 'unarmed', key: null, pressed: null,
  baseline: 170, downDelta: config.pressedDelta, upDelta: config.raisedDelta, angle: null,
  since: 0, samples: 0, candidate: '', lastRaised: -Infinity, recent: [] });
const freshSlot = (): Slot => ({ wrist: null, fingers: config.fingers.map(freshFinger) });
const distance = (a: HandPoint, b: HandPoint) => Math.hypot(a.x - b.x, a.y - b.y);

// Asociación temporal por muñecas, no identidad anatómica. Ante ambigüedad
// se libera y se exige nueva extensión para no transferir notas entre manos.
export class VirtualPianoController {
  private slots: Slot[] = [freshSlot(), freshSlot()];
  private lastTime = -Infinity;
  message = 'Extiende los dedos para prepararlos.';
  reset(): void { this.slots = [freshSlot(), freshSlot()]; this.lastTime = -Infinity; }
  release(): void {
    for (const slot of this.slots) for (const finger of slot.fingers) {
      finger.phase = 'unarmed'; finger.pressed = finger.key = null; finger.candidate = ''; finger.samples = 0;
    }
  }
  get notes(): number[] { return [...new Set(this.slots.flatMap((s) => s.fingers.flatMap((f) => f.pressed === null ? [] : [f.pressed])))]; }
  get diagnostic(): string {
    return this.slots.filter((s) => s.wrist).map((s, i) => `Mano ${i + 1}: ` + s.fingers.map((f, n) =>
      `${config.fingers[n]} ${f.angle?.toFixed(0) ?? '—'}°/${f.phase}`).join(' · ')).join(' | ') || 'Sin manos recientes';
  }
  calibrate(kind: 'raised' | 'down', now: number): string {
    const entries = this.slots.filter((s) => s.wrist).flatMap((s) => s.fingers);
    const values = entries.map((f) => f.recent.filter((v) => now >= v.time && now - v.time <= config.calibrationWindowMs).map((v) => v.angle).sort((a,b) => a-b));
    if (!entries.length || values.some((v) => v.length < config.calibrationSamples || v.at(-1)! - v[0] > config.calibrationSpread))
      return this.message = 'Calibración rechazada: muestra las manos y mantén los tres dedos estables durante el último segundo.';
    const medians = values.map((v) => v[Math.floor(v.length / 2)]);
    if (medians.some((v, i) => kind === 'raised' ? v < 100 : entries[i].baseline - v < 16))
      return this.message = 'Calibración rechazada: extiende más en reposo o flexiona más abajo (mínimo 16° de diferencia).';
    entries.forEach((f, i) => {
      if (kind === 'raised') { f.baseline = medians[i]; f.downDelta = config.pressedDelta; f.upDelta = config.raisedDelta; }
      else { const delta = f.baseline - medians[i]; f.downDelta = delta * .6; f.upDelta = delta * .25; }
    });
    this.release();
    return this.message = `Calibración de ${kind === 'raised' ? 'reposo' : 'flexión'} aceptada para ${entries.length} dedos. Extiéndelos para rearmar.`;
  }
  update(frame: VirtualHandFrame | null, hits: VirtualKeyHit[]): number[] {
    if (!frame) { this.reset(); return []; }
    if (frame.timestamp <= this.lastTime) return this.notes;
    if (frame.timestamp - this.lastTime > 400) this.reset();
    this.lastTime = frame.timestamp;
    const hands = (frame.hands ?? [frame.points]).slice(0, 2);
    if (hands.some((h) => h.length !== 21 || h.some((p) => ![p.x,p.y,p.z].every(Number.isFinite)))) { this.reset(); return []; }
    if (hands.length === 2 && distance(hands[0][0], hands[1][0]) < config.closeWrists) { this.reset(); this.message = 'Separa las muñecas: asociación ambigua, notas liberadas.'; return []; }
    const active = this.slots.map((s,i) => ({s,i})).filter(({s}) => s.wrist);
    const assignments: { pairs: [number,number][]; cost: number }[] = [];
    const visit = (n: number, used: number[], pairs: [number,number][], cost: number): void => {
      if (n === active.length) { assignments.push({pairs,cost}); return; }
      visit(n+1,used,pairs,cost+config.maxWristJump);
      hands.forEach((h,j) => { const d = distance(active[n].s.wrist!,h[0]);
        if (!used.includes(j) && d < config.maxWristJump) visit(n+1,[...used,j],[...pairs,[active[n].i,j]],cost+d);
      });
    };
    visit(0,[],[],0); assignments.sort((a,b) => a.cost-b.cost);
    if (assignments.length > 1 && assignments[1].cost - assignments[0].cost < config.ambiguityMargin) {
      this.reset(); this.message = 'Asociación ambigua; eleva y separa las manos.'; return [];
    }
    const pairs = assignments[0].pairs;
    this.slots.forEach((_,i) => { if (!pairs.some(([s]) => s === i)) this.slots[i] = freshSlot(); });
    hands.forEach((_,h) => { if (!pairs.some(([,j]) => h === j)) {
      const slot = this.slots.findIndex((_,i) => !pairs.some(([s]) => s === i));
      if (slot >= 0) pairs.push([slot,h]);
    }});
    for (const [s,h] of pairs) {
      const slot = this.slots[s]; slot.wrist = {...hands[h][0]};
      slot.fingers.forEach((f,i) => {
        const measure = measureFingerFlexion(hands[h],frame.width,frame.height,config.fingers[i]);
        if (!measure) { slot.fingers[i] = freshFinger(); return; }
        f.angle = measure.angle;
        f.recent = [...f.recent.filter((v) => frame.timestamp-v.time <= config.calibrationWindowMs),{time:frame.timestamp,angle:f.angle}];
        const delta = f.baseline - f.angle;
        const rawKey = hits.find((v) => v.hand === h && v.finger === config.fingers[i])?.key;
        const key = Number.isInteger(rawKey) && rawKey! >= 0 && rawKey! < 12 ? rawKey! : null;
        if (delta <= f.upDelta && f.phase !== 'pressed') { f.key = key; f.lastRaised = frame.timestamp; }
        // Histeresis: umbrales distintos al bajar/levantar. Conservar la tecla
        // apuntada arriba evita que encoger el dedo deslice la nota pulsada.
        const kind = delta <= f.upDelta ? 'up' : delta >= f.downDelta ? 'down' : '';
        if (!kind) { f.candidate = ''; f.samples = 0; return; }
        const candidate = `${kind}:${kind === 'up' ? key : f.key}`;
        if (candidate !== f.candidate) { f.candidate = candidate; f.since = frame.timestamp; f.samples = 1; }
        else f.samples++;
        if (f.samples < config.minSamples || frame.timestamp-f.since < config.confirmationMs) return;
        if (kind === 'up') { f.phase = 'ready'; f.pressed = null; f.key = key; }
        else if (f.phase === 'ready' && f.key !== null && frame.timestamp-f.lastRaised <= config.keyGraceMs) { f.pressed = f.key; f.phase = 'pressed'; }
      });
    }
    this.message = 'Extender prepara y libera; flexionar pulsa la última tecla apuntada. Pulgar y meñique aún no activos.';
    return this.notes;
  }
}
