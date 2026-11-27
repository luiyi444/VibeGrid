import { cameraConstraints } from './config';

export interface CameraStatus {
  message: string;
  busy: boolean;
  active: boolean;
  detail: string;
}

function describeCameraError(error: unknown): string {
  const name = error instanceof Error ? error.name : 'Error desconocido';
  const messages: Record<string, string> = {
    NotAllowedError: 'Permiso denegado o cámara bloqueada. Revisa los permisos de Safari para esta página.',
    NotFoundError: 'No se encontró una cámara disponible.',
    NotReadableError: 'No se pudo abrir la cámara. Cierra otras aplicaciones que puedan estar usándola.',
    OverconstrainedError: 'La cámara no admite los requisitos solicitados.',
    SecurityError: 'El navegador bloqueó el acceso a la cámara por seguridad.',
    AbortError: 'Se interrumpió el inicio. Puedes intentarlo de nuevo.',
  };
  return `${messages[name] ?? 'No se pudo iniciar el video. Revisa el navegador y vuelve a intentarlo.'} (${name})`;
}

export class CameraController {
  private stream: MediaStream | null = null;
  private pending = false;
  private generation = 0;
  private message = 'Cámara detenida. Pulsa Iniciar cámara.';

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly onChange: (status: CameraStatus) => void,
  ) {}

  private publish(): void {
    const track = this.stream?.getVideoTracks()[0];
    const settings = track?.getSettings();
    this.onChange({
      message: this.message,
      busy: this.pending,
      active: track?.readyState === 'live',
      detail: track
        ? `${track.label || 'Cámara sin nombre'} · orientación informada: ${settings?.facingMode ?? 'no informada'} · ${settings?.width ?? '?'} × ${settings?.height ?? '?'} · fps informados: ${settings?.frameRate ?? '?'}`
        : 'Sin captura activa.',
    });
  }

  private release(): void {
    // stop() libera las pistas; pause() por sí solo no apaga la cámara.
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.video.pause();
    this.video.srcObject = null;
  }

  async start(): Promise<void> {
    if (this.pending || this.stream) return;
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      this.message = 'Cámara no disponible: abre la página por HTTPS en Safari (o localhost en Linux).';
      this.publish();
      return;
    }
    const operation = ++this.generation;
    this.pending = true;
    this.message = 'Solicitando permiso de cámara… Si aparece un diálogo, responde en Safari.';
    this.publish();
    try {
      const stream = await navigator.mediaDevices.getUserMedia(cameraConstraints);
      // El usuario puede detener u ocultar la página mientras resuelve el permiso.
      // Una respuesta tardía jamás debe reactivar la cámara.
      if (operation !== this.generation) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      this.stream = stream;
      stream.getVideoTracks().forEach((track) => {
        track.addEventListener('ended', () => {
          if (this.stream === stream) this.stop('La captura terminó. Puedes iniciar de nuevo.');
        }, { once: true });
      });
      this.video.srcObject = stream;
      this.message = 'Iniciando reproducción de la cámara…';
      this.publish();
      await this.video.play();
      if (operation !== this.generation) return;
      this.message = 'Cámara activa. Comprueba visualmente que es la trasera.';
    } catch (error) {
      if (operation === this.generation) {
        this.release();
        this.message = describeCameraError(error);
      }
    } finally {
      this.pending = false;
      this.publish();
    }
  }

  stop(message = 'Cámara detenida. Captura y dibujo liberados.'): void {
    this.generation += 1;
    this.release();
    this.message = this.pending
      ? `${message} Si hay un diálogo de permiso abierto, debes responderlo para poder reiniciar.`
      : message;
    this.publish();
  }
}
