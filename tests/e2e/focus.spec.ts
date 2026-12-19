/** Fokus: scharfer Bereich im Foto, Unschärfe außen, Nachschärfen innen. */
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

async function screenColor(page: Page, [x, y]: [number, number]) {
  const shot = await page.locator('.surface').screenshot();
  return page.evaluate(
    async ({ data, x, y }) => {
      const bitmap = await createImageBitmap(await (await fetch(data)).blob());
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d')!;
      context.drawImage(bitmap, 0, 0);
      const size = 3;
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

/** Nur das Foto, ohne Rand, Anfasser und Linien des Fokus darüber. */
async function photoColor(page: Page, point: [number, number]) {
  await page.locator('.crop.masks').evaluate((e) => ((e as HTMLElement).style.visibility = 'hidden'));
  const color = await screenColor(page, point);
  await page.locator('.crop.masks').evaluate((e) => ((e as HTMLElement).style.visibility = ''));
  return color;
}

const distance = (a: number[], b: number[]) => a.reduce((sum, v, i) => sum + Math.abs(v - b[i]!), 0);

test('Fokus: Unschärfe außerhalb, Anfasser, linear und zurücksetzen', async ({ page }) => {
  await page.goto('/');
  await page.locator('input[type=file]').setInputFiles({
    name: 'synthetisch.dng',
    mimeType: 'image/x-adobe-dng',
    buffer: Buffer.from(makeDng(800, 600, patches)),
  });
  await ready(page);
  await page.getByRole('button', { name: 'Bearbeiten' }).click();

  // Wenige Pixel links der Naht zwischen den unteren Feldern, weit unter dem Fokus.
  const edge: [number, number] = [0.4985, 0.95];
  const before = await screenColor(page, edge);

  await page.getByRole('button', { name: 'Fokus', exact: true }).click();
  // Beim Öffnen wirkt der Fokus sofort.
  await expect(slider(page, 'Unschärfe')).toHaveValue('50');
  await expect(page.getByRole('button', { name: /Mitte des Fokus/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Fokus drehen/ })).toBeVisible();
  await expect.poll(async () => distance(await photoColor(page, edge), before)).toBeGreaterThan(6);

  // Mehr Unschärfe verwischt stärker, null stellt das Bild her.
  const middle = await photoColor(page, edge);
  await slider(page, 'Unschärfe').fill('100');
  await expect.poll(async () => distance(await photoColor(page, edge), before)).toBeGreaterThan(distance(middle, before));
  await slider(page, 'Unschärfe').fill('0');
  await expect.poll(async () => distance(await photoColor(page, edge), before)).toBeLessThan(3);

  // Die Mitte lässt sich ziehen.
  await slider(page, 'Unschärfe').fill('60');
  const center = page.getByRole('button', { name: /Mitte des Fokus/ });
  const c0 = (await center.boundingBox())!;
  await page.mouse.move(c0.x + c0.width / 2, c0.y + c0.height / 2);
  await page.mouse.down();
  await page.mouse.move(c0.x + c0.width / 2 - 60, c0.y + c0.height / 2 - 40, { steps: 6 });
  await page.mouse.up();
  const c1 = (await center.boundingBox())!;
  expect(c0.x - c1.x).toBeGreaterThan(50);
  expect(c0.y - c1.y).toBeGreaterThan(30);

  // Linear bringt eigene Kanten.
  await page.getByRole('button', { name: 'Linear' }).click();
  await expect(page.getByRole('button', { name: /Obere Kante des Fokus/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Rechte Seite des Fokus/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Radial' }).click();
  await expect(page.getByRole('button', { name: /Rechte Seite des Fokus/ })).toBeVisible();

  // Nachschärfen ist erreichbar, Zurücksetzen nimmt alles weg.
  await slider(page, 'Nachschärfen').fill('40');
  await expect(slider(page, 'Nachschärfen')).toHaveValue('40');
  await page.getByRole('button', { name: 'Fokus zurücksetzen' }).click();
  await expect(slider(page, 'Unschärfe')).toHaveValue('0');
  await expect(slider(page, 'Nachschärfen')).toHaveValue('0');
  await expect(page.getByRole('button', { name: 'Fokus zurücksetzen' })).toBeDisabled();
  await expect(page.getByRole('alert')).toHaveCount(0);
});
