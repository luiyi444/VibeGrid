import {
  Scene, Color, Fog, PerspectiveCamera, Group, Mesh, CylinderGeometry, TorusGeometry,
  SphereGeometry, BoxGeometry, MeshStandardMaterial, MeshPhongMaterial, HemisphereLight,
  DirectionalLight, GridHelper, WebGLRenderer, OrthographicCamera, BufferGeometry,
  Float32BufferAttribute, Points, PointsMaterial, LineSegments, LineBasicMaterial,
  Raycaster, Vector2, Vector3, Quaternion,
} from 'three';
import { virtualViewports, handPointToNdc, placeVirtualInstrument, renderVirtualViews } from './virtual-scene.js';

/**
 * Escena de batería virtual: kit de percusión procedural con golpe por raycast.
 * @typedef {import('./orientation-math').Rotation} Rotation
 * @typedef {import('./virtual-config').VirtualPlacement} Placement
 * @typedef {import('./virtual-hand').VirtualHandFrame} HandFrame
 */

// Piezas del kit y sus propiedades de sonido.
export const DRUM_PIECES = {
  kick:     { label: 'Bombo',    sound: 'kick' },
  snare:    { label: 'Caja',     sound: 'snare' },
  tom1:     { label: 'Tom alto', sound: 'tom1' },
  tom2:     { label: 'Tom medio', sound: 'tom2' },
  floortom: { label: 'Tom suelo', sound: 'floortom' },
  hihat:    { label: 'Hi-hat',   sound: 'hihat' },
  crash:    { label: 'Crash',    sound: 'crash' },
  ride:     { label: 'Ride',     sound: 'ride' },
};

/**
 * Construye la escena de batería con geometría procedural.
 * Sin modelos externos: todo se genera con cilindros/torus/esferas.
 */
export function buildDrumStage() {
  const scene = new Scene();
  scene.background = new Color('#101827');
  scene.fog = new Fog('#101827', 10, 25);
  const camera = new PerspectiveCamera(70, 1, .05, 40);
  const instrument = new Group();
  instrument.name = 'bateria';

  const drumMaterial = /** @param {string} color */ (color, roughness = .5, metalness = .1) =>
    new MeshStandardMaterial({ color, roughness, metalness });
  const skinMaterial = new MeshPhongMaterial({ color: '#e8e0d0', shininess: 30, specular: '#ffffff' });
  const metalMaterial = new MeshStandardMaterial({ color: '#b0b8c8', roughness: .3, metalness: .8 });
  const goldMaterial = new MeshStandardMaterial({ color: '#d4af37', roughness: .35, metalness: .7 });
  const woodMaterial = new MeshStandardMaterial({ color: '#8b5e3c', roughness: .6, metalness: .05 });

  /**
   * @param {number} radius
   * @param {number} height
   * @param {MeshStandardMaterial} material
   * @param {Group} parent
   * @param {number} x
   * @param {number} y
   * @param {number} z
   * @param {number} rotationX
   */
  const drumShell = (radius, height, material, parent, x, y, z, rotationX = 0) => {
    const mesh = new Mesh(new CylinderGeometry(radius, radius, height, 32), material);
    mesh.position.set(x, y, z);
    mesh.rotation.x = rotationX;
    parent.add(mesh);
    return mesh;
  };

  /**
   * @param {number} radius
   * @param {MeshPhongMaterial} material
   * @param {Group} parent
   * @param {number} x
   * @param {number} y
   * @param {number} z
   * @param {number} rotationX
   */
  const drumHead = (radius, material, parent, x, y, z, rotationX = 0) => {
    const head = new Mesh(new CylinderGeometry(radius * .92, radius * .92, .015, 32), material);
    head.position.set(x, y, z);
    head.rotation.x = rotationX;
    parent.add(head);
    return head;
  };

  /**
   * @param {number} radius
   * @param {number} thickness
   * @param {MeshStandardMaterial} material
   * @param {Group} parent
   * @param {number} x
   * @param {number} y
   * @param {number} z
   * @param {number} tiltX
   * @param {number} tiltZ
   */
  const cymbal = (radius, thickness, material, parent, x, y, z, tiltX = 0, tiltZ = 0) => {
    const c = new Mesh(new CylinderGeometry(radius, radius * .85, thickness, 48), material);
    c.position.set(x, y, z);
    c.rotation.x = tiltX;
    c.rotation.z = tiltZ;
    parent.add(c);
    return c;
  };

  /**
   * @param {number} height
   * @param {Group} parent
   * @param {number} x
   * @param {number} y
   * @param {number} z
   */
  const stand = (height, parent, x, y, z) => {
    const pole = new Mesh(new CylinderGeometry(.02, .02, height, 8), metalMaterial);
    pole.position.set(x, y + height / 2, z);
    parent.add(pole);
    return pole;
  };

  // Bombo (kick) - grande, al centro, apoyado horizontalmente
  const kick = drumShell(.32, .35, woodMaterial, instrument, 0, .38, -.2, Math.PI / 2);
  kick.name = 'drum-kick';
  kick.userData = { instrument: 'drum', piece: 'kick' };
  const kickHead = drumHead(.30, skinMaterial, instrument, 0, .38, .035, Math.PI / 2);
  kickHead.name = 'drum-kick-head';
  kickHead.userData = { instrument: 'drum', piece: 'kick' };

  // Caja (snare) - izquierda, en pedestal
  stand(.4, instrument, -.85, .1, -.05);
  const snare = drumShell(.2, .14, metalMaterial, instrument, -.85, .55, -.05);
  snare.name = 'drum-snare';
  snare.userData = { instrument: 'drum', piece: 'snare' };
  const snareHead = drumHead(.18, skinMaterial, instrument, -.85, .63, -.05);
  snareHead.name = 'drum-snare-head';
  snareHead.userData = { instrument: 'drum', piece: 'snare' };

  // Tom alto - montado sobre bombo, izquierda
  const tom1 = drumShell(.17, .14, woodMaterial, instrument, -.35, .75, -.25, Math.PI / 2);
  tom1.name = 'drum-tom1';
  tom1.userData = { instrument: 'drum', piece: 'tom1' };
  const tom1Head = drumHead(.15, skinMaterial, instrument, -.35, .75, -.17, Math.PI / 2);
  tom1Head.name = 'drum-tom1-head';
  tom1Head.userData = { instrument: 'drum', piece: 'tom1' };

  // Tom medio - montado sobre bombo, derecha
  const tom2 = drumShell(.2, .16, woodMaterial, instrument, .35, .75, -.25, Math.PI / 2);
  tom2.name = 'drum-tom2';
  tom2.userData = { instrument: 'drum', piece: 'tom2' };
  const tom2Head = drumHead(.18, skinMaterial, instrument, .35, .75, -.16, Math.PI / 2);
  tom2Head.name = 'drum-tom2-head';
  tom2Head.userData = { instrument: 'drum', piece: 'tom2' };

  // Tom suelo - derecha, grande
  stand(.25, instrument, .9, .05, -.15);
  const floortom = drumShell(.25, .3, woodMaterial, instrument, .9, .35, -.15);
  floortom.name = 'drum-floortom';
  floortom.userData = { instrument: 'drum', piece: 'floortom' };
  const floortomHead = drumHead(.23, skinMaterial, instrument, .9, .51, -.15);
  floortomHead.name = 'drum-floortom-head';
  floortomHead.userData = { instrument: 'drum', piece: 'floortom' };

  // Hi-hat - izquierda extrema, dos platos apilados
  stand(.55, instrument, -1.15, .05, .1);
  const hihatTop = cymbal(.19, .01, goldMaterial, instrument, -1.15, .68, .1, .06);
  hihatTop.name = 'drum-hihat';
  hihatTop.userData = { instrument: 'drum', piece: 'hihat' };
  const hihatBottom = cymbal(.19, .01, goldMaterial, instrument, -1.15, .65, .1, .06);
  hihatBottom.name = 'drum-hihat-bottom';
  hihatBottom.userData = { instrument: 'drum', piece: 'hihat' };

  // Crash - atrás izquierda, inclinado
  stand(.6, instrument, -0.75, .05, .3);
  const crash = cymbal(.22, .008, goldMaterial, instrument, -.75, .78, .3, .35);
  crash.name = 'drum-crash';
  crash.userData = { instrument: 'drum', piece: 'crash' };

  // Ride - atrás derecha, inclinado
  stand(.6, instrument, .75, .05, .3);
  const ride = cymbal(.26, .008, goldMaterial, instrument, .75, .78, .3, .35);
  ride.name = 'drum-ride';
  ride.userData = { instrument: 'drum', piece: 'ride' };

  // Base de la batería
  const base = new Mesh(new BoxGeometry(2.6, .1, 1.2), new MeshStandardMaterial({ color: '#26354c', roughness: .7 }));
  base.position.set(0, .02, -.1);
  instrument.add(base);

  scene.add(instrument);
  scene.add(new HemisphereLight('#d8eaff', '#29334c', 2.2));
  const light = new DirectionalLight('#fff2d7', 3);
  light.position.set(3, 5, 4);
  scene.add(light);
  const floor = new GridHelper(24, 24, '#486282', '#27354b');
  floor.position.set(0, -1.65, -5);
  scene.add(floor);

  // Marcadores de referencia
  for (const [x, y, z, color] of [[-4, .2, -4, '#67d8ff'], [4, .2, -4, '#f59b55'], [0, 1.3, -6, '#edbf62'], [0, .3, 5, '#be96ff']]) {
    const marker = new Mesh(new TorusGeometry(.3, .065, 8, 32), new MeshStandardMaterial({ color }));
    marker.position.set(x, y, z);
    scene.add(marker);
  }

  return { scene, camera, instrument };
}

/**
 * Crea la selección de golpe: raycast desde los dedos contra las piezas de batería.
 * Al detectar un golpe, llama a onHit con { piece, hand, finger, velocity }.
 * @param {PerspectiveCamera} camera
 * @param {Group} instrument
 * @param {function({ piece: string, hand: number, finger: string, velocity: number }): void} [onHit]
 */
export function createDrumSelection(camera, instrument, onHit) {
  const hud = new Scene(), hudCamera = new OrthographicCamera(-1, 1, 1, -1, .1, 10);
  hudCamera.position.z = 1;

  const pointGeometry = new BufferGeometry();
  pointGeometry.setAttribute('position', new Float32BufferAttribute(new Float32Array(63), 3));
  const points = new Points(pointGeometry, new PointsMaterial({ color: '#fff17c', size: 5, sizeAttenuation: false, depthTest: false, depthWrite: false }));

  const pairs = [];
  for (const chain of [[0,1,2,3,4],[0,5,6,7,8],[5,9,10,11,12],[9,13,14,15,16],[13,17,18,19,20],[0,17]])
    for (let i = 1; i < chain.length; i++) pairs.push([chain[i - 1], chain[i]]);
  const lineGeometry = new BufferGeometry();
  lineGeometry.setAttribute('position', new Float32BufferAttribute(new Float32Array(pairs.length * 6), 3));
  const lines = new LineSegments(lineGeometry, new LineBasicMaterial({ color: '#7ce6ca', depthTest: false, depthWrite: false }));

  const tipGeometry = new BufferGeometry();
  tipGeometry.setAttribute('position', new Float32BufferAttribute([0, 0, 0], 3));
  const tip = new Points(tipGeometry, new PointsMaterial({ color: '#d5c3ff', size: 12, sizeAttenuation: false, depthTest: false, depthWrite: false }));

  lines.renderOrder = 1; points.renderOrder = 2; tip.renderOrder = 3;
  points.frustumCulled = lines.frustumCulled = tip.frustumCulled = false;
  hud.add(lines, points, tip);

  let frame = null;
  const ray = new Raycaster();
  const pieces = instrument.children.filter((o) => o.userData?.instrument === 'drum');
  const hitFlash = new Map(); // piece -> { mesh, timeout }

  const flashPiece = (mesh) => {
    if (hitFlash.has(mesh.name)) return;
    const original = mesh.material.clone();
    const flashMat = mesh.material.clone();
    flashMat.emissive = new Color('#ff6b35');
    mesh.material = flashMat;
    const timeout = setTimeout(() => {
      mesh.material = original;
      hitFlash.delete(mesh.name);
    }, 120);
    hitFlash.set(mesh.name, { mesh, timeout, original });
  };

  return {
    hud, hudCamera,
    /** @param {HandFrame | null} value */
    setFrame(value) { frame = value; },
    /** @param {number} viewAspect */
    update(viewAspect) {
      const valid = frame && frame.points.length === 21 && frame.width > 0 && frame.height > 0
        && frame.points.every((p) => [p.x, p.y, p.z].every(Number.isFinite));
      points.visible = lines.visible = !!valid;
      tip.visible = false;

      if (valid) {
        const mapped = frame.points.map((p) => handPointToNdc(p, frame.width / frame.height, viewAspect));
        pointGeometry.attributes.position.array.set(mapped.flatMap((p) => [p.x, p.y, 0]));
        pointGeometry.attributes.position.needsUpdate = true;
        lineGeometry.attributes.position.array.set(pairs.flatMap(([a, b]) => [mapped[a].x, mapped[a].y, 0, mapped[b].x, mapped[b].y, 0]));
        lineGeometry.attributes.position.needsUpdate = true;

        const index = frame.points[8];
        if (index.x >= 0 && index.x <= 1 && index.y >= 0 && index.y <= 1) {
          const cursor = mapped[8];
          tip.visible = true;
          tipGeometry.attributes.position.array.set([cursor.x, cursor.y, 0]);
          tipGeometry.attributes.position.needsUpdate = true;
          instrument.updateWorldMatrix(true, true);
          camera.updateWorldMatrix(true, false);
          ray.setFromCamera(new Vector2(cursor.x, cursor.y), camera);
          const first = ray.intersectObjects(pieces, false)[0];
          if (first && first.object.userData?.piece) {
            const piece = first.object.userData.piece;
            onHit?.({ piece, hand: 0, finger: 'index', velocity: .8 });
            flashPiece(first.object);
          }
        }
      }
      return { visible: !!valid, cursor: null };
    },
  };
}

/**
 * API pública: createDrumScene(canvas, onFrame, onFailure, options, onHit)
 * Misma firma que createVirtualScene pero para batería.
 * @param {HTMLCanvasElement} canvas
 * @param {(now: number, fps: number) => void} onFrame
 * @param {(message: string) => void} onFailure
 * @param {{ maxPixelRatio: number, maxFramesPerSecond: number, splitGapPixels?: number }} options
 * @param {function({ piece: string, hand: number, finger: string, velocity: number }): void} [onHit]
 */
export function createDrumScene(canvas, onFrame, onFailure, options, onHit) {
  const { scene, camera, instrument } = buildDrumStage();
  const selection = createDrumSelection(camera, instrument, onHit);
  let renderer, split = false, mirrored = false, regions = [], width = 1, height = 1;
  const anchor = new Quaternion();
  let placement = null;
  const applyPlacement = () => {
    if (!placement) return;
    placeVirtualInstrument(instrument, anchor, placement);
  };

  const disposeObjects = () => {
    const geometries = new Set(), materials = new Set();
    for (const root of [scene, selection.hud]) root.traverse((object) => {
      if (object.geometry) geometries.add(object.geometry);
      for (const mat of Array.isArray(object.material) ? object.material : object.material ? [object.material] : []) materials.add(mat);
    });
    for (const geometry of geometries) geometry.dispose();
    for (const mat of materials) mat.dispose();
  };

  try { renderer = new WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'default' }); }
  catch (error) { disposeObjects(); throw new Error(`No se pudo iniciar WebGL 2: ${error instanceof Error ? error.message : String(error)}`); }

  let disposed = false, frames = 0, rate = 0, rateStart = -1, previous = -Infinity;
  const contextLost = (event) => { event.preventDefault(); onFailure('Se perdió el contexto gráfico. Escena, sensores y cámara detenidos; vuelve a iniciar cuando esté disponible.'); };
  canvas.addEventListener('webglcontextlost', contextLost);

  function resize() {
    if (disposed) return;
    const bounds = canvas.getBoundingClientRect();
    width = Math.max(1, Math.round(bounds.width));
    height = Math.max(1, Math.round(bounds.height));
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, options.maxPixelRatio));
    renderer.setSize(width, height, false);
    regions = virtualViewports(width, height, split, options.splitGapPixels ?? 16, mirrored);
    camera.aspect = regions[0].width / height;
    camera.updateProjectionMatrix();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();

  return {
    /** @param {Placement} value */
    setPlacement(value) { placement = { ...value }; applyPlacement(); },
    /** @param {Rotation} value */
    setPose(value) { camera.quaternion.set(value[0], value[1], value[2], value[3]); },
    placeInFront() { anchor.copy(camera.quaternion); applyPlacement(); },
    /** @param {boolean} value */
    setSplit(value) { split = value; resize(); },
    /** @param {boolean} value */
    setMirrored(value) { mirrored = value; resize(); },
    /** @param {boolean} value */
    setHandMode(value) {
      if (!value) selection.setFrame(null);
    },
    /** @param {HandFrame | null} value */
    setHandFrame(value) { selection.setFrame(value); },
    setPressed() { /* No-op for drums: hits are momentary */ },
    start() {
      if (disposed) return;
      renderer.setAnimationLoop((now) => {
        try {
          if (disposed) return;
          onFrame(now, rate);
          if (now - previous < 1000 / options.maxFramesPerSecond) return;
          previous = now;
          const state = selection.update(camera.aspect, mirrored);
          renderVirtualViews(renderer, scene, camera, selection.hud, selection.hudCamera, regions, state.visible);
          frames++;
          if (rateStart < 0) rateStart = now;
          if (now - rateStart >= 1000) { rate = Math.round(frames * 1000 / (now - rateStart)); frames = 0; rateStart = now; }
        } catch (error) { onFailure(`Fallo de escena/batería: ${error instanceof Error ? error.message : String(error)}`); }
      });
    },
    stop() {
      if (disposed) return;
      renderer.setAnimationLoop(null);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      renderer.setAnimationLoop(null);
      observer.disconnect();
      canvas.removeEventListener('webglcontextlost', contextLost);
      try { renderer.setScissorTest(false); renderer.clear(); }
      finally { try { disposeObjects(); } finally { renderer.dispose(); } }
    },
  };
}