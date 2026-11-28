import { OrientationController, browserOrientationEnvironment } from './orientation';
import { manualRotation, frontRotation } from './orientation-math';
import { virtualConfig, virtualNotes, virtualDrumConfig } from './virtual-config';
import { getScaleNotes, SCALES } from './scale-config';
import { createVisorControls } from './visor-controls';
import { CameraController } from './camera';
import { HandController } from './hands';
import type { HandPhase } from './hands';
import { loadHandTask } from './mediapipe-loader';
import { VirtualHandPipeline } from './virtual-hand';
import { VirtualPianoController } from './virtual-piano';
import { VirtualPianoAudio } from './virtual-audio';
import { createDrumScene } from './virtual-drum-scene.js';
import { VirtualDrumAudio } from './virtual-drum-audio';
import { VirtualDrumController } from './virtual-drum-controller';

function element<T extends HTMLElement>(id: string): T {
  const value = document.getElementById(id);
  if (!value) throw new Error(`Falta elemento: ${id}`);
  return value as T;
}
const canvas = element<HTMLCanvasElement>('virtual-canvas');
const viewer = element<HTMLElement>('virtual-viewer');
const overlay = element<HTMLElement>('virtual-overlay');
const startButton = element<HTMLButtonElement>('scene-start');
const stopButton = element<HTMLButtonElement>('scene-stop');
const sensorButton = element<HTMLButtonElement>('orientation-start');
const sensorStop = element<HTMLButtonElement>('orientation-stop');
const recenterButton = element<HTMLButtonElement>('orientation-recenter');
const manualControls = element<HTMLFieldSetElement>('manual-controls');
const placementControls = element<HTMLFieldSetElement>('placement-controls');
const expandButton = element<HTMLButtonElement>('virtual-expand');
const fullscreenButton = element<HTMLButtonElement>('virtual-fullscreen');
const hideButton = element<HTMLButtonElement>('virtual-hide');
const sceneMessage = element<HTMLElement>('scene-status');
const yaw = element<HTMLInputElement>('manual-yaw');
const pitch = element<HTMLInputElement>('manual-pitch');
const video = element<HTMLVideoElement>('virtual-hand-source');
video.muted = true; video.playsInline = true;
const splitButton = element<HTMLButtonElement>('virtual-split');
let split = false;
let cameraReady = false, cameraBusy = false, handsRunning = false, handsBusy = false, handMode = false;
let handPhase: HandPhase = 'idle';
let scene: ReturnType<typeof import('./virtual-scene.js')['createVirtualScene']> | null = null;
let generation = 0;
let loading = false;
let expanded = false;
let sensorPhase: 'idle' | 'requesting' | 'waiting' | 'tracking' | 'stale' | 'error' = 'idle';
let canRecenter = false;
let lastUi = -Infinity;
const supportsFullscreen = document.fullscreenEnabled && typeof viewer.requestFullscreen === 'function';
const controls = createVisorControls((visible) => {
  const moveFocus = !visible && overlay.contains(document.activeElement);
  overlay.hidden = !visible;
  if (moveFocus) canvas.focus({ preventScroll: true });
  if (expanded) canvas.setAttribute('aria-expanded', String(visible));
});
const environment = browserOrientationEnvironment();
const orientation = new OrientationController(environment, (rotation) => scene?.setPose(rotation), (state) => {
  sensorPhase = state.phase; canRecenter = state.canRecenter;
  element('orientation-status').textContent = state.message;
  element('orientation-mode').textContent = state.phase === 'tracking' ? 'Sensores: rotación 3DoF' : state.phase === 'stale' ? 'Sin seguimiento activo; vista fija' : state.phase === 'waiting' ? 'Esperando lecturas de sensores' : state.phase === 'requesting' ? 'Solicitando permiso' : 'Vista manual / sensores sin activar';
  element('orientation-values').textContent = state.angles ? `α ${state.angles.alpha.toFixed(1)}° · β ${state.angles.beta.toFixed(1)}° · γ ${state.angles.gamma.toFixed(1)}° · pantalla ${state.screenAngle}°` : 'Sin lecturas válidas';
  element('orientation-rate').textContent = `${state.samples} lecturas · ${state.rate}/s (aprox.)`;
  element('orientation-warning').hidden = state.phase !== 'stale';
  syncButtons();
});
type Instrument = 'piano' | 'drums';
let currentInstrument: Instrument = 'piano';
let scaleRoot = 0;
let scaleType = 'Mayor';

const piano = new VirtualPianoController();
let audioReady = false, audioBusy = false, audioEnabled = false;
let lastPianoFrame = -Infinity;
let calibrationTimer: ReturnType<typeof setTimeout> | undefined;
let calibrating = false;
const audio = new VirtualPianoAudio((state) => {
  audioReady = state.ready; audioBusy = state.busy; audioEnabled = state.enabled;
  if (!audioReady) { piano.release(); scene?.setPressed([]); element('virtual-notes').textContent = 'Ninguna'; }
  element('virtual-audio-status').textContent = state.message;
  syncButtons();
});

let drumScene: ReturnType<typeof createDrumScene> | null = null;
const drumAudio = new VirtualDrumAudio((state) => {
  element('virtual-audio-status').textContent = state.message;
  syncButtons();
});
const drumController = new VirtualDrumController();
let lastDrumFrame = -Infinity;

function resetPiano(): void {
  piano.reset(); lastPianoFrame = -Infinity; audio.silence(); scene?.setPressed([]);
  if (calibrationTimer !== undefined) clearTimeout(calibrationTimer);
  if (calibrating) element('virtual-calibration-status').textContent = 'Calibración cancelada al perder/recolocar manos o escena.';
  calibrationTimer = undefined; calibrating = false;
  element('virtual-notes').textContent = 'Ninguna';
}
function applyScale(): void {
  const notes = getScaleNotes(scaleRoot, scaleType);
  scene?.setScaleHighlight(notes);
  try { localStorage.setItem('vibegrid-scale', JSON.stringify({ root: scaleRoot, type: scaleType })); } catch { /* private mode */ }
}
function resetDrum(): void {
  drumController.release(); drumAudio.silence();
  lastDrumFrame = -Infinity;
}
function calibrate(kind: 'raised' | 'down'): void {
  if (!handsRunning || calibrating) return;
  audio.silence(); piano.release(); calibrating = true;
  element('virtual-calibration-status').textContent = `Tienes 3 segundos: mantén ambas manos visibles y los tres dedos ${kind === 'raised' ? 'extendidos' : 'flexionados'}.`;
  calibrationTimer = setTimeout(() => {
    calibrationTimer = undefined;
    element('virtual-calibration-status').textContent = piano.calibrate(kind,performance.now());
    calibrating = false; piano.release(); audio.silence();
  },3000);
}
const handPipeline = new VirtualHandPipeline(video, (image, now) => hands.detect(image, now), (frame) => {
  if (currentInstrument === 'piano') {
    scene?.setHandFrame(frame);
    element('virtual-hand-frame').textContent = frame ? `${frame.hands?.length ?? 1} mano(s) · puntas 8/12/16 · entrada ${frame.width}×${frame.height}` : 'Sin mano reciente';
    if (!frame) { resetPiano(); element('virtual-selection').textContent = 'Sin punta reciente; tecla sin seleccionar.'; element('virtual-pointer').textContent = '—'; }
  } else {
    drumScene?.setHandFrame(frame);
    element('virtual-hand-frame').textContent = frame ? `${frame.hands?.length ?? 1} mano(s) · puntas 8/12/16 · entrada ${frame.width}×${frame.height}` : 'Sin mano reciente';
    if (!frame) { resetDrum(); element('virtual-selection').textContent = 'Sin punta reciente; pieza sin seleccionar.'; element('virtual-pointer').textContent = '—'; }
  }
});
const hands = new HandController(loadHandTask, (state) => {
  handPhase = state.phase; handsRunning = state.phase === 'running'; handsBusy = state.busy;
  handMode = state.phase === 'loading' || state.phase === 'running' || state.phase === 'paused';
  scene?.setHandMode(handMode);
  drumScene?.setHandMode(handMode);
  handPipeline.setActive(cameraReady && handsRunning && !!scene);
  element('virtual-hands-status').textContent = state.message;
  element('virtual-hands-metrics').textContent = `${state.count}/2 manos · ${state.lastMs.toFixed(1)} ms (media ${state.averageMs.toFixed(1)}) · ${state.fps} inferencias/s`;
  element<HTMLButtonElement>('virtual-hands-start').textContent = state.phase === 'paused' ? 'Reanudar manos' : 'Detectar ambas manos';
  syncButtons();
}, 2);
const handCamera = new CameraController(video, (state) => {
  cameraReady = state.active && !state.busy; cameraBusy = state.busy;
  element('virtual-camera-status').textContent = cameraReady ? 'Cámara activa para detección, sin vídeo de fondo. Preferencia trasera; consulta orientación informada.' : state.message;
  element('virtual-camera-detail').textContent = state.detail;
  hands.setCameraReady(cameraReady);
  handPipeline.setActive(cameraReady && handsRunning && !!scene);
  syncButtons();
});
function syncButtons(): void {
  startButton.disabled = loading || !!scene;
  stopButton.disabled = !loading && !scene;
  const busy = sensorPhase === 'requesting' || sensorPhase === 'waiting' || sensorPhase === 'tracking';
  sensorButton.disabled = !scene || busy || !environment.available;
  sensorStop.disabled = !scene || sensorPhase === 'idle' || sensorPhase === 'error';
  recenterButton.disabled = !scene || (sensorPhase !== 'idle' && sensorPhase !== 'error' && !canRecenter);
  manualControls.disabled = !scene || (sensorPhase !== 'idle' && sensorPhase !== 'error');
  placementControls.disabled = !scene;
  hideButton.disabled = !scene;
  fullscreenButton.disabled = !supportsFullscreen || !scene;
  splitButton.disabled = !scene;
  element<HTMLButtonElement>('virtual-audio-enable').disabled = !scene || audioBusy || audioReady;
  element<HTMLButtonElement>('virtual-audio-disable').disabled = !audioEnabled && !audioBusy;
  element<HTMLButtonElement>('virtual-calibrate-raised').disabled = !scene || !handsRunning;
  element<HTMLButtonElement>('virtual-calibrate-down').disabled = !scene || !handsRunning;
  element<HTMLButtonElement>('virtual-bring-front').disabled = !scene;
  element<HTMLButtonElement>('virtual-camera-start').disabled = !scene || cameraReady || cameraBusy;
  element<HTMLButtonElement>('virtual-camera-stop').disabled = !cameraReady && !cameraBusy;
  element<HTMLButtonElement>('virtual-hands-start').disabled = !scene || !cameraReady || handsBusy || handsRunning;
  element<HTMLButtonElement>('virtual-hands-pause').disabled = !scene || handPhase !== 'running';
  element<HTMLButtonElement>('virtual-hands-stop').disabled = !scene || (!handsBusy && handPhase !== 'running' && handPhase !== 'paused');
  element<HTMLButtonElement>('instrument-piano').disabled = !scene;
  element<HTMLButtonElement>('instrument-drums').disabled = !scene;
  element<HTMLButtonElement>('instrument-piano').setAttribute('aria-pressed', currentInstrument === 'piano' ? 'true' : 'false');
  element<HTMLButtonElement>('instrument-drums').setAttribute('aria-pressed', currentInstrument === 'drums' ? 'true' : 'false');
  element<HTMLFieldSetElement>('instrument-controls').disabled = !scene;
  element<HTMLFieldSetElement>('scale-controls').disabled = !scene || currentInstrument === 'drums';
  element<HTMLButtonElement>('virtual-mirror').disabled = !scene;
}
function applyPlacement(): void {
  const value = {
    distance: Number(element<HTMLInputElement>('virtual-distance').value),
    height: Number(element<HTMLInputElement>('virtual-height').value),
    tilt: Number(element<HTMLInputElement>('virtual-tilt').value),
    scale: Number(element<HTMLInputElement>('virtual-scale').value),
  };
  if (!Object.values(value).every(Number.isFinite)) return;
  resetPiano(); resetDrum(); scene?.setPlacement(value); drumScene?.setPlacement(value);
  element('placement-values').textContent = `Distancia ${value.distance.toFixed(1)} · altura ${value.height.toFixed(2)} (unidades virtuales) · inclinación ${value.tilt}° · escala ${value.scale.toFixed(2)}`;
}
function applyManual(): void {
  resetPiano(); resetDrum();
  scene?.setPose(manualRotation(Number(yaw.value), Number(pitch.value)));
  drumScene?.setPose(manualRotation(Number(yaw.value), Number(pitch.value)));
  element('manual-values').textContent = `Giro ${yaw.value}° · elevación ${pitch.value}° · prueba manual, sin sensores`;
}
function setExpanded(value: boolean): void {
  expanded = value;
  viewer.classList.toggle('is-expanded', value);
  document.body.classList.toggle('viewer-expanded', value);
  expandButton.textContent = value ? 'Salir del visor' : 'Ampliar escena';
  expandButton.setAttribute('aria-pressed', String(value));
  canvas.tabIndex = value ? 0 : -1;
  canvas.setAttribute('role', value ? 'button' : 'img');
  canvas.setAttribute('aria-label', value ? 'Escena 3D. Toca o pulsa Enter para mostrar controles.' : 'Escena virtual 3D');
  if (value) { canvas.setAttribute('aria-controls', 'virtual-overlay'); canvas.focus({ preventScroll: true }); }
  else { canvas.removeAttribute('aria-controls'); canvas.removeAttribute('aria-expanded'); }
  controls.setExpanded(value);
}
function stopScene(message = 'Escena, cámara y sensores detenidos. Pulsa Iniciar escena para volver.'): void {
  ++generation; loading = false;
  orientation.stop('Sensores detenidos junto con la escena.');
  handCamera.stop('Cámara detenida junto con escena.');
  handPipeline.setActive(false); resetPiano(); void audio.disable();
  if (drumScene) { drumController.release(); drumScene.dispose(); drumScene = null; }
  void drumAudio.disable();
  const old = scene; scene = null;
  try { old?.dispose(); }
  catch (error) { message += ` Error al liberar gráficos: ${error instanceof Error ? error.message : String(error)}`; }
  controls.setCameraReady(false);
  sceneMessage.textContent = message;
  element('scene-rate').textContent = '0';
  element('scene-size').textContent = 'Sin escena activa';
  syncButtons();
}

async function switchInstrument(target: Instrument): Promise<void> {
  if (target === currentInstrument) return;
  if (!scene && !drumScene) return;

  const wasPiano = currentInstrument === 'piano';
  currentInstrument = target;

  if (wasPiano) {
    piano.release(); audio.silence();
    scene?.setPressed([]);
    scene?.stop();
  } else {
    drumController.release(); drumAudio.silence();
    drumScene?.stop();
  }

  if (target === 'piano') {
    if (!scene) return;
    scene.setHandMode(handMode);
    scene.start();
    lastPianoFrame = -Infinity;
  } else {
    if (!drumScene) return;
    drumScene.setHandMode(handMode);
    drumScene.start();
    lastDrumFrame = -Infinity;
  }

  handPipeline.invalidate();
  syncButtons();
}

startButton.addEventListener('click', async () => {
  if (loading || scene) return;
  const operation = ++generation; loading = true;
  sceneMessage.textContent = 'Cargando Three.js local e iniciando WebGL 2…'; syncButtons();
  try {
    const [{ createVirtualScene }, { createDrumScene }] = await Promise.all([
      import('./virtual-scene.js'),
      import('./virtual-drum-scene.js'),
    ]);
    if (operation !== generation) return;
    scene = createVirtualScene(canvas, (now, fps) => {
      orientation.tick(now);
      handPipeline.tick(now);
      if (now - lastUi > 300) {
        lastUi = now; element('scene-rate').textContent = String(fps);
        element('scene-size').textContent = `${canvas.width} × ${canvas.height} píxeles de render`;
      }
    }, (message) => stopScene(message), virtualConfig, (state) => {
      if (state.frame && state.frame.timestamp !== lastPianoFrame) {
        lastPianoFrame = state.frame.timestamp;
        const notes = piano.update(state.frame,state.hits);
        if (calibrating) { piano.release(); audio.silence(); }
        else audio.sync(notes);
        scene?.setPressed(calibrating ? [] : notes);
        element('virtual-notes').textContent = notes.length && !calibrating ? notes.map((n) => virtualNotes[n]).join(' + ') : 'Ninguna';
        element('virtual-finger-state').textContent = piano.diagnostic;
      }
      const message = state.hovering ? 'Verde: tecla apuntada. Dorado: pulsada al flexionar.' : state.visible ? 'Extiende y apunta los dedos; luego flexiona para tocar.' : 'Sin manos recientes.';
      if (element('virtual-selection').textContent !== message) element('virtual-selection').textContent = message;
      element('virtual-pointer').textContent = piano.message;
    });
    drumScene = createDrumScene(canvas, (now, fps) => {
      orientation.tick(now);
      handPipeline.tick(now);
      if (now - lastUi > 300) {
        lastUi = now; element('scene-rate').textContent = String(fps);
        element('scene-size').textContent = `${canvas.width} × ${canvas.height} píxeles de render`;
      }
    }, (message) => stopScene(message), virtualConfig, (hit) => {
      drumController.update(null, [hit]);
    });
    applyPlacement(); applyManual(); applyScale(); scene.setSplit(split); scene.setHandMode(handMode); scene.start();
    drumScene.setSplit(split); drumScene.setHandMode(handMode);
    sceneMessage.textContent = 'Escena 3D activa. Activa orientación o explora con vista manual. Activa cámara y ambas manos. Extiende, apunta y flexiona; activa audio mediante su botón.';
    controls.setCameraReady(true);
    orientation.stop(environment.available ? 'Pulsa Activar orientación y permite sensores; después Recentrar.' : 'No se ofrece API de orientación. La vista manual permite revisar gráficos en Linux.');
  } catch (error) {
    if (operation === generation) stopScene(error instanceof Error ? error.message : String(error));
  } finally { if (operation === generation) { loading = false; syncButtons(); } }
});
stopButton.addEventListener('click', () => stopScene());
sensorButton.addEventListener('click', () => { yaw.value = '0'; pitch.value = '0'; void orientation.start(); });
sensorStop.addEventListener('click', () => { orientation.stop(); applyManual(); });
recenterButton.addEventListener('click', () => {
  if (sensorPhase === 'idle' || sensorPhase === 'error') { yaw.value = pitch.value = '0'; scene?.setPose(frontRotation); applyManual(); }
  else if (!orientation.recenter()) return;
  scene?.placeInFront(); drumScene?.placeInFront(); handPipeline.invalidate();
});
yaw.addEventListener('input', applyManual); pitch.addEventListener('input', applyManual);
for (const id of ['virtual-distance', 'virtual-height', 'virtual-tilt', 'virtual-scale']) element(id).addEventListener('input', applyPlacement);
element('placement-reset').addEventListener('click', () => {
  const p = virtualConfig.defaultPlacement;
  element<HTMLInputElement>('virtual-distance').value = String(p.distance);
  element<HTMLInputElement>('virtual-height').value = String(p.height);
  element<HTMLInputElement>('virtual-tilt').value = String(p.tilt);
  element<HTMLInputElement>('virtual-scale').value = String(p.scale ?? 1);
  applyPlacement(); scene?.placeInFront(); drumScene?.placeInFront(); handPipeline.invalidate();
});
splitButton.addEventListener('click', () => {
  resetPiano(); resetDrum(); handPipeline.invalidate(); split = !split; scene?.setSplit(split); drumScene?.setSplit(split);
  splitButton.setAttribute('aria-pressed', String(split));
  splitButton.textContent = split ? 'Volver a vista normal' : 'Vista doble';
  element('virtual-view-mode').textContent = split ? 'Visor dividido · dos vistas iguales, sin separación estereoscópica' : 'Normal';
});
let mirrored = false;
element('virtual-mirror').addEventListener('click', () => {
  if (!scene && !drumScene) return;
  mirrored = !mirrored;
  scene?.setMirrored?.(mirrored);
  drumScene?.setMirrored?.(mirrored);
  element('virtual-mirror').setAttribute('aria-pressed', String(mirrored));
  element('virtual-mirror').textContent = mirrored ? 'Desactivar espejo' : 'Vista espejo';
});
element('virtual-audio-enable').addEventListener('click', () => { if (scene) { piano.release(); void audio.enable(); } });
element('virtual-audio-disable').addEventListener('click', () => { piano.release(); void audio.disable(); });
element('virtual-volume').addEventListener('input', () => audio.setVolume(Number(element<HTMLInputElement>('virtual-volume').value)));
element('virtual-calibrate-raised').addEventListener('click', () => calibrate('raised'));
element('virtual-calibrate-down').addEventListener('click', () => calibrate('down'));
element('virtual-bring-front').addEventListener('click', () => { scene?.placeInFront(); drumScene?.placeInFront(); handPipeline.invalidate(); });
element('virtual-camera-start').addEventListener('click', () => { if (scene) void handCamera.start(); });
element('virtual-camera-stop').addEventListener('click', () => handCamera.stop());
element('virtual-hands-start').addEventListener('click', () => { if (scene) void hands.start(); });
element('virtual-hands-pause').addEventListener('click', () => hands.pause());
element('virtual-hands-stop').addEventListener('click', () => hands.stop());
element('instrument-piano').addEventListener('click', () => { if (scene) void switchInstrument('piano'); });
element('instrument-drums').addEventListener('click', () => { if (scene) void switchInstrument('drums'); });
element<HTMLSelectElement>('scale-root').addEventListener('change', (e) => {
  scaleRoot = Number((e.target as HTMLSelectElement).value);
  applyScale();
});
element<HTMLSelectElement>('scale-type').addEventListener('change', (e) => {
  scaleType = (e.target as HTMLSelectElement).value;
  applyScale();
});
try {
  const saved = localStorage.getItem('vibegrid-scale');
  if (saved) {
    const { root, type } = JSON.parse(saved);
    if (typeof root === 'number' && SCALES[type]) {
      scaleRoot = root; scaleType = type;
      element<HTMLSelectElement>('scale-root').value = String(root);
      element<HTMLSelectElement>('scale-type').value = type;
    }
  }
} catch { /* localStorage unavailable */ }
video.addEventListener('resize', () => handPipeline.invalidate());
video.addEventListener('error', () => handCamera.stop(`Error de vídeo para manos (código ${video.error?.code ?? '?'})`));
canvas.addEventListener('click', () => { if (expanded) controls.show(); });
canvas.addEventListener('keydown', (event) => {
  if (expanded && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); controls.show(); }
});
hideButton.addEventListener('click', () => controls.hide());
async function leaveExpanded(): Promise<void> {
  try { if (document.fullscreenElement === viewer) await document.exitFullscreen(); setExpanded(false); }
  catch (error) { sceneMessage.textContent = `No se pudo salir de pantalla completa: ${error instanceof Error ? error.message : String(error)}`; controls.show(); }
}
expandButton.addEventListener('click', () => { if (expanded) void leaveExpanded(); else setExpanded(true); });
fullscreenButton.addEventListener('click', async () => {
  if (!supportsFullscreen) return;
  setExpanded(true);
  try { await viewer.requestFullscreen(); }
  catch (error) { sceneMessage.textContent = `Pantalla completa no permitida: ${error instanceof Error ? error.message : String(error)}. Puedes usar Ampliar escena.`; controls.show(); }
});
let fullscreenWasOurs = false;
document.addEventListener('fullscreenchange', () => {
  if (document.fullscreenElement === viewer) fullscreenWasOurs = true;
  else if (fullscreenWasOurs) { fullscreenWasOurs = false; setExpanded(false); }
});
document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && expanded) void leaveExpanded(); });
window.addEventListener('resize', () => handPipeline.invalidate());
window.addEventListener('orientationchange', () => { handPipeline.invalidate(); orientation.screenChanged(); });
window.screen.orientation?.addEventListener?.('change', () => { handPipeline.invalidate(); orientation.screenChanged(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) stopScene('Escena, cámara y sensores detenidos al ocultar la página. Reinicia con el botón.'); });
window.addEventListener('pagehide', () => stopScene());
window.addEventListener('error', (event) => stopScene(`Error de la fase: ${event.message || 'revisa consola'}`));
element('virtual-connection').textContent = `${location.protocol} · contexto seguro: ${window.isSecureContext ? 'Sí' : 'No'}`;
element('virtual-browser').textContent = navigator.userAgent;
element('fullscreen-support').textContent = supportsFullscreen ? 'Pantalla completa disponible para solicitar.' : 'Sin pantalla completa del sistema; Ampliar escena ocupa la ventana disponible.';
applyPlacement(); applyManual(); syncButtons();