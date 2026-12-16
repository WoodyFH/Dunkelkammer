import { X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { GROUPS, type Film } from '../film/films.ts';

interface Props {
  open: boolean;
  films: Film[];
  current: string;
  /** Fertige Bilder je Film, sobald gerechnet. */
  images: Record<string, ImageData>;
  /** `image` ist das angetippte Bild, für den Übergang. */
  onChoose: (id: string, image: HTMLCanvasElement | null) => void;
  onClose: () => void;
}

/** Dasselbe Foto klein auf allen Filmen. Antippen wählt den Film. */
export function ContactSheet({ open, films, current, images, onChoose, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current!;
    if (open && !element.open) element.showModal();
    else if (!open && element.open) element.close();
  }, [open]);

  return (
    <dialog ref={dialog} className="sheet" aria-labelledby="sheet-title" onClose={onClose}>
      <div className="sheet-head">
        <h2 id="sheet-title">Kontaktbogen</h2>
        <button type="button" className="icon" aria-label="Schließen" onClick={onClose}>
          <X aria-hidden="true" size={20} strokeWidth={1.5} />
        </button>
      </div>
      {GROUPS.map(({ id: group, title }) => (
        <section key={group} aria-labelledby={`sheet-${group}`}>
          <h3 id={`sheet-${group}`}>{title}</h3>
          <ul>
            {films
                  .filter((film) => film.group === group)
                  .map((film) => (
              <li key={film.id}>
                <button
                  type="button"
                  aria-current={film.id === current}
                  onClick={(event) => onChoose(film.id, event.currentTarget.querySelector('canvas'))}
                >
                  <Frame image={images[film.id]} />
                  <span>{film.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </dialog>
  );
}

function Frame({ image }: { image: ImageData | undefined }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const element = canvas.current;
    if (!element || !image) return;
    element.width = image.width;
    element.height = image.height;
    element.getContext('2d', { colorSpace: image.colorSpace })!.putImageData(image, 0, 0);
  }, [image]);

  return (
    <span className="frame">
      {image ? <canvas ref={canvas} aria-hidden="true" /> : <span>Wird belichtet</span>}
    </span>
  );
}
