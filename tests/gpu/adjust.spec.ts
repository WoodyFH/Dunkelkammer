/**
 * Bearbeiten vor dem Film: der Shader rechnet wie das Modell, und die Details
 * wirken über Nachbarn, ohne Kachelkanten.
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { NO_EDIT, type Edit } from '../../src/film/adjust.ts';
import { loadStock } from '../../src/film/data.ts';
import { developPixel } from '../../src/film/model.ts';
import { NEUTRAL_SETTINGS, prepare } from '../../src/film/setup.ts';
import { deltaE2000 } from '../helpers/deltaE.ts';

const EDIT: Edit = {
  ...NO_EDIT,
  contrast: 40,
  highlights: -50,
  shadows: 60,
  whites: 30,
  blacks: -20,
  temperature: 35,
  tint: -25,
  saturation: 30,
  vibrance: 40,
};

test('Licht und Farbe: Grafikkarte gegen Modell', async ({ page }) => {
  await page.goto('/');
  const input: number[] = [];
  for (let i = 0; i < 60; i++) {
    const v = 0.184 * 2 ** (-6 + i * 0.2);
    input.push(v, v * (0.6 + 0.4 * Math.sin(i)), v * (0.5 + 0.5 * Math.cos(i * 1.3)));
  }
  const gpu = await page.evaluate(
    async ({ input, edit }) => {
      const load = (path: string) => import(/* @vite-ignore */ path);
      const { loadStock } = await load('/src/film/data.ts');
      const { prepare, NEUTRAL_SETTINGS } = await load('/src/film/setup.ts');
      const { FilmProcessor } = await load('/src/film/gpu.ts');
      const read = async (path: string) => (await fetch(`/data/${path}`)).arrayBuffer();
      const data = await loadStock(read, 'kodak_portra_400', 'kodak_portra_endura', 'srgb');
      const setup = prepare(data, 'srgb', { ...NEUTRAL_SETTINGS, edit });
      const adapter = await navigator.gpu.requestAdapter();
      const device = await adapter!.requestDevice();
      const processor = await FilmProcessor.create(device, setup);
      const taps: Float32Array[] = await processor.developValues(input);
      return Array.from(taps[4]!);
    },
    { input, edit: EDIT },
  );

  const read = async (path: string) => new Uint8Array(readFileSync(`public/data/${path}`)).buffer;
  const data = await loadStock(read, 'kodak_portra_400', 'kodak_portra_endura', 'srgb');
  const setup = prepare(data, 'srgb', { ...NEUTRAL_SETTINGS, edit: EDIT });
  let worst = 0;
  for (let i = 0; i < input.length; i += 3) {
    const expected = developPixel(setup, input[i]!, input[i + 1]!, input[i + 2]!).rgb_out;
    const actual: [number, number, number] = [gpu[i]!, gpu[i + 1]!, gpu[i + 2]!];
    worst = Math.max(worst, deltaE2000(actual, expected));
  }
  console.log('Licht und Farbe, größte Abweichung ΔE00', worst.toFixed(3));
  expect(worst).toBeLessThan(0.1);
});

test('Details: Schärfe betont Kanten, Struktur glättet, Farbrauschen mildert Farbflecken', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const load = (path: string) => import(/* @vite-ignore */ path);
    const { loadStock } = await load('/src/film/data.ts');
    const { prepare, NEUTRAL_SETTINGS } = await load('/src/film/setup.ts');
    const { NO_EDIT } = await load('/src/film/adjust.ts');
    const { FilmEngine } = await load('/src/film/engine.ts');
    const { createImageTexture, writeImage, buildMips } = await load('/src/film/texture.ts');
    const read = async (path: string) => (await fetch(`/data/${path}`)).arrayBuffer();
    const data = await loadStock(read, 'kodak_portra_400', 'kodak_portra_endura', 'srgb');
    const adapter = await navigator.gpu.requestAdapter();
    const device = await adapter!.requestDevice();
    const size = 256;

    const render = async (edit: object, pattern: (x: number, y: number) => number[]) => {
      const setup = prepare(data, 'srgb', { ...NEUTRAL_SETTINGS, edit: { ...NO_EDIT, ...edit } });
      const rgb = new Float32Array(size * size * 3);
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) rgb.set(pattern(x, y), (y * size + x) * 3);
      const source = createImageTexture(device, size, size, GPUTextureUsage.COPY_DST);
      writeImage(device, source, rgb, 1);
      buildMips(device, source);
      const engine = await FilmEngine.create(device, setup);
      const out = await engine.render({ source, level: 0, sourcePixelUm: 7, grain: false, glare: false, capture: true });
      return out.rgb as Float32Array;
    };
    const at = (rgb: Float32Array, x: number, y = 128) => rgb[(y * size + x) * 3 + 1]!;

    // Helle und dunkle Hälfte, die Kante ist eine halbe Bildbreite vom Rand entfernt.
    const edge = (x: number) => (x < 128 ? [0.05, 0.05, 0.05] : [0.3, 0.3, 0.3]);
    const plain = await render({}, edge);
    const sharp = await render({ sharpness: 100 }, edge);
    const soft = await render({ structure: -100 }, edge);
    const crisp = await render({ structure: 100 }, edge);

    // Bunte Flecken auf Grau.
    let seed = 7;
    const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    const speckles: number[][] = [];
    for (let i = 0; i < size * size; i++) {
      const c = (random() - 0.5) * 0.12;
      speckles.push([0.18 + c, 0.18 - c, 0.18 + c * 0.5]);
    }
    const noise = (x: number, y: number) => speckles[y * size + x]!;
    const noisy = await render({}, noise);
    const calmed = await render({ colorNoise: 100 }, noise);
    const spread = (rgb: Float32Array) => {
      let sum = 0;
      for (let i = 0; i < size * size; i++) sum += Math.abs(rgb[i * 3]! - rgb[i * 3 + 1]!);
      return sum / (size * size);
    };

    // Unabhängig von der Kachelaufteilung: kein Sprung weit weg von der Kante.
    return {
      overshoot: [at(sharp, 129) - at(plain, 129), at(plain, 126) - at(sharp, 126)],
      far: Math.abs(at(sharp, 200) - at(plain, 200)),
      softEdge: [at(soft, 124), at(plain, 124), at(soft, 132), at(plain, 132)],
      crispEdge: [at(crisp, 132) - at(plain, 132)],
      noise: [spread(noisy), spread(calmed)],
    };
  });
  console.log('Details', JSON.stringify(result));
  // Schärfe: hell überschwingt, dunkel unterschwingt, weit weg ändert sich nichts.
  expect(result.overshoot[0]).toBeGreaterThan(0.003);
  expect(result.overshoot[1]).toBeGreaterThan(0.001);
  expect(result.far).toBeLessThan(0.002);
  // Struktur nach links glättet die Kante: dunkel wird heller, hell dunkler.
  expect(result.softEdge[0]).toBeGreaterThan(result.softEdge[1]!);
  expect(result.softEdge[2]).toBeLessThan(result.softEdge[3]!);
  expect(result.crispEdge[0]).toBeGreaterThan(0.002);
  expect(result.noise[1]).toBeLessThan(result.noise[0]! * 0.6);
});
