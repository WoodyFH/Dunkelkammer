/**
 * Zoom und Verschieben. Bildkoordinaten sind Pixel des Bilds in voller Größe,
 * der Maßstab zählt Gerätepixel je Bildpixel. 1 bedeutet also 100 %.
 */
export interface Size {
  width: number;
  height: number;
}

export interface View {
  scale: number;
  /** Bildpunkt in der Mitte der Anzeigefläche. */
  centerX: number;
  centerY: number;
}

export const MAX_SCALE = 1;

/** Ganzes Bild sichtbar, kleine Bilder werden nicht vergrößert. */
export function fitScale(image: Size, surface: Size, max = MAX_SCALE): number {
  return Math.min(surface.width / image.width, surface.height / image.height, max);
}

export function fitView(image: Size, surface: Size, max = MAX_SCALE): View {
  return { scale: fitScale(image, surface, max), centerX: image.width / 2, centerY: image.height / 2 };
}

/** Hält Maßstab und Ausschnitt in den Grenzen. */
export function clampView(view: View, image: Size, surface: Size): View {
  const fit = fitScale(image, surface);
  const scale = Math.min(MAX_SCALE, Math.max(fit, view.scale));
  const axis = (center: number, length: number, visible: number) =>
    length * scale <= visible
      ? length / 2
      : Math.min(length - visible / 2 / scale, Math.max(visible / 2 / scale, center));
  return {
    scale,
    centerX: axis(view.centerX, image.width, surface.width),
    centerY: axis(view.centerY, image.height, surface.height),
  };
}

/** Zoomt so, dass der Bildpunkt unter (x, y) der Anzeigefläche stehen bleibt. */
export function zoomAt(
  view: View,
  scale: number,
  x: number,
  y: number,
  image: Size,
  surface: Size,
): View {
  const next = Math.min(MAX_SCALE, Math.max(fitScale(image, surface), scale));
  const dx = x - surface.width / 2;
  const dy = y - surface.height / 2;
  return clampView(
    {
      scale: next,
      centerX: view.centerX + dx / view.scale - dx / next,
      centerY: view.centerY + dy / view.scale - dy / next,
    },
    image,
    surface,
  );
}

/** Verschiebt um Gerätepixel, wie beim Ziehen mit dem Finger. */
export function panBy(view: View, dx: number, dy: number, image: Size, surface: Size): View {
  return clampView(
    { ...view, centerX: view.centerX - dx / view.scale, centerY: view.centerY - dy / view.scale },
    image,
    surface,
  );
}

/**
 * Bildpunkt an der linken oberen Ecke der Anzeigefläche. Wird auf ganze
 * Gerätepixel gerundet, damit bei 100 % Pixel auf Pixel liegt.
 */
export function origin(view: View, surface: Size): { x: number; y: number } {
  const snap = (center: number, visible: number) =>
    Math.round(center * view.scale - visible / 2) / view.scale;
  return { x: snap(view.centerX, surface.width), y: snap(view.centerY, surface.height) };
}
