import { CameraController } from './camera';
import { createViewer } from './viewer';
import { createVisorControls } from './visor-controls';
import { HandController } from './hands';
import { loadHandTask } from './mediapipe-loader';
import { MultiHandPianoController } from './multi-hand-piano';
import { pianoFingers } from './finger-piano';
import { PolyPianoAudio } from './poly-piano-audio';
import { createSurfaceProcessor } from './surface-tracker';
import { createPlaneProcessor } from './plane-tracker';
import { invertHomography, projectPlane } from './plane-geometry';
import type { Homography } from './plane-geometry';
import { miniPianoConfig, pianoReferences } from './config';
import type { PianoReferenceId } from './config';

// El HTML es la estructura; este módulo conecta sus elementos con el navegador.
function requireElement<T extends HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Falta el elemento de interfaz: ${selector}`);
  return element;
}

const status = requireElement<HTMLParagraphElement>('#gesture-status');
const viewport = requireElement<HTMLElement>('#viewport-status');
const orientation = requireElement<HTMLElement>('#orientation-status');

requireElement<HTMLElement>('#connection-status').textContent = window.location.protocol;
requireElement<HTMLElement>('#secure-status').textContent = window.isSecureContext ? 'Sí' : 'No';
requireElement<HTMLElement>('#browser-status').textContent = navigator.userAgent;
// localhost puede ser seguro sin HTTPS; en el iPhone verificamos ambas condiciones.
requireElement<HTMLElement>('#https-status').textContent =
  window.location.protocol === 'https:' && window.isSecureContext
    ? 'Acceso HTTPS seguro. El permiso y funcionamiento de cámara requieren su propia prueba.'
    : 'Prueba HTTPS pendiente. En localhost, HTTP puede aparecer como contexto seguro.';

function updateViewport(): void {
  viewport.textContent = `${window.innerWidth} × ${window.innerHeight} píxeles CSS`;
  orientation.textContent = window.innerWidth > window.innerHeight ? 'Horizontal' : 'Vertical o cuadrada';
}

updateViewport();
window.addEventListener('resize', updateViewport);
const video = requireElement<HTMLVideoElement>('#camera-source');
const canvas = requireElement<HTMLCanvasElement>('#camera-canvas');
video.muted = true;
video.playsInline = true;
const startButton = requireElement<HTMLButtonElement>('#camera-start');
const stopButton = requireElement<HTMLButtonElement>('#camera-stop');
const splitButton = requireElement<HTMLButtonElement>('#split-toggle');
const expandButton = requireElement<HTMLButtonElement>('#expand-toggle');
const viewerElement = requireElement<HTMLElement>('#viewer');
const cameraMessage = requireElement<HTMLElement>('#camera-status');
let split = false;
let expanded = false;

const viewer = createViewer(video, canvas, (fps) => {
  requireElement<HTMLElement>('#render-rate').textContent = String(fps);
});
const overlay = requireElement<HTMLElement>('#viewer-overlay');
const hideControlsButton = requireElement<HTMLButtonElement>('#hide-controls');
const fullscreenButton = requireElement<HTMLButtonElement>('#fullscreen-toggle');
const fullscreenMessage = requireElement<HTMLElement>('#fullscreen-status');
const controls = createVisorControls((visible) => {
  // No dejar el foco dentro de un menú que acabamos de ocultar.
  const moveFocus = !visible && overlay.contains(document.activeElement);
  overlay.hidden = !visible;
  if (moveFocus) canvas.focus({ preventScroll: true });
  if (expanded) canvas.setAttribute('aria-expanded', String(visible));
});
const supportsFullscreen = document.fullscreenEnabled === true && typeof viewerElement.requestFullscreen === 'function';
fullscreenButton.disabled = !supportsFullscreen;
fullscreenMessage.textContent = supportsFullscreen
  ? 'Pantalla completa disponible para solicitar; el navegador decide si la permite.'
  : 'Pantalla completa del sistema no disponible. Ampliar visor ocupa la ventana de esta página.';
let fullscreenWasOurs = false;

const handStartButton = requireElement<HTMLButtonElement>('#hands-start');
const handPauseButton = requireElement<HTMLButtonElement>('#hands-pause');
const handStopButton = requireElement<HTMLButtonElement>('#hands-stop');
const handOverlayToggle = requireElement<HTMLInputElement>('#hands-overlay');
const handMessage = requireElement<HTMLElement>('#hands-status');
const interactionToggle = requireElement<HTMLInputElement>('#interaction-enabled');
const audioEnable = requireElement<HTMLButtonElement>('#audio-enable');
const audioDisable = requireElement<HTMLButtonElement>('#audio-disable');
const audioTest = requireElement<HTMLButtonElement>('#audio-test');
const volume = requireElement<HTMLInputElement>('#audio-volume');
const audioMessage = requireElement<HTMLElement>('#audio-status');
const piano = new PolyPianoAudio((state) => {
  audioEnable.disabled = state.busy || state.ready;
  audioDisable.disabled = !state.busy && !state.enabled;
  audioTest.disabled = !state.ready;
  audioMessage.textContent = state.message;
  requireElement<HTMLElement>('#note-state').textContent = state.notes.length ? state.notes.map((key) => miniPianoConfig.keys[key].label).join(' + ') : 'Liberadas';
  viewer.setSoundingKeys(state.notes);
});
const interaction = new MultiHandPianoController((state) => {
  piano.sync(state.fingers);
  if (status.textContent !== state.message) status.textContent = state.message;
  requireElement<HTMLElement>('#gesture-state').textContent = state.fingers.map((finger) => `${finger.label}: ${{ unarmed: 'elevar para preparar', ready: 'preparado', pressed: 'pulsado; elevar para repetir' }[finger.phase]}`).join(' · ');
  requireElement<HTMLElement>('#finger-angle').textContent = state.fingers.filter((finger) => finger.angle !== null).map((finger) => `${finger.label}: ${finger.angle!.toFixed(0)}° / ${finger.baselineAngle.toFixed(0)}°`).join(' · ') || '—';
  const calibrationMessage = state.fingers.filter((finger) => finger.angle !== null || finger.calibrated).map((finger) => `${finger.label}: ${finger.calibrationMessage.replaceAll('índice', 'dedo')}`).join(' · ') || 'Eleva y mantén quietos los dedos para calibrar ambas manos.';
  const calibrationStatus = requireElement<HTMLElement>('#calibration-status');
  if (calibrationStatus.textContent !== calibrationMessage) calibrationStatus.textContent = calibrationMessage;
  requireElement<HTMLElement>('#selected-key').textContent = state.fingers.filter((finger) => finger.selectedKey !== null).map((finger) => `${finger.label}: ${miniPianoConfig.keys[finger.selectedKey!].label}`).join(' · ') || 'Ninguna';
  requireElement<HTMLElement>('#key-counts').textContent = state.counts.map((count, i) => `${miniPianoConfig.keys[i].label}: ${count}`).join(' · ');
  requireElement<HTMLButtonElement>('#finger-calibrate').disabled = !state.available || !state.enabled;
  requireElement<HTMLElement>('#gesture-count').textContent = String(state.count);
  viewer.setInteraction(state);
});
interaction.resetTracking();
audioEnable.addEventListener('click', () => {
  interaction.resetTracking('Eleva los dedos antes de tocar.');
  void piano.enable();
});
audioDisable.addEventListener('click', () => { void piano.disable(); });
audioTest.addEventListener('click', () => { interaction.resetTracking(); piano.test(); });
volume.addEventListener('input', () => piano.setVolume(Number(volume.value)));
interactionToggle.addEventListener('change', () => interaction.setEnabled(interactionToggle.checked));
requireElement<HTMLButtonElement>('#interaction-reset').addEventListener('click', () => interaction.resetCount());
requireElement<HTMLButtonElement>('#finger-calibrate').addEventListener('click', () => interaction.calibrate());
window.addEventListener('resize', () => interaction.resetTracking('La vista cambió. Eleva los dedos para continuar.'));
let surfaceEnabled = true;
let surfaceSelecting = false;
const surfaceToggle = requireElement<HTMLInputElement>('#surface-enabled');
const surfaceSelectButton = requireElement<HTMLButtonElement>('#surface-select');
const legacyControls = requireElement<HTMLFieldSetElement>('#legacy-controls');
const surface = createSurfaceProcessor((state) => {
  const wasSelecting = surfaceSelecting;
  surfaceSelecting = state.phase === 'selecting' || state.phase === 'rejected';
  if (surfaceSelecting !== wasSelecting) {
    splitButton.disabled = surfaceSelecting;
    expandButton.disabled = surfaceSelecting;
    fullscreenButton.disabled = surfaceSelecting || !supportsFullscreen;
  }
  viewer.setFrozen(surfaceSelecting);
  viewer.setSurfaceState(surfaceEnabled ? state : null);
  const message = requireElement<HTMLElement>('#surface-status');
  if (message.textContent !== state.message) message.textContent = state.message;
  requireElement<HTMLElement>('#surface-points').textContent = `${state.inliers}/${state.total} detalles consistentes; ${state.matched} coincidencias`;
  requireElement<HTMLElement>('#surface-error').textContent = `${state.error.toFixed(2)} px de reproyección interna · ${state.lastMs.toFixed(1)} ms de seguimiento`;
  requireElement<HTMLElement>('#surface-selection').textContent = state.phase === 'rejected' ? 'Selección rechazada · imagen congelada, sin ancla' : surfaceSelecting ? `${state.selected.length}/4 esquinas · imagen congelada` : state.phase === 'tracking' ? 'Siguiendo textura' : state.phase === 'lost' ? 'Seguimiento perdido: seleccionar otra vez' : 'Sin lienzo confirmado';
});
viewer.setPianoVisible(false);
viewer.setWatchdog((now) => { if (surfaceEnabled) surface.tracker.expire(now); });
const planeToggle = requireElement<HTMLInputElement>('#plane-enabled');
const referenceSelect = requireElement<HTMLSelectElement>('#piano-reference');
let referenceId: PianoReferenceId = 'integrated';
let registeredRow = pianoReferences[referenceId].row;
referenceSelect.value = referenceId;
viewer.setRegisteredRow(registeredRow);
const planeMessage = requireElement<HTMLElement>('#plane-status');
let markerEnabled = false;
let handsRunning = false;
let inversePlane: Homography | null = null;
function updateInteractionAvailability(): void {
  interaction.setAvailable(handsRunning && (!markerEnabled || inversePlane !== null));
}
const plane = createPlaneProcessor((state) => {
  inversePlane = state.phase === 'tracking' && state.detection ? invertHomography(state.detection.homography) : null;
  updateInteractionAvailability();
  if (!inversePlane || !handsRunning) requireElement<HTMLElement>('#plane-cursor').textContent = '—';
  requireElement<HTMLElement>('#piano-mode').textContent = !markerEnabled ? 'Minipiano fijo en pantalla' : inversePlane ? `${pianoReferences[referenceId].label} · selección 2D` : 'Esperando referencia; teclado deshabilitado';
  planeMessage.textContent = state.message;
  requireElement<HTMLElement>('#plane-colors').textContent = `${state.colorsFound}/4`;
  requireElement<HTMLElement>('#plane-time').textContent = `${state.lastMs.toFixed(1)} ms`;
  requireElement<HTMLElement>('#plane-area').textContent = state.detection ? `${(state.detection.area * 100).toFixed(1)} % de imagen` : 'Sin referencia registrada';
  viewer.setPlaneState(state);
  if (state.phase === 'error') {
    markerEnabled = false;
    planeToggle.checked = false;
    viewer.setPlaneEnabled(false);
    requireElement<HTMLElement>('#piano-mode').textContent = 'Minipiano fijo; registro desactivado por error';
    updateInteractionAvailability();
    syncProcessor();
  }
});
// Elegir el patrón correspondiente antes de procesar el primer fotograma.
plane.setPattern(pianoReferences[referenceId].pattern);
referenceSelect.addEventListener('change', () => {
  referenceId = referenceSelect.value === 'lateral' ? 'lateral' : 'integrated';
  const reference = pianoReferences[referenceId];
  registeredRow = reference.row;
  viewer.setRegisteredRow(registeredRow);
  piano.silence('Notas detenidas al cambiar de referencia.');
  interaction.resetTracking('Referencia cambiada. Eleva los dedos antes de tocar.');
  plane.setPattern(reference.pattern);
  plane.reset(markerEnabled ? `Buscando ${reference.label}. Usa su SVG completo.` : 'Referencia seleccionada; registro desactivado.');
});
function syncProcessor(): void { viewer.setProcessor(surfaceEnabled || handsRunning || markerEnabled ? processVision : null); }
function resetPlaneView(): void {
  if (markerEnabled) plane.reset('Vista cambiada. Buscando referencia de nuevo…');
}
window.addEventListener('resize', resetPlaneView);
planeToggle.addEventListener('change', () => {
  markerEnabled = planeToggle.checked;
  viewer.setPlaneEnabled(markerEnabled);
  piano.silence('Nota detenida al cambiar modo de registro.');
  updateInteractionAvailability();
  plane.reset(markerEnabled ? 'Buscando marcador. Muestra los cuatro colores y el patrón completo.' : 'Registro de plano desactivado.');
  syncProcessor();
});
const processVision = (image: HTMLCanvasElement, timestamp: number) => {
  if (surfaceEnabled) { surface.process(image, timestamp); return []; }
  if (markerEnabled) plane.process(image, timestamp);
  const landmarks = handsRunning ? hands.detect(image, timestamp) : [];
  const transform = markerEnabled ? (point: { x: number; y: number }) => inversePlane ? projectPlane(inversePlane, point) : null : undefined;
  requireElement<HTMLElement>('#plane-cursor').textContent = transform ? landmarks.flatMap((hand, h) => pianoFingers.map((finger) => {
    const mapped = transform(hand[finger.joints[3]]);
    return mapped ? `Detección ${h + 1} · ${finger.label}: u=${mapped.x.toFixed(2)}, v=${mapped.y.toFixed(2)}` : '';
  })).filter(Boolean).join(' · ') || '—' : '—';
  interaction.update(landmarks, image.width, image.height, timestamp, transform, markerEnabled ? registeredRow : miniPianoConfig.fixed);
  return landmarks;
};
const hands = new HandController(loadHandTask, (state) => {
  handsRunning = state.phase === 'running';
  if (!handsRunning) requireElement<HTMLElement>('#plane-cursor').textContent = '—';
  updateInteractionAvailability();
  handMessage.textContent = state.message;
  handStartButton.disabled = !state.cameraReady || state.busy || state.phase === 'running';
  handStartButton.textContent = state.phase === 'paused' ? 'Reanudar manos' : 'Detectar ambas manos';
  handPauseButton.disabled = state.phase !== 'running';
  handStopButton.disabled = !state.busy && state.phase !== 'running' && state.phase !== 'paused';
  requireElement<HTMLElement>('#hands-count').textContent = String(state.count);
  requireElement<HTMLElement>('#inference-time').textContent = `${state.lastMs.toFixed(1)} ms / media ${state.averageMs.toFixed(1)} ms`;
  requireElement<HTMLElement>('#inference-rate').textContent = String(state.fps);
  syncProcessor();
});
handStartButton.addEventListener('click', () => { void hands.start(); });
handPauseButton.addEventListener('click', () => hands.pause());
handStopButton.addEventListener('click', () => hands.stop());
handOverlayToggle.addEventListener('change', () => viewer.setOverlayVisible(handOverlayToggle.checked));

surfaceToggle.addEventListener('change', () => {
  surfaceEnabled = surfaceToggle.checked;
  legacyControls.disabled = surfaceEnabled;
  surface.reset(surfaceEnabled ? 'Selecciona una superficie con textura visible.' : 'Laboratorio sin SVG desactivado.');
  hands.stop();
  markerEnabled = false; planeToggle.checked = false; viewer.setPlaneEnabled(false); plane.reset();
  void piano.disable();
  viewer.setPianoVisible(!surfaceEnabled);
  surfaceSelectButton.disabled = !surfaceEnabled || !video.srcObject;
  syncProcessor();
});
surfaceSelectButton.addEventListener('click', async () => {
  if (!surfaceEnabled) return;
  if (expanded) await leaveViewer();
  if (expanded) return;
  split = false; viewer.setSplit(false);
  splitButton.setAttribute('aria-pressed', 'false'); splitButton.textContent = 'Vista doble';
  requireElement<HTMLElement>('#view-mode').textContent = 'Normal';
  if (surface.tracker.beginSelection()) canvas.scrollIntoView({ block: 'center' });
});
requireElement<HTMLButtonElement>('#surface-cancel').addEventListener('click', () => surface.reset('Selección/seguimiento cancelados. Puedes seleccionar otra superficie.'));
canvas.addEventListener('click', (event) => {
  if (!surfaceEnabled || !surfaceSelecting) return;
  const point = viewer.imagePoint(event.clientX, event.clientY);
  if (point) surface.tracker.addCorner(point, performance.now());
});

const camera = new CameraController(video, (state) => {
  startButton.disabled = state.busy || state.active;
  surfaceSelectButton.disabled = !surfaceEnabled || !state.active || state.busy;
  if (!state.active) surface.reset('Cámara detenida: lienzo eliminado. Inicia cámara para seleccionar.');
  stopButton.disabled = !state.busy && !state.active;
  cameraMessage.textContent = state.message;
  hideControlsButton.disabled = !state.active || state.busy;
  planeToggle.disabled = !state.active || state.busy;
  if (!state.active || state.busy) {
    markerEnabled = false;
    planeToggle.checked = false;
    viewer.setPlaneEnabled(false);
    plane.reset('Registro detenido junto con la cámara.');
    syncProcessor();
  }
  controls.setCameraReady(state.active && !state.busy);
  hands.setCameraReady(state.active && !state.busy);
  requireElement<HTMLElement>('#camera-detail').textContent = state.detail;
  if (state.active) viewer.start();
  else {
    piano.silence('Nota detenida junto con la cámara.');
    viewer.stop();
    requireElement<HTMLElement>('#video-size').textContent = 'Sin video.';
  }
});

function updateVideoSize(): void {
  requireElement<HTMLElement>('#video-size').textContent = video.videoWidth
    ? `${video.videoWidth} × ${video.videoHeight}`
    : 'Esperando primer cuadro…';
}
video.addEventListener('loadedmetadata', updateVideoSize);
video.addEventListener('resize', updateVideoSize);
video.addEventListener('resize', () => { if (surfaceEnabled) surface.reset('Cambió la imagen de cámara. Selecciona otra vez.'); });
video.addEventListener('error', () => camera.stop(`Error de reproducción de video (código ${video.error?.code ?? '?'}).`));
startButton.addEventListener('click', () => { void camera.start(); });
stopButton.addEventListener('click', () => camera.stop());
splitButton.addEventListener('click', () => {
  if (surfaceSelecting) return;
  split = !split;
  interaction.resetTracking('La vista cambió. Eleva los dedos para continuar.');
  resetPlaneView();
  viewer.setSplit(split);
  splitButton.setAttribute('aria-pressed', String(split));
  splitButton.textContent = split ? 'Volver a vista normal' : 'Vista doble';
  requireElement<HTMLElement>('#view-mode').textContent = split ? 'Visor dividido monocular' : 'Normal';
});
function setExpanded(value: boolean): void {
  interaction.resetTracking('La vista cambió. Eleva los dedos para continuar.');
  resetPlaneView();
  expanded = value;
  viewerElement.classList.toggle('is-expanded', value);
  document.body.classList.toggle('viewer-expanded', value);
  expandButton.setAttribute('aria-pressed', String(value));
  expandButton.textContent = value ? 'Salir del visor' : 'Ampliar visor';
  canvas.tabIndex = value ? 0 : -1;
  canvas.setAttribute('role', value ? 'button' : 'img');
  canvas.setAttribute('aria-label', value ? 'Imagen de cámara. Toca o pulsa Enter para mostrar controles. Ocúltalos con el botón del menú.' : 'Imagen de cámara');
  if (value) {
    canvas.setAttribute('aria-controls', 'viewer-overlay');
    canvas.focus({ preventScroll: true });
  } else {
    canvas.removeAttribute('aria-controls');
    canvas.removeAttribute('aria-expanded');
    expandButton.focus({ preventScroll: true });
  }
  controls.setExpanded(value);
}
async function leaveViewer(): Promise<void> {
  if (document.fullscreenElement === viewerElement) {
    try {
      await document.exitFullscreen();
    } catch (error) {
      fullscreenMessage.textContent = `No se pudo salir de pantalla completa (${error instanceof Error ? error.name : 'error desconocido'}). Usa la salida del navegador.`;
      controls.show();
      return;
    }
  }
  setExpanded(false);
}
expandButton.addEventListener('click', () => {
  if (expanded) void leaveViewer();
  else setExpanded(true);
});
canvas.addEventListener('click', () => { if (expanded) controls.show(); });
canvas.addEventListener('keydown', (event) => {
  if (expanded && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault();
    controls.show();
  }
});
hideControlsButton.addEventListener('click', () => controls.hide());
overlay.addEventListener('pointerdown', () => controls.show());
overlay.addEventListener('focusin', () => controls.show());
overlay.addEventListener('focusout', () => { if (!overlay.hidden) controls.show(); });
fullscreenButton.addEventListener('click', async () => {
  if (!supportsFullscreen) return;
  setExpanded(true);
  fullscreenButton.disabled = true;
  try {
    // Se invoca directamente desde el toque, sin esperar otra operación antes.
    await viewerElement.requestFullscreen();
  } catch (error) {
    fullscreenMessage.textContent = `El navegador no permitió pantalla completa (${error instanceof Error ? error.name : 'error desconocido'}). Continúa disponible el visor ampliado.`;
    controls.show();
  } finally {
    fullscreenButton.disabled = !supportsFullscreen;
  }
});
document.addEventListener('fullscreenchange', () => {
  const isOurs = document.fullscreenElement === viewerElement;
  if (isOurs) {
    fullscreenWasOurs = true;
    fullscreenMessage.textContent = 'Pantalla completa activa. Toca la imagen para recuperar los controles.';
    setExpanded(true);
  } else if (fullscreenWasOurs) {
    fullscreenWasOurs = false;
    fullscreenMessage.textContent = 'Pantalla completa cerrada. Puedes volver a ampliar el visor.';
    setExpanded(false);
  }
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && expanded) void leaveViewer();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    camera.stop('Cámara detenida al ocultar la página. Pulsa Iniciar para volver.');
    void piano.disable();
  }
});
window.addEventListener('pagehide', () => { camera.stop('Cámara detenida al salir de la página.'); void piano.disable(); });
window.addEventListener('error', (event) => {
  void piano.disable();
  camera.stop(`Error del prototipo: ${event.message || 'revisa la consola del navegador'}`);
});
startButton.disabled = false;
splitButton.disabled = false;
expandButton.disabled = false;
cameraMessage.textContent = 'Cámara detenida. Pulsa Iniciar cámara.';
handMessage.textContent = 'Detección cerrada. Inicia la cámara y pulsa Detectar mano.';

// Laboratorio activo por defecto; no carga MediaPipe ni audio.
syncProcessor();
