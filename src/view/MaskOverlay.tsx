import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { apply, type Framing, type Point } from '../film/geometry.ts';
import { coverage, gridOf, type Mask, type Shape } from '../film/masks.ts';

type Ellipse = Extract<Shape, { kind: 'ellipse' }>;

interface Props {
  /** Die gewählte Maske, deren Fläche eingefärbt wird. */
  mask: Mask | undefined;
  /** Größe des ungeschnittenen Bilds in Pixeln. */
  image: { width: number; height: number };
  /** Umrechnung zwischen Ausschnitt und Bild. */
  framing: Framing;
  toScreen: (point: Point) => Point;
  /** Bildschirmpixel je Pixel des Ausschnitts. */
  scale: number;
  /** Größe der Fläche in Bildschirmpixeln. */
  box: { width: number; height: number };
  /** Fläche einfärben. */
  tint: boolean;
  /** Der Strich, der gerade gezogen wird, in Pixeln des Ausschnitts. */
  live: { points: Point[]; radius: number; erase: boolean } | null;
  /** Wo der Anfang eines Lassos geschlossen wurde, für den kleinen Ring. */
  ring: { at: Point; key: number } | null;
  onEllipse: (shape: Ellipse) => void;
  /** Das Lasso am Anfangspunkt schließen. */
  onClose: () => void;
}

/** Eine Zelle des Einfärbens in Bildschirmpixeln. */
const CELL = 3;
const RAD = Math.PI / 180;
const ARROWS: Record<string, Point> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** Die Fläche der Maske, rot gefärbt wie bei der Auswahl in einer Bildbearbeitung. */
function Tint(props: Pick<Props, 'mask' | 'image' | 'framing' | 'box'> & { origin: Point; unit: number }) {
  const { mask, image, framing, box, origin, unit } = props;
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const element = canvas.current;
    if (!element || !mask) return;
    const width = Math.max(1, Math.ceil(box.width / CELL));
    const height = Math.max(1, Math.ceil(box.height / CELL));
    element.width = width;
    element.height = height;
    const context = element.getContext('2d')!;
    const grid = gridOf(image.width, image.height);
    const cover = coverage(mask, grid);
    const picture = context.createImageData(width, height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const frame: Point = [((x + 0.5) * CELL - origin[0]) / unit, ((y + 0.5) * CELL - origin[1]) / unit];
        const [sx, sy] = apply(framing.toSource, frame);
        const gx = Math.floor((sx / image.width) * grid.width);
        const gy = Math.floor((sy / image.height) * grid.height);
        if (gx < 0 || gy < 0 || gx >= grid.width || gy >= grid.height) continue;
        const alpha = cover[gy * grid.width + gx]!;
        if (alpha === 0) continue;
        const at = (y * width + x) * 4;
        picture.data[at] = 229;
        picture.data[at + 1] = 60;
        picture.data[at + 2] = 50;
        picture.data[at + 3] = Math.round(alpha * 0.55);
      }
    }
    context.putImageData(picture, 0, 0);
  }, [mask, image.width, image.height, framing, box.width, box.height, origin[0], origin[1], unit]);

  return <canvas ref={canvas} className="mask-tint" aria-hidden="true" />;
}

export function MaskOverlay(props: Props) {
  const { mask, image, framing, toScreen, scale, box, live, ring } = props;
  const root = useRef<HTMLDivElement>(null);
  const drag = useRef<{ part: Part; offset: Point } | null>(null);
  const long = Math.max(image.width, image.height);

  // Lage des Ausschnitts auf dem Bildschirm, damit sich Zeigerorte zurückrechnen lassen.
  const origin = toScreen([0, 0]);

  const screenOf = (unit: Point): Point => toScreen(apply(framing.fromSource, [unit[0] * long, unit[1] * long]));
  const unitAt = (clientX: number, clientY: number): Point => {
    const rect = root.current!.getBoundingClientRect();
    const frame: Point = [(clientX - rect.left - origin[0]) / scale, (clientY - rect.top - origin[1]) / scale];
    const [x, y] = apply(framing.toSource, frame);
    return [x / long, y / long];
  };
  /** Bildschirmpixel je Pixel des Bilds, an einem Ort des Ausschnitts. */
  const zoomAt = (frame: Point) => {
    const [source] = [apply(framing.toSource, frame)];
    const a = apply(framing.fromSource, source);
    const b = apply(framing.fromSource, [source[0] + 1, source[1]]);
    return Math.hypot(b[0] - a[0], b[1] - a[1]) * scale;
  };

  const shape = mask?.shape;
  const visible = mask?.visible !== false;

  // ---- Lasso und Strich -----------------------------------------------------
  const line = (points: Point[], closed: boolean) =>
    points.length === 0
      ? ''
      : `M${points.map((p) => screenOf(p).join(' ')).join('L')}${closed ? 'Z' : ''}`;

  let outline = '';
  let start: Point | null = null;
  if (shape?.kind === 'lasso') {
    outline = line(shape.points, shape.closed);
    if (!shape.closed && shape.points.length > 0) start = screenOf(shape.points[0]!);
  }

  // ---- Ellipse --------------------------------------------------------------
  type Part = 'center' | 'east' | 'west' | 'north' | 'south' | 'rotate';
  const handles: { part: Part; label: string; at: Point }[] = [];
  if (shape?.kind === 'ellipse') {
    const { center, radii, angle } = shape;
    const ex: Point = [Math.cos(angle), Math.sin(angle)];
    const ey: Point = [-Math.sin(angle), Math.cos(angle)];
    const at = (a: number, b: number): Point => [
      center[0] + ex[0] * a + ey[0] * b,
      center[1] + ex[1] * a + ey[1] * b,
    ];
    const c = screenOf(center);
    const north = screenOf(at(0, -radii[1]));
    const away = Math.hypot(north[0] - c[0], north[1] - c[1]) || 1;
    handles.push(
      { part: 'center', label: 'Mitte der Ellipse', at: c },
      { part: 'east', label: 'Rechte Seite der Ellipse', at: screenOf(at(radii[0], 0)) },
      { part: 'west', label: 'Linke Seite der Ellipse', at: screenOf(at(-radii[0], 0)) },
      { part: 'north', label: 'Obere Seite der Ellipse', at: north },
      { part: 'south', label: 'Untere Seite der Ellipse', at: screenOf(at(0, radii[1])) },
      {
        part: 'rotate',
        label: 'Ellipse drehen',
        at: [north[0] + ((north[0] - c[0]) / away) * 30, north[1] + ((north[1] - c[1]) / away) * 30],
      },
    );
    const steps = 72;
    const ring_: Point[] = Array.from({ length: steps }, (_, i) => {
      const t = (i / steps) * Math.PI * 2;
      return at(Math.cos(t) * radii[0], Math.sin(t) * radii[1]);
    });
    outline = line(ring_, true);
  }

  const change = (part: Part, unit: Point, offset: Point) => {
    if (shape?.kind !== 'ellipse') return;
    const { center, radii, angle } = shape;
    const ex: Point = [Math.cos(angle), Math.sin(angle)];
    const ey: Point = [-Math.sin(angle), Math.cos(angle)];
    const v: Point = [unit[0] - center[0], unit[1] - center[1]];
    const clamp = (r: number) => Math.min(1.5, Math.max(0.01, r));
    if (part === 'center') {
      props.onEllipse({ ...shape, center: [unit[0] - offset[0], unit[1] - offset[1]] });
    } else if (part === 'east' || part === 'west') {
      props.onEllipse({ ...shape, radii: [clamp(Math.abs(v[0] * ex[0] + v[1] * ex[1])), radii[1]] });
    } else if (part === 'north' || part === 'south') {
      props.onEllipse({ ...shape, radii: [radii[0], clamp(Math.abs(v[0] * ey[0] + v[1] * ey[1]))] });
    } else {
      props.onEllipse({ ...shape, angle: Math.atan2(v[1], v[0]) + Math.PI / 2 });
    }
  };

  const down = (event: PointerEvent, part: Part) => {
    event.stopPropagation();
    if (shape?.kind !== 'ellipse') return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const unit = unitAt(event.clientX, event.clientY);
    drag.current = { part, offset: [unit[0] - shape.center[0], unit[1] - shape.center[1]] };
  };
  const move = (event: PointerEvent) => {
    const held = drag.current;
    if (!held) return;
    event.stopPropagation();
    change(held.part, unitAt(event.clientX, event.clientY), held.offset);
  };
  const end = () => (drag.current = null);

  const keys = (event: KeyboardEvent, part: Part) => {
    if (shape?.kind !== 'ellipse') return;
    const arrow = ARROWS[event.key];
    if (!arrow) return;
    event.preventDefault();
    event.stopPropagation();
    const step = 0.01;
    const { center, radii, angle } = shape;
    if (part === 'center') {
      props.onEllipse({ ...shape, center: [center[0] + arrow[0] * step, center[1] + arrow[1] * step] });
    } else if (part === 'rotate') {
      props.onEllipse({ ...shape, angle: angle + (arrow[0] + arrow[1]) * 2 * RAD });
    } else if (part === 'east' || part === 'west') {
      const d = (part === 'east' ? 1 : -1) * arrow[0] * step;
      props.onEllipse({ ...shape, radii: [Math.max(0.01, radii[0] + d), radii[1]] });
    } else {
      const d = (part === 'south' ? 1 : -1) * arrow[1] * step;
      props.onEllipse({ ...shape, radii: [radii[0], Math.max(0.01, radii[1] + d)] });
    }
  };

  // ---- Strich, der gerade gezogen wird --------------------------------------
  let stroke: { d: string; width: number; at: Point } | null = null;
  if (live && live.points.length > 0) {
    const first = live.points[0]!;
    const width = live.radius * 2 * zoomAt(first);
    stroke = {
      d: `M${live.points.map((p) => toScreen(p).join(' ')).join('L')}`,
      width,
      at: toScreen(live.points.at(-1)!),
    };
  }

  const ringAt = ring ? toScreen(ring.at) : null;

  return (
    <div className="crop masks" ref={root} onDoubleClick={(event) => event.stopPropagation()}>
      {props.tint && mask && visible && (
        <Tint
          mask={mask}
          image={image}
          framing={framing}
          box={box}
          origin={origin}
          unit={scale}
        />
      )}
      <svg aria-hidden="true">
        {outline && <path className="mask-outline-back" d={outline} />}
        {outline && <path className="mask-outline" d={outline} />}
        {stroke && (
          <>
            <path
              className={live!.erase ? 'mask-live erase' : 'mask-live'}
              d={stroke.d}
              style={{ strokeWidth: Math.max(2, stroke.width) }}
            />
            <circle
              className="mask-brush"
              cx={stroke.at[0]}
              cy={stroke.at[1]}
              r={Math.max(1, stroke.width / 2)}
            />
          </>
        )}
      </svg>

      {start && shape?.kind === 'lasso' && shape.corners && shape.points.length >= 3 && (
        <button
          type="button"
          className="handle close"
          aria-label="Lasso schließen"
          style={{ left: start[0], top: start[1] }}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={props.onClose}
        />
      )}
      {start && (shape?.kind !== 'lasso' || !shape.corners || shape.points.length < 3) && (
        <span className="mask-start" style={{ left: start[0], top: start[1] }} aria-hidden="true" />
      )}

      {handles.map(({ part, label, at }) => (
        <button
          key={part}
          type="button"
          className={part === 'center' ? 'handle center' : part === 'rotate' ? 'handle turn' : 'handle'}
          aria-label={`${label}, mit Pfeiltasten verschieben`}
          style={{ left: at[0], top: at[1] }}
          onPointerDown={(event) => down(event, part)}
          onPointerMove={move}
          onPointerUp={end}
          onPointerCancel={end}
          onKeyDown={(event) => keys(event, part)}
        />
      ))}

      {ringAt && <span key={ring!.key} className="mask-ring" style={{ left: ringAt[0], top: ringAt[1] }} />}
    </div>
  );
}
