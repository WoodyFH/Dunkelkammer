import { describe, expect, it } from 'vitest';
import { apply, framing, inside, NO_GEOMETRY, type Geometry } from '../../src/film/geometry.ts';

const of = (change: Partial<Geometry>, whole = false) =>
  framing({ ...NO_GEOMETRY, ...change }, 6000, 4000, whole);

describe('Ausschnitt', () => {
  it('lässt ohne Änderung alles, wie es ist', () => {
    const f = of({});
    expect([f.width, f.height, f.identity]).toEqual([6000, 4000, true]);
    expect(apply(f.toSource, [100, 200])).toEqual([100, 200]);
  });

  it('dreht in Vierteln', () => {
    const f = of({ turns: 1 });
    expect([f.width, f.height]).toEqual([4000, 6000]);
    // Links oben im Ergebnis war links unten im Bild.
    const [x, y] = apply(f.toSource, [0, 0]);
    expect([x, y].map(Math.round)).toEqual([0, 4000]);
  });

  it('schneidet beim Geraderichten die leeren Ecken weg', () => {
    for (const angle of [-45, -10, 3, 30]) {
      const f = of({ angle });
      expect(f.width / f.height).toBeCloseTo(1.5, 2);
      for (const corner of [[0, 0], [f.width, 0], [f.width, f.height], [0, f.height]] as const) {
        const [x, y] = apply(f.toSource, [corner[0], corner[1]]);
        expect(x).toBeGreaterThan(-1);
        expect(x).toBeLessThan(6001);
        expect(y).toBeGreaterThan(-1);
        expect(y).toBeLessThan(4001);
      }
    }
  });

  it('behält beim Drehen Form und Lage des Ausschnitts und zoomt heran', () => {
    const crop: [number, number, number, number] = [0.1, 0, 0.6, 0.4];
    const straight = of({ aspect: 'free', crop });
    for (const angle of [2, 9, 25]) {
      const turned = of({ aspect: 'free', crop, angle });
      expect(turned.width / turned.height).toBeCloseTo(1.5, 2);
      expect(turned.width).toBeLessThanOrEqual(straight.width);
    }
  });

  it('hält Seitenverhältnisse hoch und quer', () => {
    expect(of({ aspect: '1:1' }).width).toBe(4000);
    const wide = of({ aspect: '16:9' });
    expect(wide.width / wide.height).toBeCloseTo(16 / 9, 2);
    const tall = of({ aspect: '4:5', portrait: true });
    expect(tall.width / tall.height).toBeCloseTo(4 / 5, 2);
  });

  it('entzerrt, der Ausschnitt bleibt im Bild', () => {
    const f = of({ vertical: 60, horizontal: -30, angle: 4 }, true);
    expect(inside(f.quad, f.rect)).toBe(true);
    expect(f.identity).toBe(false);
  });

  it('nimmt einen gewählten Ausschnitt und zeigt ihn beim Zuschneiden im Ganzen', () => {
    const change = { aspect: 'free' as const, crop: [0, -1 / 12, 0.5, 1 / 6] as [number, number, number, number] };
    const cut = of(change);
    expect([cut.width, cut.height]).toEqual([3000, 1000]);
    expect(apply(cut.toSource, [0, 0]).map(Math.round)).toEqual([1500, 1000]);
    const whole = of(change, true);
    // Mit etwas Luft rundherum, der Ausschnitt an derselben Stelle.
    expect([whole.width, whole.height]).toEqual([6960, 4640]);
    expect(whole.rect.map(Math.round)).toEqual([1980, 1320, 3000, 1000]);
  });
});
