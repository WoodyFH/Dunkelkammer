/**
 * Phase 3 gegen spektrafilm: Halation, Streuung und Kuppler am hellen Punkt,
 * Korn als Mittelwert und Streuung je Dichtestufe.
 */
import { expect, test, type Page } from '@playwright/test';
import { deltaE2000 } from '../helpers/deltaE.ts';
import { grainReference, nightReference } from '../helpers/reference.ts';

/** Film-µm je Pixel, wie in reference/make_reference.py. */
const PIXEL_UM = 35_000 / 4934;

interface Request {
  film: string;
  paper: string | null;
  halation: number;
  expert?: Record<string, number>;
  boostEv: number;
  grain: boolean;
  size: number;
  /** 'night' oder die Belichtung des grauen Felds in EV. */
  image: 'night' | number;
  /** Abstände vom Mittelpunkt, an denen beim hellen Punkt gemessen wird. */
  radii?: number[];
}

async function render(page: Page, request: Request) {
  return page.evaluate(
    async ({ film, paper, halation, expert, boostEv, grain, size, image, pixelUm, radii }) => {
      const load = (path: string) => import(/* @vite-ignore */ path);
      const { loadStock } = await load('/src/film/data.ts');
      const { prepare, defaultSettings } = await load('/src/film/setup.ts');
      const { filmRaw } = await load('/src/film/model.ts');
      const { FilmEngine } = await load('/src/film/engine.ts');
      const { createImageTexture, writeImage, buildMips } = await load('/src/film/texture.ts');
      const read = async (path: string) => (await fetch(`/data/${path}`)).arrayBuffer();

      const data = await loadStock(read, film, paper, 'srgb');
      const setup = prepare(data, 'srgb', { ...defaultSettings(data.film), ...expert, halation });

      const rgb = new Float32Array(size * size * 3);
      if (image === 'night') {
        // Wie night_point() in der Referenz.
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            const r = Math.hypot(x - (size - 1) / 2, y - (size - 1) / 2);
            rgb.fill(r <= 4 ? 40 : 0.002, (y * size + x) * 3, (y * size + x) * 3 + 3);
          }
        }
      } else {
        rgb.fill(0.184 * 2 ** image);
      }

      const adapter = await navigator.gpu.requestAdapter();
      const device = await adapter!.requestDevice();
      const errors: string[] = [];
      device.onuncapturederror = (e) => errors.push(e.error.message);
      const source = createImageTexture(device, size, size, GPUTextureUsage.COPY_DST);
      writeImage(device, source, rgb, 1);
      buildMips(device, source);

      const engine = await FilmEngine.create(device, setup);
      const brightest = Math.max(...filmRaw(setup, 40, 40, 40)) * setup.exposureFactor;
      const result = await engine.render({
        source,
        level: 0,
        sourcePixelUm: pixelUm,
        boost: { ev: boostEv, maxRaw: brightest },
        grain,
        glare: false,
        capture: true,
      });
      if (errors.length > 0) throw new Error(errors.join('\n'));

      const encode = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
      const encoded = Array.from(result.rgb as Float32Array, encode);
      if (image === 'night') {
        const at = (values: ArrayLike<number>) =>
          radii!.map((r) => {
            const i = ((size / 2) * size + size / 2 + r) * 3;
            return [values[i]!, values[i + 1]!, values[i + 2]!];
          });
        return { cmy: at(result.cmy), rgb: at(encoded) };
      }
      // Mittelwert und Streuung je Kanal, ohne 32 Pixel Rand.
      const statistics = (values: ArrayLike<number>) => {
        const mean = [0, 0, 0];
        const std = [0, 0, 0];
        let n = 0;
        for (let y = 32; y < size - 32; y++) {
          for (let x = 32; x < size - 32; x++) {
            for (let c = 0; c < 3; c++) {
              const v = values[(y * size + x) * 3 + c]!;
              mean[c]! += v;
              std[c]! += v * v;
            }
            n++;
          }
        }
        return {
          mean: mean.map((m) => m / n),
          std: std.map((s, c) => Math.sqrt(Math.max(0, s / n - (mean[c]! / n) ** 2))),
        };
      };
      return { cmyStats: statistics(result.cmy), rgbStats: statistics(encoded) };
    },
    { ...request, pixelUm: PIXEL_UM },
  );
}

for (const night of nightReference) {
  test(`Heller Punkt gegen spektrafilm: ${night.name}`, async ({ page }) => {
    await page.goto('/');
    const size = 1024;
    const result = (await render(page, {
      film: night.film,
      paper: night.paper,
      halation: night.ohneSchutz ? 100 : 0,
      expert: night.expert,
      boostEv: night.boostEv,
      grain: false,
      size,
      image: 'night',
      radii: night.radii,
    })) as { cmy: number[][]; rgb: [number, number, number][] };

    let worstDensity = 0;
    let worstDeltaE = 0;
    const lines: string[] = [];
    night.radii.forEach((r, k) => {
      const cmy = result.cmy[k]!;
      const density = Math.max(...cmy.map((v, c) => Math.abs(v - night.cmy_film[k]![c]!)));
      const color = deltaE2000(result.rgb[k]!, night.rgb_out[k] as [number, number, number]);
      worstDensity = Math.max(worstDensity, density);
      worstDeltaE = Math.max(worstDeltaE, color);
      const show = (v: number[]) => v.map((x) => x.toFixed(3)).join(" ");
      lines.push(`r=${r}: Dichte ${density.toFixed(4)} ΔE ${color.toFixed(2)}  ist ${show(cmy)}  soll ${show(night.cmy_film[k]!)}`);
    });
    console.log(`${night.name}\n  ${lines.join('\n  ')}`);
    expect(worstDensity).toBeLessThan(0.03);
    expect(worstDeltaE).toBeLessThan(3);
  });
}

for (const [film, levels] of Object.entries(grainReference)) {
  test(`Korn gegen spektrafilm: ${film}`, async ({ page }) => {
    await page.goto('/');
    const paper =
      film === 'fujifilm_velvia_100'
        ? null
        : film === 'kodak_portra_400'
          ? 'kodak_portra_endura'
          : 'kodak_2383';
    for (const level of levels) {
      const result = (await render(page, {
        film,
        paper,
        halation: 0,
        boostEv: 0,
        grain: true,
        size: 512,
        image: level.ev,
      })) as Record<'cmyStats' | 'rgbStats', { mean: number[]; std: number[] }>;

      const off = (actual: number[], expected: number[]) =>
        Math.max(...actual.map((v, c) => Math.abs(v / expected[c]! - 1)));
      const cmyMean = off(result.cmyStats.mean, level.cmyMean);
      const cmyStd = off(result.cmyStats.std, level.cmyStd);
      const rgbStd = off(result.rgbStats.std, level.rgbStd);
      console.log(
        `${film} ${level.ev} EV  Mittel ${(cmyMean * 100).toFixed(2)} %  ` +
          `Streuung Dichte ${(cmyStd * 100).toFixed(2)} %  Bild ${(rgbStd * 100).toFixed(2)} %`,
      );
      // Wo fast keine Dichte ist, zählt der Abstand, nicht das Verhältnis.
      const flat = level.cmyMean.every((v) => v < 0.01);
      if (!flat) expect(cmyMean).toBeLessThan(0.05);
      expect(cmyStd).toBeLessThan(0.05);
    }
  });
}

test('Kacheln hinterlassen keine Kanten', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const load = (path: string) => import(/* @vite-ignore */ path);
    const { loadStock } = await load('/src/film/data.ts');
    const { prepare, defaultSettings } = await load('/src/film/setup.ts');
    const { FilmEngine } = await load('/src/film/engine.ts');
    const { createImageTexture, writeImage, buildMips } = await load('/src/film/texture.ts');
    const read = async (path: string) => (await fetch(`/data/${path}`)).arrayBuffer();

    const data = await loadStock(read, 'kodak_vision3_500t', 'kodak_2383', 'srgb');
    const setup = prepare(data, 'srgb', { ...defaultSettings(data.film), halation: 100 });
    // Verläufe mit hellen Punkten, auch nahe an den Kachelgrenzen.
    const width = 1400;
    const height = 900;
    const rgb = new Float32Array(width * height * 3);
    const lights = [[300, 300], [505, 505], [770, 420], [1100, 700]];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const light = lights.some(([lx, ly]) => Math.hypot(x - lx!, y - ly!) < 6);
        const value = light ? 30 : 0.01 + (0.3 * x) / width + (0.1 * y) / height;
        rgb.set([value, value * 0.9, value * 0.8], (y * width + x) * 3);
      }
    }

    const adapter = await navigator.gpu.requestAdapter();
    const device = await adapter!.requestDevice();
    const source = createImageTexture(device, width, height, GPUTextureUsage.COPY_DST);
    writeImage(device, source, rgb, 1);
    buildMips(device, source);
    const engine = await FilmEngine.create(device, setup);
    const run = (tileSide: number, grain = true) =>
      engine.render({ source, level: 0, sourcePixelUm: 7.1, grain, capture: true, tileSide });
    const compare = async (grain: boolean) => {
      // Einmal in vielen kleinen, einmal in wenigen großen Kacheln.
      const [small, large] = [await run(600, grain), await run(1600, grain)];
      let worst = 0;
      let over = 0;
      for (let i = 0; i < small.rgb.length; i++) {
        const difference = Math.abs(small.rgb[i] - large.rgb[i]);
        worst = Math.max(worst, difference);
        if (difference > 1 / 255) over++;
      }
      return { worst, share: over / small.rgb.length };
    };
    return { plain: await compare(false), grain: await compare(true) };
  });
  console.log(
    `ohne Korn größte Abweichung ${result.plain.worst.toExponential(1)}, ` +
      `mit Korn Anteil über 1/255: ${result.grain.share.toExponential(1)}`,
  );
  expect(result.plain.worst).toBeLessThan(1e-3);
  // Mit Korn kippt vereinzelt eine Ziehung um ein Korn, weil die Dichten in der
  // letzten Gleitkommastelle abweichen. Eine Kante wäre viel häufiger.
  expect(result.grain.share).toBeLessThan(1e-4);
});


test('Schwarz-Weiß hat ein gemeinsames Korn in allen Kanälen', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const load = (path: string) => import(/* @vite-ignore */ path);
    const { loadStock } = await load('/src/film/data.ts');
    const { prepare, NEUTRAL_SETTINGS } = await load('/src/film/setup.ts');
    const { FilmEngine } = await load('/src/film/engine.ts');
    const { createImageTexture, writeImage, buildMips } = await load('/src/film/texture.ts');
    const read = async (path: string) => (await fetch(`/data/${path}`)).arrayBuffer();
    const setup = prepare(await loadStock(read, 'bw_trix400', 'kodak_2302', 'srgb'), 'srgb', NEUTRAL_SETTINGS);

    const adapter = await navigator.gpu.requestAdapter();
    const device = await adapter!.requestDevice();
    const size = 256;
    const source = createImageTexture(device, size, size, GPUTextureUsage.COPY_DST);
    writeImage(device, source, new Float32Array(size * size * 3).fill(0.184), 1);
    buildMips(device, source);
    const engine = await FilmEngine.create(device, setup);
    const { rgb } = await engine.render({ source, level: 0, sourcePixelUm: 7, grain: true, glare: false, capture: true });
    let spread = 0;
    let sum = 0;
    let squares = 0;
    for (let i = 0; i < rgb.length; i += 3) {
      spread = Math.max(spread, Math.abs(rgb[i] - rgb[i + 1]), Math.abs(rgb[i + 1] - rgb[i + 2]));
      sum += rgb[i + 1];
      squares += rgb[i + 1] ** 2;
    }
    const n = rgb.length / 3;
    return { spread, mean: sum / n, std: Math.sqrt(squares / n - (sum / n) ** 2) };
  });
  console.log('Tri-X Korn', result);
  expect(result.spread).toBeLessThan(0.002);
  expect(result.std).toBeGreaterThan(0.002);
});

test('Ausschnitt: Licht von außen scheint herein, das Korn wird nicht verzogen', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const load = (path: string) => import(/* @vite-ignore */ path);
    const { loadStock } = await load('/src/film/data.ts');
    const { prepare, NEUTRAL_SETTINGS } = await load('/src/film/setup.ts');
    const { FilmEngine } = await load('/src/film/engine.ts');
    const { framing, NO_GEOMETRY } = await load('/src/film/geometry.ts');
    const { createImageTexture, writeImage, buildMips } = await load('/src/film/texture.ts');
    const read = async (path: string) => (await fetch(`/data/${path}`)).arrayBuffer();
    const data = await loadStock(read, 'kodak_vision3_500t', 'kodak_2383', 'srgb');
    const setup = prepare(data, 'srgb', { ...NEUTRAL_SETTINGS, halation: 100 });

    const adapter = await navigator.gpu.requestAdapter();
    const device = await adapter!.requestDevice();
    const size = 512;
    const engine = await FilmEngine.create(device, setup);
    const render = async (lamp: boolean, frame: unknown, grain: boolean) => {
      const rgb = new Float32Array(size * size * 3).fill(lamp ? 0.01 : 0.184);
      // Lampe bei x = 266, gleich rechts neben einem 256 Pixel breiten Ausschnitt.
      if (lamp) {
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            if (Math.hypot(x - 266, y - 256) <= 8) rgb.fill(40, (y * size + x) * 3, (y * size + x) * 3 + 3);
          }
        }
      }
      const source = createImageTexture(device, size, size, GPUTextureUsage.COPY_DST);
      writeImage(device, source, rgb, 1);
      buildMips(device, source);
      return engine.render({ source, level: 0, sourcePixelUm: 7, frame, grain, glare: false, capture: true });
    };
    const left = { width: 256, height: 512, toSource: [1, 0, 0, 0, 1, 0, 0, 0, 1] };
    const lit = await render(true, left, false);
    const at = (x: number) => lit.rgb[(256 * lit.width + x) * 3] as number;

    // Gerade gedreht auf einer gleichmäßigen Fläche: dasselbe Korn wie ohne.
    const turned = framing({ ...NO_GEOMETRY, angle: 10 }, size, size);
    const plain = await render(false, { width: turned.width, height: turned.height, toSource: [1, 0, 0, 0, 1, 0, 0, 0, 1] }, true);
    const rotated = await render(false, turned, true);
    let difference = 0;
    for (let i = 0; i < plain.rgb.length; i++) {
      difference = Math.max(difference, Math.abs(plain.rgb[i] - rotated.rgb[i]));
    }
    return { width: lit.width, edge: at(255), far: at(100), difference };
  });
  console.log('Ausschnitt', result);
  expect(result.width).toBe(256);
  expect(result.edge).toBeGreaterThan(result.far + 0.02);
  expect(result.difference).toBeLessThan(0.002);
});
