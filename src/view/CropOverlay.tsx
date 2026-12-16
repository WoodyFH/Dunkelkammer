import { useRef, type KeyboardEvent, type PointerEvent } from 'react';
import {
  corners as cornersOf,
  inside,
  isConvex,
  ratioOf,
  type Framing,
  type Geometry,
  type Point,
  type Quad,
} from '../film/geometry.ts';

type Rect = Framing['rect'];

interface Props {
  /** Umrechnung mit dem ganzen Bild. */
  framing: Framing;
  geometry: Geometry;
  source: { width: number; height: number };
  toScreen: (point: Point) => Point;
  /** Bildschirmpixel je Ergebnispixel. */
  scale: number;
  /** Ecken ziehen statt Ausschnitt. */
  corners: boolean;
  onChange: (change: Partial<Geometry>, key: string) => void;
}

/** Anfasser: welche Kanten er bewegt (−1 links/oben, 1 rechts/unten). */
const HANDLES = [
  [-1, -1, 'Ecke links oben'],
  [0, -1, 'Kante oben'],
  [1, -1, 'Ecke rechts oben'],
  [1, 0, 'Kante rechts'],
  [1, 1, 'Ecke rechts unten'],
  [0, 1, 'Kante unten'],
  [-1, 1, 'Ecke links unten'],
  [-1, 0, 'Kante links'],
] as const;

const ARROWS: Record<string, Point> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

function resized([x, y, w, h]: Rect, hx: number, hy: number, [dx, dy]: Point, ratio: number | null, min: number): Rect {
  if (hx === 0 && hy === 0) return [x + dx, y + dy, w, h];
  let width = Math.max(min, w + hx * dx);
  let height = Math.max(min, h + hy * dy);
  if (ratio) {
    // An einer Ecke entscheidet die Richtung, in die weiter gezogen wurde.
    const byWidth = hx !== 0 && (hy === 0 || Math.abs(dx) >= Math.abs(dy) * ratio);
    if (byWidth) height = width / ratio;
    else width = height * ratio;
  }
  // Die gegenüberliegende Seite bleibt stehen, bei Kanten die Mitte der anderen Richtung.
  const left = hx === 1 ? x : hx === -1 ? x + w - width : x + (w - width) / 2;
  const top = hy === 1 ? y : hy === -1 ? y + h - height : y + (h - height) / 2;
  return [left, top, width, height];
}

export function CropOverlay({ framing, geometry, source, toScreen, scale, corners, onChange }: Props) {
  const drag = useRef<{ x: number; y: number; rect: Rect; corners: Quad; index: number } | null>(null);
  const [x, y, w, h] = framing.rect;
  const { anchor, unit, quad } = framing;
  const bounds = { width: framing.width, height: framing.height };
  const ratio = geometry.aspect === 'free' ? null : (ratioOf(geometry, source.width, source.height) ?? w / h);

  const commit = (from: Rect, to: Rect) => {
    // Was über das Bild hinausginge, wird bis an den Rand zurückgenommen.
    let low = 0;
    let high = 1;
    const mix = (t: number) => from.map((v, i) => v + (to[i]! - v) * t) as Rect;
    if (inside(quad, to)) low = 1;
    else {
      for (let i = 0; i < 20; i++) {
        const mid = (low + high) / 2;
        if (inside(quad, mix(mid))) low = mid;
        else high = mid;
      }
    }
    const [a, b, c, d] = mix(low);
    const center = [(a + c / 2 - anchor[0]) / unit, (b + d / 2 - anchor[1]) / unit] as const;
    onChange({ crop: [center[0], center[1], c / unit, d / unit] }, 'crop');
  };

  const moveCorner = (from: Quad, index: number, [dx, dy]: Point) => {
    const odd = geometry.turns % 2 !== 0;
    const width = odd ? source.height : source.width;
    const height = odd ? source.width : source.height;
    // Die Verschiebung zurückdrehen, die Ecken gelten vor dem Geraderichten.
    const angle = (-geometry.angle * Math.PI) / 180;
    const rx = dx * Math.cos(angle) - dy * Math.sin(angle);
    const ry = dx * Math.sin(angle) + dy * Math.cos(angle);
    const next = from.map((p) => [...p]) as Quad;
    next[index] = [from[index]![0] + rx / width, from[index]![1] + ry / height];
    if (isConvex(cornersOf({ ...geometry, corners: next }, source.width, source.height))) {
      onChange({ corners: next, crop: null }, `corner-${index}`);
    }
  };

  const start = (event: PointerEvent, index: number) => {
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, rect: framing.rect, corners: geometry.corners, index };
  };
  const move = (event: PointerEvent, hx: number, hy: number) => {
    const from = drag.current;
    if (!from) return;
    event.stopPropagation();
    const delta: Point = [(event.clientX - from.x) / scale, (event.clientY - from.y) / scale];
    if (corners) moveCorner(from.corners, from.index, delta);
    else commit(from.rect, resized(from.rect, hx, hy, delta, ratio, Math.min(bounds.width, bounds.height) * 0.05));
  };
  const end = () => (drag.current = null);

  const keys = (event: KeyboardEvent, hx: number, hy: number, index: number) => {
    const arrow = ARROWS[event.key];
    if (!arrow) return;
    event.preventDefault();
    event.stopPropagation();
    const step = Math.max(bounds.width, bounds.height) * 0.01;
    const delta: Point = [arrow[0] * step, arrow[1] * step];
    if (corners) moveCorner(geometry.corners, index, delta);
    else commit(framing.rect, resized(framing.rect, hx, hy, delta, ratio, step * 5));
  };

  const path = (points: Point[]) => `M${points.map((p) => toScreen(p).join(' ')).join('L')}Z`;
  const rect = path([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);
  const thirds = [1, 2]
    .flatMap((i) => [
      [[x + (w * i) / 3, y], [x + (w * i) / 3, y + h]],
      [[x, y + (h * i) / 3], [x + w, y + (h * i) / 3]],
    ])
    .map(([a, b]) => `M${toScreen(a as Point).join(' ')}L${toScreen(b as Point).join(' ')}`)
    .join('');

  const handle = (point: Point, label: string, hx: number, hy: number, index: number, move_ = false) => {
    const [left, top] = toScreen(point);
    return (
      <button
        key={label}
        type="button"
        className={move_ ? 'handle area' : 'handle'}
        aria-label={`${label}, mit Pfeiltasten verschieben`}
        style={{ left, top }}
        onPointerDown={(event) => start(event, index)}
        onPointerMove={(event) => move(event, hx, hy)}
        onPointerUp={end}
        onPointerCancel={end}
        onKeyDown={(event) => keys(event, hx, hy, index)}
      />
    );
  };

  const [ox, oy] = toScreen([x, y]);
  const [ex, ey] = toScreen([x + w, y + h]);

  return (
    <div className="crop" onDoubleClick={(event) => event.stopPropagation()}>
      <svg aria-hidden="true">
        {/* Außerhalb des Bilds ist nichts, außerhalb des Ausschnitts abgedunkelt. */}
        <path className="void" d={`M0 0H9999V9999H0Z${path(quad)}`} fillRule="evenodd" />
        <path className="shade" d={`${path(quad)}${rect}`} fillRule="evenodd" />
        <path className="grid" d={thirds} />
        <path className="frame-outline" d={rect} />
        <path className="frame-line" d={rect} />
      </svg>
      {corners ? (
        quad.map((point, i) => handle(point, `Bildecke ${i + 1}`, 0, 0, i))
      ) : (
        <>
          <button
            type="button"
            className="handle area"
            aria-label="Ausschnitt, mit Pfeiltasten verschieben"
            style={{ left: ox, top: oy, width: ex - ox, height: ey - oy }}
            onPointerDown={(event) => start(event, 0)}
            onPointerMove={(event) => move(event, 0, 0)}
            onPointerUp={end}
            onPointerCancel={end}
            onKeyDown={(event) => keys(event, 0, 0, 0)}
          />
          {HANDLES.map(([hx, hy, label], i) =>
            handle([x + ((hx + 1) / 2) * w, y + ((hy + 1) / 2) * h], label, hx, hy, i),
          )}
        </>
      )}
    </div>
  );
}

/** Beim Ausrichten steht der Rahmen still, darunter dreht sich das Foto. */
export function AlignGrid({ framing, toScreen }: Pick<Props, 'framing' | 'toScreen'>) {
  const [x, y, w, h] = framing.rect;
  const line = (a: Point, b: Point) => `M${toScreen(a).join(' ')}L${toScreen(b).join(' ')}`;
  const grid = [1, 2, 3, 4, 5]
    .flatMap((i) => [
      line([x + (w * i) / 6, y], [x + (w * i) / 6, y + h]),
      line([x, y + (h * i) / 6], [x + w, y + (h * i) / 6]),
    ])
    .join('');
  return (
    <div className="crop align">
      <svg aria-hidden="true">
        <path className="grid" d={grid} />
      </svg>
    </div>
  );
}
