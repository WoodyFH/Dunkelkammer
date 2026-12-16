/**
 * Alles, was vor den Pixeln feststeht: Vergrößererlicht, neutrale Belichtung
 * des Abzugs und die Kennwerte für die Farbraumkompression. Hängt an den
 * Reglern und wird nach jeder Änderung neu gerechnet.
 */
import type { DisplaySpace } from '../color/spaces.ts';
import { camConditions, type CamConditions } from './cam16.ts';
import type { Matrix, OutputData, StockData } from './data.ts';
import { filmRaw, developSimple, WAVELENGTHS } from './model.ts';

export interface Settings {
  /** Lichtmenge auf dem Film in Blendenstufen. */
  exposureEv: number;
  /** Ergebnis der Belichtungsautomatik für das ganze Bild. */
  autoExposureEv: number;
  /** Verschiebung am Gelb- und Magentafilter in CC-Einheiten. */
  yellowShift: number;
  magentaShift: number;
}

export const NEUTRAL_SETTINGS: Settings = {
  exposureEv: 0,
  autoExposureEv: 0,
  yellowShift: 0,
  magentaShift: 0,
};

export interface FilmSetup {
  inputToXyz: Matrix;
  lutSize: number;
  tcLut: Float32Array;
  exposureFactor: number;
  /** Achse der Filmkurven in log10(Belichtung). */
  filmLog: [number, number];
  curvesNormalized: Float64Array;
  curvesBeforeCouplers: Float64Array;
  couplerMatrix: Matrix;
  positive: boolean;
  densityMax: [number, number, number];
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
  output: OutputData;
  maxChroma: Float32Array;
  cam: CamConditions;
  knee: [number, number, number];
  lightnessKnee: [number, number, number];
}

const flat = (rows: (number | null)[][]) =>
  Float64Array.from(rows.flat(), (v) => v ?? 0);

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

export function prepare(data: StockData, space: DisplaySpace, settings: Settings): FilmSetup {
  const { common, film, paper } = data;
  const filmSide = spectral(film.channelDensity, film.baseDensity);
  const paperSide = spectral(paper.channelDensity, paper.baseDensity);

  // Licht des Vergrößerers hinter den Farbfiltern (Kodak-CC, 100 = Dichte 1).
  const [c, m, y] = film.neutralFiltersCmy;
  const transmittance = [c, m + settings.magentaShift, y + settings.yellowShift].map(
    (cc) => 10 ** (-cc / 100),
  );
  const paperLight = new Float64Array(WAVELENGTHS * 3);
  for (let l = 0; l < WAVELENGTHS; l++) {
    if (!filmSide.valid[l]) continue;
    let light = common.enlargerIlluminant[l]!;
    for (let i = 0; i < 3; i++) {
      light *= 1 - (1 - common.dichroicFilters[l]![i]!) * (1 - transmittance[i]!);
    }
    for (let k = 0; k < 3; k++) paperLight[l * 3 + k] = light * paper.sensitivity[l]![k]!;
  }

  const scanLight = new Float64Array(WAVELENGTHS * 3);
  let normalization = 0;
  for (let l = 0; l < WAVELENGTHS; l++) {
    normalization += paper.viewingIlluminant[l]! * common.cmfs[l]![1]!;
  }
  for (let l = 0; l < WAVELENGTHS; l++) {
    if (!paperSide.valid[l]) continue;
    for (let k = 0; k < 3; k++) {
      scanLight[l * 3 + k] =
        (paper.viewingIlluminant[l]! * common.cmfs[l]![k]!) / normalization;
    }
  }

  const curvesNormalized = flat(film.densityCurvesNormalized);
  const densityMax = [0, 1, 2].map((k) =>
    Math.max(...film.densityCurvesNormalized.map((row) => row[k] ?? 0)),
  ) as [number, number, number];

  const setup: FilmSetup = {
    inputToXyz: film.inputToXyz,
    lutSize: film.lutSize,
    tcLut: data.tcLut,
    // Die Automatik skaliert das Bild selbst, der Abzug kompensiert sie nicht.
    exposureFactor: 2 ** (settings.exposureEv + settings.autoExposureEv),
    filmLog: film.logExposure,
    curvesNormalized,
    curvesBeforeCouplers: flat(film.densityCurvesBeforeCouplers),
    couplerMatrix: film.couplerMatrix,
    positive: film.type === 'positive',
    densityMax,
    filmSpectral: filmSide.values,
    paperLight,
    printFactor: 1,
    printLog: paper.logExposure,
    printCurves: flat(paper.densityCurves),
    paperSpectral: paperSide.values,
    scanLight,
    xyzToRgb: paper.xyzToOutput[space],
    output: common.output[space],
    maxChroma: data.maxChroma,
    cam: camConditions(
      common.output[space].whiteXyz,
      common.adaptingLuminance,
      common.backgroundLuminance,
    ),
    knee: common.gamut.knee,
    lightnessKnee: common.gamut.lightness,
  };
  setup.printFactor = midgrayFactor(setup, flat(film.densityCurves), settings.exposureEv);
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
