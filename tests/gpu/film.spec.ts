/**
 * Der Maßstab für Phase 2: die Zwischenergebnisse des Shaders gegen
 * spektrafilm. Läuft im Entwicklungsserver, weil die Module direkt geladen
 * werden.
 */
import { expect, test } from '@playwright/test';
import { compare, describeComparison, reference, spaceOf, TAPS } from '../helpers/reference.ts';

for (const reftest of reference.cases) {
  test(`Grafikkarte gegen spektrafilm: ${reftest.name}`, async ({ page }) => {
    await page.goto('/');
    const space = spaceOf(reftest);
    const taps = await page.evaluate(
      async ({ film, paper, space, exposureEv, expert, input }) => {
        const load = (path: string) => import(/* @vite-ignore */ path);
        const { loadStock } = await load('/src/film/data.ts');
        const { prepare, NEUTRAL_SETTINGS } = await load('/src/film/setup.ts');
        const { FilmProcessor } = await load('/src/film/gpu.ts');
        const read = async (path: string) => (await fetch(`/data/${path}`)).arrayBuffer();

        const data = await loadStock(read, film, paper, space);
        const setup = prepare(data, space, { ...NEUTRAL_SETTINGS, ...expert, exposureEv });
        const adapter = await navigator.gpu.requestAdapter();
        const device = await adapter!.requestDevice();
        const errors: string[] = [];
        device.onuncapturederror = (e) => errors.push(e.error.message);
        const processor = await FilmProcessor.create(device, setup);
        const result: Float32Array[] = await processor.developValues(input);
        if (errors.length > 0) throw new Error(errors.join('\n'));
        return result.map((values) => Array.from(values));
      },
      {
        film: reftest.film,
        paper: reftest.paper,
        space,
        exposureEv: reftest.exposureEv,
        expert: reftest.expert,
        input: reftest.input,
      },
    );

    const actual = Object.fromEntries(TAPS.map((tap, i) => [tap, taps[i]!])) as Record<
      (typeof TAPS)[number],
      number[]
    >;
    const result = compare(reftest, actual);
    console.log(describeComparison(reftest.name, result));
    expect(result.meanDeltaE).toBeLessThan(1);
    expect(result.maxDeltaE).toBeLessThan(3);
  });
}
