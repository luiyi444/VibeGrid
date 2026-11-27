import { virtualPianoConfig as config } from './virtual-config';

export interface VirtualAudioState { ready: boolean; busy: boolean; enabled: boolean; message: string }
type Voice = { oscillator: OscillatorNode; gain: GainNode; started: number; playing: boolean };
// Una voz por nota, no por dedo: dos dedos en Do comparten voz. Las rampas
// y caducidades se programan en el reloj de audio, aunque inferencia bloquee JS.
export class VirtualPianoAudio {
  private context: AudioContext | null = null;
  private voices: Voice[] = [];
  private held = new Set<number>();
  private generation = 0;
  private busy = false;
  private volume = .18;
  constructor(private readonly onChange: (state: VirtualAudioState) => void,
    private readonly createContext: () => AudioContext = () => new AudioContext()) {}
  private publish(message: string): void {
    this.onChange({ready: this.context?.state === 'running' && this.voices.length === 12 && !this.busy,
      enabled: !!this.context, busy: this.busy, message});
  }
  async enable(): Promise<void> {
    if (this.busy) return;
    const operation = ++this.generation; this.busy = true; this.publish('Activando audio…');
    try {
      const context = this.context ?? this.createContext(); this.context = context;
      // Llamada sin await previo, directamente desde el toque del usuario.
      await context.resume();
      if (operation !== this.generation) return;
      if (context.state !== 'running') throw new Error(`Estado de audio: ${context.state}`);
      if (!this.voices.length) for (let key = 0; key < 12; key++) {
        const gain = context.createGain(), oscillator = context.createOscillator();
        gain.gain.setValueAtTime(0,context.currentTime); gain.connect(context.destination);
        oscillator.type = 'triangle'; oscillator.frequency.setValueAtTime(440 * 2 ** ((60+key-69)/12),context.currentTime);
        oscillator.connect(gain); oscillator.start(); this.voices.push({oscillator,gain,started:0,playing:false});
      }
      context.onstatechange = () => {
        if (this.context !== context) return;
        if (context.state !== 'running') this.silence();
        this.publish(context.state === 'running' ? 'Audio listo. Extiende y vuelve a flexionar.' : 'Audio interrumpido. Pulsa Activar audio otra vez.');
      };
      this.busy = false; this.publish('Audio listo: sonido sintetizado, no muestras de piano acústico.');
    } catch (error) {
      if (operation !== this.generation) return;
      const closing = this.generation + 1;
      await this.disable();
      if (closing === this.generation) this.publish(`Error de audio: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  sync(notes: number[]): void {
    const context = this.context;
    if (!context || context.state !== 'running' || this.busy) return;
    const desired = new Set(notes.filter((key) => Number.isInteger(key) && key >= 0 && key < 12));
    this.voices.forEach((voice,key) => {
      if (!desired.has(key)) { if (voice.playing) this.release(voice); return; }
      const now = context.currentTime;
      if (!this.held.has(key)) { voice.started = now; voice.playing = true; }
      // No reiniciar automáticamente una tecla que agotó su duración máxima.
      if (!voice.playing) return;
      const deadline = Math.min(now + config.leaseSeconds, voice.started + config.maxHoldSeconds);
      if (deadline <= now) { this.release(voice); return; }
      const gain = voice.gain.gain, level = this.volume / 6;
      gain.cancelScheduledValues(now); gain.setValueAtTime(Math.max(0,gain.value),now);
      gain.linearRampToValueAtTime(level,Math.min(deadline,now+.012));
      gain.linearRampToValueAtTime(level*.65,Math.min(deadline,now+.16));
      gain.setValueAtTime(level*.65,deadline); gain.linearRampToValueAtTime(0,deadline+config.releaseSeconds);
    });
    this.held = desired;
  }
  private release(voice: Voice): void {
    const context = this.context; if (!context) return;
    const now = context.currentTime, gain = voice.gain.gain;
    gain.cancelScheduledValues(now); gain.setValueAtTime(context.state === 'running' ? Math.max(0,gain.value) : 0,now);
    gain.linearRampToValueAtTime(0,now+config.releaseSeconds); voice.playing = false;
  }
  silence(): void { this.voices.forEach((voice) => this.release(voice)); this.held.clear(); }
  setVolume(value: number): void { if (Number.isFinite(value)) this.volume = Math.max(0,Math.min(.3,value)); }
  async disable(): Promise<void> {
    const operation = ++this.generation; this.silence();
    const context = this.context; this.context = null; this.busy = false;
    for (const voice of this.voices) { voice.oscillator.stop(); voice.oscillator.disconnect(); voice.gain.disconnect(); }
    this.voices = [];
    if (context) {
      context.onstatechange = null;
      try { await context.close(); }
      catch (error) { if (operation === this.generation) this.publish(`No se pudo cerrar audio: ${error instanceof Error ? error.message : String(error)}`); return; }
    }
    if (operation === this.generation) this.publish('Audio desactivado.');
  }
}
