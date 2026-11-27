import { virtualDrumConfig } from './virtual-config';

export interface VirtualDrumAudioState { ready: boolean; busy: boolean; enabled: boolean; message: string }
export interface DrumHit { piece: string; velocity: number; hand?: number; finger?: string; timestamp?: number }

type DrumVoice = { source: AudioBufferSourceNode | null; gain: GainNode; started: number; playing: boolean };

/**
 * Síntesis percusiva para batería: ruido filtrado + osciladores con envolvente.
 * A diferencia del piano (voces sostenidas), cada golpe crea una voz transitoria
 * que decae naturalmente. No hay voz compartida: si se golpea dos veces rápido,
 * ambas suenan (polyphony limitada a maxVoices).
 */
export class VirtualDrumAudio {
  private context: AudioContext | null = null;
  private voices: DrumVoice[] = [];
  private noiseBuffer: AudioBuffer | null = null;
  private generation = 0;
  private busy = false;
  private volume = .18;
  private readonly maxVoices = 16;

  constructor(
    private readonly onChange: (state: VirtualDrumAudioState) => void,
    private readonly createContext: () => AudioContext = () => new AudioContext(),
  ) {}

  private publish(message: string): void {
    this.onChange({
      ready: this.context?.state === 'running' && !this.busy,
      enabled: !!this.context,
      busy: this.busy,
      message,
    });
  }

  private createNoise(context: AudioContext): AudioBuffer {
    const length = context.sampleRate * 1.5; // 1.5s de ruido blanco
    const buffer = context.createBuffer(1, length, context.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  async enable(): Promise<void> {
    if (this.busy) return;
    const operation = ++this.generation;
    this.busy = true;
    this.publish('Activando audio de batería…');
    try {
      const context = this.context ?? this.createContext();
      this.context = context;
      await context.resume();
      if (operation !== this.generation) return;
      if (context.state !== 'running') throw new Error(`Estado de audio: ${context.state}`);
      if (!this.noiseBuffer) this.noiseBuffer = this.createNoise(context);
      this.busy = false;
      this.publish('Audio de batería listo: golpea los parches y platos.');
    } catch (error) {
      if (operation !== this.generation) return;
      const closing = this.generation + 1;
      await this.disable();
      if (closing === this.generation) this.publish(`Error de audio: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async disable(): Promise<void> {
    const operation = ++this.generation;
    this.silence();
    const context = this.context;
    this.context = null;
    this.busy = false;
    for (const voice of this.voices) {
      if (voice.source) { try { voice.source.stop(); } catch { /* ya parado */ } }
      voice.gain.disconnect();
    }
    this.voices = [];
    if (context) {
      context.onstatechange = null;
      try { await context.close(); }
      catch (error) {
        if (operation === this.generation) this.publish(`No se pudo cerrar audio: ${error instanceof Error ? error.message : String(error)}`);
        return;
      }
    }
    if (operation === this.generation) this.publish('Audio de batería desactivado.');
  }

  /**
   * Dispara golpes percusivos. Cada golpe es transitorio: no se sostiene.
   * Limita voces concurrentes a maxVoices.
   */
  sync(hits: DrumHit[]): void {
    const context = this.context;
    if (!context || context.state !== 'running' || this.busy) return;
    for (const hit of hits) {
      if (!hit || !hit.piece) continue;
      this.strike(context, hit.piece, hit.velocity ?? .8);
    }
  }

  private strike(context: AudioContext, piece: string, velocity: number): void {
    // Evitar exceso de voces: liberar las más antiguas si superamos el límite.
    if (this.voices.length >= this.maxVoices) {
      const oldest = this.voices.shift();
      if (oldest?.source) { try { oldest.source.stop(); } catch { /* ya parado */ } }
      oldest?.gain.disconnect();
    }
    const gain = context.createGain();
    gain.connect(context.destination);
    const now = context.currentTime;
    const level = this.volume * Math.min(1.2, Math.max(.3, velocity));

    const voice: DrumVoice = { source: null, gain, started: now, playing: true };
    this.voices.push(voice);

    switch (piece) {
      case 'kick': this.synthKick(context, gain, now, level); break;
      case 'snare': this.synthSnare(context, gain, now, level); break;
      case 'tom1': this.synthTom(context, gain, now, level, 140); break;
      case 'tom2': this.synthTom(context, gain, now, level, 110); break;
      case 'floortom': this.synthTom(context, gain, now, level, 80); break;
      case 'hihat': this.synthHiHat(context, gain, now, level); break;
      case 'crash': this.synthCrash(context, gain, now, level); break;
      case 'ride': this.synthRide(context, gain, now, level); break;
      default: this.synthNoise(context, gain, now, level, 1000, .2); break;
    }
  }

  /** Bombo: sine 150→60Hz, ataque fuerte, decaimiento rápido */
  private synthKick(context: AudioContext, gain: GainNode, now: number, level: number): void {
    const osc = context.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(150, now);
    osc.frequency.exponentialRampToValueAtTime(60, now + .03);
    osc.connect(gain);
    osc.start(now);
    osc.stop(now + .25);
    gain.gain.setValueAtTime(level, now);
    gain.gain.exponentialRampToValueAtTime(.001, now + .22);
    // Click de ataque: ruido corto
    this.synthNoise(context, gain, now, level * .6, 1500, .05);
  }

  /** Caja: ruido banda + tono 180Hz, attack 1ms, decay 150ms */
  private synthSnare(context: AudioContext, gain: GainNode, now: number, level: number): void {
    const osc = context.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(180, now);
    osc.frequency.exponentialRampToValueAtTime(140, now + .1);
    osc.connect(gain);
    osc.start(now);
    osc.stop(now + .2);
    this.synthNoise(context, gain, now, level, 2500, .15, true);
    gain.gain.setValueAtTime(level, now);
    gain.gain.exponentialRampToValueAtTime(.001, now + .18);
  }

  /** Tom: sine con pitch drop, decay según tamaño */
  private synthTom(context: AudioContext, gain: GainNode, now: number, level: number, freq: number): void {
    const osc = context.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq * 1.3, now);
    osc.frequency.exponentialRampToValueAtTime(freq, now + .08);
    osc.connect(gain);
    osc.start(now);
    osc.stop(now + .5);
    this.synthNoise(context, gain, now, level * .4, 800, .08);
    gain.gain.setValueAtTime(level, now);
    gain.gain.exponentialRampToValueAtTime(.001, now + .4);
  }

  /** Hi-hat: ruido alto-pasado, muy corto (cerrado) */
  private synthHiHat(context: AudioContext, gain: GainNode, now: number, level: number): void {
    this.synthNoise(context, gain, now, level, 9000, .05, false, true);
    gain.gain.setValueAtTime(level, now);
    gain.gain.exponentialRampToValueAtTime(.001, now + .06);
  }

  /** Crash: ruido banda ancha + múltiples resonancias, decay largo */
  private synthCrash(context: AudioContext, gain: GainNode, now: number, level: number): void {
    this.synthNoise(context, gain, now, level, 4000, 1.5, false, true);
    for (const freq of [1200, 2400, 3600]) {
      const osc = context.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      const pingGain = context.createGain();
      pingGain.gain.setValueAtTime(level * .2, now);
      pingGain.gain.exponentialRampToValueAtTime(.001, now + 1.2);
      osc.connect(pingGain).connect(gain);
      osc.start(now);
      osc.stop(now + 1.3);
    }
    gain.gain.setValueAtTime(level, now);
    gain.gain.exponentialRampToValueAtTime(.001, now + 1.5);
  }

  /** Ride: ping 2-3kHz + ruido, decay medio */
  private synthRide(context: AudioContext, gain: GainNode, now: number, level: number): void {
    this.synthNoise(context, gain, now, level * .7, 3000, .8, false, true);
    const osc = context.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(2200, now);
    const pingGain = context.createGain();
    pingGain.gain.setValueAtTime(level * .4, now);
    pingGain.gain.exponentialRampToValueAtTime(.001, now + .8);
    osc.connect(pingGain).connect(gain);
    osc.start(now);
    osc.stop(now + .9);
    gain.gain.setValueAtTime(level, now);
    gain.gain.exponentialRampToValueAtTime(.001, now + .8);
  }

  /** Ruido filtrado genérico con banda pasante o alta. */
  private synthNoise(
    context: AudioContext, gain: GainNode, now: number, level: number,
    freq: number, duration: number, bandpass = false, highpass = false,
  ): void {
    if (!this.noiseBuffer) return;
    const source = context.createBufferSource();
    source.buffer = this.noiseBuffer;
    const filter = context.createBiquadFilter();
    filter.type = bandpass ? 'bandpass' : highpass ? 'highpass' : 'lowpass';
    filter.frequency.setValueAtTime(freq, now);
    filter.Q.setValueAtTime(bandpass ? 2 : .7, now);
    const filterGain = context.createGain();
    filterGain.gain.setValueAtTime(level * .8, now);
    filterGain.gain.exponentialRampToValueAtTime(.001, now + duration);
    source.connect(filter).connect(filterGain).connect(gain);
    source.start(now);
    source.stop(now + duration);
  }

  silence(): void {
    const now = this.context?.currentTime ?? 0;
    for (const voice of this.voices) {
      if (voice.source) { try { voice.source.stop(now); } catch { /* ya parado */ } }
      voice.gain.gain.cancelScheduledValues(now);
      voice.gain.gain.setValueAtTime(0, now);
    }
    this.voices = [];
  }

  setVolume(value: number): void {
    if (Number.isFinite(value)) this.volume = Math.max(0, Math.min(.3, value));
  }
}
