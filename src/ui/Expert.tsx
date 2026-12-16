import { useId } from 'react';
import type { FilmData } from '../film/data.ts';
import { PAPERS, type Film } from '../film/films.ts';
import type { Settings } from '../film/setup.ts';
import { HELP, useHelp } from './help.tsx';
import { Slider } from './Slider.tsx';

/** Lange Kante des Negativs in Millimetern, wie die Beispiele in spektrafilm. */
const FORMATS = [8, 16, 35, 60, 120];

const EXPERT = [
  'formatMm',
  'paper',
  'printEv',
  'preflash',
  'couplers',
  'saturation',
  'halationSize',
  'sharpen',
  'boostEv',
] as const;

interface Props {
  film: Film;
  data: FilmData;
  settings: Settings;
  standard: Settings;
  /** Lichterschätzung, die das Foto von sich aus braucht. */
  autoBoostEv: number;
  onChange: (change: Partial<Settings>) => void;
  /** Bleibt beim Filmwechsel offen, deshalb liegt das außen. */
  open: boolean;
  onToggle: (open: boolean) => void;
}

const percent = { show: (v: number) => Math.round(v * 100), read: (v: number) => v / 100 };

/** Eingeklappt unter den fünf Reglern: alles, was man selten anfasst. */
export function Expert({ film, data, settings, standard, autoBoostEv, onChange, open, onToggle }: Props) {
  const id = useId();
  const slide = film.paper === null;
  // Schwarz-Weiß hat keine Farbschichten und damit keine Kuppler.
  const bw = film.group === 'bw';
  const format = useHelp('Filmformat', HELP.format);
  const paper = useHelp('Papier', HELP.paper);
  const changed = EXPERT.some((key) => settings[key] !== standard[key]);
  // Nur Papiere, für die es zu diesem Film neutrale Filterwerte gibt.
  const papers = PAPERS.filter((paper) => data.neutralFilters[paper.id]);

  return (
    <details
      className="expert"
      open={open}
      onToggle={(event) => onToggle(event.currentTarget.open)}
    >
      <summary>
        Expertenmodus {changed && <span className="tag">geändert</span>}
      </summary>

      <div className="expert-body">
        <div className="select">
          {format.button}
          {format.text}
          <select
            id={`${id}-format`}
            aria-label="Filmformat"
            value={settings.formatMm}
            onChange={(event) => onChange({ formatMm: Number(event.target.value) })}
          >
            {FORMATS.map((mm) => (
              <option key={mm} value={mm}>
                {mm} mm
              </option>
            ))}
          </select>
        </div>

        <div className="select">
          {paper.button}
          {paper.text}
          <select
            id={`${id}-paper`}
            aria-label="Papier"
            disabled={slide}
            value={settings.paper ?? film.paper ?? ''}
            onChange={(event) =>
              onChange({ paper: event.target.value === film.paper ? undefined : event.target.value })
            }
          >
            {slide && <option value="">Direktscan</option>}
            {!slide &&
              papers.map((paper) => (
                <option key={paper.id} value={paper.id}>
                  {paper.name}
                </option>
              ))}
          </select>
        </div>

        <Slider
          label="Druckbelichtung"
          unit="EV"
          min={-2}
          max={2}
          step={0.1}
          value={settings.printEv}
          standard={standard.printEv}
          disabled={slide}
          onChange={(printEv) => onChange({ printEv })}
          help={HELP.printEv}
        />
        <Slider
          label="Vorbelichtung"
          min={0}
          max={0.1}
          step={0.002}
          show={(v) => Math.round(v * 1000)}
          read={(v) => v / 1000}
          value={settings.preflash}
          standard={standard.preflash}
          disabled={slide}
          onChange={(preflash) => onChange({ preflash })}
          help={HELP.preflash}
        />
        <Slider
          label="Kuppler"
          disabled={bw}
          unit="%"
          approximate
          min={0}
          max={1.25}
          step={0.05}
          {...percent}
          value={settings.couplers}
          standard={standard.couplers}
          onChange={(couplers) => onChange({ couplers })}
          help={HELP.couplers}
        />
        <Slider
          label="Sättigung"
          disabled={bw}
          unit="%"
          approximate
          min={0}
          max={1.25}
          step={0.05}
          {...percent}
          value={settings.saturation}
          standard={standard.saturation}
          onChange={(saturation) => onChange({ saturation })}
          help={HELP.saturation}
        />
        <Slider
          label="Halationsradius"
          unit="%"
          approximate
          min={0.5}
          max={3}
          step={0.1}
          {...percent}
          value={settings.halationSize}
          standard={standard.halationSize}
          onChange={(halationSize) => onChange({ halationSize })}
          help={HELP.halationSize}
        />
        <Slider
          label="Lichterschätzung"
          unit="EV"
          approximate
          min={0}
          max={4}
          step={0.5}
          value={settings.boostEv ?? autoBoostEv}
          standard={autoBoostEv}
          onChange={(boostEv) => onChange({ boostEv: boostEv === autoBoostEv ? undefined : boostEv })}
          help={HELP.boost}
        />
        <Slider
          label="Scanschärfe"
          unit="%"
          min={0}
          max={2}
          step={0.1}
          {...percent}
          value={settings.sharpen}
          standard={standard.sharpen}
          onChange={(sharpen) => onChange({ sharpen })}
          help={HELP.sharpen}
        />
      </div>
    </details>
  );
}
