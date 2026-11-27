import { pianoConfig, miniPianoConfig } from './config';

export interface PianoAudioState {
  enabled: boolean;
  ready: boolean;
  busy: boolean;
  playing: boolean;
  noteIndex: number | null;
  volume: number;
  message: string;
}

// Una nota sintetizada con Web Audio, sin archivos de sonido ni micrófono.
export class PianoAudio {
  private context: AudioContext | null = null;
  private oscillator: OscillatorNode | null = null;
  private gain: GainNode | null = null;
  private busy = false;
  private generation = 0;
  private playing = false;
  private noteIndex = 0;
  private source: 'gesture' | 'test' | null = null;
  private startedAt = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private volume = pianoConfig.defaultVolume;
  private message = 'Audio desactivado. Pulsa Activar audio para habilitarlo.';

  constructor(
    private readonly onChange: (state: PianoAudioState) => void,
    private readonly createContext: () => AudioContext = () => new AudioContext(),
    private readonly ownsContext = true,
  ) {}
  private publish(): void {
    this.onChange({ enabled: this.context !== null, ready: this.context?.state === 'running' && !!this.oscillator && !this.busy,
      busy: this.busy, playing: this.playing, noteIndex: this.playing ? this.noteIndex : null, volume: this.volume, message: this.message });
  }
  private clearTimer(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }
  async enable(): Promise<void> {
    if (this.busy) return;
    const operation = ++this.generation;
    this.busy = true;
    this.message = 'Habilitando audio desde tu toque…';
    this.publish();
    try {
      const context = this.context ?? this.createContext();
      this.context = context;
      context.onstatechange = () => {
        if (this.context !== context) return;
        if (context.state !== 'running') {
          this.silence('Audio interrumpido. Pulsa Activar audio para reanudar.');
        } else this.publish();
      };
      // Debe llamarse desde un clic real, no desde una detección de cámara.
      await context.resume();
      if (operation !== this.generation) return;
      if (context.state !== 'running') throw new Error(`El navegador dejó el audio en estado ${context.state}`);
      if (!this.oscillator) {
        this.gain = context.createGain();
        this.gain.gain.setValueAtTime(0, context.currentTime);
        this.gain.connect(context.destination);
        this.oscillator = context.createOscillator();
        this.oscillator.type = 'sine';
        this.oscillator.frequency.setValueAtTime(pianoConfig.frequencyHz, context.currentTime);
        this.oscillator.connect(this.gain);
        this.oscillator.start();
      }
      this.message = 'Audio listo. Eleva el índice, selecciona una tecla y flexiónalo para tocar.';
    } catch (error) {
      if (operation === this.generation) {
        await this.disable();
        this.message = `No se pudo habilitar audio: ${error instanceof Error ? error.message : String(error)}`;
      }
    } finally {
      this.busy = false;
      this.publish();
    }
  }
  private envelope(): void {
    const context = this.context;
    const gain = this.gain?.gain;
    if (!context || !gain || !this.playing) return;
    const now = context.currentTime;
    const deadline = this.source === 'test' ? this.startedAt + pianoConfig.gestureLeaseMs / 1000
      : Math.min(this.startedAt + pianoConfig.maxHoldMs / 1000, now + pianoConfig.gestureLeaseMs / 1000);
    if (deadline <= now) { this.silence('Nota liberada por límite de duración. Extiende y vuelve a flexionar el índice para tocar.'); return; }
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(Math.max(0, gain.value), now);
    gain.linearRampToValueAtTime(this.volume, Math.min(deadline, now + pianoConfig.attackSeconds));
    gain.setValueAtTime(this.volume, deadline);
    gain.linearRampToValueAtTime(0, deadline + pianoConfig.releaseSeconds);
    this.clearTimer();
    // El silencio queda programado en el reloj de audio aunque el hilo de
    // inferencia se bloquee. El temporizador solo actualiza estado/interfaz.
    this.timer = setTimeout(() => this.silence('Nota liberada. Extiende el índice antes de repetir.'), (deadline - now) * 1000 + pianoConfig.releaseSeconds * 1000);
  }
  noteOn(source: 'gesture' | 'test' = 'gesture', noteIndex = 0): void {
    if (this.busy || this.context?.state !== 'running' || !this.oscillator || this.playing) return;
    if (!Number.isInteger(noteIndex) || !miniPianoConfig.keys[noteIndex]) return;
    this.noteIndex = noteIndex;
    this.oscillator.frequency.setValueAtTime(miniPianoConfig.keys[noteIndex].frequencyHz, this.context.currentTime);
    this.source = source;
    this.playing = true;
    this.startedAt = this.context.currentTime;
    this.message = `Sonando ${miniPianoConfig.keys[this.noteIndex].label} (${source === 'test' ? 'prueba táctil' : 'flexión del índice'}).`;
    this.envelope();
    this.publish();
  }
  holdGesture(): void { if (this.playing && this.source === 'gesture') this.envelope(); }
  releaseGesture(): void { if (this.source === 'gesture') this.silence('Nota liberada. Lista para otra pulsación.'); }
  silence(message = 'Nota detenida.'): void {
    this.clearTimer();
    if (this.context && this.gain) {
      const now = this.context.currentTime;
      this.gain.gain.cancelScheduledValues(now);
      if (this.context.state !== 'running') this.gain.gain.setValueAtTime(0, now);
      else {
        this.gain.gain.setValueAtTime(Math.max(0, this.gain.gain.value), now);
        this.gain.gain.linearRampToValueAtTime(0, now + pianoConfig.releaseSeconds);
      }
    }
    this.playing = false;
    this.source = null;
    this.message = message;
    this.publish();
  }
  setVolume(value: number): void {
    if (!Number.isFinite(value)) return;
    this.volume = Math.min(pianoConfig.maxVolume, Math.max(0, value));
    if (this.playing) this.envelope();
    this.publish();
  }
  async disable(): Promise<void> {
    const operation = ++this.generation;
    this.silence('Audio desactivado. Pulsa Activar audio para volver.');
    const context = this.context;
    if (context) context.onstatechange = null;
    this.context = null;
    this.oscillator?.stop();
    this.oscillator?.disconnect();
    this.gain?.disconnect();
    this.oscillator = null;
    this.gain = null;
    this.publish();
    if (this.ownsContext && context && context.state !== 'closed') {
      try { await context.close(); }
      catch (error) {
        if (operation === this.generation) {
          this.message = `Error al cerrar audio: ${error instanceof Error ? error.message : String(error)}`;
          this.publish();
        }
      }
    }
  }
}
