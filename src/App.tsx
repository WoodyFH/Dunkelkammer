import { Check, Download, FolderOpen, LayoutGrid, Share } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
} from 'react';
import { About } from './About.tsx';
import type { DisplaySpace } from './color/spaces.ts';
import { loadStock, type StockData } from './film/data.ts';
import { FILMS, PAPERS, type Film } from './film/films.ts';
import { apply, framing, NO_GEOMETRY, type Framing, type Geometry, type Point } from './film/geometry.ts';
import { adjustPixel, NO_EDIT, type Edit } from './film/adjust.ts';
import type { Lens } from './film/lens.ts';
import { defaultFocus, isFocused, NO_FOCUS, type Focus, type FocusKind } from './film/focus.ts';
import { buildField, type Mask, type MaskField } from './film/masks.ts';
import { lightnessAt, solveExposure } from './film/meter.ts';
import type { Highlights } from './film/highlights.ts';
import { filmRaw } from './film/model.ts';
import { BOOST_EV, defaultSettings, prepare, type Settings } from './film/setup.ts';
import { cameraName } from './raw/camera.ts';
import { decodeInWorker } from './raw/decodeInWorker.ts';
import type { DecodeResult } from './raw/decoder.worker.ts';
import type { DecodeTimings, RawInfo } from './raw/types.ts';
import { ContactSheet } from './ui/ContactSheet.tsx';
import { Controls } from './ui/Controls.tsx';
import { EditPanel, type Tool } from './ui/EditPanel.tsx';
import { Expert } from './ui/Expert.tsx';
import { FilmPicker } from './ui/FilmPicker.tsx';
import { Tabs } from './ui/Tabs.tsx';
import { FocusOverlay } from './view/FocusOverlay.tsx';
import { MaskOverlay } from './view/MaskOverlay.tsx';
import { useMaskEditor } from './view/useMaskEditor.ts';
import { UpdateNotice } from './ui/UpdateNotice.tsx';
import { AlignGrid, CropOverlay } from './view/CropOverlay.tsx';
import { PhotoView, type PhotoControls } from './view/PhotoView.tsx';
import { previewLevel, type Look, type Picture, type Stage } from './view/renderer.ts';
import { Thumbnail } from './view/Thumbnail.tsx';
import {
  isEdited,
  isUnsaved,
  newPhoto,
  signature,
  START_LOOK,
  thumbnailOf,
  type Photo,
  type RollLook,
} from './roll.ts';
import { ConfirmDialog } from './ui/ConfirmDialog.tsx';
import { RollBar, type Batch } from './ui/RollBar.tsx';
import { useStrip } from './view/useStrip.ts';
import { growInto } from './view/motion.ts';
import type { Size } from './view/viewport.ts';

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
  framed: Framing,
  off = false,
  masks?: MaskField,
): Look {
  // Ohne Film zählt nur die „Belichtung“, ohne Automatik und Push.
  const setup = prepare(
    data,
    space,
    off ? { ...settings, autoExposureEv: 0, pushStops: 0 } : { ...settings, autoExposureEv },
    { pushProfile: film.push?.[settings.pushStops] !== undefined },
  );
  // Höchster Rohwert im ganzen Bild, aus seinen hellsten Pixeln.
  let maxRaw = 0;
  const s = highlights.samples;
  for (let i = 0; i < s.length; i += 3) {
    maxRaw = Math.max(
      maxRaw,
      ...filmRaw(setup, ...adjustPixel(setup.adjust, [s[i]!, s[i + 1]!, s[i + 2]!])),
    );
  }
  return {
    setup,
    key: off ? 'off' : film.id,
    framing: framed,
    off,
    masks,
    boost: {
      ev: off ? 0 : (settings.boostEv ?? autoBoost(highlights)),
      maxRaw: maxRaw * setup.exposureFactor,
    },
  };
}

/** Am Touch-Gerät nach so vielen Fotos sichern, sonst wird der Speicher knapp. */
const SHARE_AT = 10;

const touch = () => window.matchMedia('(pointer: coarse)').matches && !!navigator.share;

export function App() {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [active, setActive] = useState(0);
  const [shared, setShared] = useState<RollLook>(START_LOOK);
  const [editing, setEditing] = useState(false);
  const [batch, setBatch] = useState<Batch | null>(null);
  /** Gewählte Dateien oder ein Foto, das auf die Rückfrage warten. */
  const [asking, setAsking] = useState<{ files: File[] } | { remove: number } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const adding = useRef(false);
  const nextId = useRef(1);

  const pick = useCallback((add: boolean) => {
    adding.current = add;
    input.current?.click();
  }, []);

  const unsaved = photos.filter((photo) => isUnsaved(photo, shared));
  const paused = batch !== null && batch.waiting.length >= SHARE_AT;
  const photo = photos.find((p) => p.id === active);

  /** Neue Dateien, dazu oder an Stelle der bisherigen. */
  const load = (files: File[], add: boolean) => {
    const fresh = files.map((file) => newPhoto(file, nextId.current++));
    if (!add) {
      photos.forEach((p) => p.thumb && URL.revokeObjectURL(p.thumb));
      setShared(START_LOOK);
      setEditing(false);
    }
    setBatch(null);
    setAsking(null);
    setPhotos(add ? [...photos, ...fresh] : fresh);
    setActive(fresh[0]!.id);
  };

  const choose = (files: File[]) => {
    if (files.length === 0) return;
    if (adding.current) load(files, true);
    else if (unsaved.length > 0) setAsking({ files });
    else load(files, false);
  };

  const remove = (id: number) => {
    const index = photos.findIndex((p) => p.id === id);
    const rest = photos.filter((p) => p.id !== id);
    const gone = photos[index]?.thumb;
    if (gone) URL.revokeObjectURL(gone);
    setPhotos(rest);
    setAsking(null);
    if (rest.length) setActive(rest[Math.min(index, rest.length - 1)]!.id);
  };

  const update = useCallback((id: number, change: (photo: Photo) => Partial<Photo>) => {
    setPhotos((all) => all.map((p) => (p.id === id ? { ...p, ...change(p) } : p)));
  }, []);

  // Die kleinen Bilder der Leiste, eines nach dem anderen.
  const missing = photos.length > 1 ? photos.find((p) => p.thumb === undefined) : undefined;
  useEffect(() => {
    if (!missing) return;
    let gone = false;
    void thumbnailOf(missing.file).then((thumb) => {
      // Eine leere Angabe heißt: versucht, aber kein Bild vorhanden.
      if (!gone) update(missing.id, () => ({ thumb: thumb ?? '' }));
    });
    return () => {
      gone = true;
    };
  }, [missing?.id, update]);

  // Schließen oder Neuladen fragt nach, solange etwas nicht exportiert ist.
  const dirty = photos.some((p) => isEdited(p, shared));
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  // ---- Alle exportieren ----
  const exportAll = () => {
    const queue = photos.filter((p) => p.saved !== signature(p, p.own ?? shared)).map((p) => p.id);
    if (!queue.length) return;
    setBatch({ queue, total: queue.length, waiting: [], failed: 0 });
    setEditing(false);
    setActive(queue[0]!);
  };

  const batchResult = (file: File | null) => {
    if (!batch) return;
    const queue = batch.queue.slice(1);
    let waiting = batch.waiting;
    if (file && touch()) waiting = [...waiting, file];
    else if (file) download(file);
    const next = { ...batch, queue, waiting, failed: batch.failed + (file ? 0 : 1) };
    setBatch(queue.length === 0 && waiting.length === 0 ? null : next);
    if (queue.length && waiting.length < SHARE_AT) setActive(queue[0]!);
  };

  const saveWaiting = async () => {
    if (!batch) return;
    try {
      await navigator.share({ files: batch.waiting });
    } catch (reason) {
      if ((reason as Error).name === 'AbortError') return;
      batch.waiting.forEach(download);
    }
    setBatch(batch.queue.length ? { ...batch, waiting: [] } : null);
    if (batch.queue.length) setActive(batch.queue[0]!);
  };

  const drop = (event: DragEvent) => {
    event.preventDefault();
    adding.current = false;
    choose([...event.dataTransfer.files]);
  };

  const roll =
    photos.length > 1 ? (
      <RollBar
        photos={photos}
        shared={shared}
        active={active}
        batch={batch}
        paused={paused}
        onSelect={setActive}
        onAdd={() => pick(true)}
        onRemove={() =>
          photo && (isUnsaved(photo, shared) ? setAsking({ remove: photo.id }) : remove(photo.id))
        }
        onExportAll={exportAll}
        onCancel={() => setBatch(null)}
        onSave={() => void saveWaiting()}
      />
    ) : null;

  return (
    <div
      className="app"
      data-open={photo !== undefined}
      data-roll={roll !== null || undefined}
      onDragOver={(event) => event.preventDefault()}
      onDrop={drop}
    >
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          choose([...(event.target.files ?? [])]);
          event.target.value = '';
        }}
      />

      {photo ? (
        <Developer
          key={photo.id}
          photo={photo}
          look={photo.own ?? shared}
          onLook={(change) => {
            if (photo.own) update(photo.id, (p) => ({ own: change(p.own!) }));
            else setShared(change);
          }}
          onPhoto={(change) => update(photo.id, change)}
          editing={editing}
          onEditing={setEditing}
          onOpen={() => pick(false)}
          onAdd={() => pick(true)}
          count={photos.length}
          onOwn={(own) => update(photo.id, () => ({ own: own ? shared : undefined }))}
          onApplyEdit={() => setPhotos((all) => all.map((p) => ({ ...p, edit: photo.edit })))}
          roll={roll}
          batch={batch !== null && batch.queue[0] === photo.id && !paused}
          onBatchResult={batchResult}
        />
      ) : (
        <>
          <header>
            <h1>Dunkelkammer</h1>
          </header>
          <main className="empty">
            <p>Entwickelt RAW-Fotos wie echten Film, komplett auf deinem Gerät.</p>
            <button type="button" className="primary" onClick={() => pick(false)}>
              <FolderOpen aria-hidden="true" size={20} strokeWidth={1.5} />
              RAW-Datei öffnen
            </button>
            <About />
          </main>
        </>
      )}
      <ConfirmDialog
        open={asking !== null}
        title="Noch nicht gespeichert"
        text={
          asking && 'remove' in asking
            ? 'Dieses Foto ist noch nicht exportiert.'
            : unsaved.length === 1
              ? 'Ein Foto ist noch nicht exportiert.'
              : `${unsaved.length} Fotos sind noch nicht exportiert.`
        }
        keep={
          asking && 'files' in asking
            ? { label: 'Behalten und dazulegen', action: () => load(asking.files, true) }
            : undefined
        }
        discard={{
          label: asking && 'remove' in asking ? 'Trotzdem entfernen' : 'Verwerfen und neu öffnen',
          action: () => {
            if (!asking) return;
            if ('remove' in asking) remove(asking.remove);
            else load(asking.files, false);
          },
        }}
        onCancel={() => setAsking(null)}
      />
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

interface DeveloperProps {
  photo: Photo;
  /** Die für dieses Foto geltenden Einstellungen. */
  look: RollLook;
  onLook: (change: (look: RollLook) => RollLook) => void;
  onPhoto: (change: (photo: Photo) => Partial<Photo>) => void;
  editing: boolean;
  onEditing: (editing: boolean) => void;
  onOpen: () => void;
  onAdd: () => void;
  /** Zahl der Fotos in der Rolle. */
  count: number;
  onOwn: (own: boolean) => void;
  /** Licht, Farbe und Details dieses Fotos auf alle übertragen. */
  onApplyEdit: () => void;
  roll: ReactNode;
  /** Von selbst exportieren und das Ergebnis melden. */
  batch: boolean;
  onBatchResult: (file: File | null) => void;
}

/** Ein Foto: Vorschaubild, Vorschau, Regler, volle Auflösung und Export. */
function Developer(props: DeveloperProps) {
  const { photo: item, onLook, onPhoto, editing, onOpen, roll, batch } = props;
  const rollLook = props.look;
  const file = item.file;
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
  const batchStarted = useRef(false);
  /** Anteil des laufenden Exports, null solange es keinen Zwischenstand gibt. */
  const [progress, setProgress] = useState<number | null>(null);
  const [justExported, setJustExported] = useState(false);
  /** Das Vorschaubild bleibt unter dem Abzug, bis der eingeblendet ist. */
  const [developedIn, setDevelopedIn] = useState(false);
  const stage = useRef<HTMLElement>(null);
  useStrip(stage);
  const changedAt = useRef<number | null>(null);
  const decodeStart = useRef(0);
  const pendingDecode = useRef<{ level: Stage; timings: DecodeTimings }>(null);
  /** Werte des letzten Abzugs in voller Auflösung. */
  const [fullLook, setFullLook] = useState<Look>();

  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(() => setDevelopedIn(true), 700);
    return () => clearTimeout(timer);
  }, [shown]);

  useEffect(() => {
    if (!justExported) return;
    const timer = setTimeout(() => setJustExported(false), 2000);
    return () => clearTimeout(timer);
  }, [justExported]);

  // ---- Film und Regler -------------------------------------------------
  const { filmId, chosen, filmOn } = rollLook;
  const film = FILMS.find((f) => f.id === filmId)!;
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
  // Belichtet wird jedes Bild für sich, alles andere gilt für die Rolle.
  const settings = useMemo(
    () =>
      standard && {
        ...standard,
        ...chosen[film.id],
        exposureEv: item.exposureEv,
        edit: item.edit,
        focus: item.focus,
        lens: item.lens,
      },
    [standard, chosen, film, item.exposureEv, item.edit, item.focus, item.lens],
  );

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

  // ---- Ausschnitt und Bearbeiten ----------------------------------------
  const history = item.history;
  const geometry = history.at(-1)!;
  const lastEdit = useRef({ key: '', at: 0 });
  const setFilmOn = (on: boolean) => onLook((l) => ({ ...l, filmOn: on }));
  const setEditing = props.onEditing;
  const [tool, setTool] = useState<Tool>(null);
  const [freeCorners, setFreeCorners] = useState(false);
  /** Messstelle in Pixeln des ungeschnittenen Bilds. */
  const [mark, setMark] = useState<Point>();
  const [measured, setMeasured] = useState('');
  // Beim Zuschneiden und Ausrichten wird der Film einmal auf dem ganzen Bild
  // gerechnet. Drehen und Ziehen verschiebt nur die Anzeige, das bleibt flüssig.
  // Danach wird mit dem Ausschnitt neu gerechnet, mit unverzogenem Korn.
  const shaping = tool === 'crop' || tool === 'align';
  const wholeView = tool === 'crop' || (tool === 'align' && freeCorners);
  const framed = useMemo(
    () => size && framing(geometry, size.width, size.height, wholeView),
    [geometry, size, wholeView],
  );
  const untouched = useMemo(
    () => size && framing(NO_GEOMETRY, size.width, size.height),
    [size],
  );
  const rendered = shaping ? untouched : framed;

  const changeGeometry = (values: Partial<Geometry>, key: string) => {
    const now = performance.now();
    // Ein Zug am Regler ist ein Schritt, nicht hundert.
    const same = lastEdit.current.key === key && now - lastEdit.current.at < 800;
    lastEdit.current = { key, at: now };
    changedAt.current = now;
    onPhoto((p) => {
      const all = p.history;
      const next = { ...all.at(-1)!, ...values };
      const merged = same && all.length > 1;
      return {
        history: merged ? [...all.slice(0, -1), next] : [...all.slice(-50), next],
        undo: merged ? p.undo : [...p.undo.slice(-49), { kind: 'geometry' }],
      };
    });
  };

  /** Merkt sich den Stand vor einer Änderung. Rasche Änderungen desselben Reglers sind ein Schritt. */
  const remember = (key?: string): boolean => {
    const now = performance.now();
    const same = key !== undefined && lastEdit.current.key === key && now - lastEdit.current.at < 800;
    lastEdit.current = { key: key ?? '', at: now };
    return same;
  };

  /** Nimmt den jüngsten Schritt zurück, gleich ob Ausschnitt, Maske oder Fokus. */
  const undo = () =>
    onPhoto((p) => {
      const step = p.undo.at(-1);
      if (!step) return {};
      const rest = p.undo.slice(0, -1);
      if (step.kind === 'masks') return { undo: rest, masks: step.before };
      if (step.kind === 'focus') return { undo: rest, focus: step.before };
      if (step.kind === 'lens') return { undo: rest, lens: step.before };
      return { undo: rest, history: p.history.length > 1 ? p.history.slice(0, -1) : p.history };
    });

  // ---- Masken ------------------------------------------------------------
  // Der Abzug kennt Masken nur mit Film und nicht beim Dia, Schwarz-Weiß hat keine Druckfilter.
  const printable = paper !== null && filmOn;
  const bwFilm = data?.film.bw === true;
  const masks = item.masks;
  const setMasks = (change: (all: Mask[]) => Mask[], key?: string) => {
    changedAt.current = performance.now();
    const same = remember(key);
    onPhoto((p) => ({
      masks: change(p.masks),
      undo: same ? p.undo : [...p.undo.slice(-49), { kind: 'masks', before: p.masks }],
    }));
  };
  const maskField = useMemo(
    () => (size && data ? buildField(masks, size, { print: printable, filter: !bwFilm }) : undefined),
    [masks, size, data, printable, bwFilm],
  );
  const editor = useMaskEditor({
    masks,
    setMasks,
    active: tool === 'masks',
    framing: framed,
    size,
  });

  const autoEv = developed?.autoExposureEv;
  const highlights = developed?.highlights;
  const look = useMemo(
    () =>
      data && current && settings && autoEv !== undefined && highlights && rendered
        ? makeLook(film, data, settings, autoEv, highlights, rendered, !filmOn, maskField)
        : undefined,
    [film, data, current, settings, autoEv, highlights, rendered, filmOn, maskField],
  );

  // Für „Vergleich“: derselbe Film und Ausschnitt, aber ohne Belichtung, Licht, Farbe,
  // Details, Masken und Fokus aus dem Bearbeiten-Reiter. Der Film ist dabei immer an.
  const beforeLook = useMemo(
    () =>
      data && current && standard && autoEv !== undefined && highlights && rendered
        ? makeLook(
            film,
            data,
            { ...standard, ...chosen[film.id], exposureEv: 0, edit: NO_EDIT, focus: NO_FOCUS },
            autoEv,
            highlights,
            rendered,
          )
        : undefined,
    [film, data, current, standard, chosen, autoEv, highlights, rendered],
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
    const { exposureEv, ...rest } = values;
    if (exposureEv !== undefined) onPhoto(() => ({ exposureEv }));
    if (Object.keys(rest).length === 0) return;
    onLook((l) => ({ ...l, chosen: { ...l.chosen, [film.id]: { ...l.chosen[film.id], ...rest } } }));
  };

  const changeFocus = (values: Partial<Focus>) => {
    changedAt.current = performance.now();
    const same = remember(`focus-${Object.keys(values).join()}`);
    onPhoto((p) => ({
      focus: { ...p.focus, ...values },
      undo: same ? p.undo : [...p.undo.slice(-49), { kind: 'focus', before: p.focus }],
    }));
  };

  const changeLens = (values: Partial<Lens>) => {
    changedAt.current = performance.now();
    const same = remember(`lens-${Object.keys(values).join()}`);
    onPhoto((p) => ({
      lens: { ...p.lens, ...values },
      undo: same ? p.undo : [...p.undo.slice(-49), { kind: 'lens', before: p.lens }],
    }));
  };

  /** Linear oder radial: jede Art bringt eine passende Größe mit. */
  const focusKind = (kind: FocusKind) => {
    if (!size) return;
    const radial = defaultFocus(size.width, size.height).size;
    changeFocus({ kind, size: kind === 'linear' ? [0.12, 0] : radial });
  };

  const changeEdit = (values: Partial<Edit>) => {
    changedAt.current = performance.now();
    onPhoto((p) => ({ edit: { ...p.edit, ...values } }));
  };

  const chooseFilm = (id: string) => {
    changedAt.current = performance.now();
    onLook((l) => ({ ...l, filmId: id }));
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

  const onScale = useCallback(
    (scale: number) => {
      if (!framed) return;
      const preview = Math.max(framed.width, framed.height) >> previewLevel(framed);
      if (scale * Math.max(framed.width, framed.height) > preview * PREVIEW_STRETCH) setWantFull(true);
    },
    [framed],
  );

  // ---- Kontaktbogen ------------------------------------------------------
  const photoExposure = item.exposureEv;
  const openSheet = async () => {
    if (autoEv === undefined || !highlights || !size) return;
    const cut = framing(geometry, size.width, size.height);
    const exposureEv = photoExposure;
    setSheet({ open: true, images: {} });
    try {
      const items = await Promise.all(
        FILMS.map(async (item) => {
          const values = chosen[item.id];
          const stockData = await stockOf(
            profileOf(item, values?.pushStops ?? 0),
            paperOf(item, values),
          );
          const itemSettings = { ...standardOf(item, stockData), ...values, exposureEv };
          return {
            id: item.id,
            look: makeLook(
              item,
              stockData,
              itemSettings,
              autoEv,
              highlights,
              cut,
              false,
              buildField(masks, size, {
                print: paperOf(item, values) !== null,
                filter: stockData.film.bw !== true,
              }),
            ),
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

  const sheetAspect = useMemo(() => {
    if (!size) return 1.5;
    const cut = framing(geometry, size.width, size.height);
    return cut.width / cut.height;
  }, [geometry, size]);

  const closeSheet = () => {
    photo.current?.closeContactSheet();
    setSheet({ open: false, images: {} });
  };

  // ---- Export ------------------------------------------------------------
  const startExport = () => {
    // Exportiert wird der Ausschnitt, nicht das ganze Bild vom Zuschneiden.
    setTool(null);
    setProgress(null);
    setJustExported(false);
    setExported({ status: 'working', since: performance.now() });
    setWantFull(true);
  };

  // Sobald die volle Auflösung zu den Reglern passt.
  const exportSince = exported.status === 'working' ? exported.since : null;
  useEffect(() => {
    if (exportSince === null || !fullCurrent) return;
    let gone = false;
    // Rechnung und Schreiben teilen sich den Balken.
    photo.current!.exportJpeg((done) => setProgress(0.7 + 0.3 * done)).then(
      (blob) => {
        if (gone) return;
        const name = `${file.name.replace(/\.[^.]+$/, '')}-${filmOn ? film.suffix : 'ohne-film'}.jpg`;
        const result = new File([blob], name, { type: 'image/jpeg' });
        setTimings((all) => ({ ...all, export: performance.now() - exportSince }));
        onPhoto((p) => ({ saved: signature(p, rollLook) }));
        if (batch) {
          setExported({ status: 'idle' });
          props.onBatchResult(result);
          return;
        }
        if (!sharing(result)) {
          download(result);
          setJustExported(true);
        }
        setExported({ status: 'ready', file: result });
      },
      (reason: Error) => {
        if (!gone) setError(reason.message);
      },
    );
    return () => {
      gone = true;
    };
  }, [exportSince, fullCurrent, file, film, filmOn]);

  // Beim Sammelexport startet jedes Foto selbst, ein Fehler überspringt es.
  useEffect(() => {
    if (!batch || batchStarted.current || !shown || !look) return;
    batchStarted.current = true;
    startExport();
  }, [batch, shown, look]);

  useEffect(() => {
    if (batch && error) props.onBatchResult(null);
  }, [batch, error]);

  const share = async () => {
    if (exported.status !== 'ready') return;
    try {
      await navigator.share({ files: [exported.file] });
      setJustExported(true);
      setExported({ status: 'idle' });
    } catch (reason) {
      if ((reason as Error).name !== 'AbortError') download(exported.file);
    }
  };

  // ---- Belichtungsmesser -------------------------------------------------
  const measure = async (target: number) => {
    if (!mark || !data || !settings || autoEv === undefined || !highlights || !framed) return;
    const sample = await photo.current!.sample(mark[0], mark[1]);
    const result = solveExposure(
      (exposureEv) =>
        lightnessAt(
          makeLook(film, data, { ...settings, exposureEv }, autoEv, highlights, framed, !filmOn).setup,
          sample.rgb,
          !filmOn,
        ),
      target,
    );
    change({ exposureEv: result.ev });
    const value = Math.round(result.lightness);
    setMeasured(
      [
        sample.blown ? 'Die Stelle ist im RAW ausgebrannt, dort fehlt die Zeichnung.' : '',
        result.reached
          ? `Die Stelle hat jetzt die Helligkeit ${value} von 100.`
          : `Der Regler reicht nicht. Die Stelle kommt nur auf ${value} von 100.`,
      ].join(' ').trim(),
    );
  };

  const showTab = (edit: boolean) => {
    setEditing(edit);
    chooseTool(null);
  };

  const chooseTool = (next: Tool) => {
    setTool(next);
    // Der Fokus wirkt sofort, wenn man das Werkzeug öffnet.
    if (next === 'focus' && size && !isFocused(item.focus)) {
      const base = item.focus === NO_FOCUS ? defaultFocus(size.width, size.height) : item.focus;
      changeFocus({ ...base, blur: 50, transition: base.transition });
    }
    // Die Messmarke gehört nur zum offenen Belichtungsmesser.
    if (next !== 'meter') {
      setMark(undefined);
      setMeasured('');
    }
  };

  const overlay = (toScreen: (point: Point) => Point, scale: number, box: Size) => {
    if (!framed || !size) return null;
    if (tool === 'focus') {
      return (
        <FocusOverlay
          focus={item.focus}
          image={size}
          framing={framed}
          toScreen={toScreen}
          scale={scale}
          onChange={changeFocus}
        />
      );
    }
    if (tool === 'masks') {
      return (
        <MaskOverlay
          mask={editor.mask}
          image={size}
          framing={framed}
          toScreen={toScreen}
          scale={scale}
          box={box}
          tint={editor.tint}
          live={editor.live}
          ring={editor.ring}
          onEllipse={(shape) => editor.mask && editor.change(editor.mask.id, { shape })}
          onClose={editor.close}
        />
      );
    }
    if (tool === 'crop') {
      return (
        <CropOverlay
          framing={framed}
          geometry={geometry}
          source={size}
          toScreen={toScreen}
          scale={scale}
          corners={freeCorners}
          onChange={changeGeometry}
        />
      );
    }
    if (tool === 'align') {
      return wholeView ? (
        <CropOverlay
          framing={framed}
          geometry={geometry}
          source={size}
          toScreen={toScreen}
          scale={scale}
          corners
          onChange={changeGeometry}
        />
      ) : (
        <AlignGrid framing={framed} toScreen={toScreen} />
      );
    }
    if (tool !== 'meter' || !mark) return null;
    const [left, top] = toScreen(apply(framed.fromSource, mark));
    return <span className="mark" style={{ left, top }} />;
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
        aria-label={
          exported.status === 'working' ? 'Wird exportiert' : justExported ? 'Exportiert' : 'Foto exportieren'
        }
        onClick={startExport}
        disabled={!shown || !look || exported.status === 'working'}
        data-working={exported.status === 'working' || undefined}
      >
        {exported.status === 'working' && (
          // Beim Demosaicing gibt es keinen Zwischenstand, dann läuft ein Band.
          <span
            className="progress"
            aria-hidden="true"
            data-unknown={progress === null || undefined}
            style={progress === null ? undefined : { scale: `${progress} 1` }}
          />
        )}
        {justExported ? (
          <Check className="done" aria-hidden="true" size={20} strokeWidth={2} />
        ) : (
          <Download aria-hidden="true" size={20} strokeWidth={1.5} />
        )}
        <span className="long">
          {exported.status === 'working' ? 'Wird exportiert' : justExported ? 'Exportiert' : 'Foto exportieren'}
        </span>
        <span className="short" aria-hidden="true">
          Export
        </span>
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
        <Tabs editing={editing} editDisabled={!shown} onOpen={onOpen} onTab={showTab} />
        <div className="header-export">{exportButton}</div>
      </header>

      <main>
        <section
          ref={stage}
          className="stage"
          aria-busy={step !== '' && !error}
          data-resolution={fullCurrent ? 'full' : shown ? 'preview' : 'none'}
          data-tool={tool ?? undefined}
          data-paint={editor.paint ? '' : undefined}
        >
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          {!developedIn && !error && thumbnail && !(shown && framed && !framed.identity) && (
            <Thumbnail {...thumbnail} label={`Vorschaubild von ${file.name}`} />
          )}
          {developed && size && framed && (
            // Bis zum ersten Zeichnen unsichtbar, damit das Vorschaubild stehen bleibt.
            <div className="viewer" data-hidden={!shown}>
              <PhotoView
                controls={photo}
                picture={developed.picture}
                look={look}
                before={editing ? beforeLook : undefined}
                wantFull={wantFull && developed.level === 'full'}
                full={size}
                frame={framed}
                framing={framed}
                fixed={shaping}
                overlay={overlay}
                onPick={
                  tool === 'meter'
                    ? (point) => {
                        setMark(apply(framed.toSource, point));
                        setMeasured('');
                      }
                    : editor.pick
                }
                paint={editor.paint}
                space={space}
                label={filmOn ? `${file.name} auf ${film.name}` : `${file.name} ohne Film`}
                onLoaded={onLoaded}
                onBusy={setBusy}
                onRendered={onRendered}
                onScale={onScale}
                onError={setError}
                onProgress={(done) => setProgress(0.7 * done)}
              />
            </div>
          )}
          {step !== '' && !error && (
            <p role="status" className="step">
              {step}
            </p>
          )}
        </section>

        {roll}

        <aside>
          <div className="panel" key={editing ? 'edit' : 'film'}>
          {props.count > 1 && (
            <label className="switch">
              <input
                type="checkbox"
                role="switch"
                checked={item.own !== undefined}
                onChange={(event) => props.onOwn(event.target.checked)}
              />
              <span>
                Eigene Einstellungen{' '}
                <span className="tag">
                  {item.own ? 'nur dieses Foto' : 'Film und Regler gelten für alle'}
                </span>
              </span>
            </label>
          )}
          {editing && settings ? (
            <EditPanel
              geometry={geometry}
              onGeometry={changeGeometry}
              onUndo={item.undo.length > 0 ? undo : null}
              onReset={
                JSON.stringify(geometry) === JSON.stringify(NO_GEOMETRY)
                  ? null
                  : () => changeGeometry(NO_GEOMETRY, 'reset')
              }
              tool={tool}
              onTool={chooseTool}
              corners={freeCorners}
              onCorners={setFreeCorners}
              film={film.name}
              filmOn={filmOn}
              onFilmOn={setFilmOn}
              exposureEv={settings.exposureEv}
              onExposure={(exposureEv) => change({ exposureEv })}
              edit={item.edit}
              onEdit={changeEdit}
              count={props.count}
              onApplyAll={props.onApplyEdit}
              lensPanel={{ lens: item.lens, onChange: changeLens }}
              focusPanel={{
                focus: item.focus,
                onChange: changeFocus,
                onKind: focusKind,
                onReset: isFocused(item.focus) ? () => changeFocus({ ...NO_FOCUS, kind: item.focus.kind, size: item.focus.size, blur: 0, sharpen: 0 }) : null,
              }}
              maskPanel={{
                masks,
                selected: editor.selected,
                onSelect: editor.select,
                onAdd: editor.add,
                onChange: editor.change,
                onDelete: editor.remove,
                onUndoStroke: editor.undoStroke,
                brush: editor.brush,
                onBrush: editor.setBrush,
                tint: editor.tint,
                onTint: editor.setTint,
                printNote: !filmOn
                  ? 'Ohne Film gibt es keinen Abzug.'
                  : paper === null
                    ? 'Diafilm wird ohne Abzug gescannt.'
                    : '',
                filterNote: bwFilm ? 'Schwarz-Weiß hat keine Druckfilter.' : '',
              }}
              marked={mark !== undefined}
              onTarget={(lightness) => void measure(lightness)}
              message={measured}
            />
          ) : !filmOn ? (
            <>
              <p className="note">Der Film ist ausgeschaltet.</p>
              <button type="button" onClick={() => setFilmOn(true)}>
                Film einschalten
              </button>
            </>
          ) : (
            <>
              <div className="film-row">
                <FilmPicker films={FILMS} value={filmId} onChange={chooseFilm} />
                <button
                  type="button"
                  className="icon"
                  aria-label="Kontaktbogen"
                  title="Dieses Foto auf allen Filmen"
                  disabled={!shown || exported.status === 'working'}
                  onClick={() => void openSheet()}
                >
                  <LayoutGrid aria-hidden="true" size={20} strokeWidth={1.5} />
                </button>
              </div>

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
                    : 'die Kurven sind aus dem Datenblatt digitalisiert.'}
              </p>

              {developed && size && (
                <details className="facts">
                  <summary>Bildinfo</summary>
                  <Facts name={file.name} developed={developed} size={size} timings={timings} />
                </details>
              )}
              {props.count === 1 && (
                <button type="button" onClick={props.onAdd}>
                  Weitere Fotos dazulegen
                </button>
              )}
              <About />
            </>
          )}
          </div>
          <div className="panel-export">{exportButton}</div>
        </aside>
      </main>

      <ContactSheet
        open={sheet.open}
        films={FILMS}
        current={filmId}
        images={sheet.images}
        aspect={size ? sheetAspect : 1.5}
        onChoose={(id, image) => {
          const surface = stage.current?.querySelector('.surface');
          if (image && surface) growInto(image, surface);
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
    ['Kamera', cameraName(info.make, info.model)],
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
