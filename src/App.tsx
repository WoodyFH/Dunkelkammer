import { Download, FolderOpen, LayoutGrid, Share } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { About } from './About.tsx';
import type { DisplaySpace } from './color/spaces.ts';
import { loadStock, type StockData } from './film/data.ts';
import { FILMS, PAPERS, type Film } from './film/films.ts';
import type { Highlights } from './film/highlights.ts';
import { filmRaw } from './film/model.ts';
import { BOOST_EV, defaultSettings, prepare, type Settings } from './film/setup.ts';
import { decodeInWorker } from './raw/decodeInWorker.ts';
import type { DecodeResult } from './raw/decoder.worker.ts';
import type { DecodeTimings, RawInfo } from './raw/types.ts';
import { ContactSheet } from './ui/ContactSheet.tsx';
import { Controls } from './ui/Controls.tsx';
import { Expert } from './ui/Expert.tsx';
import { FilmPicker } from './ui/FilmPicker.tsx';
import { UpdateNotice } from './ui/UpdateNotice.tsx';
import { PhotoView, type PhotoControls } from './view/PhotoView.tsx';
import { previewLevel, type Look, type Picture, type Stage } from './view/renderer.ts';
import { Thumbnail } from './view/Thumbnail.tsx';

const space: DisplaySpace = window.matchMedia('(color-gamut: p3)').matches ? 'display-p3' : 'srgb';

/** So weit darf die Vorschau vergrößert werden, bevor die volle Auflösung nötig ist. */
const PREVIEW_STRETCH = 1.5;

/** Mit ?messen in der Adresse stehen auch die Zeiten in den Bildinfos. */
const measuring = new URLSearchParams(location.search).has('messen');

const stocks = new Map<string, Promise<StockData>>();

/** Das Profil eines Films bei einer Push-Stufe, sofern es ein echtes gibt. */
const profileOf = (film: Film, pushStops: number) => film.push?.[pushStops] ?? film.film;

/** Das gewählte Papier, beim Dia keines. */
const paperOf = (film: Film, chosen: Partial<Settings> | undefined) =>
  film.paper === null ? null : (chosen?.paper ?? film.paper);

const autoBoost = (highlights: Highlights) => (highlights.clipped ? BOOST_EV : 0);

/** Die Tabellen eines Profils, einmal geladen. Nach einem Fehler wird neu versucht. */
function stockOf(profile: string, paper: string | null): Promise<StockData> {
  const key = `${profile}|${paper}`;
  let request = stocks.get(key);
  if (!request) {
    request = loadStock(
      async (path) => {
        const response = await fetch(`${import.meta.env.BASE_URL}data/${path}`);
        if (!response.ok) throw new Error(path);
        return response.arrayBuffer();
      },
      profile,
      paper,
      space,
    ).catch((error) => {
      stocks.delete(key);
      throw error;
    });
    stocks.set(key, request);
  }
  return request;
}

const standardOf = (film: Film, data: StockData): Settings => ({
  ...defaultSettings(data.film),
  ...(film.halation !== undefined && { halation: film.halation }),
});

/** Alles, was der Shader für einen Film mit diesen Reglern braucht. */
function makeLook(
  film: Film,
  data: StockData,
  settings: Settings,
  autoExposureEv: number,
  highlights: Highlights,
): Look {
  const setup = prepare(
    data,
    space,
    { ...settings, autoExposureEv },
    { pushProfile: film.push?.[settings.pushStops] !== undefined },
  );
  // Höchster Rohwert im ganzen Bild, aus seinen hellsten Pixeln.
  let maxRaw = 0;
  const s = highlights.samples;
  for (let i = 0; i < s.length; i += 3) {
    maxRaw = Math.max(maxRaw, ...filmRaw(setup, s[i]!, s[i + 1]!, s[i + 2]!));
  }
  return {
    setup,
    boost: {
      ev: settings.boostEv ?? autoBoost(highlights),
      maxRaw: maxRaw * setup.exposureFactor,
    },
  };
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
    <div
      className="app"
      data-open={file !== null}
      onDragOver={(event) => event.preventDefault()}
      onDrop={drop}
    >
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
              <FolderOpen aria-hidden="true" size={20} strokeWidth={1.5} />
              RAW-Datei öffnen
            </button>
            <About />
          </main>
        </>
      )}
      <UpdateNotice />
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
  const [expertOpen, setExpertOpen] = useState(false);
  const [sheet, setSheet] = useState<{ open: boolean; images: Record<string, ImageData> }>({
    open: false,
    images: {},
  });
  const photo = useRef<PhotoControls>(null);
  const changedAt = useRef<number | null>(null);
  const decodeStart = useRef(0);
  const pendingDecode = useRef<{ level: Stage; timings: DecodeTimings }>(null);
  /** Werte des letzten Abzugs in voller Auflösung. */
  const [fullLook, setFullLook] = useState<Look>();

  // ---- Film und Regler -------------------------------------------------
  const [filmId, setFilmId] = useState(FILMS[0]!.id);
  const film = FILMS.find((f) => f.id === filmId)!;
  const [chosen, setChosen] = useState<Record<string, Partial<Settings>>>({});
  const profile = profileOf(film, chosen[film.id]?.pushStops ?? 0);
  const paper = paperOf(film, chosen[film.id]);
  const [stock, setStock] = useState<{ id: string; key: string; data: StockData }>();
  const stockKey = `${profile}|${paper}`;

  useEffect(() => {
    let gone = false;
    stockOf(profile, paper).then(
      (data) => {
        if (!gone) setStock({ id: film.id, key: `${profile}|${paper}`, data });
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
  }, [film, profile, paper]);

  // Beim Wechsel von Push-Stufe oder Papier bleiben die Regler stehen, bis die
  // neuen Tabellen da sind.
  const data = stock?.id === film.id ? stock.data : undefined;
  const current = stock?.id === film.id && stock.key === stockKey;
  const standard = useMemo(() => data && standardOf(film, data), [data, film]);
  const settings = useMemo(
    () => standard && { ...standard, ...chosen[film.id] },
    [standard, chosen, film],
  );

  const autoEv = developed?.autoExposureEv;
  const highlights = developed?.highlights;
  const look = useMemo(
    () =>
      data && current && settings && autoEv !== undefined && highlights
        ? makeLook(film, data, settings, autoEv, highlights)
        : undefined,
    [film, data, current, settings, autoEv, highlights],
  );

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

  const chooseFilm = (id: string) => {
    changedAt.current = performance.now();
    setFilmId(id);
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
    setDeveloped((value) => value && { ...value, picture: null });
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

  // ---- Kontaktbogen ------------------------------------------------------
  const openSheet = async () => {
    if (autoEv === undefined || !highlights) return;
    setSheet({ open: true, images: {} });
    try {
      const items = await Promise.all(
        FILMS.map(async (item) => {
          const values = chosen[item.id];
          const stockData = await stockOf(
            profileOf(item, values?.pushStops ?? 0),
            paperOf(item, values),
          );
          const itemSettings = { ...standardOf(item, stockData), ...values };
          return {
            id: item.id,
            look: makeLook(item, stockData, itemSettings, autoEv, highlights),
          };
        }),
      );
      await photo.current!.contactSheet({
        items,
        onImage: (id, image) =>
          setSheet((before) =>
            before.open ? { open: true, images: { ...before.images, [id]: image } } : before,
          ),
      });
    } catch (reason) {
      setSheet({ open: false, images: {} });
      setError((reason as Error).message);
    }
  };

  const closeSheet = () => {
    photo.current?.closeContactSheet();
    setSheet({ open: false, images: {} });
  };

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
        <Share aria-hidden="true" size={20} strokeWidth={1.5} />
        Foto sichern
      </button>
    ) : (
      <button
        type="button"
        className="primary"
        onClick={startExport}
        disabled={!shown || !look || exported.status === 'working'}
      >
        <Download aria-hidden="true" size={20} strokeWidth={1.5} />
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
        <button type="button" className="compact" aria-label="Öffnen" onClick={onOpen}>
          <FolderOpen aria-hidden="true" size={20} strokeWidth={1.5} />
          <span>Öffnen</span>
        </button>
        <button
          type="button"
          className="compact"
          aria-label="Kontaktbogen"
          title="Dieses Foto auf allen Filmen"
          disabled={!shown || exported.status === 'working'}
          onClick={() => void openSheet()}
        >
          <LayoutGrid aria-hidden="true" size={20} strokeWidth={1.5} />
          <span>Kontaktbogen</span>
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
          <FilmPicker films={FILMS} value={filmId} onChange={chooseFilm} />

          {settings && standard && (
            <Controls
              key={film.id}
              film={film}
              settings={settings}
              standard={standard}
              stops={Object.keys(data!.film.development ?? {}).map(Number)}
              onChange={change}
            />
          )}

          {data && settings && standard && highlights && (
            <Expert
              film={film}
              data={data.film}
              settings={settings}
              standard={standard}
              autoBoostEv={autoBoost(highlights)}
              onChange={change}
              open={expertOpen}
              onToggle={setExpertOpen}
            />
          )}

          <p className="note">
            {paper === null
              ? 'Direktscan'
              : `Abzug auf ${PAPERS.find((p) => p.id === paper)!.name}`}. Näherung: Das
            Spektrum wird aus RGB rekonstruiert,{' '}
            {film.group !== 'bw'
              ? 'die Stärke der Kuppler ist geschätzt.'
              : film.film === 'bw_doublex'
                ? 'die Korngröße ist geschätzt.'
                : 'die Filmkurven sind aus dem Datenblatt digitalisiert.'}
          </p>

          {developed && size && (
            <details className="facts">
              <summary>Bildinfo</summary>
              <Facts name={file.name} developed={developed} size={size} timings={timings} />
            </details>
          )}
          <About />
          <div className="panel-export">{exportButton}</div>
        </aside>
      </main>

      <ContactSheet
        open={sheet.open}
        films={FILMS}
        current={filmId}
        images={sheet.images}
        onChoose={(id) => {
          closeSheet();
          chooseFilm(id);
        }}
        onClose={closeSheet}
      />
    </>
  );
}

const seconds = (ms: number) =>
  `${(ms / 1000).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`;

const decimal = (value: number) => value.toFixed(2).replace('.', ',');

interface FactsProps {
  name: string;
  developed: Developed;
  size: { width: number; height: number };
  timings: Timings;
}

function Facts({ name, developed, size, timings }: FactsProps) {
  const { info, autoExposureEv, vignetted, skipped, highlights } = developed;
  const rows: [string, string][] = [
    ['Datei', name],
    ['Kamera', `${info.make} ${info.model}`],
    ['Größe', `${size.width} × ${size.height}`],
    ['Belichtungsautomatik', `${autoExposureEv > 0 ? '+' : ''}${decimal(autoExposureEv)} EV`],
    ['Ausgebrannte Lichter', highlights.clipped ? 'ja, Helligkeit geschätzt (Näherung)' : 'keine'],
  ];
  if (vignetted) rows.push(['Randaufhellung', 'aus dem DNG']);
  if (skipped.length > 0) rows.push(['Nicht angewandt', skipped.join(', ')]);
  if (measuring) {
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
  }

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
