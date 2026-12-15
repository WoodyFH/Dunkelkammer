import { existsSync, readdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { makeDng } from '../helpers/makeDng.ts';

const files = existsSync('testdata') ? readdirSync('testdata') : [];
const raf = files.find((name) => /\.raf$/i.test(name));

const fact = (page: Page, term: string) =>
  page.locator('dl > div', { has: page.getByText(term, { exact: true }) }).locator('dd');

test('Leerzustand bleibt ab 320 px ohne waagrechtes Scrollen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'RAW-Datei öffnen' })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await page.screenshot({ path: 'test-results/leer-320.png' });
});

test('Bayer-DNG wird angezeigt', async ({ page }) => {
  await page.goto('/');
  const colors = makeDng(2000, 1500, [
    [0.18, 0.18, 0.18],
    [0.5, 0.1, 0.05],
    [0.08, 0.4, 0.1],
    [0.05, 0.1, 0.45],
  ]);
  await page.locator('input[type=file]').setInputFiles({
    name: 'synthetisch.dng',
    mimeType: 'image/x-adobe-dng',
    buffer: Buffer.from(colors),
  });
  await expect(page.locator('canvas')).toBeVisible();
  await expect(fact(page, 'Sensormuster')).toHaveText('Bayer, 2 × 2');
  await page.screenshot({ path: 'test-results/bayer.png' });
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

test('X-Trans-RAF in allen Stufen, mit Zeiten', async ({ page }) => {
  test.skip(!raf, 'keine RAF in testdata/');
  await page.goto('/');
  await page.locator('input[type=file]').setInputFiles(`testdata/${raf}`);

  for (const stufe of ['Halbe Größe', 'Voll', 'Voll, fein']) {
    if (stufe !== 'Halbe Größe') {
      await page.getByRole('radio', { name: stufe, exact: true }).check();
      // Erst auf die Ladeanzeige warten, sonst zählt noch das alte Ergebnis.
      await expect(page.getByRole('status')).toBeVisible();
      await expect(page.getByRole('status')).toBeHidden({ timeout: 240_000 });
    }
    await expect(page.locator('canvas')).toBeVisible({ timeout: 240_000 });
    await expect(fact(page, 'Sensormuster')).toHaveText('X-Trans, 6 × 6');
    const values: string[] = [];
    for (const term of ['Entwickelt', 'Einlesen', 'Demosaicing', 'Gesamt', 'WASM-Speicher']) {
      values.push(`${term} ${await fact(page, term).innerText()}`);
    }
    console.log(`${stufe}: ${values.join(' | ')}`);
  }
});

test('Ansichten bei 375, 768 und 1440 px', async ({ page }) => {
  test.skip(files.length === 0, 'keine Dateien in testdata/');
  await page.goto('/');
  for (const [index, name] of files.entries()) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator('input[type=file]').setInputFiles(`testdata/${name}`);
    await expect(fact(page, 'Datei')).toHaveText(name, { timeout: 60_000 });
    await page.screenshot({ path: `test-results/bild-${index}.png` });
  }
  for (const width of [375, 768]) {
    await page.setViewportSize({ width, height: 900 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `test-results/breite-${width}.png`, fullPage: true });
  }
});
