/**
 * Masken: Stellen im Bild, an denen Film oder Abzug anders belichtet werden,
 * wie beim Abwedeln und Nachbelichten in der Dunkelkammer.
 *
 * Eine Maske hat eine Form (Pinsel, Ellipse oder Lasso), eine weiche Kante und
 * vier Wirkungen: die Belichtung des Films, die Belichtung des Abzugs und die
 * beiden Druckfilter. Alle Masken zusammen ergeben eine Textur mit vier Werten
 * je Pixel. Sie liegt in Koordinaten des ungeschnittenen Bilds und wirkt im
 * Shader vor dem jeweiligen Schritt, nie auf das fertige Bild.
 *
 * Längen und Orte stehen in Anteilen der langen Bildkante, der Ursprung ist die
 * linke obere Ecke. So bleiben sie bei jeder Auflösung gleich.
 */
import type { Point } from './geometry.ts';

export interface Stroke {
  points: Point[];
  /** Radius in Anteilen der langen Kante. */
  radius: number;
  /** 0 bis 1. */
  opacity: number;
  /** Radierer: nimmt Fläche wieder weg. */
  erase: boolean;
}

export type Shape =
  | { kind: 'brush'; strokes: Stroke[] }
  | { kind: 'ellipse'; center: Point; radii: Point; angle: number }
  /** Solange `closed` fehlt, wird die Form noch gezeichnet und wirkt nicht. */
  | { kind: 'lasso'; points: Point[]; closed: boolean; corners: boolean };

export interface Mask {
  id: number;
  shape: Shape;
  /** Weiche Kante, 0 bis 1. */
  feather: number;
  invert: boolean;
  visible: boolean;
  /** Eigener Name, sonst zählt die Liste je Art durch. */
  name?: string;
  /** Belichtung des Films in Blendenstufen, mehr ist heller. */
  film: number;
  /** Belichtung des Abzugs in Blendenstufen, mehr ist dunkler. */
  print: number;
  /** Druckfilter Gelb in CC-Einheiten, mehr ist wärmer. */
  warm: number;
  /** Druckfilter Magenta in CC-Einheiten, mehr ist magenta. */
  tint: number;
}

export const NO_MASKS: Mask[] = [];

export const FILM_RANGE = 3;
export const PRINT_RANGE = 3;
export const FILTER_RANGE = 50;

/** Pinselradius aus dem Regler (1 bis 100), in Anteilen der langen Kante. */
export const brushRadius = (size: number) => 0.002 + (size / 100) ** 2 * 0.15;

const DEFAULT_FEATHER = { brush: 0.35, ellipse: 0.45, lasso: 0.12 } as const;

/** Eine neue Maske. Sie ändert nichts, bis ein Regler bewegt wird. */
export function newMask(id: number, shape: Shape): Mask {
  return {
    id,
    shape,
    feather: DEFAULT_FEATHER[shape.kind],
    invert: false,
    visible: true,
    film: 0,
    print: 0,
    warm: 0,
    tint: 0,
  };
}

/** Eine Ellipse, die etwa ein Drittel des Bilds bedeckt. */
export function defaultEllipse(width: number, height: number): Shape {
  const long = Math.max(width, height);
  return {
    kind: 'ellipse',
    center: [width / 2 / long, height / 2 / long],
    radii: [0.22, (0.22 * Math.min(width, height)) / long / 0.8],
    angle: 0,
  };
}

/** Name für die Liste: der eigene oder gezählt je Art. */
export function nameOf(masks: Mask[], mask: Mask): string {
  if (mask.name?.trim()) return mask.name.trim();
  const same = masks.filter((m) => kindOf(m) === kindOf(mask));
  const label = { brush: 'Pinsel', ellipse: 'Radial', lasso: 'Lasso' }[mask.shape.kind];
  return `${label} ${same.indexOf(mask) + 1}`;
}

const kindOf = (mask: Mask) => mask.shape.kind;

// ---- Raster -----------------------------------------------------------------

/** Längste Kante der Maskentextur, höchstens. */
export const MASK_EDGE = 1536;

export interface Grid {
  width: number;
  height: number;
  /** Pixel je Einheit, also die lange Kante der Textur. */
  long: number;
}

export function gridOf(imageWidth: number, imageHeight: number): Grid {
  const scale = Math.min(1, MASK_EDGE / Math.max(imageWidth, imageHeight));
  const width = Math.max(1, Math.round(imageWidth * scale));
  const height = Math.max(1, Math.round(imageHeight * scale));
  return { width, height, long: Math.max(width, height) };
}

/** Kleinste Übergangsbreite in Texturpixeln, sonst treppt eine harte Kante. */
const MIN_EDGE = 1.5;

const smooth = (t: number) => {
  const x = t < 0 ? 0 : t > 1 ? 1 : t;
  return x * x * (3 - 2 * x);
};

/** Quadrat des Abstands eines Punkts von einer Strecke. */
function squaredDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / length));
  const ex = px - (ax + t * dx);
  const ey = py - (ay + t * dy);
  return ex * ex + ey * ey;
}

/** Teilt lange Strecken, damit jedes Stück nur ein kleines Rechteck braucht. */
function pieces(points: Point[], closed: boolean): [number, number, number, number][] {
  const out: [number, number, number, number][] = [];
  const count = closed ? points.length : Math.max(1, points.length - 1);
  for (let i = 0; i < count; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 32));
    for (let s = 0; s < steps; s++) {
      const t0 = s / steps;
      const t1 = (s + 1) / steps;
      out.push([
        a[0] + (b[0] - a[0]) * t0,
        a[1] + (b[1] - a[1]) * t0,
        a[0] + (b[0] - a[0]) * t1,
        a[1] + (b[1] - a[1]) * t1,
      ]);
    }
  }
  return out;
}

interface Box {
  x0: number;
  y0: number;
  width: number;
  height: number;
}

function boxOf(points: Point[], reach: number, grid: Grid): Box | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of points) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  x0 = Math.max(0, Math.floor(x0 - reach));
  y0 = Math.max(0, Math.floor(y0 - reach));
  x1 = Math.min(grid.width, Math.ceil(x1 + reach));
  y1 = Math.min(grid.height, Math.ceil(y1 + reach));
  if (x1 <= x0 || y1 <= y0) return null;
  return { x0, y0, width: x1 - x0, height: y1 - y0 };
}

/**
 * Kleinster Abstand jedes Pixels der Box zu den Strecken, als Quadrat. Weiter als
 * `reach` weg zählt als unendlich.
 */
function distances(parts: [number, number, number, number][], reach: number, box: Box) {
  const dist = new Float32Array(box.width * box.height).fill(Infinity);
  const limit = reach * reach;
  for (const [ax, ay, bx, by] of parts) {
    const x0 = Math.max(box.x0, Math.floor(Math.min(ax, bx) - reach));
    const x1 = Math.min(box.x0 + box.width, Math.ceil(Math.max(ax, bx) + reach));
    const y0 = Math.max(box.y0, Math.floor(Math.min(ay, by) - reach));
    const y1 = Math.min(box.y0 + box.height, Math.ceil(Math.max(ay, by) + reach));
    for (let y = y0; y < y1; y++) {
      const row = (y - box.y0) * box.width - box.x0;
      for (let x = x0; x < x1; x++) {
        const d = squaredDistance(x + 0.5, y + 0.5, ax, ay, bx, by);
        if (d < limit && d < dist[row + x]!) dist[row + x] = d;
      }
    }
  }
  return dist;
}

function paintStroke(cover: Float32Array, grid: Grid, stroke: Stroke, feather: number) {
  const radius = Math.max(stroke.radius * grid.long, 0.5);
  const soft = Math.min(Math.max(feather * radius, MIN_EDGE), radius + MIN_EDGE);
  // Dicht liegende Punkte ändern die Fläche kaum, kosten aber je ein Rechteck.
  const gap = Math.max(1, radius * 0.1);
  const points: Point[] = [];
  for (const [ux, uy] of stroke.points) {
    const x = ux * grid.long;
    const y = uy * grid.long;
    const last = points.at(-1);
    if (!last || Math.hypot(x - last[0], y - last[1]) >= gap) points.push([x, y]);
  }
  const [lx, ly] = stroke.points.at(-1) ?? [0, 0];
  if (points.length > 1) points[points.length - 1] = [lx * grid.long, ly * grid.long];
  const box = boxOf(points, radius + 1, grid);
  if (!box || points.length === 0) return;
  const dist = distances(pieces(points, false), radius + 1, box);
  for (let y = 0; y < box.height; y++) {
    for (let x = 0; x < box.width; x++) {
      const squared = dist[y * box.width + x]!;
      if (squared >= radius * radius) continue;
      const d = Math.sqrt(squared);
      const amount = (1 - smooth((d - (radius - soft)) / soft)) * stroke.opacity;
      const at = (box.y0 + y) * grid.width + box.x0 + x;
      cover[at] = stroke.erase ? cover[at]! * (1 - amount) : 1 - (1 - cover[at]!) * (1 - amount);
    }
  }
}

function paintEllipse(cover: Float32Array, grid: Grid, shape: Extract<Shape, { kind: 'ellipse' }>, feather: number) {
  const cx = shape.center[0] * grid.long;
  const cy = shape.center[1] * grid.long;
  const rx = Math.max(shape.radii[0] * grid.long, 1);
  const ry = Math.max(shape.radii[1] * grid.long, 1);
  const soft = Math.max(feather, MIN_EDGE / Math.min(rx, ry));
  const reach = Math.max(rx, ry) * (1 + soft);
  const box = boxOf([[cx, cy]], reach + 1, grid);
  if (!box) return;
  const cos = Math.cos(shape.angle);
  const sin = Math.sin(shape.angle);
  for (let y = box.y0; y < box.y0 + box.height; y++) {
    for (let x = box.x0; x < box.x0 + box.width; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const r = Math.hypot((dx * cos + dy * sin) / rx, (-dx * sin + dy * cos) / ry);
      cover[y * grid.width + x] = 1 - smooth((r - (1 - soft)) / (2 * soft));
    }
  }
}

function paintLasso(cover: Float32Array, grid: Grid, points: Point[], feather: number) {
  if (points.length < 3) return;
  const px = points.map(([x, y]) => [x * grid.long, y * grid.long] as Point);
  const half = Math.max(MIN_EDGE / 2, feather * 0.06 * grid.long);
  const box = boxOf(px, half + 1, grid);
  if (!box) return;
  const dist = distances(pieces(px, true), half + 1, box);
  // Innen oder außen nach der geraden-ungeraden Regel, Zeile für Zeile.
  const inner = new Uint8Array(box.width * box.height);
  for (let y = 0; y < box.height; y++) {
    const yc = box.y0 + y + 0.5;
    const crossings: number[] = [];
    for (let i = 0; i < px.length; i++) {
      const p = px[i]!;
      const q = px[(i + 1) % px.length]!;
      if (p[1] <= yc !== q[1] <= yc) {
        crossings.push(p[0] + ((yc - p[1]) / (q[1] - p[1])) * (q[0] - p[0]));
      }
    }
    crossings.sort((a, b) => a - b);
    for (let c = 0; c + 1 < crossings.length; c += 2) {
      const from = Math.max(box.x0, Math.ceil(crossings[c]! - 0.5));
      const to = Math.min(box.x0 + box.width, Math.ceil(crossings[c + 1]! - 0.5));
      for (let x = from; x < to; x++) inner[y * box.width + x - box.x0] = 1;
    }
  }
  for (let y = 0; y < box.height; y++) {
    for (let x = 0; x < box.width; x++) {
      const i = y * box.width + x;
      const squared = dist[i]!;
      const value = Number.isFinite(squared)
        ? smooth(((inner[i] ? 1 : -1) * Math.sqrt(squared) + half) / (2 * half))
        : inner[i]!;
      cover[(box.y0 + y) * grid.width + box.x0 + x] = value;
    }
  }
}

const covers = new Map<string, Uint8Array>();
const KEPT = 24;
/** Die Fläche eines Pinsels vor der Quantisierung, damit ein neuer Strich nur noch dazukommt. */
const brushes = new Map<string, Float32Array>();

/** Wie stark die Maske jeden Pixel erfasst, 0 bis 255. Gemerkt, solange die Form gleich bleibt. */
export function coverage(mask: Mask, grid: Grid): Uint8Array {
  const key = JSON.stringify([mask.shape, mask.feather, mask.invert, grid.width, grid.height]);
  const known = covers.get(key);
  if (known) {
    covers.delete(key);
    covers.set(key, known);
    return known;
  }
  let cover = new Float32Array(grid.width * grid.height);
  const { shape } = mask;
  if (shape.kind === 'brush') {
    const base = (strokes: Stroke[]) => JSON.stringify([strokes, mask.feather, grid.width, grid.height]);
    const earlier = shape.strokes.length > 0 ? brushes.get(base(shape.strokes.slice(0, -1))) : undefined;
    if (earlier) {
      // Wie vorhin, nur ein Strich mehr.
      cover = earlier.slice();
      paintStroke(cover, grid, shape.strokes.at(-1)!, mask.feather);
    } else {
      for (const stroke of shape.strokes) paintStroke(cover, grid, stroke, mask.feather);
    }
    brushes.set(base(shape.strokes), cover);
    if (brushes.size > 3) brushes.delete(brushes.keys().next().value!);
  } else if (shape.kind === 'ellipse') {
    paintEllipse(cover, grid, shape, mask.feather);
  } else if (shape.closed) {
    paintLasso(cover, grid, shape.points, mask.feather);
  }
  // Ein Pinselstand bleibt für den nächsten Strich stehen, deshalb nicht verändern.
  const out = new Uint8Array(cover.length);
  for (let i = 0; i < cover.length; i++) {
    const v = mask.invert ? 1 - cover[i]! : cover[i]!;
    out[i] = Math.round(v * 255);
  }
  covers.set(key, out);
  if (covers.size > KEPT) covers.delete(covers.keys().next().value!);
  return out;
}

/** Eine Maske wirkt erst, wenn ihre Form fertig ist. */
export const isDrawn = (mask: Mask) => mask.shape.kind !== 'lasso' || mask.shape.closed;

// ---- Textur ---------------------------------------------------------------------

/**
 * Alle Masken zusammen. Rot: Belichtung des Films, Grün: Belichtung des Abzugs,
 * Blau und Alpha: Druckfilter Gelb und Magenta. Als Halbfloat, wie die Textur.
 */
export interface MaskField {
  /** Ändert sich mit jedem Inhalt, auch der Abzugswerte. */
  key: string;
  /** Ändert sich nur, wenn der Film anders belichtet wird. */
  filmKey: string;
  width: number;
  height: number;
  data: Uint16Array;
  /** Mindestens eine Stelle ändert die Belichtung des Films. */
  film: boolean;
  /** Mindestens eine Stelle ändert den Abzug. */
  print: boolean;
}

export interface Allowed {
  /** Es gibt einen Abzug, also kein Dia und nicht ohne Film. */
  print: boolean;
  /** Die Druckfilter wirken, bei Schwarz-Weiß nicht. */
  filter: boolean;
}

const scratch = new Float32Array(1);
const bits = new Uint32Array(scratch.buffer);

/** Gleitkommazahl als Halbfloat, auf nächste gerundet. */
export function toHalf(value: number): number {
  scratch[0] = value;
  const x = bits[0]!;
  const sign = (x >>> 16) & 0x8000;
  const exponent = ((x >>> 23) & 0xff) - 127 + 15;
  const mantissa = x & 0x7fffff;
  if (exponent >= 31) return sign | 0x7c00;
  if (exponent <= 0) {
    if (exponent < -10) return sign;
    return sign | (((mantissa | 0x800000) >> (1 - exponent)) + 0x1000 >> 13);
  }
  return sign | ((exponent << 10) + ((mantissa + 0x1000) >> 13));
}

/** Halbfloat zurück, für die Tests. */
export function fromHalf(h: number): number {
  const sign = h & 0x8000 ? -1 : 1;
  const exponent = (h >> 10) & 0x1f;
  const mantissa = h & 0x3ff;
  if (exponent === 0) return sign * mantissa * 2 ** -24;
  if (exponent === 31) return mantissa ? NaN : sign * Infinity;
  return sign * (1 + mantissa / 1024) * 2 ** (exponent - 15);
}

/** 53-Bit-Hash, kurz genug für einen Schlüssel. */
function hash(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export function buildField(
  masks: Mask[],
  image: { width: number; height: number },
  allowed: Allowed,
): MaskField | undefined {
  const grid = gridOf(image.width, image.height);
  const active = masks.filter(
    (m) =>
      m.visible &&
      isDrawn(m) &&
      (m.film !== 0 ||
        (allowed.print && (m.print !== 0 || (allowed.filter && (m.warm !== 0 || m.tint !== 0))))),
  );
  if (active.length === 0) return undefined;

  const cells = grid.width * grid.height;
  const sums = new Float32Array(cells * 4);
  for (const mask of active) {
    const cover = coverage(mask, grid);
    const values = [
      mask.film,
      allowed.print ? mask.print : 0,
      allowed.print && allowed.filter ? mask.warm : 0,
      allowed.print && allowed.filter ? mask.tint : 0,
    ];
    for (let i = 0; i < cells; i++) {
      const c = cover[i]! / 255;
      if (c === 0) continue;
      for (let k = 0; k < 4; k++) sums[i * 4 + k]! += c * values[k]!;
    }
  }

  const data = new Uint16Array(cells * 4);
  let film = false;
  let print = false;
  for (let i = 0; i < sums.length; i++) {
    const v = sums[i]!;
    if (v === 0) continue;
    data[i] = toHalf(v);
    if (i % 4 === 0) film = true;
    else print = true;
  }
  if (!film && !print) return undefined;

  const size = `${grid.width}x${grid.height}`;
  return {
    key: hash(JSON.stringify([size, allowed, active.map(({ id: _, ...rest }) => rest)])),
    filmKey: film
      ? hash(JSON.stringify([size, active.map((m) => [m.shape, m.feather, m.invert, m.film])]))
      : '',
    width: grid.width,
    height: grid.height,
    data,
    film,
    print,
  };
}
