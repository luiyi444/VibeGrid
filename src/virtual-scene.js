import {
  Scene, Color, Fog, PerspectiveCamera, Group, Mesh, BoxGeometry, TorusGeometry,
  MeshStandardMaterial, HemisphereLight, DirectionalLight, GridHelper, WebGLRenderer,
  OrthographicCamera, BufferGeometry, Float32BufferAttribute, Points, PointsMaterial,
  LineSegments, LineBasicMaterial, Raycaster, Vector2, Vector3, Quaternion, Matrix4,
} from 'three';

/**
 * Adaptador JavaScript de Three.js 0.180.0 (el paquete no incluye tipos TS).
 * JSDoc fija nuestra interfaz; permisos, orientación y control están en TS.
 * @typedef {import('./orientation-math').Rotation} Rotation
 * @typedef {import('./virtual-config').VirtualPlacement} Placement
 * @typedef {import('./virtual-hand').VirtualHandFrame} HandFrame
 */

// La escena se puede construir/probar sin abrir WebGL. Sin modelos, texturas,
// fuentes o imágenes externas: toda la geometría se genera aquí.
export function buildVirtualStage() {
  const scene = new Scene();
  scene.background = new Color('#101827');
  scene.fog = new Fog('#101827', 10, 25);
  const camera = new PerspectiveCamera(70, 1, .05, 40);
  const instrument = new Group();
  instrument.name = 'instrumento';
  const material = (color) => new MeshStandardMaterial({ color, roughness: .65, metalness: .12 });
  const dark = material('#26354c'), white = material('#f5f7fb'), black = material('#10131c'), gold = material('#edbf62');
  const box = (width, height, depth, mat, parent, x, y, z) => {
    const mesh = new Mesh(new BoxGeometry(width, height, depth), mat);
    mesh.position.set(x, y, z); parent.add(mesh); return mesh;
  };
  box(2.8, .16, 1.05, dark, instrument, 0, 0, 0);
  box(2.65, .25, .15, dark, instrument, 0, .18, -.43);
  for (const [i, note] of [0, 2, 4, 5, 7, 9, 11].entries()) {
    const key = box(.34, .08, .82, white.clone(), instrument, (i - 3) * .36, .12, .08);
    key.name = `tecla-blanca-${i}`; key.userData.note = note; key.userData.restY = key.position.y;
  }
  for (const [x, note] of [[-.9, 1], [-.54, 3], [.18, 6], [.54, 8], [.9, 10]]) {
    const key = box(.19, .12, .47, black.clone(), instrument, x, .21, -.12);
    key.name = 'tecla-negra'; key.userData.note = note; key.userData.restY = key.position.y;
  }
  // Materiales de plantilla ya no están asociados a geometría.
  white.dispose(); black.dispose();
  box(.35, .04, .04, gold, instrument, 0, .33, -.43);
  const target = box(2.45, .1, .82, material('#f5f7fb'), instrument, 0, .13, .08);
  target.name = 'tecla-objetivo'; target.visible = false;
  scene.add(instrument);
  scene.add(new HemisphereLight('#d8eaff', '#29334c', 2.2));
  const light = new DirectionalLight('#fff2d7', 3);
  light.position.set(3, 5, 4); scene.add(light);
  const floor = new GridHelper(24, 24, '#486282', '#27354b');
  floor.position.set(0, -1.65, -5); scene.add(floor);
  // Referencias estáticas en otras direcciones y distancias virtuales.
  for (const [x, y, z, color] of [[-4, .2, -4, '#67d8ff'], [4, .2, -4, '#f59b55'], [0, 1.3, -6, '#edbf62'], [0, .3, 5, '#be96ff']]) {
    const marker = new Mesh(new TorusGeometry(.3, .065, 8, 32), material(color));
    marker.position.set(x, y, z); scene.add(marker);
  }
  return { scene, camera, instrument, target };
}

/** Dos viewports iguales, sin separar ojos ni desplazar cámara (no estéreo). */
export function virtualViewports(width, height, split, gapPixels = 16, mirrored = { x: false, y: false }) {
  const gap = Math.min(gapPixels, width / 4), eye = (width - gap) / 2;
  if (!split) return [{ x: 0, y: 0, width, height, mirrored: { x: false, y: false } }];
  // En vista doble, ambos ojos deben tener el mismo espejo para consistencia
  return [{ x: 0, y: 0, width: eye, height, mirrored: { x: mirrored.x, y: mirrored.y } }, { x: eye + gap, y: 0, width: eye, height, mirrored: { x: mirrored.x, y: mirrored.y } }];
}
/** Imagen contenida sin recorte ni espejo -> coordenadas normalizadas de vista. */
export function handPointToNdc(point, imageAspect, viewAspect, mirrored = { x: false, y: false }) {
  const width = Math.min(1, imageAspect / viewAspect), height = Math.min(1, viewAspect / imageAspect);
  const x = (point.x * 2 - 1) * width;
  const y = (1 - point.y * 2) * height;
  return { x: mirrored.x ? -x : x, y: mirrored.y ? -y : y };
}
// Proyección y raycast separados del renderer: probables con Three real sin GPU.
export function createHandSelection(camera, instrument, target) {
  const hud = new Scene(), hudCamera = new OrthographicCamera(-1, 1, 1, -1, .1, 10);
  hudCamera.position.z = 1;
  const pointGeometry = new BufferGeometry(); pointGeometry.setAttribute('position', new Float32BufferAttribute(new Float32Array(63), 3));
  const points = new Points(pointGeometry, new PointsMaterial({ color: '#fff17c', size: 5, sizeAttenuation: false, depthTest: false, depthWrite: false }));
  const pairs = [];
  for (const chain of [[0,1,2,3,4],[0,5,6,7,8],[5,9,10,11,12],[9,13,14,15,16],[13,17,18,19,20],[0,17]])
    for (let i = 1; i < chain.length; i++) pairs.push([chain[i - 1], chain[i]]);
  const lineGeometry = new BufferGeometry(); lineGeometry.setAttribute('position', new Float32BufferAttribute(new Float32Array(pairs.length * 6), 3));
  const lines = new LineSegments(lineGeometry, new LineBasicMaterial({ color: '#7ce6ca', depthTest: false, depthWrite: false }));
  const tipGeometry = new BufferGeometry(); tipGeometry.setAttribute('position', new Float32BufferAttribute([0, 0, 0], 3));
  const tip = new Points(tipGeometry, new PointsMaterial({ color: '#d5c3ff', size: 12, sizeAttenuation: false, depthTest: false, depthWrite: false }));
  lines.renderOrder = 1; points.renderOrder = 2; tip.renderOrder = 3;
  points.frustumCulled = lines.frustumCulled = tip.frustumCulled = false;
  hud.add(lines, points, tip);
  let frame = null;
  const ray = new Raycaster();
  return {
    hud, hudCamera,
    /** @param {HandFrame | null} value */
    setFrame(value) { frame = value; },
    /** @param {number} viewAspect
     * @param {{x: boolean, y: boolean}} [mirrored]
     */
    update(viewAspect, mirrored = { x: false, y: false }) {
      const valid = frame && frame.points.length === 21 && frame.width > 0 && frame.height > 0
        && frame.points.every((p) => [p.x, p.y, p.z].every(Number.isFinite));
      points.visible = lines.visible = !!valid; tip.visible = false;
      let cursor = null, hovering = false;
      if (valid) {
        const mapped = frame.points.map((p) => handPointToNdc(p, frame.width / frame.height, viewAspect, mirrored));
        pointGeometry.attributes.position.array.set(mapped.flatMap((p) => [p.x, p.y, 0])); pointGeometry.attributes.position.needsUpdate = true;
        lineGeometry.attributes.position.array.set(pairs.flatMap(([a, b]) => [mapped[a].x, mapped[a].y, 0, mapped[b].x, mapped[b].y, 0])); lineGeometry.attributes.position.needsUpdate = true;
        const index = frame.points[8];
        if (index.x >= 0 && index.x <= 1 && index.y >= 0 && index.y <= 1) {
          cursor = mapped[8]; tip.visible = true;
          tipGeometry.attributes.position.array.set([cursor.x, cursor.y, 0]); tipGeometry.attributes.position.needsUpdate = true;
          instrument.updateWorldMatrix(true, true); camera.updateWorldMatrix(true, false);
          ray.setFromCamera(new Vector2(cursor.x, cursor.y), camera);
          // Respetar carcasa/otras piezas visibles; no seleccionar a través de ellas.
          const first = ray.intersectObjects(instrument.children.filter((o) => o.visible), false)[0];
          hovering = target.visible && first?.object === target;
        }
      }
      target.material.color.set(hovering ? '#7ce6ca' : '#f5f7fb');
      target.material.emissive.set(hovering ? '#164b3b' : '#000000');
      tip.material.color.set(hovering ? '#7ce6ca' : '#d5c3ff');
      return { visible: !!valid, hovering, cursor };
    },
  };
}

/** Colocación matemática separada de WebGL para verificarla con Node. */
export function placeVirtualInstrument(instrument, anchor, value) {
  instrument.scale.setScalar(Math.max(.5, Math.min(1.6, value.scale ?? 1)));
  instrument.position.set(0, value.height, -value.distance).applyQuaternion(anchor);
  instrument.quaternion.copy(anchor).multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), value.tilt * Math.PI / 180));
}
export function renderVirtualViews(renderer, scene, camera, hud, hudCamera, regions, showHand) {
  renderer.setScissorTest(false); renderer.clear();
  for (const rect of regions) {
    renderer.setViewport(rect.x, rect.y, rect.width, rect.height);
    renderer.setScissor(rect.x, rect.y, rect.width, rect.height); renderer.setScissorTest(true);
    const mirrored = rect.mirrored;
    const mirrorMatrix = new Matrix4();
    if (mirrored.x) mirrorMatrix.makeScale(-1, 1, 1);
    if (mirrored.y) mirrorMatrix.multiply(new Matrix4().makeScale(1, -1, 1));
    if ((mirrored.x || mirrored.y) && camera.projectionMatrix) {
      camera.projectionMatrix.multiply(mirrorMatrix);
    }
    renderer.autoClear = true; renderer.render(scene, camera);
    if ((mirrored.x || mirrored.y) && camera.projectionMatrix) {
      camera.projectionMatrix.multiply(mirrorMatrix);
    }
    if (showHand) { renderer.autoClear = false; renderer.clearDepth(); renderer.render(hud, hudCamera); }
  }
  renderer.autoClear = true; renderer.setScissorTest(false);
}

/**
 * @param {HTMLCanvasElement} canvas
 * @param {(now: number, fps: number) => void} onFrame
 * @param {(message: string) => void} onFailure
 * @param {{ maxPixelRatio: number, maxFramesPerSecond: number, splitGapPixels?: number }} options
 * @param {(state: {visible: boolean, hovering: boolean, cursor: {x: number, y: number} | null, frame: HandFrame | null, hits: import('./virtual-piano').VirtualKeyHit[]}) => void} [onSelection]
 */
export function createVirtualScene(canvas, onFrame, onFailure, options, onSelection = () => {}) {
  const { scene, camera, instrument, target } = buildVirtualStage();
  const selection = createPianoSelection(camera, instrument, target);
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
    width = Math.max(1, Math.round(bounds.width)); height = Math.max(1, Math.round(bounds.height));
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, options.maxPixelRatio)); renderer.setSize(width, height, false);
    regions = virtualViewports(width, height, split, options.splitGapPixels ?? 16, mirrored);
    camera.aspect = regions[0].width / height; camera.updateProjectionMatrix();
  }
  const observer = new ResizeObserver(resize); observer.observe(canvas); resize();
  return {
    /** @param {Placement} value */
    setPlacement(value) { placement = { ...value }; applyPlacement(); },
    /** @param {Rotation} value */
    setPose(value) { camera.quaternion.set(value[0], value[1], value[2], value[3]); },
    placeInFront() { anchor.copy(camera.quaternion); applyPlacement(); },
    /** @param {boolean} value */
    setSplit(value) { split = value; resize(); },
    /** @param {{x: boolean, y: boolean}} value */
    setMirrored(value) { mirrored = value ?? { x: false, y: false }; resize(); },
    /** @param {boolean} value */
    setHandMode(value) {
      target.visible = false; // El piano completo permanece visible.
      if (!value) selection.setPressed([]);
      if (!value) selection.setFrame(null);
    },
    /** @param {HandFrame | null} value */
    setHandFrame(value) { selection.setFrame(value); },
    /** @param {number[]} notes */
    setPressed(notes) { selection.setPressed(notes); },
    /** @param {number[]} noteIndices */
    setScaleHighlight(noteIndices) { selection.setScaleHighlight(noteIndices); },
    start() {
      if (disposed) return;
      renderer.setAnimationLoop((now) => {
        try {
          if (disposed) return;
          onFrame(now, rate); // Una captura/inferencia/actualización antes de dibujar vistas.
          if (now - previous < 1000 / options.maxFramesPerSecond) return;
          previous = now;
          const state = selection.update(camera.aspect, mirrored); onSelection(state);
          renderVirtualViews(renderer, scene, camera, selection.hud, selection.hudCamera, regions, state.visible);
          frames++;
          if (rateStart < 0) rateStart = now;
          if (now - rateStart >= 1000) { rate = Math.round(frames * 1000 / (now - rateStart)); frames = 0; rateStart = now; }
        } catch (error) { onFailure(`Fallo de escena/manos: ${error instanceof Error ? error.message : String(error)}`); }
      });
    },
    stop() {
      if (disposed) return;
      renderer.setAnimationLoop(null);
    },
    dispose() {
      if (disposed) return;
      disposed = true; renderer.setAnimationLoop(null); observer.disconnect();
      canvas.removeEventListener('webglcontextlost', contextLost);
      try { renderer.setScissorTest(false); renderer.clear(); }
      finally { try { disposeObjects(); } finally { renderer.dispose(); } }
    },
  };
}


/** Dos esqueletos y seis rayos; una selección compartida antes de ambos ojos. */
export function createPianoSelection(camera, instrument, target) {
  const overlays = [createHandSelection(camera, instrument, target), createHandSelection(camera, instrument, target)];
  const hud = new Scene(); overlays.forEach((overlay) => hud.add(overlay.hud));
  const geometry = new BufferGeometry(); geometry.setAttribute('position', new Float32BufferAttribute(new Float32Array(18), 3));
  const tips = new Points(geometry, new PointsMaterial({ color: '#d5c3ff', size: 11, sizeAttenuation: false, depthTest: false, depthWrite: false }));
  tips.frustumCulled = false; tips.renderOrder = 4; hud.add(tips);
  const ray = new Raycaster(); let frame = null, pressed = new Set(), hovered = new Set(), scaleHighlight = new Set();
  const keys = instrument.children.filter((o) => Number.isInteger(o.userData.note));
  const paint = (selected) => keys.forEach((key) => {
    const active = pressed.has(key.userData.note), hover = selected.has(key.userData.note), inScale = scaleHighlight.has(key.userData.note);
    key.material.color.set(active ? '#edbf62' : hover ? '#7ce6ca' : inScale ? '#7c9eff' : key.name === 'tecla-negra' ? '#10131c' : '#f5f7fb');
    key.material.emissive.set(active ? '#5b3210' : hover ? '#164b3b' : inScale ? '#1a2a5b' : '#000000');
    // Feedback solo de color: no alterar la geometría usada por raycast al pulsar.
  });
  return {
    hud, hudCamera: overlays[0].hudCamera,
    /** @param {HandFrame | null} value */
    setFrame(value) {
      frame = value;
      const hands = value?.hands ?? (value ? [value.points] : []);
      overlays.forEach((o,i) => o.setFrame(hands[i] ? {...value, points:hands[i]} : null));
      if (!value) { pressed.clear(); paint(new Set()); }
    },
    /** @param {number[]} notes */
    setPressed(notes) { pressed = new Set(notes); paint(hovered); },
    /** @param {number[]} noteIndices */
    setScaleHighlight(noteIndices) { scaleHighlight = new Set(noteIndices); paint(hovered); },
    /** @param {number} viewAspect
     * @param {boolean} [mirrored]
     */
    update(viewAspect, mirrored = false) {
      const states = overlays.map((overlay) => overlay.update(viewAspect, mirrored));
      const hands = frame?.hands ?? (frame ? [frame.points] : []), hits = [], positions = [], selected = new Set();
      instrument.updateWorldMatrix(true, true); camera.updateWorldMatrix(true, false);
      hands.slice(0,2).forEach((hand,h) => {
        if (!states[h].visible) return;
        for (const [i,finger] of ['index','middle','ring'].entries()) {
          const p = hand[8+i*4]; let key = null;
          if (p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1) {
            const cursor = handPointToNdc(p,frame.width/frame.height,viewAspect,mirrored);
            positions.push(cursor.x,cursor.y,0);
            ray.setFromCamera(new Vector2(cursor.x,cursor.y),camera);
            const first = ray.intersectObjects(instrument.children.filter((o) => o.visible),false)[0];
            if (Number.isInteger(first?.object.userData.note)) { key = first.object.userData.note; selected.add(key); }
          }
          hits.push({hand:h,finger,key});
        }
      });
      geometry.attributes.position.array.fill(0); geometry.attributes.position.array.set(positions);
      geometry.attributes.position.needsUpdate = true; geometry.setDrawRange(0,positions.length/3); tips.visible = positions.length > 0;
      hovered = selected; paint(selected);
      return {visible:states.some((s) => s.visible),hovering:selected.size > 0,cursor:states.find((s) => s.cursor)?.cursor ?? null,frame,hits};
    },
  };
}