/**
 * Alles, was vor den Pixeln feststeht: Vergrößererlicht, Abzugsbelichtung,
 * Kennwerte für Halation, Korn und Farbraumkompression. Hängt an den Reglern
 * und wird nach jeder Änderung neu gerechnet.
 */
import { FROM_REC2020, type DisplaySpace } from '../color/spaces.ts';
import { adjustOf, detailOf, NO_EDIT, type Adjust, type Detail, type Edit } from './adjust.ts';
import { focusOf, NO_FOCUS, type Focus, type FocusSetup } from './focus.ts';
import { NO_LENS, type Lens } from './lens.ts';
import { camConditions, type CamConditions } from './cam16.ts';
import type { FilmData, HalationPreset, Matrix, OutputData, StockData } from './data.ts';
import { developSimple, filmRaw, WAVELENGTHS } from './model.ts';

type Triple = [number, number, number];

export interface Settings {
  /** Lichtmenge auf dem Film in Blendenstufen. */
  exposureEv: number;
  /** Ergebnis der Belichtungsautomatik für das ganze Bild. */
  autoExposureEv: number;
  /** Unterbelichtung um so viele Stufen, dafür länger entwickelt. */
  pushStops: number;
  /** Fläche der Silberkristalle im Verhältnis zum Wert des Films. */
  grainSize: number;
  /** 0 = Preset „strong“, 50 = „weak“, 100 = „no“ der Lichtschutzschicht. */
  halation: number;
  /** Druckfarbe: kühl (−50) bis warm (+50), in CC-Einheiten am Gelbfilter. */
  warm: number;
  /** Druckfarbe: grün (−50) bis magenta (+50), in CC-Einheiten am Magentafilter. */
  tint: number;

  // ---- Expertenmodus, alle Faktoren 1 = wie im Profil ----
  /** Lange Kante des Filmformats in Millimetern. */
  formatMm: number;
  /** Papier statt des zum Film gehörenden. */
  paper?: string;
  /** Belichtung des Abzugs in Blendenstufen, mehr macht ihn dunkler. */
  printEv: number;
  /** Vorbelichtung des Papiers wie enlarger.preflash_exposure. */
  preflash: number;
  /** Stärke der DIR-Kuppler insgesamt. */
  couplers: number;
  /** Anteil zwischen den Schichten, er trägt die Sättigung. */
  saturation: number;
  /** Radius der Halation. */
  halationSize: number;
  /** Stärke der Schärfung beim Scan. */
  sharpen: number;
  /** Lichterschätzung in Stufen. Ohne Angabe nach dem Foto. */
  boostEv?: number;
  /** Nur Schwarz-Weiß: Steilheit des Abzugs, 1 = wie der Printfilm. */
  grade: number;
  /** Licht, Farbe und Details des Fotos vor dem Film. */
  edit: Edit;
  /** Fokus: scharfer Bereich, Unschärfe außen, Nachschärfen innen. */
  focus: Focus;
  /** Filter vor dem Objektiv: Diffusion und Farbfilter. */
  lens: Lens;
}

export const HALATION_AT: Record<HalationPreset, number> = { strong: 0, weak: 50, no: 100 };

export const NEUTRAL_SETTINGS: Settings = {
  exposureEv: 0,
  autoExposureEv: 0,
  pushStops: 0,
  grainSize: 1,
  halation: 0,
  warm: 0,
  tint: 0,
  formatMm: 35,
  printEv: 0,
  preflash: 0,
  couplers: 1,
  saturation: 1,
  halationSize: 1,
  sharpen: 1,
  grade: 1,
  edit: NO_EDIT,
  focus: NO_FOCUS,
  lens: NO_LENS,
};

/** Startwerte eines Films, mit der Lichtschutzschicht aus seinem Profil. */
export function defaultSettings(film: FilmData): Settings {
  return { ...NEUTRAL_SETTINGS, halation: HALATION_AT[film.antihalation] };
}

/**
 * Näherung: Steilheit je Push-Stufe, abgelesen an den Profilen von Portra 800,
 * Push 1 und Push 2 (mittlere Steigung zwischen log E −1 und 0,5). Für −1 der
 * Kehrwert der ersten Stufe.
 */
const PUSH_GAMMA: [number, number][] = [
  [-1, 1 / 1.17],
  [0, 1],
  [1, 1.17],
  [2, 1.25],
];

export function pushGamma(stops: number): number {
  const i = PUSH_GAMMA.findIndex(([at]) => stops <= at);
  if (i <= 0) return (i === 0 ? PUSH_GAMMA[0]! : PUSH_GAMMA.at(-1)!)[1];
  const [x0, y0] = PUSH_GAMMA[i - 1]!;
  const [x1, y1] = PUSH_GAMMA[i]!;
  return y0 + ((stops - x0) / (x1 - x0)) * (y1 - y0);
}

/**
 * Näherung: Wo der Sensor übersteuert ist, fehlt die wahre Helligkeit. Dann
 * hebt spektrafilms Lichterschätzung die hellsten Stellen um bis zu so viele
 * Stufen an, damit die Halation genug Licht bekommt.
 */
export const BOOST_EV = 2;

export interface FilmSetup {
  film: FilmData;
  inputToXyz: Matrix;
  lutSize: number;
  tcLut: Float32Array;
  exposureFactor: number;
  gamma: number;
  /** Achse der Filmkurven in log10(Belichtung). */
  filmLog: [number, number];
  curvesNormalized: Float64Array;
  curvesBeforeCouplers: Float64Array;
  /** Je Stützstelle und Teilschicht die Dichte der drei Farbschichten. */
  curvesLayers: Float64Array;
  couplerMatrix: Matrix;
  positive: boolean;
  densityMax: Triple;
  /** Je Wellenlänge vier Werte: Dichte der drei Schichten und des Trägers. */
  filmSpectral: Float64Array;
  /** Je Wellenlänge: Licht am Vergrößerer mal Empfindlichkeit der drei Papierschichten. */
  paperLight: Float64Array;
  /** Dichten der Druckfilter in CC (Cyan, Magenta, Gelb), ohne Maske. */
  printCc: Triple;
  /** Je Wellenlänge vier Werte: Durchlass der drei Filter ohne Dichte, dann die Lampe. */
  lamp: Float64Array;
  /** Je Wellenlänge: Empfindlichkeit der drei Papierschichten. */
  paperSensitivity: Float64Array;
  /** Die Druckfilter lassen sich je Pixel verschieben, bei Schwarz-Weiß nicht. */
  filter: boolean;
  /** Belichtet ein neutrales Mittelgrau wieder zu Mittelgrau. */
  printFactor: number;
  printLog: [number, number];
  printCurves: Float64Array;
  paperSpectral: Float64Array;
  /** Je Wellenlänge: Betrachtungslicht mal Normalbeobachter, auf Y = 1 normiert. */
  scanLight: Float64Array;
  xyzToRgb: Matrix;
  /** Dia: ohne Abzug direkt gescannt. */
  direct: boolean;
  /** XYZ des Betrachtungslichts, für das Streulicht auf dem Abzug. */
  viewingWhite: Triple;
  output: OutputData;
  maxChroma: Float32Array;
  cam: CamConditions;
  knee: Triple;
  lightnessKnee: Triple;
  halation: { strength: Triple; firstSigmaUm: Triple };
  grainSize: number;
  /** Licht, das die Vorbelichtung dem Papier gibt. */
  preflash: Triple;
  /** Lange Kante des Films in Mikrometern. */
  longUm: number;
  unsharpAmount: number;
  /** Arbeitsfarbraum zur Ausgabe, für die Ansicht ohne Film. */
  neutral: Matrix;
  /** Licht und Farbe, gerechnet je Pixel vor dem Film. */
  adjust: Adjust;
  /** Schärfe, Struktur und Farbrauschen, gerechnet über Nachbarn. */
  detail: Detail;
  /** Objektivunschärfe und Nachschärfen nach Bereich. */
  focus: FocusSetup;
  /** Filter vor dem Objektiv. Der Farbfilter steckt schon in `adjust`. */
  lens: Lens;
  /** Eine Silberschicht, das Korn ist in allen Kanälen dasselbe. */
  bw: boolean;
  /** Push-Stufe, sie wählt bei manchen Filmen die Kurven. */
  push: number;
}

const flat = (rows: (number | null)[][]) => Float64Array.from(rows.flat(), (v) => v ?? 0);

/** Dichten zu vier Werten je Wellenlänge, fehlende Messwerte als Maske. */
function spectral(channel: (number | null)[][], base: (number | null)[]) {
  const values = new Float64Array(WAVELENGTHS * 4);
  const valid = new Uint8Array(WAVELENGTHS);
  for (let l = 0; l < WAVELENGTHS; l++) {
    const row = [...channel[l]!, base[l]!];
    valid[l] = row.every((v) => v !== null) ? 1 : 0;
    row.forEach((v, c) => (values[l * 4 + c] = v ?? 0));
  }
  return { values, valid };
}

/**
 * Gradation: die Papierkurve um das Mittelgrau (log E 0) steiler oder flacher.
 */
function graded(curves: Float64Array, [lo, hi]: [number, number], grade: number): Float64Array {
  if (grade === 1) return curves;
  const n = curves.length / 3;
  const out = new Float64Array(curves.length);
  for (let i = 0; i < n; i++) {
    const x = (lo + ((hi - lo) * i) / (n - 1)) * grade;
    const at = Math.min(Math.max(((x - lo) / (hi - lo)) * (n - 1), 0), n - 1);
    const a = Math.min(Math.floor(at), n - 2);
    for (let c = 0; c < 3; c++) {
      out[i * 3 + c] = curves[a * 3 + c]! + (at - a) * (curves[(a + 1) * 3 + c]! - curves[a * 3 + c]!);
    }
  }
  return out;
}

/**
 * Kuppler mit anderer Stärke. Die Kurven vor den Kupplern werden dann neu
 * bestimmt wie in compute_density_curves_before_dir_couplers, damit ein
 * Graukeil gleich bleibt.
 */
function couplersAt(film: FilmData, amount: number, saturation: number) {
  if (amount === 1 && saturation === 1) {
    return { matrix: film.couplerMatrix, before: flat(film.densityCurvesBeforeCouplers) };
  }
  const matrix = film.couplerMatrix.map((row, donor) =>
    row.map((v, receiver) => v * amount * (donor === receiver ? 1 : saturation)),
  ) as Matrix;

  const curves = film.densityCurvesNormalized.map((row) => row.map((v) => v ?? NaN));
  const n = curves.length;
  const [lo, hi] = film.logExposure;
  const axis = Array.from({ length: n }, (_, i) => lo + ((hi - lo) * i) / (n - 1));
  const positive = film.type === 'positive';
  const max = [0, 1, 2].map((k) => Math.max(...curves.map((r) => r[k]!).filter(Number.isFinite)));
  const before = new Float64Array(n * 3);
  for (let c = 0; c < 3; c++) {
    const shifted = axis.map((x, i) => {
      let inhibitor = 0;
      for (let k = 0; k < 3; k++) {
        const density = curves[i]![k]!;
        inhibitor += (positive ? max[k]! - density : density) * matrix[k]![c]!;
      }
      return x - inhibitor;
    });
    for (let i = 0; i < n; i++) {
      const value = interpolate(axis[i]!, shifted, curves, c);
      before[i * 3 + c] = Number.isFinite(value) ? value : 0;
    }
  }
  return { matrix, before };
}

/** np.interp auf der Spalte c, außerhalb mit den Randwerten. */
function interpolate(x: number, xs: number[], ys: number[][], c: number): number {
  const last = xs.length - 1;
  if (x <= xs[0]!) return ys[0]![c]!;
  if (x >= xs[last]!) return ys[last]![c]!;
  let a = 0;
  let b = last;
  while (b - a > 1) {
    const mid = (a + b) >> 1;
    if (xs[mid]! <= x) a = mid;
    else b = mid;
  }
  return ys[a]![c]! + ((x - xs[a]!) / (xs[b]! - xs[a]!)) * (ys[b]![c]! - ys[a]![c]!);
}

/** Zwischen den Presets strong, weak und no der Lichtschutzschicht. */
function halationAt(film: FilmData, value: number, size: number) {
  const { strong, weak, no } = film.halation.presets;
  const [from, to, t] = value <= 50 ? [strong, weak, value / 50] : [weak, no, (value - 50) / 50];
  const mix = (a: Triple, b: Triple) => a.map((v, i) => v + (b[i]! - v) * t) as Triple;
  return {
    strength: mix(from.strength, to.strength),
    firstSigmaUm: mix(from.firstSigmaUm, to.firstSigmaUm).map((v) => v * size) as Triple,
  };
}

export interface Options {
  /** Die Daten stammen aus einem echten Push-Profil, ohne Gamma-Näherung. */
  pushProfile?: boolean;
}

export function prepare(
  data: StockData,
  space: DisplaySpace,
  settings: Settings,
  options: Options = {},
): FilmSetup {
  const { common, paper } = data;
  // Gibt es für diese Push-Stufe eine echte Entwicklungszeit, gelten ihre Kurven.
  const development = data.film.development?.[settings.pushStops];
  const film = development ? { ...data.film, ...development } : data.film;
  const bw = film.bw === true;
  const direct = paper === null;
  const filmSide = spectral(film.channelDensity, film.baseDensity);
  // Gescannt wird der Abzug, beim Dia der Film selbst.
  const scanned = paper ?? film;
  const scanSide = spectral(scanned.channelDensity, scanned.baseDensity);
  // Push ist Unterbelichtung, die der Abzug wie jede Belichtung ausgleicht. Beim
  // Dia gleicht das längere Entwickeln selbst aus, deshalb ändert sich dort nur
  // die Steilheit (Näherung).
  const filmEv = settings.exposureEv - (direct ? 0 : settings.pushStops);

  const paperLight = new Float64Array(WAVELENGTHS * 3);
  const printCc: Triple = [0, 0, 0];
  const lamp = new Float64Array(WAVELENGTHS * 4);
  const paperSensitivity = new Float64Array(WAVELENGTHS * 3);
  if (paper) {
    // Licht des Vergrößerers hinter den Farbfiltern (Kodak-CC, 100 = Dichte 1).
    // Mehr Gelb macht den Abzug kühler, mehr Magenta grüner.
    const [c, m, y] = film.neutralFilters[paper.stock]!;
    printCc.splice(0, 3, c, m - (bw ? 0 : settings.tint), y - (bw ? 0 : settings.warm));
    const transmittance = printCc.map((cc) => 10 ** (-cc / 100));
    for (let l = 0; l < WAVELENGTHS; l++) {
      if (!filmSide.valid[l]) continue;
      let light = common.enlargerIlluminant[l]!;
      for (let i = 0; i < 3; i++) {
        light *= 1 - (1 - common.dichroicFilters[l]![i]!) * (1 - transmittance[i]!);
        lamp[l * 4 + i] = common.dichroicFilters[l]![i]!;
      }
      lamp[l * 4 + 3] = common.enlargerIlluminant[l]!;
      for (let k = 0; k < 3; k++) {
        paperLight[l * 3 + k] = light * paper.sensitivity[l]![k]!;
        paperSensitivity[l * 3 + k] = paper.sensitivity[l]![k]!;
      }
    }
  }

  const scanLight = new Float64Array(WAVELENGTHS * 3);
  let normalization = 0;
  for (let l = 0; l < WAVELENGTHS; l++) {
    normalization += scanned.viewingIlluminant[l]! * common.cmfs[l]![1]!;
  }
  const viewingWhite: Triple = [0, 0, 0];
  for (let l = 0; l < WAVELENGTHS; l++) {
    for (let k = 0; k < 3; k++) {
      const value = (scanned.viewingIlluminant[l]! * common.cmfs[l]![k]!) / normalization;
      viewingWhite[k]! += value;
      if (scanSide.valid[l]) scanLight[l * 3 + k] = value;
    }
  }

  const curvesNormalized = flat(film.densityCurvesNormalized);
  const densityMax = [0, 1, 2].map((k) =>
    Math.max(...film.densityCurvesNormalized.map((row) => row[k] ?? 0)),
  ) as Triple;

  const couplers = couplersAt(film, settings.couplers, settings.saturation);

  const setup: FilmSetup = {
    film,
    inputToXyz: film.inputToXyz,
    lutSize: film.lutSize,
    tcLut: data.tcLut,
    // Die Automatik skaliert das Bild selbst, der Abzug kompensiert sie nicht.
    exposureFactor: 2 ** (filmEv + settings.autoExposureEv),
    gamma: options.pushProfile || development ? 1 : pushGamma(settings.pushStops),
    bw,
    push: settings.pushStops,
    adjust: adjustOf(settings.edit, settings.lens.mired),
    detail: detailOf(settings.edit),
    focus: focusOf(settings.focus),
    lens: settings.lens,
    neutral: [0, 1, 2].map((r) => FROM_REC2020[space].slice(r * 3, r * 3 + 3)) as Matrix,
    direct,
    filmLog: film.logExposure,
    curvesNormalized,
    curvesBeforeCouplers: couplers.before,
    curvesLayers: Float64Array.from(film.densityCurvesLayers.flat(2), (v) => v ?? 0),
    couplerMatrix: couplers.matrix,
    positive: film.type === 'positive',
    densityMax,
    filmSpectral: filmSide.values,
    paperLight,
    printCc,
    lamp,
    paperSensitivity,
    filter: paper !== null && !bw,
    printFactor: 1,
    printLog: paper?.logExposure ?? [0, 1],
    printCurves: paper
      ? graded(flat(paper.densityCurves), paper.logExposure, bw ? settings.grade : 1)
      : new Float64Array(256 * 3),
    paperSpectral: scanSide.values,
    scanLight,
    xyzToRgb: scanned.xyzToOutput[space],
    viewingWhite,
    output: common.output[space],
    maxChroma: data.maxChroma,
    cam: camConditions(
      common.output[space].whiteXyz,
      common.adaptingLuminance,
      common.backgroundLuminance,
    ),
    knee: common.gamut.knee,
    lightnessKnee: common.gamut.lightness,
    halation: halationAt(film, settings.halation, settings.halationSize),
    grainSize: settings.grainSize,
    preflash: [0, 0, 0],
    longUm: settings.formatMm * 1000,
    unsharpAmount: film.unsharpMask[1] * settings.sharpen,
  };
  if (paper) {
    // Der Abzug gleicht nur die Unterbelichtung beim Push aus, nicht den
    // Regler „Belichtung“.
    const exposure = 2 ** settings.printEv;
    setup.printFactor =
      midgrayFactor(setup, flat(film.densityCurves), -settings.pushStops) * exposure;
    if (settings.preflash > 0) {
      // Gleichmäßiges Licht durch den unbelichteten Träger des Negativs, ohne
      // die Regler für die Druckfarbe (wie spektrafilm).
      const neutral = film.neutralFilters[paper.stock]!.map((cc) => 10 ** (-cc / 100));
      for (let l = 0; l < WAVELENGTHS; l++) {
        if (!filmSide.valid[l]) continue;
        let light = common.enlargerIlluminant[l]! * 10 ** -filmSide.values[l * 4 + 3]!;
        for (let i = 0; i < 3; i++) {
          light *= 1 - (1 - common.dichroicFilters[l]![i]!) * (1 - neutral[i]!);
        }
        for (let k = 0; k < 3; k++) {
          setup.preflash[k]! += light * paper.sensitivity[l]![k]! * settings.preflash * exposure;
        }
      }
    }
  }
  return setup;
}

/**
 * Belichtungsfaktor des Abzugs: Ein Mittelgrau, mit derselben Korrektur wie der
 * Film belichtet, landet auf dem Papier bei einem geometrischen Mittel von 1.
 */
function midgrayFactor(setup: FilmSetup, filmCurves: Float64Array, exposureEv: number): number {
  const gray = 0.184 * 2 ** exposureEv;
  const raw = filmRaw(setup, gray, gray, gray);
  const density = developSimple(setup, filmCurves, raw.map((v) => Math.log10(v + 1e-10)));

  const print = [0, 0, 0];
  for (let l = 0; l < WAVELENGTHS; l++) {
    const total =
      density[0]! * setup.filmSpectral[l * 4]! +
      density[1]! * setup.filmSpectral[l * 4 + 1]! +
      density[2]! * setup.filmSpectral[l * 4 + 2]! +
      setup.filmSpectral[l * 4 + 3]!;
    const transmitted = 10 ** -total;
    for (let k = 0; k < 3; k++) print[k]! += transmitted * setup.paperLight[l * 3 + k]!;
  }
  const logMean = print.reduce((sum, v) => sum + Math.log(Math.max(v, 1e-10)), 0) / 3;
  return 1 / Math.exp(logMean);
}
