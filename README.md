# VibeGrid

Piano virtual 3D y batería virtual controlados mediante las manos, ejecutados directamente en el navegador. VisionHUB combina visión por computador, gráficos interactivos y síntesis de sonido para explorar interfaces gestuales con un teléfono y un visor pasivo VR BOX.

La aplicación se desarrolla desde Linux y se abre en Safari del iPhone mediante HTTPS, sin compilación nativa de iOS, Mac ni Xcode.

## Características

### Piano (instrumento principal)
- **Piano de una octava:** doce notas, de Do4 a Si4, con teclas blancas y negras y respuesta visual.
- **Interacción con ambas manos:** índice, medio y anular seleccionan y pulsan teclas mediante extensión y flexión.
- **Acordes:** varias notas simultáneas y liberación independiente; varios dedos sobre la misma tecla comparten una voz.
- **Calibración gestual:** ajuste de reposo y flexión por dedo.
- **Visualizador de escalas/acordes:** resalta en azul las teclas pertenecientes a la tónica y escala seleccionadas (Mayor, Menor, Pentatónica mayor/menor, Cromática, Blues). Ajustes persistentes entre sesiones.

### Batería (segundo instrumento)
- **Kit completo procedimental:** bombo, caja, tres toms, hi-hat, crash y ride con geometría 3D realista.
- **Síntesis percusiva por pieza:** Web Audio API genera sonidos específicos (patada grave, caja con ruido filtrado, toms con armónicos, hi-hat metálico, platos con decaimiento).
- **Detección por golpe:** transición de dedo extendido → flexionado dispara la percusión; velocidad estimada por distancia recorrida en el frame.
- **Sin calificación de acordes:** notas momentáneas, no sostenidas como el piano.

### Comunes a ambos instrumentos
- **Colocación ajustable:** distancia, altura, inclinación, escala y recentrado del instrumento.
- **Orientación del teléfono:** exploración de la escena mediante giros y controles manuales alternativos.
- **Visor dividido:** dos regiones con la misma composición para visores pasivos, con controles que se pueden ocultar y recuperar tocando la pantalla.
- **Vista espejo (mirrored):** invierte ambos ejes X e Y (rotación 180°) para usar la cámara frontal del móvil — la mano derecha aparece a la derecha, arriba sigue arriba.
- **Procesamiento local:** cámara y detección de manos en el dispositivo, sin guardar ni enviar imágenes.

## Cómo funciona

La cámara proporciona fotogramas a MediaPipe Hand Landmarker. Sus puntos de referencia se proyectan sobre la escena; un cálculo de intersección identifica la tecla/pieza apuntada y la flexión relativa del dedo determina su pulsación o liberación. Three.js dibuja el instrumento y Web Audio genera el sonido.

Una sola captura e inferencia alimentan tanto la vista normal como el visor dividido. Cámara, detección, orientación y sonido se activan mediante controles independientes.

## Tecnologías

| Componente | Tecnología |
|---|---|
| Lógica e interfaz | TypeScript, JavaScript, HTML y CSS |
| Desarrollo y compilación | Vite 8.3.7 y TypeScript 5.9.3 |
| Escena y selección 3D | Three.js 0.180.0 y WebGL 2 |
| Detección de manos | MediaPipe Tasks Vision 1.2.2, Hand Landmarker y WebAssembly |
| Captura y orientación | MediaDevices y Device Orientation |
| Sonido | Web Audio API (síntesis aditiva, FM y ruido filtrado) |

## Inicio rápido

Requisitos: Node.js **22.12 o superior**, npm y un navegador con WebGL 2. Para cámara y sensores en el teléfono se necesita HTTPS y los permisos correspondientes.

Desde una terminal, dentro de la carpeta del repositorio:

```bash
npm ci
npm run prepare:hands
npm run dev
```

Abre **http://127.0.0.1:5173** en el ordenador. El servidor permanece activo hasta pulsar `Ctrl+C`.

`npm ci` instala las versiones fijadas en `package-lock.json`. `prepare:hands` copia los archivos WASM del paquete instalado y descarga el modelo oficial de Google cuando no existe localmente. Estos recursos se generan en `public/mediapipe/` y se excluyen de Git.

Para volver a abrir el proyecto otro día basta con ejecutar `npm run dev` desde su carpeta.

## Acceso desde el móvil (iPhone Safari / Android Chrome)

### Opción A: HTTPS local con ngrok (recomendado para desarrollo)

```bash
# Terminal 1: servidor de desarrollo
npm run dev

# Terminal 2: túnel HTTPS
npx ngrok http 5173
```

Ngrok entrega una URL `https://xxxx-xx-xx-xx-xxx.ngrok-free.app`. Ábrela en Safari (iPhone) o Chrome (Android). Acepta los permisos de cámara, micrófono y sensores de orientación cuando el navegador los solicite.

**Importante:** iOS exige HTTPS para `getUserMedia` y `DeviceOrientationEvent`. Ngrok provee HTTPS válido sin configurar certificados.

### Opción B: Compilación de producción + previsualización local

```bash
npm run build
npm run preview
```

Luego usa ngrok sobre el puerto 4173 (`npx ngrok http 4173`) o sirve `dist/` con cualquier servidor HTTPS (Caddy, nginx, `mkcert` + `vite preview --https`).

### Opción C: Red local (solo si el móvil está en la misma Wi-Fi y el PC tiene IP accesible)

1. Averigua la IP local del PC (`ipconfig` / `ifconfig` / `ip a`).
2. Inicia Vite escuchando en todas las interfaces:
   ```bash
   npm run dev -- --host 0.0.0.0
   ```
3. En el móvil abre `http://<IP-LOCAL>:5173`.
4. **Limitación:** HTTP en red local **no** habilita cámara ni sensores en iOS Safari ni Android Chrome modernos. Sirve solo para inspeccionar la interfaz visual.

### Checklist de permisos en el móvil

| Permiso | Dónde se pide | Para qué |
|---|---|---|
| Cámara | Botón "Iniciar cámara" | Detección de manos (MediaPipe) |
| Micrófono | Botón "Activar audio" | Web Audio API (contexto de audio) |
| Sensores de movimiento | Botón "Activar orientación" | Giroscopio/acelerómetro para rotación 3DoF |
| Pantalla completa | Botón "Pantalla completa" | Visor inmersivo sin barra de navegación |

Si un permiso se deniega, recarga la página y vuelve a aceptarlo. En iOS, Ajustes → Safari → Cámara / Micrófono / Movimiento y orientación → "Preguntar" o "Permitir".

## Uso del piano

1. Inicia la escena, la cámara y la detección de ambas manos.
2. Ajusta distancia y tamaño para mantener visible el teclado.
3. Extiende un dedo y apunta a una tecla: el color **verde** indica selección.
4. Flexiona el dedo para pulsar: la tecla se ilumina en **dorado**. Extiéndelo para liberar.
5. Activa el audio desde su botón y ajusta el volumen.
6. Usa la calibración de reposo y flexión para adaptar la respuesta gestual.
7. **Visualizador de escalas:** abre el panel "Escala", elige tónica (Do–Si) y tipo (Mayor, Menor, Pentatónica, Cromática, Blues). Las teclas de la escala se tiñen de **azul**.
8. Activa orientación, vista doble o **vista espejo** según el modo de visualización deseado.

Detener la escena o abandonar la pestaña libera cámara, detección, sensores y audio. El sonido es sintetizado y las notas sostenidas tienen una duración máxima de tres segundos.

## Uso de la batería

1. Cambia a "Batería" con el selector de instrumento (botones Piano / Batería).
2. Inicia la escena, la cámara y la detección de ambas manos.
3. Ajusta distancia y tamaño para mantener visible el kit.
4. Extiende un dedo y apunta a una pieza (bombo, caja, toms, hi-hat, crash, ride): el color **verde** indica selección.
5. **Golpea:** lleva el dedo de extendido → flexionado rápidamente. La pieza suena con volumen proporcional a la velocidad del gesto.
6. Activa el audio desde su botón.
7. Usa vista espejo si usas la cámara frontal (la mano derecha golpea a la derecha).

La batería no usa calibración de reposo/flexión ni acordes sostenidos; cada golpe es discreto.

## Compilación

```bash
npm run build
npm run preview
```

La compilación genera `dist/`. La previsualización sirve esa carpeta en **http://127.0.0.1:4173** y se detiene con `Ctrl+C`. Para abrirla en el iPhone mediante HTTPS, usa ngrok sobre el puerto 4173.

## Tests

```bash
node --test tests/
```

Ejecuta la suite completa (configuración de escalas + runtime de piano/batería/visión/orientación/audio).

## Alcance y limitaciones

El proyecto es un prototipo experimental de interacción gestual. La selección utiliza la proyección de las puntas de los dedos sobre objetos virtuales; no mide contacto físico ni distancia métrica entre mano e instrumento.

La orientación ofrece giros en tres ejes, sin seguimiento de posición. El instrumento ocupa una posición en la escena virtual, sin registro sobre una mesa ni anclajes persistentes en el entorno. El visor dividido duplica una perspectiva y no proporciona visión estereoscópica ni corrección óptica del visor.

La detección depende de iluminación, visibilidad, postura y capacidad de procesamiento del dispositivo. Pulgar y meñique se muestran como referencias, pero no activan notas (piano) ni golpean piezas (batería). La calibración se conserva en memoria y se descarta cuando se pierde la asociación de manos o cambia la correspondencia de la vista.

La aplicación no utiliza backend, base de datos ni grabación de cámara. La instalación y preparación inicial de recursos requieren acceso a los servicios de distribución correspondientes; no se garantiza disponibilidad completamente offline.

## Documentación

- [Instalación, ejecución y acceso desde el iPhone](docs/02-preparacion-y-ejecucion.md)
- [Arquitectura y flujo de datos](docs/03-arquitectura.md)
- [Explicación técnica completa](docs/explicacion-tecnica.md)

Las licencias de terceros se conservan en `public/third-party/` y en los recursos generados de MediaPipe.