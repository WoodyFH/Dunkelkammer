import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeRaw } from '../../src/raw/decode.ts';
import { makeDng, type Rgb } from '../helpers/makeDng.ts';

/** Lineares sRGB nach linearem Rec.2020. */
const toRec2020 = ([r, g, b]: Rgb): Rgb => [
  0.627404 * r + 0.329283 * g + 0.043313 * b,
  0.069097 * r + 0.91954 * g + 0.011362 * b,
  0.016391 * r + 0.088013 * g + 0.895595 * b,
];

const patches: [Rgb, Rgb, Rgb, Rgb] = [
  [0.18, 0.18, 0.18],
  [0.5, 0.1, 0.05],
  [0.08, 0.4, 0.1],
  [0.05, 0.1, 0.45],
];

describe('Bayer-DNG (selbst erzeugt)', () => {
  it('liefert Abmessungen, Schwarzwert und Muster', async () => {
    const { info } = await decodeRaw(makeDng(128, 96, patches), 'full');
    expect(info.cfa).toBe('bayer');
    expect(info.pattern).toEqual(['RG', 'GB']);
    expect([info.sensorWidth, info.sensorHeight]).toEqual([128, 96]);
    expect(info.blackLevels).toEqual([256, 256, 256, 256]);
    expect(info.whiteLevel).toBe(4095);
  });

  it('bleibt linear und trifft die Farben in Rec.2020', async () => {
    const { image } = await decodeRaw(makeDng(128, 96, patches), 'full');
    const centers = [
      [32, 24],
      [96, 24],
      [32, 72],
      [96, 72],
    ] as const;

    centers.forEach(([x, y], i) => {
      const at = (y * image.width + x) * 3;
      const actual = [...image.data.subarray(at, at + 3)].map((v) => v / 65535);
      toRec2020(patches[i]!).forEach((expected, c) => {
        expect(Math.abs(actual[c]! - expected)).toBeLessThan(0.005);
      });
    });
  });

  it('halbiert die Kantenlänge in der Vorschau', async () => {
    const { image } = await decodeRaw(makeDng(128, 96, patches), 'preview');
    expect([image.width, image.height]).toEqual([64, 48]);
  });

  // Für jede Ausrichtung: Größe und welches Sensorfeld links oben landen muss.
  // Feldfolge: 0 links oben, 1 rechts oben, 2 links unten, 3 rechts unten.
  it.each([
    [1, [128, 96], 0],
    [3, [128, 96], 3],
    [6, [96, 128], 2],
    [8, [96, 128], 1],
  ] as const)('dreht bei Ausrichtung %i richtig', async (orientation, size, topLeft) => {
    const { image } = await decodeRaw(makeDng(128, 96, patches, orientation), 'full');
    expect([image.width, image.height]).toEqual(size);
    const at = (Math.round(image.height / 4) * image.width + Math.round(image.width / 4)) * 3;
    toRec2020(patches[topLeft]!).forEach((expected, c) => {
      expect(Math.abs(image.data[at + c]! / 65535 - expected)).toBeLessThan(0.005);
    });
  });
});

/** Läuft nur, wenn eigene Fotos in testdata/ liegen. */
describe.skipIf(!existsSync('testdata'))('eigene Testdateien', () => {
  const files = existsSync('testdata') ? readdirSync('testdata') : [];

  it.each(files)('%s wird dekodiert', async (name) => {
    const bytes = readFileSync(`testdata/${name}`);
    let thumbnail: Uint8Array | undefined;
    const { info, image } = await decodeRaw(new Uint8Array(bytes).buffer, 'preview', {
      onThumbnail: (jpeg) => (thumbnail = jpeg),
    });
    expect(info.cfa).not.toBe('other');
    expect([thumbnail?.[0], thumbnail?.[1]]).toEqual([0xff, 0xd8]);
    // Hochformat genau dann, wenn die Datei um 90° gedreht werden muss.
    expect(image.height > image.width).toBe(info.flip === 5 || info.flip === 6);
    expect(info.blackLevels.every((v) => v > 0)).toBe(true);
    const long = Math.max(image.width, image.height);
    expect(long).toBeGreaterThan(1500);
    // Kein leeres oder völlig ausgebranntes Bild.
    let sum = 0;
    for (let i = 0; i < image.data.length; i += 997) sum += image.data[i]!;
    const mean = sum / Math.ceil(image.data.length / 997) / 65535;
    expect(mean).toBeGreaterThan(0.005);
    expect(mean).toBeLessThan(0.9);
  });
});
