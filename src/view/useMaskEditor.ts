import { useEffect, useRef, useState } from 'react';
import { apply, type Framing, type Point } from '../film/geometry.ts';
import { brushRadius, defaultEllipse, newMask, type Mask, type Shape } from '../film/masks.ts';
import type { BrushSettings, MaskKind } from '../ui/MaskPanel.tsx';

interface Args {
  masks: Mask[];
  /** `key` fasst rasche Änderungen desselben Reglers zu einem Rückgängig-Schritt zusammen. */
  setMasks: (change: (all: Mask[]) => Mask[], key?: string) => void;
  /** Das Werkzeug Masken ist offen. */
  active: boolean;
  /** Umrechnung zwischen Ausschnitt und ungeschnittenem Bild. */
  framing: Framing | undefined;
  /** Größe des ungeschnittenen Bilds in Pixeln. */
  size: { width: number; height: number } | undefined;
}

/** Ein Strich oder Lasso, gezeichnet in Pixeln des Ausschnitts. */
export interface Live {
  points: Point[];
  radius: number;
  erase: boolean;
}

/** Punkte näher als dieser Anteil der langen Kante werden weggelassen. */
const MIN_STEP = 0.0015;

function thin(points: Point[]): Point[] {
  const out: Point[] = [];
  for (const point of points) {
    const last = out.at(-1);
    if (!last || Math.hypot(point[0] - last[0], point[1] - last[1]) >= MIN_STEP) out.push(point);
  }
  const end = points.at(-1);
  if (end && out.at(-1) !== end && out.length > 1) out[out.length - 1] = end;
  return out;
}

/** Zustand und Bedienung der Masken im Foto: auswählen, malen, Lasso, Ellipse. */
export function useMaskEditor({ masks, setMasks, active, framing, size }: Args) {
  const [selected, setSelected] = useState<number | null>(null);
  const [brush, setBrush] = useState<BrushSettings>({ size: 35, opacity: 1, erase: false });
  const [tint, setTint] = useState(true);
  const [live, setLive] = useState<Live | null>(null);
  const [ring, setRing] = useState<{ at: Point; key: number } | null>(null);
  const trail = useRef<Point[]>([]);
  const rings = useRef(0);

  useEffect(() => {
    if (active) return;
    setLive(null);
    setRing(null);
    trail.current = [];
  }, [active]);

  const mask = masks.find((m) => m.id === selected);
  const long = size ? Math.max(size.width, size.height) : 1;

  const toUnit = (frame: Point): Point => {
    const [x, y] = apply(framing!.toSource, frame);
    return [x / long, y / long];
  };
  const toFrame = (unit: Point): Point => apply(framing!.fromSource, [unit[0] * long, unit[1] * long]);
  /** Radius in Pixeln des Ausschnitts, an dem Ort des Strichs. */
  const frameRadius = (at: Point, radius: number) => {
    const source = apply(framing!.toSource, at);
    const a = apply(framing!.fromSource, source);
    const b = apply(framing!.fromSource, [source[0] + 1, source[1]]);
    return radius * long * Math.hypot(b[0] - a[0], b[1] - a[1]);
  };

  const change = (id: number, patch: Partial<Mask>) =>
    setMasks(
      (all) => all.map((m) => (m.id === id ? { ...m, ...patch } : m)),
      `mask-${id}-${Object.keys(patch).join()}`,
    );

  const add = (kind: MaskKind) => {
    if (!size) return;
    const id = Math.max(0, ...masks.map((m) => m.id)) + 1;
    const shape: Shape =
      kind === 'brush'
        ? { kind: 'brush', strokes: [] }
        : kind === 'ellipse'
          ? defaultEllipse(size.width, size.height)
          : { kind: 'lasso', points: [], closed: false, corners: kind === 'corners' };
    setMasks((all) => [...all, newMask(id, shape)]);
    setSelected(id);
    setRing(null);
    setLive(null);
  };

  const remove = (id: number) => {
    setMasks((all) => all.filter((m) => m.id !== id));
    if (selected === id) setSelected(null);
  };

  const undoStroke = (id: number) =>
    setMasks((all) =>
      all.map((m) =>
        m.id === id && m.shape.kind === 'brush'
          ? { ...m, shape: { ...m.shape, strokes: m.shape.strokes.slice(0, -1) } }
          : m,
      ),
    );

  const select = (id: number | null) => {
    setSelected(id);
    setRing(null);
    setLive(null);
  };

  /** Das Lasso ist fertig, der kleine Ring zeigt, wo es sich schließt. */
  const finish = (id: number, points: Point[], corners: boolean) => {
    change(id, { shape: { kind: 'lasso', points, closed: true, corners } });
    if (points[0]) setRing({ at: toFrame(points[0]), key: ++rings.current });
  };

  const shape = mask?.shape;
  const open = active && !!mask && mask.visible && !!framing && !!size;

  const brushing = open && shape?.kind === 'brush';
  const freeLasso = open && shape?.kind === 'lasso' && !shape.closed && !shape.corners;
  const cornerLasso = open && shape?.kind === 'lasso' && !shape.closed && shape.corners;

  const paint =
    brushing || freeLasso
      ? {
          start: (point: Point) => {
            trail.current = [point];
            setLive({
              points: [point],
              radius: brushing ? frameRadius(point, brushRadius(brush.size)) : 0,
              erase: brushing && brush.erase,
            });
          },
          move: (points: Point[]) => {
            trail.current.push(...points);
            const all = trail.current.slice();
            setLive((before) => before && { ...before, points: all });
          },
          end: () => {
            const points = thin(trail.current.map(toUnit));
            trail.current = [];
            setLive(null);
            if (!mask) return;
            if (brushing && shape?.kind === 'brush') {
              const stroke = {
                points,
                radius: brushRadius(brush.size),
                opacity: brush.opacity,
                erase: brush.erase,
              };
              change(mask.id, { shape: { ...shape, strokes: [...shape.strokes, stroke] } });
            } else if (freeLasso && points.length >= 3) {
              finish(mask.id, points, false);
            }
          },
          cancel: () => {
            trail.current = [];
            setLive(null);
          },
        }
      : undefined;

  /** Antippen setzt einen Eckpunkt des Lassos. */
  const pick = cornerLasso
    ? (point: Point) => {
        if (shape?.kind !== 'lasso' || !mask) return;
        const unit = toUnit(point);
        const inside: Point = [
          Math.min(Math.max(unit[0], 0), size!.width / long),
          Math.min(Math.max(unit[1], 0), size!.height / long),
        ];
        change(mask.id, { shape: { ...shape, points: [...shape.points, inside] } });
      }
    : undefined;

  const close = () => {
    if (mask?.shape.kind === 'lasso' && mask.shape.points.length >= 3) finish(mask.id, mask.shape.points, true);
  };

  return {
    selected,
    mask,
    select,
    add,
    change,
    remove,
    undoStroke,
    brush,
    setBrush: (patch: Partial<BrushSettings>) => setBrush((before) => ({ ...before, ...patch })),
    tint,
    setTint,
    live,
    ring,
    paint,
    pick,
    close,
  };
}
