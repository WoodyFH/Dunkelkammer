import { useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { focusOf, type Focus } from '../film/focus.ts';
import { apply, type Framing, type Point } from '../film/geometry.ts';

interface Props {
  focus: Focus;
  /** Größe des ungeschnittenen Bilds in Pixeln. */
  image: { width: number; height: number };
  framing: Framing;
  toScreen: (point: Point) => Point;
  /** Bildschirmpixel je Pixel des Ausschnitts. */
  scale: number;
  onChange: (change: Partial<Focus>) => void;
}

type Part = 'center' | 'east' | 'west' | 'north' | 'south' | 'rotate';

const ARROWS: Record<string, Point> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

const RAD = Math.PI / 180;

/** Der scharfe Bereich über dem Foto: Rand, Übergang und Anfasser. */
export function FocusOverlay({ focus, image, framing, toScreen, scale, onChange }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const drag = useRef<{ part: Part; offset: Point } | null>(null);
  const long = Math.max(image.width, image.height);
  const radial = focus.kind === 'radial';
  const setup = focusOf({ ...focus, blur: 1 });

  /** Orte in Anteilen der langen Kante des Bilds. */
  const centerUnit: Point = [(focus.center[0] * image.width) / long, (focus.center[1] * image.height) / long];
  const origin = toScreen([0, 0]);
  const screenOf = (unit: Point): Point => toScreen(apply(framing.fromSource, [unit[0] * long, unit[1] * long]));
  const unitAt = (clientX: number, clientY: number): Point => {
    const rect = root.current!.getBoundingClientRect();
    const frame: Point = [(clientX - rect.left - origin[0]) / scale, (clientY - rect.top - origin[1]) / scale];
    const [x, y] = apply(framing.toSource, frame);
    return [x / long, y / long];
  };

  const along: Point = [Math.cos(focus.angle), Math.sin(focus.angle)];
  const across: Point = [-Math.sin(focus.angle), Math.cos(focus.angle)];
  const at = (a: number, b: number): Point => [
    centerUnit[0] + along[0] * a + across[0] * b,
    centerUnit[1] + along[1] * a + across[1] * b,
  ];
  const line = (points: Point[], closed: boolean) =>
    `M${points.map((p) => screenOf(p).join(' ')).join('L')}${closed ? 'Z' : ''}`;

  let inner = '';
  let outer = '';
  const handles: { part: Part; label: string; at: Point }[] = [
    { part: 'center', label: 'Mitte des Fokus', at: screenOf(centerUnit) },
  ];
  if (radial) {
    const [rx, ry] = focus.size;
    const ring = (k: number) =>
      Array.from({ length: 72 }, (_, i) => {
        const t = (i / 72) * Math.PI * 2;
        return at(Math.cos(t) * rx * k, Math.sin(t) * ry * k);
      });
    inner = line(ring(1), true);
    outer = line(ring(1 + setup.transition), true);
    const north = screenOf(at(0, -ry));
    const c = screenOf(centerUnit);
    const away = Math.hypot(north[0] - c[0], north[1] - c[1]) || 1;
    handles.push(
      { part: 'east', label: 'Rechte Seite des Fokus', at: screenOf(at(rx, 0)) },
      { part: 'west', label: 'Linke Seite des Fokus', at: screenOf(at(-rx, 0)) },
      { part: 'north', label: 'Obere Seite des Fokus', at: north },
      { part: 'south', label: 'Untere Seite des Fokus', at: screenOf(at(0, ry)) },
      {
        part: 'rotate',
        label: 'Fokus drehen',
        at: [north[0] + ((north[0] - c[0]) / away) * 30, north[1] + ((north[1] - c[1]) / away) * 30],
      },
    );
  } else {
    const half = focus.size[0];
    const band = (d: number) => line([at(-3, d), at(3, d)], false);
    inner = band(-half) + band(half);
    outer = band(-half - setup.transition) + band(half + setup.transition);
    handles.push(
      { part: 'north', label: 'Obere Kante des Fokus', at: screenOf(at(0, -half)) },
      { part: 'south', label: 'Untere Kante des Fokus', at: screenOf(at(0, half)) },
      { part: 'rotate', label: 'Fokus drehen', at: screenOf(at(0.18, 0)) },
    );
  }

  const change = (part: Part, unit: Point, offset: Point) => {
    const v: Point = [unit[0] - centerUnit[0], unit[1] - centerUnit[1]];
    const dot = (d: Point) => v[0] * d[0] + v[1] * d[1];
    const clamp = (r: number, max = 1.5) => Math.min(max, Math.max(0.01, r));
    if (part === 'center') {
      const x = ((unit[0] - offset[0]) * long) / image.width;
      const y = ((unit[1] - offset[1]) * long) / image.height;
      onChange({ center: [Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))] });
    } else if (part === 'east' || part === 'west') {
      onChange({ size: [clamp(Math.abs(dot(along))), focus.size[1]] });
    } else if (part === 'north' || part === 'south') {
      onChange({
        size: radial
          ? [focus.size[0], clamp(Math.abs(dot(across)))]
          : [clamp(Math.abs(dot(across)), 1), 0],
      });
    } else {
      onChange({ angle: Math.atan2(v[1], v[0]) + (radial ? Math.PI / 2 : 0) });
    }
  };

  const down = (event: PointerEvent, part: Part) => {
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    const unit = unitAt(event.clientX, event.clientY);
    drag.current = { part, offset: [unit[0] - centerUnit[0], unit[1] - centerUnit[1]] };
  };
  const move = (event: PointerEvent) => {
    const held = drag.current;
    if (!held) return;
    event.stopPropagation();
    change(held.part, unitAt(event.clientX, event.clientY), held.offset);
  };
  const end = () => (drag.current = null);

  const keys = (event: KeyboardEvent, part: Part) => {
    const arrow = ARROWS[event.key];
    if (!arrow) return;
    event.preventDefault();
    event.stopPropagation();
    const step = 0.01;
    const [w, h] = [image.width / long, image.height / long];
    if (part === 'center') {
      onChange({
        center: [
          Math.min(1, Math.max(0, focus.center[0] + (arrow[0] * step) / w)),
          Math.min(1, Math.max(0, focus.center[1] + (arrow[1] * step) / h)),
        ],
      });
    } else if (part === 'rotate') {
      onChange({ angle: focus.angle + (arrow[0] + arrow[1]) * 2 * RAD });
    } else if (part === 'east' || part === 'west') {
      const d = (part === 'east' ? 1 : -1) * arrow[0] * step;
      onChange({ size: [Math.max(0.01, focus.size[0] + d), focus.size[1]] });
    } else {
      const d = (part === 'south' ? 1 : -1) * arrow[1] * step;
      onChange({
        size: radial ? [focus.size[0], Math.max(0.01, focus.size[1] + d)] : [Math.max(0.01, focus.size[0] + d), 0],
      });
    }
  };

  return (
    <div className="crop masks focus" ref={root} onDoubleClick={(event) => event.stopPropagation()}>
      <svg aria-hidden="true">
        <path className="mask-outline-back" d={inner} />
        <path className="mask-outline" d={inner} />
        <path className="focus-edge" d={outer} />
      </svg>
      {handles.map(({ part, label, at: place }) => (
        <button
          key={part}
          type="button"
          className={part === 'center' ? 'handle center' : part === 'rotate' ? 'handle turn' : 'handle'}
          aria-label={`${label}, mit Pfeiltasten verschieben`}
          style={{ left: place[0], top: place[1] }}
          onPointerDown={(event) => down(event, part)}
          onPointerMove={move}
          onPointerUp={end}
          onPointerCancel={end}
          onKeyDown={(event) => keys(event, part)}
        />
      ))}
    </div>
  );
}
