/**
 * Bearbeiten vor dem Film: Licht, Farbe und Details am linearen Foto. Das
 * Ergebnis ist das, was die Kamera hätte sehen sollen, der Film belichtet dann
 * dieses Bild. Alle Regler stehen auf −100 bis 100, null ändert nichts, und
 * zwar bitgenau, damit der Referenzvergleich bleibt.
 */
export interface Edit {
  contrast: number;
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  /** Plus macht wärmer. */
  temperature: number;
  /** Plus geht ins Magenta. */
  tint: number;
  saturation: number;
  /** Hebt vor allem blasse Farben. */
  vibrance: number;
  sharpness: number;
  /** Plus betont große Kontraste, minus glättet sie. */
  structure: number;
  colorNoise: number;
}

export const NO_EDIT: Edit = {
  contrast: 0,
  highlights: 0,
  shadows: 0,
  whites: 0,
  blacks: 0,
  temperature: 0,
  tint: 0,
  saturation: 0,
  vibrance: 0,
  sharpness: 0,
  structure: 0,
  colorNoise: 0,
};

export const EDIT_KEYS = Object.keys(NO_EDIT) as (keyof Edit)[];

type Triple = [number, number, number];

/** Das, was Shader und Modell rechnen. */
export interface Adjust {
  active: boolean;
  /** Weißabgleich als Verstärkung je Kanal im Arbeitsfarbraum. */
  gains: Triple;
  /** Kontrast, Lichter, Tiefen, Weiß, jeweils in der Spanne −1 bis 1. */
  tone: [number, number, number, number];
  /** Schwarz, Sättigung, Dynamik. */
  tone2: [number, number, number];
}

/** Stärke von Schärfe, Struktur und Farbrauschen, 0 bis 1. */
export interface Detail {
  sharpness: number;
  structure: number;
  colorNoise: number;
}

const LUMA: Triple = [0.2627, 0.678, 0.0593];
const MID = 0.184;
const REFERENCE_K = 6504;

/** Planck-Kurve nach Kim et al. als Farbort. */
function planck(kelvin: number): [number, number] {
  const t = kelvin;
  const x =
    t <= 4000
      ? -0.2661239e9 / t ** 3 - 0.2343589e6 / t ** 2 + 0.8776956e3 / t + 0.17991
      : -3.0258469e9 / t ** 3 + 2.1070379e6 / t ** 2 + 0.2226347e3 / t + 0.24039;
  const y =
    t <= 2222
      ? -1.1063814 * x ** 3 - 1.3481102 * x ** 2 + 2.18555832 * x - 0.20219683
      : t <= 4000
        ? -0.9549476 * x ** 3 - 1.37418593 * x ** 2 + 2.09137015 * x - 0.16748867
        : 3.081758 * x ** 3 - 5.8733867 * x ** 2 + 3.75112997 * x - 0.37001483;
  return [x, y];
}

/** Lineares Rec.2020 eines Schwarzkörpers bei dieser Temperatur, Y = 1. */
function lightOf(kelvin: number): Triple {
  const [x, y] = planck(kelvin);
  const X = x / y;
  const Z = (1 - x - y) / y;
  return [
    1.7166512 * X - 0.3556708 + -0.2533663 * Z,
    -0.6666844 * X + 1.6164812 + 0.0157685 * Z,
    0.0176399 * X - 0.0427706 + 0.9421031 * Z,
  ];
}

/** Verstärkung für die Wärme: Der Schieber verschiebt die angenommene Lichtfarbe in Mired. */
function gainsOf(temperature: number, tint: number): Triple {
  const mired = 1e6 / REFERENCE_K - temperature * 0.6;
  const kelvin = Math.min(25000, Math.max(2500, 1e6 / mired));
  const from = lightOf(REFERENCE_K);
  const to = lightOf(kelvin);
  const gains = from.map((v, i) => v / to[i]!) as Triple;
  gains[1] *= 2 ** (-(tint / 100) * 0.35);
  const norm = gains[0] * LUMA[0] + gains[1] * LUMA[1] + gains[2] * LUMA[2];
  return gains.map((g) => g / norm) as Triple;
}

/** Der Farbfilter vor dem Objektiv, nach dem Weißabgleich und mit gleicher Helligkeit. */
function withFilter(gains: Triple, mired: number): Triple {
  if (mired === 0) return gains;
  // Der Regler Temperatur verschiebt 0,6 Mired je Einheit, plus ist wärmer.
  const filter = gainsOf(mired / 0.6, 0);
  const mixed = gains.map((g, i) => g * filter[i]!) as Triple;
  const norm = mixed[0] * LUMA[0] + mixed[1] * LUMA[1] + mixed[2] * LUMA[2];
  return mixed.map((g) => g / norm) as Triple;
}

/** Die Tonkurve in Blendenstufen, Eingang und Ausgang bezogen auf Mittelgrau. */
function curveOf(s: number, [contrast, highlights, shadows, whites]: number[], blacks: number) {
  let t = s * (1 + contrast);
  t += highlights * 1.5 * smooth(-0.5, 2.5, s);
  t += shadows * 1.5 * (1 - smooth(-3.5, 0.5, s));
  t += whites * smooth(1, 3.5, s);
  t += blacks * (1 - smooth(-6, -2.5, s));
  return t;
}

/** Kleinste Steigung der Kurve. Unter null würde Helles dunkler als Dunkles. */
function lowestSlope(tone: number[], blacks: number): number {
  let low = Infinity;
  for (let s = -12; s < 8; s += 0.05) {
    low = Math.min(low, (curveOf(s + 0.05, tone, blacks) - curveOf(s, tone, blacks)) / 0.05);
  }
  return low;
}

/**
 * Hält die Kurve steigend. Bei extremen Mischungen werden die Regler für
 * Lichter, Tiefen, Weiß und Schwarz gemeinsam zurückgenommen, der Kontrast nie.
 */
function monotone(tone: [number, number, number, number], blacks: number) {
  const MIN = 0.12;
  if (lowestSlope(tone, blacks) >= MIN) return { tone, blacks };
  let low = 0;
  let high = 1;
  const scaled = (k: number): [number, number, number, number] => [
    tone[0],
    tone[1] * k,
    tone[2] * k,
    tone[3] * k,
  ];
  for (let i = 0; i < 20; i++) {
    const mid = (low + high) / 2;
    if (lowestSlope(scaled(mid), blacks * mid) >= MIN) low = mid;
    else high = mid;
  }
  return { tone: scaled(low), blacks: blacks * low };
}

/**
 * Licht und Farbe. `filterMired` ist ein Farbfilter vor dem Objektiv: Er wirkt wie
 * eine Verschiebung der Lichtfarbe, gleicht aber den Filterfaktor aus. Plus ist wärmer.
 */
export function adjustOf(edit: Edit, filterMired = 0): Adjust {
  const active =
    filterMired !== 0 ||
    edit.contrast !== 0 ||
    edit.highlights !== 0 ||
    edit.shadows !== 0 ||
    edit.whites !== 0 ||
    edit.blacks !== 0 ||
    edit.temperature !== 0 ||
    edit.tint !== 0 ||
    edit.saturation !== 0 ||
    edit.vibrance !== 0;
  const kept = monotone(
    [(edit.contrast / 100) * 0.6, edit.highlights / 100, edit.shadows / 100, edit.whites / 100],
    edit.blacks / 100,
  );
  return {
    active,
    gains: active ? withFilter(gainsOf(edit.temperature, edit.tint), filterMired) : [1, 1, 1],
    tone: kept.tone,
    tone2: [kept.blacks, edit.saturation / 100, edit.vibrance / 100],
  };
}

export function detailOf(edit: Edit): Detail {
  return {
    sharpness: Math.max(0, edit.sharpness) / 100,
    structure: edit.structure / 100,
    colorNoise: Math.max(0, edit.colorNoise) / 100,
  };
}

export const hasDetail = (detail: Detail) =>
  detail.sharpness !== 0 || detail.structure !== 0 || detail.colorNoise !== 0;

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Dieselbe Rechnung wie `adjustPixel` im Shader. */
export function adjustPixel(adjust: Adjust, rgb: Triple): Triple {
  if (!adjust.active) return rgb;
  const balanced = rgb.map((v, i) => Math.max(v * adjust.gains[i]!, 0)) as Triple;
  const luma = balanced[0] * LUMA[0] + balanced[1] * LUMA[1] + balanced[2] * LUMA[2];
  const y = Math.max(luma, 1e-6);
  const s = Math.log2(y / MID);
  const [contrast, highlights, shadows, whites] = adjust.tone;
  const [blacks, saturation, vibrance] = adjust.tone2;
  const t = curveOf(s, [contrast, highlights, shadows, whites], blacks);
  const factor = (MID * 2 ** t) / y;
  const toned = balanced.map((v) => v * factor) as Triple;
  const level = toned[0] * LUMA[0] + toned[1] * LUMA[1] + toned[2] * LUMA[2];
  const m = toned.map((v) => v - level);
  const chroma = Math.min(1, (2 * Math.hypot(m[0]!, m[1]!, m[2]!)) / Math.max(level, 1e-6));
  const k = Math.max(0, 1 + saturation + vibrance * (1 - chroma));
  return m.map((v) => Math.max(level + v * k, 0)) as Triple;
}
