import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { autoExposureEv } from '../../src/film/autoExposure.ts';
import { loadStock } from '../../src/film/data.ts';
import { developPixel } from '../../src/film/model.ts';
import { NEUTRAL_SETTINGS, prepare } from '../../src/film/setup.ts';
import { compare, describeComparison, reference, spaceOf, TAPS } from '../helpers/reference.ts';

const read = async (path: string) =>
  new Uint8Array(await readFile(`public/data/${path}`)).buffer;

describe('Belichtungsautomatik', () => {
  it('kommt auf denselben Wert wie spektrafilm', () => {
    // Dasselbe Muster wie exposure_pattern() in reference/make_reference.py.
    const width = 900;
    const height = 600;
    const data = new Uint16Array(width * height * 3);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const spot = (x - 540) ** 2 + (y - 240) ** 2 < 90 ** 2;
        const value = spot ? 0.9 : 0.02 + (0.2 * x) / width + (0.05 * y) / height;
        data.fill(Math.round(value * 65535), (y * width + x) * 3, (y * width + x) * 3 + 3);
      }
    }
    const ev = autoExposureEv({ width, height, data });
    // spektrafilm verkleinert mit Weichzeichner, wir tasten ab.
    expect(Math.abs(ev - reference.autoExposureEv)).toBeLessThan(0.02);
  });
});

describe('Filmmodell gegen spektrafilm', () => {
  it.each(reference.cases)('$name', async (test) => {
    const space = spaceOf(test);
    const data = await loadStock(read, test.film, test.paper, space);
    // Die Diafälle haben keinen Abzug, ihre Stufen bleiben bei 0.
    const setup = prepare(data, space, {
      ...NEUTRAL_SETTINGS,
      ...test.expert,
      exposureEv: test.exposureEv,
    });

    const actual = Object.fromEntries(TAPS.map((tap) => [tap, [] as number[]])) as Record<
      (typeof TAPS)[number],
      number[]
    >;
    for (let i = 0; i < test.input.length; i += 3) {
      const taps = developPixel(setup, test.input[i]!, test.input[i + 1]!, test.input[i + 2]!);
      for (const tap of TAPS) actual[tap].push(...taps[tap]);
    }

    const result = compare(test, actual);
    console.log(describeComparison(test.name, result));
    expect(result.meanDeltaE).toBeLessThan(1);
    expect(result.maxDeltaE).toBeLessThan(3);
  });
});
