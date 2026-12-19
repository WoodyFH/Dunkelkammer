/**
 * Das Filmmodell Pixel für Pixel in doppelter Genauigkeit, nach spektrafilm
 * (runtime/stages/filming.py, printing.py, scanning.py). Die App rechnet die
 * Bilder im Shader (shader.ts). Diese Fassung liefert die Konstanten und dient
 * als Vergleich in den Tests. Ohne Korn, Streuung, Halation und Glare.
 */
import { adjustPixel } from './adjust.ts';
import { encodeSrgb } from '../color/spaces.ts';
import { multiply, ucsToXyz, xyzToUcs } from './cam16.ts';
import type { FilmSetup } from './setup.ts';

type Triple = [number, number, number];

export const WAVELENGTHS = 81;

export interface Taps {
  log_e_film: Triple;
  cmy_film: Triple;
  log_e_print: Triple;
  cmy_print: Triple;
  rgb_out: Triple;
}

/** Mitchell-Netravali mit B = C = 1/3. */
function mitchell(t: number): number {
  const x = Math.abs(t);
  if (x < 1) return (7 * x ** 3 - 12 * x ** 2 + 16 / 3) / 6;
  if (x < 2) return ((-7 / 3) * x ** 3 + 12 * x ** 2 - 20 * x + 32 / 3) / 6;
  return 0;
}

/** Kubische Abfrage der Spektraltabelle mit gespiegelten Rändern. */
function lookupTc(setup: FilmSetup, tx: number, ty: number): Triple {
  const n = setup.lutSize;
  const cell = (t: number) => {
    const x = Math.min(n - 1, Math.max(0, t * (n - 1)));
    const base = x >= n - 1 ? n - 2 : Math.floor(x);
    return { base, weights: [1, 0, -1, -2].map((o) => mitchell(x - base + o)) };
  };
  const reflect = (i: number) => (i < 0 ? -i : i >= n ? 2 * (n - 1) - i : i);
  const u = cell(tx);
  const v = cell(ty);
  const out: Triple = [0, 0, 0];
  let sum = 0;
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      const weight = u.weights[i]! * v.weights[j]!;
      const at = (reflect(u.base - 1 + i) * n + reflect(v.base - 1 + j)) * 3;
      sum += weight;
      for (let c = 0; c < 3; c++) out[c]! += weight * setup.tcLut[at + c]!;
    }
  }
  return out.map((value) => value / sum) as Triple;
}

/** Belichtung der drei Filmschichten durch ein lineares Rec.2020-Pixel. */
export function filmRaw(setup: FilmSetup, r: number, g: number, b: number): Triple {
  const [x, y, z] = multiply(setup.inputToXyz, [r, g, b]);
  const sum = x + y + z;
  const cx = x / Math.max(sum, 1e-10);
  const cy = y / Math.max(sum, 1e-10);
  // Dreieckige auf quadratische Koordinaten der Tabelle.
  const ty = Math.min(1, Math.max(0, cy / Math.max(1 - cx, 1e-10)));
  const tx = Math.min(1, Math.max(0, (1 - cx) ** 2));
  return lookupTc(setup, tx, ty).map((v) => v * sum) as Triple;
}

/** Lineare Interpolation auf der gleichmäßigen Achse der Kurven, Ränder gehalten. */
function curve(
  table: Float64Array,
  channel: number,
  value: number,
  [lo, hi]: [number, number],
): number {
  const last = table.length / 3 - 1;
  const position = Math.min(last, Math.max(0, ((value - lo) / (hi - lo)) * last));
  const i = Math.min(last - 1, Math.floor(position));
  const f = position - i;
  return table[i * 3 + channel]! * (1 - f) + table[(i + 1) * 3 + channel]! * f;
}

export function developSimple(setup: FilmSetup, table: Float64Array, log: number[]): Triple {
  // Steilere Entwicklung staucht die Achse, deshalb mal Gamma.
  return [0, 1, 2].map((c) => curve(table, c, log[c]! * setup.gamma, setup.filmLog)) as Triple;
}

/** Entwicklung mit DIR-Kupplern: dichte Schichten hemmen sich und die anderen. */
function developFilm(setup: FilmSetup, log: Triple): Triple {
  const density = developSimple(setup, setup.curvesNormalized, log);
  const silver = setup.positive
    ? (density.map((d, c) => setup.densityMax[c]! - d) as Triple)
    : density;
  const corrected = [0, 1, 2].map(
    (m) => log[m]! - [0, 1, 2].reduce((s, k) => s + silver[k]! * setup.couplerMatrix[k]![m]!, 0),
  );
  return developSimple(setup, setup.curvesBeforeCouplers, corrected);
}

/** Licht durch ein Farbmaterial, gewichtet mit drei Spektren. */
function throughDyes(density: Triple, spectral: Float64Array, weights: Float64Array): Triple {
  const out: Triple = [0, 0, 0];
  for (let l = 0; l < WAVELENGTHS; l++) {
    const total =
      density[0] * spectral[l * 4]! +
      density[1] * spectral[l * 4 + 1]! +
      density[2] * spectral[l * 4 + 2]! +
      spectral[l * 4 + 3]!;
    const transmitted = 10 ** -total;
    for (let k = 0; k < 3; k++) out[k]! += transmitted * weights[l * 3 + k]!;
  }
  return out;
}

const log10Safe = (v: number) => Math.log10(Math.max(v, 0) + 1e-10);

/** Sanfter Übergang: unterhalb der Schwelle unverändert, darüber zum Grenzwert hin. */
function reinhard(d: number, [threshold, limit, power]: Triple): number {
  if (d <= threshold) return d;
  const scale = limit - threshold;
  const x = (d - threshold) / scale;
  return threshold + (scale * x) / (1 + x ** power) ** (1 / power);
}

function maxChroma(setup: FilmSetup, lightness: number, hue: number): number {
  const [lo, hi, count] = setup.output.lightnessGrid;
  const hues = setup.output.hueCount;
  const h = (hue + Math.PI) / ((2 * Math.PI) / hues);
  const h0 = ((Math.floor(h) % hues) + hues) % hues;
  const h1 = (h0 + 1) % hues;
  const hf = h - Math.floor(h);
  const l = ((Math.min(hi, Math.max(lo, lightness)) - lo) / (hi - lo)) * (count - 1);
  const l0 = Math.min(count - 2, Math.max(0, Math.floor(l)));
  const lf = l - l0;
  const at = (i: number, j: number) => setup.maxChroma[i * hues + j]!;
  return (
    at(l0, h0) * (1 - lf) * (1 - hf) +
    at(l0, h1) * (1 - lf) * hf +
    at(l0 + 1, h0) * lf * (1 - hf) +
    at(l0 + 1, h1) * lf * hf
  );
}

/** Holt Farben außerhalb des Zielfarbraums herein (CAM16-UCS). */
function compressGamut(setup: FilmSetup, rgb: Triple): Triple {
  const [jp, ap, bp] = xyzToUcs(multiply(setup.output.rgbToXyz, rgb), setup.cam);
  const white = setup.output.whiteJp;
  const lightness = reinhard(jp / white, setup.lightnessKnee) * white;
  const chroma = Math.hypot(ap, bp);
  const hue = Math.atan2(bp, ap);
  const limit = Math.max(maxChroma(setup, lightness, hue), 1e-9);
  const next = reinhard(chroma / limit, setup.knee) * limit;
  const xyz = ucsToXyz([lightness, next * Math.cos(hue), next * Math.sin(hue)], setup.cam);
  return multiply(setup.output.xyzToRgb, xyz);
}

export function developPixel(setup: FilmSetup, r: number, g: number, b: number): Taps {
  const raw = filmRaw(setup, ...adjustPixel(setup.adjust, [r, g, b]));
  const logFilm = raw.map((v) => log10Safe(v * setup.exposureFactor)) as Triple;
  const cmyFilm = developFilm(setup, logFilm);
  if (setup.direct) {
    // Dia: ohne Abzug direkt gescannt.
    return {
      log_e_film: logFilm,
      cmy_film: cmyFilm,
      log_e_print: [0, 0, 0],
      cmy_print: [0, 0, 0],
      rgb_out: scan(setup, cmyFilm),
    };
  }

  const printRaw = throughDyes(cmyFilm, setup.filmSpectral, setup.paperLight);
  const logPrint = printRaw.map((v, c) =>
    log10Safe(10 ** log10Safe(v * setup.printFactor + setup.preflash[c]!)),
  ) as Triple;
  const cmyPrint = [0, 1, 2].map((c) =>
    curve(setup.printCurves, c, logPrint[c]!, setup.printLog),
  ) as Triple;

  return {
    log_e_film: logFilm,
    cmy_film: cmyFilm,
    log_e_print: logPrint,
    cmy_print: cmyPrint,
    rgb_out: scan(setup, cmyPrint),
  };
}

/** Das Farbmaterial (Abzug oder Dia) ansehen und in den Ausgabefarbraum bringen. */
function scan(setup: FilmSetup, density: Triple): Triple {
  const xyz = throughDyes(density, setup.paperSpectral, setup.scanLight).map(
    (v) => 10 ** log10Safe(v),
  ) as Triple;
  const rgb = compressGamut(setup, multiply(setup.xyzToRgb, xyz));
  return rgb.map((v) => encodeSrgb(v)) as Triple;
}
