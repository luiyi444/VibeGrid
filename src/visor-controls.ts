// Visibilidad manual: sin plazos ni ocultación al tocar la imagen.
export function createVisorControls(onVisibility: (visible: boolean) => void) {
  let expanded = false;
  let cameraReady = false;
  function show(): void { onVisibility(true); }
  return {
    show,
    hide() { if (expanded && cameraReady) onVisibility(false); },
    setExpanded(value: boolean) { expanded = value; show(); },
    setCameraReady(value: boolean) {
      cameraReady = value;
      // Si la captura termina, recuperar los controles para reiniciar o salir.
      if (!value) show();
    },
  };
}
