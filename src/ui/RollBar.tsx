import { Check, Plus, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { isExported, type Photo, type RollLook } from '../roll.ts';

export interface Batch {
  /** Fotos, die noch kommen, das erste wird gerade exportiert. */
  queue: number[];
  total: number;
  /** Fertige Dateien, die noch über das Teilen-Menü gesichert werden müssen. */
  waiting: File[];
  failed: number;
}

interface Props {
  photos: Photo[];
  shared: RollLook;
  active: number;
  batch: Batch | null;
  /** Wartet auf „Fotos sichern“, bevor es weitergeht. */
  paused: boolean;
  onSelect: (id: number) => void;
  onAdd: () => void;
  onRemove: () => void;
  onExportAll: () => void;
  onCancel: () => void;
  onSave: () => void;
}

const icon = { 'aria-hidden': true, size: 16, strokeWidth: 1.5 } as const;

/** Die Leiste mit allen geöffneten Fotos. */
export function RollBar(props: Props) {
  const { photos, shared, active, batch, paused } = props;
  const list = useRef<HTMLOListElement>(null);
  const done = photos.filter((photo) => isExported(photo, shared)).length;

  // Das gewählte Foto bleibt sichtbar, ohne die Seite zu verschieben.
  useEffect(() => {
    const strip = list.current;
    const item = strip?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!strip || !item) return;
    strip.scrollTo({ left: item.offsetLeft - (strip.clientWidth - item.offsetWidth) / 2 });
  }, [active]);

  return (
    <section className="roll" aria-label="Filmrolle">
      <ol ref={list}>
        {photos.map((photo, i) => (
          <li key={photo.id}>
            <button
              type="button"
              aria-current={photo.id === active}
              aria-label={`Foto ${i + 1}: ${photo.file.name}${isExported(photo, shared) ? ', exportiert' : ''}${photo.own ? ', eigene Einstellungen' : ''}`}
              disabled={batch !== null}
              onClick={() => props.onSelect(photo.id)}
            >
              {photo.thumb ? <img src={photo.thumb} alt="" /> : <span>{i + 1}</span>}
              {isExported(photo, shared) && <Check className="badge" {...icon} />}
              {photo.own && <span className="own" aria-hidden="true" />}
            </button>
          </li>
        ))}
      </ol>
      <div className="roll-actions">
        {batch ? (
          <>
            <span role="status">
              Foto {batch.total - batch.queue.length + (paused || !batch.queue.length ? 0 : 1)} von{' '}
              {batch.total}
            </span>
            {batch.waiting.length > 0 && (paused || !batch.queue.length) && (
              <button type="button" className="primary" onClick={props.onSave}>
                {batch.waiting.length} Fotos sichern
              </button>
            )}
            <button type="button" onClick={props.onCancel}>
              {batch.queue.length ? 'Abbrechen' : 'Schließen'}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="icon" aria-label="Fotos dazulegen" onClick={props.onAdd}>
              <Plus {...icon} />
            </button>
            <button type="button" className="icon" aria-label="Foto aus der Rolle nehmen" onClick={props.onRemove}>
              <X {...icon} />
            </button>
            <button type="button" disabled={done === photos.length} onClick={props.onExportAll}>
              {done === 0 ? 'Alle exportieren' : done === photos.length ? 'Alle exportiert' : 'Rest exportieren'}
            </button>
          </>
        )}
      </div>
    </section>
  );
}
