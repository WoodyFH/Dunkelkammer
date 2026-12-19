import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  diffusionOf,
  LOCAL_UM,
  nearestWratten,
  NO_LENS,
  profileAt,
  scatterOf,
  type LensFamily,
} from '../../src/film/lens.ts';

interface Fixture {
  radii: number[];
  cases: { family: LensFamily; scale: number; warmth: number; total: number[][] }[];
  strengths: number[];
  scatter: Record<LensFamily, number[]>;
}
const fixture: Fixture = JSON.parse(readFileSync('tests/fixtures/diffusion.json', 'utf8'));

describe('Diffusionsfilter gegen spektrafilm', () => {
  it('Das Profil stimmt mit der Referenz überein', () => {
    for (const { family, scale, warmth, total } of fixture.cases) {
      fixture.radii.forEach((r, i) => {
        const ours = profileAt(family, scale, warmth, r);
        for (let c = 0; c < 3; c++) {
          const expected = total[c]![i]!;
          expect(Math.abs(ours[c]! - expected) / expected, `${family} ${scale} ${warmth} r=${r} c=${c}`).toBeLessThan(1e-9);
        }
      });
    }
  });

  it('Der gestreute Anteil stimmt mit der Referenz überein', () => {
    for (const family of Object.keys(fixture.scatter) as LensFamily[]) {
      fixture.strengths.forEach((s, i) => {
        expect(scatterOf(family, s)).toBeCloseTo(fixture.scatter[family]![i]!, 12);
      });
    }
  });

  it('Gaußkerne bilden das Profil nach, die Energie je Größenordnung stimmt', () => {
    // Anteil des Lichts zwischen zwei Radien: 2π r K(r) dr, numerisch.
    const mass = (f: (r: number) => number, from: number, to: number) => {
      let sum = 0;
      const steps = 400;
      for (let i = 0; i < steps; i++) {
        const r0 = from * (to / from) ** (i / steps);
        const r1 = from * (to / from) ** ((i + 1) / steps);
        const r = Math.sqrt(r0 * r1);
        sum += 2 * Math.PI * r * f(r) * (r1 - r0);
      }
      return sum;
    };
    const bins: [number, number][] = [[2, 10], [10, 40], [40, 150], [150, 600], [600, 2400], [2400, 9000]];
    for (const family of ['glimmerglass', 'black_pro_mist', 'pro_mist', 'cinebloom'] as LensFamily[]) {
      const lens = { ...NO_LENS, family, strength: 1, warmth: 0 };
      const fit = diffusionOf(lens)!;
      for (let c = 0; c < 3; c++) {
        const model = (r: number) =>
          fit.gaussians.reduce((s, g) => s + (g.weights[c]! * Math.exp(-(r * r) / (2 * g.sigmaUm ** 2))) / (2 * Math.PI * g.sigmaUm ** 2), 0);
        const target = (r: number) => profileAt(family, 1, 0, r)[c]!;
        for (const [from, to] of bins) {
          const a = mass(model, from, to);
          const b = mass(target, from, to);
          // Wo das Profil nennenswert Energie hat, liegt die Anpassung nahe daran.
          if (b > 0.04) expect(Math.abs(a - b) / b, `${family} c=${c} ${from}-${to}`).toBeLessThan(0.22);
          else expect(Math.abs(a - b)).toBeLessThan(0.02);
        }
      }
    }
  });

  it('Jeder Kanal summiert sich zu 1 und die Kerne sind nicht negativ', () => {
    const fit = diffusionOf({ ...NO_LENS, family: 'cinebloom', strength: 2 })!;
    for (let c = 0; c < 3; c++) {
      expect(fit.gaussians.reduce((s, g) => s + g.weights[c]!, 0)).toBeCloseTo(1, 9);
      for (const g of fit.gaussians) expect(g.weights[c]!).toBeGreaterThanOrEqual(0);
    }
    expect(fit.scatter).toBeCloseTo(0.75, 9);
  });

  it('Ohne Filter oder Stärke gibt es keine Diffusion', () => {
    expect(diffusionOf(NO_LENS)).toBeNull();
    expect(diffusionOf({ ...NO_LENS, family: 'pro_mist', strength: 0 })).toBeNull();
  });

  it('Der Hof ist je Kanal anders gewichtet, warm weiter außen', () => {
    const fit = diffusionOf({ ...NO_LENS, family: 'cinebloom', strength: 1, warmth: 1 })!;
    const outer = fit.gaussians.filter((g) => g.sigmaUm >= LOCAL_UM * 4);
    const share = (c: number) => outer.reduce((s, g) => s + g.weights[c]!, 0);
    expect(share(0)).toBeGreaterThan(share(2));
  });

  it('Findet den nächsten Wratten-Filter', () => {
    expect(nearestWratten(0)).toBeNull();
    expect(nearestWratten(20)).toBe('81A');
    expect(nearestWratten(-130)).toBe('80A');
    expect(nearestWratten(111)).toBe('85');
  });
});
