import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { encodeSrgb } from '../../src/color/spaces.ts';
import { autoExposureEv } from '../../src/film/autoExposure.ts';
import { loadStock } from '../../src/film/data.ts';
import { developPixel } from '../../src/film/model.ts';
import { NEUTRAL_SETTINGS, prepare } from '../../src/film/setup.ts';
import { makeDng, type Rgb } from '../helpers/makeDng.ts';

const files = existsSync('testdata') ? readdirSync('testdata') : [];
const raf = files.find((name) => /\.raf$/i.test(name));

const patches: [Rgb, Rgb, Rgb, Rgb] = [
  [0.18, 0.18, 0.18],
  [0.5, 0.1, 0.05],
  [0.08, 0.4, 0.1],
  [0.05, 0.1, 0.45],
];

const stage = (page: Page) => page.locator('.stage');
const zoom = (page: Page) => page.locator('.percent');
const fact = (page: Page, term: string) =>
  page.locator('dl > div', { has: page.getByText(term, { exact: true }) }).locator('dd');

async function openDng(page: Page, width = 4000, height = 3000) {
  await page.locator('input[type=file]').setInputFiles({
    name: 'synthetisch.dng',
    mimeType: 'image/x-adobe-dng',
    buffer: Buffer.from(makeDng(width, height, patches)),
  });
}

/** Farbe des Bildschirms an Stellen der Zeichenfläche (Anteile von Breite und Höhe). */
async function screenColors(page: Page, points: [number, number][]) {
  const shot = await page.locator('.surface').screenshot();
  return page.evaluate(
    async ({ data, points }) => {
      const bitmap = await createImageBitmap(await (await fetch(data)).blob());
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d')!;
      context.drawImage(bitmap, 0, 0);
      return points.map(([x, y]) =>
        [...context.getImageData(x * bitmap.width, y * bitmap.height, 1, 1).data].slice(0, 3),
      );
    },
    { data: `data:image/png;base64,${shot.toString('base64')}`, points },
  );
}

/**
 * Was auf dem Bildschirm stehen muss: die vier Felder durch das Filmmodell, mit
 * der Belichtungsautomatik für genau dieses Testbild.
 */
async function expectedFilmColors(): Promise<number[][]> {
  const read = async (path: string) => new Uint8Array(readFileSync(`public/data/${path}`)).buffer;
  const data = await loadStock(read, 'kodak_portra_400', 'kodak_portra_endura', 'srgb');
  const width = 400;
  const height = 300;
  const linear = new Uint16Array(width * height * 3);
  // Lineares sRGB der Felder nach Rec.2020, wie es der Decoder liefert.
  const rec2020 = patches.map(([r, g, b]) => [
    0.627404 * r + 0.329283 * g + 0.043313 * b,
    0.069097 * r + 0.91954 * g + 0.011362 * b,
    0.016391 * r + 0.088013 * g + 0.895595 * b,
  ]);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const patch = rec2020[(y < height / 2 ? 0 : 2) + (x < width / 2 ? 0 : 1)]!;
      linear.set(patch.map((v) => Math.round(v * 65535)), (y * width + x) * 3);
    }
  }
  const setup = prepare(data, 'srgb', {
    ...NEUTRAL_SETTINGS,
    autoExposureEv: autoExposureEv({ width, height, data: linear }),
  });
  return rec2020.map(([r, g, b]) => developPixel(setup, r!, g!, b!).rgb_out.map((v) => v * 255));
}

const FIELDS: [number, number][] = [
  [0.35, 0.3],
  [0.65, 0.3],
  [0.35, 0.7],
  [0.65, 0.7],
];

test('Leerzustand bleibt ab 320 px ohne waagrechtes Scrollen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'RAW-Datei öffnen' })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test('JPEG wird mit Ausweg abgelehnt', async ({ page }) => {
  await page.goto('/');
  await page.locator('input[type=file]').setInputFiles({
    name: 'foto.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]),
  });
  await expect(page.getByRole('alert')).toContainText('Diese Datei ist ein JPEG.');
});

test('Die Grafikkarte zeigt den Film und gehalten das Neutrale', async ({ page }) => {
  await page.goto('/');
  await openDng(page);
  await expect(stage(page)).toHaveAttribute('data-resolution', 'preview');

  const near = (actual: number[][], expected: number[][]) =>
    actual.forEach((color, i) =>
      color.forEach((value, c) => expect(Math.abs(value - expected[i]![c]!)).toBeLessThanOrEqual(2)),
    );
  // Bild 4:3 eingepasst, die Punkte liegen in der Mitte der vier Felder.
  near(await screenColors(page, FIELDS), await expectedFilmColors());

  const button = page.getByRole('button', { name: 'Neutral halten' });
  await button.hover();
  await page.mouse.down();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  near(
    await screenColors(page, FIELDS),
    patches.map((p) => p.map((v) => encodeSrgb(v) * 255)),
  );
  await page.mouse.up();
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  near(await screenColors(page, FIELDS), await expectedFilmColors());
});

test('Die Randaufhellung aus dem DNG kommt auf dem Bildschirm an', async ({ page }) => {
  await page.goto('/');
  const gray: Rgb = [0.18, 0.18, 0.18];
  await page.locator('input[type=file]').setInputFiles({
    name: 'ecken.dng',
    mimeType: 'image/x-adobe-dng',
    // Verstärkung 1 + r², in der Ecke also 2.
    buffer: Buffer.from(makeDng(4000, 3000, [gray, gray, gray, gray], 1, [1, 0, 0, 0, 0, 0.5, 0.5])),
  });
  await expect(stage(page)).toHaveAttribute('data-resolution', 'preview');
  await expect(fact(page, 'Randaufhellung')).toHaveText('aus dem DNG');
  await page.getByRole('button', { name: 'Neutral halten' }).hover();
  await page.mouse.down();

  const box = (await page.locator('.surface').boundingBox())!;
  const scale = Math.min(box.width / 4000, box.height / 3000);
  const points: [number, number][] = [
    [0.5, 0.5],
    [0.3, 0.15],
  ];
  const colors = await screenColors(page, points);
  points.forEach(([fx, fy], i) => {
    // Lage des Punkts relativ zur Bildmitte, in Bildpixeln.
    const dx = ((fx - 0.5) * box.width) / scale;
    const dy = ((fy - 0.5) * box.height) / scale;
    const gain = 1 + (dx * dx + dy * dy) / (2000 ** 2 + 1500 ** 2);
    expect(Math.abs(colors[i]![0]! - encodeSrgb(0.18 * gain) * 255)).toBeLessThanOrEqual(2);
  });
  await page.mouse.up();
});

test('Zoom lädt die volle Auflösung und lässt sich bedienen', async ({ page }) => {
  await page.goto('/');
  await openDng(page);
  await expect(stage(page)).toHaveAttribute('data-resolution', 'preview');
  const fitted = await zoom(page).innerText();

  await page.getByRole('button', { name: '100 %' }).click();
  await expect(zoom(page)).toHaveText('100 %');
  await expect(stage(page)).toHaveAttribute('data-resolution', 'full', { timeout: 60_000 });

  // Tastatur: 0 passt ein, 1 zeigt 100 %, Pfeile verschieben.
  const surface = page.locator('.surface');
  await surface.focus();
  await page.keyboard.press('0');
  await expect(zoom(page)).toHaveText(fitted);
  await page.keyboard.press('1');
  await expect(zoom(page)).toHaveText('100 %');
  // Bei 100 % liegt die Mitte auf der Grenze der vier Felder. Weit nach links
  // oben geschoben bleibt nur das erste Feld.
  for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowLeft');
  for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowUp');
  const [center] = await screenColors(page, [[0.5, 0.5]]);
  const [gray] = await expectedFilmColors();
  expect(Math.abs(center![0]! - gray![0]!)).toBeLessThanOrEqual(2);

  // Doppelklick passt wieder ein, das Rad vergrößert.
  await surface.dblclick();
  await expect(zoom(page)).toHaveText(fitted);
  await surface.hover();
  await page.mouse.wheel(0, -400);
  await expect(zoom(page)).not.toHaveText(fitted);
});

test.describe('am Handy', () => {
  test.use({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 3, hasTouch: true });

  test('Kneifen und Doppeltippen zoomen', async ({ page }) => {
    await page.goto('/');
    await openDng(page);
    await expect(stage(page)).toHaveAttribute('data-resolution', 'preview');
    const percent = async () => Number.parseInt(await zoom(page).innerText(), 10);
    const fitted = await percent();

    const box = (await page.locator('.surface').boundingBox())!;
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    const touch = await page.context().newCDPSession(page);
    const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', spread: number) =>
      touch.send('Input.dispatchTouchEvent', {
        type,
        touchPoints:
          type === 'touchEnd'
            ? []
            : [
                { x: cx - spread, y: cy, id: 1 },
                { x: cx + spread, y: cy, id: 2 },
              ],
      });
    await send('touchStart', 30);
    for (let spread = 40; spread <= 120; spread += 10) await send('touchMove', spread);
    await send('touchEnd', 0);
    await expect.poll(percent).toBeGreaterThan(fitted * 3);

    const tap = () => page.touchscreen.tap(cx, cy);
    await tap();
    await tap();
    await expect.poll(percent).toBe(fitted);
    await page.waitForTimeout(400);
    await tap();
    await tap();
    await expect(zoom(page)).toHaveText('100 %');

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

test('X-Trans-RAF: Zeiten für Vorschau und volle Auflösung', async ({ page }) => {
  test.skip(!raf, 'keine RAF in testdata/');
  await page.goto('/');
  await page.locator('input[type=file]').setInputFiles(`testdata/${raf}`);
  await expect(page.getByRole('img', { name: `Vorschaubild von ${raf}` })).toBeVisible();
  await page.screenshot({ path: 'test-results/laden.png' });
  await expect(stage(page)).toHaveAttribute('data-resolution', 'preview', { timeout: 60_000 });
  console.log(`Vorschau nach ${await fact(page, 'Vorschau nach').innerText()}`);

  await page.getByRole('button', { name: '100 %' }).click();
  await expect(stage(page)).toHaveAttribute('data-resolution', 'full', { timeout: 120_000 });
  const values = [];
  for (const term of [
    'Volle Auflösung nach',
    'davon Demosaicing',
    'davon Film und Grafik',
    'WASM-Speicher',
  ]) {
    values.push(`${term} ${await fact(page, term).innerText()}`);
  }
  console.log(values.join(' | '));
  await page.screenshot({ path: 'test-results/voll.png' });
});

test('Alle Testdateien, dazu schmale Breiten', async ({ page }) => {
  test.skip(files.length === 0, 'keine Dateien in testdata/');
  await page.goto('/');
  for (const [index, name] of files.entries()) {
    await page.locator('input[type=file]').setInputFiles(`testdata/${name}`);
    await expect(fact(page, 'Datei')).toHaveText(name, { timeout: 60_000 });
    await expect(stage(page)).toHaveAttribute('data-resolution', 'preview', { timeout: 60_000 });
    await page.screenshot({ path: `test-results/bild-${index}.png` });
  }
  for (const width of [375, 768]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(200);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `test-results/breite-${width}.png`, fullPage: true });
  }
});
