import { ChevronDown } from 'lucide-react';
import { useId, useRef, type KeyboardEvent, type ToggleEvent } from 'react';
import type { Film } from '../film/films.ts';

interface Props {
  films: Film[];
  value: string;
  onChange: (id: string) => void;
}

const GROUPS = [
  { title: 'Beliebte', main: true },
  { title: 'Weitere', main: false },
];

/**
 * Aufklappliste der Filme, jeder mit einer Zeile Beschreibung. Am Handy kommt
 * sie von unten, am Laptop liegt sie über der rechten Spalte.
 */
export function FilmPicker({ films, value, onChange }: Props) {
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const current = films.find((film) => film.id === value)!;
  const close = () => list.current?.hidePopover();

  const opened = (event: ToggleEvent) => {
    if (event.newState !== 'open') return;
    const checked = list.current?.querySelector<HTMLInputElement>('input:checked');
    checked?.focus();
    checked?.closest('label')?.scrollIntoView({ block: 'center' });
  };

  const key = (event: KeyboardEvent) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      close();
    }
  };

  return (
    <div className="picker">
      <button type="button" className="picker-button" popoverTarget={id}>
        <span>
          <span className="visually-hidden">Film: </span>
          <strong>{current.name}</strong>
          <span className="description">{current.description}</span>
        </span>
        <ChevronDown aria-hidden="true" size={20} strokeWidth={1.5} />
      </button>

      <div ref={list} id={id} popover="auto" className="picker-list" onToggle={opened}>
        {GROUPS.map(({ title, main }) => (
          <fieldset key={title}>
            <legend>{title}</legend>
            {films
              .filter((film) => film.main === main)
              .map((film) => (
                <label key={film.id}>
                  <input
                    type="radio"
                    name="film"
                    value={film.id}
                    aria-label={film.name}
                    aria-describedby={`${id}-${film.id}`}
                    checked={film.id === value}
                    onChange={() => onChange(film.id)}
                    // Mit den Pfeiltasten wählen lässt die Liste offen (detail 0).
                    onClick={(event) => event.detail > 0 && close()}
                    onKeyDown={key}
                  />
                  <span>
                    <strong>{film.name}</strong>
                    <span className="description" id={`${id}-${film.id}`}>
                      {film.description}
                    </span>
                  </span>
                </label>
              ))}
          </fieldset>
        ))}
      </div>
    </div>
  );
}
