/**
 * Bewegung, die auf eine Geste antwortet oder einen Wechsel verständlich macht.
 * Wer „Bewegung reduzieren“ eingestellt hat, bekommt keine.
 */
export const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Dauer der Überblendung beim Filmwechsel. */
export const FADE_MS = 250;

export const easeOut = (t: number) => 1 - (1 - t) ** 3;

/**
 * Das angetippte Bild des Kontaktbogens wächst an die Stelle des großen Fotos.
 * Vor dem Schließen des Bogens aufrufen, solange es noch sichtbar ist.
 */
export function growInto(thumbnail: HTMLCanvasElement, target: Element) {
  if (reduced()) return;
  const from = thumbnail.getBoundingClientRect();
  const area = target.getBoundingClientRect();
  if (!from.width || !area.width) return;
  const copy = document.createElement('canvas');
  copy.width = thumbnail.width;
  copy.height = thumbnail.height;
  copy.getContext('2d')!.drawImage(thumbnail, 0, 0);
  copy.className = 'growing';
  copy.setAttribute('aria-hidden', 'true');
  Object.assign(copy.style, {
    left: `${from.left}px`,
    top: `${from.top}px`,
    width: `${from.width}px`,
    height: `${from.height}px`,
  });
  document.body.append(copy);

  const scale = Math.min(area.width / from.width, area.height / from.height);
  const x = area.left + (area.width - from.width * scale) / 2 - from.left;
  const y = area.top + (area.height - from.height * scale) / 2 - from.top;
  const grow = copy.animate(
    { transform: ['none', `translate(${x}px, ${y}px) scale(${scale})`] },
    { duration: 320, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)', fill: 'forwards' },
  );
  // Kurz stehen lassen, bis darunter der neue Abzug da ist, dann ausblenden.
  void grow.finished
    .then(() => copy.animate({ opacity: [1, 0] }, { duration: 200, delay: 150, fill: 'forwards' }).finished)
    .finally(() => copy.remove());
}
