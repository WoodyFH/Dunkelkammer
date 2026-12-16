import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { loadStock } from '../../src/film/data.ts';
import { findHighlights } from '../../src/film/highlights.ts';
import { developPixel } from '../../src/film/model.ts';
import { defaultSettings, prepare, pushGamma, type Settings } from '../../src/film/setup.ts';

const read = async (path: string) => new Uint8Array(await readFile(`public/data/${path}`)).buffer;
const data = await loadStock(read, 'kodak_portra_400', 'kodak_portra_endura', 'srgb');

const gray = (change: Partial<Settings>) =>
  developPixel(prepare(data, 'srgb', { ...defaultSettings(data.film), ...change }), 0.18, 0.18, 0.18)
    .rgb_out;

describe('Regler', () => {
  it('startet Halation bei der Lichtschutzschicht aus dem Profil', () => {
    expect(data.film.antihalation).toBe('strong');
    expect(defaultSettings(data.film).halation).toBe(0);
  });

  it('macht den Abzug mit „warm“ röter und weniger blau', () => {
    const [r0, , b0] = gray({});
    const [r1, , b1] = gray({ warm: 20 });
    expect(r1 - b1).toBeGreaterThan(r0 - b0 + 0.02);
  });

  it('nimmt mit „magenta“ Grün weg', () => {
    expect(gray({ tint: 20 })[1]).toBeLessThan(gray({})[1] - 0.02);
  });

  it('gleicht die Belichtung im Abzug wieder aus', () => {
    // Zwei Stufen mehr Licht ändern das Mittelgrau kaum.
    expect(Math.abs(gray({ exposureEv: 2 })[1] - gray({})[1])).toBeLessThan(0.03);
  });

  // Die Näherung zeichnet nur in den Lichtern steiler. Schatten werden flau.
  it('entwickelt beim Pushen die Lichter steiler', () => {
    expect([-1, 0, 0.5, 1, 2].map(pushGamma)).toEqual([1 / 1.17, 1, 1.085, 1.17, 1.25]);
    const contrast = (change: Partial<Settings>) => {
      const setup = prepare(data, 'srgb', { ...defaultSettings(data.film), ...change });
      const level = (v: number) => developPixel(setup, v, v, v).rgb_out[1];
      return level(1.47) - level(0.184);
    };
    expect(contrast({ pushStops: 2 })).toBeGreaterThan(contrast({}));
  });
});

describe('Lichter', () => {
  const image = (bright: number) => {
    const pixels = 10_000;
    const data = new Uint16Array(pixels * 3).fill(1000);
    for (let i = 0; i < 100 * 3; i++) data[i] = bright;
    return { width: 100, height: 100, data };
  };

  it('meldet Übersteuerung und behält die hellsten Pixel', () => {
    const found = findHighlights(image(65535));
    expect(found.clipped).toBe(true);
    expect(Math.max(...found.samples)).toBe(1);
  });

  it('meldet ohne volle Werte keine Übersteuerung', () => {
    expect(findHighlights(image(60000)).clipped).toBe(false);
  });
});
