/** Sollwerte aus spektrafilm (reference/make_reference.py) und ihr Vergleich. */
import { readFileSync } from 'node:fs';
import { deltaE2000 } from './deltaE.ts';

export const TAPS = ['log_e_film', 'cmy_film', 'log_e_print', 'cmy_print', 'rgb_out'] as const;
export type Tap = (typeof TAPS)[number];

export type ReferenceCase = Record<Tap | 'input', number[]> & {
  name: string;
  film: string;
  /** null bei Diafilm, dann fehlen die Abzugsstufen. */
  paper: string | null;
  outputColorSpace: 'sRGB' | 'Display P3';
  exposureEv: number;
  /** Werte des Expertenmodus, Namen wie in Settings. */
  expert?: Record<string, number>;
};

export interface NightCase {
  name: string;
  film: string;
  paper: string;
  ohneSchutz: boolean;
  boostEv: number;
  expert?: Record<string, number>;
  /** Abstände vom Mittelpunkt in Pixeln. */
  radii: number[];
  cmy_film: number[][];
  rgb_out: number[][];
}

export interface GrainLevel {
  ev: number;
  cmyMean: number[];
  cmyStd: number[];
  rgbMean: number[];
  rgbStd: number[];
}

export const reference = JSON.parse(readFileSync('tests/fixtures/reference.json', 'utf8')) as {
  autoExposureEv: number;
  cases: ReferenceCase[];
  night: NightCase[];
  grain: Record<string, GrainLevel[]>;
};

export const nightReference = reference.night;
export const grainReference = reference.grain;

export const spaceOf = (test: ReferenceCase) =>
  test.outputColorSpace === 'sRGB' ? ('srgb' as const) : ('display-p3' as const);

export interface Comparison {
  meanDeltaE: number;
  maxDeltaE: number;
  /** Größte Abweichung je Zwischenergebnis, in dessen eigener Einheit. */
  maxError: Record<Tap, number>;
}

/** `actual` enthält je Tap dieselbe flache Folge wie die Referenz. */
export function compare(test: ReferenceCase, actual: Record<Tap, ArrayLike<number>>): Comparison {
  const maxError = {} as Record<Tap, number>;
  for (const tap of TAPS) {
    let worst = 0;
    test[tap]?.forEach((expected, i) => {
      worst = Math.max(worst, Math.abs(actual[tap][i]! - expected));
    });
    maxError[tap] = worst;
  }

  let sum = 0;
  let max = 0;
  const pixels = test.rgb_out.length / 3;
  for (let i = 0; i < pixels; i++) {
    const pick = (values: ArrayLike<number>) =>
      [values[i * 3]!, values[i * 3 + 1]!, values[i * 3 + 2]!] as [number, number, number];
    const d = deltaE2000(pick(test.rgb_out), pick(actual.rgb_out), spaceOf(test));
    sum += d;
    max = Math.max(max, d);
  }
  return { meanDeltaE: sum / pixels, maxDeltaE: max, maxError };
}

export const describeComparison = (name: string, c: Comparison) =>
  `${name.padEnd(28)} ΔE00 Mittel ${c.meanDeltaE.toFixed(4)}  Max ${c.maxDeltaE.toFixed(4)}  | ` +
  TAPS.map((tap) => `${tap} ${c.maxError[tap].toExponential(1)}`).join('  ');
