# Instalación y ejecución

## Requisitos

- Node.js 22.12 o superior y npm.
- Navegador con WebGL 2.
- Cámara disponible para la interacción gestual.
- HTTPS para utilizar cámara y sensores desde el teléfono.
- `cloudflared` si se utiliza la opción de túnel descrita más adelante.

El desarrollo se realiza desde Linux. Safari en iPhone es el navegador objetivo móvil. No se necesita compilar una aplicación iOS.

Comprueba las herramientas desde una terminal:

```bash
node --version
npm --version
```

Ambos comandos muestran la versión y terminan. Los comandos de esta guía no requieren permisos de administrador.

## Instalación

Clona el repositorio desde su dirección de GitHub y abre una terminal en la carpeta que contiene `package.json`. Todos los comandos siguientes se ejecutan desde esa carpeta.

```bash
npm ci
npm run prepare:hands
```

`npm ci` instala las versiones exactas de `package-lock.json`; requiere conexión cuando los paquetes no están en caché.

`prepare:hands` prepara `public/mediapipe/`:

- Copia los archivos JavaScript y WASM de MediaPipe Tasks Vision 1.2.2 instalado.
- Descarga, si falta, `hand_landmarker.task` desde la distribución oficial de Google: `https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task`.
- Genera un manifiesto con tamaños y hashes SHA-256 y los avisos de licencia.

Los dos comandos terminan al completar su trabajo. No abren la cámara. La carpeta de recursos es regenerable y no forma parte del repositorio. No hace falta repetir la instalación en cada sesión.

## Desarrollo local

```bash
npm run dev
```

Abre **http://127.0.0.1:5173** en el ordenador. Vite mantiene el servidor activo y actualiza la página al editar los archivos. Para detenerlo, pulsa `Ctrl+C` en esa terminal. Para reiniciarlo, ejecuta de nuevo el mismo comando.

`127.0.0.1`, también denominado loopback, apunta al dispositivo que abre la dirección. En el teléfono no representa al ordenador de desarrollo.

La entrada principal es `/`. `/laboratorio.html` contiene herramientas experimentales de cámara, referencias visuales y seguimiento planar, independientes de la escena principal.

## Comandos del proyecto

| Comando | Función | Finalización |
|---|---|---|
| `npm ci` | Instala dependencias según el bloqueo | Automática |
| `npm run prepare:hands` | Prepara modelo, WASM y manifiesto | Automática |
| `npm run check:assets` | Comprueba integridad de los recursos preparados | Automática |
| `npm run dev` | Inicia desarrollo en el puerto 5173 | `Ctrl+C` |
| `npm run typecheck` | Comprueba los módulos TypeScript | Automática |
| `npm test` | Ejecuta la suite automatizada | Automática |
| `npm run build` | Verifica recursos y tipos y genera `dist/` | Automática |
| `npm run preview` | Sirve `dist/` en el puerto 4173 | `Ctrl+C` |

Los servidores usan puerto estricto: si está ocupado, informan un error en lugar de cambiarlo silenciosamente. Evita iniciar dos instancias del mismo servidor.

## Compilación y previsualización

```bash
npm run build
npm run preview
```

El primer comando debe finalizar correctamente antes de iniciar el segundo. Se generan las entradas principal y de laboratorio, sus archivos JavaScript/CSS y los recursos públicos. La previsualización se abre en **http://127.0.0.1:4173**.

Después de modificar el código, vuelve a compilar para actualizar `dist/`. El servidor de previsualización no sustituye la actualización automática del modo de desarrollo. Para volver a trabajar otro día, abre la carpeta del repositorio y ejecuta `npm run dev`.

## Acceso HTTPS desde el iPhone

Una dirección HTTP de la red local no sustituye un contexto HTTPS para cámara y sensores. Una opción temporal es exponer la previsualización mediante Cloudflare Quick Tunnel. No necesita una cuenta para este uso y requiere tener `cloudflared` instalado.

Primero genera la aplicación:

```bash
npm run build
```

En otra terminal, inicia el túnel y mantenlo abierto:

```bash
cloudflared tunnel --url http://127.0.0.1:4173
```

El proceso imprime una URL del tipo `https://nombre-asignado.trycloudflare.com`. Espera el mensaje de conexión registrada. El túnel puede iniciarse antes que la previsualización, pero la página solo estará disponible cuando ambos procesos estén activos.

En la terminal del proyecto, inicia la previsualización permitiendo **solo el hostname asignado**. Sustituye `NOMBRE-ASIGNADO` por el valor real, sin `https://` ni barra final:

```bash
env __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS=NOMBRE-ASIGNADO.trycloudflare.com npm run preview
```

Abre en Safari la URL HTTPS completa impresa por `cloudflared`. Cada nuevo túnel puede asignar una dirección distinta; en ese caso, reinicia la previsualización con el hostname nuevo.

El túnel publica temporalmente los archivos servidos desde `dist/` y transporta solicitudes a través de Cloudflare. Cualquier persona con la dirección puede abrir la aplicación y sus recursos. Las imágenes de cámara se procesan en el navegador del dispositivo; la aplicación no las sube por el túnel. No incluyas secretos en archivos públicos ni en variables incorporadas al frontend.

`Ctrl+C` detiene cada proceso en su terminal. Cerrar el túnel retira ese acceso público. El túnel es temporal y no constituye alojamiento permanente.

## Cámara, orientación y audio

En Safari, inicia escena, cámara y detección desde sus botones y concede los permisos solicitados. El acceso a la cámara solicita preferencia por la trasera; el diagnóstico muestra la cámara seleccionada por el navegador.

Activa orientación mediante su botón y usa Recentrar para establecer el frente virtual. El sonido también se habilita mediante un toque explícito en Activar audio. Para calibrar, mantén las manos visibles y coloca los dedos en la postura indicada durante la cuenta de tres segundos.

Ocultar controles deja libre la escena; tocar la pantalla los recupera. Detener escena o abandonar la pestaña libera captura, modelo, sensores y audio.

## Resolución de problemas

- **Faltan recursos o falla la compilación:** ejecuta `npm run prepare:hands` y `npm run check:assets`; revisa conexión y mensajes antes de volver a compilar.
- **Puerto ocupado:** detén la instancia anterior con `Ctrl+C` antes de reiniciar.
- **Safari no conecta:** comprueba que túnel y previsualización siguen activos y que la URL corresponde a la sesión actual.
- **Host rechazado:** reinicia la previsualización con el hostname exacto; no desactives la comprobación de hosts.
- **Página desactualizada:** recompila, recarga Safari y confirma que utilizas la dirección vigente.
- **Cámara o sensores bloqueados:** revisa HTTPS, permisos del sitio y disponibilidad del dispositivo.
- **Sin sonido:** revisa Activar audio, volumen y salida de audio; después extiende y vuelve a flexionar los dedos.
- **Calibración rechazada:** mantén visibles las manos y una postura estable; consulta el motivo mostrado.

Para distinguir un fallo local de uno del túnel, ejecuta desde el ordenador, reemplazando el hostname:

```bash
curl -I --max-time 10 http://127.0.0.1:4173
curl -I --max-time 20 https://NOMBRE-ASIGNADO.trycloudflare.com
```

Ambos comandos terminan y muestran el estado HTTP. Una respuesta satisfactoria confirma acceso al servidor; los permisos de cámara, sensores y sonido se gestionan por separado en el navegador.
