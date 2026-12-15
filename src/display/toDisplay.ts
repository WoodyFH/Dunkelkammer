import type { LinearImage } from '../raw/types.ts';

export type DisplaySpace = 'display-p3' | 'srgb';

/** Lineares Rec.2020 nach linearem Display P3 bzw. sRGB (alle D65). */
export const FROM_REC2020: Record<DisplaySpace, readonly number[]> = {
  'display-p3': [
    1.343578, -0.28218, -0.061399, -0.065298, 1.075788, -0.01049, 0.002822, -0.019598, 1.016777,
  ],
  srgb: [
    1.660491, -0.587641, -0.07285, -0.12455, 1.1329, -0.008349, -0.018151, -0.100579, 1.11873,
  ],
};

export interface DisplayImage {
  width: number;
  height: number;
  data: Uint8ClampedArray<ArrayBuffer>;
  colorSpace: DisplaySpace;
}

/** sRGB-Kennlinie, die auch Display P3 verwendet. */
export function encodeSrgb(linear: number): number {
  return linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055;
}

const LUT_SIZE = 65536;
let lut: Uint8ClampedArray | undefined;

function encodeLut(): Uint8ClampedArray {
  lut ??= Uint8ClampedArray.from({ length: LUT_SIZE }, (_, i) =>
    Math.round(encodeSrgb(i / (LUT_SIZE - 1)) * 255),
  );
  return lut;
}

/**
 * Verkleinert im linearen Licht (Mittel über ganzzahlige Blöcke) und wandelt
 * für die Anzeige um. Reine Darstellung, das lineare Bild bleibt unverändert.
 */
export function toDisplay(image: LinearImage, maxEdge: number, space: DisplaySpace): DisplayImage {
  const step = Math.max(1, Math.ceil(Math.max(image.width, image.height) / maxEdge));
  const width = Math.floor(image.width / step);
  const height = Math.floor(image.height / step);
  const data = new Uint8ClampedArray(width * height * 4);
  const [m0, m1, m2, m3, m4, m5, m6, m7, m8] = FROM_REC2020[space] as number[];
  const table = encodeLut();
  const source = image.data;
  const norm = 1 / (65535 * step * step);

  const encode = (v: number): number =>
    table[v <= 0 ? 0 : v >= 1 ? LUT_SIZE - 1 : Math.round(v * (LUT_SIZE - 1))] as number;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let dy = 0; dy < step; dy++) {
        let i = ((y * step + dy) * image.width + x * step) * 3;
        for (let dx = 0; dx < step; dx++) {
          r += source[i++] as number;
          g += source[i++] as number;
          b += source[i++] as number;
        }
      }
      r *= norm;
      g *= norm;
      b *= norm;
      const o = (y * width + x) * 4;
      data[o] = encode(m0! * r + m1! * g + m2! * b);
      data[o + 1] = encode(m3! * r + m4! * g + m5! * b);
      data[o + 2] = encode(m6! * r + m7! * g + m8! * b);
      data[o + 3] = 255;
    }
  }
  return { width, height, data, colorSpace: space };
}
