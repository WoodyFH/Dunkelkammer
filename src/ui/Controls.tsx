import { useState } from 'react';
import type { Settings } from '../film/setup.ts';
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
  settings: Settings;
  standard: Settings;
  onChange: (change: Partial<Settings>) => void;
}

/** Die fünf Regler. Am Handy einer zur Zeit, am Laptop alle. */
export function Controls({ settings, standard, onChange }: Props) {
  const [active, setActive] = useState<Group>('exposure');

  return (
    <div className="controls">
      <div className="tabs" role="group" aria-label="Regler wählen">
        {GROUPS.map(({ id, label }) => (
          <button key={id} type="button" aria-pressed={active === id} onClick={() => setActive(id)}>
            {label}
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
          note="Licht auf dem Film. Der Abzug gleicht die Helligkeit wieder aus."
        />
      </div>

      <div className="group" data-active={active === 'push'}>
        <Slider
          label="Push/Pull"
          unit="Stufen"
          min={-1}
          max={2}
          step={0.5}
          value={settings.pushStops}
          standard={standard.pushStops}
          onChange={(pushStops) => onChange({ pushStops })}
          note="Näherung, abgeleitet aus den Push-Profilen von Portra 800."
        />
      </div>

      <div className="group" data-active={active === 'grain'}>
        <Slider
          label="Korn"
          unit="%"
          min={-2}
          max={2}
          step={0.1}
          value={Math.log2(settings.grainSize)}
          standard={Math.log2(standard.grainSize)}
          show={(v) => Math.round(100 * 2 ** v)}
          read={(shown) => Math.log2(Math.max(shown, 1) / 100)}
          onChange={(v) => onChange({ grainSize: 2 ** v })}
          note="Kristallfläche, fein bis grob. Näherung, für alle Filme gleich."
        />
      </div>

      <div className="group" data-active={active === 'halation'}>
        <Slider
          label="Halation"
          min={0}
          max={100}
          step={1}
          value={settings.halation}
          standard={standard.halation}
          onChange={(halation) => onChange({ halation })}
          note="0 volle Lichtschutzschicht, 100 ohne. Näherung."
        />
      </div>

      <div className="group" data-active={active === 'color'}>
        <Slider
          label="Kühl bis warm"
          min={-50}
          max={50}
          step={1}
          value={settings.warm}
          standard={standard.warm}
          onChange={(warm) => onChange({ warm })}
        />
        <Slider
          label="Grün bis magenta"
          min={-50}
          max={50}
          step={1}
          value={settings.tint}
          standard={standard.tint}
          onChange={(tint) => onChange({ tint })}
        />
      </div>
    </div>
  );
}
