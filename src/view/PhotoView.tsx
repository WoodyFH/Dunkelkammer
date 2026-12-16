import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type Ref,
} from 'react';
import type { DisplaySpace } from '../color/spaces.ts';
import { Eye, Maximize, Minimize2 } from 'lucide-react';
import {
  NoWebGpu,
  Renderer,
  type Look,
  type Picture,
  type SheetRequest,
  type Show,
  type Stage,
} from './renderer.ts';
import { clampView, fitScale, fitView, panBy, zoomAt, type Size, type View } from './viewport.ts';

export interface PhotoControls {
  /** JPEG in voller Auflösung, erst wenn diese gerechnet ist. */
  exportJpeg: () => Promise<Blob>;
  contactSheet: (request: SheetRequest) => Promise<void>;
  closeContactSheet: () => void;
}

interface Props {
  /** Nächstes Bild für die Textur. null lässt die bisherige stehen. */
  picture: Picture | null;
  look: Look | undefined;
  /** Volle Auflösung wird gebraucht (Zoom oder Export). */
  wantFull: boolean;
  /** Bildgröße in voller Auflösung. */
  full: Size;
  space: DisplaySpace;
  label: string;
  controls: Ref<PhotoControls>;
  /** Das Bild liegt auf der Grafikkarte, die Zahlen dürfen verworfen werden. */
  onLoaded: () => void;
  onBusy: (stage: Stage | null) => void;
  onRendered: (stage: Stage, ms: number, look: Look) => void;
  onScale: (scale: number) => void;
  onError: (message: string) => void;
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
  const [ready, setReady] = useState(false);
  const [neutral, setNeutral] = useState(false);
  const [zoom, setZoom] = useState({ percent: 0, fitted: true, full: false });
  const fitted = useRef(true);
  // Die Ereignisse des Renderers sollen immer die neuesten Funktionen treffen.
  const latest = useRef(props);
  latest.current = props;

  const { width, height } = full;

  const surface = (): Size => canvas.current ?? { width: 1, height: 1 };

  const redraw = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const { full } = latest.current;
      if (view.current) renderer.current?.draw(view.current, full, show.current);
    });
  }, []);

  /** Übernimmt einen neuen Ausschnitt und zeichnet im nächsten Frame. */
  const apply = useCallback(
    (next: View) => {
      const size = { width, height };
      view.current = next;
      const fit = fitScale(size, surface());
      fitted.current = next.scale <= fit * 1.001;
      setZoom({
        percent: Math.round(next.scale * 100),
        fitted: fitted.current,
        full: next.scale >= 0.999,
      });
      onScale(next.scale);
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
      exportJpeg: () => {
        if (!renderer.current) return Promise.reject(new Error('Noch nicht bereit.'));
        return renderer.current.exportJpeg();
      },
      contactSheet: (request) => {
        if (!renderer.current) return Promise.reject(new Error('Noch nicht bereit.'));
        return renderer.current.contactSheet(request);
      },
      closeContactSheet: () => renderer.current?.closeContactSheet(),
    }),
    [],
  );

  useEffect(() => {
    if (ready && look) renderer.current!.setLook(look);
  }, [ready, look]);

  useEffect(() => {
    if (!ready || !picture) return;
    renderer.current!.setPicture(picture, { width, height });
    if (!view.current) apply(fitView({ width, height }, surface()));
    latest.current.onLoaded();
  }, [ready, picture, width, height, apply]);

  useEffect(() => {
    if (ready) renderer.current!.setWantFull(wantFull);
  }, [ready, wantFull, picture]);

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
      apply(fitted.current ? fitView(size, element) : clampView(view.current, size, element));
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
      if (view.current) apply(zoomAt(view.current, scale, x, y, { width, height }, surface()));
    },
    [width, height, apply],
  );

  const toggle = (x: number, y: number) =>
    zoomTo(fitted.current ? 1 : fitScale({ width, height }, surface()), x, y);

  // Mausrad und Trackpad. Nicht passiv, damit die Seite nicht mitscrollt.
  useEffect(() => {
    const element = stage.current!;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      if (!view.current) return;
      const lines = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
      // Ein Kneifen am Trackpad kommt als Rad mit ctrlKey und kleinen Werten an.
      const factor = Math.exp(-event.deltaY * lines * (event.ctrlKey ? 0.01 : 0.0015));
      const at = local(event.clientX, event.clientY);
      zoomTo(view.current.scale * factor, at.x, at.y);
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [zoomTo]);

  const down = (event: PointerEvent) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, local(event.clientX, event.clientY));
    tap.current.moved = pointers.current.size > 1 ? Infinity : 0;
  };

  const move = (event: PointerEvent) => {
    const before = pointers.current.get(event.pointerId);
    if (!before || !view.current) return;
    const now = local(event.clientX, event.clientY);
    const others = [...pointers.current].filter(([id]) => id !== event.pointerId);
    pointers.current.set(event.pointerId, now);
    tap.current.moved += Math.hypot(now.x - before.x, now.y - before.y);
    const size = { width, height };

    if (others.length === 0) {
      apply(panBy(view.current, now.x - before.x, now.y - before.y, size, surface()));
      return;
    }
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
    if (!pointers.current.delete(event.pointerId) || event.type !== 'pointerup') return;
    if (tap.current.moved > 8 * devicePixelRatio) return;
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
      </div>
      <div className="zoom" role="group" aria-label="Zoom">
        <button
          type="button"
          aria-pressed={zoom.fitted}
          onClick={() => apply(fitView({ width, height }, surface()))}
        >
          <Minimize2 aria-hidden="true" size={16} strokeWidth={1.5} />
          Einpassen
        </button>
        <button type="button" aria-pressed={zoom.full} onClick={() => zoomTo(1)}>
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
      </div>
    </>
  );
}
