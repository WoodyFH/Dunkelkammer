import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { About } from './About.tsx';
import type { DisplaySpace } from './color/spaces.ts';
import { loadStock, type StockData } from './film/data.ts';
import { FILMS, type Film } from './film/films.ts';
import type { Highlights } from './film/highlights.ts';
import { filmRaw } from './film/model.ts';
import { BOOST_EV, defaultSettings, prepare, type Settings } from './film/setup.ts';
import { decodeInWorker } from './raw/decodeInWorker.ts';
import type { DecodeResult } from './raw/decoder.worker.ts';
import type { DecodeTimings, RawInfo } from './raw/types.ts';
import { Controls } from './ui/Controls.tsx';
import { PhotoView, type PhotoControls } from './view/PhotoView.tsx';
import { previewLevel, type Look, type Picture, type Stage } from './view/renderer.ts';
import { Thumbnail } from './view/Thumbnail.tsx';

const space: DisplaySpace = window.matchMedia('(color-gamut: p3)').matches ? 'display-p3' : 'srgb';

/** So weit darf die Vorschau vergrößert werden, bevor die volle Auflösung nötig ist. */
const PREVIEW_STRETCH = 1.5;

const stocks = new Map<string, Promise<StockData>>();

/** Die Tabellen eines Films, einmal geladen. Nach einem Fehler wird neu versucht. */
function stockOf({ film, paper }: Film): Promise<StockData> {
  let request = stocks.get(film);
  if (!request) {
    request = loadStock(
      async (path) => {
        const response = await fetch(`${import.meta.env.BASE_URL}data/${path}`);
        if (!response.ok) throw new Error(path);
        return response.arrayBuffer();
      },
      film,
      paper,
      space,
    ).catch((error) => {
      stocks.delete(film);
      throw error;
    });
    stocks.set(film, request);
  }
  return request;
}

export function App() {
  const [file, setFile] = useState<{ file: File; id: number } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const open = useCallback(() => input.current?.click(), []);

  const choose = (chosen: File | undefined) => {
    if (chosen) setFile((before) => ({ file: chosen, id: (before?.id ?? 0) + 1 }));
  };

  const drop = (event: DragEvent) => {
    event.preventDefault();
    choose(event.dataTransfer.files[0]);
  };

  return (
    <div className="app" onDragOver={(event) => event.preventDefault()} onDrop={drop}>
      <input
        ref={input}
        type="file"
        hidden
        onChange={(event) => {
          choose(event.target.files?.[0]);
          event.target.value = '';
        }}
      />

      {file ? (
        <Developer key={file.id} file={file.file} onOpen={open} />
      ) : (
        <>
          <header>
            <h1>Dunkelkammer</h1>
          </header>
          <main className="empty">
            <p>Entwickelt RAW-Fotos wie echten Film, komplett auf deinem Gerät.</p>
            <button type="button" className="primary" onClick={open}>
              RAW-Datei öffnen
            </button>
            <About />
          </main>
        </>
      )}
    </div>
  );
}

interface Developed {
  info: RawInfo;
  level: Stage;
  /** Nur bis das Bild auf der Grafikkarte liegt, dann null. */
  picture: Picture | null;
  /** Aus der Vorschau, damit sich die Helligkeit beim Nachladen nicht ändert. */
  autoExposureEv: number;
  highlights: Highlights;
  vignetted: boolean;
  skipped: string[];
}

interface Timings {
  preview?: DecodeTimings & { totalMs: number };
  full?: DecodeTimings & { totalMs: number };
  /** Vom Regler bis zum neuen Bild der Vorschau. */
  slider?: number;
  /** Letzte Rechnung in voller Auflösung. */
  render?: number;
  export?: number;
}

type Export =
  | { status: 'idle' }
  | { status: 'working'; since: number }
  | { status: 'ready'; file: File };

/** Ob der Export über das Teilen-Menü gehen soll (iPhone) oder als Download. */
const sharing = (file: File) =>
  window.matchMedia('(pointer: coarse)').matches && !!navigator.canShare?.({ files: [file] });

function download(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Eine Datei: Vorschaubild, Vorschau, Regler, volle Auflösung und Export. */
function Developer({ file, onOpen }: { file: File; onOpen: () => void }) {
  const [thumbnail, setThumbnail] = useState<{ jpeg: Uint8Array<ArrayBuffer>; flip: number }>();
  const [developed, setDeveloped] = useState<Developed>();
  const [shown, setShown] = useState<Stage>();
  const [decoding, setDecoding] = useState('Datei wird gelesen');
  const [busy, setBusy] = useState<Stage | null>(null);
  const [error, setError] = useState<string>();
  const [wantFull, setWantFull] = useState(false);
  const [timings, setTimings] = useState<Timings>({});
  const [exported, setExported] = useState<Export>({ status: 'idle' });
  const photo = useRef<PhotoControls>(null);
  const changedAt = useRef<number | null>(null);
  const decodeStart = useRef(0);
  const pendingDecode = useRef<{ level: Stage; timings: DecodeTimings }>(null);
  /** Werte des letzten Abzugs in voller Auflösung. */
  const [fullLook, setFullLook] = useState<Look>();

  // ---- Film und Regler -------------------------------------------------
  const [filmId, setFilmId] = useState(FILMS[0]!.id);
  const film = FILMS.find((f) => f.id === filmId)!;
  const [stock, setStock] = useState<{ id: string; data: StockData }>();
  const [chosen, setChosen] = useState<Record<string, Partial<Settings>>>({});

  useEffect(() => {
    let gone = false;
    stockOf(film).then(
      (data) => {
        if (!gone) setStock({ id: film.id, data });
      },
      () => {
        if (!gone) {
          setError('Die Filmdaten ließen sich nicht laden. Prüf die Verbindung und lade die Seite neu.');
        }
      },
    );
    return () => {
      gone = true;
    };
  }, [film]);

  const data = stock?.id === film.id ? stock.data : undefined;
  const standard = useMemo(
    () =>
      data && {
        ...defaultSettings(data.film),
        ...(film.halation !== undefined && { halation: film.halation }),
      },
    [data, film],
  );
  const settings = useMemo(
    () => standard && { ...standard, ...chosen[film.id] },
    [standard, chosen, film],
  );

  const autoEv = developed?.autoExposureEv;
  const highlights = developed?.highlights;
  const look = useMemo((): Look | undefined => {
    if (!data || !settings || autoEv === undefined || !highlights) return undefined;
    const setup = prepare(data, space, { ...settings, autoExposureEv: autoEv });
    // Höchster Rohwert im ganzen Bild, aus seinen hellsten Pixeln.
    let maxRaw = 0;
    const s = highlights.samples;
    for (let i = 0; i < s.length; i += 3) {
      maxRaw = Math.max(maxRaw, ...filmRaw(setup, s[i]!, s[i + 1]!, s[i + 2]!));
    }
    return {
      setup,
      boost: { ev: highlights.clipped ? BOOST_EV : 0, maxRaw: maxRaw * setup.exposureFactor },
    };
  }, [data, settings, autoEv, highlights]);

  /** Ob der Abzug in voller Auflösung zu den Reglern passt. */
  const fullCurrent = look !== undefined && fullLook === look;

  // Neue Werte machen einen fertigen Export ungültig. Ein laufender bleibt
  // bestehen und nimmt die neuen Werte.
  useEffect(() => {
    setExported((before) => (before.status === 'ready' ? { status: 'idle' } : before));
  }, [look]);

  const change = (values: Partial<Settings>) => {
    changedAt.current = performance.now();
    setChosen((all) => ({ ...all, [film.id]: { ...all[film.id], ...values } }));
  };

  // ---- Dekodieren --------------------------------------------------------
  const level: Stage = wantFull ? 'full' : 'preview';

  useEffect(() => {
    const abort = new AbortController();
    decodeStart.current = performance.now();
    const name = level === 'full' ? 'Volle Auflösung wird entwickelt' : 'Farben werden berechnet';
    setDecoding(level === 'full' ? name : 'Datei wird gelesen');

    decodeInWorker({ file, quality: level }, abort.signal, {
      onThumbnail: (jpeg, flip) => setThumbnail({ jpeg, flip }),
      onDemosaic: () => setDecoding(name),
    }).then(
      (result: DecodeResult) => {
        pendingDecode.current = { level, timings: result.timings };
        setDecoding('');
        setDeveloped((before) => ({
          info: result.info,
          level,
          picture: {
            image: result.image,
            vignette: result.vignette,
            complete: level === 'full',
          },
          autoExposureEv: before?.autoExposureEv ?? result.autoExposureEv,
          highlights: before?.highlights ?? result.highlights,
          vignetted: result.vignette !== null,
          skipped: result.skipped,
        }));
      },
      (reason: Error) => {
        if (!abort.signal.aborted) setError(reason.message);
      },
    );
    return () => abort.abort();
  }, [file, level]);

  const onLoaded = useCallback(() => {
    setDeveloped((current) => current && { ...current, picture: null });
  }, []);

  const onRendered = useCallback((stage: Stage, ms: number, rendered: Look) => {
    const now = performance.now();
    const decoded = pendingDecode.current;
    const changed = changedAt.current;
    setTimings((all) => {
      const next = { ...all };
      if (decoded && decoded.level === stage) {
        next[stage] = { ...decoded.timings, totalMs: now - decodeStart.current };
      }
      if (stage === 'full') next.render = ms;
      else if (changed !== null) next.slider = now - changed;
      return next;
    });
    if (decoded?.level === stage) pendingDecode.current = null;
    if (stage === 'preview') changedAt.current = null;
    else setFullLook(rendered);
    setShown((before) => (before === 'full' ? 'full' : stage));
  }, []);

  const info = developed?.info;
  const sideways = info?.flip === 5 || info?.flip === 6;
  const size = useMemo(
    () =>
      info && {
        width: sideways ? info.sensorHeight : info.sensorWidth,
        height: sideways ? info.sensorWidth : info.sensorHeight,
      },
    [info, sideways],
  );

  const onScale = useCallback(
    (scale: number) => {
      if (!size) return;
      const preview = Math.max(size.width, size.height) >> previewLevel(size);
      if (scale * Math.max(size.width, size.height) > preview * PREVIEW_STRETCH) setWantFull(true);
    },
    [size],
  );

  // ---- Export ------------------------------------------------------------
  const startExport = () => {
    setExported({ status: 'working', since: performance.now() });
    setWantFull(true);
  };

  // Sobald die volle Auflösung zu den Reglern passt.
  const exportSince = exported.status === 'working' ? exported.since : null;
  useEffect(() => {
    if (exportSince === null || !fullCurrent) return;
    let gone = false;
    photo.current!.exportJpeg().then(
      (blob) => {
        if (gone) return;
        const name = `${file.name.replace(/\.[^.]+$/, '')}-${film.suffix}.jpg`;
        const result = new File([blob], name, { type: 'image/jpeg' });
        setTimings((all) => ({ ...all, export: performance.now() - exportSince }));
        if (!sharing(result)) download(result);
        setExported({ status: 'ready', file: result });
      },
      (reason: Error) => {
        if (!gone) setError(reason.message);
      },
    );
    return () => {
      gone = true;
    };
  }, [exportSince, fullCurrent, file, film]);

  const share = async () => {
    if (exported.status !== 'ready') return;
    try {
      await navigator.share({ files: [exported.file] });
    } catch (reason) {
      if ((reason as Error).name !== 'AbortError') download(exported.file);
    }
  };

  const exportButton =
    exported.status === 'ready' && sharing(exported.file) ? (
      <button type="button" className="primary" onClick={share}>
        Foto sichern
      </button>
    ) : (
      <button
        type="button"
        className="primary"
        onClick={startExport}
        disabled={!shown || !look || exported.status === 'working'}
      >
        {exported.status === 'working' ? 'Wird exportiert' : 'Foto exportieren'}
      </button>
    );

  const step =
    decoding ||
    (busy === 'preview' && !shown ? 'Negativ und Abzug werden belichtet' : '') ||
    (busy === 'full' ? 'Volle Auflösung wird belichtet' : '') ||
    (exported.status === 'working' ? 'JPEG wird geschrieben' : '');

  return (
    <>
      <header>
        <h1>Dunkelkammer</h1>
        <button type="button" className="secondary" onClick={onOpen}>
          Öffnen
        </button>
        <div className="header-export">{exportButton}</div>
      </header>

      <main>
        <section
          className="stage"
          aria-busy={step !== '' && !error}
          data-resolution={fullCurrent ? 'full' : shown ? 'preview' : 'none'}
        >
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          {!shown && !error && thumbnail && (
            <Thumbnail {...thumbnail} label={`Vorschaubild von ${file.name}`} />
          )}
          {developed && size && (
            // Bis zum ersten Zeichnen unsichtbar, damit das Vorschaubild stehen bleibt.
            <div className="viewer" data-hidden={!shown}>
              <PhotoView
                controls={photo}
                picture={developed.picture}
                look={look}
                wantFull={wantFull && developed.level === 'full'}
                full={size}
                space={space}
                label={`${file.name} auf ${film.name}`}
                onLoaded={onLoaded}
                onBusy={setBusy}
                onRendered={onRendered}
                onScale={onScale}
                onError={setError}
              />
            </div>
          )}
          {step !== '' && !error && (
            <p role="status" className="step">
              {step}
            </p>
          )}
        </section>

        <aside>
          <fieldset className="films">
            <legend>Film</legend>
            <div>
              {FILMS.map(({ id, name }) => (
                <label key={id}>
                  <input
                    type="radio"
                    name="film"
                    checked={id === filmId}
                    onChange={() => {
                      changedAt.current = performance.now();
                      setFilmId(id);
                    }}
                  />
                  <span>{name}</span>
                </label>
              ))}
            </div>
          </fieldset>

          {settings && standard && (
            <Controls key={film.id} settings={settings} standard={standard} onChange={change} />
          )}

          <p className="note">
            {film.name} auf {film.paperName}. Näherung: Das Spektrum wird aus RGB rekonstruiert, die
            Stärke der Kuppler ist geschätzt.
          </p>

          {developed && (
            <details className="facts">
              <summary>Messwerte</summary>
              <Facts name={file.name} developed={developed} timings={timings} />
            </details>
          )}
          <About />
          <div className="panel-export">{exportButton}</div>
        </aside>
      </main>
    </>
  );
}

const CFA_NAMES: Record<RawInfo['cfa'], string> = {
  xtrans: 'X-Trans, 6 × 6',
  bayer: 'Bayer, 2 × 2',
  other: 'Anderes Muster',
};

const seconds = (ms: number) =>
  `${(ms / 1000).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`;

const decimal = (value: number) => value.toFixed(2).replace('.', ',');

interface FactsProps {
  name: string;
  developed: Developed;
  timings: Timings;
}

function Facts({ name, developed, timings }: FactsProps) {
  const { info, autoExposureEv, vignetted, skipped, highlights } = developed;
  const rows: [string, string][] = [
    ['Datei', name],
    ['Kamera', `${info.make} ${info.model}`],
    ['Software', info.software || 'keine Angabe'],
    ['Sensorfläche', `${info.sensorWidth} × ${info.sensorHeight}`],
    ['Schwarzwert', info.blackLevels.join(', ')],
    ['Sättigung', String(info.whiteLevel)],
    ['Sensormuster', CFA_NAMES[info.cfa]],
    ['Weißabgleich', info.whiteBalance.map(decimal).join(' / ')],
    ['Belichtungsautomatik', `${autoExposureEv > 0 ? '+' : ''}${decimal(autoExposureEv)} EV`],
    ['Ausgebrannte Lichter', highlights.clipped ? `+${BOOST_EV} EV geschätzt (Näherung)` : 'keine'],
  ];
  if (vignetted) rows.push(['Randaufhellung', 'aus dem DNG']);
  if (skipped.length > 0) rows.push(['Nicht angewandt', skipped.join(', ')]);
  const { preview, full, slider, render } = timings;
  if (preview) rows.push(['Vorschau nach', seconds(preview.totalMs)]);
  if (slider !== undefined) rows.push(['Regler bis Bild', `${Math.round(slider)} ms`]);
  if (full) {
    rows.push(['Volle Auflösung nach', seconds(full.totalMs)]);
    rows.push(['davon Demosaicing', seconds(full.demosaicMs)]);
  }
  if (render !== undefined) rows.push(['Film in voller Auflösung', seconds(render)]);
  if (timings.export !== undefined) rows.push(['Export', seconds(timings.export)]);
  const wasm = (full ?? preview)?.wasmBytes;
  if (wasm) rows.push(['WASM-Speicher', `${Math.round(wasm / 2 ** 20)} MiB`]);

  return (
    <dl>
      {rows.map(([term, value]) => (
        <div key={term}>
          <dt>{term}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
