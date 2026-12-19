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
const filmButton = (page: Page) => page.locator('.picker-button');
/** Öffnet die Filmliste und wählt mit der Maus. */
async function chooseFilm(page: Page, name: string) {
  await filmButton(page).click();
  await page.locator('.picker-list label', { has: page.getByRole('radio', { name, exact: true }) }).click();
  await expect(page.locator('.picker-list')).toBeHidden();
}
const reset = (page: Page, label: string) =>
  page.getByRole('button', { name: `${label} zurücksetzen` });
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
  await slider(page, 'Kühl/Warm').fill('25');
  await expect.poll(async () => (await gray())[0]! - (await gray())[2]!).toBeGreaterThan(start[0]! - start[2]! + 8);
  await reset(page, 'Kühl/Warm').click();
  await expect.poll(async () => Math.abs((await gray())[0]! - start[0]!)).toBeLessThan(3);

  // Magenta heißt mehr Rot und Blau, weniger Grün.
  await slider(page, 'Grün/Magenta').fill('25');
  await expect.poll(async () => (await gray())[1]!).toBeLessThan(start[1]! - 5);
  await slider(page, 'Grün/Magenta').fill('0');

  // Doppelklick auf den Regler setzt zurück.
  await slider(page, 'Push/Pull').fill('2');
  await page.getByRole('slider', { name: 'Push/Pull' }).dblclick();
  await expect(slider(page, 'Push/Pull')).toHaveValue('0');

  await expect(slider(page, 'Halation')).toHaveValue('0');
  await chooseFilm(page, '500T ohne Lichtschutz');
  await expect(slider(page, 'Halation')).toHaveValue('100');
  await expect.poll(async () => {
    const [a] = await screenColors(page, [[0.65, 0.3]]);
    return Math.abs(a![0]! - start[0]!);
  }).toBeGreaterThan(10);
  await chooseFilm(page, 'Portra 400');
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
  await chooseFilm(page, 'Vision3 500T');
  await expect(exportButton(page).filter({ visible: true })).toBeDisabled();
  await expect(exportButton(page).filter({ visible: true })).toBeEnabled();
  await exportButton(page).filter({ visible: true }).click();
  // Noch während gerechnet wird, ändert sich ein Wert.
  await page.getByRole('button', { name: 'Druckfarbe', exact: true }).click();
  await slider(page, 'Kühl/Warm').fill('10');
  expect((await download).suggestedFilename()).toBe('synthetisch-500t.jpg');
});

test('X-Trans-RAF: Zeiten für Vorschau, Regler, volle Auflösung und Export', async ({ page }) => {
  test.skip(!raf, 'keine RAF in testdata/');
  await page.goto('/?messen');
  await page.locator('input[type=file]').setInputFiles(`testdata/${raf}`);
  await expect(page.getByRole('img', { name: `Vorschaubild von ${raf}` })).toBeVisible();
  await expect(stage(page)).toHaveAttribute('data-resolution', 'preview', { timeout: 60_000 });
  console.log(`Vorschau nach ${await value(page, 'Vorschau nach')}`);

  for (const [name, next] of [
    ['Belichtung', '0.7'],
    ['Kühl/Warm', '10'],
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
    // Das vorige ist nicht exportiert, also kommt die Rückfrage.
    if (index > 0) await page.getByRole('button', { name: 'Verwerfen und neu öffnen' }).click();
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

test('Filmliste mit Beschreibungen, auch per Tastatur', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/');
  await openDng(page, 1600, 1200);
  await expect(stage(page)).toHaveAttribute('data-resolution', 'preview');
  await filmButton(page).click();
  const radios = page.locator('.picker-list input[type=radio]');
  await expect(radios).toHaveCount(25);
  // Jede Beschreibung passt auch bei 320 px in eine Zeile.
  const cut = await page
    .locator('.picker-list .description')
    .evaluateAll((items) => items.filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.textContent));
  expect(cut).toEqual([]);
  await page.screenshot({ path: 'test-results/filmliste-320.png' });

  // Pfeiltaste wählt und lässt die Liste offen, Enter schließt sie.
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.picker-list')).toBeVisible();
  await expect(filmButton(page)).toContainText('Portra 160');
  await page.keyboard.press('Enter');
  await expect(page.locator('.picker-list')).toBeHidden();
});

for (const [width, height] of [
  [375, 667],
  [1280, 720],
  [844, 390],
] as const) {
  test(`Filmliste ist bei ${width} × ${height} bis zum letzten Film erreichbar`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await openDng(page, 1600, 1200);
    await expect(stage(page)).toHaveAttribute('data-resolution', 'preview');
    await filmButton(page).click();
    await expect(page.locator('.picker-list')).toBeVisible();
    // Nach dem Einblenden steht die Liste ganz im Bild.
    await page.waitForTimeout(300);
    const box = (await page.locator('.picker-list').boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(height + 1);
    await page.keyboard.press('Escape');
    await chooseFilm(page, 'Kodachrome 64');
    await expect(filmButton(page)).toContainText('Kodachrome 64');
  });
}

test('Diafilm: ohne Abzug, Druckfarbe gesperrt', async ({ page }) => {
  await page.goto('/');
  await openDng(page, 1600, 1200);
  await expect(stage(page)).toHaveAttribute('data-resolution', 'preview');
  const [before] = await screenColors(page, [[0.65, 0.3]]);
  await chooseFilm(page, 'Velvia 100');
  await expect(page.getByText('Diafilm wird ohne Abzug gescannt.')).toBeVisible();
  await expect(page.getByRole('slider', { name: 'Kühl/Warm' })).toBeDisabled();
  await expect
    .poll(async () => {
      const [now] = await screenColors(page, [[0.65, 0.3]]);
      return Math.abs(now![0]! - before![0]!) + Math.abs(now![2]! - before![2]!);
    })
    .toBeGreaterThan(8);
});

test('Portra 800 nimmt für plus 1 und 2 die Push-Profile', async ({ page }) => {
  await page.goto('/');
  await openDng(page, 1600, 1200);
  await chooseFilm(page, 'Portra 800');
  await expect(stage(page)).toHaveAttribute('data-resolution', 'preview');
  const profile = page.waitForRequest(/portra_800_push2\.json$/);
  await slider(page, 'Push/Pull').fill('2');
  await profile;
  await expect(exportButton(page).filter({ visible: true })).toBeEnabled();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('Kontaktbogen zeigt alle Filme und wählt per Antippen', async ({ page }) => {
  await page.goto('/');
  await openDng(page, 1600, 1200);
  await expect(stage(page)).toHaveAttribute('data-resolution', 'preview');
  await page.getByRole('button', { name: 'Kontaktbogen' }).click();
  const sheet = page.locator('dialog.sheet');
  await expect(sheet.locator('li')).toHaveCount(25);
  await expect(sheet.locator('canvas')).toHaveCount(25, { timeout: 60_000 });
  await page.screenshot({ path: 'test-results/bogen-bayer.png' });
  await sheet.getByRole('button', { name: 'Ektar 100' }).click();
  await expect(sheet).toBeHidden();
  await expect(filmButton(page)).toContainText('Ektar 100');
  await expect(stage(page)).toHaveAttribute('data-resolution', 'preview');
});

test.describe('Handy quer', () => {
  test.use({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 3, hasTouch: true });

  test('Foto links über die volle Höhe, Regler rechts, nichts scrollt die Seite', async ({ page }) => {
    await page.goto('/');
    await openDng(page, 1600, 1200);
    await expect(stage(page)).toHaveAttribute('data-resolution', 'preview');
    const photo = (await page.locator('.stage').boundingBox())!;
    const panel = (await page.locator('aside').boundingBox())!;
    expect(photo.height).toBeGreaterThan(370);
    expect(panel.x).toBeGreaterThanOrEqual(photo.x + photo.width - 1);
    const overflow = await page.evaluate(() => [
      document.documentElement.scrollWidth - window.innerWidth,
      document.documentElement.scrollHeight - window.innerHeight,
    ]);
    expect(overflow[0]).toBeLessThanOrEqual(0);
    expect(overflow[1]).toBeLessThanOrEqual(0);
    // Nichts in der Kopfzeile ragt aus der Spalte.
    const head = (await page.locator('header').boundingBox())!;
    for (const button of await page.locator('header button:visible').all()) {
      const box = (await button.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(head.x);
      expect(box.x + box.width).toBeLessThanOrEqual(head.x + head.width);
    }
    await page.screenshot({ path: 'test-results/quer.png' });
  });
});

test('Läuft nach dem ersten Besuch ohne Netz', async ({ page, context }) => {
  await page.goto('/');
  // Warten, bis der Service Worker alles gespeichert hat und die Seite steuert.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('button', { name: 'RAW-Datei öffnen' })).toBeVisible();
  await openDng(page, 1600, 1200);
  await expect(stage(page)).toHaveAttribute('data-resolution', 'preview');
  await chooseFilm(page, 'Kodachrome 64');
  await expect(exportButton(page).filter({ visible: true })).toBeEnabled();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await context.setOffline(false);
});

test('Belichtung macht heller, der Expertenmodus wirkt und lässt sich zurücksetzen', async ({ page }) => {
  await page.goto('/');
  await openDng(page, 800, 600);
  await expect(stage(page)).toHaveAttribute('data-resolution', /preview|full/, { timeout: 60_000 });
  const gray = async () => (await screenColors(page, [FIELDS[0]!]))[0]![1]!;
  const start = await gray();

  await slider(page, 'Belichtung').fill('1');
  await expect.poll(gray).toBeGreaterThan(start + 10);
  await reset(page, 'Belichtung').click();
  await expect.poll(async () => Math.abs((await gray()) - start)).toBeLessThan(3);

  await page.getByText('Expertenmodus').click();
  await slider(page, 'Druckbelichtung').fill('1');
  await expect.poll(gray).toBeLessThan(start - 10);
  await reset(page, 'Druckbelichtung').click();
  await expect.poll(async () => Math.abs((await gray()) - start)).toBeLessThan(3);

  await page.getByLabel('Papier').selectOption({ label: 'Ektacolor Edge' });
  await expect(page.getByText('Abzug auf Ektacolor Edge.')).toBeVisible();
  await expect(page.locator('.expert .tag', { hasText: 'geändert' })).toBeVisible();

  await chooseFilm(page, 'Velvia 100');
  await expect(page.getByLabel('Papier')).toBeDisabled();
  await expect(slider(page, 'Druckbelichtung')).toBeDisabled();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('Schwarz-Weiß ist neutral, hat Gradation statt Druckfarbe und erklärt seine Regler', async ({ page }) => {
  await page.goto('/');
  await openDng(page, 800, 600);
  await expect(stage(page)).toHaveAttribute('data-resolution', /preview|full/, { timeout: 60_000 });
  await chooseFilm(page, 'Tri-X 400');
  await expect(page.getByText('Abzug auf Printfilm 2302.')).toBeVisible();
  await expect
    .poll(async () => Math.max(...(await screenColors(page, FIELDS)).map((c) => Math.max(...c) - Math.min(...c))))
    .toBeLessThan(2);
  await expect(slider(page, 'Gradation')).toBeVisible();
  await expect(slider(page, 'Kühl/Warm')).toHaveCount(0);

  const korn = page.getByRole('button', { name: 'Korn', exact: true }).and(page.locator('.help'));
  await expect(page.getByText('Größe der Silberkristalle')).toHaveCount(0);
  await korn.click();
  await expect(korn).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByText('Größe der Silberkristalle')).toBeVisible();
  await korn.click();
  await expect(page.getByText('Größe der Silberkristalle')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

const ready = (page: Page) =>
  expect(stage(page)).toHaveAttribute('data-resolution', /preview|full/, { timeout: 60_000 });

/** Breite und Höhe des exportierten JPEGs. */
async function exportedSize(page: Page): Promise<[number, number]> {
  const download = page.waitForEvent('download', { timeout: 120_000 });
  await exportButton(page).filter({ visible: true }).click();
  const bytes = readFileSync(await (await download).path());
  for (let i = 2; i < bytes.length; ) {
    const marker = bytes.readUInt16BE(i);
    if (marker >= 0xffc0 && marker <= 0xffc3) return [bytes.readUInt16BE(i + 7), bytes.readUInt16BE(i + 5)];
    i += 2 + bytes.readUInt16BE(i + 2);
  }
  throw new Error('keine Größe im JPEG');
}

test('Bearbeiten: Ausschnitt, Drehung und Rückgängig wirken auch im Export', async ({ page }) => {
  await page.goto('/');
  await openDng(page, 800, 600);
  await ready(page);
  await page.getByRole('button', { name: 'Bearbeiten' }).click();
  await page.getByRole('button', { name: 'Zuschneiden', exact: true }).click();
  await expect(page.locator('.crop')).toBeVisible();
  // Kein Text ragt aus seinem Knopf, auch nicht auf schmalen Schirmen.
  const spilling = () =>
    page.locator('.edit button:not(.handle)').evaluateAll((items) =>
      items.filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent),
    );
  const size = page.viewportSize()!;
  for (const width of [320, 375, size.width]) {
    await page.setViewportSize({ width, height: size.height });
    expect(await spilling()).toEqual([]);
  }
  await page.getByRole('combobox', { name: 'Seitenverhältnis' }).selectOption('1:1');

  // Anfasser mit der Tastatur: rechte Kante nach innen.
  const handle = page.getByRole('button', { name: 'Ecke rechts unten' });
  const before = (await handle.boundingBox())!;
  await handle.press('ArrowLeft');
  await handle.press('ArrowLeft');
  await expect.poll(async () => (await handle.boundingBox())!.x).toBeLessThan(before.x - 2);
  await page.getByRole('button', { name: '90° rechts' }).click();
  await page.getByRole('button', { name: 'Zuschnitt fertig' }).click();
  await page.getByRole('button', { name: 'Drehen und Perspektive' }).click();
  // Beim Drehen bleibt der Rahmen an seinem Platz, nur das Foto bewegt sich.
  const grid = () => page.locator('.crop.align .grid').getAttribute('d');
  const resolution = await stage(page).getAttribute('data-resolution');
  const still = await grid();
  await slider(page, 'Gerade drehen').fill('5');
  const corner = (d: string | null) => (d ?? '').split('M')[1]!.split(/[ L]/).map(Number);
  await expect
    .poll(async () => Math.abs(corner(await grid())[0]! - corner(still)[0]!))
    .toBeLessThan(3);
  expect(resolution).not.toBe('none');
  await page.getByRole('button', { name: 'Ausrichten fertig' }).click();

  const [width, height] = await exportedSize(page);
  expect(Math.abs(width - height)).toBeLessThanOrEqual(1);
  expect(width).toBeLessThan(600);

  // Alles zurück: wieder das ganze Bild.
  await page.getByRole('button', { name: 'Ausschnitt zurücksetzen' }).click();
  await expect.poll(async () => (await exportedSize(page)).join('x'), { timeout: 120_000 }).toBe('800x600');
  await page.getByRole('button', { name: 'Rückgängig' }).click();
  await expect(page.getByRole('button', { name: 'Ausschnitt zurücksetzen' })).toBeEnabled();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('Belichtungsmesser trifft das Ziel, auch ohne Film', async ({ page }) => {
  await page.goto('/');
  await openDng(page, 800, 600);
  await ready(page);
  await page.getByRole('button', { name: 'Bearbeiten' }).click();
  const lightness = async () => {
    const [r, g, b] = (await screenColors(page, [FIELDS[0]!]))[0]!.map((v) => {
      const c = v / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    const y = 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    return y > 0.008856 ? 116 * Math.cbrt(y) - 16 : 903.3 * y;
  };
  await page.getByRole('button', { name: 'Belichtungsmesser' }).click();
  await expect(page.getByRole('button', { name: 'Mittel' })).toBeDisabled();
  const box = (await page.locator('.surface').boundingBox())!;
  await page.mouse.click(box.x + box.width * FIELDS[0]![0], box.y + box.height * FIELDS[0]![1]);
  await expect(page.locator('.mark')).toBeVisible();

  await page.getByRole('button', { name: 'Mittel' }).click();
  await expect(page.getByText(/Helligkeit \d+ von 100|Regler reicht nicht/)).toBeVisible();
  await expect.poll(async () => Math.abs((await lightness()) - 50)).toBeLessThan(5);

  await page.getByRole('switch', { name: /Film/ }).uncheck();
  await page.getByRole('button', { name: 'Mittel' }).click();
  await expect.poll(async () => Math.abs((await lightness()) - 50)).toBeLessThan(5);
  await page.getByRole('button', { name: 'Film', exact: true }).click();
  await expect(page.getByText('Der Film ist ausgeschaltet.')).toBeVisible();
  await page.getByRole('button', { name: 'Film einschalten' }).click();
  await expect(filmButton(page)).toBeVisible();
  // Ohne offenen Belichtungsmesser keine Marke.
  await page.getByRole('button', { name: 'Bearbeiten' }).click();
  await expect(page.locator('.mark')).toHaveCount(0);
  await page.getByRole('button', { name: 'Belichtungsmesser' }).click();
  await page.mouse.click(box.x + box.width / 3, box.y + box.height / 3);
  await page.getByRole('button', { name: 'Belichtungsmesser' }).click();
  await expect(page.locator('.mark')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('Am Handy bleibt beim Scrollen ein Streifen der Bildmitte stehen', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/');
  await openDng(page, 800, 600);
  await ready(page);
  await page.getByRole('button', { name: 'Kontaktbogen' }).click();
  const canvas = page.locator('dialog.sheet canvas').first();
  await canvas.waitFor({ timeout: 60_000 });
  const thumb = (await canvas.boundingBox())!;
  // Das ganze Foto, nicht nur ein Streifen.
  expect(thumb.width / thumb.height).toBeCloseTo(4 / 3, 1);
  expect(thumb.height).toBeGreaterThan(80);
  await page.keyboard.press('Escape');

  await page.getByText('Über Dunkelkammer').click();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(page.locator('.stage')).toHaveAttribute('data-scrolled', 'true');
  // Der Inhalt wird erst beim Scroll-Ereignis nachgeschoben, deshalb wird gewartet.
  const view = () =>
    page.evaluate(() => {
      const stage = document.querySelector('.stage')!.getBoundingClientRect();
      const surface = document.querySelector('.surface')!.getBoundingClientRect();
      return { visible: stage.bottom, middle: (surface.top + surface.bottom) / 2 };
    });
  await expect.poll(async () => Math.abs((await view()).middle - (await view()).visible / 2)).toBeLessThan(6);
  expect((await view()).visible).toBeGreaterThan(40);
  expect((await view()).visible).toBeLessThan(70);
  await page.screenshot({ path: 'test-results/streifen.png' });

  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.locator('.stage')).not.toHaveAttribute('data-scrolled', 'true');
});

test('Bearbeiten: Licht, Farbe und Details ändern das Bild und lassen sich zurücksetzen', async ({ page }) => {
  await page.goto('/');
  await openDng(page, 800, 600);
  await ready(page);
  await page.getByRole('button', { name: 'Bearbeiten' }).click();
  const field = async (n: number) => (await screenColors(page, [FIELDS[n]!]))[0]!;
  const spread = (c: number[]) => Math.max(...c) - Math.min(...c);

  // Gruppen sind zu, bis man sie öffnet.
  await expect(slider(page, 'Sättigung')).toHaveCount(0);
  const red = await field(1);
  await page.getByRole('button', { name: 'Farbe', exact: true }).click();
  await slider(page, 'Sättigung').fill('-100');
  await expect.poll(async () => spread(await field(1))).toBeLessThan(spread(red) / 4);
  await reset(page, 'Sättigung').click();
  await expect.poll(async () => Math.abs(spread(await field(1)) - spread(red))).toBeLessThan(4);

  // Wärme macht das Grau rötlicher als bläulich.
  await slider(page, 'Temperatur').fill('80');
  await expect.poll(async () => (await field(0))[0]! - (await field(0))[2]!).toBeGreaterThan(8);
  await reset(page, 'Temperatur').click();

  // Licht: Kontrast lässt Mittelgrau stehen und hellt, was darüber liegt, auf.
  await page.getByRole('button', { name: 'Licht', exact: true }).click();
  await expect(slider(page, 'Sättigung')).toHaveCount(0);
  const middle = (await field(0))[1]!;
  const green = (await field(2))[1]!;
  await slider(page, 'Kontrast').fill('100');
  await expect.poll(async () => (await field(2))[1]!).toBeGreaterThan(green + 5);
  expect(Math.abs((await field(0))[1]! - middle)).toBeLessThan(4);

  // Details sind erreichbar.
  await page.getByRole('button', { name: 'Details', exact: true }).click();
  await slider(page, 'Schärfe').fill('50');
  await expect(slider(page, 'Schärfe')).toHaveValue('50');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('Manifest für den Home-Bildschirm', async ({ page }) => {
  await page.goto('/');
  const manifest = await page.evaluate(async () => {
    const link = document.querySelector<HTMLLinkElement>('link[rel=manifest]')!;
    return (await fetch(link.href)).json();
  });
  expect(manifest.display).toBe('standalone');
  expect(manifest.icons.map((i: { sizes: string }) => i.sizes)).toContain('512x512');
  const icon = await page.request.get('/apple-touch-icon.png');
  expect(icon.ok()).toBe(true);
});
