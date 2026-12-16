/**
 * Schreibt ein kleines, unkomprimiertes Bayer-DNG (RGGB) mit bekannten Farben.
 * So lässt sich der Bayer-Weg testen, ohne Fotos ins Repo zu legen.
 *
 * Der erfundene Sensor misst direkt lineares sRGB, deshalb ist ColorMatrix1
 * die Matrix von XYZ (D65) nach sRGB.
 */

export type Rgb = [number, number, number];

export const BLACK = 256;
export const WHITE = 4095;

const XYZ_TO_SRGB = [
  3.2404542, -1.5371385, -0.4985314, -0.969266, 1.8760108, 0.041556, 0.0556434, -0.2040259,
  1.0572252,
];

const BYTE = 1;
const ASCII = 2;
const SHORT = 3;
const LONG = 4;
const RATIONAL = 5;
const SRATIONAL = 10;
const UNDEFINED = 7;

interface Tag {
  id: number;
  type: number;
  values: number[] | string;
}

const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 10: 8 };

/** Vier gleich große Farbfelder: links oben, rechts oben, links unten, rechts unten. */
export function makeDng(
  width: number,
  height: number,
  patches: [Rgb, Rgb, Rgb, Rgb],
  /** TIFF-Ausrichtung: 1 aufrecht, 3 um 180°, 6 nach rechts, 8 nach links gedreht anzeigen. */
  orientation: 1 | 3 | 6 | 8 = 1,
  /** Radiale Randaufhellung als OpcodeList3, wie im iPhone-DNG: k0…k4, Mitte x, y. */
  vignette?: [number, number, number, number, number, number, number],
): ArrayBuffer {
  const mosaic = new Uint16Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const patch = patches[(y < height / 2 ? 0 : 2) + (x < width / 2 ? 0 : 1)]!;
      const channel = y % 2 === 0 ? (x % 2 === 0 ? 0 : 1) : x % 2 === 0 ? 1 : 2;
      mosaic[y * width + x] = Math.round(BLACK + patch[channel] * (WHITE - BLACK));
    }
  }

  const tags: Tag[] = [
    { id: 254, type: LONG, values: [0] },
    { id: 256, type: LONG, values: [width] },
    { id: 257, type: LONG, values: [height] },
    { id: 258, type: SHORT, values: [16] },
    { id: 259, type: SHORT, values: [1] },
    { id: 262, type: SHORT, values: [32803] },
    { id: 271, type: ASCII, values: 'Dunkelkammer' },
    { id: 272, type: ASCII, values: 'Testsensor' },
    { id: 273, type: LONG, values: [0] }, // Versatz der Bilddaten, unten gesetzt
    { id: 274, type: SHORT, values: [orientation] },
    { id: 277, type: SHORT, values: [1] },
    { id: 278, type: LONG, values: [height] },
    { id: 279, type: LONG, values: [mosaic.byteLength] },
    { id: 284, type: SHORT, values: [1] },
    { id: 33421, type: SHORT, values: [2, 2] },
    { id: 33422, type: BYTE, values: [0, 1, 1, 2] },
    { id: 50706, type: BYTE, values: [1, 4, 0, 0] },
    { id: 50708, type: ASCII, values: 'Dunkelkammer Testsensor' },
    { id: 50714, type: SHORT, values: [BLACK] },
    { id: 50717, type: SHORT, values: [WHITE] },
    { id: 50721, type: SRATIONAL, values: XYZ_TO_SRGB },
    { id: 50728, type: RATIONAL, values: [1, 1, 1] },
    { id: 50778, type: SHORT, values: [21] },
  ];

  if (vignette) {
    // Opcode-Listen sind Big Endian: Anzahl, ID 3, Version 1.3, Flags, Länge, Werte.
    const list = new DataView(new ArrayBuffer(4 + 16 + 56));
    [1, 3, 0x01030000, 0, 56].forEach((value, i) => list.setUint32(i * 4, value));
    vignette.forEach((value, i) => list.setFloat64(20 + i * 8, value));
    tags.push({ id: 51022, type: UNDEFINED, values: [...new Uint8Array(list.buffer)] });
    tags.sort((a, b) => a.id - b.id);
  }

  const count = (tag: Tag) =>
    typeof tag.values === 'string' ? tag.values.length + 1 : tag.values.length;
  const ifdSize = 2 + tags.length * 12 + 4;
  const externalSize = tags.reduce((sum, tag) => {
    const size = count(tag) * TYPE_SIZE[tag.type]!;
    return sum + (size > 4 ? size + (size % 2) : 0);
  }, 0);
  const dataOffset = 8 + ifdSize + externalSize;
  tags.find((tag) => tag.id === 273)!.values = [dataOffset];

  const buffer = new ArrayBuffer(dataOffset + mosaic.byteLength);
  const view = new DataView(buffer);
  view.setUint16(0, 0x4949, true); // "II", Little Endian
  view.setUint16(2, 42, true);
  view.setUint32(4, 8, true);
  view.setUint16(8, tags.length, true);

  const write = (offset: number, type: number, value: number) => {
    if (type === BYTE || type === ASCII || type === UNDEFINED) view.setUint8(offset, value);
    else if (type === SHORT) view.setUint16(offset, value, true);
    else if (type === LONG) view.setUint32(offset, value, true);
    else {
      const numerator = Math.round(value * 1_000_000);
      if (type === SRATIONAL) view.setInt32(offset, numerator, true);
      else view.setUint32(offset, numerator, true);
      view.setUint32(offset + 4, 1_000_000, true);
    }
  };

  let external = 8 + ifdSize;
  tags.forEach((tag, index) => {
    const entry = 10 + index * 12;
    const n = count(tag);
    const size = n * TYPE_SIZE[tag.type]!;
    view.setUint16(entry, tag.id, true);
    view.setUint16(entry + 2, tag.type, true);
    view.setUint32(entry + 4, n, true);
    let target = entry + 8;
    if (size > 4) {
      view.setUint32(entry + 8, external, true);
      target = external;
      external += size + (size % 2);
    }
    const values =
      typeof tag.values === 'string'
        ? [...tag.values, '\0'].map((c) => c.charCodeAt(0))
        : tag.values;
    values.forEach((value, i) => write(target + i * TYPE_SIZE[tag.type]!, tag.type, value));
  });

  new Uint16Array(buffer, dataOffset).set(mosaic);
  return buffer;
}
