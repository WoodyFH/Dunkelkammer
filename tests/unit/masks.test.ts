import { describe, expect, it } from 'vitest';
import {
  brushRadius,
  buildField,
  coverage,
  defaultEllipse,
  fromHalf,
  gridOf,
  MASK_EDGE,
  newMask,
  toHalf,
  type Mask,
  type Shape,
} from '../../src/film/masks.ts';

const IMAGE = { width: 600, height: 400 };
const grid = gridOf(IMAGE.width, IMAGE.height);
const at = (cover: Uint8Array, x: number, y: number) => cover[y * grid.width + x]! / 255;

const make = (shape: Shape, change: Partial<Mask> = {}): Mask => ({
  ...newMask(1, shape, true),
  feather: 0,
  ...change,
});

describe('Halbfloat', () => {
  it('rundet bekannte Werte genau', () => {
    expect(toHalf(1)).toBe(0x3c00);
    expect(toHalf(-2)).toBe(0xc000);
    expect(toHalf(0.5)).toBe(0x3800);
    expect(toHalf(3)).toBe(0x4200);
    expect(toHalf(0)).toBe(0);
  });

  it('kehrt zu nahe Werten zurück', () => {
    for (const v of [0.7, -0.7, 2.35, -3, 0.001, 49.5, -12.3]) {
      expect(Math.abs(fromHalf(toHalf(v)) - v)).toBeLessThan(Math.abs(v) * 0.001 + 1e-6);
    }
  });
});

describe('Raster', () => {
  it('begrenzt die Textur auf die längste Kante', () => {
    const big = gridOf(6000, 4000);
    expect(big.width).toBe(MASK_EDGE);
    expect(big.height).toBe(1024);
    expect(gridOf(600, 400)).toMatchObject({ width: 600, height: 400, long: 600 });
  });

  it('Ellipse: innen voll, außen leer, Mitte nach Anteilen der langen Kante', () => {
    const shape: Shape = { kind: 'ellipse', center: [0.5, 1 / 3], radii: [0.2, 0.1], angle: 0 };
    const cover = coverage(make(shape), grid);
    expect(at(cover, 300, 200)).toBe(1);
    // Rechts bei 0,5 + 0,2 = 0,7 der langen Kante, also Pixel 420.
    expect(at(cover, 410, 200)).toBe(1);
    expect(at(cover, 430, 200)).toBe(0);
    // Oben bei y = 200 − 60.
    expect(at(cover, 300, 145)).toBe(1);
    expect(at(cover, 300, 130)).toBe(0);
  });

  it('Ellipse: gedreht um 90 Grad vertauscht die Achsen', () => {
    const shape: Shape = { kind: 'ellipse', center: [0.5, 1 / 3], radii: [0.2, 0.05], angle: Math.PI / 2 };
    const cover = coverage(make(shape), grid);
    expect(at(cover, 300, 100)).toBe(1);
    expect(at(cover, 400, 200)).toBe(0);
  });

  it('Weiche Kante wächst stufenlos und bleibt in der Mitte voll', () => {
    const shape: Shape = { kind: 'ellipse', center: [0.5, 1 / 3], radii: [0.2, 0.2], angle: 0 };
    let before = -1;
    for (const feather of [0, 0.2, 0.4, 0.6, 0.8, 1]) {
      const cover = coverage(make(shape, { feather }), grid);
      // Ein Pixel innerhalb des Rands (r = 0,9).
      const near = at(cover, 300 + 108, 200);
      expect(near).toBeLessThanOrEqual(before < 0 ? 1 : before + 1e-9);
      before = near;
    }
    expect(at(coverage(make(shape, { feather: 0.5 }), grid), 300, 200)).toBe(1);
  });

  it('Weiche Kante läuft ohne Sprünge ab', () => {
    const shape: Shape = { kind: 'ellipse', center: [0.5, 1 / 3], radii: [0.2, 0.2], angle: 0 };
    const cover = coverage(make(shape, { feather: 0.5 }), grid);
    let last = 1;
    let biggest = 0;
    for (let x = 300; x < 480; x++) {
      const v = at(cover, x, 200);
      expect(v).toBeLessThanOrEqual(last + 1e-9);
      biggest = Math.max(biggest, last - v);
      last = v;
    }
    expect(biggest).toBeLessThan(0.05);
    expect(last).toBe(0);
  });

  it('Lasso: Quadrat ist innen voll, außen leer, an der Kante halb', () => {
    const shape: Shape = {
      kind: 'lasso',
      corners: true,
      closed: true,
      points: [[0.2, 0.1], [0.6, 0.1], [0.6, 0.4], [0.2, 0.4]],
    };
    const cover = coverage(make(shape, { feather: 0.2 }), grid);
    expect(at(cover, 240, 150)).toBe(1);
    expect(at(cover, 480, 150)).toBe(0);
    expect(at(cover, 100, 150)).toBe(0);
    // Die linke Kante liegt bei 0,2 · 600 = 120.
    // Die Pixelmitten liegen eine halbe Pixelbreite beidseits der Kante.
    expect(at(cover, 119, 150) + at(cover, 120, 150)).toBeCloseTo(1, 1);
    expect(at(cover, 100, 150)).toBeLessThan(at(cover, 119, 150));
  });

  it('Lasso ohne geschlossene Form wirkt nicht', () => {
    const shape: Shape = {
      kind: 'lasso',
      corners: true,
      closed: false,
      points: [[0.2, 0.1], [0.6, 0.1], [0.6, 0.4]],
    };
    expect(coverage(make(shape), grid).every((v) => v === 0)).toBe(true);
    expect(buildField([make(shape)], IMAGE, { print: true, filter: true })).toBeUndefined();
  });

  it('Pinsel: Strich hat die Breite des Radius, der Radierer nimmt ihn weg', () => {
    const radius = 0.05;
    const stroke = { points: [[0.2, 0.2], [0.7, 0.2]] as [number, number][], radius, opacity: 1, erase: false };
    const painted = coverage(make({ kind: 'brush', strokes: [stroke] }), grid);
    expect(at(painted, 300, 120)).toBe(1);
    expect(at(painted, 300, 120 + 25)).toBe(1);
    expect(at(painted, 300, 120 + 34)).toBe(0);
    // Kappe am Ende des Strichs.
    expect(at(painted, 120 - 20, 120)).toBe(1);
    expect(at(painted, 120 - 40, 120)).toBe(0);

    const erase = { ...stroke, points: [[0.4, 0.2], [0.5, 0.2]] as [number, number][], erase: true };
    const erased = coverage(make({ kind: 'brush', strokes: [stroke, erase] }), grid);
    expect(at(erased, 270, 120)).toBe(0);
    expect(at(erased, 200, 120)).toBe(1);
  });

  it('Pinsel: halbe Deckkraft ergibt halbe Fläche, Überlappung im selben Strich addiert sich nicht', () => {
    const stroke = {
      points: [[0.2, 0.2], [0.4, 0.2], [0.3, 0.2], [0.35, 0.2]] as [number, number][],
      radius: 0.04,
      opacity: 0.5,
      erase: false,
    };
    const cover = coverage(make({ kind: 'brush', strokes: [stroke] }), grid);
    expect(at(cover, 200, 120)).toBeCloseTo(0.5, 2);
  });

  it('Ein weiterer Strich gibt dasselbe wie alle Striche auf einmal', () => {
    const one = { points: [[0.2, 0.2], [0.5, 0.25]] as [number, number][], radius: 0.04, opacity: 0.8, erase: false };
    const two = { points: [[0.3, 0.1], [0.3, 0.3]] as [number, number][], radius: 0.03, opacity: 1, erase: true };
    const three = { points: [[0.6, 0.3]] as [number, number][], radius: 0.05, opacity: 0.6, erase: false };
    // Schritt für Schritt, so wie beim Malen.
    coverage(make({ kind: 'brush', strokes: [one] }, { feather: 0.4 }), grid);
    coverage(make({ kind: 'brush', strokes: [one, two] }, { feather: 0.4 }), grid);
    const stepwise = coverage(make({ kind: 'brush', strokes: [one, two, three] }, { feather: 0.4 }), grid);
    // Andere Weichheit, damit nichts aus dem Merker kommt, dann zurück.
    coverage(make({ kind: 'brush', strokes: [three, one, two] }, { feather: 0.1 }), grid);
    coverage(make({ kind: 'brush', strokes: [three, one] }, { feather: 0.1 }), grid);
    coverage(make({ kind: 'brush', strokes: [three] }, { feather: 0.1 }), grid);
    const direct = coverage(make({ kind: 'brush', strokes: [one, two, three] }, { feather: 0.4, id: 9 }), grid);
    expect(direct).toEqual(stepwise);
  });

  it('Umkehren dreht die Fläche um', () => {
    const shape: Shape = { kind: 'ellipse', center: [0.5, 1 / 3], radii: [0.2, 0.2], angle: 0 };
    const cover = coverage(make(shape, { invert: true }), grid);
    expect(at(cover, 300, 200)).toBe(0);
    expect(at(cover, 10, 10)).toBe(1);
  });

  it('Pinselgröße wächst mit dem Regler', () => {
    expect(brushRadius(1)).toBeLessThan(brushRadius(50));
    expect(brushRadius(50)).toBeLessThan(brushRadius(100));
  });

  it('Standard-Ellipse liegt in der Bildmitte', () => {
    const shape = defaultEllipse(600, 400);
    expect(shape.kind).toBe('ellipse');
    if (shape.kind !== 'ellipse') return;
    expect(shape.center).toEqual([0.5, 1 / 3]);
  });
});

describe('Textur', () => {
  const ellipse: Shape = { kind: 'ellipse', center: [0.5, 1 / 3], radii: [0.2, 0.2], angle: 0 };
  const pixel = (data: Uint16Array, x: number, y: number) =>
    [0, 1, 2, 3].map((k) => fromHalf(data[(y * grid.width + x) * 4 + k]!));

  it('ohne wirksame Maske gibt es keine Textur', () => {
    expect(buildField([], IMAGE, { print: true, filter: true })).toBeUndefined();
    const zero = make(ellipse, { film: 0, print: 0 });
    expect(buildField([zero], IMAGE, { print: true, filter: true })).toBeUndefined();
    expect(buildField([make(ellipse, { visible: false })], IMAGE, { print: true, filter: true })).toBeUndefined();
  });

  it('schreibt die vier Wirkungen in ihre Kanäle', () => {
    const mask = make(ellipse, { film: -0.5, print: 0.7, warm: 20, tint: -10 });
    const field = buildField([mask], IMAGE, { print: true, filter: true })!;
    expect(field.film).toBe(true);
    expect(field.print).toBe(true);
    const [film, print, warm, tint] = pixel(field.data, 300, 200);
    expect(film).toBeCloseTo(-0.5, 3);
    expect(print).toBeCloseTo(0.7, 3);
    expect(warm).toBeCloseTo(20, 1);
    expect(tint).toBeCloseTo(-10, 1);
    expect(pixel(field.data, 10, 10)).toEqual([0, 0, 0, 0]);
  });

  it('Masken addieren sich', () => {
    const a = make(ellipse, { film: -0.5, print: 0 });
    const b = { ...make(ellipse, { film: -0.25, print: 0 }), id: 2 };
    const field = buildField([a, b], IMAGE, { print: true, filter: true })!;
    expect(pixel(field.data, 300, 200)[0]).toBeCloseTo(-0.75, 3);
  });

  it('beim Dia und ohne Film zählt nur die Belichtung des Films', () => {
    const mask = make(ellipse, { film: -0.5, print: 0.7, warm: 20, tint: 5 });
    const field = buildField([mask], IMAGE, { print: false, filter: false })!;
    expect(field.print).toBe(false);
    expect(pixel(field.data, 300, 200).map((v) => Math.round(v * 100) / 100)).toEqual([-0.5, 0, 0, 0]);
  });

  it('bei Schwarz-Weiß wirken die Filter nicht', () => {
    const mask = make(ellipse, { film: 0, print: 0.7, warm: 20, tint: 5 });
    const field = buildField([mask], IMAGE, { print: true, filter: false })!;
    const [, print, warm, tint] = pixel(field.data, 300, 200);
    expect(print).toBeCloseTo(0.7, 3);
    expect([warm, tint]).toEqual([0, 0]);
  });

  it('der Filmschlüssel bleibt, wenn sich nur der Abzug ändert', () => {
    const a = buildField([make(ellipse, { film: -0.5, print: 0.2 })], IMAGE, { print: true, filter: true })!;
    const b = buildField([make(ellipse, { film: -0.5, print: 0.9 })], IMAGE, { print: true, filter: true })!;
    const c = buildField([make(ellipse, { film: -0.8, print: 0.2 })], IMAGE, { print: true, filter: true })!;
    expect(a.filmKey).toBe(b.filmKey);
    expect(a.key).not.toBe(b.key);
    expect(a.filmKey).not.toBe(c.filmKey);
  });

  it('Maske nur für den Abzug hat keinen Filmschlüssel', () => {
    const field = buildField([make(ellipse, { film: 0, print: 0.7 })], IMAGE, { print: true, filter: true })!;
    expect(field.film).toBe(false);
    expect(field.filmKey).toBe('');
  });
});
