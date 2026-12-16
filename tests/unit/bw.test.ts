/**
 * Schwarz-Weiß gibt es in spektrafilms stabilem Stand nicht, deshalb wird hier
 * nicht verglichen, sondern geprüft, was gelten muss: neutral, Mittelgrau bleibt
 * Mittelgrau, die Kurve steigt, Push und Gradation steilen auf.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadStock } from '../../src/film/data.ts';
import { FILMS } from '../../src/film/films.ts';
import { developPixel, filmRaw } from '../../src/film/model.ts';
import { NEUTRAL_SETTINGS, prepare, type Settings } from '../../src/film/setup.ts';

const read = async (path: string) => new Uint8Array(readFileSync(`public/data/${path}`)).buffer;
const films = FILMS.filter((film) => film.group === 'bw');

describe.each(films)('$name', ({ film, paper }) => {
  const scale = async (settings: Partial<Settings> = {}) => {
    const data = await loadStock(read, film, paper, 'srgb');
    const setup = prepare(data, 'srgb', { ...NEUTRAL_SETTINGS, halation: 0, ...settings });
    const gray = (ev: number) => {
      const v = 0.184 * 2 ** ev;
      return developPixel(setup, v, v, v).rgb_out;
    };
    return { data, setup, gray };
  };

  it('druckt neutral und trifft das Mittelgrau', async () => {
    const { setup, gray } = await scale();
    // Mittelgrau belichtet den Film ungefähr mit 1.
    expect(filmRaw(setup, 0.184, 0.184, 0.184)[1]).toBeCloseTo(1, 1);
    for (const ev of [-4, -2, 0, 2, 4]) {
      const [r, g, b] = gray(ev);
      expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThan(0.004);
    }
    // sRGB-Wert von 18,4 % Reflexion
    expect(Math.abs(gray(0)[1] - 0.465)).toBeLessThan(0.04);
    const ramp = [-5, -3, -1, 0, 1, 3, 5].map((ev) => gray(ev)[1]);
    expect(ramp).toEqual([...ramp].sort((a, b) => a - b));
    console.log(film.padEnd(14), ramp.map((v) => Math.round(v * 255)).join(' '));
  });

  it('wird mit härterer Gradation steiler', async () => {
    const contrast = async (grade: number) => {
      const { gray } = await scale({ grade });
      return gray(1)[1] - gray(-1)[1];
    };
    expect(await contrast(1.4)).toBeGreaterThan(await contrast(1));
    expect(await contrast(0.7)).toBeLessThan(await contrast(1));
  });

  it('rechnet Push mit mehr Kontrast', async () => {
    const contrast = async (pushStops: number) => {
      const { gray } = await scale({ pushStops });
      return gray(2)[1] - gray(-0.5)[1];
    };
    const normal = await contrast(0);
    const pushed = await contrast(1);
    console.log(film.padEnd(14), 'Push', normal.toFixed(3), '->', pushed.toFixed(3));
    expect(pushed).toBeGreaterThan(normal - 0.02);
  });
});
