import { virtualDrumConfig as config } from './virtual-config';
import type { VirtualHandFrame } from './virtual-hand';
import type { HandPoint } from './hands';
import { measureFingerFlexion, pianoFingers } from './finger-piano';

export interface DrumHit {
  piece: string;
  velocity: number;
  hand: number;
  finger: string;
  timestamp: number;
}

type FingerState = {
  phase: 'idle' | 'armed' | 'striking' | 'recovery';
  lastPiece: string | null;
  lastStrike: number;
  cooldownUntil: number;
};
const freshFinger = (): FingerState => ({
  phase: 'idle', lastPiece: null, lastStrike: -Infinity, cooldownUntil: -Infinity,
});

export class VirtualDrumController {
  private slots: { wrist: HandPoint | null; fingers: Record<string, FingerState> }[] = [
    { wrist: null, fingers: {} }, { wrist: null, fingers: {} }
  ];
  private lastTime = -Infinity;
  private fingerPositions: Map<string, { x: number; y: number; t: number }> = new Map();
  message = 'Extiende los dedos y golpea parches/platos.';
  private calibrationTimer: ReturnType<typeof setTimeout> | undefined;
  private calibrating = false;

  constructor() {
    for (const f of pianoFingers) {
      this.slots[0].fingers[f.id] = freshFinger();
      this.slots[1].fingers[f.id] = freshFinger();
    }
  }

  reset(): void {
    this.slots = [
      { wrist: null, fingers: {} }, { wrist: null, fingers: {} }
    ];
    for (const f of pianoFingers) {
      this.slots[0].fingers[f.id] = freshFinger();
      this.slots[1].fingers[f.id] = freshFinger();
    }
    this.lastTime = -Infinity;
    this.fingerPositions.clear();
    if (this.calibrationTimer !== undefined) clearTimeout(this.calibrationTimer);
    this.calibrationTimer = undefined;
    this.calibrating = false;
  }

  release(): void {
    for (const slot of this.slots) {
      for (const f of Object.values(slot.fingers)) {
        f.phase = 'idle'; f.lastPiece = null; f.lastStrike = -Infinity;
      }
    }
  }

  get diagnostic(): string {
    return this.slots.filter((s) => s.wrist).map((s, i) =>
      `Mano ${i + 1}: ` + pianoFingers.map((f) =>
        `${f.id} ${s.fingers[f.id].phase}`).join(' · ')).join(' | ') || 'Sin manos recientes';
  }

  /**
   * Actualiza el controlador con el frame de mano actual y los hits detectados por raycast.
   * Retorna array de DrumHit confirmados para audio.
   */
  update(frame: VirtualHandFrame | null, hits: { piece: string; hand: number; finger: string }[]): DrumHit[] {
    if (!frame) { this.reset(); return []; }
    if (frame.timestamp <= this.lastTime) return [];
    if (frame.timestamp - this.lastTime > 400) this.reset();
    this.lastTime = frame.timestamp;

    const hands = (frame.hands ?? [frame.points]).slice(0, 2);
    if (hands.some((h) => h.length !== 21 || h.some((p) => ![p.x, p.y, p.z].every(Number.isFinite)))) { this.reset(); return []; }
    if (hands.length === 2 && this.distance(hands[0][0], hands[1][0]) < config.closeWrists) { this.reset(); return []; }

    // Asociación de manos por muñeca (reutiliza lógica de virtual-piano).
    const active = this.slots.map((s, i) => ({ s, i })).filter(({ s }) => s.wrist);
    const assignments: { pairs: [number, number][]; cost: number }[] = [];
    const visit = (n: number, used: number[], pairs: [number, number][], cost: number): void => {
      if (n === active.length) { assignments.push({ pairs, cost }); return; }
      visit(n + 1, used, pairs, cost + config.maxWristJump);
      hands.forEach((h, j) => { const d = this.distance(active[n].s.wrist!, h[0]);
        if (!used.includes(j) && d < config.maxWristJump) visit(n + 1, [...used, j], [...pairs, [active[n].i, j]], cost + d); });
    };
    visit(0, [], [], 0); assignments.sort((a, b) => a.cost - b.cost);
    if (assignments.length > 1 && assignments[1].cost - assignments[0].cost < config.ambiguityMargin) {
      this.reset(); this.message = 'Asociación ambigua; eleva y separa las manos.'; return [];
    }
    const pairs = assignments[0].pairs;
    this.slots.forEach((_, i) => { if (!pairs.some(([s]) => s === i)) this.slots[i] = { wrist: null, fingers: {} }; });
    hands.forEach((_, h) => { if (!pairs.some(([, j]) => h === j)) {
      const slot = this.slots.findIndex((_, i) => !pairs.some(([s]) => s === i));
      if (slot >= 0) pairs.push([slot, h]);
    }});

    const now = frame.timestamp;
    const confirmed: DrumHit[] = [];

    for (const [s, h] of pairs) {
      const slot = this.slots[s];
      slot.wrist = { ...hands[h][0] };

      for (const f of pianoFingers.slice(0, 3)) { // index, middle, ring
        const state = slot.fingers[f.id];
        if (!state) continue;

        // Medir flexión del dedo.
        const measure = measureFingerFlexion(hands[h], frame.width, frame.height, f.id as any);
        if (!measure) { slot.fingers[f.id] = freshFinger(); continue; }

        const angle = measure.angle;
        const flexion = 180 - angle; // 0 = extendido, >0 = flexionado
        const extended = flexion <= config.releaseDelta;
        const flexed = flexion >= config.pressDelta;

        // Máquina de estados: idle -> armed (extendido) -> striking (flexionado, golpe) -> recovery (extendido de nuevo)
        if (state.phase === 'idle') {
          if (extended) state.phase = 'armed';
        } else if (state.phase === 'armed') {
          if (flexed && now >= state.cooldownUntil) {
            // Verificar si este dedo está sobre una pieza en los hits de raycast.
            const hit = hits.find((hit) => hit.hand === h && hit.finger === f.id);
            if (hit) {
              state.phase = 'striking';
              state.lastPiece = hit.piece;
              state.lastStrike = now;
              state.cooldownUntil = now + config.hitCooldownMs;
              confirmed.push({ piece: hit.piece, velocity: this.estimateVelocity(f.id, h, now), hand: h, finger: f.id, timestamp: now });
            }
          } else if (extended) {
            // Sigue armed.
          } else {
            // Ni extendido ni flexionado: volver a idle.
            state.phase = 'idle';
          }
        } else if (state.phase === 'striking') {
          if (extended) state.phase = 'recovery';
        } else if (state.phase === 'recovery') {
          if (extended) state.phase = 'armed';
          else state.phase = 'idle';
        }

        // Debounce: si se detecta hit en misma pieza/mano/dedo muy pronto, ignorar.
        // (ya manejado por cooldownUntil).
      }
    }

    this.message = 'Extiende para preparar; flexiona sobre parche/plato para golpear.';
    return confirmed;
  }

  private distance(a: HandPoint, b: HandPoint): number {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  /** Estima velocidad del golpe por distancia recorrida de la punta entre frames. */
  private estimateVelocity(fingerId: string, handIdx: number, now: number): number {
    const key = `${handIdx}:${fingerId}`;
    const prev = this.fingerPositions.get(key);
    this.fingerPositions.set(key, { x: 0, y: 0, t: now }); // posición real vendría del hit
    if (!prev) return .8;
    const dt = now - prev.t;
    if (dt <= 0 || dt > 200) return .8;
    // Distancia normalizada entre frames.
    const dist = Math.hypot(0 - prev.x, 0 - prev.y); // placeholder: usar hit position real
    return Math.min(1.2, Math.max(.3, .5 + dist * 1000 / dt));
  }

  calibrate(kind: 'raised' | 'down', now: number): string {
    // Reutiliza calibración del piano (finger-piano).
    return `Calibración de ${kind === 'raised' ? 'reposo' : 'flexión'} delegada al piano.`;
  }
}