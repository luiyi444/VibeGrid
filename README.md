# VibeGrid

Piano virtual 3D controlado mediante las manos, ejecutado directamente en el navegador. VisionHUB combina visión por computador, gráficos interactivos y síntesis de sonido para explorar interfaces gestuales con un teléfono y un visor pasivo VR BOX.

La aplicación se desarrolla y ejecuta en escritorio (Windows, Linux o macOS) y se abre en el móvil —Safari de iPhone o Chrome de Android— mediante HTTPS, sin compilación nativa de iOS, Mac ni Xcode.

## Características

- **Piano de una octava:** doce notas, de Do4 a Si4, con teclas blancas y negras y respuesta visual.
- **Interacción con ambas manos:** índice, medio y anular seleccionan y pulsan teclas mediante extensión y flexión.
- **Acordes:** varias notas simultáneas y liberación independiente; varios dedos sobre la misma tecla comparten una voz.
- **Calibración gestual:** ajuste de reposo y flexión por dedo.
- **Visualizador de escalas/acordes:** resalta en azul las teclas pertenecientes a la tónica y escala seleccionadas (Mayor, Menor, Pentatónica mayor/menor, Cromática, Blues). Ajustes persistentes entre sesiones.
- **Colocación ajustable:** distancia, altura, inclinación, escala y recentrado del instrumento.
- **Orientación del teléfono:** exploración de la escena mediante giros y controles manuales alternativos.
- **Visor dividido:** dos regiones con la misma composición para visores pasivos, con controles que se pueden ocultar y recuperar tocando la pantalla.
- **Vista espejo (mirrored):** invierte ambos ejes X e Y (rotación 180°) para usar la cámara frontal del móvil — la mano derecha aparece a la derecha, arriba sigue arriba. Controles separados para reflejar X e Y.
- **Vista previa y vista de cámara:** para comprobar iluminación y encuadre hay una miniatura junto a los controles ("Mostrar vista previa") y un botón "Ver cámara" que muestra la imagen real en la caja del visor, en lugar de la escena 3D, sin interrumpir la detección.
- **Procesamiento local:** cámara y detección de manos en el dispositivo, sin guardar ni enviar imágenes.

## Cómo funciona

La cámara proporciona fotogramas a MediaPipe Hand Landmarker. Sus puntos de referencia se proyectan sobre la escena; un cálculo de intersección identifica la tecla apuntada y la flexión relativa del dedo determina su pulsación o liberación. Three.js dibuja el piano y Web Audio genera las notas.

Una sola captura e inferencia alimentan tanto la vista normal como el visor dividido. Cámara, detección, orientación y sonido se activan mediante controles independientes.

## Tecnologías

| Componente | Tecnología |
|---|---|
| Lógica e interfaz | TypeScript, JavaScript, HTML y CSS |
| Desarrollo y compilación | Vite 8.3.7 y TypeScript 5.9.3 |
| Escena y selección 3D | Three.js 0.180.0 y WebGL 2 |
| Detección de manos | MediaPipe Tasks Vision 1.2.2, Hand Landmarker y WebAssembly |
| Captura y orientación | MediaDevices y Device Orientation |
| Sonido | Web Audio API (síntesis aditiva) |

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
7. **Ver cámara:** con la cámara activa, el botón "Ver cámara" muestra la imagen real dentro de la caja del visor para comprobar iluminación y encuadre; pulsa de nuevo ("Ver escena 3D") para volver al piano. "Mostrar vista previa" hace lo mismo con una miniatura junto a los controles.
8. **Visualizador de escalas:** abre el panel "Escala", elige tónica (Do–Si) y tipo (Mayor, Menor, Pentatónica, Cromática, Blues). Las teclas de la escala se tiñen de **azul**.
9. Activa orientación, vista doble o **vista espejo** según el modo de visualización deseado. Los botones "Reflejar X" y "Reflejar Y" invierten horizontal y verticalmente de forma independiente.

Detener la escena o abandonar la pestaña libera cámara, detección, sensores y audio. El sonido es sintetizado y las notas sostenidas tienen una duración máxima de tres segundos.

## Compilación

```bash
npm run build
npm run preview
```

La compilación genera `dist/`. La previsualización sirve esa carpeta en **http://127.0.0.1:4173** y se detiene con `Ctrl+C`. Para abrirla en el iPhone mediante HTTPS, usa ngrok sobre el puerto 4173.

## Tests

```bash
npm test
```

Ejecuta la suite completa (118 pruebas: ciclo de vida de escena/cámara/manos/audio, geometría de la escena, máquina gestual, configuración de escalas y vista de cámara).

## Alcance y limitaciones

El proyecto es un prototipo experimental de interacción gestual. La selección utiliza la proyección de las puntas de los dedos sobre objetos virtuales; no mide contacto físico ni distancia métrica entre mano y piano.

La orientación ofrece giros en tres ejes, sin seguimiento de posición. El piano ocupa una posición en la escena virtual, sin registro sobre una mesa ni anclajes persistentes en el entorno. El visor dividido duplica una perspectiva y no proporciona visión estereoscópica ni corrección óptica del visor.

La detección depende de iluminación, visibilidad, postura y capacidad de procesamiento del dispositivo. Pulgar y meñique se muestran como referencias, pero no activan notas. La calibración se conserva en memoria y se descarta cuando se pierde la asociación de manos o cambia la correspondencia de la vista.

La aplicación no utiliza backend, base de datos ni grabación de cámara. La instalación y preparación inicial de recursos requieren acceso a los servicios de distribución correspondientes; no se garantiza disponibilidad completamente offline.

## Documentación

- [Resumen del proyecto (PDF)](docs/resumen-proyecto.pdf)
- [Diagrama del pipeline](docs/diagrama-pipeline.svg)
- [Instalación, ejecución y acceso desde el iPhone](docs/02-preparacion-y-ejecucion.md)
- [Arquitectura y flujo de datos](docs/03-arquitectura.md)
- [Explicación técnica completa](docs/explicacion-tecnica.md)

Las licencias de terceros se conservan en `public/third-party/` y en los recursos generados de MediaPipe.