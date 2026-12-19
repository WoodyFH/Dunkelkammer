/**
 * Belichtungsmesser: sucht die „Belichtung“, bei der eine gemessene Stelle im
 * fertigen Bild eine bestimmte Helligkeit bekommt. Gerechnet wird durch das
 * Filmmodell selbst, ohne Korn und Halation.
 */
import { adjustPixel } from './adjust.ts';
import { developPixel } from './model.ts';
import type { FilmSetup } from './setup.ts';

/** Ziele in L*. 50 entspricht dem Mittelgrau von 18 %. */
export const TARGETS = [
  { id: 'dark', label: 'Dunkel', lightness: 30 },
  { id: 'mid', label: 'Mittel', lightness: 50 },
  { id: 'light', label: 'Hell', lightness: 75 },
] as const;

export const lightnessOf = (y: number) => (y > 0.008856 ? 116 * Math.cbrt(y) - 16 : 903.3 * y);

const decode = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

/** Helligkeit L* der Stelle im fertigen Bild. */
export function lightnessAt(setup: FilmSetup, rgb: [number, number, number], off: boolean): number {
  let linear: number[];
  if (off) {
    const exposed = adjustPixel(setup.adjust, rgb).map((v) => v * setup.exposureFactor);
    linear = setup.neutral.map((row) =>
      Math.min(1, Math.max(0, row[0] * exposed[0]! + row[1] * exposed[1]! + row[2] * exposed[2]!)),
    );
  } else {
    linear = developPixel(setup, ...rgb).rgb_out.map(decode);
  }
  const y = setup.output.rgbToXyz[1];
  return lightnessOf(y[0] * linear[0]! + y[1] * linear[1]! + y[2] * linear[2]!);
}

/** `at` liefert die Helligkeit bei einer Belichtung und wächst mit ihr. */
export function solveExposure(at: (ev: number) => number, target: number, range = 3) {
  let low = -range;
  let high = range;
  let ev: number;
  if (at(low) >= target) ev = low;
  else if (at(high) <= target) ev = high;
  else {
    for (let i = 0; i < 16; i++) {
      const mid = (low + high) / 2;
      if (at(mid) < target) low = mid;
      else high = mid;
    }
    ev = (low + high) / 2;
  }
  ev = Math.round(ev * 100) / 100;
  const lightness = at(ev);
  return { ev, lightness, reached: Math.abs(lightness - target) <= 5 };
}
