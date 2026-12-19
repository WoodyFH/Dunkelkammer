/**
 * Filter vor dem Objektiv: Diffusionsfilter (Mist und Bloom) und Warm- oder
 * Kaltfilter. Das Modell der Diffusion ist spektrafilms `camera.diffusion_filter`,
 * in `model/diffusion.py`: Ein Teil des Lichts (p) wird gestreut, der Rest geht
 * unverändert durch. Die Streuung ist eine Summe aus Exponentialkernen für Kern,
 * Hof und Schleier, der Hof ist je Farbkanal etwas anders gewichtet.
 *
 * Die App rechnet die Streuung als Summe von Gaußkernen, wie die übrigen Filter
 * der Engine. `gaussians` passt sie dem Profil von spektrafilm an.
 */

export type LensFamily = 'glimmerglass' | 'black_pro_mist' | 'pro_mist' | 'cinebloom';

export const LENS_FAMILIES: { id: LensFamily; name: string; note: string }[] = [
  { id: 'glimmerglass', name: 'Glimmerglass', note: 'Fein und klar, die Schärfe bleibt.' },
  { id: 'black_pro_mist', name: 'Black Pro-Mist', note: 'Enger Hof um Lichter, die Schwarzwerte bleiben.' },
  { id: 'pro_mist', name: 'Pro-Mist', note: 'Breiter Hof und ein zarter Schleier.' },
  { id: 'cinebloom', name: 'CineBloom', note: 'Weiter Schleier über das ganze Bild.' },
];

export interface Lens {
  /** Welcher Diffusionsfilter, null für keinen. */
  family: LensFamily | null;
  /** Stärke in Filterstufen, 1/8 bis 2. */
  strength: number;
  /** Faktor auf die Größe des Hofs. */
  size: number;
  /** Zusätzliche Wärme des Hofs, −1,5 bis 1,5. */
  warmth: number;
  /** Farbfilter in Mired, plus ist wärmer (81er Reihe), minus kühler (82er und 80er). */
  mired: number;
}

export const NO_LENS: Lens = { family: null, strength: 0.5, size: 1, warmth: 0, mired: 0 };

export const MIRED_RANGE = 131;

/** Ob der Diffusionsfilter etwas ändert. */
export const hasDiffusion = (lens: Lens) => lens.family !== null && lens.strength > 0;

/**
 * Kodak Wratten, Verschiebung in Mired. Ein Warmfilter senkt die Farbtemperatur
 * des Lichts, das den Film erreicht, ein Kaltfilter hebt sie.
 */
export const WRATTEN: [string, number][] = [
  ['80A', -131],
  ['80B', -112],
  ['80C', -81],
  ['82C', -45],
  ['82B', -32],
  ['82A', -18],
  ['82', -10],
  ['81', 9],
  ['81A', 18],
  ['81B', 27],
  ['81C', 35],
  ['81D', 42],
  ['81EF', 52],
  ['85C', 81],
  ['85', 112],
  ['85B', 131],
];

/** Der Wratten-Filter, der am nächsten liegt, oder null nahe null. */
export function nearestWratten(mired: number): string | null {
  if (Math.abs(mired) < 5) return null;
  let best = WRATTEN[0]!;
  for (const entry of WRATTEN) {
    if (Math.abs(entry[1] - mired) < Math.abs(best[1] - mired)) best = entry;
  }
  return best[0];
}

// ---- Modell von spektrafilm ------------------------------------------------------

interface Group {
  lambdaUm: number;
  spread: number;
  count: number;
  alpha?: number;
}

interface Shape {
  core: Group;
  halo: Group;
  bloom: Group;
  wCore: number;
  wHalo: number;
  wBloom: number;
  warmthBase: number;
  gain: number;
}

const SHAPES: Record<LensFamily, Shape> = {
  glimmerglass: {
    core: { lambdaUm: 10, spread: 1.5, count: 2 },
    halo: { lambdaUm: 50, spread: 2, count: 3 },
    bloom: { lambdaUm: 260, spread: 2.5, count: 4, alpha: 3.2 },
    wCore: 0.6,
    wHalo: 0.3,
    wBloom: 0.1,
    warmthBase: 0,
    gain: 0.65,
  },
  black_pro_mist: {
    core: { lambdaUm: 16, spread: 1.5, count: 2 },
    halo: { lambdaUm: 95, spread: 2, count: 3 },
    bloom: { lambdaUm: 380, spread: 2.5, count: 4, alpha: 3.5 },
    wCore: 0.4,
    wHalo: 0.47,
    wBloom: 0.13,
    warmthBase: 0.65,
    gain: 0.75,
  },
  pro_mist: {
    core: { lambdaUm: 14, spread: 1.5, count: 2 },
    halo: { lambdaUm: 150, spread: 2, count: 3 },
    bloom: { lambdaUm: 650, spread: 2.5, count: 4, alpha: 2.9 },
    wCore: 0.28,
    wHalo: 0.42,
    wBloom: 0.3,
    warmthBase: 0.4,
    gain: 1.05,
  },
  cinebloom: {
    core: { lambdaUm: 20, spread: 1.5, count: 2 },
    halo: { lambdaUm: 200, spread: 2, count: 3 },
    bloom: { lambdaUm: 1000, spread: 2.5, count: 4, alpha: 2.5 },
    wCore: 0.22,
    wHalo: 0.3,
    wBloom: 0.48,
    warmthBase: 0.85,
    gain: 1,
  },
};

const BREAKS = [0.125, 0.25, 0.5, 1, 2];
const FRACTIONS = [0.1, 0.2, 0.35, 0.55, 0.75];
/** Warm nach R und G, kalt nach B, wie in spektrafilm. */
const WARMTH_AXIS = [1.3, 0.15, -1.45];

/** Anteil des Lichts, den der Filter streut (p_s in spektrafilm). */
export function scatterOf(family: LensFamily, strength: number): number {
  if (strength <= 0) return 0;
  const x = Math.log2(Math.max(strength, 1e-6));
  const logs = BREAKS.map(Math.log2);
  let base: number;
  if (x <= logs[0]!) base = FRACTIONS[0]!;
  else if (x >= logs.at(-1)!) base = FRACTIONS.at(-1)!;
  else {
    const i = logs.findIndex((v) => v >= x);
    const t = (x - logs[i - 1]!) / (logs[i]! - logs[i - 1]!);
    base = FRACTIONS[i - 1]! + t * (FRACTIONS[i]! - FRACTIONS[i - 1]!);
  }
  return Math.min(0.99, Math.max(0, base * SHAPES[family].gain));
}

/** Zerlegung einer Gruppe in Exponentialkerne: Abklinglängen und Gewichte. */
function expand(group: Group, bloom: boolean): { lambdas: number[]; weights: number[] } {
  const { lambdaUm, spread, count } = group;
  if (count === 1 || spread <= 1) return { lambdas: [lambdaUm], weights: [1] };
  const lo = Math.log(lambdaUm / spread);
  const hi = Math.log(lambdaUm * spread);
  const lambdas = Array.from({ length: count }, (_, i) => Math.exp(lo + ((hi - lo) * i) / (count - 1)));
  const raw = lambdas.map((l) => (bloom ? l ** (2 - (group.alpha ?? 3)) : 1));
  const total = raw.reduce((a, b) => a + b, 0);
  return { lambdas, weights: raw.map((w) => w / total) };
}

/** Gewichte des Hofs je Farbkanal, die Energie je Kanal bleibt gleich. */
function haloWeights(weights: number[], warmth: number): number[][] {
  const n = weights.length;
  const w = Math.min(1.5, Math.max(-1.5, warmth));
  if (n < 2) return [0, 1, 2].map(() => weights);
  const raw = Array.from({ length: n }, (_, i) => -1 + (2 * i) / (n - 1));
  const mean = raw.reduce((a, g, i) => a + g * weights[i]!, 0) / weights.reduce((a, b) => a + b, 0);
  const g = raw.map((v) => v - mean);
  const target = weights.reduce((a, b) => a + b, 0);
  return WARMTH_AXIS.map((axis) => {
    const out = weights.map((wk, i) => Math.max(0, wk * (1 + w * axis * g[i]!)));
    const sum = out.reduce((a, b) => a + b, 0);
    return sum > 0 ? out.map((v) => (v * target) / sum) : weights;
  });
}

interface Profile {
  /** Je Kanal: Kern, Hof und Schleier als Paare aus Abklinglänge (µm) und Gewicht. */
  channels: { lambda: number; weight: number }[][];
}

function profileOf(family: LensFamily, size: number, warmth: number): Profile {
  const shape = SHAPES[family];
  const scale = Math.max(size, 1e-6);
  const core = expand(shape.core, false);
  const halo = expand(shape.halo, false);
  const bloom = expand(shape.bloom, true);
  const perChannel = haloWeights(halo.weights, shape.warmthBase + warmth);
  const channels = [0, 1, 2].map((c) => [
    ...core.lambdas.map((l, i) => ({ lambda: l * scale, weight: shape.wCore * core.weights[i]! })),
    ...halo.lambdas.map((l, i) => ({ lambda: l * scale, weight: shape.wHalo * perChannel[c]![i]! })),
    ...bloom.lambdas.map((l, i) => ({ lambda: l * scale, weight: shape.wBloom * bloom.weights[i]! })),
  ]);
  return { channels };
}

/** Das Streuprofil je Kanal bei einem Abstand in µm, in 1/µm². Wie in spektrafilm. */
export function profileAt(family: LensFamily, size: number, warmth: number, radiusUm: number): number[] {
  const { channels } = profileOf(family, size, warmth);
  return channels.map((list) =>
    list.reduce((sum, { lambda, weight }) => sum + (weight * Math.exp(-radiusUm / lambda)) / (2 * Math.PI * lambda ** 2), 0),
  );
}

// ---- Gaußkerne ----------------------------------------------------------------------

/** Breiten der Gaußkerne in µm. Die ersten gelten je Kachel, die weiteren über das ganze Bild. */
export const SIGMAS_UM = [6, 14, 30, 60, 120, 240, 480, 960, 1920, 3840, 7680];
/** Bis zu dieser Breite (µm) wird in der Kachel gerechnet. */
export const LOCAL_UM = 60;

function gaussian(radius: number, sigma: number) {
  return Math.exp(-(radius * radius) / (2 * sigma * sigma)) / (2 * Math.PI * sigma * sigma);
}

/** Nichtnegative kleinste Quadrate durch Koordinatenabstieg. */
function nonNegative(a: number[][], b: number[]): number[] {
  const columns = a[0]!.length;
  const gram = Array.from({ length: columns }, (_, i) =>
    Array.from({ length: columns }, (_, j) => a.reduce((s, row) => s + row[i]! * row[j]!, 0)),
  );
  const rhs = Array.from({ length: columns }, (_, i) => a.reduce((s, row, r) => s + row[i]! * b[r]!, 0));
  const x = new Array<number>(columns).fill(0);
  for (let sweep = 0; sweep < 4000; sweep++) {
    let change = 0;
    for (let i = 0; i < columns; i++) {
      let sum = rhs[i]!;
      for (let j = 0; j < columns; j++) if (j !== i) sum -= gram[i]![j]! * x[j]!;
      const next = Math.max(0, sum / gram[i]![i]!);
      change = Math.max(change, Math.abs(next - x[i]!));
      x[i] = next;
    }
    if (change < 1e-12) break;
  }
  return x;
}

export interface Diffusion {
  /** Anteil des gestreuten Lichts. */
  scatter: number;
  /** Je Gaußkern: Breite in µm und Gewicht je Farbkanal, jeder Kanal summiert sich zu 1. */
  gaussians: { sigmaUm: number; weights: [number, number, number] }[];
}

const cache = new Map<string, Diffusion>();

/** Das Profil des Filters als Summe von Gaußkernen. Je Kanal summieren sich die Gewichte zu 1. */
export function diffusionOf(lens: Lens): Diffusion | null {
  if (!lens.family || lens.strength <= 0) return null;
  const scatter = scatterOf(lens.family, lens.strength);
  if (scatter <= 0) return null;
  const key = `${lens.family}|${lens.size}|${lens.warmth}`;
  let fit = cache.get(key);
  const bases = SIGMAS_UM.length;
  if (!fit) {
    const { channels } = profileOf(lens.family, lens.size, lens.warmth);
    const reach = Math.max(...channels[0]!.map((c) => c.lambda)) * 10;
    // Abstände, dicht in der Größenordnung, Zeilen nach r² gewichtet: gleiches Gewicht je Größenordnung.
    const radii = Array.from({ length: 90 }, (_, i) => 1.5 * (reach / 1.5) ** (i / 89));
    const matrix = radii.map((r) => SIGMAS_UM.map((s) => gaussian(r, s) * r * r));
    const weights = channels.map((list) => {
      const target = radii.map(
        (r) => list.reduce((s, { lambda, weight }) => s + (weight * Math.exp(-r / lambda)) / (2 * Math.PI * lambda ** 2), 0) * r * r,
      );
      const x = nonNegative(matrix, target);
      const total = x.reduce((a, b) => a + b, 0) || 1;
      return x.map((v) => v / total);
    });
    fit = {
      scatter: 0,
      gaussians: SIGMAS_UM.map((sigmaUm, i) => ({
        sigmaUm,
        weights: [weights[0]![i]!, weights[1]![i]!, weights[2]![i]!],
      })),
    };
    cache.set(key, fit);
    if (cache.size > 40) cache.delete(cache.keys().next().value!);
  }
  void bases;
  return { scatter, gaussians: fit.gaussians };
}
