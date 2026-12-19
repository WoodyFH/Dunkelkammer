import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type Ref,
} from 'react';
import type { Framing, Point } from '../film/geometry.ts';
import type { DisplaySpace } from '../color/spaces.ts';
import { Columns2, Eye, Maximize, Minimize2 } from 'lucide-react';
import {
  NoWebGpu,
  Renderer,
  type Look,
  type Picture,
  type Sample,
  type SheetRequest,
  type Show,
  type Stage,
} from './renderer.ts';
import { easeOut, reduced } from './motion.ts';
import { clampView, fitScale, fitView, origin, panBy, zoomAt, type Size, type View } from './viewport.ts';

export interface PhotoControls {
  /** JPEG in voller Auflösung, erst wenn diese gerechnet ist. */
  exportJpeg: (onProgress?: (done: number) => void) => Promise<Blob>;
  contactSheet: (request: SheetRequest) => Promise<void>;
  closeContactSheet: () => void;
  /** Mittelwert um einen Punkt des ungeschnittenen Bilds. */
  sample: (x: number, y: number) => Promise<Sample>;
}

interface Props {
  /** Nächstes Bild für die Textur. null lässt die bisherige stehen. */
  picture: Picture | null;
  look: Look | undefined;
  /** Volle Auflösung wird gebraucht (Zoom oder Export). */
  wantFull: boolean;
  /** Bildgröße in voller Auflösung. */
  full: Size;
  /** Größe des Ausschnitts, er wird angezeigt. */
  frame: Size;
  /** Die Umrechnung zu dieser Größe, auch bevor neu gerechnet ist. */
  framing: Framing;
  /** Liegt über dem Foto: Anfasser und Marken. */
  overlay?: (toScreen: (point: Point) => Point, scale: number, box: Size) => ReactNode;
  /** Beim Zuschneiden bleibt das ganze Bild eingepasst. */
  fixed?: boolean;
  /** Antippen wählt eine Stelle, in Koordinaten des Ausschnitts. */
  onPick?: (point: Point) => void;
  /**
   * Zeichnen mit einem Finger statt Verschieben, Punkte in Koordinaten des
   * Ausschnitts. Ein zweiter Finger bricht ab und zoomt wie sonst.
   */
  paint?: {
    start: (point: Point) => void;
    move: (points: Point[]) => void;
    end: () => void;
    cancel: () => void;
  };
  space: DisplaySpace;
  label: string;
  controls: Ref<PhotoControls>;
  /** Das Aussehen ohne die Bearbeitungen, für den Knopf „Vergleich“. Ohne Angabe gibt es ihn nicht. */
  before?: Look;
  /** Das Bild liegt auf der Grafikkarte, die Zahlen dürfen verworfen werden. */
  onLoaded: () => void;
  onBusy: (stage: Stage | null) => void;
  onRendered: (stage: Stage, ms: number, look: Look) => void;
  onScale: (scale: number) => void;
  onError: (message: string) => void;
  onProgress: (done: number) => void;
}

const NO_WEBGPU =
  'Dieser Browser bietet hier kein WebGPU. Nimm Safari ab iOS 26 oder aktuelles Chrome oder Edge. Über das WLAN braucht WebGPU eine HTTPS-Adresse.';

/** Zeitfenster und Abstand, in denen zwei Tipper als Doppeltippen zählen. */
const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_PX = 30;

export function PhotoView(props: Props) {
  const { picture, look, wantFull, full, space, label, controls } = props;
  const { onScale, onError } = props;
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<Renderer | null>(null);
  const view = useRef<View | null>(null);
  const show = useRef<Show>('film');
  const frame = useRef(0);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const tap = useRef({ time: 0, x: 0, y: 0, moved: 0 });
  /** Der Zeiger, der gerade zeichnet. */
  const painting = useRef<number | null>(null);
  const [ready, setReady] = useState(false);
  const [neutral, setNeutral] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [zoom, setZoom] = useState({ percent: 0, fitted: true, full: false });
  // Für die Überlagerung, sie muss Zoom und Größe folgen.
  const [placed, setPlaced] = useState<{ view: View; width: number; height: number; css: number }>();
  const fitted = useRef(true);
  // Die Ereignisse des Renderers sollen immer die neuesten Funktionen treffen.
  const latest = useRef(props);
  latest.current = props;

  const { width, height } = props.frame;
  const { width: fullWidth, height: fullHeight } = full;

  const surface = (): Size => canvas.current ?? { width: 1, height: 1 };

  const redraw = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const { frame: size, framing } = latest.current;
      // Während einer Überblendung wird weitergezeichnet.
      if (view.current && renderer.current?.draw(view.current, size, show.current, framing)) redraw();
    });
  }, []);

  // Beim Ausrichten füllt der Ausschnitt immer die Fläche, auch über 100 %, so
  // wirkt ein kleinerer Rahmen wie Heranzoomen.
  const fitFrame = (size: Size, element: Size) =>
    fitView(size, element, latest.current.fixed ? Infinity : undefined);
  const wasFixed = useRef(false);

  /** Übernimmt einen neuen Ausschnitt und zeichnet im nächsten Frame. */
  const apply = useCallback(
    (next: View) => {
      const size = { width, height };
      view.current = next;
      const fit = fitScale(size, surface());
      fitted.current = latest.current.fixed === true || next.scale <= fit * 1.001;
      setZoom({
        percent: Math.round(next.scale * 100),
        fitted: fitted.current,
        full: next.scale >= 0.999,
      });
      onScale(next.scale);
      const element = canvas.current!;
      setPlaced({
        view: next,
        width: element.width,
        height: element.height,
        css: element.clientWidth / Math.max(1, element.width),
      });
      redraw();
    },
    [width, height, onScale, redraw],
  );

  useEffect(() => {
    let gone = false;
    Renderer.create(canvas.current!, space, {
      onBusy: (stage) => {
        if (!gone) latest.current.onBusy(stage);
      },
      onRendered: (stage, ms, look) => {
        if (gone) return;
        redraw();
        latest.current.onRendered(stage, ms, look);
      },
      onError: (message) => {
        if (!gone) latest.current.onError(message);
      },
      onProgress: (done) => {
        if (!gone) latest.current.onProgress(done);
      },
      onBefore: () => {
        if (!gone) redraw();
      },
    }).then(
      (created) => {
        if (gone) return created.destroy();
        renderer.current = created;
        setReady(true);
        void created.lost.then(() => {
          if (!gone) onError('Die Grafikkarte hat die Verbindung verloren. Öffne die Datei noch einmal.');
        });
      },
      (error) => {
        if (!gone) onError(error instanceof NoWebGpu ? NO_WEBGPU : String(error));
      },
    );
    return () => {
      gone = true;
      cancelAnimationFrame(frame.current);
      renderer.current?.destroy();
      renderer.current = null;
    };
  }, [space, onError, redraw]);

  useImperativeHandle(
    controls,
    () => ({
      exportJpeg: (onProgress) => {
        if (!renderer.current) return Promise.reject(new Error('Noch nicht bereit.'));
        return renderer.current.exportJpeg(onProgress);
      },
      contactSheet: (request) => {
        if (!renderer.current) return Promise.reject(new Error('Noch nicht bereit.'));
        return renderer.current.contactSheet(request);
      },
      closeContactSheet: () => renderer.current?.closeContactSheet(),
      sample: (x, y) => {
        if (!renderer.current) return Promise.reject(new Error('Noch nicht bereit.'));
        return renderer.current.sample(x, y);
      },
    }),
    [],
  );

  useEffect(() => {
    if (ready && look) renderer.current!.setLook(look);
  }, [ready, look]);

  useEffect(() => {
    if (ready) renderer.current!.setBefore(props.before ?? null);
  }, [ready, props.before]);

  // Ohne den Vergleich bleibt nichts hängen, auch wenn er mitten im Halten verschwindet.
  useEffect(() => {
    if (!props.before && comparing) compareBefore(false);
  }, [props.before]);

  useEffect(() => {
    if (!ready || !picture) return;
    renderer.current!.setPicture(picture, { width: fullWidth, height: fullHeight });
    if (!view.current) apply(fitView(latest.current.frame, surface()));
    latest.current.onLoaded();
  }, [ready, picture, fullWidth, fullHeight, apply]);

  useEffect(() => {
    if (ready) renderer.current!.setWantFull(wantFull);
  }, [ready, wantFull, picture]);

  // Eine neue Drehung oder Entzerrung ist sofort zu sehen.
  useEffect(redraw, [props.framing, redraw]);

  useEffect(() => {
    if (view.current && (props.fixed || wasFixed.current)) apply(fitFrame({ width, height }, surface()));
    wasFixed.current = props.fixed === true;
  }, [props.fixed, width, height, apply]);

  // Die Zeichenfläche folgt der Größe in Gerätepixeln.
  useEffect(() => {
    const element = canvas.current!;
    const observer = new ResizeObserver(([entry]) => {
      const exact = entry!.devicePixelContentBoxSize?.[0];
      const box = entry!.contentRect;
      element.width = Math.max(1, exact?.inlineSize ?? Math.round(box.width * devicePixelRatio));
      element.height = Math.max(1, exact?.blockSize ?? Math.round(box.height * devicePixelRatio));
      if (!view.current) return;
      const size = { width, height };
      apply(fitted.current ? fitFrame(size, element) : clampView(view.current, size, element));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [width, height, apply]);

  /** Solange gehalten, ist die neutrale RAW-Entwicklung zu sehen. */
  const compare = (on: boolean) => {
    show.current = on ? 'neutral' : 'film';
    setNeutral(on);
    redraw();
  };

  /** Solange gehalten, ist der Abzug ohne die Bearbeitungen zu sehen. */
  const compareBefore = (on: boolean) => {
    show.current = on ? 'before' : 'film';
    setComparing(on);
    renderer.current?.setWantBefore(on);
    redraw();
  };

  const motion = useRef(0);
  /** Beim Ziehen die Lage ohne Grenzen, für den weichen Rand, und die Spur. */
  const drag = useRef<{ raw: View; trail: { x: number; y: number; time: number }[] } | null>(null);
  const stop = useCallback(() => cancelAnimationFrame(motion.current), []);
  useEffect(() => stop, [stop]);

  /** Fährt zu einem neuen Ausschnitt. Der Punkt unter dem Finger bleibt liegen. */
  const glide = (to: View) => {
    stop();
    const from = view.current;
    if (!from || reduced()) return apply(to);
    const start = performance.now();
    const step = (now: number) => {
      const t = easeOut(Math.min(1, Math.max(0, (now - start) / 250)));
      const scale = from.scale * (to.scale / from.scale) ** t;
      const span = 1 / from.scale - 1 / to.scale;
      const k = Math.abs(span) > 1e-9 ? (1 / from.scale - 1 / scale) / span : t;
      if (t >= 1) return apply(to);
      apply({
        scale,
        centerX: from.centerX + (to.centerX - from.centerX) * k,
        centerY: from.centerY + (to.centerY - from.centerY) * k,
      });
      motion.current = requestAnimationFrame(step);
    };
    motion.current = requestAnimationFrame(step);
  };

  /** Nach dem Loslassen weiterlaufen und am Rand zurückfedern. */
  const coast = (vx: number, vy: number) => {
    stop();
    let last = performance.now();
    const step = (now: number) => {
      const current = view.current!;
      const dt = Math.max(0, Math.min(32, now - last));
      last = now;
      const limit = clampView(current, { width, height }, surface());
      const axis = (at: number, bound: number, speed: number): [number, number] =>
        Math.abs(bound - at) > 0.5 / current.scale
          ? [at + (bound - at) * (1 - Math.exp(-dt / 90)), speed * Math.exp(-dt / 40)]
          : [at + speed * dt, speed * Math.exp(-dt / 300)];
      const [centerX, nextX] = axis(current.centerX, limit.centerX, vx);
      const [centerY, nextY] = axis(current.centerY, limit.centerY, vy);
      vx = nextX;
      vy = nextY;
      const still =
        Math.hypot(vx, vy) * current.scale < 0.02 &&
        Math.hypot(limit.centerX - centerX, limit.centerY - centerY) * current.scale < 0.6;
      apply(still ? limit : { ...current, centerX, centerY });
      if (!still) motion.current = requestAnimationFrame(step);
    };
    motion.current = requestAnimationFrame(step);
  };

  /** Position eines Zeigers in Gerätepixeln der Zeichenfläche. */
  const local = (clientX: number, clientY: number) => {
    const element = canvas.current!;
    const rect = element.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) * element.width) / rect.width,
      y: ((clientY - rect.top) * element.height) / rect.height,
    };
  };

  const zoomTo = useCallback(
    (scale: number, x = surface().width / 2, y = surface().height / 2) => {
      stop();
      if (view.current) apply(zoomAt(view.current, scale, x, y, { width, height }, surface()));
    },
    [width, height, apply, stop],
  );
  /** Wie zoomTo, aber sichtbar gefahren. */
  const glideTo = (scale: number, x = surface().width / 2, y = surface().height / 2) => {
    if (view.current) glide(zoomAt(view.current, scale, x, y, { width, height }, surface()));
  };

  const toggle = (x: number, y: number) =>
    glideTo(fitted.current ? 1 : fitScale({ width, height }, surface()), x, y);

  // Mausrad und Trackpad. Nicht passiv, damit die Seite nicht mitscrollt.
  useEffect(() => {
    const element = stage.current!;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      if (!view.current || latest.current.fixed) return;
      const lines = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
      // Ein Kneifen am Trackpad kommt als Rad mit ctrlKey und kleinen Werten an.
      const factor = Math.exp(-event.deltaY * lines * (event.ctrlKey ? 0.01 : 0.0015));
      const at = local(event.clientX, event.clientY);
      zoomTo(view.current.scale * factor, at.x, at.y);
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [zoomTo]);

  /** Ein Ort der Zeichenfläche als Punkt des Ausschnitts. */
  const framePoint = (clientX: number, clientY: number): Point | null => {
    if (!view.current) return null;
    const at = local(clientX, clientY);
    const corner = origin(view.current, surface());
    return [corner.x + at.x / view.current.scale, corner.y + at.y / view.current.scale];
  };

  const down = (event: PointerEvent) => {
    if (props.fixed) return;
    const paint = latest.current.paint;
    if (painting.current !== null) {
      // Ein zweiter Finger: der Strich war nur eine Berührung beim Zoomen.
      paint?.cancel();
      painting.current = null;
    } else if (paint && pointers.current.size === 0 && event.button === 0) {
      const point = framePoint(event.clientX, event.clientY);
      if (point) {
        stop();
        drag.current = null;
        event.currentTarget.setPointerCapture(event.pointerId);
        pointers.current.set(event.pointerId, local(event.clientX, event.clientY));
        painting.current = event.pointerId;
        paint.start(point);
        return;
      }
    }
    stop();
    drag.current = view.current ? { raw: view.current, trail: [] } : null;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, local(event.clientX, event.clientY));
    tap.current.moved = pointers.current.size > 1 ? Infinity : 0;
  };

  const move = (event: PointerEvent) => {
    if (painting.current === event.pointerId) {
      pointers.current.set(event.pointerId, local(event.clientX, event.clientY));
      // Bei schnellen Strichen kommen mehrere Punkte in einem Ereignis.
      const events = event.nativeEvent.getCoalescedEvents?.() ?? [];
      const points = (events.length > 0 ? events : [event.nativeEvent])
        .map((e) => framePoint(e.clientX, e.clientY))
        .filter((point): point is Point => point !== null);
      if (points.length > 0) latest.current.paint?.move(points);
      return;
    }
    const before = pointers.current.get(event.pointerId);
    if (!before || !view.current) return;
    const now = local(event.clientX, event.clientY);
    const others = [...pointers.current].filter(([id]) => id !== event.pointerId);
    pointers.current.set(event.pointerId, now);
    tap.current.moved += Math.hypot(now.x - before.x, now.y - before.y);
    const size = { width, height };

    if (others.length === 0) {
      const held = drag.current;
      if (fitted.current || !held || reduced()) {
        apply(panBy(view.current, now.x - before.x, now.y - before.y, size, surface()));
        return;
      }
      // Über den Rand hinaus folgt das Bild nur noch zu einem Teil.
      held.raw = {
        scale: view.current.scale,
        centerX: held.raw.centerX - (now.x - before.x) / view.current.scale,
        centerY: held.raw.centerY - (now.y - before.y) / view.current.scale,
      };
      held.trail.push({ x: now.x, y: now.y, time: event.timeStamp });
      if (held.trail.length > 6) held.trail.shift();
      const limit = clampView(held.raw, size, surface());
      apply({
        scale: limit.scale,
        centerX: limit.centerX + (held.raw.centerX - limit.centerX) * 0.35,
        centerY: limit.centerY + (held.raw.centerY - limit.centerY) * 0.35,
      });
      return;
    }
    // Zwei Finger: kein Nachlauf.
    drag.current = null;
    // Zwei Finger: Abstand bestimmt den Maßstab, die Mitte verschiebt.
    const other = others[0]![1];
    const span = (p: { x: number; y: number }) => Math.hypot(p.x - other.x, p.y - other.y);
    const center = { x: (now.x + other.x) / 2, y: (now.y + other.y) / 2 };
    const panned = panBy(
      view.current,
      (now.x - before.x) / 2,
      (now.y - before.y) / 2,
      size,
      surface(),
    );
    const factor = span(before) > 0 ? span(now) / span(before) : 1;
    apply(zoomAt(panned, panned.scale * factor, center.x, center.y, size, surface()));
  };

  const up = (event: PointerEvent) => {
    if (painting.current === event.pointerId) {
      painting.current = null;
      pointers.current.delete(event.pointerId);
      if (event.type === 'pointerup') latest.current.paint?.end();
      else latest.current.paint?.cancel();
      return;
    }
    if (!pointers.current.delete(event.pointerId)) return;
    const held = drag.current;
    if (pointers.current.size === 0 && held && !fitted.current && view.current) {
      drag.current = null;
      const first = held.trail[0];
      const end = held.trail.at(-1);
      if (first && end) {
        // Schwung nur, wenn der Finger bis zuletzt in Bewegung war.
        const moving = end.time > first.time && event.timeStamp - end.time < 60;
        let vx = moving ? (first.x - end.x) / (end.time - first.time) : 0;
        let vy = moving ? (first.y - end.y) / (end.time - first.time) : 0;
        // Höchstens 4 Gerätepixel je Millisekunde, auch wenn zwei Ereignisse dicht kommen.
        const limit = Math.min(1, 4 / Math.max(1e-9, Math.hypot(vx, vy)));
        vx *= limit / view.current.scale;
        vy *= limit / view.current.scale;
        coast(vx, vy);
      }
    }
    if (event.type !== 'pointerup') return;
    if (tap.current.moved > 8 * devicePixelRatio) return;
    const pick = latest.current.onPick;
    if (pick && view.current) {
      const point = framePoint(event.clientX, event.clientY)!;
      if (point[0] >= 0 && point[1] >= 0 && point[0] <= width && point[1] <= height) pick(point);
      return;
    }
    const { time, x, y } = tap.current;
    const double =
      event.timeStamp - time < DOUBLE_TAP_MS &&
      Math.hypot(event.clientX - x, event.clientY - y) < DOUBLE_TAP_PX;
    tap.current = { time: double ? 0 : event.timeStamp, x: event.clientX, y: event.clientY, moved: 0 };
    if (double) {
      const at = local(event.clientX, event.clientY);
      toggle(at.x, at.y);
    }
  };

  const key = (event: KeyboardEvent) => {
    if (!view.current) return;
    const size = { width, height };
    const step = surface().width / 10;
    const pans: Record<string, [number, number]> = {
      ArrowLeft: [step, 0],
      ArrowRight: [-step, 0],
      ArrowUp: [0, step],
      ArrowDown: [0, -step],
    };
    const pan = pans[event.key];
    if (pan) apply(panBy(view.current, ...pan, size, surface()));
    else if (event.key === '+' || event.key === '=') zoomTo(view.current.scale * 1.5);
    else if (event.key === '-') zoomTo(view.current.scale / 1.5);
    else if (event.key === '0') apply(fitView(size, surface()));
    else if (event.key === '1') zoomTo(1);
    else return;
    event.preventDefault();
  };

  let overlay: ReactNode = null;
  if (props.overlay && placed && !comparing) {
    const corner = origin(placed.view, placed);
    const scale = placed.view.scale * placed.css;
    overlay = props.overlay(
      (point) => [(point[0] - corner.x) * scale, (point[1] - corner.y) * scale],
      scale,
      { width: placed.width * placed.css, height: placed.height * placed.css },
    );
  }

  return (
    <>
      <div
        ref={stage}
        className="surface"
        tabIndex={0}
        role="application"
        aria-label={`${label}. Plus und Minus zoomen, Pfeiltasten verschieben.`}
        data-zoomed={!zoom.fitted}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onKeyDown={key}
      >
        <canvas ref={canvas} aria-hidden="true" />
        {overlay}
      </div>
      <div className="zoom" role="group" aria-label="Zoom" data-hidden={props.fixed}>
        <button
          type="button"
          aria-pressed={zoom.fitted}
          onClick={() => glide(fitView({ width, height }, surface()))}
        >
          <Minimize2 aria-hidden="true" size={16} strokeWidth={1.5} />
          Einpassen
        </button>
        <button type="button" aria-pressed={zoom.full} onClick={() => glideTo(1)}>
          <Maximize aria-hidden="true" size={16} strokeWidth={1.5} />
          100 %
        </button>
        <span className="percent">{zoom.percent} %</span>
        <button
          type="button"
          className="compare"
          aria-label="Neutral halten"
          title="Gedrückt halten zeigt das Foto ohne Film"
          aria-pressed={neutral}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            compare(true);
          }}
          onPointerUp={() => compare(false)}
          onPointerCancel={() => compare(false)}
          onKeyDown={(event) => (event.key === ' ' || event.key === 'Enter') && compare(true)}
          onKeyUp={() => compare(false)}
          onBlur={() => compare(false)}
          onContextMenu={(event) => event.preventDefault()}
        >
          <Eye aria-hidden="true" size={16} strokeWidth={1.5} />
          Neutral
        </button>
        {props.before && (
          <button
            type="button"
            className="compare"
            aria-label="Vergleich halten"
            title="Gedrückt halten zeigt das Foto mit Film, aber ohne deine Bearbeitungen"
            aria-pressed={comparing}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              compareBefore(true);
            }}
            onPointerUp={() => compareBefore(false)}
            onPointerCancel={() => compareBefore(false)}
            onKeyDown={(event) => (event.key === ' ' || event.key === 'Enter') && compareBefore(true)}
            onKeyUp={() => compareBefore(false)}
            onBlur={() => compareBefore(false)}
            onContextMenu={(event) => event.preventDefault()}
          >
            <Columns2 aria-hidden="true" size={16} strokeWidth={1.5} />
            Vergleich
          </button>
        )}
      </div>
    </>
  );
}
