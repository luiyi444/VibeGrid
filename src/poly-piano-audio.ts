import { PianoAudio } from './piano-audio';
import type { PianoAudioState } from './piano-audio';
import type { PianoFingerState } from './multi-hand-piano';
import { miniPianoConfig, pianoConfig } from './config';

export interface PolyAudioState { ready: boolean; busy: boolean; enabled: boolean; notes: number[]; message: string }
// Una voz por tecla y un único AudioContext. Varios dedos en una misma tecla
// comparten voz: levantar uno no silencia al otro. Ganancia total acotada.
export class PolyPianoAudio {
  private context: AudioContext | null = null;
  private voices: PianoAudio[] = [];
  private states: (PianoAudioState | undefined)[] = [];
  private held = new Set<number>();
  private busy = false;
  private generation = 0;
  private volume = pianoConfig.defaultVolume;
  private message = 'Activa audio mediante un toque.';
  constructor(private readonly onChange: (state: PolyAudioState) => void,
    private readonly createContext: () => AudioContext = () => new AudioContext()) {}
  private publish(): void {
    this.onChange({ ready: this.context?.state === 'running' && !this.busy && this.voices.length === miniPianoConfig.keys.length && this.states.every((state) => state?.ready),
      busy: this.busy, enabled: !!this.context, notes: this.states.flatMap((state, i) => state?.playing ? [i] : []), message: this.message });
  }
  async enable(): Promise<void> {
    if (this.busy) return;
    const generation = ++this.generation;
    this.busy = true; this.message = 'Habilitando cinco voces locales…'; this.publish();
    try {
      const context = this.context ?? this.createContext(); this.context = context;
      if (!this.voices.length) {
        this.voices = miniPianoConfig.keys.map((_, key) => new PianoAudio((state) => {
          if (this.context !== context) return;
          this.states[key] = state; this.publish();
        }, () => context, false));
      }
      for (const voice of this.voices) {
        await voice.enable();
        if (generation !== this.generation) return;
        voice.setVolume(this.volume / miniPianoConfig.keys.length);
      }
      if (context.state !== 'running' || !this.states.every((state) => state?.ready)) throw new Error('Audio no disponible; vuelve a activar.');
      context.onstatechange = () => {
        if (this.context !== context) return;
        if (context.state !== 'running') this.silence('Audio interrumpido. Actívalo de nuevo y eleva los dedos.');
        this.publish();
      };
      this.message = 'Audio listo: hasta cinco notas simultáneas. Eleva y baja cada dedo.';
    } catch (error) {
      if (generation === this.generation) {
        await this.disable();
        this.message = `No se pudo habilitar audio: ${error instanceof Error ? error.message : String(error)}`;
      }
    } finally {
      if (generation === this.generation || !this.context) { this.busy = false; this.publish(); }
    }
  }
  sync(fingers: PianoFingerState[]): void {
    const desired = new Set(fingers.filter((finger) => finger.enabled && finger.available && finger.pressedKey !== null).map((finger) => finger.pressedKey!));
    this.voices.forEach((voice, key) => {
      if (!desired.has(key)) voice.releaseGesture();
      else if (!this.held.has(key)) voice.noteOn('gesture', key);
      else voice.holdGesture();
    });
    this.held = desired;
  }
  test(): void { this.voices[0]?.noteOn('test', 0); }
  silence(message = 'Notas detenidas.'): void {
    // Conservar held evita reiniciar una tecla sostenida tras una interrupción.
    // Solo una liberación seguida de nueva pulsación permite otro ataque.
    this.voices.forEach((voice) => voice.silence()); this.message = message; this.publish();
  }
  setVolume(value: number): void {
    if (!Number.isFinite(value)) return;
    this.volume = Math.max(0, Math.min(pianoConfig.maxVolume, value));
    this.voices.forEach((voice) => voice.setVolume(this.volume / miniPianoConfig.keys.length));
  }
  async disable(): Promise<void> {
    const operation = ++this.generation;
    const context = this.context; this.context = null;
    this.silence('Audio desactivado.');
    const voices = this.voices; this.voices = []; this.states = []; this.busy = false;
    await Promise.all(voices.map((voice) => voice.disable()));
    if (context && context.state !== 'closed') {
      context.onstatechange = null;
      try { await context.close(); }
      catch (error) { if (operation === this.generation) this.message = `No se pudo cerrar audio: ${error instanceof Error ? error.message : String(error)}`; }
    }
    if (operation === this.generation) { this.states = []; this.publish(); }
  }
}
