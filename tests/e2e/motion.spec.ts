/**
 * Die Bewegungen: Sie müssen am Ende genau dort ankommen, wo es auch ohne sie
 * hinginge, und ohne Bewegung ganz wegfallen.
 */
import { expect, test, type Page } from '@playwright/test';
import { makeDng } from '../helpers/makeDng.ts';

type Triple = [number, number, number];
const patches: [Triple, Triple, Triple, Triple] = [
  [0.18, 0.18, 0.18],
  [0.6, 0.1, 0.1],
  [0.1, 0.5, 0.15],
  [0.7, 0.7, 0.7],
];

test.use({ contextOptions: { reducedMotion: 'no-preference' } });

async function open(page: Page, width = 800, height = 600) {
  await page.goto('/');
  await page.locator('input[type=file]').setInputFiles({
    name: 'synthetisch.dng',
    mimeType: 'image/x-adobe-dng',
    buffer: Buffer.from(makeDng(width, height, patches)),
  });
  await expect(page.locator('.stage')).toHaveAttribute('data-resolution', /preview|full/, {
    timeout: 60_000,
  });
}

test('Reiterstrich gleitet unter den gewählten Reiter', async ({ page }) => {
  await open(page);
  const under = (name: string) =>
    expect
      .poll(async () => {
        const tab = (await page.getByRole('button', { name, exact: true }).boundingBox())!;
        const line = (await page.locator('nav .indicator').boundingBox())!;
        return Math.abs(tab.x - line.x) + Math.abs(tab.width - line.width);
      })
      .toBeLessThan(2);
  await under('Film');
  await page.getByRole('button', { name: 'Bearbeiten' }).click();
  await under('Bearbeiten');
  // Das eingeblendete Vorschaubild ist nach dem Entwickeln verschwunden.
  await expect(page.locator('.thumbnail')).toHaveCount(0);
});

test.describe('am Handy', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('Die Filmliste lässt sich nach unten wegwischen', async ({ page }) => {
    await open(page);
    await page.locator('.picker-button').click();
    const list = page.locator('.picker-list');
    await expect(list).toBeVisible();
    await list.evaluate((element) => (element.scrollTop = 0));
    await page.waitForTimeout(300);
    const swipe = (distance: number) =>
      list.evaluate(async (element, distance) => {
        const top = element.getBoundingClientRect().top + 20;
        const send = (type: string, y: number) => {
          const touch = new Touch({ identifier: 1, target: element, clientX: 100, clientY: y });
          const touches = type === 'touchend' ? [] : [touch];
          element.dispatchEvent(
            new TouchEvent(type, { touches, changedTouches: [touch], bubbles: true, cancelable: true }),
          );
        };
        send('touchstart', top);
        for (let i = 1; i <= 5; i++) {
          await new Promise((done) => setTimeout(done, 60));
          send('touchmove', top + (distance * i) / 5);
        }
        send('touchend', top + distance);
      }, distance);
    // Ein kurzes Zupfen federt zurück, ein langer Zug schließt.
    await swipe(30);
    await page.waitForTimeout(400);
    await expect(list).toBeVisible();
    await swipe(250);
    await expect(list).toBeHidden();
  });
});

test('Zoom fährt ans Ziel, Ziehen über den Rand federt zurück', async ({ page }) => {
  await open(page, 4000, 3000);
  await page.getByRole('button', { name: '100 %' }).click();
  await expect(page.locator('.percent')).toHaveText('100 %');
  // Erst vergleichen, wenn die volle Auflösung da ist.
  await expect(page.locator('.stage')).toHaveAttribute('data-resolution', 'full', { timeout: 60_000 });
  const box = (await page.locator('.surface').boundingBox())!;
  const shot = () => page.locator('.surface').screenshot();
  // Ganz nach links oben ziehen, bis an den Rand.
  const pull = async () => {
    await page.mouse.move(box.x + 20, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 10, box.y + box.height - 10, { steps: 4 });
    await page.mouse.up();
    await page.waitForTimeout(1200);
  };
  for (let i = 0; i < 4; i++) await pull();
  const corner = await shot();
  // Noch einmal ziehen ändert nach dem Zurückfedern nichts mehr.
  await pull();
  expect((await shot()).equals(corner)).toBe(true);
});

test('Kontaktbogen: Das Bild wächst ins Foto, ohne Bewegung springt es', async ({ page }) => {
  await open(page);
  const choose = async (film: string) => {
    await page.getByRole('button', { name: 'Kontaktbogen' }).click();
    const item = page.locator('dialog.sheet li button', { hasText: film });
    await item.locator('canvas').waitFor({ timeout: 60_000 });
    await item.click();
  };
  await choose('Ektar 100');
  await expect(page.locator('.growing')).toHaveCount(1);
  await expect(page.locator('.growing')).toHaveCount(0);
  await expect(page.locator('.picker-button')).toContainText('Ektar 100');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await choose('Gold 200');
  await expect(page.locator('.growing')).toHaveCount(0);
  await expect(page.locator('.picker-button')).toContainText('Gold 200');
});

test('Export zeigt den Fortschritt und danach ein Häkchen', async ({ page }) => {
  await open(page, 4000, 3000);
  const download = page.waitForEvent('download', { timeout: 120_000 });
  await page.getByRole('button', { name: 'Foto exportieren' }).filter({ visible: true }).click();
  await expect(page.locator('button.primary .progress').filter({ visible: true })).toBeVisible();
  await download;
  const done = page.getByRole('button', { name: 'Exportiert' }).filter({ visible: true });
  await expect(done).toBeVisible();
  await expect(page.getByRole('button', { name: 'Foto exportieren' }).filter({ visible: true })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('Werkzeuge klappen aus ihrem Knopf auf und wieder zu', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Bearbeiten' }).click();
  const meter = page.getByRole('button', { name: 'Belichtungsmesser' });
  const body = page.locator('.section .reveal').first();
  const height = async () => (await body.boundingBox())?.height ?? 0;
  await expect(meter).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('button', { name: 'Mittel' })).toHaveCount(0);

  await meter.click();
  await expect(meter).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('button', { name: 'Mittel' })).toBeVisible();
  await expect.poll(height).toBeGreaterThan(80);

  // Ein anderes Werkzeug schließt das erste.
  await page.getByRole('button', { name: 'Zuschneiden' }).click();
  await expect(meter).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(height).toBeLessThan(1);
  await expect(page.getByRole('combobox', { name: 'Seitenverhältnis' })).toBeVisible();
  await page.screenshot({ path: 'test-results/aufklappen.png' });
  await page.getByRole('button', { name: 'Zuschnitt fertig' }).click();
  await expect(page.getByRole('combobox', { name: 'Seitenverhältnis' })).toBeHidden();
});
