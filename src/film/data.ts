/**
 * Die Tabellen aus public/data/, erzeugt von reference/export_data.py aus den
 * Profilen von spektrafilm (CC BY-SA 4.0, siehe public/data/).
 */
import type { DisplaySpace } from '../color/spaces.ts';

type Triple = [number, number, number];
export type Matrix = [Triple, Triple, Triple];
/** null steht für eine Wellenlänge ohne Messwert. */
type Value = number | null;

export type HalationPreset = 'strong' | 'weak' | 'no';

/** Die Kurven einer Entwicklungszeit. */
export interface Development {
  densityCurves: Value[][];
  densityCurvesNormalized: Value[][];
  densityCurvesBeforeCouplers: Value[][];
  densityCurvesLayers: Value[][][];
}

export interface FilmData {
  /** Schwarz-Weiß: eine Silberschicht, abgelegt als drei gleiche. */
  bw?: boolean;
  /** Echte Kurven je Push-Stufe, falls es Entwicklungszeiten dafür gibt. */
  development?: Record<string, Development>;
  stock: string;
  name: string;
  type: 'negative' | 'positive';
  lutSize: number;
  /** Lineares Rec.2020 nach XYZ, auf das Referenzlicht des Films adaptiert. */
  inputToXyz: Matrix;
  logExposure: [number, number];
  densityCurves: Value[][];
  densityCurvesNormalized: Value[][];
  densityCurvesBeforeCouplers: Value[][];
  /** Zeile = abgebende Schicht, Spalte = gehemmte Schicht. */
  couplerMatrix: Matrix;
  channelDensity: Value[][];
  baseDensity: Value[];
  /** Neutrale Filterwerte (CC) je Papier. Bei Diafilm leer. */
  neutralFilters: Record<string, Triple>;
  /** Für den Direktscan eines Dias. */
  viewingIlluminant: number[];
  xyzToOutput: Record<DisplaySpace, Matrix>;
  /** [Stützstelle][Teilschicht][Farbschicht] */
  densityCurvesLayers: Value[][][];
  antihalation: HalationPreset;
  halation: {
    presets: Record<HalationPreset, { strength: Triple; firstSigmaUm: Triple }>;
    bounces: number;
    bounceDecay: number;
    scatterCoreUm: Triple;
    scatterTailUm: Triple;
    scatterTailWeight: Triple;
    boostRange: number;
    protectEv: number;
  };
  couplerDiffusion: { sizeUm: number; tailUm: number; tailWeight: number };
  grain: {
    particleAreaUm2: number;
    particleScale: Triple;
    particleScaleLayers: Triple;
    densityMin: Triple;
    uniformity: Triple;
    blurPixels: number;
    blurDyeClouds: number;
  };
  glarePercent: number;
  /** Radius in Pixeln und Stärke der Schärfung beim Scan. */
  unsharpMask: [number, number];
  /** [Gewicht, Sigma je Abklinglänge] der Gaußkurven für den exponentiellen Ausläufer. */
  exponentialFit: [number, number][];
}

export interface PaperData {
  stock: string;
  name: string;
  logExposure: [number, number];
  sensitivity: number[][];
  densityCurves: Value[][];
  channelDensity: Value[][];
  baseDensity: Value[];
  viewingIlluminant: number[];
  xyzToOutput: Record<DisplaySpace, Matrix>;
}

export interface OutputData {
  rgbToXyz: Matrix;
  xyzToRgb: Matrix;
  whiteXyz: Triple;
  whiteJp: number;
  /** Kleinste und größte Helligkeit J' der Tabelle und Zahl der Stützstellen. */
  lightnessGrid: Triple;
  hueCount: number;
}

export interface CommonData {
  cmfs: number[][];
  enlargerIlluminant: number[];
  dichroicFilters: number[][];
  gamut: { knee: Triple; lightness: Triple };
  adaptingLuminance: number;
  backgroundLuminance: number;
  output: Record<DisplaySpace, OutputData>;
}

export interface StockData {
  common: CommonData;
  film: FilmData;
  /** null bei Diafilm, er wird ohne Abzug gescannt. */
  paper: PaperData | null;
  tcLut: Float32Array;
  /** Größtes darstellbares Cp je Helligkeit und Farbton. */
  maxChroma: Float32Array;
}

export type ReadFile = (path: string) => Promise<ArrayBuffer>;

/**
 * Lädt alles für einen Film und sein Papier (null bei Diafilm). `read` bekommt
 * Pfade unter data/.
 */
export async function loadStock(
  read: ReadFile,
  film: string,
  paper: string | null,
  space: DisplaySpace,
): Promise<StockData> {
  const json = async <T>(path: string): Promise<T> =>
    JSON.parse(new TextDecoder().decode(await read(path))) as T;
  const floats = async (path: string) => new Float32Array(await read(path));

  const [common, filmData, paperData, halves, maxChroma] = await Promise.all([
    json<CommonData>('common.json'),
    json<FilmData>(`film/${film}.json`),
    paper === null ? null : json<PaperData>(`paper/${paper}.json`),
    read(`film/${film}.tc.f16`),
    floats(`cmax-${space}.f32`),
  ]);
  const tcLut = Float32Array.from(new Float16Array(halves));
  return { common, film: filmData, paper: paperData, tcLut, maxChroma };
}
