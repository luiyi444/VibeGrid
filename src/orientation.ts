import { cameraRotation, relativeRotation, validDeviceAngles, frontRotation } from './orientation-math';
import type { DeviceAngles, Rotation } from './orientation-math';
import { virtualConfig } from './virtual-config';

export interface OrientationReading { alpha: number | null; beta: number | null; gamma: number | null; absolute?: boolean }
export interface OrientationEnvironment {
  secure: boolean;
  available: boolean;
  requestPermission: (() => Promise<string>) | null;
  subscribe: (handler: (reading: OrientationReading) => void) => () => void;
  screenAngle: () => number;
  now: () => number;
}
export interface OrientationStatus {
  phase: 'idle' | 'requesting' | 'waiting' | 'tracking' | 'stale' | 'error';
  message: string;
  angles: DeviceAngles | null;
  screenAngle: number;
  samples: number;
  rate: number;
  canRecenter: boolean;
}
export function browserOrientationEnvironment(): OrientationEnvironment {
  // requestPermission existe en Safari, pero no está en todos los typings DOM.
  const constructor = (window as unknown as { DeviceOrientationEvent?: { requestPermission?: () => Promise<string> } }).DeviceOrientationEvent;
  return {
    secure: window.isSecureContext,
    available: !!constructor,
    requestPermission: typeof constructor?.requestPermission === 'function' ? () => constructor.requestPermission!() : null,
    subscribe(handler) {
      window.addEventListener('deviceorientation', handler);
      return () => window.removeEventListener('deviceorientation', handler);
    },
    screenAngle: () => window.screen.orientation?.angle ?? (window as unknown as { orientation?: number }).orientation ?? 0,
    now: () => performance.now(),
  };
}
export class OrientationController {
  private generation = 0;
  private unsubscribe: (() => void) | null = null;
  private reference: Rotation | null = null;
  private current: Rotation | null = null;
  private lastSample = -Infinity;
  private waitingSince = 0;
  private needsRecenter = false;
  private rateStart = 0;
  private rateCount = 0;
  private lastPublish = -Infinity;
  private state: OrientationStatus = { phase: 'idle', message: 'Sensores detenidos. Puedes explorar con la vista manual.', angles: null, screenAngle: 0, samples: 0, rate: 0, canRecenter: false };
  constructor(private readonly env: OrientationEnvironment,
    private readonly onPose: (rotation: Rotation) => void,
    private readonly onChange: (state: OrientationStatus) => void) {}
  private publish(): void {
    this.state.canRecenter = !!this.current && !!this.unsubscribe && this.env.now() - this.lastSample <= virtualConfig.sensorTimeoutMs;
    this.lastPublish = this.env.now();
    this.onChange({ ...this.state, angles: this.state.angles ? { ...this.state.angles } : null });
  }
  async start(): Promise<void> {
    if (this.state.phase === 'requesting' || this.state.phase === 'waiting' || this.state.phase === 'tracking') return;
    this.stop();
    if (!this.env.secure || !this.env.available) {
      this.state.phase = 'error';
      this.state.message = !this.env.secure ? 'Los sensores requieren HTTPS o localhost seguro.' : 'Este navegador no ofrece orientación. Usa vista manual para revisar gráficos; no valida sensores.';
      this.publish(); return;
    }
    const operation = ++this.generation;
    this.state.phase = 'requesting'; this.state.message = 'Solicitando orientación desde tu toque…'; this.publish();
    try {
      // Invocación antes del primer await: conservar activación real de usuario.
      if (this.env.requestPermission && await this.env.requestPermission() !== 'granted') throw new Error('Permiso de orientación denegado. Reintenta desde el botón y revisa permisos del navegador.');
      if (operation !== this.generation) return;
      this.state.phase = 'waiting'; this.state.message = 'Permiso disponible. Esperando datos válidos del teléfono…';
      this.waitingSince = this.rateStart = this.env.now();
      this.unsubscribe = this.env.subscribe((reading) => { if (operation === this.generation) this.read(reading); });
      this.publish();
    } catch (error) {
      if (operation !== this.generation) return;
      this.state.phase = 'error'; this.state.message = error instanceof Error ? error.message : String(error); this.publish();
    }
  }
  private read(reading: OrientationReading): void {
    if (!validDeviceAngles(reading)) return;
    const now = this.env.now(), screenAngle = this.env.screenAngle();
    if (!Number.isFinite(screenAngle)) return;
    if (this.state.samples && screenAngle !== this.state.screenAngle) this.needsRecenter = true;
    if (this.state.samples && now - this.lastSample > virtualConfig.sensorTimeoutMs) this.needsRecenter = true;
    this.current = cameraRotation(reading, screenAngle);
    this.lastSample = now;
    this.state.angles = { alpha: reading.alpha, beta: reading.beta, gamma: reading.gamma };
    this.state.screenAngle = screenAngle; this.state.samples++; this.rateCount++;
    if (now - this.rateStart >= 1000) { this.state.rate = Math.round(this.rateCount * 1000 / (now - this.rateStart)); this.rateStart = now; this.rateCount = 0; }
    const previous = this.state.phase;
    if (this.needsRecenter) {
      this.state.phase = 'stale'; this.state.message = 'Datos disponibles tras pausa o giro de pantalla. Pulsa Recentrar para continuar.';
    } else {
      this.reference ??= this.current;
      this.state.phase = 'tracking'; this.state.message = 'Orientación activa: solo giros. Recentrar establece el frente virtual.';
      this.onPose(relativeRotation(this.reference, this.current));
    }
    if (previous !== this.state.phase || now - this.lastPublish >= 200) this.publish();
  }
  recenter(): boolean {
    if (!this.current || !this.unsubscribe || this.env.now() - this.lastSample > virtualConfig.sensorTimeoutMs) {
      this.state.message = 'No hay una lectura reciente para recentrar. Activa o reintenta orientación.'; this.publish(); return false;
    }
    this.reference = this.current; this.needsRecenter = false;
    this.state.phase = 'tracking'; this.state.message = 'Frente virtual restablecido. Gira y vuelve a esta dirección.';
    this.onPose(frontRotation); this.publish(); return true;
  }
  tick(now = this.env.now()): void {
    if (this.state.phase === 'waiting' && now - this.waitingSince > virtualConfig.initialTimeoutMs) {
      this.state.phase = 'stale'; this.needsRecenter = true;
      this.state.message = 'El navegador no entregó datos válidos. Reintenta orientación; la vista fija no demuestra seguimiento.'; this.publish();
    } else if (this.state.phase === 'tracking' && now - this.lastSample > virtualConfig.sensorTimeoutMs) {
      this.state.phase = 'stale'; this.needsRecenter = true;
      this.state.message = 'Sin lecturas recientes. Vista congelada: al recuperar datos pulsa Recentrar.'; this.publish();
    }
  }
  screenChanged(): void {
    if (!this.unsubscribe) return;
    this.current = null; this.reference = null; this.lastSample = -Infinity;
    this.needsRecenter = true; this.state.phase = 'waiting'; this.waitingSince = this.env.now();
    this.state.message = 'Cambió orientación de pantalla. Espera nueva lectura y pulsa Recentrar.'; this.publish();
  }
  stop(message = 'Sensores detenidos. Vista manual disponible.'): void {
    ++this.generation;
    this.unsubscribe?.(); this.unsubscribe = null;
    this.reference = this.current = null; this.lastSample = -Infinity; this.needsRecenter = false; this.rateCount = 0;
    this.state = { phase: 'idle', message, angles: null, screenAngle: this.env.screenAngle(), samples: 0, rate: 0, canRecenter: false };
    this.publish();
  }
}
