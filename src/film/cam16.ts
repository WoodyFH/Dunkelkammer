/**
 * CAM16-UCS (Li und andere, 2017) unter festen Betrachtungsbedingungen, mit der
 * Umgebung „Average“. Wie in colour-science, XYZ mit Weiß bei Y = 1.
 * Gebraucht für die Farbraumkompression der Ausgabe.
 */
type Triple = [number, number, number];

const M16: readonly Triple[] = [
  [0.401288, 0.650173, -0.051461],
  [-0.250268, 1.204414, 0.045854],
  [-0.002079, 0.048952, 0.953127],
];

export const M16_INVERSE: readonly Triple[] = invert(M16);

export interface CamConditions {
  /** Anpassung an das Weiß je Zapfenkanal. */
  adaptation: Triple;
  /** Helligkeitsfaktor F_L. */
  luminance: number;
  nbb: number;
  /** Exponent c · z. */
  exponent: number;
  chromaBase: number;
  /** Achromatische Antwort des Weißpunkts. */
  white: number;
}

const SURROUND = { f: 1, c: 0.69, nc: 1 };

export function camConditions(white: Triple, la: number, yb: number): CamConditions {
  const xyz = white.map((v) => v * 100) as Triple;
  const yw = xyz[1];
  const rgbW = multiply(M16, xyz);
  const d = Math.min(1, Math.max(0, SURROUND.f * (1 - (1 / 3.6) * Math.exp((-la - 42) / 92))));
  const adaptation = rgbW.map((v) => (d * yw) / v + 1 - d) as Triple;
  const k = 1 / (5 * la + 1);
  const luminance = 0.2 * k ** 4 * (5 * la) + 0.1 * (1 - k ** 4) ** 2 * Math.cbrt(5 * la);
  const n = yb / yw;
  const nbb = 0.725 * n ** -0.2;
  const conditions = {
    adaptation,
    luminance,
    nbb,
    exponent: SURROUND.c * (1.48 + Math.sqrt(n)),
    chromaBase: (1.64 - 0.29 ** n) ** 0.73,
    white: 0,
  };
  const [r, g, b] = rgbW.map((v, i) => compress(v * adaptation[i]!, luminance)) as Triple;
  conditions.white = (2 * r + g + b / 20 - 0.305) * nbb;
  return conditions;
}

function compress(value: number, luminance: number): number {
  const p = ((luminance * Math.abs(value)) / 100) ** 0.42;
  return (400 * Math.sign(value) * p) / (27.13 + p) + 0.1;
}

function expand(value: number, luminance: number): number {
  const x = value - 0.1;
  const magnitude = Math.abs(x);
  return (
    Math.sign(x) * (100 / luminance) * ((27.13 * magnitude) / (400 - magnitude)) ** (1 / 0.42)
  );
}

/** XYZ (Weiß bei Y = 1) nach J', a', b'. */
export function xyzToUcs(xyz: Triple, cam: CamConditions): Triple {
  const rgb = multiply(M16, xyz.map((v) => v * 100) as Triple);
  const [r, g, b] = rgb.map((v, i) => compress(v * cam.adaptation[i]!, cam.luminance)) as Triple;
  const a = r - (12 * g) / 11 + b / 11;
  const bb = (r + g - 2 * b) / 9;
  const hue = Math.atan2(bb, a);
  const achromatic = (2 * r + g + b / 20 - 0.305) * cam.nbb;
  const j = 100 * Math.sign(achromatic) * Math.abs(achromatic / cam.white) ** cam.exponent;
  const eccentricity = 0.25 * (Math.cos(hue + 2) + 3.8);
  const t =
    ((50000 / 13) * SURROUND.nc * cam.nbb * eccentricity * Math.hypot(a, bb)) /
    (r + g + (21 * b) / 20);
  const chroma =
    Math.sign(t) * Math.abs(t) ** 0.9 * Math.sqrt(Math.abs(j) / 100) * cam.chromaBase;
  const colorfulness = chroma * cam.luminance ** 0.25;
  const jp = (1.7 * j) / (1 + 0.007 * j);
  const mp = Math.log1p(0.0228 * colorfulness) / 0.0228;
  return [jp, mp * Math.cos(hue), mp * Math.sin(hue)];
}

export function ucsToXyz([jp, ap, bp]: Triple, cam: CamConditions): Triple {
  const colorfulness = Math.expm1(0.0228 * Math.hypot(ap, bp)) / 0.0228;
  const hue = Math.atan2(bp, ap);
  const j = jp / (1.7 - 0.007 * jp);
  const chroma = colorfulness / cam.luminance ** 0.25;
  const jScale = Math.sqrt(Math.max(j, 1e-12) / 100);
  const t = (Math.max(chroma, 0) / (jScale * cam.chromaBase)) ** (1 / 0.9);
  const eccentricity = 0.25 * (Math.cos(hue + 2) + 3.8);
  const achromatic = cam.white * Math.sign(j) * Math.abs(j / 100) ** (1 / cam.exponent);
  const p2 = achromatic / cam.nbb + 0.305;
  const p3 = 21 / 20;

  let a = 0;
  let b = 0;
  if (t > 1e-12) {
    const p1 = ((50000 / 13) * SURROUND.nc * cam.nbb * eccentricity) / t;
    const sin = Math.sin(hue);
    const cos = Math.cos(hue);
    const n = p2 * (2 + p3) * (460 / 1403);
    if (Math.abs(sin) >= Math.abs(cos)) {
      b =
        n /
        (p1 / sin +
          (2 + p3) * (220 / 1403) * (cos / sin) -
          27 / 1403 +
          p3 * (6300 / 1403));
      a = (b * cos) / sin;
    } else {
      a =
        n /
        (p1 / cos +
          (2 + p3) * (220 / 1403) -
          (27 / 1403 - p3 * (6300 / 1403)) * (sin / cos));
      b = (a * sin) / cos;
    }
  }

  const r = (460 * p2 + 451 * a + 288 * b) / 1403;
  const g = (460 * p2 - 891 * a - 261 * b) / 1403;
  const bl = (460 * p2 - 220 * a - 6300 * b) / 1403;
  const cone = [r, g, bl].map(
    (v, i) => expand(v, cam.luminance) / cam.adaptation[i]!,
  ) as Triple;
  return multiply(M16_INVERSE, cone).map((v) => v / 100) as Triple;
}

export function multiply(m: readonly Triple[], v: Triple): Triple {
  return m.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]) as Triple;
}

function invert(m: readonly Triple[]): Triple[] {
  const [[a, b, c], [d, e, f], [g, h, i]] = m as [Triple, Triple, Triple];
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  return [
    [(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det],
    [(f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det],
    [(d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det],
  ];
}
