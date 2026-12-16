import { X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { Film } from '../film/films.ts';

interface Props {
  open: boolean;
  films: Film[];
  current: string;
  /** Fertige Bilder je Film, sobald gerechnet. */
  images: Record<string, ImageData>;
  onChoose: (id: string) => void;
  onClose: () => void;
}

/** Dasselbe Foto klein auf den Hauptfilmen. Antippen wählt den Film. */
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
      <ul>
        {films.map((film) => (
          <li key={film.id}>
            <button
              type="button"
              aria-current={film.id === current}
              onClick={() => onChoose(film.id)}
            >
              <Frame image={images[film.id]} />
              <span>{film.name}</span>
            </button>
          </li>
        ))}
      </ul>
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
