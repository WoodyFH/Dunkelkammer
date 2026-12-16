/**
 * Korrekturanweisungen (Opcodes) aus DNG-Dateien, die LibRaw übergeht.
 *
 * Angewandt wird die radiale Randaufhellung `FixVignetteRadial`. iPhone-DNGs
 * verlassen sich darauf: In den Ecken fehlt sonst fast der Faktor 4.
 */
export interface Vignette {
  /** Verstärkung 1 + k0 r² + k1 r⁴ + … + k4 r¹⁰. */
  k: [number, number, number, number, number];
  /** Mitte, als Anteil von Breite und Höhe des Sensors. */
  centerX: number;
  centerY: number;
}

export interface Corrections {
  vignette: Vignette | null;
  /** Vorgeschriebene Anweisungen, die nicht angewandt werden. */
  skipped: string[];
}

const TAG_NEW_SUBFILE_TYPE = 254;
const TAG_SUB_IFDS = 330;
const OPCODE_TAGS = [51008, 51009, 51022];
const OPCODE_VIGNETTE = 3;
const FLAG_OPTIONAL = 1;

const NAMES: Record<number, string> = {
  1: 'Verzeichnung (WarpRectilinear)',
  2: 'Verzeichnung (WarpFisheye)',
  4: 'Defekte Pixel (FixBadPixelsConstant)',
  5: 'Defekte Pixel (FixBadPixelsList)',
  7: 'MapTable',
  8: 'MapPolynomial',
  9: 'Helligkeitskarte (GainMap)',
  14: 'Verzeichnung (WarpRectilinear2)',
};

export function readCorrections(bytes: ArrayBuffer): Corrections {
  const result: Corrections = { vignette: null, skipped: [] };
  const view = new DataView(bytes);
  if (bytes.byteLength < 8) return result;
  const order = view.getUint16(0);
  // Nur TIFF-Container, also DNG. RAF und andere bringen keine Opcodes mit.
  if (order !== 0x4949 && order !== 0x4d4d) return result;
  const le = order === 0x4949;
  if (view.getUint16(2, le) !== 42) return result;

  const seen = new Set<number>();
  const queue = [view.getUint32(4, le)];

  while (queue.length > 0) {
    const ifd = queue.shift()!;
    if (ifd === 0 || ifd + 2 > bytes.byteLength || seen.has(ifd)) continue;
    seen.add(ifd);
    const count = view.getUint16(ifd, le);
    if (ifd + 2 + count * 12 + 4 > bytes.byteLength) continue;

    let subfileType = 0;
    const lists: { offset: number; length: number }[] = [];
    for (let i = 0; i < count; i++) {
      const entry = ifd + 2 + i * 12;
      const tag = view.getUint16(entry, le);
      const length = view.getUint32(entry + 4, le);
      if (tag === TAG_NEW_SUBFILE_TYPE) subfileType = view.getUint32(entry + 8, le);
      else if (tag === TAG_SUB_IFDS) {
        const at = length > 1 ? view.getUint32(entry + 8, le) : entry + 8;
        for (let k = 0; k < length; k++) queue.push(view.getUint32(at + k * 4, le));
      } else if (OPCODE_TAGS.includes(tag) && length > 4) {
        lists.push({ offset: view.getUint32(entry + 8, le), length });
      }
    }
    queue.push(view.getUint32(ifd + 2 + count * 12, le));

    // Nur die Sensordaten selbst, nicht die eingebetteten Vorschaubilder.
    if (subfileType !== 0) continue;
    for (const { offset, length } of lists) readList(view, offset, length, result);
  }
  return result;
}

/** Opcode-Listen sind immer Big Endian. */
function readList(view: DataView, offset: number, length: number, result: Corrections) {
  const end = Math.min(offset + length, view.byteLength);
  const count = view.getUint32(offset);
  let at = offset + 4;
  for (let i = 0; i < count && at + 16 <= end; i++) {
    const id = view.getUint32(at);
    const flags = view.getUint32(at + 8);
    const size = view.getUint32(at + 12);
    const data = at + 16;
    if (id === OPCODE_VIGNETTE && size >= 56 && data + 56 <= end) {
      const v = Array.from({ length: 7 }, (_, k) => view.getFloat64(data + k * 8));
      result.vignette = {
        k: [v[0]!, v[1]!, v[2]!, v[3]!, v[4]!],
        centerX: v[5]!,
        centerY: v[6]!,
      };
    } else if (!(flags & FLAG_OPTIONAL)) {
      result.skipped.push(NAMES[id] ?? `Opcode ${id}`);
    }
    at = data + size;
  }
}

/** Dreht die Mitte mit, so wie LibRaw das Bild gedreht hat (Codes 3, 5, 6). */
export function rotateVignette(vignette: Vignette, flip: number): Vignette {
  const { centerX: x, centerY: y } = vignette;
  const [centerX, centerY] =
    flip === 3 ? [1 - x, 1 - y] : flip === 5 ? [y, 1 - x] : flip === 6 ? [1 - y, x] : [x, y];
  return { ...vignette, centerX: centerX!, centerY: centerY! };
}

/**
 * Verstärkung an einem Bildpunkt. Der Abstand zählt relativ zur am weitesten
 * entfernten Ecke, so steht es in der DNG-Spezifikation.
 */
export function vignetteGain(
  vignette: Vignette,
  width: number,
  height: number,
): (x: number, y: number) => number {
  const cx = vignette.centerX * width;
  const cy = vignette.centerY * height;
  const far = Math.max(cx, width - cx) ** 2 + Math.max(cy, height - cy) ** 2;
  const [k0, k1, k2, k3, k4] = vignette.k;
  return (x, y) => {
    const r2 = ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2) / far;
    return 1 + r2 * (k0 + r2 * (k1 + r2 * (k2 + r2 * (k3 + r2 * k4))));
  };
}
