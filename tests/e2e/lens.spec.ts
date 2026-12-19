/** Filter vor dem Objektiv: Diffusion und Farbfilter. */
import { expect, test, type Page } from '@playwright/test';
import { makeDng } from '../helpers/makeDng.ts';

type Triple = [number, number, number];
const patches: [Triple, Triple, Triple, Triple] = [
  [0.18, 0.18, 0.18],
  [0.6, 0.08, 0.05],
  [0.08, 0.4, 0.1],
  [0.3, 0.3, 0.3],
];

const slider = (page: Page, name: string) => page.getByRole('spinbutton', { name: `${name}, Wert` });

async function screenColor(page: Page, [x, y]: [number, number]) {
  const shot = await page.locator('.surface').screenshot();
  return page.evaluate(
    async ({ data, x, y }) => {
      const bitmap = await createImageBitmap(await (await fetch(data)).blob());
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d')!;
      context.drawImage(bitmap, 0, 0);
      const block = context.getImageData(x * bitmap.width - 3, y * bitmap.height - 3, 7, 7).data;
      return [0, 1, 2].map((c) => {
        let sum = 0;
        for (let i = c; i < block.length; i += 4) sum += block[i]!;
        return sum / (block.length / 4);
      });
    },
    { data: `data:image/png;base64,${shot.toString('base64')}`, x, y },
  );
}

test('Filter vor dem Objektiv: Farbfilter, Diffusion, Rückgängig', async ({ page }) => {
  await page.goto('/');
  await page.locator('input[type=file]').setInputFiles({
    name: 'synthetisch.dng',
    mimeType: 'image/x-adobe-dng',
    buffer: Buffer.from(makeDng(800, 600, patches)),
  });
  await expect(page.locator('.stage')).toHaveAttribute('data-resolution', /preview|full/, { timeout: 60_000 });
  await page.getByRole('button', { name: 'Bearbeiten' }).click();
  const grey: [number, number] = [0.3, 0.3];
  const nearRed: [number, number] = [0.495, 0.3];
  const warmth = (c: number[]) => c[0]! - c[2]!;
  const before = await screenColor(page, grey);
  const edge = await screenColor(page, nearRed);

  await expect(slider(page, 'Kalt/Warm')).toHaveCount(0);
  await page.getByRole('button', { name: 'Filter vor dem Objektiv' }).click();

  // Farbfilter: warm gibt Rot, und er heißt nach dem nächsten Wratten-Filter.
  await slider(page, 'Kalt/Warm').fill('85');
  await expect(page.getByText('Etwa Wratten 85C.')).toBeVisible();
  await expect.poll(async () => warmth(await screenColor(page, grey)) - warmth(before)).toBeGreaterThan(15);
  await slider(page, 'Kalt/Warm').fill('-81');
  await expect.poll(async () => warmth(before) - warmth(await screenColor(page, grey))).toBeGreaterThan(15);
  await slider(page, 'Kalt/Warm').fill('0');
  await expect(page.getByText('Kein Filter.')).toBeVisible();
  await expect.poll(async () => Math.abs(warmth(await screenColor(page, grey)) - warmth(before))).toBeLessThan(4);

  // Diffusion: Rot streut in das Grau daneben.
  await expect(slider(page, 'Größe des Hofs')).toHaveCount(0);
  await page.getByRole('button', { name: 'CineBloom' }).click();
  await expect(slider(page, 'Stärke')).toHaveValue('0.5');
  await slider(page, 'Stärke').fill('2');
  await expect(slider(page, 'Größe des Hofs')).toBeVisible();
  await expect.poll(async () => warmth(await screenColor(page, nearRed)) - warmth(edge)).not.toBe(0);
  await expect
    .poll(async () => Math.abs(warmth(await screenColor(page, nearRed)) - warmth(edge)) + Math.abs((await screenColor(page, nearRed))[1]! - edge[1]!))
    .toBeGreaterThan(3);

  // Aus nimmt sie weg.
  await page.getByRole('button', { name: 'Aus', exact: true }).click();
  await expect(slider(page, 'Stärke')).toHaveCount(0);
  await expect.poll(async () => Math.abs(warmth(await screenColor(page, nearRed)) - warmth(edge))).toBeLessThan(3);

  // Rückgängig nimmt die Filter zurück.
  await page.getByRole('button', { name: 'Rückgängig' }).click();
  await expect(page.getByRole('button', { name: 'CineBloom' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('alert')).toHaveCount(0);
});
