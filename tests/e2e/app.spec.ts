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
const value = async (page: Page, term: string) => (await fact(page, term).textContent()) ?? '';
/** Die Messwerte liegen zugeklappt, für toHaveText genügt textContent. */
const slider = (page: Page, name: string) => page.getByRole('spinbutton', { name: `${name}, Wert` });
const film = (page: Page, name: string) => page.getByRole('radio', { name, exact: true });
/** Exportknopf oben rechts (schmal) oder unten in der Spalte (breit). */
const exportButton = (page: Page) =>
  page.getByRole('button', { name: /Foto exportieren|Wird exportiert|Foto sichern/ });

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
      return points.map(([x, y]) => {
        const size = 9;
        const block = context.getImageData(
          x * bitmap.width - size / 2,
          y * bitmap.height - size / 2,
          size,
          size,
        ).data;
        return [0, 1, 2].map((c) => {
          let sum = 0;
          for (let i = c; i < block.length; i += 4) sum += block[i]!;
          return sum / (size * size);
        });
      });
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
      color.forEach((value, c) => expect(Math.abs(value - expected[i]![c]!)).toBeLessThanOrEqual(3)),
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
  await expect(fact(page, 'Randaufhellung')).toHaveText('aus dem DNG', { useInnerText: false });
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
    expect(Math.abs(colors[i]![0]! - encodeSrgb(0.18 * gain) * 255)).toBeLessThanOrEqual(3);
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
  expect(Math.abs(center![0]! - gray![0]!)).toBeLessThanOrEqual(3);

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

test('Regler und Filme ändern das Bild und lassen sich zurücksetzen', async ({ page }) => {
  await page.goto('/');
  await openDng(page);
  await expect(stage(page)).toHaveAttribute('data-resolution', 'preview');
  const gray = async () => (await screenColors(page, [[0.35, 0.3]]))[0]!;
  const start = await gray();

  // Wärmer: mehr Rot als Blau im Grau.
  await slider(page, 'Kühl bis warm').fill('25');
  await expect.poll(async () => (await gray())[0]! - (await gray())[2]!).toBeGreaterThan(start[0]! - start[2]! + 8);
  await page.getByRole('button', { name: 'Standard' }).filter({ visible: true }).click();
  await expect.poll(async () => Math.abs((await gray())[0]! - start[0]!)).toBeLessThan(3);

  // Magenta heißt mehr Rot und Blau, weniger Grün.
  await slider(page, 'Grün bis magenta').fill('25');
  await expect.poll(async () => (await gray())[1]!).toBeLessThan(start[1]! - 5);
  await slider(page, 'Grün bis magenta').fill('0');

  // Doppelklick auf den Regler setzt zurück.
  await slider(page, 'Push/Pull').fill('2');
  await page.getByRole('slider', { name: 'Push/Pull' }).dblclick();
  await expect(slider(page, 'Push/Pull')).toHaveValue('0');

  await expect(slider(page, 'Halation')).toHaveValue('0');
  await film(page, '500T ohne Lichtschutz').check();
  await expect(slider(page, 'Halation')).toHaveValue('100');
  await expect.poll(async () => {
    const [a] = await screenColors(page, [[0.65, 0.3]]);
    return Math.abs(a![0]! - start[0]!);
  }).toBeGreaterThan(10);
  await film(page, 'Portra 400').check();
  await expect.poll(async () => Math.abs((await gray())[0]! - start[0]!)).toBeLessThan(3);
});

test('Export liefert ein JPEG in voller Auflösung', async ({ page }) => {
  await page.goto('/');
  await openDng(page);
  await expect(stage(page)).toHaveAttribute('data-resolution', 'preview');
  const download = page.waitForEvent('download', { timeout: 90_000 });
  await exportButton(page).filter({ visible: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('synthetisch-portra400.jpg');
  const bytes = readFileSync((await file.path())!);
  const image = await page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(await (await fetch(data)).blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d')!;
    context.drawImage(bitmap, 0, 0);
    const pixel = [...context.getImageData(1000, 750, 1, 1).data].slice(0, 3);
    return { width: bitmap.width, height: bitmap.height, pixel };
  }, `data:image/jpeg;base64,${bytes.toString('base64')}`);
  expect([image.width, image.height]).toEqual([4000, 3000]);
  const [gray] = await expectedFilmColors();
  // Ein Pixel samt Korn und JPEG.
  image.pixel.forEach((v, c) => expect(Math.abs(v - gray![c]!)).toBeLessThan(20));
});

test('Export direkt nach dem Filmwechsel kommt trotzdem an', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await openDng(page, 1600, 1200);
  await expect(stage(page)).toHaveAttribute('data-resolution', 'preview');
  // Die Filmdaten kommen erst später, der Export darf dabei nicht verloren gehen.
  await page.route('**/data/film/kodak_vision3_500t*', async (route) => {
    await new Promise((done) => setTimeout(done, 1500));
    await route.continue();
  });
  const download = page.waitForEvent('download', { timeout: 90_000 });
  await film(page, 'Vision3 500T').check();
  await expect(exportButton(page).filter({ visible: true })).toBeDisabled();
  await expect(exportButton(page).filter({ visible: true })).toBeEnabled();
  await exportButton(page).filter({ visible: true }).click();
  // Noch während gerechnet wird, ändert sich ein Wert.
  await page.getByRole('button', { name: 'Druckfarbe' }).click();
  await slider(page, 'Kühl bis warm').fill('10');
  expect((await download).suggestedFilename()).toBe('synthetisch-500t.jpg');
});

test('X-Trans-RAF: Zeiten für Vorschau, Regler, volle Auflösung und Export', async ({ page }) => {
  test.skip(!raf, 'keine RAF in testdata/');
  await page.goto('/');
  await page.locator('input[type=file]').setInputFiles(`testdata/${raf}`);
  await expect(page.getByRole('img', { name: `Vorschaubild von ${raf}` })).toBeVisible();
  await expect(stage(page)).toHaveAttribute('data-resolution', 'preview', { timeout: 60_000 });
  console.log(`Vorschau nach ${await value(page, 'Vorschau nach')}`);

  for (const [name, next] of [
    ['Belichtung', '0.7'],
    ['Kühl bis warm', '10'],
    ['Korn', '200'],
    ['Halation', '60'],
  ] as const) {
    const slide = async () =>
      (await fact(page, 'Regler bis Bild').count()) ? value(page, 'Regler bis Bild') : '';
    const before = await slide();
    await slider(page, name).fill(next);
    await expect.poll(slide).not.toBe(before);
    console.log(`${name}: ${await value(page, 'Regler bis Bild')}`);
  }

  const download = page.waitForEvent('download', { timeout: 200_000 });
  await exportButton(page).filter({ visible: true }).click();
  await download;
  const values = [];
  for (const term of [
    'Volle Auflösung nach',
    'davon Demosaicing',
    'Film in voller Auflösung',
    'Export',
    'WASM-Speicher',
  ]) {
    values.push(`${term} ${await value(page, term)}`);
  }
  console.log(values.join(' | '));
  await page.screenshot({ path: 'test-results/nach-export.png' });
});

test('Alle Testdateien, dazu schmale Breiten', async ({ page }) => {
  test.skip(files.length === 0, 'keine Dateien in testdata/');
  await page.goto('/');
  for (const [index, name] of files.entries()) {
    await page.locator('input[type=file]').setInputFiles(`testdata/${name}`);
    await expect(fact(page, 'Datei')).toHaveText(name, { timeout: 60_000, useInnerText: false });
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
