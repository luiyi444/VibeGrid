import { readFile, writeFile, mkdir, copyFile, readdir, rename } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const target = new URL('public/mediapipe/', root);
const packageRoot = new URL('node_modules/@mediapipe/tasks-vision/', root);
const expectedVersion = '1.2.2';
const modelUrl = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const isTaskBundle = (bytes) => bytes.length > 1000000 && bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])) >= bytes.length - 65557;
const modelPath = new URL('hand_landmarker.task', target);
const manifestPath = new URL('manifest.json', target);

try {
  const pkg = JSON.parse(await readFile(new URL('package.json', packageRoot), 'utf8'));
  if (pkg.version !== expectedVersion) throw new Error(`Se esperaba MediaPipe ${expectedVersion}, instalado ${pkg.version}. No mezclar SDK y WASM.`);
  if (process.argv.includes('--check')) {
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    if (manifest.packageVersion !== pkg.version || manifest.modelSource !== modelUrl) throw new Error('El manifiesto de recursos no coincide con la versión configurada.');
    for (const [name, info] of Object.entries(manifest.files)) {
      const bytes = await readFile(new URL(name, target));
      if (bytes.length !== info.bytes || hash(bytes) !== info.sha256) throw new Error(`Recurso alterado o incompleto: ${name}`);
    }
    if (!manifest.files['hand_landmarker.task'] || !manifest.files['wasm/vision_wasm_internal.wasm']) throw new Error('Faltan recursos obligatorios en el manifiesto.');
    console.log(`Recursos locales verificados: MediaPipe ${pkg.version}, ${Object.keys(manifest.files).length} archivos.`);
  } else {
    await mkdir(new URL('wasm/', target), { recursive: true });
    const files = {};
    for (const name of await readdir(new URL('wasm/', packageRoot))) {
      if (!name.endsWith('.js') && !name.endsWith('.wasm')) continue;
      const source = new URL(`wasm/${name}`, packageRoot);
      await copyFile(source, new URL(`wasm/${name}`, target));
      const bytes = await readFile(source);
      files[`wasm/${name}`] = { bytes: bytes.length, sha256: hash(bytes) };
    }
    const licenseName = 'LICENSE-APACHE-2.0.txt';
    const license = await readFile(new URL('node_modules/typescript/LICENSE.txt', root));
    await writeFile(new URL(licenseName, target), license);
    files[licenseName] = { bytes: license.length, sha256: hash(license) };
    const noticeName = 'NOTICE.txt';
    const notice = Buffer.from(`MediaPipe Tasks Vision ${pkg.version} — Google / MediaPipe contributors. Apache-2.0.\nPaquete: https://www.npmjs.com/package/@mediapipe/tasks-vision\nModelo Hand Landmarker full float16 v1: ${modelUrl}\nModelo: https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker\nLicencia del modelo según su Model Card: Apache-2.0.\nTexto Apache-2.0 copiado del LICENSE.txt distribuido con TypeScript.\n`);
    await writeFile(new URL(noticeName, target), notice);
    files[noticeName] = { bytes: notice.length, sha256: hash(notice) };
    let model;
    try { model = await readFile(modelPath); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (!model) {
      console.log(`Descargando modelo de Google: ${modelUrl}`);
      const response = await fetch(modelUrl, { signal: AbortSignal.timeout(60000) });
      if (!response.ok) throw new Error(`Descarga del modelo: HTTP ${response.status}`);
      model = Buffer.from(await response.arrayBuffer());
      // El modelo .task es un paquete ZIP; evitar guardar HTML de errores como modelo.
      if (!isTaskBundle(model)) throw new Error('El modelo descargado no parece un paquete .task válido.');
      const partial = new URL('hand_landmarker.task.part', target);
      await writeFile(partial, model);
      await rename(partial, modelPath);
    }
    if (!isTaskBundle(model)) throw new Error('Modelo local inválido: revisar archivo antes de reemplazarlo.');
    files['hand_landmarker.task'] = { bytes: model.length, sha256: hash(model) };
    await writeFile(manifestPath, JSON.stringify({ packageVersion: pkg.version, modelSource: modelUrl, files }, null, 2) + '\n');
    console.log(`Recursos preparados en ${fileURLToPath(target)}. Modelo: ${model.length} bytes, SHA-256 ${hash(model)}.`);
  }
} catch (error) {
  console.error(`No se pudieron preparar/verificar recursos de manos: ${error.message}`);
  if (error.cause) console.error(`Causa: ${error.cause.message}`);
  console.error('Ejecuta npm run prepare:hands desde una terminal con conexión y luego npm run check:assets.');
  process.exitCode = 1;
}
