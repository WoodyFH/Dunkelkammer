import { useEffect, useRef, useState, type DragEvent } from 'react';
import type { DisplaySpace } from './display/toDisplay.ts';
import { decodeInWorker } from './raw/decodeInWorker.ts';
import type { DecodeResponse } from './raw/decoder.worker.ts';
import type { DecodeQuality, RawInfo } from './raw/types.ts';

const QUALITIES: { value: DecodeQuality; label: string }[] = [
  { value: 'half', label: 'Halbe Größe' },
  { value: 'full-1', label: 'Voll' },
  { value: 'full-3', label: 'Voll, fein' },
];

const displaySpace: DisplaySpace = window.matchMedia('(color-gamut: p3)').matches
  ? 'display-p3'
  : 'srgb';

type Success = Extract<DecodeResponse, { ok: true }>;

type State =
  | { status: 'empty' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'done'; result: Success; totalMs: number };

export function App() {
  const [file, setFile] = useState<File | null>(null);
  const [quality, setQuality] = useState<DecodeQuality>('half');
  const [state, setState] = useState<State>({ status: 'empty' });
  const input = useRef<HTMLInputElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!file) return;
    const abort = new AbortController();
    const start = performance.now();
    setState({ status: 'loading' });
    decodeInWorker({ file, quality, maxEdge: 2000, space: displaySpace }, abort.signal).then(
      (response) =>
        setState(
          response.ok
            ? { status: 'done', result: response, totalMs: performance.now() - start }
            : { status: 'error', message: response.message },
        ),
      () => {
        // Abgebrochen, weil eine neuere Anfrage läuft.
      },
    );
    return () => abort.abort();
  }, [file, quality]);

  useEffect(() => {
    if (state.status !== 'done' || !canvas.current) return;
    const { width, height, data, colorSpace } = state.result.preview;
    canvas.current.width = width;
    canvas.current.height = height;
    const context = canvas.current.getContext('2d', { colorSpace });
    context?.putImageData(new ImageData(data, width, height, { colorSpace }), 0, 0);
  }, [state]);

  const open = () => input.current?.click();

  const drop = (event: DragEvent) => {
    event.preventDefault();
    const dropped = event.dataTransfer.files[0];
    if (dropped) setFile(dropped);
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
          const chosen = event.target.files?.[0];
          if (chosen) setFile(chosen);
          event.target.value = '';
        }}
      />

      {!file ? (
        <main className="empty">
          <p>Entwickelt RAW-Fotos wie echten Film, komplett auf deinem Gerät.</p>
          <button type="button" className="primary" onClick={open}>
            RAW-Datei öffnen
          </button>
        </main>
      ) : (
        <main>
          <section className="stage" aria-busy={state.status === 'loading'}>
            {state.status === 'done' && (
              <canvas ref={canvas} role="img" aria-label={`Neutrale Ansicht von ${file.name}`} />
            )}
            {state.status === 'loading' && <p role="status">Datei wird entwickelt</p>}
            {state.status === 'error' && (
              <p role="alert" className="error">
                {state.message}
              </p>
            )}
          </section>

          <aside>
            <fieldset>
              <legend>Auflösung</legend>
              <div className="segments">
                {QUALITIES.map(({ value, label }) => (
                  <label key={value}>
                    <input
                      type="radio"
                      name="quality"
                      value={value}
                      checked={quality === value}
                      onChange={() => setQuality(value)}
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            {state.status === 'done' && (
              <Facts name={file.name} result={state.result} totalMs={state.totalMs} />
            )}
          </aside>
        </main>
      )}
    </div>
  );
}

const CFA_NAMES: Record<RawInfo['cfa'], string> = {
  xtrans: 'X-Trans, 6 × 6',
  bayer: 'Bayer, 2 × 2',
  other: 'Anderes Muster',
};

const seconds = (ms: number) =>
  `${(ms / 1000).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`;

function Facts({ name, result, totalMs }: { name: string; result: Success; totalMs: number }) {
  const { info, timings } = result;
  const rows: [string, string][] = [
    ['Datei', name],
    ['Kamera', `${info.make} ${info.model}`],
    ['Software', info.software || 'keine Angabe'],
    ['Sensorfläche', `${info.sensorWidth} × ${info.sensorHeight}`],
    ['Speicherfläche', `${info.storedWidth} × ${info.storedHeight}`],
    ['Entwickelt', `${result.linearWidth} × ${result.linearHeight}`],
    ['Schwarzwert', info.blackLevels.join(', ')],
    ['Sättigung', String(info.whiteLevel)],
    ['Sensormuster', CFA_NAMES[info.cfa]],
    ['Weißabgleich', info.whiteBalance.map((v) => v.toFixed(2).replace('.', ',')).join(' / ')],
    ['Einlesen', seconds(timings.openMs)],
    ['Demosaicing', seconds(timings.demosaicMs)],
    ['Gesamt', seconds(totalMs)],
    ['WASM-Speicher', `${Math.round(timings.wasmBytes / 2 ** 20)} MiB`],
  ];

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
