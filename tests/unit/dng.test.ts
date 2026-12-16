import { describe, expect, it } from 'vitest';
import { readCorrections, rotateVignette, vignetteGain } from '../../src/raw/dng.ts';
import { makeDng, type Rgb } from '../helpers/makeDng.ts';

const gray: Rgb = [0.18, 0.18, 0.18];
const patches: [Rgb, Rgb, Rgb, Rgb] = [gray, gray, gray, gray];

describe('DNG-Korrekturen', () => {
  it('liest die radiale Randaufhellung', () => {
    const bytes = makeDng(64, 48, patches, 1, [2, -1, 0.5, 0, 0, 0.5, 0.5]);
    const { vignette, skipped } = readCorrections(bytes);
    expect(vignette).toEqual({ k: [2, -1, 0.5, 0, 0], centerX: 0.5, centerY: 0.5 });
    expect(skipped).toEqual([]);
  });

  it('findet nichts, wo nichts ist', () => {
    expect(readCorrections(makeDng(64, 48, patches))).toEqual({ vignette: null, skipped: [] });
    expect(readCorrections(new TextEncoder().encode('FUJIFILMCCD-RAW ').buffer).vignette).toBeNull();
  });

  it('verstärkt die Ecke mit der Summe der Koeffizienten und die Mitte gar nicht', () => {
    const gain = vignetteGain(
      { k: [2, -1, 0.5, 0, 0], centerX: 0.5, centerY: 0.5 },
      4000,
      3000,
    );
    expect(gain(1999.5, 1499.5)).toBeCloseTo(1, 10);
    expect(gain(-0.5, -0.5)).toBeCloseTo(1 + 2 - 1 + 0.5, 10);
  });

  // LibRaw-Codes: 3 = 180°, 5 = 90° links, 6 = 90° rechts.
  it.each([
    [0, 0.2, 0.3],
    [3, 0.8, 0.7],
    [5, 0.3, 0.8],
    [6, 0.7, 0.2],
  ])('dreht die Mitte bei Code %i mit', (flip, x, y) => {
    const turned = rotateVignette({ k: [0, 0, 0, 0, 0], centerX: 0.2, centerY: 0.3 }, flip);
    expect(turned.centerX).toBeCloseTo(x);
    expect(turned.centerY).toBeCloseTo(y);
  });
});
