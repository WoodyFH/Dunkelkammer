/**
 * Alles, was vor den Pixeln feststeht: Vergrößererlicht, Abzugsbelichtung,
 * Kennwerte für Halation, Korn und Farbraumkompression. Hängt an den Reglern
 * und wird nach jeder Änderung neu gerechnet.
 */
import type { DisplaySpace } from '../color/spaces.ts';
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

/** Zwischen den Presets strong, weak und no der Lichtschutzschicht. */
function halationAt(film: FilmData, value: number) {
  const { strong, weak, no } = film.halation.presets;
  const [from, to, t] = value <= 50 ? [strong, weak, value / 50] : [weak, no, (value - 50) / 50];
  const mix = (a: Triple, b: Triple) => a.map((v, i) => v + (b[i]! - v) * t) as Triple;
  return {
    strength: mix(from.strength, to.strength),
    firstSigmaUm: mix(from.firstSigmaUm, to.firstSigmaUm),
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
  const { common, film, paper } = data;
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
  if (paper) {
    // Licht des Vergrößerers hinter den Farbfiltern (Kodak-CC, 100 = Dichte 1).
    // Mehr Gelb macht den Abzug kühler, mehr Magenta grüner.
    const [c, m, y] = film.neutralFilters[paper.stock]!;
    const transmittance = [c, m - settings.tint, y - settings.warm].map((cc) => 10 ** (-cc / 100));
    for (let l = 0; l < WAVELENGTHS; l++) {
      if (!filmSide.valid[l]) continue;
      let light = common.enlargerIlluminant[l]!;
      for (let i = 0; i < 3; i++) {
        light *= 1 - (1 - common.dichroicFilters[l]![i]!) * (1 - transmittance[i]!);
      }
      for (let k = 0; k < 3; k++) paperLight[l * 3 + k] = light * paper.sensitivity[l]![k]!;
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

  const setup: FilmSetup = {
    film,
    inputToXyz: film.inputToXyz,
    lutSize: film.lutSize,
    tcLut: data.tcLut,
    // Die Automatik skaliert das Bild selbst, der Abzug kompensiert sie nicht.
    exposureFactor: 2 ** (filmEv + settings.autoExposureEv),
    gamma: options.pushProfile ? 1 : pushGamma(settings.pushStops),
    direct,
    filmLog: film.logExposure,
    curvesNormalized,
    curvesBeforeCouplers: flat(film.densityCurvesBeforeCouplers),
    curvesLayers: Float64Array.from(film.densityCurvesLayers.flat(2), (v) => v ?? 0),
    couplerMatrix: film.couplerMatrix,
    positive: film.type === 'positive',
    densityMax,
    filmSpectral: filmSide.values,
    paperLight,
    printFactor: 1,
    printLog: paper?.logExposure ?? [0, 1],
    printCurves: paper ? flat(paper.densityCurves) : new Float64Array(256 * 3),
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
    halation: halationAt(film, settings.halation),
    grainSize: settings.grainSize,
  };
  if (paper) setup.printFactor = midgrayFactor(setup, flat(film.densityCurves), filmEv);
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
