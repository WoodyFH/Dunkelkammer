import { useState } from 'react';
import type { Film } from '../film/films.ts';
import type { Settings } from '../film/setup.ts';
import { HELP } from './help.tsx';
import { Slider } from './Slider.tsx';

const GROUPS = [
  { id: 'exposure', label: 'Belichtung' },
  { id: 'push', label: 'Push/Pull' },
  { id: 'grain', label: 'Korn' },
  { id: 'halation', label: 'Halation' },
  { id: 'color', label: 'Druckfarbe' },
] as const;

type Group = (typeof GROUPS)[number]['id'];

interface Props {
  film: Film;
  settings: Settings;
  standard: Settings;
  /** Push-Stufen mit echten Kurven aus Entwicklungszeiten. */
  stops: number[];
  onChange: (change: Partial<Settings>) => void;
}

/** Die fünf Regler. Am Handy einer zur Zeit, am Laptop alle. */
export function Controls({ film, settings, standard, stops, onChange }: Props) {
  const [active, setActive] = useState<Group>('exposure');
  const slide = film.paper === null;
  const bw = film.group === 'bw';
  // Mit echten Entwicklungszeiten oder Profilen gibt es nur ganze Stufen.
  const whole = film.push !== undefined || stops.length > 0;
  const real = film.push?.[settings.pushStops] !== undefined || stops.includes(settings.pushStops);

  return (
    <div className="controls">
      <div className="tabs" role="group" aria-label="Regler wählen">
        {GROUPS.map(({ id, label }) => (
          <button key={id} type="button" aria-pressed={active === id} onClick={() => setActive(id)}>
            {bw && id === 'color' ? 'Gradation' : label}
          </button>
        ))}
      </div>

      <div className="group" data-active={active === 'exposure'}>
        <Slider
          label="Belichtung"
          unit="EV"
          min={-3}
          max={3}
          step={0.1}
          value={settings.exposureEv}
          standard={standard.exposureEv}
          onChange={(exposureEv) => onChange({ exposureEv })}
          help={HELP.exposure}
        />
      </div>

      <div className="group" data-active={active === 'push'}>
        <Slider
          label="Push/Pull"
          unit="Stufen"
          min={-1}
          max={2}
          step={whole ? 1 : 0.5}
          value={settings.pushStops}
          standard={standard.pushStops}
          approximate={!real && settings.pushStops !== 0}
          onChange={(pushStops) => onChange({ pushStops })}
          note={whole ? 'Ganze Stufen nach echten Entwicklungszeiten.' : undefined}
          help={HELP.push}
        />
      </div>

      <div className="group" data-active={active === 'grain'}>
        <Slider
          label="Korn"
          unit="%"
          approximate
          min={-2}
          max={2}
          step={0.1}
          value={Math.log2(settings.grainSize)}
          standard={Math.log2(standard.grainSize)}
          show={(v) => Math.round(100 * 2 ** v)}
          read={(shown) => Math.log2(Math.max(shown, 1) / 100)}
          onChange={(v) => onChange({ grainSize: 2 ** v })}
          help={HELP.grain}
        />
      </div>

      <div className="group" data-active={active === 'halation'}>
        <Slider
          label="Halation"
          approximate
          min={0}
          max={100}
          step={1}
          value={settings.halation}
          standard={standard.halation}
          onChange={(halation) => onChange({ halation })}
          help={HELP.halation}
        />
      </div>

      <div className="group" data-active={active === 'color'}>
        {bw ? (
          <Slider
            label="Gradation"
            unit="%"
            min={0.6}
            max={1.6}
            step={0.05}
            show={(v) => Math.round(v * 100)}
            read={(v) => v / 100}
            value={settings.grade}
            standard={standard.grade}
            onChange={(grade) => onChange({ grade })}
            help={HELP.grade}
          />
        ) : (
          <>
            {slide && <p className="note">Diafilm wird ohne Abzug gescannt.</p>}
            <Slider
              label="Kühl/Warm"
              min={-50}
              max={50}
              step={1}
              value={settings.warm}
              standard={standard.warm}
              disabled={slide}
              onChange={(warm) => onChange({ warm })}
              help={HELP.warm}
            />
            <Slider
              label="Grün/Magenta"
              min={-50}
              max={50}
              step={1}
              value={settings.tint}
              standard={standard.tint}
              disabled={slide}
              onChange={(tint) => onChange({ tint })}
              help={HELP.tint}
            />
          </>
        )}
      </div>
    </div>
  );
}
