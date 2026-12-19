/**
 * Fokus wie in Snapseed: Ein Bereich bleibt scharf, außerhalb wird das Bild
 * unscharf, und innen lässt sich nachschärfen. Die Unschärfe ist eine echte
 * Objektivunschärfe, eine Scheibe aus dem Licht der Szene vor dem Film, also
 * mit Lichtern, die sich als Scheiben abzeichnen. Das Nachschärfen wirkt als
 * unscharfe Maske im selben Schritt wie „Schärfe“.
 *
 * Der Mittelpunkt steht in Anteilen von Breite und Höhe des ungeschnittenen
 * Bilds, alle Längen in Anteilen der langen Kante.
 */
import type { Point } from './geometry.ts';

export type FocusKind = 'radial' | 'linear';

export interface Focus {
  kind: FocusKind;
  /** Mitte des scharfen Bereichs, Anteile von Breite und Höhe. */
  center: Point;
  /**
   * Radial: die beiden Halbachsen. Linear: die halbe Breite des scharfen
   * Streifens, die zweite Zahl bleibt ungenutzt.
   */
  size: Point;
  /** Drehung des Bereichs in Bogenmaß. */
  angle: number;
  /** Unschärfe außerhalb, 0 bis 100. */
  blur: number;
  /** Weicher Übergang zwischen scharf und unscharf, 0 bis 100. */
  transition: number;
  /** Nachschärfen innen, 0 bis 100. */
  sharpen: number;
}

export const NO_FOCUS: Focus = {
  kind: 'radial',
  center: [0.5, 0.5],
  size: [0.2, 0.15],
  angle: 0,
  blur: 0,
  transition: 50,
  sharpen: 0,
};

/** Größte Unschärfe (Radius der Scheibe) in Anteilen der langen Kante. */
export const MAX_BLUR = 0.025;
/** Stärke des Nachschärfens bei 100, wie bei „Schärfe“. */
export const SHARPEN_GAIN = 1.5;

/** Ob der Fokus etwas ändert. */
export const isFocused = (focus: Focus) => focus.blur > 0 || focus.sharpen > 0;

/** Was der Shader braucht, 0 bei „aus“. */
export interface FocusSetup {
  /** 0 aus, 1 radial, 2 linear. */
  kind: 0 | 1 | 2;
  center: Point;
  angle: number;
  /** Radial: beide Halbachsen. Linear: halbe Breite und 0. */
  size: Point;
  /** Breite des Übergangs: radial in Halbachsen, linear in Anteilen der langen Kante. */
  transition: number;
  /** Radius der größten Unschärfe, in Anteilen der langen Kante. */
  blur: number;
  sharpen: number;
}

export const NO_FOCUS_SETUP: FocusSetup = {
  kind: 0,
  center: [0.5, 0.5],
  angle: 0,
  size: [1, 1],
  transition: 0.1,
  blur: 0,
  sharpen: 0,
};

export function focusOf(focus: Focus): FocusSetup {
  if (!isFocused(focus)) return NO_FOCUS_SETUP;
  const radial = focus.kind === 'radial';
  const t = focus.transition / 100;
  return {
    kind: radial ? 1 : 2,
    center: focus.center,
    angle: focus.angle,
    size: radial ? focus.size : [focus.size[0], 0],
    transition: radial ? 0.05 + t * 1.2 : 0.01 + t * 0.4,
    blur: (focus.blur / 100) * MAX_BLUR,
    sharpen: (focus.sharpen / 100) * SHARPEN_GAIN,
  };
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/**
 * Wie unscharf ein Ort ist, 0 im Fokus bis 1 ganz außen. `at` in Anteilen von
 * Breite und Höhe, `aspect` ist Breite durch lange Kante und Höhe durch lange
 * Kante. Dasselbe rechnet der Shader.
 */
export function blurAt(setup: FocusSetup, at: Point, extent: Point): number {
  if (setup.kind === 0) return 0;
  const x = (at[0] - setup.center[0]) * extent[0];
  const y = (at[1] - setup.center[1]) * extent[1];
  const c = Math.cos(setup.angle);
  const s = Math.sin(setup.angle);
  const u = x * c + y * s;
  const v = -x * s + y * c;
  if (setup.kind === 1) {
    const r = Math.hypot(u / setup.size[0], v / setup.size[1]);
    return smooth(1, 1 + setup.transition, r);
  }
  return smooth(setup.size[0], setup.size[0] + setup.transition, Math.abs(v));
}

/** Eine Ellipse, die etwa ein Drittel des Bilds scharf lässt. */
export function defaultFocus(width: number, height: number): Focus {
  const long = Math.max(width, height);
  return {
    ...NO_FOCUS,
    size: [0.25, (0.25 * Math.min(width, height)) / long / 0.8],
  };
}
