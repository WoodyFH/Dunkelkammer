/**
 * Masken: Die Textur wirkt im Shader wie der entsprechende Regler, nur je Pixel,
 * in Koordinaten des ungeschnittenen Bilds und vor dem jeweiligen Schritt.
 */
import { expect, test, type Page } from '@playwright/test';
import { deltaE2000 } from '../helpers/deltaE.ts';

interface MaskSpec {
  /** Welche Hälfte der ganzen Bildbreite die Maske füllt. */
  fill: 'all' | 'left';
  film?: number;
  print?: number;
  warm?: number;
  tint?: number;
}

interface Config {
  name: string;
  film?: string;
  paper?: string | null;
  settings?: Record<string, number>;
  mask?: MaskSpec;
  /** Ausschnitt: Breite und Versatz in Pixeln des ganzen Bilds. */
  crop?: { x: number; width: number };
  /** Den Abzugsfaktor dieser Einstellung übernehmen, wie ihn die ohne Maske hat. */
  printFactorFrom?: string;
}

const WIDTH = 128;
const HEIGHT = 64;

async function run(page: Page, configs: Config[]) {
  await page.goto('/');
  return page.evaluate(
    async ({ configs, width, height }) => {
      const load = (path: string) => import(/* @vite-ignore */ path);
      const { loadStock } = await load('/src/film/data.ts');
      const { prepare, NEUTRAL_SETTINGS } = await load('/src/film/setup.ts');
      const { FilmEngine } = await load('/src/film/engine.ts');
      const { toHalf } = await load('/src/film/masks.ts');
      const { createImageTexture, writeImage, buildMips } = await load('/src/film/texture.ts');
      const read = async (path: string) => (await fetch(`/data/${path}`)).arrayBuffer();
      const adapter = await navigator.gpu.requestAdapter();
      const device = await adapter!.requestDevice();
      const errors: string[] = [];
      device.onuncapturederror = (e) => errors.push(e.error.message);

      // Senkrechte Bänder in acht Farben, alle sind weit von den Rändern entfernt.
      const colors = [
        [0.18, 0.18, 0.18], [0.5, 0.2, 0.1], [0.1, 0.4, 0.15], [0.1, 0.2, 0.6],
        [0.7, 0.6, 0.2], [0.05, 0.05, 0.05], [0.8, 0.8, 0.8], [0.4, 0.15, 0.4],
      ];
      const rgb = new Float32Array(width * height * 3);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          rgb.set(colors[Math.floor(x / 16)]!, (y * width + x) * 3);
        }
      }
      const source = createImageTexture(device, width, height, GPUTextureUsage.COPY_DST);
      writeImage(device, source, rgb, 1);
      buildMips(device, source);

      const stocks = new Map<string, unknown>();
      const setups = new Map<string, any>();
      const out: Record<string, { rgb: number[]; cmy: number[]; width: number }> = {};
      for (const config of configs) {
        const filmId = config.film ?? 'kodak_portra_400';
        const paper = config.paper === undefined ? 'kodak_portra_endura' : config.paper;
        const key = `${filmId}|${paper}`;
        if (!stocks.has(key)) stocks.set(key, await loadStock(read, filmId, paper, 'srgb'));
        const setup = prepare(stocks.get(key), 'srgb', { ...NEUTRAL_SETTINGS, ...config.settings });
        if (config.printFactorFrom) setup.printFactor = setups.get(config.printFactorFrom).printFactor;
        setups.set(config.name, setup);

        let masks;
        if (config.mask) {
          const m = config.mask;
          const data = new Uint16Array(width * height * 4);
          for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
              if (m.fill === 'left' && x >= width / 2) continue;
              const values = [m.film ?? 0, m.print ?? 0, m.warm ?? 0, m.tint ?? 0];
              for (let k = 0; k < 4; k++) data[(y * width + x) * 4 + k] = toHalf(values[k]!);
            }
          }
          const texture = device.createTexture({
            size: [width, height],
            format: 'rgba16float',
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
          });
          device.queue.writeTexture({ texture }, data, { bytesPerRow: width * 8 }, [width, height]);
          masks = {
            texture,
            film: m.film !== undefined && m.film !== 0,
            print: [m.print, m.warm, m.tint].some((v) => v !== undefined && v !== 0),
            filmKey: 'test',
          };
        }
        const crop = config.crop;
        const engine = await FilmEngine.create(device, setup);
        const result = await engine.render({
          source,
          level: 0,
          sourcePixelUm: 7,
          grain: false,
          glare: false,
          capture: true,
          masks,
          frame: crop
            ? { width: crop.width, height, toSource: [1, 0, crop.x, 0, 1, 0, 0, 0, 1] }
            : undefined,
        });
        masks?.texture.destroy();
        out[config.name] = {
          rgb: Array.from(result!.rgb),
          cmy: Array.from(result!.cmy),
          width: result!.width,
        };
      }
      if (errors.length > 0) throw new Error(errors.join('\n'));
      return out;
    },
    { configs, width: WIDTH, height: HEIGHT },
  );
}

type Result = Awaited<ReturnType<typeof run>>[string];

const encode = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

/** Größte Abweichung in ΔE00 über alle Pixel, aus dem linearen Licht. */
function worstDifference(a: Result, b: Result, from = 0, to = a.width) {
  const rows = a.rgb.length / 3 / a.width;
  let worst = 0;
  for (let y = 0; y < rows; y++) {
    for (let x = from; x < to; x++) {
      const i = (y * a.width + x) * 3;
      const pa = [0, 1, 2].map((c) => encode(a.rgb[i + c]!)) as [number, number, number];
      const pb = [0, 1, 2].map((c) => encode(b.rgb[i + c]!)) as [number, number, number];
      worst = Math.max(worst, deltaE2000(pa, pb));
    }
  }
  return worst;
}

test('Filmmaske über das ganze Bild wirkt wie der Regler Belichtung', async ({ page }) => {
  const r = await run(page, [
    { name: 'regler', settings: { exposureEv: 1 } },
    { name: 'maske', mask: { fill: 'all', film: 1 } },
    { name: 'ohne' },
  ]);
  const same = worstDifference(r.regler!, r.maske!);
  const moved = worstDifference(r.ohne!, r.maske!);
  console.log('Filmmaske gegen Regler, ΔE00', same.toFixed(4), ' gegen ohne', moved.toFixed(2));
  expect(same).toBeLessThan(0.05);
  expect(moved).toBeGreaterThan(3);
});

test('Maske für die Belichtung des Abzugs wirkt wie der Expertenregler', async ({ page }) => {
  const r = await run(page, [
    { name: 'regler', settings: { printEv: 0.8 } },
    { name: 'maske', mask: { fill: 'all', print: 0.8 } },
    { name: 'ohne' },
  ]);
  const same = worstDifference(r.regler!, r.maske!);
  console.log('Abzugsmaske gegen Regler, ΔE00', same.toFixed(4));
  expect(same).toBeLessThan(0.05);
  expect(worstDifference(r.ohne!, r.maske!)).toBeGreaterThan(3);
  // Das Negativ bleibt unberührt.
  expect(r.maske!.cmy).toEqual(r.ohne!.cmy);
});

test('Druckfilter der Maske verschieben das Licht wie die Regler der Druckfarbe', async ({ page }) => {
  const r = await run(page, [
    { name: 'ohne' },
    // Der Abzugsfaktor bleibt der ohne Filter, nur die Farbe des Lichts ändert sich.
    { name: 'regler', settings: { warm: 25, tint: -15 }, printFactorFrom: 'ohne' },
    { name: 'maske', mask: { fill: 'all', warm: 25, tint: -15 } },
    { name: 'warm', mask: { fill: 'all', warm: 25 } },
    { name: 'magenta', mask: { fill: 'all', tint: 20 } },
  ]);
  const same = worstDifference(r.regler!, r.maske!);
  console.log('Druckfilter, Maske gegen Regler, ΔE00', same.toFixed(4));
  expect(same).toBeLessThan(0.1);
  expect(worstDifference(r.ohne!, r.maske!)).toBeGreaterThan(3);

  // Wärmer heißt mehr Rot und weniger Blau auf einem Grau (Band 0).
  const grey = (result: Result) => [0, 1, 2].map((c) => result.rgb[(32 * result.width + 8) * 3 + c]!);
  const [r0, , b0] = grey(r.ohne!);
  const [rw, , bw] = grey(r.warm!);
  expect(rw! / b0!).toBeGreaterThan(r0! / b0!);
  expect(bw!).toBeLessThan(b0!);
  // Magenta nimmt Grün weg.
  expect(grey(r.magenta!)[1]!).toBeLessThan(grey(r.ohne!)[1]!);
});

test('Maske wirkt nur auf ihrer Hälfte, auch im Ausschnitt', async ({ page }) => {
  const r = await run(page, [
    { name: 'ohne' },
    { name: 'links', mask: { fill: 'left', film: -1, print: 0.5 } },
    // Ausschnitt aus Bildpunkt 32 bis 96: links die Maske, rechts nicht.
    { name: 'ausschnittOhne', crop: { x: 32, width: 64 } },
    { name: 'ausschnitt', mask: { fill: 'left', film: -1, print: 0.5 }, crop: { x: 32, width: 64 } },
  ]);
  // Die Maske endet bei Pixel 64. Etwas Streulicht und Halation kommen über die
  // Grenze, in der Ferne bleibt das Bild unverändert.
  expect(worstDifference(r.ohne!, r.links!, 90, 128)).toBeLessThan(1);
  expect(worstDifference(r.ohne!, r.links!, 16, 56)).toBeGreaterThan(3);

  // Im Ausschnitt reicht die linke Hälfte bis Pixel 32, in den Zahlen des Ausschnitts.
  expect(worstDifference(r.ausschnittOhne!, r.ausschnitt!, 40, 64)).toBeLessThan(1);
  expect(worstDifference(r.ausschnittOhne!, r.ausschnitt!, 4, 24)).toBeGreaterThan(3);
});

test('Beim Diafilm zählt nur die Filmbelichtung, die Abzugswerte werden ignoriert', async ({ page }) => {
  const slide = { film: 'fujifilm_velvia_100', paper: null };
  const r = await run(page, [
    { name: 'ohne', ...slide },
    { name: 'regler', ...slide, settings: { exposureEv: -0.7 } },
    { name: 'film', ...slide, mask: { fill: 'all', film: -0.7 } },
    { name: 'abzug', ...slide, mask: { fill: 'all', print: 1, warm: 30 } },
  ]);
  expect(worstDifference(r.regler!, r.film!)).toBeLessThan(0.05);
  expect(worstDifference(r.ohne!, r.abzug!)).toBe(0);
});
