/** Vergleich: Film ohne die Bearbeitungen, solange der Knopf gehalten wird. */
import { expect, test, type Page } from '@playwright/test';
import { makeDng } from '../helpers/makeDng.ts';

type Triple = [number, number, number];
const patches: [Triple, Triple, Triple, Triple] = [
  [0.18, 0.18, 0.18],
  [0.5, 0.1, 0.05],
  [0.08, 0.4, 0.1],
  [0.3, 0.3, 0.3],
];

const slider = (page: Page, name: string) => page.getByRole('spinbutton', { name: `${name}, Wert` });

async function screenLuma(page: Page, [x, y]: [number, number]) {
  const shot = await page.locator('.surface').screenshot();
  return page.evaluate(
    async ({ data, x, y }) => {
      const bitmap = await createImageBitmap(await (await fetch(data)).blob());
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d')!;
      context.drawImage(bitmap, 0, 0);
      const block = context.getImageData(x * bitmap.width - 4, y * bitmap.height - 4, 9, 9).data;
      let sum = 0;
      for (let i = 0; i < block.length; i += 4) sum += 0.3 * block[i]! + 0.59 * block[i + 1]! + 0.11 * block[i + 2]!;
      return sum / (block.length / 4);
    },
    { data: `data:image/png;base64,${shot.toString('base64')}`, x, y },
  );
}

test('Vergleich zeigt den Film ohne die Bearbeitungen und nur im Bearbeiten-Reiter', async ({ page }) => {
  await page.goto('/');
  await page.locator('input[type=file]').setInputFiles({
    name: 'synthetisch.dng',
    mimeType: 'image/x-adobe-dng',
    buffer: Buffer.from(makeDng(800, 600, patches)),
  });
  await expect(page.locator('.stage')).toHaveAttribute('data-resolution', /preview|full/, { timeout: 60_000 });
  const point: [number, number] = [0.35, 0.3];
  const plain = await screenLuma(page, point);

  // Im Film-Reiter gibt es den Knopf nicht.
  await expect(page.getByRole('button', { name: 'Vergleich halten' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Bearbeiten' }).click();
  const compare = page.getByRole('button', { name: 'Vergleich halten' });
  await expect(compare).toBeVisible();

  await slider(page, 'Belichtung').fill('2');
  await expect.poll(async () => (await screenLuma(page, point)) - plain).toBeGreaterThan(20);
  const edited = await screenLuma(page, point);

  const box = (await compare.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(compare).toHaveAttribute('aria-pressed', 'true');
  // Der Film bleibt, die Bearbeitung fehlt: wieder wie am Anfang.
  await expect.poll(async () => Math.abs((await screenLuma(page, point)) - plain)).toBeLessThan(4);
  await page.mouse.up();
  await expect.poll(async () => Math.abs((await screenLuma(page, point)) - edited)).toBeLessThan(4);
  await expect(page.getByRole('alert')).toHaveCount(0);
});
