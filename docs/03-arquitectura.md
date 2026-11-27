# Arquitectura

VisionHUB es una aplicación web estática con procesamiento de cámara en el dispositivo. Se organiza en módulos de captura, inferencia, interacción, representación y sonido, coordinados por un controlador de interfaz.

## Estructura

```text
index.html                     Entrada principal y controles
laboratorio.html               Entrada de herramientas experimentales
src/
  virtual-main.ts              Coordinación de interfaz y ciclo de vida
  virtual-config.ts            Parámetros, notas y colocación
  camera.ts                    Permisos y captura de vídeo
  hands.ts                     Control de la tarea de detección
  mediapipe-loader.ts          Carga de SDK, modelo y WASM
  virtual-hand.ts              Captura de fotogramas e inferencia compartida
  virtual-scene.js             Piano, luces, cámara virtual, HUD y raycasting
  virtual-piano.ts             Asociación de manos, gestos y calibración
  finger-piano.ts              Medición de flexión de los dedos
  virtual-audio.ts             Síntesis polifónica y liberación de notas
  orientation.ts               Permisos y lecturas de orientación
  orientation-math.ts          Rotaciones y transformaciones de referencia
  visor-controls.ts            Visibilidad de los controles
  style.css                    Presentación de ambas entradas
  main.ts                      Coordinación del laboratorio
scripts/
  prepare-hands.mjs            Preparación e integridad de recursos
public/
  mediapipe/                   Modelo y WASM generados, excluidos de Git
  third-party/                 Licencias distribuidas
  *.svg                        Referencias visuales del laboratorio
tests/
  runtime.test.mjs              Suite automatizada
vite.config.ts                 Compilación de ambas entradas
package-lock.json              Versiones e integridad de dependencias
```

## Flujo de datos

```mermaid
flowchart TD
  A[Cámara del dispositivo] --> B[Vídeo en memoria]
  B --> C[Fotograma fresco compartido]
  C --> D[MediaPipe Hand Landmarker]
  D --> E[Puntos de hasta dos manos]
  E --> F[Proyección y raycasting]
  E --> G[Asociación de manos y flexión]
  F --> H[Tecla seleccionada por dedo]
  H --> G
  G --> I[Conjunto de notas pulsadas]
  I --> J[Audio local]
  I --> K[Respuesta visual]
  F --> K
  L[Orientación del teléfono] --> M[Cámara virtual]
  M --> F
  M --> K
  K --> N[Vista normal o visor dividido]
```

## Captura e inferencia

`CameraController` utiliza MediaDevices para solicitar vídeo, gestionar errores y detener las pistas al cerrar la captura. La preferencia de cámara trasera no impone una selección que el navegador no pueda ofrecer.

`HandController` administra la carga, pausa y cierre de Hand Landmarker. `mediapipe-loader.ts` configura el modo vídeo, hasta dos manos y delegado CPU. El modelo float16 v1 y los archivos WASM se sirven desde el mismo origen de la aplicación.

`VirtualHandPipeline` copia únicamente fotogramas nuevos a un Canvas de entrada, con ancho máximo de 640 píxeles y un límite de 12 inferencias por segundo. Descarta resultados inválidos o caducados y entrega copias de los puntos. Una sola inferencia alimenta todas las vistas; los límites de frecuencia son parámetros de ejecución, no garantías de rendimiento.

## Representación e interacción

Three.js representa el piano mediante geometría generada por código: siete teclas blancas y cinco negras con materiales independientes. La cámara en perspectiva, las luces y los objetos de referencia definen el espacio virtual. El instrumento pertenece a un grupo cuya posición, inclinación y escala se ajustan conjuntamente.

Las manos se dibujan en una capa de diagnóstico superpuesta —HUD—. Las coordenadas de imagen se transforman a coordenadas de vista conservando sus proporciones. Para índice, medio y anular se lanza un rayo desde la cámara virtual y se toma la primera intersección con la geometría visible del instrumento. Esto identifica la tecla apuntada sin atravesar la carcasa.

`VirtualPianoController` asocia muñecas entre fotogramas para no depender del orden de resultados del detector. Cruces, saltos y asociaciones ambiguas liberan las notas. La extensión prepara un dedo; una flexión estable pulsa la tecla seleccionada; volver a extenderlo la libera. La tecla se conserva durante la pulsación para evitar deslizamientos involuntarios.

La medición utiliza articulaciones y orientación relativa respecto a la palma. Umbrales distintos de pulsación y liberación, junto con confirmación temporal, reducen activaciones por ruido. La calibración obtiene valores de reposo y flexión de muestras recientes y estables. Se conserva en memoria y se descarta al perder la asociación o cambiar la correspondencia de la vista.

## Sonido

`VirtualPianoAudio` utiliza un AudioContext y doce osciladores triangulares. Cada nota tiene una voz compartida por los dedos que la mantienen pulsada. La frecuencia corresponde a MIDI 60–71 y la ganancia se limita para reproducir acordes.

El contexto se activa desde una interacción explícita. Las notas requieren renovación con datos frescos; el silencio se programa en el reloj de audio para no depender de que JavaScript continúe ejecutándose. La duración sostenida máxima es de tres segundos. Una interrupción exige extender de nuevo antes de pulsar.

## Orientación y visor dividido

Device Orientation proporciona giros que se convierten a cuaterniones relativos a una referencia de recentrado. La posición de la cámara virtual permanece fija: el seguimiento es rotacional, con tres grados de libertad. Traer al frente fija una nueva dirección del instrumento mediante la orientación actual, sin hacerlo seguir continuamente a la cámara.

Un único ciclo de animación coordina orientación, captura y representación. El gesto y la renovación de audio solo consumen resultados nuevos de inferencia. El renderizado se limita a 30 fotogramas por segundo y una densidad de píxeles de 1,5.

El visor dividido dibuja la misma escena y HUD en dos regiones mediante viewport y scissor. Comparte cámara virtual, selección y sonido; no crea separación entre ojos ni profundidad estereoscópica.

## Ciclo de vida y recursos

La interfaz mantiene independientes los controles de escena, cámara, detección, sensores y audio. Las operaciones asíncronas utilizan invalidación de sesión para impedir que un permiso o una carga tardíos reactiven componentes detenidos.

Pausar o cerrar detección libera notas. Detener escena, ocultar la página o salir libera captura, modelo, sensores, audio, geometrías, materiales y renderer. Los cambios de tamaño, vista y colocación invalidan la interacción anterior. El menú se oculta por botón y se recupera tocando, sin temporizador automático.

## Fronteras del sistema

La detección se ejecuta en CPU mediante MediaPipe y WebAssembly; la escena se representa mediante WebGL 2. El control se escribe en TypeScript con configuración estricta, mientras que el adaptador Three.js utiliza JavaScript con JSDoc y `checkJs` desactivado.

La aplicación no almacena ni envía imágenes, no utiliza micrófono ni necesita backend. La profundidad relativa de los landmarks contribuye a los ángulos del dedo, pero no representa distancia métrica al instrumento. La escena no proporciona registro de superficies, oclusión física, anclajes persistentes ni seguimiento de posición.

El laboratorio tiene una entrada y coordinación separadas. Sus módulos de referencias visuales, cámara y seguimiento planar no participan en el flujo principal del piano.
