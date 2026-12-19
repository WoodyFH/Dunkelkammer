/**
 * Fokus: Außerhalb des scharfen Bereichs entsteht echte Objektivunschärfe vor
 * dem Film, innen bleibt alles stehen oder wird nachgeschärft.
 */
import { expect, test, type Page } from '@playwright/test';

interface FocusSpec {
  kind?: 'radial' | 'linear';
  center?: [number, number];
  size?: [number, number];
  angle?: number;
  blur?: number;
  transition?: number;
  sharpen?: number;
}

interface Config {
  name: string;
  focus?: FocusSpec;
  filmOff?: boolean;
  crop?: { x: number; width: number };
}

const WIDTH = 256;
const HEIGHT = 128;

type Pattern = 'stripes' | 'lamp' | 'edges';

async function run(page: Page, pattern: Pattern, configs: Config[]) {
  await page.goto('/');
  return page.evaluate(
    async ({ pattern, configs, width, height }) => {
      const load = (path: string) => import(/* @vite-ignore */ path);
      const { loadStock } = await load('/src/film/data.ts');
      const { prepare, NEUTRAL_SETTINGS } = await load('/src/film/setup.ts');
      const { NO_FOCUS } = await load('/src/film/focus.ts');
      const { FilmEngine } = await load('/src/film/engine.ts');
      const { createImageTexture, writeImage, buildMips } = await load('/src/film/texture.ts');
      const read = async (path: string) => (await fetch(`/data/${path}`)).arrayBuffer();
      const adapter = await navigator.gpu.requestAdapter();
      const device = await adapter!.requestDevice();
      const errors: string[] = [];
      device.onuncapturederror = (e) => errors.push(e.error.message);

      const rgb = new Float32Array(width * height * 3);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          let v = 0.1;
          if (pattern === 'stripes') v = Math.floor(x / 4) % 2 === 0 ? 0.05 : 0.4;
          else if (pattern === 'lamp') v = x >= 196 && x < 204 && y >= 60 && y < 68 ? 0.5 : 0;
          else v = x < 64 || (x >= 128 && x < 192) ? 0.05 : 0.3;
          rgb.fill(v, (y * width + x) * 3, (y * width + x) * 3 + 3);
        }
      }
      const source = createImageTexture(device, width, height, GPUTextureUsage.COPY_DST);
      writeImage(device, source, rgb, 1);
      buildMips(device, source);

      const data = await loadStock(read, 'kodak_portra_400', 'kodak_portra_endura', 'srgb');
      const out: Record<string, { rgb: number[]; width: number }> = {};
      for (const config of configs) {
        const focus = { ...NO_FOCUS, ...config.focus };
        const setup = prepare(data, 'srgb', { ...NEUTRAL_SETTINGS, focus });
        const engine = await FilmEngine.create(device, setup);
        const crop = config.crop;
        const result = await engine.render({
          source,
          level: 0,
          sourcePixelUm: 7,
          grain: false,
          glare: false,
          capture: true,
          filmOff: config.filmOff,
          frame: crop
            ? { width: crop.width, height, toSource: [1, 0, crop.x, 0, 1, 0, 0, 0, 1] }
            : undefined,
        });
        out[config.name] = { rgb: Array.from(result!.rgb), width: result!.width };
      }
      if (errors.length > 0) throw new Error(errors.join('\n'));
      return out;
    },
    { pattern, configs, width: WIDTH, height: HEIGHT },
  );
}

type Result = Awaited<ReturnType<typeof run>>[string];

const green = (r: Result, x: number, y: number) => r.rgb[(y * r.width + x) * 3 + 1]!;
/** Größter Unterschied längs einer Zeile, also wie scharf die Streifen noch sind. */
const contrast = (r: Result, from: number, to: number, y = 64) => {
  let low = Infinity;
  let high = -Infinity;
  for (let x = from; x < to; x++) {
    low = Math.min(low, green(r, x, y));
    high = Math.max(high, green(r, x, y));
  }
  return high - low;
};

const RADIAL: FocusSpec = { kind: 'radial', center: [0.25, 0.5], size: [0.12, 0.12], blur: 60, transition: 30 };

test('Unschärfe außerhalb, im Fokus bleibt alles scharf', async ({ page }) => {
  const r = await run(page, 'stripes', [{ name: 'ohne' }, { name: 'fokus', focus: RADIAL }]);
  const near = (x: number) => [contrast(r.ohne!, x, x + 24), contrast(r.fokus!, x, x + 24)];
  const [sharp, kept] = near(56);
  const [far, blurred] = near(200);
  console.log('Fokus, Kontrast innen', kept.toFixed(3), 'von', sharp.toFixed(3), ' außen', blurred.toFixed(3), 'von', far.toFixed(3));
  expect(kept).toBeGreaterThan(sharp * 0.97);
  expect(blurred).toBeLessThan(far * 0.35);
});

test('Lichter werden zu Scheiben, das Licht bleibt erhalten', async ({ page }) => {
  const focus: FocusSpec = { ...RADIAL, blur: 100, transition: 0 };
  const r = await run(page, 'lamp', [
    { name: 'ohne', filmOff: true },
    { name: 'fokus', focus, filmOff: true },
  ]);
  const total = (res: Result) => {
    let sum = 0;
    for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) sum += green(res, x, y);
    return sum;
  };
  const peak = (res: Result) => Math.max(...Array.from({ length: WIDTH }, (_, x) => green(res, x, 64)));
  const reach = (res: Result) => {
    let far = 0;
    for (let x = 0; x < WIDTH; x++) if (green(res, x, 64) > 0.002) far = Math.max(far, Math.abs(x - 200));
    return far;
  };
  console.log('Scheibe, Licht', (total(r.fokus!) / total(r.ohne!)).toFixed(3), ' Spitze', peak(r.ohne!).toFixed(2), '→', peak(r.fokus!).toFixed(2), ' Reichweite', reach(r.fokus!));
  expect(total(r.fokus!) / total(r.ohne!)).toBeGreaterThan(0.95);
  expect(total(r.fokus!) / total(r.ohne!)).toBeLessThan(1.05);
  // Ein Licht von 8 × 8 Pixeln auf einer Scheibe mit Radius 6,4 deckt doppelt so viel Fläche.
  expect(peak(r.fokus!)).toBeLessThan(peak(r.ohne!) * 0.6);
  expect(peak(r.fokus!)).toBeGreaterThan(peak(r.ohne!) * 0.35);
  // Größter Radius: 0,025 der langen Kante, also gut 6 Pixel, dazu die Breite des Lichts.
  expect(reach(r.fokus!)).toBeGreaterThan(8);
  expect(reach(r.fokus!)).toBeLessThan(16);
});

test('Linearer Fokus: scharfer Streifen, oben und unten unscharf', async ({ page }) => {
  const linear: FocusSpec = { kind: 'linear', center: [0.5, 0.5], size: [0.1, 0], angle: 0, blur: 60, transition: 20 };
  const r = await run(page, 'stripes', [{ name: 'ohne' }, { name: 'fokus', focus: linear }]);
  const middle = contrast(r.fokus!, 100, 130, 64) / contrast(r.ohne!, 100, 130, 64);
  const top = contrast(r.fokus!, 100, 130, 6) / contrast(r.ohne!, 100, 130, 6);
  const bottom = contrast(r.fokus!, 100, 130, 122) / contrast(r.ohne!, 100, 130, 122);
  console.log('Linear, Kontrast Mitte', middle.toFixed(3), 'oben', top.toFixed(3), 'unten', bottom.toFixed(3));
  expect(middle).toBeGreaterThan(0.97);
  expect(top).toBeLessThan(0.4);
  expect(bottom).toBeLessThan(0.4);
});

test('Nachschärfen gilt nur im scharfen Bereich', async ({ page }) => {
  const sharpen: FocusSpec = { kind: 'radial', center: [0.25, 0.5], size: [0.15, 0.15], blur: 0, sharpen: 100, transition: 10 };
  const r = await run(page, 'edges', [{ name: 'ohne' }, { name: 'fokus', focus: sharpen }]);
  // Kanten bei 64 (im Fokus, Mitte bei x = 64) und bei 192 (weit außerhalb).
  const overshoot = (res: Result, edge: number) => green(res, edge + 1, 64) - green(res, edge + 10, 64);
  const inside = overshoot(r.fokus!, 64) - overshoot(r.ohne!, 64);
  const outside = overshoot(r.fokus!, 192) - overshoot(r.ohne!, 192);
  console.log('Nachschärfen, Überschwingen innen', inside.toFixed(3), 'außen', outside.toFixed(4));
  expect(inside).toBeGreaterThan(0.015);
  expect(Math.abs(outside)).toBeLessThan(0.002);
});

test('Der Fokus liegt im ungeschnittenen Bild, auch im Ausschnitt', async ({ page }) => {
  // Der Ausschnitt reicht von Pixel 64 bis 192, der Fokus sitzt bei x = 64, am linken Rand.
  const r = await run(page, 'stripes', [
    { name: 'ohne', crop: { x: 64, width: 128 } },
    { name: 'fokus', focus: RADIAL, crop: { x: 64, width: 128 } },
  ]);
  const left = contrast(r.fokus!, 2, 26) / contrast(r.ohne!, 2, 26);
  const right = contrast(r.fokus!, 100, 124) / contrast(r.ohne!, 100, 124);
  console.log('Ausschnitt, Kontrast links', left.toFixed(3), 'rechts', right.toFixed(3));
  expect(left).toBeGreaterThan(0.9);
  expect(right).toBeLessThan(0.4);
});
