/**
 * Zuschnitt, Drehung und Entzerrung als eine einzige Umrechnung vom Ausschnitt
 * auf das ungeschnittene Bild. Sie wirkt im linearen Licht vor der
 * Filmbelichtung, das Korn entsteht danach und bleibt unverzogen.
 */
export type Point = [number, number];
/** Ecken im Uhrzeigersinn ab links oben. */
export type Quad = [Point, Point, Point, Point];
/** Zeilenweise. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

export const ASPECTS = [
  { id: 'free', label: 'Frei', ratio: null },
  { id: 'original', label: 'Original', ratio: null },
  { id: '3:2', label: '3:2', ratio: 3 / 2 },
  { id: '4:5', label: '4:5', ratio: 5 / 4 },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
] as const;
export type Aspect = (typeof ASPECTS)[number]['id'];

export interface Geometry {
  /** Vierteldrehungen im Uhrzeigersinn. */
  turns: number;
  /** Gerade drehen in Grad, −45 bis 45. */
  angle: number;
  /** Perspektive, −100 bis 100. Plus weitet oben beziehungsweise rechts. */
  vertical: number;
  horizontal: number;
  /** Frei gezogene Ecken, als Anteil von Breite und Höhe. */
  corners: Quad;
  aspect: Aspect;
  portrait: boolean;
  /**
   * Mitte relativ zur Bildmitte, Breite und Höhe, je als Anteil der langen
   * Bildkante. So behält der Ausschnitt beim Drehen Form und Größe. null:
   * automatisch.
   */
  crop: [number, number, number, number] | null;
}

export const NO_GEOMETRY: Geometry = {
  turns: 0,
  angle: 0,
  vertical: 0,
  horizontal: 0,
  corners: [
    [0, 0],
    [0, 0],
    [0, 0],
    [0, 0],
  ],
  aspect: 'original',
  portrait: false,
  crop: null,
};

export interface Framing {
  /** Größe des Ergebnisses in Pixeln der vollen Auflösung. */
  width: number;
  height: number;
  /** Ergebnispixel zu Bildpixel und zurück. */
  toSource: Mat3;
  fromSource: Mat3;
  /** Das gültige Bild in Ergebniskoordinaten. */
  quad: Quad;
  /** Der Ausschnitt in Ergebniskoordinaten: x, y, Breite, Höhe. */
  rect: [number, number, number, number];
  /** Bildmitte und lange Kante, Bezug für Geometry.crop. */
  anchor: Point;
  unit: number;
  identity: boolean;
}

export function multiply(a: Mat3, b: Mat3): Mat3 {
  const out = new Array<number>(9);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[r * 3 + c] = a[r * 3]! * b[c]! + a[r * 3 + 1]! * b[3 + c]! + a[r * 3 + 2]! * b[6 + c]!;
    }
  }
  return out as Mat3;
}

export function apply(m: Mat3, [x, y]: Point): Point {
  const w = m[6] * x + m[7] * y + m[8];
  return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w];
}

export function invert(m: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = f * g - d * i;
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [
    A / det,
    (c * h - b * i) / det,
    (b * f - c * e) / det,
    B / det,
    (a * i - c * g) / det,
    (c * d - a * f) / det,
    C / det,
    (b * g - a * h) / det,
    (a * e - b * d) / det,
  ];
}

/** Die Abbildung, die vier Punkte auf vier andere legt. */
export function homography(from: Quad, to: Quad): Mat3 {
  const rows: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = from[i]!;
    const [u, v] = to[i]!;
    rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    rows.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let c = 0; c < 8; c++) {
    let pivot = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(rows[r]![c]!) > Math.abs(rows[pivot]![c]!)) pivot = r;
    [rows[c], rows[pivot]] = [rows[pivot]!, rows[c]!];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const factor = rows[r]![c]! / rows[c]![c]!;
      for (let k = c; k < 9; k++) rows[r]![k]! -= factor * rows[c]![k]!;
    }
  }
  const h = rows.map((row, i) => row[8]! / row[i]!);
  return [...h, 1] as Mat3;
}

export function isConvex(quad: Quad): boolean {
  return quad.every((a, i) => {
    const b = quad[(i + 1) % 4]!;
    const c = quad[(i + 2) % 4]!;
    return (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) > 0;
  });
}

/** Größte halbe Höhe eines Rechtecks mit Seitenverhältnis `ratio` um `center`. */
function maxHalfHeight(quad: Quad, [cx, cy]: Point, ratio: number): number {
  let best = Infinity;
  for (let i = 0; i < 4; i++) {
    const a = quad[i]!;
    const b = quad[(i + 1) % 4]!;
    // Normale nach innen (Ecken im Uhrzeigersinn bei y nach unten).
    const nx = a[1] - b[1];
    const ny = b[0] - a[0];
    const distance = nx * (cx - a[0]) + ny * (cy - a[1]);
    best = Math.min(best, distance / (Math.abs(nx) * ratio + Math.abs(ny)));
  }
  return best;
}

export function inside(quad: Quad, [x, y, w, h]: [number, number, number, number]): boolean {
  const points: Point[] = [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ];
  return points.every(([px, py]) =>
    quad.every((a, i) => {
      const b = quad[(i + 1) % 4]!;
      // Ein halbes Pixel Spielraum für Rundungen.
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      return (b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0]) >= -0.5 * length;
    }),
  );
}

/** Größtes Rechteck im Viereck, die Mitte darf sich dafür etwas verschieben. */
function largest(quad: Quad, ratio: number): [number, number, number, number] {
  let center: Point = [
    (quad[0][0] + quad[1][0] + quad[2][0] + quad[3][0]) / 4,
    (quad[0][1] + quad[1][1] + quad[2][1] + quad[3][1]) / 4,
  ];
  let half = maxHalfHeight(quad, center, ratio);
  let step = Math.hypot(quad[2][0] - quad[0][0], quad[2][1] - quad[0][1]) / 8;
  while (step > 0.5) {
    let moved = false;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const next: Point = [center[0] + dx * step, center[1] + dy * step];
      const found = maxHalfHeight(quad, next, ratio);
      if (found > half + 1e-6) {
        half = found;
        center = next;
        moved = true;
      }
    }
    if (!moved) step /= 2;
  }
  return [center[0] - half * ratio, center[1] - half, 2 * half * ratio, 2 * half];
}

/** Seitenverhältnis Breite zu Höhe, null bei „Frei“. */
export function ratioOf(geometry: Geometry, width: number, height: number): number | null {
  if (geometry.aspect === 'free') return null;
  const turned = geometry.turns % 2 ? height / width : width / height;
  const ratio = ASPECTS.find((a) => a.id === geometry.aspect)!.ratio ?? turned;
  return geometry.portrait ? 1 / ratio : ratio;
}

/** Ecken des gedrehten und entzerrten Bilds, noch ohne Verschiebung in den Ursprung. */
export function corners(geometry: Geometry, width: number, height: number): Quad {
  const odd = geometry.turns % 2 !== 0;
  const w = odd ? height : width;
  const h = odd ? width : height;
  const v = (geometry.vertical / 100) * 0.15 * w;
  const s = (geometry.horizontal / 100) * 0.15 * h;
  const moved: Quad = [
    [-v, 0],
    [w + v, -s],
    [w, h + s],
    [0, h],
  ];
  const angle = (geometry.angle * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return moved.map(([x, y], i) => {
    const px = x + geometry.corners[i]![0] * w - w / 2;
    const py = y + geometry.corners[i]![1] * h - h / 2;
    return [w / 2 + px * cos - py * sin, h / 2 + px * sin + py * cos];
  }) as Quad;
}

/**
 * Die Umrechnung zu den Reglern. Mit `whole` ist das ganze Bild zu sehen (beim
 * Zuschneiden), der Ausschnitt steht dann in `rect`.
 */
export function framing(
  geometry: Geometry,
  width: number,
  height: number,
  whole = false,
): Framing {
  const turns = ((geometry.turns % 4) + 4) % 4;
  const odd = turns % 2 !== 0;
  const w = odd ? height : width;
  const h = odd ? width : height;
  // Bild zu gedrehtem Bild.
  const turn: Mat3 = (
    [
      [1, 0, 0, 0, 1, 0, 0, 0, 1],
      [0, -1, height, 1, 0, 0, 0, 0, 1],
      [-1, 0, width, 0, -1, height, 0, 0, 1],
      [0, 1, 0, -1, 0, width, 0, 0, 1],
    ] as Mat3[]
  )[turns]!;
  const raw = corners(geometry, width, height);
  // Die Ansicht des ganzen Bilds richtet sich nach Drehung und Perspektive, mit
  // etwas Luft. Die frei gezogenen Ecken ändern sie nicht, sonst rutschte das
  // Bild beim Ziehen unter dem Finger weg.
  const still = whole ? corners({ ...geometry, corners: NO_GEOMETRY.corners }, width, height) : raw;
  const air = whole ? 0.08 : 0;
  const spanX = Math.max(...still.map((p) => p[0])) - Math.min(...still.map((p) => p[0]));
  const spanY = Math.max(...still.map((p) => p[1])) - Math.min(...still.map((p) => p[1]));
  const minX = Math.min(...still.map((p) => p[0])) - spanX * air;
  const minY = Math.min(...still.map((p) => p[1])) - spanY * air;
  const bounds = { width: spanX * (1 + 2 * air), height: spanY * (1 + 2 * air) };
  const anchor: Point = [w / 2 - minX, h / 2 - minY];
  const unit = Math.max(width, height);
  const quad = raw.map(([x, y]) => [x - minX, y - minY]) as Quad;
  const rectangle: Quad = [
    [0, 0],
    [w, 0],
    [w, h],
    [0, h],
  ];
  const forward = multiply(homography(rectangle, quad), turn);

  const ratio = ratioOf(geometry, width, height);
  let rect: [number, number, number, number];
  if (geometry.crop) {
    const [dx, dy, cw, ch] = geometry.crop;
    const center: Point = [anchor[0] + dx * unit, anchor[1] + dy * unit];
    rect = [center[0] - (cw * unit) / 2, center[1] - (ch * unit) / 2, cw * unit, ch * unit];
    if (!inside(quad, rect)) {
      // Um die eigene Mitte verkleinern, das wirkt wie Heranzoomen.
      const half = maxHalfHeight(quad, center, cw / ch);
      rect =
        half > 0
          ? [center[0] - (half * cw) / ch, center[1] - half, (2 * half * cw) / ch, 2 * half]
          : largest(quad, cw / ch);
    }
  } else {
    rect = largest(quad, ratio ?? w / h);
  }

  const identity = !whole && turns === 0 && isUnchanged(geometry, rect, width, height);
  const origin: Point = whole ? [0, 0] : [rect[0], rect[1]];

  const size: Point = whole ? [bounds.width, bounds.height] : [rect[2], rect[3]];

  const shift: Mat3 = [1, 0, -origin[0], 0, 1, -origin[1], 0, 0, 1];
  const fromSource = multiply(shift, forward);
  return {
    // Der halbe Pixel fängt Rundungsfehler ab, sonst fehlt eine Zeile.
    width: identity ? width : Math.max(1, Math.floor(size[0] + 0.01)),
    height: identity ? height : Math.max(1, Math.floor(size[1] + 0.01)),
    toSource: invert(fromSource),
    fromSource,
    quad: quad.map(([x, y]) => [x - origin[0], y - origin[1]]) as Quad,
    rect: [rect[0] - origin[0], rect[1] - origin[1], rect[2], rect[3]],
    anchor: [anchor[0] - origin[0], anchor[1] - origin[1]],
    unit,
    identity,
  };
}

function isUnchanged(
  geometry: Geometry,
  [x, y, w, h]: [number, number, number, number],
  width: number,
  height: number,
) {
  return (
    geometry.angle === 0 &&
    geometry.vertical === 0 &&
    geometry.horizontal === 0 &&
    geometry.corners.every(([a, b]) => a === 0 && b === 0) &&
    Math.abs(x) < 0.01 &&
    Math.abs(y) < 0.01 &&
    Math.abs(w - width) < 0.01 &&
    Math.abs(h - height) < 0.01
  );
}
