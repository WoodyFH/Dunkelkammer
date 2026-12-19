import { describe, expect, it } from 'vitest';
import { blurAt, defaultFocus, focusOf, isFocused, NO_FOCUS, NO_FOCUS_SETUP } from '../../src/film/focus.ts';

describe('Fokus', () => {
  it('ohne Unschärfe und Nachschärfen ist er aus', () => {
    expect(isFocused(NO_FOCUS)).toBe(false);
    expect(focusOf(NO_FOCUS)).toBe(NO_FOCUS_SETUP);
    expect(focusOf({ ...NO_FOCUS, sharpen: 10 }).kind).toBe(1);
  });

  it('Radial: innen scharf, außen unscharf, dazwischen stetig', () => {
    const setup = focusOf({ ...NO_FOCUS, blur: 50, size: [0.2, 0.1], transition: 50 });
    const extent: [number, number] = [1, 0.5];
    expect(blurAt(setup, [0.5, 0.5], extent)).toBe(0);
    // Auf der Halbachse beginnt der Übergang.
    expect(blurAt(setup, [0.5 + 0.2, 0.5], extent)).toBe(0);
    expect(blurAt(setup, [0.95, 0.5], extent)).toBe(1);
    let last = 0;
    for (let x = 0.7; x < 0.95; x += 0.01) {
      const v = blurAt(setup, [x, 0.5], extent);
      expect(v).toBeGreaterThanOrEqual(last);
      last = v;
    }
  });

  it('Radial dreht mit dem Winkel', () => {
    const turned = focusOf({ ...NO_FOCUS, blur: 50, size: [0.3, 0.05], angle: Math.PI / 2 });
    const extent: [number, number] = [1, 1];
    expect(blurAt(turned, [0.5, 0.75], extent)).toBe(0);
    expect(blurAt(turned, [0.75, 0.5], extent)).toBe(1);
  });

  it('Linear: ein Streifen mit der halben Breite', () => {
    const setup = focusOf({ ...NO_FOCUS, kind: 'linear', blur: 50, size: [0.1, 0], transition: 0 });
    const extent: [number, number] = [1, 0.5];
    expect(blurAt(setup, [0.1, 0.5], extent)).toBe(0);
    expect(blurAt(setup, [0.9, 0.5 + 0.09 / 0.5], extent)).toBe(0);
    expect(blurAt(setup, [0.5, 0.5 + 0.3 / 0.5], extent)).toBe(1);
  });

  it('Die Unschärfe wächst mit dem Regler bis zu 2,5 Prozent der langen Kante', () => {
    expect(focusOf({ ...NO_FOCUS, blur: 100 }).blur).toBeCloseTo(0.025, 6);
    expect(focusOf({ ...NO_FOCUS, blur: 40 }).blur).toBeCloseTo(0.01, 6);
  });

  it('Der Standardbereich passt zum Format', () => {
    const wide = defaultFocus(3000, 2000).size;
    const tall = defaultFocus(2000, 3000).size;
    expect(wide).toEqual(tall);
    expect(wide[1]).toBeLessThan(wide[0]);
  });
});
