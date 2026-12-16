import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import type { DisplaySpace } from './color/spaces.ts';
import { loadStock, type StockData } from './film/data.ts';
import { NEUTRAL_SETTINGS, prepare } from './film/setup.ts';
import { decodeInWorker } from './raw/decodeInWorker.ts';
import type { DecodeResult } from './raw/decoder.worker.ts';
import type { DecodeTimings, RawInfo } from './raw/types.ts';
import { PhotoView } from './view/PhotoView.tsx';
import type { Picture } from './view/renderer.ts';
import { Thumbnail } from './view/Thumbnail.tsx';

const space: DisplaySpace = window.matchMedia('(color-gamut: p3)').matches ? 'display-p3' : 'srgb';

/** Ab diesem Maßstab reicht die Vorschau nicht mehr und die volle Auflösung wird entwickelt. */
const FULL_FROM = 0.5;

type Level = 'preview' | 'full';

const FILM = 'kodak_portra_400';
const PAPER = 'kodak_portra_endura';

let stockRequest: Promise<StockData> | undefined;

/** Die Tabellen des Films, einmal geladen. Nach einem Fehler wird neu versucht. */
function stock(): Promise<StockData> {
  stockRequest ??= loadStock(
    async (path) => {
      const response = await fetch(`${import.meta.env.BASE_URL}data/${path}`);
      if (!response.ok) throw new Error(path);
      return response.arrayBuffer();
    },
    FILM,
    PAPER,
    space,
  ).catch((error) => {
    stockRequest = undefined;
    throw error;
  });
  return stockRequest;
}

export function App() {
  const [file, setFile] = useState<{ file: File; id: number } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const open = () => input.current?.click();

  const choose = (chosen: File | undefined) => {
    if (chosen) setFile((before) => ({ file: chosen, id: (before?.id ?? 0) + 1 }));
  };

  const drop = (event: DragEvent) => {
    event.preventDefault();
    choose(event.dataTransfer.files[0]);
  };

  return (
    <div className="app" onDragOver={(event) => event.preventDefault()} onDrop={drop}>
      <header>
        <h1>Dunkelkammer</h1>
        {file && (
          <button type="button" className="secondary" onClick={open}>
            Andere Datei öffnen
          </button>
        )}
      </header>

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
        <Developer key={file.id} file={file.file} />
      ) : (
        <main className="empty">
          <p>Entwickelt RAW-Fotos wie echten Film, komplett auf deinem Gerät.</p>
          <button type="button" className="primary" onClick={open}>
            RAW-Datei öffnen
          </button>
        </main>
      )}
    </div>
  );
}

interface Developed {
  info: RawInfo;
  level: Level;
  /** Nur bis der Abzug gerechnet ist, dann null. */
  picture: Picture | null;
  /** Aus der Vorschau, damit sich die Helligkeit beim Nachladen nicht ändert. */
  autoExposureEv: number;
  vignetted: boolean;
  skipped: string[];
}

/** Eine Datei: Vorschaubild, Vorschau und bei Bedarf die volle Auflösung. */
function Developer({ file }: { file: File }) {
  const [thumbnail, setThumbnail] = useState<{ jpeg: Uint8Array<ArrayBuffer>; flip: number }>();
  const [developed, setDeveloped] = useState<Developed>();
  const [shown, setShown] = useState<Level>();
  const [step, setStep] = useState('Datei wird gelesen');
  const [error, setError] = useState<string>();
  const [wantFull, setWantFull] = useState(false);
  const [timings, setTimings] = useState<Partial<Record<Level, LevelTimings>>>({});
  const pending = useRef<{ level: Level; decode: DecodeTimings; totalMs: number; start: number }>(
    null,
  );

  const level: Level = wantFull ? 'full' : 'preview';

  const [data, setData] = useState<StockData>();
  useEffect(() => {
    stock().then(setData, () =>
      setError('Die Filmdaten ließen sich nicht laden. Prüf die Verbindung und lade die Seite neu.'),
    );
  }, []);

  const autoEv = developed?.autoExposureEv;
  const film = useMemo(
    () =>
      data && autoEv !== undefined
        ? prepare(data, space, { ...NEUTRAL_SETTINGS, autoExposureEv: autoEv })
        : undefined,
    [data, autoEv],
  );

  useEffect(() => {
    const abort = new AbortController();
    const start = performance.now();
    const name = level === 'full' ? 'Volle Auflösung wird entwickelt' : 'Farben werden berechnet';
    setStep(level === 'full' ? name : 'Datei wird gelesen');

    decodeInWorker({ file, quality: level }, abort.signal, {
      onThumbnail: (jpeg, flip) => setThumbnail({ jpeg, flip }),
      onDemosaic: () => setStep(name),
    }).then(
      (result: DecodeResult) => {
        pending.current = {
          level,
          decode: result.timings,
          totalMs: performance.now() - start,
          start,
        };
        setStep('Negativ und Abzug werden belichtet');
        setDeveloped((before) => ({
          info: result.info,
          level,
          picture: { image: result.image, vignette: result.vignette },
          autoExposureEv: before?.autoExposureEv ?? result.autoExposureEv,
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

  const onShown = useCallback((uploadMs: number) => {
    const done = pending.current;
    if (!done) return;
    pending.current = null;
    setTimings((all) => ({
      ...all,
      [done.level]: { ...done.decode, uploadMs, totalMs: performance.now() - done.start },
    }));
    setShown(done.level);
    setStep('');
    setDeveloped((current) => current && { ...current, picture: null });
  }, []);

  const onScale = useCallback((scale: number) => {
    if (scale > FULL_FROM) setWantFull(true);
  }, []);

  const info = developed?.info;
  const sideways = info?.flip === 5 || info?.flip === 6;
  const size = info && {
    width: sideways ? info.sensorHeight : info.sensorWidth,
    height: sideways ? info.sensorWidth : info.sensorHeight,
  };

  return (
    <main>
      <section
        className="stage"
        aria-busy={step !== '' && !error}
        data-resolution={shown ?? 'none'}
      >
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {!shown && !error && thumbnail && (
          <Thumbnail {...thumbnail} label={`Vorschaubild von ${file.name}`} />
        )}
        {developed && size && film && (
          // Bis zum ersten Zeichnen unsichtbar, damit das Vorschaubild stehen bleibt.
          <div className="viewer" data-hidden={!shown}>
            <PhotoView
              picture={developed.picture}
              film={film}
              full={size}
              space={space}
              label={`${file.name} auf Portra 400`}
              onShown={onShown}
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
        {data && (
          <div className="film">
            <p>
              <strong>Portra 400</strong> auf Portra Endura
            </p>
            <p className="note">
              Näherung: Das Spektrum wird aus RGB rekonstruiert, die Stärke der Kuppler ist geschätzt.
              Korn und Halation folgen.
            </p>
            <p className="note">
              Filmdaten aus{' '}
              <a href="https://github.com/andreavolpato/spektrafilm">spektrafilm</a> von Andrea
              Volpato,{' '}
              <a href={`${import.meta.env.BASE_URL}data/SPEKTRAFILM_LICENSE.txt`}>CC BY-SA 4.0</a>,
              für die App umgerechnet.
            </p>
          </div>
        )}
        {developed && <Facts name={file.name} developed={developed} timings={timings} />}
      </aside>
    </main>
  );
}

interface LevelTimings extends DecodeTimings {
  uploadMs: number;
  totalMs: number;
}

const CFA_NAMES: Record<RawInfo['cfa'], string> = {
  xtrans: 'X-Trans, 6 × 6',
  bayer: 'Bayer, 2 × 2',
  other: 'Anderes Muster',
};

const seconds = (ms: number) =>
  `${(ms / 1000).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`;

interface FactsProps {
  name: string;
  developed: Developed;
  timings: Partial<Record<Level, LevelTimings>>;
}

const decimal = (value: number) => value.toFixed(2).replace('.', ',');

function Facts({ name, developed, timings }: FactsProps) {
  const { info, autoExposureEv, vignetted, skipped } = developed;
  const rows: [string, string][] = [
    ['Datei', name],
    ['Kamera', `${info.make} ${info.model}`],
    ['Software', info.software || 'keine Angabe'],
    ['Sensorfläche', `${info.sensorWidth} × ${info.sensorHeight}`],
    ['Speicherfläche', `${info.storedWidth} × ${info.storedHeight}`],
    ['Schwarzwert', info.blackLevels.join(', ')],
    ['Sättigung', String(info.whiteLevel)],
    ['Sensormuster', CFA_NAMES[info.cfa]],
    ['Weißabgleich', info.whiteBalance.map(decimal).join(' / ')],
    ['Belichtungsautomatik', `${autoExposureEv > 0 ? '+' : ''}${decimal(autoExposureEv)} EV`],
  ];
  if (vignetted) rows.push(['Randaufhellung', 'aus dem DNG']);
  if (skipped.length > 0) rows.push(['Nicht angewandt', skipped.join(', ')]);
  const { preview, full } = timings;
  if (preview) {
    rows.push(['Vorschau nach', seconds(preview.totalMs)]);
  }
  if (full) {
    rows.push(['Volle Auflösung nach', seconds(full.totalMs)]);
    rows.push(['davon Demosaicing', seconds(full.demosaicMs)]);
    rows.push(['davon Film und Grafik', seconds(full.uploadMs)]);
  }
  const wasm = (full ?? preview)?.wasmBytes;
  if (wasm) rows.push(['WASM-Speicher', `${Math.round(wasm / 2 ** 20)} MiB`]);

  return (
    <>
      <dl>
        {rows.map(([term, value]) => (
          <div key={term}>
            <dt>{term}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {info.pattern.length > 0 && (
        <figure>
          <pre>{info.pattern.map((row) => [...row].join(' ')).join('\n')}</pre>
          <figcaption>Farbmuster links oben</figcaption>
        </figure>
      )}
    </>
  );
}
