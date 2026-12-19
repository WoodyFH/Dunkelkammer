/**
 * Filter vor dem Objektiv: Diffusion streut Licht in einen Hof, auch von außerhalb
 * des Ausschnitts, Kachel für Kachel dasselbe. Der Farbfilter verschiebt die Farbe.
 */
import { expect, test, type Page } from '@playwright/test';

interface Config {
  name: string;
  lens?: { family?: string | null; strength?: number; size?: number; warmth?: number; mired?: number };
  tileSide?: number;
  crop?: { x: number; width: number };
}

const WIDTH = 256;
const HEIGHT = 128;

async function run(page: Page, pattern: 'lamp' | 'grey', configs: Config[]) {
  await page.goto('/');
  return page.evaluate(
    async ({ pattern, configs, width, height }) => {
      const load = (path: string) => import(/* @vite-ignore */ path);
      const { loadStock } = await load('/src/film/data.ts');
      const { prepare, NEUTRAL_SETTINGS } = await load('/src/film/setup.ts');
      const { NO_LENS } = await load('/src/film/lens.ts');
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
          const lamp = x >= 198 && x < 202 && y >= 62 && y < 66;
          rgb.fill(pattern === 'grey' ? 0.184 : lamp ? 40 : 0.02, (y * width + x) * 3, (y * width + x) * 3 + 3);
        }
      }
      const source = createImageTexture(device, width, height, GPUTextureUsage.COPY_DST);
      writeImage(device, source, rgb, 1);
      buildMips(device, source);
      const data = await loadStock(read, 'kodak_portra_400', 'kodak_portra_endura', 'srgb');

      const out: Record<string, { rgb: number[]; cmy: number[]; width: number }> = {};
      for (const config of configs) {
        const lens = { ...NO_LENS, ...config.lens };
        const setup = prepare(data, 'srgb', { ...NEUTRAL_SETTINGS, lens });
        const engine = await FilmEngine.create(device, setup);
        const crop = config.crop;
        const result = await engine.render({
          source,
          level: 0,
          sourcePixelUm: 7,
          tileSide: config.tileSide,
          grain: false,
          glare: false,
          capture: true,
          frame: crop ? { width: crop.width, height, toSource: [1, 0, crop.x, 0, 1, 0, 0, 0, 1] } : undefined,
        });
        out[config.name] = { rgb: Array.from(result!.rgb), cmy: Array.from(result!.cmy), width: result!.width };
        engine.destroy();
      }
      if (errors.length > 0) throw new Error(errors.join('\n'));
      return out;
    },
    { pattern, configs, width: WIDTH, height: HEIGHT },
  );
}

type Result = Awaited<ReturnType<typeof run>>[string];
const density = (r: Result, x: number, y = 64) => r.cmy[(y * r.width + x) * 3 + 1]!;

const MIST = { family: 'pro_mist', strength: 1 };

test('Diffusion: das Licht wandert aus dem Punkt in einen Hof', async ({ page }) => {
  const r = await run(page, 'lamp', [
    { name: 'ohne' },
    { name: 'mist', lens: MIST },
    { name: 'glimmer', lens: { family: 'glimmerglass', strength: 1 } },
    { name: 'bloom', lens: { family: 'cinebloom', strength: 1 } },
    { name: 'schwach', lens: { family: 'pro_mist', strength: 0.125 } },
  ]);
  const at = (res: Result, d: number) => density(res, 200 - d);
  console.log('Dichte im Punkt', at(r.ohne!, 0).toFixed(2), '→', at(r.mist!, 0).toFixed(2),
    ' Hof bei 12 px', at(r.ohne!, 12).toFixed(3), '→', at(r.mist!, 12).toFixed(3),
    ' bei 60 px', at(r.ohne!, 60).toFixed(3), '→', at(r.mist!, 60).toFixed(3));
  // Die Mitte verliert Licht, der Hof gewinnt es.
  expect(at(r.mist!, 0)).toBeLessThan(at(r.ohne!, 0));
  expect(at(r.mist!, 12)).toBeGreaterThan(at(r.ohne!, 12) + 0.02);
  expect(at(r.mist!, 60)).toBeGreaterThan(at(r.ohne!, 60));
  // Der Schleier von CineBloom reicht weiter als der von Glimmerglass.
  expect(at(r.bloom!, 120) - at(r.ohne!, 120)).toBeGreaterThan(at(r.glimmer!, 120) - at(r.ohne!, 120));
  // Mehr Stärke, mehr Hof.
  expect(at(r.mist!, 12) - at(r.ohne!, 12)).toBeGreaterThan(at(r.schwach!, 12) - at(r.ohne!, 12));
  // Der Hof fällt nach außen ab.
  expect(at(r.mist!, 12)).toBeGreaterThan(at(r.mist!, 60));
});

test('Diffusion: Kacheln geben dasselbe wie ein Stück', async ({ page }) => {
  const r = await run(page, 'lamp', [
    { name: 'ganz', lens: MIST },
    { name: 'kacheln', lens: MIST, tileSide: 128 },
  ]);
  let worst = 0;
  for (let i = 0; i < r.ganz!.cmy.length; i++) worst = Math.max(worst, Math.abs(r.ganz!.cmy[i]! - r.kacheln!.cmy[i]!));
  console.log('Diffusion, Kacheln gegen ein Stück, größte Dichteabweichung', worst.toFixed(5));
  expect(worst).toBeLessThan(0.01);
});

test('Diffusion: Licht von außerhalb des Ausschnitts scheint herein', async ({ page }) => {
  // Der Ausschnitt reicht bis Pixel 128, die Lampe sitzt bei 200.
  const r = await run(page, 'lamp', [
    { name: 'ohne', crop: { x: 0, width: 128 } },
    { name: 'bloom', lens: { family: 'cinebloom', strength: 2 }, crop: { x: 0, width: 128 } },
  ]);
  const gain = density(r.bloom!, 120) - density(r.ohne!, 120);
  console.log('Licht von außen, Dichtezuwachs bei Pixel 120', gain.toFixed(4));
  expect(gain).toBeGreaterThan(0.01);
});

test('Farbfilter: warm macht rötlich, kalt bläulich, die Helligkeit bleibt', async ({ page }) => {
  const r = await run(page, 'grey', [
    { name: 'ohne' },
    { name: 'warm', lens: { mired: 85 } },
    { name: 'kalt', lens: { mired: -81 } },
  ]);
  const mid = (res: Result) => [0, 1, 2].map((c) => res.rgb[(64 * res.width + 128) * 3 + c]!);
  const [r0, g0, b0] = mid(r.ohne!);
  const [rw, gw, bw] = mid(r.warm!);
  const [rk, gk, bk] = mid(r.kalt!);
  console.log('Farbfilter, R/B ohne', (r0! / b0!).toFixed(3), 'warm', (rw! / bw!).toFixed(3), 'kalt', (rk! / bk!).toFixed(3));
  expect(rw! / bw!).toBeGreaterThan((r0! / b0!) * 1.1);
  expect(rk! / bk!).toBeLessThan((r0! / b0!) * 0.9);
  const luma = (c: number[]) => 0.2627 * c[0]! + 0.678 * c[1]! + 0.0593 * c[2]!;
  expect(Math.abs(luma([rw!, gw!, bw!]) / luma([r0!, g0!, b0!]) - 1)).toBeLessThan(0.15);
  expect(Math.abs(luma([rk!, gk!, bk!]) / luma([r0!, g0!, b0!]) - 1)).toBeLessThan(0.15);
});
