import { describe, expect, it } from 'vitest';
import { clampView, fitScale, fitView, origin, panBy, zoomAt } from '../../src/view/viewport.ts';

const image = { width: 4000, height: 3000 };
const surface = { width: 1000, height: 1000 };

describe('Zoom und Verschieben', () => {
  it('passt das Bild ein und vergrößert kleine Bilder nicht', () => {
    expect(fitScale(image, surface)).toBe(0.25);
    expect(fitScale({ width: 100, height: 100 }, surface)).toBe(1);
  });

  it('hält den Maßstab zwischen Einpassen und 100 %', () => {
    const view = fitView(image, surface);
    expect(clampView({ ...view, scale: 9 }, image, surface).scale).toBe(1);
    expect(clampView({ ...view, scale: 0.01 }, image, surface).scale).toBe(0.25);
  });

  it('lässt beim Zoomen den Punkt unter dem Zeiger stehen', () => {
    const before = fitView(image, surface);
    const under = (view: typeof before, x: number) => view.centerX + (x - 500) / view.scale;
    const after = zoomAt(before, 1, 800, 500, image, surface);
    expect(under(after, 800)).toBeCloseTo(under(before, 800));
  });

  it('schiebt nicht über den Bildrand hinaus', () => {
    const view = { scale: 1, centerX: 2000, centerY: 1500 };
    expect(panBy(view, 1e6, 1e6, image, surface)).toEqual({ scale: 1, centerX: 500, centerY: 500 });
    expect(panBy(view, -1e6, -1e6, image, surface)).toEqual({
      scale: 1,
      centerX: 3500,
      centerY: 2500,
    });
  });

  it('legt bei 100 % Bildpixel genau auf Gerätepixel', () => {
    const corner = origin({ scale: 1, centerX: 2000.3, centerY: 1500.7 }, surface);
    expect(corner).toEqual({ x: 1500, y: 1001 });
  });
});
