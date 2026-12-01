import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

// Transforma los módulos propios en memoria para probar lógica con Node.
// Los dobles de navegador no validan permisos, sensores ni Safari real.
async function moduleUrl(name, dependencies = {}) {
  let source = await readFile(new URL(`../src/${name}.ts`, import.meta.url), 'utf8');
  for (const [specifier, url] of Object.entries(dependencies)) {
    source = source.replace(`from '${specifier}'`, `from '${url}'`);
    source = source.replaceAll(`import('${specifier}')`, `import('${url}')`);
  }
  const output = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
  return `data:text/javascript;base64,${Buffer.from(output).toString('base64')}`;
}
const config = await moduleUrl('config');
const { CameraController } = await import(await moduleUrl('camera', { './config': config }));
const handOverlay = await moduleUrl('hand-overlay');
const { projectPoint } = await import(handOverlay);
const { HandController } = await import(await moduleUrl('hands'));
const planeGeometry = await moduleUrl('plane-geometry');
const { homographyFromQuad, projectPlane, isConvexQuad, invertHomography } = await import(planeGeometry);
const interactionOverlay = await moduleUrl('interaction-overlay', { './config': config, './hand-overlay': handOverlay, './plane-geometry': planeGeometry });
const { PianoAudio } = await import(await moduleUrl('piano-audio', { './config': config }));
const { InteractionController, measurePinch } = await import(await moduleUrl('interaction', { './config': config }));
const markerDetector = await moduleUrl('marker-detector', { './config': config, './plane-geometry': planeGeometry });
const { detectMarker } = await import(markerDetector);
const { PlaneTracker, createPlaneProcessor } = await import(await moduleUrl('plane-tracker', { './config': config, './marker-detector': markerDetector }));
const planeOverlay = await moduleUrl('plane-overlay', { './plane-geometry': planeGeometry, './hand-overlay': handOverlay });
const pianoLayout = await moduleUrl('piano-layout', { './config': config });
const { keyAtPoint, keyRectangle } = await import(pianoLayout);
const { miniPianoConfig, pianoReferences } = await import(config);
const fingerPiano = await moduleUrl('finger-piano', { './config': config, './piano-layout': pianoLayout });
const { FingerPianoController, measureIndexFlexion, measureFingerFlexion, pianoFingers } = await import(fingerPiano);
const { MultiHandPianoController } = await import(await moduleUrl('multi-hand-piano', { './config': config, './finger-piano': fingerPiano }));
const pianoAudioUrl = await moduleUrl('piano-audio', { './config': config });
const { PolyPianoAudio } = await import(await moduleUrl('poly-piano-audio', { './config': config, './piano-audio': pianoAudioUrl }));
const surfaceVision = await moduleUrl('surface-vision', { './config': config, './plane-geometry': planeGeometry });
const { surfaceFeatures, fitSurfaceHomography, robustSurfaceHomography, matchSurface, featureCoverage } = await import(surfaceVision);
const surfaceTracker = await moduleUrl('surface-tracker', { './config': config, './plane-geometry': planeGeometry, './surface-vision': surfaceVision });
const { SurfaceTracker } = await import(surfaceTracker);
const surfaceOverlay = await moduleUrl('surface-overlay', { './hand-overlay': handOverlay, './plane-geometry': planeGeometry });
const pianoOverlay = await moduleUrl('piano-overlay', { './config': config, './piano-layout': pianoLayout, './hand-overlay': handOverlay, './plane-geometry': planeGeometry });
const { createVisorControls } = await import(await moduleUrl('visor-controls'));
const { fitRectangle, createViewer } = await import(await moduleUrl('viewer', { './config': config, './hand-overlay': handOverlay, './piano-overlay': pianoOverlay, './plane-overlay': planeOverlay, './surface-overlay': surfaceOverlay }));

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function makeTrack() {
  return {
    readyState: 'live', label: 'Test camera', stopCount: 0,
    stop() { this.stopCount++; this.readyState = 'ended'; },
    getSettings() { return { facingMode: 'environment', width: 1280, height: 720 }; },
    addEventListener(name, callback) { if (name === 'ended') this.onEnded = callback; },
  };
}
function fixture(getUserMedia, play = async () => {}) {
  globalThis.window = { isSecureContext: true };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: { getUserMedia } } });
  const states = [];
  const video = { srcObject: null, pause() {}, play };
  return { video, states, camera: new CameraController(video, (state) => states.push(state)) };
}
function streamFor(track) { return { getTracks: () => [track], getVideoTracks: () => [track] }; }

test('detener durante permiso descarta y libera una captura tardía', async () => {
  const request = deferred();
  const track = makeTrack();
  const { camera, video, states } = fixture(() => request.promise);
  const pending = camera.start();
  camera.stop();
  assert.equal(states.at(-1).busy, true);
  request.resolve(streamFor(track));
  await pending;
  assert.equal(track.stopCount, 1);
  assert.equal(video.srcObject, null);
  assert.equal(states.at(-1).active, false);
  assert.equal(states.at(-1).busy, false);
});

test('inicio repetido no duplica solicitudes; detener permite una sesión nueva', async () => {
  let calls = 0;
  const tracks = [];
  const { camera, states } = fixture(async () => {
    calls++;
    const track = makeTrack(); tracks.push(track); return streamFor(track);
  });
  await Promise.all([camera.start(), camera.start()]);
  assert.equal(calls, 1);
  assert.equal(states.at(-1).active, true);
  camera.stop();
  assert.equal(tracks[0].stopCount, 1);
  await camera.start();
  assert.equal(calls, 2);
  camera.stop();
});

test('detener mientras play espera no reactiva la sesión', async () => {
  const playback = deferred();
  const track = makeTrack();
  const { camera, states, video } = fixture(async () => streamFor(track), () => playback.promise);
  const pending = camera.start();
  await Promise.resolve();
  camera.stop();
  playback.resolve();
  await pending;
  assert.equal(track.stopCount, 1);
  assert.equal(video.srcObject, null);
  assert.equal(states.at(-1).active, false);
});

test('permiso denegado produce error comprensible y permite reintentar', async () => {
  const { camera, states } = fixture(async () => { throw new DOMException('Denied', 'NotAllowedError'); });
  await camera.start();
  assert.match(states.at(-1).message, /Permiso denegado/);
  assert.equal(states.at(-1).busy, false);
  assert.equal(states.at(-1).active, false);
});

test('fallo de reproducción libera las pistas obtenidas', async () => {
  const track = makeTrack();
  const { camera, video, states } = fixture(async () => streamFor(track), async () => { throw new DOMException('Blocked', 'NotAllowedError'); });
  await camera.start();
  assert.equal(track.stopCount, 1);
  assert.equal(video.srcObject, null);
  assert.equal(states.at(-1).active, false);
});

test('pista terminada cierra la sesión y limpia el video', async () => {
  const track = makeTrack();
  const { camera, states, video } = fixture(async () => streamFor(track));
  await camera.start();
  track.readyState = 'ended'; track.onEnded();
  assert.equal(video.srcObject, null);
  assert.match(states.at(-1).message, /captura terminó/);
});

test('encuadre conserva proporciones en regiones verticales y horizontales', () => {
  assert.deepEqual(fitRectangle(1920, 1080, 400, 300), { x: 0, y: 37.5, width: 400, height: 225 });
  assert.deepEqual(fitRectangle(1080, 1920, 400, 300), { x: 115.625, y: 0, width: 168.75, height: 300 });
});

test('visor tiene un solo bucle; modo doble reutiliza la misma fuente y detener lo cancela', () => {
  const callbacks = new Map(); let next = 0;
  globalThis.window = { devicePixelRatio: 1 };
  globalThis.requestAnimationFrame = (fn) => { callbacks.set(++next, fn); return next; };
  globalThis.cancelAnimationFrame = (id) => callbacks.delete(id);
  globalThis.ResizeObserver = class { observe() {} };
  const calls = [];
  const video = { videoWidth: 1280, videoHeight: 720, readyState: 2, currentTime: 1, addEventListener() {} };
  const canvas = { width: 0, height: 0, getBoundingClientRect: () => ({ width: 800, height: 400 }), getContext: () => ({ fillRect() {}, drawImage: (...args) => calls.push(args) }) };
  const viewer = createViewer(video, canvas, () => {});
  viewer.start(); viewer.start();
  assert.equal(callbacks.size, 1);
  viewer.setSplit(true);
  const [id, frame] = callbacks.entries().next().value; callbacks.delete(id); frame(performance.now());
  assert.equal(calls.length, 2);
  assert.equal(calls[0][0], video); assert.equal(calls[1][0], video);
  assert.equal(calls[0][3], calls[1][3]); assert.equal(calls[0][4], calls[1][4]);
  assert.equal(callbacks.size, 1);
  viewer.stop(); assert.equal(callbacks.size, 0);
});


test('contexto inseguro no llega a solicitar cámara', async () => {
  let calls = 0;
  const { camera, states } = fixture(async () => { calls++; });
  window.isSecureContext = false;
  await camera.start();
  assert.equal(calls, 0);
  assert.match(states.at(-1).message, /HTTPS/);
});


test('cerrar durante carga de manos libera cualquier instancia tardía', async () => {
  const request = deferred(); let closed = 0; let signal;
  const states = [];
  const hands = new HandController((arg) => { signal = arg; return request.promise; }, (state) => states.push(state));
  hands.setCameraReady(true);
  const pending = hands.start();
  hands.stop();
  assert.equal(signal.aborted, true);
  request.resolve({ close() { closed++; }, detectForVideo() { throw new Error('No debe ejecutarse'); } });
  await pending;
  assert.equal(closed, 1);
  assert.equal(states.at(-1).phase, 'idle');
  assert.equal(states.at(-1).busy, false);
});

test('manos: una carga, pausa sin inferencia, reanudación monótona y cierre con cámara', async () => {
  let loads = 0, closed = 0; const timestamps = []; const states = [];
  const task = { close() { closed++; }, detectForVideo(image, timestamp) { timestamps.push(timestamp); return { landmarks: [[{ x: 0.2, y: 0.7, z: 0 }]] }; } };
  const hands = new HandController(async () => { loads++; return task; }, (state) => states.push(state));
  hands.setCameraReady(true);
  await Promise.all([hands.start(), hands.start()]);
  assert.equal(loads, 1);
  hands.detect({}, 100);
  hands.pause();
  assert.deepEqual(hands.detect({}, 200), []);
  assert.equal(timestamps.length, 1);
  assert.equal(states.at(-1).count, 0);
  await hands.start();
  hands.detect({}, 100);
  assert.ok(timestamps[1] > timestamps[0]);
  assert.equal(loads, 1);
  hands.setCameraReady(false);
  assert.equal(closed, 1);
  assert.equal(states.at(-1).phase, 'idle');
});

test('un fallo de inferencia cierra el modelo y muestra error recuperable', async () => {
  let closed = 0; const states = [];
  const hands = new HandController(async () => ({ close() { closed++; }, detectForVideo() { throw new Error('WASM test'); } }), (state) => states.push(state));
  hands.setCameraReady(true); await hands.start();
  assert.deepEqual(hands.detect({}, 1), []);
  assert.equal(closed, 1);
  assert.equal(states.at(-1).phase, 'error');
  assert.equal(states.at(-1).cameraReady, true);
  assert.match(states.at(-1).message, /WASM test/);
});

test('proyección respeta bandas, escala y origen de cada región sin espejo', () => {
  const fit = fitRectangle(1920, 1080, 400, 300);
  assert.deepEqual(projectPoint({ x: 0.25, y: 0.5 }, fit), { x: 100, y: 150 });
  assert.deepEqual(projectPoint({ x: 0.25, y: 0.5 }, { ...fit, x: fit.x + 416 }), { x: 516, y: 150 });
});

test('vista doble infiere una vez sobre el mismo fotograma que dibuja en ambos ojos', () => {
  const callbacks = new Map(); let next = 0; let inferences = 0;
  globalThis.window = { devicePixelRatio: 1 };
  globalThis.requestAnimationFrame = (fn) => { callbacks.set(++next, fn); return next; };
  globalThis.cancelAnimationFrame = (id) => callbacks.delete(id);
  globalThis.ResizeObserver = class { observe() {} };
  const snapshots = [];
  const snapshot = { width: 0, height: 0, getContext: () => ({ drawImage: (...args) => snapshots.push(args) }) };
  globalThis.document = { createElement: () => snapshot };
  const draws = [];
  const video = { videoWidth: 1280, videoHeight: 720, readyState: 2, currentTime: 1, addEventListener() {} };
  const canvas = { width: 0, height: 0, getBoundingClientRect: () => ({ width: 800, height: 400 }), getContext: () => ({ fillRect() {}, drawImage: (...args) => draws.push(args) }) };
  const viewer = createViewer(video, canvas, () => {});
  viewer.setProcessor((input) => { assert.equal(input, snapshot); inferences++; return []; });
  viewer.setSplit(true); viewer.start();
  const [id, frame] = callbacks.entries().next().value; callbacks.delete(id); frame(performance.now());
  assert.equal(inferences, 1);
  assert.equal(snapshots.length, 1);
  assert.equal(snapshots[0][0], video);
  assert.equal(draws.length, 2);
  assert.equal(draws[0][0], snapshot); assert.equal(draws[1][0], snapshot);
  assert.equal(snapshot.width, 640); assert.equal(snapshot.height, 360);
  viewer.stop();
});


function gestureHand(ratio, x = 0.5) {
  const hand = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.6, z: 0 }));
  hand[0] = { x: 0.5, y: 0.8, z: 0 };
  hand[9] = { x: 0.5, y: 0.6, z: 0 };
  hand[5] = { x: 0.4, y: 0.7, z: 0 };
  hand[17] = { x: 0.6, y: 0.7, z: 0 };
  hand[8] = { x, y: 0.43, z: 0 };
  hand[4] = { x: x + ratio * 0.2, y: 0.43, z: 0 };
  return hand;
}
function interactionFixture() {
  const states = [];
  const controller = new InteractionController((state) => states.push(state));
  controller.setAvailable(true);
  const sample = (ratio, time, x = 0.5) => controller.update(gestureHand(ratio, x), 1000, 1000, time);
  const confirm = (ratio, time, x = 0.5) => { sample(ratio, time, x); sample(ratio, time + 60, x); sample(ratio, time + 120, x); };
  return { controller, states, sample, confirm };
}

test('diez ciclos intencionales producen diez activaciones, sin repetir al sostener', () => {
  const { states, confirm, sample } = interactionFixture();
  for (let i = 0; i < 10; i++) {
    const t = i * 800;
    confirm(0.9, t); confirm(0.1, t + 200);
    sample(0.1, t + 400); sample(0.1, t + 500);
    assert.equal(states.at(-1).count, i + 1);
  }
});

test('cerrar fuera y entrar cerrado o entrar durante confirmación no activa', () => {
  const { states, confirm, sample } = interactionFixture();
  confirm(0.9, 0);
  confirm(0.1, 200, 0.1);
  sample(0.1, 400, 0.5);
  assert.equal(states.at(-1).count, 0);
  confirm(0.9, 500);
  sample(0.1, 700, 0.1); sample(0.1, 760, 0.5); sample(0.1, 820, 0.5);
  assert.equal(states.at(-1).count, 0);
});

test('recuperar mano ya cerrada tras pérdida exige nueva apertura', () => {
  const { controller, states, confirm } = interactionFixture();
  confirm(0.9, 0);
  controller.update(undefined, 1000, 1000, 200);
  confirm(0.1, 300);
  assert.equal(states.at(-1).count, 0);
  assert.equal(states.at(-1).phase, 'unarmed');
  confirm(0.9, 500); confirm(0.1, 700);
  assert.equal(states.at(-1).count, 1);
});

test('pausar, reactivar, deshabilitar y reiniciar contador no activan un pinch sostenido', () => {
  const { controller, states, confirm } = interactionFixture();
  confirm(0.9, 0); confirm(0.1, 200);
  controller.setAvailable(false); controller.setAvailable(true);
  confirm(0.1, 500); assert.equal(states.at(-1).count, 1);
  controller.setEnabled(false); controller.setEnabled(true);
  confirm(0.1, 800); assert.equal(states.at(-1).count, 1);
  controller.resetCount(); confirm(0.1, 1100);
  assert.equal(states.at(-1).count, 0);
});

test('la zona entre umbrales no libera el gesto ni repite activación', () => {
  const { states, confirm } = interactionFixture();
  confirm(0.9, 0); confirm(0.1, 200);
  confirm(0.4, 400); confirm(0.1, 600);
  assert.equal(states.at(-1).count, 1);
  assert.equal(states.at(-1).phase, 'pressed');
});

test('ruido de una muestra, tiempo duplicado y caída larga no confirman cierre', () => {
  const { states, confirm, sample } = interactionFixture();
  confirm(0.9, 0);
  sample(0.1, 200); sample(0.1, 200); sample(0.4, 260);
  assert.equal(states.at(-1).count, 0);
  sample(0.1, 300); sample(0.1, 1000); sample(0.1, 1120);
  assert.equal(states.at(-1).count, 0);
  assert.equal(states.at(-1).phase, 'unarmed');
});

test('relación de pinch se conserva al cambiar resolución y aspecto del mismo patrón en píxeles', () => {
  const hand = gestureHand(0.2);
  const expected = measurePinch(hand, 1000, 1000).ratio;
  const rectangular = hand.map((point) => ({ ...point, x: point.x / 2 }));
  assert.ok(Math.abs(measurePinch(rectangular, 2000, 1000).ratio - expected) < 1e-9);
  assert.ok(Math.abs(measurePinch(hand, 500, 500).ratio - expected) < 1e-9);
  assert.equal(measurePinch(hand.slice(0, 20), 1000, 1000), null);
  const invalid = hand.map((point) => ({ ...point })); invalid[8].x = NaN;
  assert.equal(measurePinch(invalid, 1000, 1000), null);
});

test('intervalo mínimo rechaza segundo cierre rápido sin activarse más tarde al sostenerlo', () => {
  const { states, confirm, sample } = interactionFixture();
  confirm(0.9, 0); confirm(0.1, 130); // activación t=250
  confirm(0.9, 260); confirm(0.1, 390); // intento t=510, antes de 400 ms
  sample(0.1, 650); sample(0.1, 800);
  assert.equal(states.at(-1).count, 1);
});


function audioFixture(resumeOverride) {
  const states = [], ramps = [], contexts = [], frequencies = [];
  function makeContext() {
    const gainParam = { value: 0, cancelScheduledValues() {}, setValueAtTime(value, at) { this.value = value; ramps.push(['set', value, at]); }, linearRampToValueAtTime(value, at) { this.value = value; ramps.push(['ramp', value, at]); } };
    const context = {
      state: 'suspended', currentTime: 0, destination: {}, onstatechange: null,
      oscillatorCount: 0, stopCount: 0, closeCount: 0,
      resume() { if (resumeOverride) return resumeOverride(this); this.state = 'running'; return Promise.resolve(); },
      async close() { this.state = 'closed'; this.closeCount++; },
      createGain() { return { gain: gainParam, connect() {}, disconnect() {} }; },
      createOscillator() { this.oscillatorCount++; return { type: '', frequency: { setValueAtTime(value) { frequencies.push(value); } }, connect() {}, disconnect() {}, start() {}, stop: () => { context.stopCount++; } }; },
    };
    contexts.push(context); return context;
  }
  return { states, ramps, contexts, frequencies, makeContext, piano: new PianoAudio((state) => states.push(state), makeContext) };
}

test('audio necesita activación; repetir pinch no duplica oscilador y liberar silencia', async () => {
  const { piano, states, contexts, ramps } = audioFixture();
  piano.noteOn(); assert.equal(contexts.length, 0);
  await piano.enable(); piano.noteOn(); piano.noteOn(); piano.holdGesture();
  assert.equal(contexts.length, 1); assert.equal(contexts[0].oscillatorCount, 1);
  assert.equal(states.at(-1).playing, true);
  piano.releaseGesture(); assert.equal(states.at(-1).playing, false);
  assert.equal(ramps.at(-1)[1], 0);
  await piano.disable(); assert.equal(contexts[0].closeCount, 1); assert.equal(contexts[0].stopCount, 1);
});

test('silencio se programa en el reloj de audio y sostener no supera tres segundos', async () => {
  const { piano, states, contexts, ramps } = audioFixture();
  await piano.enable(); piano.noteOn();
  assert.equal(ramps.at(-1)[1], 0);
  assert.ok(Math.abs(ramps.at(-1)[2] - 0.44) < 1e-9);
  contexts[0].currentTime = 2.9; piano.holdGesture();
  assert.ok(Math.abs(ramps.at(-1)[2] - 3.04) < 1e-9);
  contexts[0].currentTime = 3.1; piano.holdGesture();
  assert.equal(states.at(-1).playing, false);
  piano.holdGesture(); assert.equal(states.at(-1).playing, false);
  await piano.disable();
});

test('desactivar durante resume impide reactivar una sesión de audio tardía', async () => {
  const resume = deferred();
  const { piano, states, contexts } = audioFixture(() => resume.promise);
  const pending = piano.enable(); await piano.disable(); resume.resolve(); await pending;
  assert.equal(contexts[0].oscillatorCount, 0);
  assert.equal(states.at(-1).ready, false); assert.equal(states.at(-1).busy, false);
});

test('interrupción del contexto quita la nota y no la relanza al reanudar', async () => {
  const { piano, states, contexts, ramps } = audioFixture();
  await piano.enable(); piano.noteOn();
  contexts[0].state = 'suspended'; contexts[0].onstatechange();
  assert.equal(states.at(-1).playing, false); assert.equal(ramps.at(-1)[1], 0);
  contexts[0].state = 'running'; contexts[0].onstatechange();
  assert.equal(states.at(-1).playing, false);
  await piano.disable();
});

test('rechazo del permiso de audio se informa y volumen queda limitado', async () => {
  const { piano, states, contexts } = audioFixture(async () => { throw new Error('resume rejected'); });
  await piano.enable();
  assert.match(states.at(-1).message, /resume rejected/);
  assert.equal(contexts[0].closeCount, 1);
  piano.setVolume(2); assert.equal(states.at(-1).volume, 0.25);
  piano.setVolume(-1); assert.equal(states.at(-1).volume, 0);
});


// Imagen sintética: se rasteriza el diseño por una transformación proyectiva
// explícita. No representa sombras, desenfoque o calibración de una cámara real.
const markerTransform = [0.65, 0.08, 0.12, 0.03, 0.5, 0.18, 0.18, -0.08, 1];
function syntheticMarker({ pattern = true, missing = -1, brightness = 1, distractor = false } = {}) {
  const width = 320, height = 240;
  const data = new Uint8ClampedArray(width * height * 4);
  const [a,b,c,d,e,f,g,h,i] = markerTransform;
  // Inversa analítica, independiente del solver 8x8 que se está probando.
  const inverse = [e*i-f*h,c*h-b*i,b*f-c*e,f*g-d*i,a*i-c*g,c*d-a*f,d*h-e*g,b*g-a*h,a*e-b*d];
  const colors = [[208,0,192],[0,191,224],[0,168,68],[240,120,0]];
  const centers = [[0,0],[1,0],[1,1],[0,1]];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const sx = (x + .5) / width, sy = (y + .5) / height;
    const divisor = inverse[6]*sx + inverse[7]*sy + inverse[8];
    const u = (inverse[0]*sx + inverse[1]*sy + inverse[2])/divisor;
    const v = (inverse[3]*sx + inverse[4]*sy + inverse[5])/divisor;
    let color = [255,255,255];
    for (let k = 0; k < 4; k++) if (k !== missing && Math.hypot((u-centers[k][0])*280,(v-centers[k][1])*180) <= 23) color = colors[k];
    if (pattern) for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) {
      if ((row+col)%2===0 && Math.abs(u-(.3+col*.2)) <= .05 && Math.abs(v-(.3+row*.2)) <= 1/15) color = [0,0,0];
    }
    if (distractor && Math.hypot(x-285,y-30)<12) color = colors[0];
    const index = (y*width+x)*4;
    for (let k = 0; k < 3; k++) data[index+k] = Math.round(color[k]*brightness);
    data[index+3] = 255;
  }
  return { width, height, data };
}

test('homografía reproduce esquinas e interior de un plano en perspectiva', () => {
  const unit = [{x:0,y:0},{x:1,y:0},{x:1,y:1},{x:0,y:1}];
  const corners = unit.map((point) => projectPlane(markerTransform, point));
  const estimated = homographyFromQuad(corners);
  assert.ok(estimated);
  for (const point of [...unit,{x:.33,y:.67}]) {
    const expected = projectPlane(markerTransform,point), actual = projectPlane(estimated,point);
    assert.ok(Math.hypot(expected.x-actual.x,expected.y-actual.y)<1e-9);
  }
});

test('homografía rechaza referencias cruzadas, colineales y denominador singular', () => {
  assert.equal(isConvexQuad([{x:0,y:0},{x:1,y:1},{x:1,y:0},{x:0,y:1}]), false);
  assert.equal(homographyFromQuad([{x:0,y:0},{x:1,y:0},{x:2,y:0},{x:3,y:0}]), null);
  assert.equal(projectPlane([1,0,0,0,1,0,0,0,0],{x:.5,y:.5}), null);
});

test('detector encuentra cuatro referencias y patrón sintéticos bajo perspectiva', () => {
  const result = detectMarker(syntheticMarker());
  assert.equal(result.colorsFound,4); assert.ok(result.detection,result.message);
  const expected = projectPlane(markerTransform,{x:.5,y:.5});
  const actual = projectPlane(result.detection.homography,{x:.5,y:.5});
  assert.ok(Math.hypot(expected.x-actual.x,expected.y-actual.y)<.015);
});

test('detector no acepta solo colores sin patrón ni referencia parcialmente tapada', () => {
  const noPattern = detectMarker(syntheticMarker({pattern:false}));
  assert.equal(noPattern.colorsFound,4); assert.equal(noPattern.detection,null);
  const occluded = detectMarker(syntheticMarker({missing:2}));
  assert.equal(occluded.colorsFound,3); assert.equal(occluded.detection,null);
});

test('detector tolera atenuación sintética moderada y un distractor de color', () => {
  for (const options of [{brightness:.7},{distractor:true}]) {
    const result = detectMarker(syntheticMarker(options));
    assert.ok(result.detection,result.message);
  }
});

test('seguimiento exige tres muestras distintas, oculta al perder y reconfirma', () => {
  const states = [], tracker = new PlaneTracker((state) => states.push(state));
  const result = detectMarker(syntheticMarker());
  tracker.accept(result,0,1); tracker.accept(result,0,1);
  assert.equal(states.length,1); assert.equal(states.at(-1).detection,null);
  tracker.accept(result,100,1); tracker.accept(result,200,1);
  assert.equal(states.at(-1).phase,'tracking');
  tracker.accept({detection:null,colorsFound:3,message:'Falta color'},300,1);
  assert.equal(states.at(-1).phase,'lost'); assert.equal(states.at(-1).detection,null);
  tracker.accept(result,400,1); assert.equal(states.at(-1).phase,'acquiring');
  tracker.reset(); assert.equal(states.at(-1).phase,'off');
});

test('un hueco largo o salto de referencia desarma confirmación de plano', () => {
  const states = [], tracker = new PlaneTracker((state) => states.push(state));
  const result = detectMarker(syntheticMarker());
  tracker.accept(result,0,1); tracker.accept(result,100,1); tracker.accept(result,200,1);
  tracker.accept(result,1000,1); assert.equal(states.at(-1).phase,'acquiring');
  const moved = { ...result, detection: { ...result.detection, corners: result.detection.corners.map((point)=>({x:point.x+.2,y:point.y})) } };
  tracker.accept(moved,1100,1); assert.equal(states.at(-1).phase,'acquiring');
});


test('inversa de homografía recupera coordenadas de plano, incluso fuera del marcador', () => {
  const inverse = invertHomography(markerTransform);
  assert.ok(inverse);
  for (const point of [{x:0,y:0},{x:.3,y:.7},{x:1.4,y:.5},{x:-.2,y:1.2}]) {
    const image = projectPlane(markerTransform,point);
    const back = projectPlane(inverse,image);
    assert.ok(Math.hypot(point.x-back.x,point.y-back.y)<1e-9);
  }
  assert.equal(invertHomography([1,0,0,0,0,0,0,0,1]),null);
});

test('selección registrada usa coordenadas del plano conservando cursor en imagen', () => {
  const states = [], controller = new InteractionController((state)=>states.push(state));
  const h = [.25,.05,.3,.02,.3,.1,.04,.1,1], inverse = invertHomography(h);
  const target = {x:1.1,y:.25,width:.6,height:.5};
  const image = projectPlane(h,{x:1.4,y:.5});
  const sample = (ratio,time) => {
    const hand = gestureHand(ratio,image.x);
    hand[8].y=image.y; hand[4].y=image.y;
    const mapped = projectPlane(inverse,hand[8]);
    controller.update(hand,1000,1000,time,mapped,target);
  };
  controller.setAvailable(true);
  for (const time of [0,60,120]) sample(.9,time);
  assert.equal(states.at(-1).hovering,true);
  assert.ok(Math.abs(states.at(-1).cursor.x-image.x)<1e-9);
  for (const time of [200,260,320]) sample(.1,time);
  assert.equal(states.at(-1).count,1);
});

test('perder referencia libera el gesto y recuperar cerrado no activa Do4 registrado', () => {
  const {controller,states,confirm} = interactionFixture();
  confirm(.9,0); confirm(.1,200);
  controller.setAvailable(false);
  assert.equal(states.at(-1).cursor,null);
  assert.equal(states.at(-1).available,false);
  controller.setAvailable(true); confirm(.1,500);
  assert.equal(states.at(-1).count,1);
  assert.equal(states.at(-1).phase,'unarmed');
});

test('proyección inválida desarma sin activar ni convertir coordenadas incorrectas en hover', () => {
  const {controller,states,confirm} = interactionFixture();
  confirm(.9,0);
  controller.update(gestureHand(.1),1000,1000,200,null);
  assert.equal(states.at(-1).phase,'unarmed');
  assert.equal(states.at(-1).count,0);
  assert.equal(states.at(-1).hovering,false);
});


// Cadena de índice sintética: articulaciones con ángulos conocidos en y/z.
function indexHand(pip = 180, dip = 180, x = .5) {
  const hand = Array.from({length:21},()=>({x:.5,y:.65,z:0}));
  const theta=(180-pip)*Math.PI/180, phi=(180-dip)*Math.PI/180;
  hand[0]={x:.5,y:.85,z:0}; hand[9]={x:.5,y:.65,z:0}; hand[17]={x:.65,y:.65,z:0};
  hand[5]={x,y:.6,z:0}; hand[6]={x,y:.5,z:0};
  hand[7]={x,y:.5-.08*Math.cos(theta),z:.08*Math.sin(theta)};
  hand[8]={x,y:hand[7].y-.06*Math.cos(theta+phi),z:hand[7].z+.06*Math.sin(theta+phi)};
  hand[4]={x:.1,y:.8,z:0};
  return hand;
}
function fingerFixture() {
  const states=[];
  const controller=new FingerPianoController((state)=>states.push(state)); controller.setAvailable(true);
  const sample=(key,down,time)=>{
    const rect=keyRectangle(key,miniPianoConfig.fixed), x=rect.x+rect.width/2;
    controller.update(indexHand(down?120:180,down?150:180,x),1000,1000,time);
  };
  const confirm=(key,down,time)=>{sample(key,down,time);sample(key,down,time+100);};
  return {controller,states,sample,confirm};
}

test('visor: botón oculta todo, toque revela y más toques o tiempo no vuelven a ocultar', () => {
  const visibility=[]; const original=globalThis.setTimeout;
  globalThis.setTimeout=()=>{throw new Error('No debe programar ocultación automática');};
  try {
    const controls=createVisorControls((visible)=>visibility.push(visible));
    controls.setCameraReady(true); controls.setExpanded(true);
    controls.hide(); assert.equal(visibility.at(-1),false);
    controls.show(); assert.equal(visibility.at(-1),true);
    controls.show(); controls.setCameraReady(true);
    assert.equal(visibility.at(-1),true);
    controls.hide(); assert.equal(visibility.at(-1),false);
    controls.setCameraReady(true); assert.equal(visibility.at(-1),false);
    controls.setCameraReady(false); assert.equal(visibility.at(-1),true);
    controls.hide(); assert.equal(visibility.at(-1),true);
  } finally { globalThis.setTimeout=original; }
});

test('cada tecla es seleccionable en modo fijo y registrado; huecos no seleccionan', () => {
  for(const row of [miniPianoConfig.fixed,miniPianoConfig.registered]) {
    for(let i=0;i<5;i++) {
      const rect=keyRectangle(i,row);
      assert.equal(keyAtPoint({x:rect.x+rect.width/2,y:rect.y+rect.height/2},row),i);
    }
    assert.equal(keyAtPoint({x:row.x,y:row.y+.1},row),null);
    assert.equal(keyAtPoint({x:row.x+row.width+.1,y:row.y+.1},row),null);
  }
});

test('flexión mide ángulos conocidos y no cambia al trasladar o rotar rígidamente la mano', () => {
  const hand=indexHand(130,160);
  const expected=measureIndexFlexion(hand,1000,1000).angle;
  assert.ok(Math.abs(expected-137.5)<1e-8);
  const moved=hand.map(({x,y,z})=>({x:x+.03,y:y-.02,z:z+.1}));
  assert.ok(Math.abs(measureIndexFlexion(moved,1000,1000).angle-expected)<1e-8);
  const rotated=hand.map(({x,y,z})=>({x:.5+(x-.5)*Math.cos(.2)-(y-.5)*Math.sin(.2),y:.5+(x-.5)*Math.sin(.2)+(y-.5)*Math.cos(.2),z}));
  assert.ok(Math.abs(measureIndexFlexion(rotated,1000,1000).angle-expected)<1e-8);
  assert.equal(measureIndexFlexion(hand.slice(0,20),1000,1000),null);
});

test('measureFingerFlexion EMA smoothing reduces jitter', () => {
  const hand = indexHand(130, 160);
  const angles = [];
  for (let i = 0; i < 10; i++) {
    // Add small random noise to landmarks
    const noisy = hand.map(p => ({ x: p.x + (Math.random()-0.5)*0.002, y: p.y + (Math.random()-0.5)*0.002, z: p.z }));
    const m = measureFingerFlexion(noisy, 1000, 1000, 'index');
    angles.push(m.angle);
  }
  const mean = angles.reduce((s, a) => s + a, 0) / angles.length;
  const variance = angles.reduce((s, a) => s + Math.pow(a - mean, 2), 0) / angles.length;
  // EMA should reduce variance significantly vs raw
  assert.ok(variance < 25); // Raw variance typically ~50+
});

test('minimum press duration rejects flicker press', () => {
  const states = [];
  const controller = new FingerPianoController(state => states.push(state));
  controller.setAvailable(true);
  controller.calibrate(0);
  
  // Extend → quick flex/extend within 100ms (flicker)
  for (const t of [100, 200, 300]) controller.update(indexHand(180, 180, 0.5), 1000, 1000, t);
  for (const t of [400, 450]) controller.update(indexHand(120, 150, 0.5), 1000, 1000, t); // brief press
  for (const t of [500, 600]) controller.update(indexHand(180, 180, 0.5), 1000, 1000, t); // release
  
  // Should NOT register press (too short)
  assert.equal(states.at(-1).count, 0);
  assert.equal(states.at(-1).pressedKey, null);
});

test('se pueden pulsar las cinco notas y sostener flexión no repite ni desliza a otra', () => {
  const {states,confirm,sample}=fingerFixture();
  for(let key=0;key<5;key++) {
    const t=key*700; confirm(key,false,t); confirm(key,true,t+200); sample(key,true,t+400);
    assert.equal(states.at(-1).count,key+1); assert.equal(states.at(-1).pressedKey,key);
  }
  assert.deepEqual(states.at(-1).counts,[1,1,1,1,1]);
  sample(0,true,3400); sample(0,true,3500);
  assert.equal(states.at(-1).pressedKey,null); assert.equal(states.at(-1).count,5);
});

test('mover el índice extendido o juntar pulgar e índice no pulsa notas', () => {
  const {controller,states}=fingerFixture();
  for(let i=0;i<8;i++) {
    const hand=indexHand(180,180,.2+i*.06); hand[4]={...hand[8]};
    controller.update(hand,1000,1000,i*100);
  }
  assert.equal(states.at(-1).count,0); assert.equal(states.at(-1).phase,'ready');
});

test('pérdida, pausa, desactivar y proyección inválida exigen extender de nuevo', () => {
  const {controller,states,confirm}=fingerFixture();
  confirm(2,false,0); confirm(2,true,200); assert.equal(states.at(-1).count,1);
  controller.update(undefined,1000,1000,400); confirm(2,true,500);
  assert.equal(states.at(-1).count,1); assert.equal(states.at(-1).pressedKey,null);
  controller.setAvailable(false); controller.setAvailable(true); confirm(2,true,800);
  assert.equal(states.at(-1).count,1);
  controller.setEnabled(false); controller.setEnabled(true); confirm(2,true,1100);
  assert.equal(states.at(-1).count,1);
  controller.update(indexHand(),1000,1000,1300,null);
  assert.equal(states.at(-1).phase,'unarmed');
});

test('muestras repetidas, flexión aislada y salto de tiempo no confirman pulsación', () => {
  const {controller,states,confirm,sample}=fingerFixture();
  confirm(1,false,0); sample(1,true,200); sample(1,true,200);
  assert.equal(states.at(-1).count,0);
  sample(1,false,300); sample(1,true,400); sample(1,true,1000);
  assert.equal(states.at(-1).count,0); assert.equal(states.at(-1).phase,'unarmed');
  controller.resetCount(); assert.equal(states.at(-1).count,0);
});

test('calibrar reposo requiere muestras estables y permite flexionar desde postura propia', () => {
  const states=[],controller=new FingerPianoController((state)=>states.push(state)); controller.setAvailable(true);
  controller.calibrate(0); assert.equal(states.at(-1).calibrated,false);
  const rect=keyRectangle(2,miniPianoConfig.fixed),x=rect.x+rect.width/2;
  for(const t of [0,100,200]) controller.update(indexHand(150,165,x),1000,1000,t);
  controller.calibrate(250); assert.equal(states.at(-1).calibrated,true);
  assert.ok(Math.abs(states.at(-1).baselineAngle-153.75)<1e-8);
  for(const t of [300,400]) controller.update(indexHand(150,165,x),1000,1000,t);
  for(const t of [500,600]) controller.update(indexHand(115,140,x),1000,1000,t);
  assert.equal(states.at(-1).count,1); assert.equal(states.at(-1).pressedKey,2);
});

test('audio selecciona cinco frecuencias conservando una sola voz', async () => {
  const {piano,states,contexts,frequencies}=audioFixture(); await piano.enable();
  for(let i=0;i<5;i++) {
    piano.noteOn('gesture',i);
    assert.equal(states.at(-1).noteIndex,i); assert.equal(frequencies.at(-1),miniPianoConfig.keys[i].frequencyHz);
    piano.noteOn('gesture',(i+1)%5); assert.equal(states.at(-1).noteIndex,i);
    piano.releaseGesture();
  }
  assert.equal(contexts[0].oscillatorCount,1); await piano.disable();
});


test('bajar el índice desde su base con articulaciones IP rectas también pulsa', () => {
  const states=[], controller=new FingerPianoController((state)=>states.push(state)); controller.setAvailable(true);
  const row=miniPianoConfig.fixed, rect=keyRectangle(2,row), x=rect.x+rect.width/2;
  const raised=indexHand(180,180,x);
  controller.update(raised,1000,1000,0); controller.update(raised,1000,1000,100);
  const lowered=raised.map((point)=>({...point})), origin=raised[5], theta=Math.PI/4;
  for(const i of [6,7,8]) {
    const dy=raised[i].y-origin.y;
    lowered[i].y=origin.y+dy*Math.cos(theta); lowered[i].z=-dy*Math.sin(theta);
  }
  controller.update(lowered,1000,1000,200); controller.update(lowered,1000,1000,300);
  assert.equal(states.at(-1).pressedKey,2); assert.equal(states.at(-1).count,1);
});


test('separar lateralmente el índice manteniendo sus articulaciones rectas no es un golpe', () => {
  const hand=indexHand(), pivot=hand[5], theta=.4;
  const lateral=hand.map((point)=>({...point}));
  for(const i of [6,7,8]) {
    const dx=hand[i].x-pivot.x,dy=hand[i].y-pivot.y;
    lateral[i].x=pivot.x+dx*Math.cos(theta)-dy*Math.sin(theta);
    lateral[i].y=pivot.y+dx*Math.sin(theta)+dy*Math.cos(theta);
  }
  assert.ok(Math.abs(measureIndexFlexion(lateral,1000,1000).angle-measureIndexFlexion(hand,1000,1000).angle)<1e-8);
});


function fullHand(down = [], wristX = .25) {
  const hand = Array.from({length:21},()=>({x:.5,y:.65,z:0}));
  hand[0] = {x:wristX,y:.85,z:0};
  pianoFingers.forEach((finger, i)=>{
    const rect=keyRectangle(i,miniPianoConfig.fixed),x=rect.x+rect.width/2;
    const [a,b,c,d]=finger.joints, theta=down.includes(i)?Math.PI/3:0,phi=down.includes(i)?Math.PI/6:0;
    hand[a]={x,y:.6,z:0}; hand[b]={x,y:.5,z:0};
    hand[c]={x,y:.5-.08*Math.cos(theta),z:.08*Math.sin(theta)};
    hand[d]={x,y:hand[c].y-.06*Math.cos(theta+phi),z:hand[c].z+.06*Math.sin(theta+phi)};
  });
  return hand;
}
function multiFixture() {
  const states=[], controller=new MultiHandPianoController((state)=>states.push(state));
  controller.setAvailable(true);
  const sample=(hands,t,project=undefined,row=miniPianoConfig.fixed)=>controller.update(hands,1000,1000,t,project,row);
  return {states,controller,sample};
}
test('cada dedo, incluido pulgar, mide su propia cadena sin depender del índice',()=>{
  for(let i=0;i<5;i++) {
    const hand=fullHand([i]);
    for(let j=0;j<5;j++) {
      const m=measureFingerFlexion(hand,1000,1000,pianoFingers[j].id);
      assert.ok(m); assert.ok(Math.abs(m.angle-(i===j?127.5:180))<1e-7);
      assert.equal(m.cursor.x,hand[pianoFingers[j].joints[3]].x);
    }
  }
});
test('dos manos permiten diez pulsaciones independientes sin repetir al sostener',()=>{
  const {states,sample}=multiFixture();
  for(const t of [0,100]) sample([fullHand([], .25),fullHand([], .75)],t);
  for(const t of [200,300,400]) sample([fullHand([0,1,2,3,4], .25),fullHand([0,1,2,3,4], .75)],t);
  assert.equal(states.at(-1).count,10); assert.deepEqual(states.at(-1).counts,[2,2,2,2,2]);
  assert.equal(states.at(-1).fingers.filter((f)=>f.pressedKey!==null).length,10);
  sample([fullHand([1,2,3,4], .25),fullHand([0,1,2,3,4], .75)],500);
  assert.equal(states.at(-1).fingers.find((f)=>f.id==='0:thumb').pressedKey,null);
  assert.equal(states.at(-1).fingers.find((f)=>f.id==='1:thumb').pressedKey,0);
});
test('cambiar el orden de resultados no intercambia estados ni dispara notas',()=>{
  const {states,sample}=multiFixture();
  for(const t of [0,100]) sample([fullHand([], .25),fullHand([], .75)],t);
  for(const t of [200,300]) sample([fullHand([1], .25),fullHand([2], .75)],t);
  sample([fullHand([2], .75),fullHand([1], .25)],400);
  assert.equal(states.at(-1).count,2);
  assert.equal(states.at(-1).fingers.find((f)=>f.id==='0:index').pressedKey,1);
  assert.equal(states.at(-1).fingers.find((f)=>f.id==='1:middle').pressedKey,2);
});
test('perder una mano libera solo esa mano; recuperarla doblada exige elevar',()=>{
  const {states,sample}=multiFixture();
  for(const t of [0,100]) sample([fullHand([], .25),fullHand([], .75)],t);
  for(const t of [200,300]) sample([fullHand([1], .25),fullHand([2], .75)],t);
  sample([fullHand([2], .75)],400);
  assert.equal(states.at(-1).fingers.find((f)=>f.id==='0:index').pressedKey,null);
  assert.equal(states.at(-1).fingers.find((f)=>f.id==='1:middle').pressedKey,2);
  for(const t of [500,600]) sample([fullHand([1], .25),fullHand([2], .75)],t);
  assert.equal(states.at(-1).count,2);
});
test('cruce ambiguo y pausa desarman todos los dedos y liberan notas',()=>{
  const {states,sample,controller}=multiFixture();
  for(const t of [0,100]) sample([fullHand([], .25),fullHand([], .75)],t);
  for(const t of [200,300]) sample([fullHand([1], .25),fullHand([2], .75)],t);
  sample([fullHand([1],.46),fullHand([2],.54)],400);
  assert.ok(states.at(-1).fingers.every((f)=>f.pressedKey===null));
  assert.match(states.at(-1).message,/próximas/);
  controller.setAvailable(false); controller.setAvailable(true);
  for(const t of [500,600]) sample([fullHand([1],.25),fullHand([2],.75)],t);
  assert.equal(states.at(-1).count,2);
});
test('registro transforma cada punta y proyección inválida libera todos los dedos',()=>{
  const {states,sample}=multiFixture(); let calls=0;
  const map=(point)=>{calls++; const i=keyAtPoint(point,miniPianoConfig.fixed),r=keyRectangle(i,miniPianoConfig.registered);return {x:r.x+r.width/2,y:r.y+r.height/2};};
  for(const t of [0,100]) sample([fullHand([], .25),fullHand([], .75)],t,map,miniPianoConfig.registered);
  for(const t of [200,300]) sample([fullHand([0,1,2,3,4], .25),fullHand([0,1,2,3,4], .75)],t,map,miniPianoConfig.registered);
  assert.equal(calls,40); assert.equal(states.at(-1).count,10);
  sample([fullHand([1], .25),fullHand([2], .75)],400,()=>null,miniPianoConfig.registered);
  assert.ok(states.at(-1).fingers.every((f)=>f.pressedKey===null));
});
test('calibración es individual y se descarta al cambiar identidad',()=>{
  const {states,sample,controller}=multiFixture();
  for(const t of [0,100,200]) sample([fullHand([], .25),fullHand([], .75)],t);
  controller.calibrate(250);
  assert.equal(states.at(-1).fingers.filter((f)=>f.calibrated).length,10);
  sample([],300); sample([fullHand([], .25)],400);
  assert.ok(states.at(-1).fingers.filter((f)=>f.cursor).every((f)=>!f.calibrated));
  controller.resetCount(); assert.equal(states.at(-1).count,0);
});
test('audio polifónico comparte contexto, limita ganancia y conserva nota con dos dedos',async()=>{
  const fixture=audioFixture(), states=[];
  const audio=new PolyPianoAudio((state)=>states.push(state),fixture.makeContext);
  await audio.enable();
  assert.equal(fixture.contexts.length,1); assert.equal(fixture.contexts[0].oscillatorCount,5);
  const finger=(id,key)=>({id,enabled:true,available:true,pressedKey:key});
  audio.sync([finger('a',0),finger('b',0),finger('c',2)]);
  assert.deepEqual(states.at(-1).notes,[0,2]);
  audio.sync([finger('b',0)]); assert.deepEqual(states.at(-1).notes,[0]);
  audio.setVolume(.25);
  assert.ok(fixture.ramps.filter(([kind,value])=>kind==='ramp'&&value>0).every(([,value])=>value<=.05));
  audio.sync([]); assert.deepEqual(states.at(-1).notes,[]);
  await audio.disable(); assert.equal(fixture.contexts[0].closeCount,1); assert.equal(fixture.contexts[0].stopCount,5);
});
test('audio de varias voces no vuelve a sonar tras límite con dedo sostenido',async()=>{
  const fixture=audioFixture(),states=[],audio=new PolyPianoAudio((state)=>states.push(state),fixture.makeContext);
  await audio.enable(); const finger={enabled:true,available:true,pressedKey:1};
  audio.sync([finger]); fixture.contexts[0].currentTime=3.1;
  audio.sync([finger]); audio.sync([finger]); assert.deepEqual(states.at(-1).notes,[]);
  audio.sync([]); audio.sync([finger]); assert.deepEqual(states.at(-1).notes,[1]);
  await audio.disable();
});
test('desactivar audio polifónico durante carga no deja contexto ni voces tardías',async()=>{
  const pending=deferred(),fixture=audioFixture(()=>pending.promise),states=[];
  const audio=new PolyPianoAudio((state)=>states.push(state),fixture.makeContext);
  const start=audio.enable(); await audio.disable(); pending.resolve(); await start;
  assert.equal(fixture.contexts[0].oscillatorCount,0); assert.equal(fixture.contexts[0].closeCount,1);
  assert.equal(states.at(-1).ready,false); assert.deepEqual(states.at(-1).notes,[]);
});


test('interrumpir contexto compartido silencia todas las voces y exige nueva pulsación',async()=>{
  const fixture=audioFixture(),states=[],audio=new PolyPianoAudio((state)=>states.push(state),fixture.makeContext);
  await audio.enable(); const fingers=[0,1,2].map((key)=>({enabled:true,available:true,pressedKey:key}));
  audio.sync(fingers); assert.equal(states.at(-1).notes.length,3);
  const context=fixture.contexts[0]; context.state='suspended'; context.onstatechange();
  assert.deepEqual(states.at(-1).notes,[]); assert.equal(states.at(-1).ready,false);
  context.state='running'; context.onstatechange(); audio.sync(fingers);
  assert.deepEqual(states.at(-1).notes,[]);
  audio.sync([]); audio.sync(fingers); assert.equal(states.at(-1).notes.length,3);
  await audio.disable();
});


test('ambos SVG conservan cinco teclas alineadas con el perfil de registro',async()=>{
  for(const reference of Object.values(pianoReferences)) {
    const svg=await readFile(new URL(`../public${reference.svg}`,import.meta.url),'utf8');
    const keys=[...svg.matchAll(/<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"[^>]*fill="#f5f7fa"/g)];
    assert.equal(keys.length,5);
    keys.forEach((match,i)=>{
      const r=keyRectangle(i,reference.row),{origin,axes}=reference;
      const expected=[origin.x+axes.x*r.x,origin.y+axes.y*r.y,axes.x*r.width,axes.y*r.height];
      match.slice(1).forEach((value,j)=>assert.ok(Math.abs(Number(value)-expected[j])<.001));
    });
  }
});
test('un único resultado de inferencia conserva hasta dos manos y sus 42 puntos',async()=>{
  let calls=0;const states=[];
  const hands=new HandController(async()=>({close(){},detectForVideo(){calls++;return {landmarks:[fullHand([], .25),fullHand([], .75),fullHand()]};}}),(state)=>states.push(state));
  hands.setCameraReady(true);await hands.start();
  const result=hands.detect({},100);
  assert.equal(calls,1);assert.equal(result.length,2);assert.equal(result.flat().length,42);assert.equal(states.at(-1).count,2);
  hands.stop();
});
test('cierre tardío de contexto anterior no borra una sesión nueva de audio',async()=>{
  const fixture=audioFixture(),states=[],audio=new PolyPianoAudio((state)=>states.push(state),fixture.makeContext);
  await audio.enable();const close=deferred(),first=fixture.contexts[0];
  first.close=()=>{first.state='closed';return close.promise;};
  const closing=audio.disable();await audio.enable();close.resolve();await closing;
  assert.equal(states.at(-1).ready,true);
  audio.sync([{enabled:true,available:true,pressedKey:2}]);assert.deepEqual(states.at(-1).notes,[2]);
  await audio.disable();
});
test('una muñeca equidistante de dos identidades libera sin escoger arbitrariamente',()=>{
  const {states,sample}=multiFixture();
  for(const t of [0,100]) sample([fullHand([], .4),fullHand([], .6)],t);
  for(const t of [200,300]) sample([fullHand([1], .4),fullHand([2], .6)],t);
  sample([fullHand([1], .5)],400);
  assert.match(states.at(-1).message,/ambigua/);
  assert.ok(states.at(-1).fingers.every((f)=>f.pressedKey===null));
});


// Rasterizador mínimo de formas del SVG propio para pruebas de referencia.
// Ignora textos/bordes decorativos: la comprobación adicional con librsvg se
// registra aparte. Lee las posiciones del recurso real, no una copia del diseño.
async function integratedImage({quad,missingColor,pattern=true,brightness=1}={}) {
  const svg=await readFile(new URL('../public/piano-plano.svg',import.meta.url),'utf8');
  const shapes=[...svg.matchAll(/<(rect|circle)\b([^>]+)>/g)].map((match)=>{
    const attrs=Object.fromEntries([...match[2].matchAll(/([\w-]+)="([^"]+)"/g)].map((m)=>[m[1],m[2]]));
    return {kind:match[1],...attrs};
  });
  const frame=quad??[{x:.06,y:.06},{x:.94,y:.06},{x:.94,y:.94},{x:.06,y:.94}];
  const h=homographyFromQuad(frame),inverse=invertHomography(h);
  const width=320,height=200,data=new Uint8ClampedArray(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++) {
    const point=projectPlane(inverse,{x:(x+.5)/width,y:(y+.5)/height});
    const sx=point.x*700,sy=point.y*360;
    let fill='white';
    for(const shape of shapes) {
      if(shape.fill===missingColor || (!pattern&&shape.fill==='black'))continue;
      const inside=shape.kind==='circle'?Math.hypot(sx-Number(shape.cx),sy-Number(shape.cy))<=Number(shape.r)
        :sx>=Number(shape.x??0)&&sx<=Number(shape.x??0)+Number(shape.width)&&sy>=Number(shape.y??0)&&sy<=Number(shape.y??0)+Number(shape.height);
      if(inside)fill=shape.fill;
    }
    const color=fill==='white'?[255,255,255]:fill==='black'?[0,0,0]:[1,3,5].map((i)=>parseInt(fill.slice(i,i+2),16));
    const index=(y*width+x)*4; color.forEach((v,c)=>data[index+c]=Math.round(v*brightness));data[index+3]=255;
  }
  return {image:{width,height,data},h};
}
test('panel integrado del SVG se detecta con su patrón y rechaza perfil lateral',async()=>{
  const {image}=await integratedImage();
  assert.ok(detectMarker(image,'inverse').detection);
  assert.equal(detectMarker(image,'checker').detection,null);
  assert.equal(detectMarker(syntheticMarker(),'inverse').detection,null);
});
test('piano integrado conserva selección y proyección bajo perspectiva moderada',async()=>{
  const {image,h}=await integratedImage({quad:[{x:.1,y:.1},{x:.91,y:.16},{x:.86,y:.94},{x:.15,y:.87}]});
  const detection=detectMarker(image,'inverse').detection;assert.ok(detection);
  const reference=pianoReferences.integrated,inverse=invertHomography(detection.homography);
  for(let key=0;key<5;key++) {
    const r=keyRectangle(key,reference.row),uv={x:r.x+r.width/2,y:r.y+r.height/2};
    const expected=projectPlane(h,{x:(50+600*uv.x)/700,y:(30+80*uv.y)/360});
    const actual=projectPlane(detection.homography,uv);
    assert.ok(Math.hypot(expected.x-actual.x,expected.y-actual.y)<.025);
    assert.equal(keyAtPoint(projectPlane(inverse,expected),reference.row),key);
  }
});
test('ocultar color o patrón del panel integrado impide conservar registro',async()=>{
  for(const options of [{missingColor:'#00a844'},{pattern:false}]) {
    const {image}=await integratedImage(options);assert.equal(detectMarker(image,'inverse').detection,null);
  }
  const {image}=await integratedImage({brightness:.7});assert.ok(detectMarker(image,'inverse').detection);
});
test('nuevo SVG aumenta superficie relativa de teclas respecto al lateral',()=>{
  const area=(reference,w,h)=>reference.row.width*reference.axes.x*reference.row.height*reference.axes.y/(w*h);
  const current=area(pianoReferences.integrated,700,360),previous=area(pianoReferences.lateral,700,320);
  assert.ok(current>.5); assert.ok(current>previous*3);
});


test('cambiar patrón invalida inmediatamente la referencia y exige tres muestras nuevas',async()=>{
  const previous=globalThis.document,states=[];
  let image=syntheticMarker();
  globalThis.document={createElement(){return {getContext(){return {drawImage(){},getImageData(){return image;}};}};}};
  try {
    const plane=createPlaneProcessor((state)=>states.push(state));
    for(const t of [0,100,200])plane.process(image,t);
    assert.equal(states.at(-1).phase,'tracking');
    plane.setPattern('inverse');assert.equal(states.at(-1).detection,null);assert.equal(states.at(-1).phase,'off');
    image=(await integratedImage()).image;
    plane.process(image,300);assert.equal(states.at(-1).phase,'acquiring');
    plane.process(image,400);assert.equal(states.at(-1).detection,null);
    plane.process(image,500);assert.equal(states.at(-1).phase,'tracking');
    plane.setPattern('checker');assert.equal(states.at(-1).detection,null);
    plane.process(image,600);assert.equal(states.at(-1).detection,null);
  } finally {globalThis.document=previous;}
});


const surfaceQuad=[{x:.15,y:.15},{x:.85,y:.15},{x:.85,y:.85},{x:.15,y:.85}];
// Textura procedural determinista: no fotografías ni imágenes del estudiante.
function texturedSurface(transform=[1,0,0,0,1,0,0,0,1],brightness=1) {
  const width=160,height=120,source=new Float32Array(width*height);let seed=21;
  for(let i=0;i<source.length;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;source[i]=50+(seed>>>24)*.6;}
  // Limitar frecuencias antes de deformar: ruido blanco puro no permite una
  // reconstrucción subpíxel estable tras dos interpolaciones. La reducción
  // Canvas de la entrada real también filtra la imagen.
  const blurred=new Float32Array(source.length);
  for(let y=1;y<height-1;y++)for(let x=1;x<width-1;x++){
    let sum=0;
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++)sum+=source[(y+dy)*width+x+dx]*(dx===0?2:1)*(dy===0?2:1);
    blurred[y*width+x]=sum/16;
  }
  source.set(blurred);
  const pixels=new Float32Array(source.length),inv=invertHomography(transform);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const p=projectPlane(inv,{x:x/width,y:y/height}),sx=p.x*width,sy=p.y*height,ix=Math.floor(sx),iy=Math.floor(sy),dx=sx-ix,dy=sy-iy;
    if(ix<0||iy<0||ix>=width-1||iy>=height-1){pixels[y*width+x]=0;continue;}
    const i=iy*width+ix;
    pixels[y*width+x]=brightness*(source[i]*(1-dx)*(1-dy)+source[i+1]*dx*(1-dy)+source[i+width]*(1-dx)*dy+source[i+width+1]*dx*dy);
  }
  return {width,height,pixels};
}
function surfaceFixture(image=texturedSurface()) {
  const states=[],tracker=new SurfaceTracker((state)=>states.push(state));
  tracker.accept(image,0);assert.equal(tracker.beginSelection(),true);
  surfaceQuad.forEach((p)=>tracker.addCorner(p,100));
  return {states,tracker};
}
test('superficie lisa se rechaza y textura distribuida permite seleccionar',()=>{
  const image={width:160,height:120,pixels:new Float32Array(160*120).fill(110)};
  const flat=surfaceFixture(image);assert.equal(flat.states.at(-1).phase,'rejected');assert.match(flat.states.at(-1).message,/detalles interiores/);
  const textured=surfaceFixture();assert.equal(textured.states.at(-1).phase,'acquiring');assert.ok(textured.states.at(-1).total>=16);
});
test('lienzo se confirma con dos observaciones y sigue traslación sin SVG',()=>{
  const {tracker,states}=surfaceFixture();
  tracker.accept(texturedSurface(),200);tracker.accept(texturedSurface(),300);
  assert.equal(states.at(-1).phase,'tracking');
  const motion=[1,0,2/160,0,1,1/120,0,0,1];tracker.accept(texturedSurface(motion),400);
  assert.equal(states.at(-1).phase,'tracking');
  for(const point of [{x:0,y:0},{x:1,y:1}]){
    const expected=projectPlane(motion,projectPlane(homographyFromQuad(surfaceQuad),point)),actual=projectPlane(states.at(-1).homography,point);
    assert.ok(Math.hypot(expected.x-actual.x,expected.y-actual.y)<.015);
  }
});
test('homografía robusta descarta correspondencias falsas y conserva perspectiva',()=>{
  const truth=[1.02,.025,.005,-.01,.98,.01,.02,-.015,1],matches=[];
  for(let y=0;y<5;y++)for(let x=0;x<6;x++){
    const from={x:.15+x*.12,y:.15+y*.16};matches.push({from,to:projectPlane(truth,from),correlation:1});
  }
  for(let i=0;i<5;i++)matches[i].to={x:.9-i*.05,y:.1};
  const result=robustSurfaceHomography(matches,256,192);assert.ok(result);assert.equal(result.inliers.length,25);
  assert.ok(result.error<1e-5);
  assert.equal(fitSurfaceHomography(Array.from({length:8},(_,i)=>({from:{x:i/10,y:.5},to:{x:i/10,y:.5},correlation:1}))),null);
});
test('textura perdida oculta lienzo y no lo recupera sola al volver imagen',()=>{
  const {tracker,states}=surfaceFixture();tracker.accept(texturedSurface(),200);tracker.accept(texturedSurface(),300);
  tracker.accept({width:160,height:120,pixels:new Float32Array(160*120)},400);
  assert.equal(states.at(-1).phase,'lost');assert.equal(states.at(-1).homography,null);
  tracker.accept(texturedSurface(),500);assert.equal(states.at(-1).phase,'lost');
  assert.equal(tracker.beginSelection(),true);assert.equal(states.at(-1).phase,'selecting');
});
test('hueco, watchdog y cambio de resolución eliminan seguimiento',()=>{
  for(const kind of ['gap','watchdog','size']){
    const {tracker,states}=surfaceFixture();tracker.accept(texturedSurface(),200);tracker.accept(texturedSurface(),300);
    if(kind==='gap')tracker.accept(texturedSurface(),1000);
    if(kind==='watchdog')tracker.expire(1000);
    if(kind==='size')tracker.accept({width:161,height:120,pixels:new Float32Array(161*120)},400);
    assert.equal(states.at(-1).phase,'lost');assert.equal(states.at(-1).homography,null);
  }
});
test('selección rechaza cruces y cancelar elimina imagen, puntos y ancla',()=>{
  const states=[],tracker=new SurfaceTracker((state)=>states.push(state));
  assert.equal(tracker.beginSelection(),false);tracker.accept(texturedSurface(),0);tracker.beginSelection();
  for(const i of [0,2,1,3])tracker.addCorner(surfaceQuad[i],100);
  assert.equal(states.at(-1).phase,'rejected');assert.equal(states.at(-1).selected.length,4);
  tracker.reset();assert.equal(states.at(-1).homography,null);assert.equal(states.at(-1).total,0);assert.equal(tracker.beginSelection(),false);
});


test('lienzo sigue perspectiva gradual y cambio moderado de brillo en datos ideales',()=>{
  const {tracker,states}=surfaceFixture();tracker.accept(texturedSurface(),200);tracker.accept(texturedSurface(),300);
  for(let step=1;step<=3;step++){
    const motion=[1+step*.003,step*.002,step*.003,-step*.001,1-step*.002,step*.002,step*.002,-step*.001,1];
    tracker.accept(texturedSurface(motion,.9),300+step*100);
    assert.equal(states.at(-1).phase,'tracking',JSON.stringify({step,...states.at(-1)}));
    const expected=projectPlane(motion,{x:.5,y:.5}),actual=projectPlane(states.at(-1).homography,{x:.5,y:.5});
    assert.ok(Math.hypot(expected.x-actual.x,expected.y-actual.y)<.02);
  }
});
test('tapado extenso y salto grande no se convierten en ancla nueva',()=>{
  for(const kind of ['cover','jump']) {
    const {tracker,states}=surfaceFixture();tracker.accept(texturedSurface(),200);tracker.accept(texturedSurface(),300);
    const next=texturedSurface(kind==='jump'?[1,0,.2,0,1,0,0,0,1]:undefined);
    if(kind==='cover')for(let y=0;y<next.height;y++)for(let x=0;x<next.width*.7;x++)next.pixels[y*next.width+x]=110;
    tracker.accept(next,400);assert.equal(states.at(-1).phase,'lost');assert.equal(states.at(-1).homography,null);
  }
});
test('imagen congelada no se actualiza ni procesa al tocar y mapea bandas correctamente',()=>{
  const callbacks=new Map();let id=0,copies=0,processed=0,watches=0,draws=0;
  globalThis.window={devicePixelRatio:2};globalThis.ResizeObserver=class{observe(){}};
  globalThis.requestAnimationFrame=(fn)=>{callbacks.set(++id,fn);return id;};
  globalThis.cancelAnimationFrame=(key)=>callbacks.delete(key);
  const snapshot={width:0,height:0,getContext:()=>({drawImage(){copies++;}})};
  globalThis.document={createElement:()=>snapshot};
  const video={videoWidth:1280,videoHeight:720,readyState:2,currentTime:1,addEventListener(){}};
  const canvas={width:0,height:0,getBoundingClientRect:()=>({left:10,top:20,width:800,height:400}),getContext:()=>({fillRect(){},drawImage(){draws++;}})};
  const viewer=createViewer(video,canvas,()=>{});
  const run=(time)=>{const [key,fn]=callbacks.entries().next().value;callbacks.delete(key);fn(time);};
  viewer.setProcessor(()=>{processed++;return [];});viewer.setWatchdog(()=>watches++);viewer.start();run(100);
  assert.equal(copies,1);assert.equal(processed,1);
  assert.deepEqual(viewer.imagePoint(410,220),{x:.5,y:.5});assert.equal(viewer.imagePoint(11,220),null);
  viewer.setFrozen(true);video.currentTime=2;run(200);run(300);
  assert.equal(copies,1);assert.equal(processed,1);assert.equal(watches,3);
  viewer.setFrozen(false);run(400);assert.equal(copies,2);assert.equal(processed,2);
  const before=draws; viewer.setWatchdog(()=>viewer.setSurfaceState(null));run(1000);
  assert.ok(draws>before);assert.equal(processed,2);assert.equal(copies,2);
  viewer.setSplit(true);assert.equal(viewer.imagePoint(410,220),null);viewer.stop();
});


test('arranque y cambio de laboratorio no cargan modelo ni solicitan cámara/audio',async()=>{
  const saved=Object.fromEntries(['window','document','navigator','ResizeObserver','fetch'].map((key)=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
  let requests=0;
  const html=await readFile(new URL('../laboratorio.html',import.meta.url),'utf8'),elements=new Map();
  for(const [,id] of html.matchAll(/id="([^"]+)"/g))elements.set(`#${id}`,{
    textContent:'',checked:false,disabled:false,srcObject:null,value:'',handlers:{},
    addEventListener(kind,fn){this.handlers[kind]=fn;},setAttribute(){},removeAttribute(){},contains(){return false;},
    getBoundingClientRect(){return {left:0,top:0,width:800,height:400};},getContext(){return {fillRect(){}};},
  });
  elements.get('#legacy-controls').disabled=true;elements.get('#surface-enabled').checked=true;
  try {
    globalThis.window={innerWidth:800,innerHeight:400,devicePixelRatio:1,location:{protocol:'https:'},isSecureContext:true,addEventListener(){}};
    globalThis.document={fullscreenEnabled:false,activeElement:null,querySelector:(selector)=>elements.get(selector),addEventListener(){}};
    Object.defineProperty(globalThis,'navigator',{configurable:true,value:{userAgent:'DOM simulado',mediaDevices:{getUserMedia(){requests++;throw new Error('No solicitar');}}}});
    globalThis.ResizeObserver=class{observe(){}};globalThis.fetch=()=>{requests++;throw new Error('No descargar');};
    const viewerUrl=await moduleUrl('viewer',{'./config':config,'./hand-overlay':handOverlay,'./piano-overlay':pianoOverlay,'./plane-overlay':planeOverlay,'./surface-overlay':surfaceOverlay});
    await import(await moduleUrl('main',{
      './camera':await moduleUrl('camera',{'./config':config}), './viewer':viewerUrl,
      './visor-controls':await moduleUrl('visor-controls'), './hands':await moduleUrl('hands'),
      './mediapipe-loader':await moduleUrl('mediapipe-loader',{'./config':config}),
      './multi-hand-piano':await moduleUrl('multi-hand-piano',{'./config':config,'./finger-piano':fingerPiano}),
      './poly-piano-audio':await moduleUrl('poly-piano-audio',{'./config':config,'./piano-audio':pianoAudioUrl}),
      './surface-tracker':surfaceTracker,
      './plane-tracker':await moduleUrl('plane-tracker',{'./config':config,'./marker-detector':markerDetector}),
      './plane-geometry':planeGeometry,'./config':config,'./finger-piano':fingerPiano,
    }));
    assert.equal(requests,0);assert.equal(elements.get('#legacy-controls').disabled,true);
    const toggle=elements.get('#surface-enabled');toggle.checked=false;toggle.handlers.change();await Promise.resolve();
    assert.equal(elements.get('#legacy-controls').disabled,false);assert.equal(requests,0);
    toggle.checked=true;toggle.handlers.change();await Promise.resolve();
    assert.equal(elements.get('#legacy-controls').disabled,true);assert.equal(requests,0);
  } finally {
    await Promise.resolve();
    for(const [key,descriptor] of Object.entries(saved)){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}
  }
});


test('rectángulo de alto contraste sin textura rechaza una vez y conserva cuatro puntos',()=>{
  const image={width:160,height:120,pixels:new Float32Array(160*120).fill(10)};
  for(let y=18;y<=102;y++)for(let x=24;x<=136;x++)image.pixels[y*160+x]=245;
  const {tracker,states}=surfaceFixture(image),state=states.at(-1);
  assert.equal(state.phase,'rejected');assert.equal(state.total,0);assert.equal(state.selected.length,4);
  assert.match(state.message,/contraste del contorno/);assert.equal(state.homography,null);
  const count=states.length;
  for(let i=0;i<8;i++)tracker.addCorner({x:.3,y:.3},200+i);
  tracker.accept(texturedSurface(),300);tracker.expire(2000);
  assert.equal(states.length,count);assert.deepEqual(states.at(-1).selected,surfaceQuad);
  tracker.reset();tracker.accept(texturedSurface(),2100);assert.equal(tracker.beginSelection(),true);
});
test('pérdida antes de confirmar se distingue de pérdida de un lienzo ya seguido',()=>{
  const blank={width:160,height:120,pixels:new Float32Array(160*120)};
  const first=surfaceFixture();first.tracker.accept(blank,200);
  assert.match(first.states.at(-1).message,/Confirmación inicial fallida/);
  const established=surfaceFixture();established.tracker.accept(texturedSurface(),200);established.tracker.accept(texturedSurface(),300);
  established.tracker.accept(blank,400);assert.match(established.states.at(-1).message,/Seguimiento perdido/);
});


// Fase 12A: matemática y ciclo de vida de sensores; sin hardware simulado como real.
const orientationMathUrl=await moduleUrl('orientation-math');
const virtualConfigUrl=await moduleUrl('virtual-config');
const {cameraRotation,relativeRotation,axisRotation,manualRotation}=await import(orientationMathUrl);
const {OrientationController}=await import(await moduleUrl('orientation',{'./orientation-math':orientationMathUrl,'./virtual-config':virtualConfigUrl}));
const {buildVirtualStage}=await import('../src/virtual-scene.js');
function rotateVector(q,v) {
  const [x,y,z,w]=q,[a,b,c]=v;
  return [(1-2*y*y-2*z*z)*a+(2*x*y-2*z*w)*b+(2*x*z+2*y*w)*c,
    (2*x*y+2*z*w)*a+(1-2*x*x-2*z*z)*b+(2*y*z-2*x*w)*c,
    (2*x*z-2*y*w)*a+(2*y*z+2*x*w)*b+(1-2*x*x-2*y*y)*c];
}
function nearVector(a,b,tolerance=1e-9){a.forEach((value,i)=>assert.ok(Math.abs(value-b[i])<tolerance,`${a} ≠ ${b}`));}
function rotateAxis(v,axis,degrees){
  const r=degrees*Math.PI/180,c=Math.cos(r),s=Math.sin(r),[x,y,z]=v;
  return axis==='x'?[x,c*y-s*z,s*y+c*z]:axis==='y'?[c*x+s*z,y,-s*x+c*z]:[c*x-s*y,s*x+c*y,z];
}
function orientationFixture(permission=async()=> 'granted',available=true,secure=true) {
  let now=0,screenAngle=0,listener=null,subscriptions=0,unsubscribes=0,permissionCalls=0;
  const poses=[],states=[],queued=[];
  const controller=new OrientationController({secure,available,requestPermission:permission?()=>{permissionCalls++;return permission();}:null,
    now:()=>now,screenAngle:()=>screenAngle,subscribe(fn){listener=fn;queued.push(fn);subscriptions++;return ()=>{listener=null;unsubscribes++;};}},
    (pose)=>poses.push(pose),(state)=>states.push(state));
  return {controller,poses,states,queued,
    sample(alpha=0,beta=90,gamma=0){now+=16;listener?.({alpha,beta,gamma});},
    advance(ms){now+=ms;controller.tick(now);},screen(angle){screenAngle=angle;controller.screenChanged();},
    get subscriptions(){return subscriptions;},get unsubscribes(){return unsubscribes;},get permissionCalls(){return permissionCalls;}};
}
test('orientación W3C coincide con rotaciones independientes en portrait y landscape',()=>{
  for(const screen of [0,90,-90,180])for(const angles of [{alpha:0,beta:90,gamma:0},{alpha:30,beta:70,gamma:-15},{alpha:359,beta:-35,gamma:42}]) {
    const q=cameraRotation(angles,screen);assert.ok(Math.abs(Math.hypot(...q)-1)<1e-10);
    for(const v of [[0,0,-1],[0,1,0],[1,0,0]]) {
      let expected=rotateAxis(v,'z',-screen);
      expected=rotateAxis(expected,'y',angles.gamma);expected=rotateAxis(expected,'x',angles.beta);
      expected=rotateAxis(expected,'z',angles.alpha);expected=rotateAxis(expected,'x',-90);
      nearVector(rotateVector(q,v),expected);
    }
  }
  nearVector(rotateVector(cameraRotation({alpha:0,beta:90,gamma:0},0),[0,0,-1]),[0,0,-1]);
});
test('recentrar conserva rotación relativa, retorno y cruce de 359° a 1°',()=>{
  const base=cameraRotation({alpha:359,beta:90,gamma:0},0),next=cameraRotation({alpha:1,beta:90,gamma:0},0);
  const pose=relativeRotation(base,next),forward=rotateVector(pose,[0,0,-1]);
  assert.ok(Math.abs(Math.acos(Math.max(-1,Math.min(1,-forward[2])))*180/Math.PI-2)<1e-7);
  nearVector(rotateVector(relativeRotation(base,base),[0,0,-1]),[0,0,-1]);
  nearVector(rotateVector(manualRotation(30,10),[0,0,-1]),rotateAxis(rotateAxis([0,0,-1],'x',10),'y',30));
});
test('permiso se solicita dentro de la llamada y empezar repetido no duplica listener',async()=>{
  const f=orientationFixture(),pending=f.controller.start();
  assert.equal(f.permissionCalls,1);await pending;await f.controller.start();assert.equal(f.subscriptions,1);
  f.sample();assert.equal(f.states.at(-1).phase,'tracking');nearVector(rotateVector(f.poses.at(-1),[0,0,-1]),[0,0,-1]);
  f.sample(-30);assert.ok(rotateVector(f.poses.at(-1),[0,0,-1])[0]>.45);
  f.controller.recenter();nearVector(rotateVector(f.poses.at(-1),[0,0,-1]),[0,0,-1]);
  f.controller.stop();assert.equal(f.unsubscribes,1);
});
test('permiso tardío o eventos encolados tras detener no reactivan sensores',async()=>{
  const permission=deferred(),f=orientationFixture(()=>permission.promise),pending=f.controller.start();
  f.controller.stop();permission.resolve('granted');await pending;
  assert.equal(f.subscriptions,0);assert.equal(f.states.at(-1).phase,'idle');
  const g=orientationFixture();await g.controller.start();g.sample();const count=g.poses.length;
  g.controller.stop();g.queued[0]({alpha:60,beta:90,gamma:0});assert.equal(g.poses.length,count);assert.equal(g.states.at(-1).phase,'idle');
});
test('permiso denegado, contexto inseguro y API ausente producen errores claros',async()=>{
  for(const [permission,available,secure,pattern] of [[async()=> 'denied',true,true,/denegado/],[async()=> 'granted',true,false,/HTTPS/],[null,false,true,/no ofrece/]]) {
    const f=orientationFixture(permission,available,secure);await f.controller.start();
    assert.equal(f.subscriptions,0);assert.equal(f.states.at(-1).phase,'error');assert.match(f.states.at(-1).message,pattern);
  }
});
test('lecturas nulas no fingen seguimiento y timeout exige reintento o recentrado',async()=>{
  const f=orientationFixture();await f.controller.start();f.sample(null,null,null);assert.equal(f.poses.length,0);
  f.advance(5100);assert.equal(f.states.at(-1).phase,'stale');assert.equal(f.states.at(-1).canRecenter,false);
  f.sample();assert.equal(f.states.at(-1).phase,'stale');assert.equal(f.poses.length,0);
  assert.equal(f.controller.recenter(),true);assert.equal(f.states.at(-1).phase,'tracking');f.controller.stop();
});
test('pérdida de lecturas congela y recuperación no cambia frente sin recentrar',async()=>{
  const f=orientationFixture();await f.controller.start();f.sample();const count=f.poses.length;
  f.advance(2100);assert.equal(f.states.at(-1).phase,'stale');assert.equal(f.states.at(-1).canRecenter,false);
  f.sample(70);assert.equal(f.poses.length,count);
  assert.equal(f.controller.recenter(),true);nearVector(rotateVector(f.poses.at(-1),[0,0,-1]),[0,0,-1]);f.controller.stop();
});
test('cambio de orientación de pantalla requiere nueva lectura y recentrado',async()=>{
  const f=orientationFixture();await f.controller.start();f.sample();f.screen(90);
  assert.equal(f.controller.recenter(),false);const count=f.poses.length;
  f.sample(30,70,15);assert.equal(f.poses.length,count);assert.equal(f.controller.recenter(),true);
  f.controller.stop();
});
test('camera preview module loads and can be instantiated', async () => {
  const cameraPreviewModule = await import(await moduleUrl('camera-preview'));
  assert.ok(typeof cameraPreviewModule.CameraPreview === 'function');
  
  // Test instantiation with mock video element
  const mockVideo = { readyState: 4, videoWidth: 320, videoHeight: 180 };
  const canvas = document.createElement('canvas');
  const preview = new cameraPreviewModule.CameraPreview(mockVideo, canvas);
  assert.ok(preview instanceof cameraPreviewModule.CameraPreview);
  
  // Test start/stop doesn't throw
  preview.start();
  preview.stop();
  preview.setEnabled(true);
  preview.setEnabled(false);
});
test('escena real Three contiene instrumento con volumen y referencias fijas sin mover cámara',()=>{
  const {scene,camera,instrument}=buildVirtualStage();
  assert.equal(scene.children.includes(instrument),true);assert.equal(instrument.children.filter((o)=>o.name.startsWith('tecla-blanca-')).length,7);
  assert.ok(instrument.children.every((o)=>o.geometry.parameters.height>0));
  assert.equal(scene.children.filter((o)=>o.geometry?.type==='TorusGeometry').length,4);
  assert.deepEqual(camera.position.toArray(),[0,0,0]);
  assert.equal(camera.isPerspectiveCamera,true);
  const geometries=new Set(),materials=new Set();scene.traverse((o)=>{if(o.geometry)geometries.add(o.geometry);if(o.material)materials.add(o.material);});
  geometries.forEach((g)=>g.dispose());materials.forEach((m)=>m.dispose());
});


test('entrada virtual cancela gráficos/cámara/modelo tardíos y conserva visor manual',async()=>{
  const keys=['window','document','navigator','location','__virtualTestGate','__virtualTestScene','__virtualTestHandFactory'],saved=Object.fromEntries(keys.map((k)=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]));
  const html=await readFile(new URL('../index.html',import.meta.url),'utf8'),elements=new Map(),documentEvents={},windowEvents={};
  for(const tag of html.matchAll(/<[^>]+\bid="[^"]+"[^>]*>/g)) {
    const attrs=Object.fromEntries([...tag[0].matchAll(/([\w-]+)="([^"]*)"/g)].map((m)=>[m[1],m[2]]));
    elements.set(attrs.id,{textContent:'',value:attrs.value??'',disabled:/\bdisabled\b/.test(tag[0]),hidden:/\bhidden\b/.test(tag[0]),handlers:{},
      classList:(()=>{const set=new Set(String(attrs.class??'').split(/\s+/).filter(Boolean));return{toggle(c,force){const on=force===undefined?!set.has(c):!!force;if(on)set.add(c);else set.delete(c);return on;},contains(c){return set.has(c);}};})(),
      addEventListener(k,f){this.handlers[k]=f;},setAttribute(k,v){this[k]=v;},removeAttribute(k){delete this[k];},focus(){},pause(){},async play(){},contains(){return false;}});
  }
  const gate=deferred(),splits=[];let creations=0,starts=0,disposals=0,fail=false,cameraRequest=deferred();
  const modelRequest=deferred();let modelSignal=null,modelClosed=0;
  try {
    globalThis.__virtualTestGate=gate.promise;
    globalThis.__virtualTestHandFactory=(signal)=>{modelSignal=signal;return modelRequest.promise;};
    globalThis.__virtualTestScene={create(){if(fail)throw new Error('WebGL simulado no disponible');creations++;return {setPlacement(){},setPose(){},setSplit(value){splits.push(value);},setHandMode(){},setScaleHighlight(){},setHandFrame(){},setPressed(){},placeInFront(){},start(){starts++;},dispose(){disposals++;}};}};
    globalThis.window={isSecureContext:true,screen:{orientation:{angle:0,addEventListener(){}}},addEventListener(k,f){windowEvents[k]=f;}};
    globalThis.document={fullscreenEnabled:false,activeElement:null,body:{classList:{toggle(){}}},hidden:false,getElementById:(id)=>elements.get(id),addEventListener(k,f){documentEvents[k]=f;}};
    Object.defineProperty(globalThis,'navigator',{configurable:true,value:{userAgent:'DOM 12B simulado',mediaDevices:{getUserMedia:()=>cameraRequest.promise}}});
    globalThis.location={protocol:'https:'};
    const fakeScene=`data:text/javascript;base64,${Buffer.from('await globalThis.__virtualTestGate; export function createVirtualScene(){return globalThis.__virtualTestScene.create();}').toString('base64')}`;
    const fakeDrumScene=`data:text/javascript;base64,${Buffer.from('await globalThis.__virtualTestGate; export function createDrumScene(){return globalThis.__virtualTestScene.create();}').toString('base64')}`;
    const fakeDrumAudio=`data:text/javascript;base64,${Buffer.from('export class VirtualDrumAudio{constructor(cb){this.cb=cb;} enable(){this.cb({ready:true,busy:false,enabled:true,message:"Audio listo (batería)"});} disable(){this.cb({ready:false,busy:false,enabled:false,message:"Audio desactivado (batería)"});} silence(){} setVolume(){}}').toString('base64')}`;
    const fakeDrumController=`data:text/javascript;base64,${Buffer.from('export class VirtualDrumController{update(){}} release(){}').toString('base64')}`;
    const fakeCameraPreview=`data:text/javascript;base64,${Buffer.from('export class CameraPreview{constructor(){this.rafId=null;} start(){} stop(){} setEnabled(){} }').toString('base64')}`;
    const fakeScaleConfig=`data:text/javascript;base64,${Buffer.from('export const SCALES={"Mayor":[0,2,4,5,7,9,11]};export function getScaleNotes(){return [];}').toString('base64')}`;
    await import(await moduleUrl('virtual-main',{'./orientation':await moduleUrl('orientation',{'./orientation-math':orientationMathUrl,'./virtual-config':virtualConfigUrl}),
      './orientation-math':orientationMathUrl,'./virtual-config':virtualConfigUrl,'./visor-controls':await moduleUrl('visor-controls'),
      './virtual-scene.js':fakeScene,'./virtual-drum-scene.js':fakeDrumScene,
      './virtual-drum-audio':fakeDrumAudio,'./virtual-drum-controller':fakeDrumController,
      './camera-preview':fakeCameraPreview,
      './scale-config':fakeScaleConfig,
      './camera':await moduleUrl('camera',{'./config':config}), './hands':await moduleUrl('hands'),
      './mediapipe-loader':`data:text/javascript;base64,${Buffer.from('export const loadHandTask=(signal)=>globalThis.__virtualTestHandFactory(signal);').toString('base64')}`, 
      './virtual-hand':await moduleUrl('virtual-hand',{'./config':config,'./virtual-config':virtualConfigUrl}),
      './virtual-piano':await moduleUrl('virtual-piano',{'./finger-piano':fingerPiano,'./virtual-config':virtualConfigUrl}),
      './virtual-audio':await moduleUrl('virtual-audio',{'./virtual-config':virtualConfigUrl})}));
    assert.equal(creations,0);assert.equal(elements.get('scene-stop').disabled,true);
    const pending=elements.get('scene-start').handlers.click();elements.get('scene-stop').handlers.click();gate.resolve();await pending;
    assert.equal(creations,0);await elements.get('scene-start').handlers.click();assert.equal(creations,1);assert.equal(starts,1);
    elements.get('virtual-expand').handlers.click();elements.get('virtual-hide').handlers.click();assert.equal(elements.get('virtual-overlay').hidden,true);
    elements.get('virtual-canvas').handlers.click();elements.get('virtual-canvas').handlers.click();assert.equal(elements.get('virtual-overlay').hidden,false);
    elements.get('virtual-split').handlers.click();assert.equal(splits.at(-1),true);assert.match(elements.get('virtual-view-mode').textContent,/dividido/);
    elements.get('virtual-split').handlers.click();assert.equal(splits.at(-1),false);
    elements.get('virtual-camera-start').handlers.click();
    document.hidden=true;documentEvents.visibilitychange();assert.equal(disposals,1);assert.equal(elements.get('scene-stop').disabled,true);
    const lateTrack=makeTrack();cameraRequest.resolve(streamFor(lateTrack));for(let i=0;i<8;i++)await Promise.resolve();
    assert.equal(lateTrack.stopCount,1);assert.equal(elements.get('virtual-hand-source').srcObject,null);
    document.hidden=false;cameraRequest=deferred();await elements.get('scene-start').handlers.click();
    elements.get('virtual-camera-start').handlers.click();const track=makeTrack();cameraRequest.resolve(streamFor(track));
    for(let i=0;i<8;i++)await Promise.resolve();
    assert.equal(elements.get('virtual-hands-start').disabled,false);elements.get('virtual-hands-start').handlers.click();
    
    // Check preview elements exist
    assert.ok(elements.has('camera-preview-canvas'));
    assert.ok(elements.has('camera-preview-toggle'));

    assert.ok(elements.has('virtual-camera-view'),'botón de vista de cámara presente');
    assert.equal(elements.get('virtual-camera-view').disabled,false);
    elements.get('virtual-camera-view').handlers.click();
    assert.equal(elements.get('virtual-viewer').classList.contains('camera-live-view'),true);
    assert.equal(elements.get('virtual-camera-view').textContent,'Ver escena 3D');
    assert.equal(elements.get('virtual-camera-view')['aria-pressed'],'true');
    elements.get('virtual-camera-view').handlers.click();
    assert.equal(elements.get('virtual-viewer').classList.contains('camera-live-view'),false);
    assert.equal(elements.get('virtual-camera-view').textContent,'Ver cámara');
    assert.equal(elements.get('virtual-camera-view')['aria-pressed'],'false');

    document.hidden=true;documentEvents.visibilitychange();assert.equal(disposals,2);assert.equal(track.stopCount,1);assert.equal(modelSignal.aborted,true);
    assert.equal(elements.get('virtual-camera-view').disabled,true);
    assert.equal(elements.get('virtual-viewer').classList.contains('camera-live-view'),false);
    assert.equal(elements.get('virtual-hands-stop').disabled,true);
    modelRequest.resolve({close(){modelClosed++;},detectForVideo(){return {landmarks:[indexHand()]};}});
    for(let i=0;i<8;i++)await Promise.resolve();
    assert.equal(modelClosed,1);assert.equal(elements.get('virtual-hands-start').disabled,true);
    document.hidden=false;fail=true;await elements.get('scene-start').handlers.click();assert.match(elements.get('scene-status').textContent,/WebGL simulado/);
    assert.equal(elements.get('scene-start').disabled,false);assert.equal(elements.get('orientation-start').disabled,true);
  } finally {for(const [key,descriptor] of Object.entries(saved)){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}}
});


// Fase 12B: puntero de mano y dos viewports, sin render GPU ni cámara física.
const {VirtualHandPipeline}=await import(await moduleUrl('virtual-hand',{'./config':config,'./virtual-config':virtualConfigUrl}));
const {virtualViewports,handPointToNdc,createHandSelection,renderVirtualViews,placeVirtualInstrument}=await import('../src/virtual-scene.js');
const {Vector3,Quaternion}=await import('three');
function virtualPipelineFixture(inferOverride) {
  let copies=0,inferences=0;const frames=[];
  const video={readyState:2,videoWidth:1280,videoHeight:720,currentTime:1};
  const snapshot={width:0,height:0,getContext(){return {drawImage(){copies++;}};}};
  const pipeline=new VirtualHandPipeline(video,(image,t)=>{inferences++;return inferOverride?inferOverride(image,t):[indexHand()];},(frame)=>frames.push(frame),()=>snapshot);
  return {pipeline,video,frames,snapshot,get copies(){return copies;},get inferences(){return inferences;}};
}
function selectionFixture(aspect=1.5) {
  const stage=buildVirtualStage();
  stage.camera.aspect=aspect;stage.camera.updateProjectionMatrix();
  placeVirtualInstrument(stage.instrument,new Quaternion(),{distance:3.5,height:-.15,tilt:35});
  stage.instrument.children.forEach((o)=>{if(o.name.startsWith('tecla-blanca')||o.name==='tecla-negra')o.visible=false;});stage.target.visible=true;
  stage.scene.updateMatrixWorld(true);stage.camera.updateMatrixWorld(true);
  const selection=createHandSelection(stage.camera,stage.instrument,stage.target);
  return {...stage,selection};
}
function frameForTarget(stage,aspect) {
  stage.scene.updateMatrixWorld(true);stage.camera.updateMatrixWorld(true);
  const ndc=new Vector3(0,.05,0).applyMatrix4(stage.target.matrixWorld).project(stage.camera);
  const points=indexHand(),x=(ndc.x/Math.min(1,(16/9)/aspect)+1)/2,y=(1-ndc.y/Math.min(1,aspect/(16/9)))/2;
  points[8]={x,y,z:0};return {points,width:640,height:360,timestamp:0};
}
test('viewports normal/doble son iguales, separados y no cambian cámara por ojo',()=>{
  assert.deepEqual(virtualViewports(1000,500,false,16,{ x: false, y: false }),[{x:0,y:0,width:1000,height:500,mirrored:{ x: false, y: false }}]);
  const views=virtualViewports(1000,500,true,16,{ x: true, y: true });
  assert.equal(views.length,2);assert.equal(views[0].width,views[1].width);assert.equal(views[1].x-views[0].width,16);
  assert.equal(views[1].x+views[1].width,1000);
  assert.deepEqual(views[0].mirrored,{ x: true, y: true });
  assert.deepEqual(views[1].mirrored,{ x: true, y: true });
});
test('proyección de cámara a vista conserva proporción, origen y no refleja la mano',()=>{
  nearVector(Object.values(handPointToNdc({x:.5,y:.5},16/9,1)),[0,0]);
  const top=handPointToNdc({x:0,y:0},16/9,1);nearVector([top.x,top.y],[-1,9/16]);
  const right=handPointToNdc({x:1,y:1},.5,2);nearVector([right.x,right.y],[.25,-1]);
});
test('raycast selecciona la tecla grande según perspectiva en normal y doble',()=>{
  for(const aspect of [1.5,.75]) {
    const f=selectionFixture(aspect);f.selection.setFrame(frameForTarget(f,aspect));
    const state=f.selection.update(aspect);assert.equal(state.visible,true);assert.equal(state.hovering,true);
    assert.equal(f.target.material.color.getHexString(),'7ce6ca');
    const frame=frameForTarget(f,aspect);frame.points[8]={x:.99,y:.05,z:0};f.selection.setFrame(frame);
    assert.equal(f.selection.update(aspect).hovering,false);
  }
});
test('raycast sigue orientación virtual y pérdida de punta elimina selección',()=>{
  const f=selectionFixture();f.selection.setFrame(frameForTarget(f,1.5));assert.equal(f.selection.update(1.5).hovering,true);
  f.camera.quaternion.fromArray(axisRotation('y',90));assert.equal(f.selection.update(1.5).hovering,false);
  f.camera.quaternion.identity();const frame=frameForTarget(f,1.5);frame.points[8].x=1.2;f.selection.setFrame(frame);
  assert.equal(f.selection.update(1.5).cursor,null);
  f.selection.setFrame(null);const state=f.selection.update(1.5);assert.equal(state.hovering,false);assert.equal(state.visible,false);
});
test('traer instrumento al frente fija colocación respecto al giro actual',()=>{
  const f=selectionFixture();f.camera.quaternion.fromArray(axisRotation('y',55));
  placeVirtualInstrument(f.instrument,f.camera.quaternion,{distance:3.5,height:0,tilt:35});
  f.scene.updateMatrixWorld(true);f.camera.updateMatrixWorld(true);
  const center=f.instrument.position.clone().project(f.camera);assert.ok(Math.abs(center.x)<1e-10);
  const position=f.instrument.position.clone();f.camera.quaternion.identity();assert.deepEqual(f.instrument.position.toArray(),position.toArray());
});
test('pipeline copia/infiere una vez por vídeo fresco con límite, no por ojo',()=>{
  const f=virtualPipelineFixture();f.pipeline.setActive(true);f.pipeline.tick(0);
  assert.equal(f.copies,1);assert.equal(f.inferences,1);assert.equal(f.snapshot.width,640);assert.equal(f.snapshot.height,360);
  const stage={},camera={},hud={},hudCamera={},renders=[];
  const renderer={setScissorTest(){},clear(){},setViewport(){},setScissor(){},clearDepth(){},render(...args){renders.push(args);}};
  renderVirtualViews(renderer,stage,camera,hud,hudCamera,virtualViewports(1000,500,true,16,{ x: true, y: true }),true);
  assert.equal(renders.length,4);assert.equal(renders[0][1],camera);assert.equal(renders[2][1],camera);
  assert.equal(renders[1][0],hud);assert.equal(renders[3][0],hud);assert.equal(f.inferences,1);
  f.pipeline.tick(100);assert.equal(f.inferences,1);
  f.video.currentTime=1.03;f.pipeline.tick(110);assert.equal(f.inferences,2);
  f.video.currentTime=1.06;f.pipeline.tick(140);assert.equal(f.inferences,2);
});
test('mano caduca en vídeo congelado y pausa descarta datos liberando snapshot',()=>{
  const f=virtualPipelineFixture();f.pipeline.setActive(true);f.pipeline.tick(0);assert.ok(f.frames.at(-1));
  f.pipeline.tick(401);assert.equal(f.frames.at(-1),null);assert.equal(f.inferences,1);
  f.pipeline.setActive(false);assert.equal(f.snapshot.width,1);assert.equal(f.snapshot.height,1);
  f.video.currentTime=2;f.pipeline.tick(600);assert.equal(f.inferences,1);
  f.pipeline.setActive(true);f.pipeline.tick(700);assert.ok(f.frames.at(-1));
});
test('modelo detenido durante inferencia y puntos inválidos no publican mano tardía',()=>{
  let pipeline;
  const f=virtualPipelineFixture(()=>{pipeline.setActive(false);return [indexHand()];});pipeline=f.pipeline;
  pipeline.setActive(true);pipeline.tick(0);assert.equal(f.frames.at(-1),null);
  const g=virtualPipelineFixture(()=>[[{x:NaN,y:.5,z:0}]]);g.pipeline.setActive(true);g.pipeline.tick(0);assert.equal(g.frames.at(-1),null);
});
test('controlador de una mano limita resultado y mantiene dos manos en laboratorio',async()=>{
  const states=[],hands=new HandController(async()=>({close(){},detectForVideo(){return {landmarks:[indexHand(),indexHand()]};}}),(state)=>states.push(state),1);
  hands.setCameraReady(true);await hands.start();assert.equal(hands.detect({},100).length,1);assert.equal(states.at(-1).count,1);hands.stop();
});


test('carcasa visible impide seleccionar una tecla oculta detrás',()=>{
  const f=selectionFixture();f.target.position.y=-.2;
  f.selection.setFrame(frameForTarget(f,1.5));assert.equal(f.selection.update(1.5).hovering,false);
});

// Fase 13: manos/gestos y reloj de audio simulados; geometría Three real.
const {VirtualPianoController}=await import(await moduleUrl('virtual-piano',{'./finger-piano':fingerPiano,'./virtual-config':virtualConfigUrl}));
const {VirtualPianoAudio}=await import(await moduleUrl('virtual-audio',{'./virtual-config':virtualConfigUrl}));
const {createPianoSelection}=await import('../src/virtual-scene.js');
const vf=(hands,t)=>({hands,points:hands[0],width:1000,height:1000,timestamp:t});
const vh=(keys=[0,4,7],hand=0)=>keys.map((key,i)=>({hand,finger:['index','middle','ring'][i],key}));
function vpFixture() {
  const piano=new VirtualPianoController();
  return {piano,sample:(down,t,keys=[0,4,7])=>piano.update(vf([fullHand(down)],t),vh(keys)),
    confirm(down,t,keys){this.sample(down,t,keys);return this.sample(down,t+100,keys);}};
}
test('13: las 12 notas tienen geometría/material independiente, escala configurable',()=>{
  const s=buildVirtualStage(),keys=s.instrument.children.filter((o)=>Number.isInteger(o.userData.note));
  assert.deepEqual(keys.map((k)=>k.userData.note).sort((a,b)=>a-b),Array.from({length:12},(_,i)=>i));
  assert.equal(new Set(keys.map((k)=>k.material)).size,12);
  placeVirtualInstrument(s.instrument,new Quaternion(),{distance:1.2,height:0,tilt:35,scale:1.4});
  assert.equal(s.instrument.scale.x,1.4);assert.equal(s.instrument.position.z,-1.2);
});
test('13: dos manos comparten una captura/inferencia y conservan copias de puntos',()=>{
  const raw=[fullHand(),fullHand([], .75)],f=virtualPipelineFixture(()=>raw);
  f.pipeline.setActive(true);f.pipeline.tick(0);const frame=f.frames.at(-1);
  assert.equal(frame.hands.length,2);assert.equal(f.copies,1);assert.equal(f.inferences,1);
  raw[1][8].x=0;assert.notEqual(frame.hands[1][8].x,0);
});
test('13: tres dedos pulsan acorde, congelan tecla y liberan individualmente',()=>{
  const f=vpFixture();f.confirm([],0);assert.deepEqual(f.confirm([1,2,3],200),[0,4,7]);
  assert.deepEqual(f.sample([1,2,3],400,[1,3,6]),[0,4,7]);
  assert.deepEqual(f.confirm([2,3],500),[4,7]);assert.deepEqual(f.confirm([],700),[]);
});
test('13: flexión inicial, ruido, tiempo duplicado y pérdida no pulsan',()=>{
  const f=vpFixture();assert.deepEqual(f.confirm([1],0),[]);f.confirm([],200);
  assert.deepEqual(f.sample([1],400),[]);assert.deepEqual(f.sample([1],400),[]);
  f.sample([],450);assert.deepEqual(f.sample([1],500),[]);
  f.piano.update(null,[]);assert.deepEqual(f.confirm([1],600),[]);
  f.confirm([],800);assert.deepEqual(f.sample([1],1500),[]);
});
test('13: cambiar orden de detector conserva manos y perder una libera solo su nota',()=>{
  const p=new VirtualPianoController();
  const sample=(down,t,reverse=false,one=false)=>{
    let h=[fullHand(down?[1]:[],.25),fullHand(down?[1]:[],.75)];
    let hits=[...vh([0,null,null],0),...vh([7,null,null],1)];
    if(reverse){h.reverse();hits=[...vh([7,null,null],0),...vh([0,null,null],1)];}
    if(one){h=[h[0]];hits=hits.filter((v)=>v.hand===0);}
    return p.update(vf(h,t),hits);
  };
  sample(false,0);sample(false,100);sample(true,200);
  assert.deepEqual(sample(true,300,true).sort((a,b)=>a-b),[0,7]);
  assert.deepEqual(sample(true,400,true,true),[7]);
});
test('13: muñecas demasiado próximas liberan acorde y requieren extensión nueva',()=>{
  const f=vpFixture();f.confirm([],0);f.confirm([1],200);
  assert.deepEqual(f.piano.update(vf([fullHand([1],.25),fullHand([1],.27)],400),[...vh(),...vh([1,3,6],1)]),[]);
  assert.deepEqual(f.confirm([1],500),[]);
});
test('13: calibración valida reposo y flexión estables, rechaza muestras viejas',()=>{
  const f=vpFixture();assert.match(f.piano.calibrate('raised',0),/rechazada/);
  for(let t=0;t<600;t+=100) f.sample([],t);
  assert.match(f.piano.calibrate('raised',550),/aceptada/);
  for(let t=600;t<1800;t+=100) f.sample([1,2,3],t);
  assert.match(f.piano.calibrate('down',1750),/aceptada/);
  assert.match(f.piano.calibrate('down',3000),/rechazada/);
  f.confirm([],1800);assert.deepEqual(f.confirm([1,2,3],2000),[0,4,7]);
});
test('13: seis rayos seleccionan notas reales y pérdida limpia ambas manos en HUD',()=>{
  for(const aspect of [1.5,.75]) {
    const s=buildVirtualStage();s.camera.aspect=aspect;s.camera.updateProjectionMatrix();
    placeVirtualInstrument(s.instrument,new Quaternion(),{distance:2.8,height:-.15,tilt:35});
    s.scene.updateMatrixWorld(true);s.camera.updateMatrixWorld(true);
    const hands=[fullHand(),fullHand([],.75)],keys=[0,4,7,2,5,11];
    keys.forEach((note,i)=>{
      const key=s.instrument.children.find((o)=>o.userData.note===note);
      const v=new Vector3(0,.041,.25).applyMatrix4(key.matrixWorld).project(s.camera);
      hands[Math.floor(i/3)][8+(i%3)*4]={x:(v.x/Math.min(1,1/aspect)+1)/2,y:(1-v.y/Math.min(1,aspect))/2,z:0};
    });
    const selection=createPianoSelection(s.camera,s.instrument,s.target);selection.setFrame(vf(hands,0));
    const state=selection.update(aspect);assert.deepEqual(state.hits.map((v)=>v.key),keys);
    selection.setPressed([0,7]);assert.equal(s.instrument.children.find((o)=>o.userData.note===0).material.color.getHexString(),'edbf62');
    selection.setFrame(null);const lost=selection.update(aspect);assert.equal(lost.visible,false);assert.deepEqual(lost.hits,[]);
  }
});
function virtualAudioFixture(resumeOverride) {
  const states=[],contexts=[];
  const make=()=>{
    const c={state:'suspended',currentTime:0,destination:{},onstatechange:null,voices:[],closed:0,
      resume(){if(resumeOverride)return resumeOverride(c);c.state='running';return Promise.resolve();},
      async close(){c.closed++;c.state='closed';},
      createGain(){const events=[];return {events,gain:{value:0,cancelScheduledValues(t){events.push(['cancel',t]);},setValueAtTime(v,t){this.value=v;events.push(['set',v,t]);},linearRampToValueAtTime(v,t){this.value=v;events.push(['ramp',v,t]);}},connect(){},disconnect(){}};},
      createOscillator(){const o={frequency:{value:0,setValueAtTime(v){this.value=v;}},stops:0,connect(g){this.gain=g;},disconnect(){},start(){},stop(){this.stops++;}};c.voices.push(o);return o;}};
    contexts.push(c);return c;
  };
  return {audio:new VirtualPianoAudio((s)=>states.push(s),make),states,contexts};
}
test('13: audio inicia solo por enable, una voz por nota y frecuencias Do4–Si4',async()=>{
  const f=virtualAudioFixture();f.audio.sync([0,4,7]);assert.equal(f.contexts.length,0);
  await f.audio.enable();assert.equal(f.contexts.length,1);assert.equal(f.contexts[0].voices.length,12);
  assert.ok(Math.abs(f.contexts[0].voices[0].frequency.value-261.625565)<.001);
  f.audio.sync([0,0,4,7]);assert.equal(f.contexts[0].voices.length,12);assert.equal(f.states.at(-1).ready,true);
  f.audio.sync([0,7]);assert.equal(f.contexts[0].voices[4].gain.events.at(-1)[1],0);
  await f.audio.disable();assert.equal(f.contexts[0].closed,1);assert.ok(f.contexts[0].voices.every((v)=>v.stops===1));
});
test('13: reloj de audio caduca sin JS, límite 3 s y exige liberar para repetir',async()=>{
  const f=virtualAudioFixture();await f.audio.enable();const c=f.contexts[0];f.audio.sync([0]);
  assert.deepEqual(c.voices[0].gain.events.at(-1),['ramp',0,.445]);
  c.currentTime=2.9;f.audio.sync([0]);assert.equal(c.voices[0].gain.events.at(-1)[2],3.045);
  c.currentTime=3.1;f.audio.sync([0]);const n=c.voices[0].gain.events.length;
  c.currentTime=3.2;f.audio.sync([0]);assert.equal(c.voices[0].gain.events.length,n);
  f.audio.sync([]);f.audio.sync([0]);assert.ok(c.voices[0].gain.events.length>n);await f.audio.disable();
});
test('13: cancelar resume tardío no crea voces, interrupción silencia y cierre libera',async()=>{
  const gate=deferred(),f=virtualAudioFixture(()=>gate.promise);const pending=f.audio.enable();
  await f.audio.disable();gate.resolve();await pending;assert.equal(f.contexts[0].voices.length,0);assert.equal(f.states.at(-1).ready,false);
  const g=virtualAudioFixture();await g.audio.enable();const c=g.contexts[0];g.audio.sync([0,4]);
  c.state='suspended';c.onstatechange();assert.equal(g.states.at(-1).ready,false);
  assert.equal(c.voices[0].gain.events.at(-1)[1],0);await g.audio.disable();
});
test('13: dedos compartiendo nota no la liberan hasta que todos se extienden',()=>{
  const f=vpFixture();f.confirm([],0,[0,0,null]);assert.deepEqual(f.confirm([1,2],200,[0,0,null]),[0]);
  assert.deepEqual(f.confirm([2],400,[0,0,null]),[0]);assert.deepEqual(f.confirm([],600,[0,0,null]),[]);
});
test('13: teclas negras seleccionables y carcasa impide seleccionar desde detrás',()=>{
  const s=buildVirtualStage();s.camera.aspect=1.5;s.camera.updateProjectionMatrix();
  placeVirtualInstrument(s.instrument,new Quaternion(),{distance:2.8,height:-.15,tilt:35});
  s.scene.updateMatrixWorld(true);s.camera.updateMatrixWorld(true);
  const selection=createPianoSelection(s.camera,s.instrument,s.target);
  for(const note of [1,3,6,8,10]) {
    const key=s.instrument.children.find((o)=>o.userData.note===note),hand=fullHand();
    const v=new Vector3(0,.061,0).applyMatrix4(key.matrixWorld).project(s.camera);
    hand[8]={x:(v.x+1)/2,y:(1-v.y)/2,z:0};
    // Imagen de aspecto1.5 y viewport1.5: conversión directa sin letterbox.
    selection.setFrame({points:hand,hands:[hand],width:1500,height:1000,timestamp:0});
    assert.equal(selection.update(1.5).hits[0].key,note);
  }
  s.camera.position.z=-8;s.camera.lookAt(s.instrument.position);s.camera.updateMatrixWorld(true);
  const key=s.instrument.children.find((o)=>o.userData.note===0),hand=fullHand();
  const v=new Vector3(0,.041,.25).applyMatrix4(key.matrixWorld).project(s.camera);
  hand[8]={x:(v.x+1)/2,y:(1-v.y)/2,z:0};
  selection.setFrame({points:hand,width:1500,height:1000,timestamp:1});
  assert.equal(selection.update(1.5).hits[0].key,null);
});
test('13: error de permiso de audio queda visible y permite reintentar sin voces tardías',async()=>{
  const f=virtualAudioFixture(()=>Promise.reject(new Error('Permiso simulado')));
  await f.audio.enable();assert.equal(f.states.at(-1).enabled,false);assert.match(f.states.at(-1).message,/Permiso simulado/);
  assert.equal(f.contexts[0].voices.length,0);assert.equal(f.contexts[0].closed,1);
});
