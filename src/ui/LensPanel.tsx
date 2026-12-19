import { LENS_FAMILIES, MIRED_RANGE, nearestWratten, type Lens, type LensFamily } from '../film/lens.ts';
import { HELP } from './help.tsx';
import { Slider } from './Slider.tsx';

interface Props {
  lens: Lens;
  onChange: (change: Partial<Lens>) => void;
}

/** Filter vor dem Objektiv: Diffusionsfilter und Warm- oder Kaltfilter. */
export function LensPanel({ lens, onChange }: Props) {
  const family = LENS_FAMILIES.find((f) => f.id === lens.family);
  const wratten = nearestWratten(lens.mired);
  const choose = (id: LensFamily | null) => onChange({ family: id });
  return (
    <div className="lens-panel">
      <div className="lens-head">Diffusion</div>
      <div className="row lens-families" role="group" aria-label="Diffusionsfilter">
        <button type="button" aria-pressed={lens.family === null} onClick={() => choose(null)}>
          Aus
        </button>
        {LENS_FAMILIES.map(({ id, name }) => (
          <button key={id} type="button" aria-pressed={lens.family === id} onClick={() => choose(id)}>
            {name}
          </button>
        ))}
      </div>
      {family ? (
        <>
          <p className="note">{family.note}</p>
          <Slider
            label="Stärke"
            unit="Stufen"
            min={-3}
            max={1}
            step={0.25}
            value={Math.log2(lens.strength)}
            standard={-1}
            show={(v) => 2 ** v}
            read={(v) => Math.log2(Math.max(v, 0.125))}
            onChange={(v) => onChange({ strength: 2 ** v })}
            help={HELP.lensStrength}
          />
          <Slider
            label="Größe des Hofs"
            min={0.5}
            max={2}
            step={0.05}
            value={lens.size}
            standard={1}
            onChange={(size) => onChange({ size })}
            help={HELP.lensSize}
          />
          <Slider
            label="Wärme des Hofs"
            min={-1.5}
            max={1.5}
            step={0.05}
            value={lens.warmth}
            standard={0}
            onChange={(warmth) => onChange({ warmth })}
            help={HELP.lensWarmth}
          />
        </>
      ) : (
        <p className="note">Ein Filter streut einen Teil des Lichts. Lichter bekommen einen Hof, das Bild wird weicher.</p>
      )}

      <div className="lens-head">Farbfilter</div>
      <Slider
        label="Kalt/Warm"
        unit="Mired"
        min={-MIRED_RANGE}
        max={MIRED_RANGE}
        step={1}
        value={lens.mired}
        standard={0}
        note={wratten ? `Etwa Wratten ${wratten}.` : 'Kein Filter.'}
        onChange={(mired) => onChange({ mired })}
        help={HELP.lensMired}
      />
    </div>
  );
}
