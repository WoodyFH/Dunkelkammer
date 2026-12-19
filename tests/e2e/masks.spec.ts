/** Masken: Pinsel, Radial und Lasso wirken auf Film und Abzug und lassen sich verwalten. */
import { expect, test, type Page } from '@playwright/test';
import { makeDng } from '../helpers/makeDng.ts';

type Triple = [number, number, number];
const patches: [Triple, Triple, Triple, Triple] = [
  [0.18, 0.18, 0.18],
  [0.5, 0.1, 0.05],
  [0.08, 0.4, 0.1],
  [0.3, 0.3, 0.3],
];

const ready = (page: Page) =>
  expect(page.locator('.stage')).toHaveAttribute('data-resolution', /preview|full/, {
    timeout: 60_000,
  });
const slider = (page: Page, name: string) => page.getByRole('spinbutton', { name: `${name}, Wert` });

/** Farbe des Bildschirms an einem Ort der Zeichenfläche (Anteile von Breite und Höhe). */
async function screenColor(page: Page, [x, y]: [number, number]) {
  const shot = await page.locator('.surface').screenshot();
  return page.evaluate(
    async ({ data, x, y }) => {
      const bitmap = await createImageBitmap(await (await fetch(data)).blob());
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d')!;
      context.drawImage(bitmap, 0, 0);
      const size = 9;
      const block = context.getImageData(x * bitmap.width - size / 2, y * bitmap.height - size / 2, size, size).data;
      return [0, 1, 2].map((c) => {
        let sum = 0;
        for (let i = c; i < block.length; i += 4) sum += block[i]!;
        return sum / (size * size);
      });
    },
    { data: `data:image/png;base64,${shot.toString('base64')}`, x, y },
  );
}

const luma = (c: number[]) => 0.3 * c[0]! + 0.59 * c[1]! + 0.11 * c[2]!;

/** Nur das Foto, ohne die gefärbte Maske, die Anfasser oder die Linien darüber. */
async function photoLuma(page: Page, point: [number, number]) {
  await page.getByRole('button', { name: 'Maske einfärben' }).click();
  await page.locator('.crop.masks').evaluate((e) => ((e as HTMLElement).style.visibility = 'hidden'));
  const value = luma(await screenColor(page, point));
  await page.locator('.crop.masks').evaluate((e) => ((e as HTMLElement).style.visibility = ''));
  await page.getByRole('button', { name: 'Maske einfärben' }).click();
  return value;
}

/** Ein Ort der Zeichenfläche in Bildschirmpixeln. */
async function at(page: Page, [x, y]: [number, number]) {
  const box = (await page.locator('.surface').boundingBox())!;
  return { x: box.x + box.width * x, y: box.y + box.height * y };
}

test('Masken: Lasso, Pinsel und Radial ändern Film und Abzug und lassen sich verwalten', async ({ page }) => {
  await page.goto('/');
  await page.locator('input[type=file]').setInputFiles({
    name: 'synthetisch.dng',
    mimeType: 'image/x-adobe-dng',
    buffer: Buffer.from(makeDng(800, 600, patches)),
  });
  await ready(page);
  await page.getByRole('button', { name: 'Bearbeiten' }).click();
  // Zu, bis man sie öffnet.
  await expect(page.getByRole('button', { name: 'Lasso mit Ecken' })).toHaveCount(0);

  const grey: [number, number] = [0.35, 0.3];
  const other: [number, number] = [0.65, 0.7];
  const before = await screenColor(page, grey);
  const beforeOther = await screenColor(page, other);

  await page.getByRole('button', { name: 'Masken', exact: true }).click();
  await expect(page.getByText('Noch keine Maske.')).toBeVisible();

  // Lasso mit Ecken um das graue Feld. Ein Tipp auf den ersten Punkt schließt es.
  await page.getByRole('button', { name: 'Lasso mit Ecken' }).click();
  for (const corner of [[0.2, 0.15], [0.48, 0.15], [0.48, 0.45], [0.2, 0.45]] as [number, number][]) {
    const { x, y } = await at(page, corner);
    await page.mouse.click(x, y);
  }
  await page.getByRole('button', { name: 'Lasso schließen' }).click();
  await expect(page.locator('.mask-ring')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Lasso schließen' })).toHaveCount(0);

  // Eine neue Maske ändert nichts, bis ein Regler bewegt wird.
  await expect(page.getByText('Die Maske wirkt, sobald du einen der Regler bewegst.')).toBeVisible();
  expect(Math.abs(luma(before) - (await photoLuma(page, grey)))).toBeLessThan(3);
  await slider(page, 'Belichtung Abzug').fill('0.7');
  await expect.poll(async () => luma(before) - (await photoLuma(page, grey))).toBeGreaterThan(8);
  // Außerhalb bleibt das Bild stehen.
  expect(Math.abs(luma(beforeOther) - (await photoLuma(page, other)))).toBeLessThan(3);

  // Film: plus 2 Blenden wirkt hell, wenn der Abzug zurückgenommen ist.
  await slider(page, 'Belichtung Abzug').fill('0');
  await slider(page, 'Belichtung Film').fill('1.5');
  await expect.poll(async () => (await photoLuma(page, grey)) - luma(before)).toBeGreaterThan(8);

  // Druckfilter: wärmer macht Rot stärker als Blau.
  await slider(page, 'Belichtung Film').fill('0');
  await slider(page, 'Kühl/Warm').fill('50');
  await expect
    .poll(async () => {
      const c = await screenColor(page, grey);
      return c[0]! - c[2]! - (before[0]! - before[2]!);
    })
    .toBeGreaterThan(6);
  await slider(page, 'Kühl/Warm').fill('0');

  // Umkehren: jetzt wirkt die Maske außerhalb, nicht mehr im Feld.
  await slider(page, 'Belichtung Abzug').fill('1');
  await page.getByRole('button', { name: 'Umkehren' }).click();
  await expect.poll(async () => Math.abs(luma(before) - (await photoLuma(page, grey)))).toBeLessThan(4);
  await expect.poll(async () => luma(beforeOther) - (await photoLuma(page, other))).toBeGreaterThan(8);
  await page.getByRole('button', { name: 'Umkehren' }).click();

  // Ausblenden nimmt die Wirkung weg, Einblenden bringt sie zurück.
  await page.getByRole('button', { name: 'Lasso 1 ausblenden' }).click();
  await expect.poll(async () => Math.abs(luma(before) - (await photoLuma(page, grey)))).toBeLessThan(4);
  await page.getByRole('button', { name: 'Lasso 1 einblenden' }).click();
  await expect.poll(async () => luma(before) - (await photoLuma(page, grey))).toBeGreaterThan(8);

  // Pinsel: ein Strich über das andere Feld macht es dunkler, "Strich zurück" nimmt ihn weg.
  await page.getByRole('button', { name: 'Pinsel', exact: true }).click();
  await slider(page, 'Größe').fill('60');
  const from = await at(page, [0.55, 0.7]);
  const to = await at(page, [0.8, 0.7]);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, from.y, { steps: 6 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await expect(page.locator('.mask-live')).toHaveCount(1);
  await page.mouse.up();
  await expect(page.locator('.mask-live')).toHaveCount(0);
  expect(Math.abs(luma(beforeOther) - (await photoLuma(page, other)))).toBeLessThan(3);
  await slider(page, 'Belichtung Abzug').fill('0.7');
  await expect.poll(async () => luma(beforeOther) - (await photoLuma(page, other))).toBeGreaterThan(8);
  await page.getByRole('button', { name: 'Strich zurück' }).click();
  await expect.poll(async () => Math.abs(luma(beforeOther) - (await photoLuma(page, other)))).toBeLessThan(4);

  // Radial: kommt mit Anfassern.
  await page.getByRole('button', { name: 'Radial' }).click();
  await expect(page.getByRole('button', { name: /Mitte der Ellipse/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Ellipse drehen/ })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Masken' }).locator('li')).toHaveCount(3);

  // Löschen.
  await page.getByRole('button', { name: 'Radial 1 löschen' }).click();
  await page.getByRole('button', { name: 'Pinsel 1 löschen' }).click();
  await page.getByRole('button', { name: 'Lasso 1 löschen' }).click();
  await expect(page.getByText('Noch keine Maske.')).toBeVisible();
  // Ohne Maske liegt nichts über dem Foto.
  await expect.poll(async () => Math.abs(luma(before) - luma(await screenColor(page, grey)))).toBeLessThan(4);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('Masken: Jedes Foto hat seine eigenen', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('input[type=file]').setInputFiles([
    { name: 'eins.dng', mimeType: 'image/x-adobe-dng', buffer: Buffer.from(makeDng(800, 600, patches)) },
    { name: 'zwei.dng', mimeType: 'image/x-adobe-dng', buffer: Buffer.from(makeDng(800, 600, patches)) },
  ]);
  await ready(page);
  await page.getByRole('button', { name: 'Bearbeiten' }).click();
  await page.getByRole('button', { name: 'Masken', exact: true }).click();
  await page.getByRole('button', { name: 'Radial' }).click();
  await expect(page.getByRole('list', { name: 'Masken' }).locator('li')).toHaveCount(1);

  // Das zweite Foto hat keine.
  await page.getByRole('button', { name: /^Foto 2:/ }).click();
  await ready(page);
  await page.getByRole('button', { name: 'Masken', exact: true }).click();
  await expect(page.getByText('Noch keine Maske.')).toBeVisible();
});

test('Masken: Lasso frei schließt beim Loslassen, die Ellipse folgt ihren Anfassern', async ({ page }) => {
  await page.goto('/');
  await page.locator('input[type=file]').setInputFiles({
    name: 'synthetisch.dng',
    mimeType: 'image/x-adobe-dng',
    buffer: Buffer.from(makeDng(800, 600, patches)),
  });
  await ready(page);
  await page.getByRole('button', { name: 'Bearbeiten' }).click();
  const grey: [number, number] = [0.35, 0.3];
  const before = luma(await screenColor(page, grey));
  await page.getByRole('button', { name: 'Masken', exact: true }).click();

  await page.getByRole('button', { name: 'Lasso frei' }).click();
  const corners = [[0.2, 0.15], [0.48, 0.15], [0.48, 0.45], [0.2, 0.45]] as [number, number][];
  const first = await at(page, corners[0]!);
  await page.mouse.move(first.x, first.y);
  await page.mouse.down();
  for (const corner of corners.slice(1)) {
    const { x, y } = await at(page, corner);
    await page.mouse.move(x, y, { steps: 8 });
  }
  await expect(page.locator('.mask-live')).toHaveCount(1);
  await page.mouse.up();
  await expect(page.locator('.mask-live')).toHaveCount(0);
  await expect(page.locator('.mask-ring')).toHaveCount(1);
  await slider(page, 'Belichtung Abzug').fill('0.7');
  await expect.poll(async () => before - (await photoLuma(page, grey))).toBeGreaterThan(8);
  await page.getByRole('button', { name: 'Lasso 1 löschen' }).click();

  // Radial: die Mitte ziehen, die Seite verbreitert, der obere Punkt dreht.
  await page.getByRole('button', { name: 'Radial' }).click();
  const center = page.getByRole('button', { name: /Mitte der Ellipse/ });
  const east = page.getByRole('button', { name: /Rechte Seite/ });
  const c0 = (await center.boundingBox())!;
  await page.mouse.move(c0.x + c0.width / 2, c0.y + c0.height / 2);
  await page.mouse.down();
  await page.mouse.move(c0.x + c0.width / 2 - 80, c0.y + c0.height / 2 + 30, { steps: 6 });
  await page.mouse.up();
  const c1 = (await center.boundingBox())!;
  expect(Math.round(c0.x - c1.x)).toBeGreaterThan(70);
  expect(Math.round(c1.y - c0.y)).toBeGreaterThan(25);

  const e1 = (await east.boundingBox())!;
  await page.mouse.move(e1.x + e1.width / 2, e1.y + e1.height / 2);
  await page.mouse.down();
  await page.mouse.move(e1.x + e1.width / 2 + 60, e1.y + e1.height / 2, { steps: 6 });
  await page.mouse.up();
  const e2 = (await east.boundingBox())!;
  expect(e2.x - e1.x).toBeGreaterThan(50);

  // Mit den Pfeiltasten am Anfasser.
  await center.focus();
  const x1 = (await center.boundingBox())!.x;
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await center.boundingBox())!.x).toBeGreaterThan(x1 + 1);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('Masken: Rückgängig nimmt Masken zurück, der Name lässt sich ändern', async ({ page }) => {
  await page.goto('/');
  await page.locator('input[type=file]').setInputFiles({
    name: 'synthetisch.dng',
    mimeType: 'image/x-adobe-dng',
    buffer: Buffer.from(makeDng(800, 600, patches)),
  });
  await ready(page);
  await page.getByRole('button', { name: 'Bearbeiten' }).click();
  const undo = page.getByRole('button', { name: 'Rückgängig' });
  await expect(undo).toBeDisabled();
  await page.getByRole('button', { name: 'Masken', exact: true }).click();
  const list = page.getByRole('list', { name: 'Masken' }).locator('li');

  await page.getByRole('button', { name: 'Radial' }).click();
  await expect(list).toHaveCount(1);
  await expect(undo).toBeEnabled();

  // Der Regler ist ein Schritt, auch wenn man ihn zieht.
  await slider(page, 'Belichtung Abzug').fill('0.5');
  await slider(page, 'Belichtung Abzug').fill('1.5');
  await undo.click();
  await expect(slider(page, 'Belichtung Abzug')).toHaveValue('0');
  await undo.click();
  await expect(list).toHaveCount(0);
  await expect(undo).toBeDisabled();

  // Löschen lässt sich ebenso zurücknehmen.
  await page.getByRole('button', { name: 'Pinsel', exact: true }).click();
  await page.getByRole('button', { name: 'Pinsel 1 löschen' }).click();
  await expect(list).toHaveCount(0);
  await undo.click();
  await expect(list).toHaveCount(1);

  // Ein Klick wählt die Maske, danach ist ihr Name ein Feld.
  await page.getByRole('button', { name: 'Pinsel 1', exact: true }).click();
  const name = page.getByRole('textbox', { name: 'Name der Maske' });
  await name.fill('Himmel');
  await name.press('Enter');
  await expect(page.getByRole('button', { name: 'Himmel löschen' })).toBeVisible();
  await page.getByRole('button', { name: 'Radial' }).click();
  await expect(page.getByRole('button', { name: 'Himmel ausblenden' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Name der Maske' })).toHaveValue('Radial 1');
  await page.getByRole('button', { name: 'Himmel löschen' }).click();
  await expect(list).toHaveCount(1);
  await expect(page.getByRole('alert')).toHaveCount(0);
});
