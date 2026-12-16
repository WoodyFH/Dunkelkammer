/** Mehrere Fotos: gemeinsame Einstellungen, Rückfrage und Sammelexport. */
import { expect, test, type Page } from '@playwright/test';
import { makeDng } from '../helpers/makeDng.ts';

type Triple = [number, number, number];
const patches: [Triple, Triple, Triple, Triple] = [
  [0.18, 0.18, 0.18],
  [0.6, 0.1, 0.1],
  [0.1, 0.5, 0.15],
  [0.7, 0.7, 0.7],
];

const dng = (name: string, width = 800, height = 600) => ({
  name,
  mimeType: 'image/x-adobe-dng',
  buffer: Buffer.from(makeDng(width, height, patches)),
});

const ready = (page: Page) =>
  expect(page.locator('.stage')).toHaveAttribute('data-resolution', /preview|full/, {
    timeout: 60_000,
  });
const slider = (page: Page, name: string) => page.getByRole('spinbutton', { name: `${name}, Wert` });
const frame = (page: Page, n: number) => page.getByRole('button', { name: new RegExp(`^Foto ${n}:`) });
const film = (page: Page) => page.locator('.picker-button');

async function chooseFilm(page: Page, name: string) {
  await film(page).click();
  await page.locator('.picker-list label', { has: page.getByRole('radio', { name, exact: true }) }).click();
}

test('Die Rolle teilt Film und Regler, Belichtung gehört zum Bild', async ({ page }) => {
  await page.goto('/');
  await page.locator('input[type=file]').setInputFiles([dng('a.dng'), dng('b.dng'), dng('c.dng', 600, 800)]);
  await ready(page);
  await expect(page.locator('.roll li')).toHaveCount(3);

  await chooseFilm(page, 'Ektar 100');
  await slider(page, 'Belichtung').fill('1');
  await frame(page, 2).click();
  await ready(page);
  await expect(film(page)).toContainText('Ektar 100');
  await expect(slider(page, 'Belichtung')).toHaveValue('0');

  // Eigene Einstellungen: Dieses Bild weicht ab, die anderen bleiben.
  await page.getByRole('switch', { name: /Eigene Einstellungen/ }).check();
  await chooseFilm(page, 'Gold 200');
  await frame(page, 1).click();
  await ready(page);
  await expect(film(page)).toContainText('Ektar 100');
  await expect(slider(page, 'Belichtung')).toHaveValue('1');

  // Alle nacheinander exportieren.
  const names: string[] = [];
  page.on('download', (download) => names.push(download.suggestedFilename()));
  await page.getByRole('button', { name: 'Alle exportieren' }).click();
  await expect.poll(() => names.length, { timeout: 180_000 }).toBe(3);
  expect(names.sort()).toEqual(['a-ektar100.jpg', 'b-gold200.jpg', 'c-ektar100.jpg']);
  await expect(page.getByRole('button', { name: 'Alle exportiert' })).toBeDisabled();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('Vor dem Verwerfen wird gefragt', async ({ page }) => {
  await page.goto('/');
  const input = page.locator('input[type=file]');
  await input.setInputFiles(dng('erstes.dng'));
  await ready(page);
  const dialog = page.getByRole('dialog', { name: 'Noch nicht gespeichert' });
  // Nach dem Export wird ohne Rückfrage ersetzt.
  const download = page.waitForEvent('download', { timeout: 120_000 });
  await page.getByRole('button', { name: 'Foto exportieren' }).filter({ visible: true }).click();
  await download;
  await input.setInputFiles(dng('zweites.dng'));
  await ready(page);
  await expect(dialog).toBeHidden();
  await expect(page.locator('.roll')).toHaveCount(0);

  // Noch nicht exportiert: Rückfrage.
  await chooseFilm(page, 'Ektar 100');
  await input.setInputFiles(dng('drittes.dng'));
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('.roll')).toHaveCount(0);

  await input.setInputFiles(dng('drittes.dng'));
  await dialog.getByRole('button', { name: 'Behalten und dazulegen' }).click();
  await expect(page.locator('.roll li')).toHaveCount(2);

  await page.getByRole('button', { name: 'Foto aus der Rolle nehmen' }).click();
  await dialog.getByRole('button', { name: 'Trotzdem entfernen' }).click();
  await expect(page.locator('.roll')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('Um das Foto liegt kein Rahmen', async ({ page }) => {
  await page.goto('/');
  // Ungerade Maße legen die Bildkante zwischen die Bildschirmpixel.
  await page.locator('input[type=file]').setInputFiles(dng('rand.dng', 4000, 2990));
  await ready(page);
  await page.waitForTimeout(500);
  const shot = await page.locator('.surface').screenshot();
  const worst = await page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(await (await fetch(data)).blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d')!;
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const at = (x: number, y: number) => Array.from(pixels.subarray((y * canvas.width + x) * 4, (y * canvas.width + x) * 4 + 3));
    const background = at(0, 0).join();
    let difference = 0;
    for (const x of [0.25, 0.75].map((f) => Math.round(canvas.width * f))) {
      let top = 0;
      let bottom = canvas.height - 1;
      while (at(x, top).join() === background) top++;
      while (at(x, bottom).join() === background) bottom--;
      for (const [edge, inward] of [[top, 1], [bottom, -1]] as const) {
        const outer = at(x, edge);
        const inner = at(x, edge + 3 * inward);
        difference = Math.max(difference, ...outer.map((v, i) => Math.abs(v - inner[i]!)));
      }
    }
    return difference;
  }, `data:image/png;base64,${shot.toString('base64')}`);
  expect(worst).toBeLessThan(25);
});
