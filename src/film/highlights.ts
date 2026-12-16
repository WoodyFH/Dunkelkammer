/**
 * Die hellsten Pixel eines Bilds, für die Lichterschätzung. Ihr Höchstwert gilt
 * für das ganze Bild und steht vor den Kacheln fest.
 */
import { vignetteGain, type Vignette } from '../raw/dng.ts';
import type { LinearImage } from '../raw/types.ts';

const KEEP = 1000;
const BINS = 4096;
/** Ab diesem Anteil übersteuerter Pixel gilt das Bild als ausgebrannt. */
const CLIPPED_SHARE = 1e-4;

export interface Highlights {
  /** Lineares Rec.2020 der hellsten Pixel, je drei Werte (1 = Sensorweiß). */
  samples: Float32Array<ArrayBuffer>;
  /** Der Sensor war an nennenswert vielen Stellen übersteuert. */
  clipped: boolean;
}

export function findHighlights(
  image: LinearImage,
  vignette: Vignette | null = null,
): Highlights {
  const { width, height, data } = image;
  const gain = vignette && vignetteGain(vignette, width, height);
  const pixels = width * height;
  const brightness = new Float32Array(pixels);
  let max = 0;
  let clipped = 0;
  for (let i = 0, p = 0; p < pixels; p++, i += 3) {
    const r = data[i]!;
    const g = data[i + 1]!;
    const b = data[i + 2]!;
    if (r >= 65535 || g >= 65535 || b >= 65535) clipped++;
    const factor = gain ? gain(p % width, Math.floor(p / width)) : 1;
    const value = (r + g + b) * factor;
    brightness[p] = value;
    if (value > max) max = value;
  }

  // Schwelle aus einem Histogramm, damit nicht alles sortiert werden muss.
  const histogram = new Uint32Array(BINS);
  const bin = (value: number) => Math.min(BINS - 1, Math.floor((value / (max || 1)) * BINS));
  for (let p = 0; p < pixels; p++) histogram[bin(brightness[p]!)]!++;
  let threshold = BINS - 1;
  for (let found = histogram[threshold]!; found < KEEP && threshold > 0; ) {
    found += histogram[--threshold]!;
  }

  const samples: number[] = [];
  for (let p = 0; p < pixels && samples.length < KEEP * 3; p++) {
    if (bin(brightness[p]!) < threshold) continue;
    const factor = (gain ? gain(p % width, Math.floor(p / width)) : 1) / 65535;
    samples.push(data[p * 3]! * factor, data[p * 3 + 1]! * factor, data[p * 3 + 2]! * factor);
  }
  return { samples: Float32Array.from(samples), clipped: clipped / pixels > CLIPPED_SHARE };
}
