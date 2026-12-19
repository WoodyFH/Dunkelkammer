import { Brush, CircleDashed, Eye, EyeOff, Lasso, Pentagon, Trash2, Undo2 } from 'lucide-react';
import {
  FILM_RANGE,
  FILTER_RANGE,
  PRINT_RANGE,
  nameOf,
  type Mask,
} from '../film/masks.ts';
import { HELP } from './help.tsx';
import { Slider } from './Slider.tsx';

export type MaskKind = 'brush' | 'ellipse' | 'lasso' | 'corners';

export interface BrushSettings {
  /** 1 bis 100, siehe brushRadius. */
  size: number;
  /** 0 bis 1. */
  opacity: number;
  erase: boolean;
}

interface Props {
  masks: Mask[];
  selected: number | null;
  onSelect: (id: number | null) => void;
  onAdd: (kind: MaskKind) => void;
  onChange: (id: number, change: Partial<Mask>) => void;
  onDelete: (id: number) => void;
  onUndoStroke: (id: number) => void;
  brush: BrushSettings;
  onBrush: (change: Partial<BrushSettings>) => void;
  tint: boolean;
  onTint: (on: boolean) => void;
  /** Warum der Abzug oder die Druckfilter nicht wirken, sonst leer. */
  printNote: string;
  filterNote: string;
}

const icon = { 'aria-hidden': true, size: 16, strokeWidth: 1.5 } as const;

const ADD: { kind: MaskKind; label: string; icon: typeof Brush }[] = [
  { kind: 'brush', label: 'Pinsel', icon: Brush },
  { kind: 'ellipse', label: 'Radial', icon: CircleDashed },
  { kind: 'lasso', label: 'Lasso frei', icon: Lasso },
  { kind: 'corners', label: 'Lasso mit Ecken', icon: Pentagon },
];

/** Eine fertige Maske ändert nichts, bis man einen Regler bewegt. */
const quiet = (mask: Mask) =>
  mask.film === 0 && mask.print === 0 && mask.warm === 0 && mask.tint === 0
    ? 'Die Maske wirkt, sobald du einen der Regler bewegst.'
    : '';

const hint = (mask: Mask): string => {
  const { shape } = mask;
  if (shape.kind === 'brush') {
    return shape.strokes.length === 0
      ? 'Male im Foto die Stelle an, die anders belichtet werden soll.'
      : quiet(mask);
  }
  if (shape.kind === 'ellipse') return `Ziehe die Mitte, die Seiten und den oberen Punkt im Foto. ${quiet(mask)}`.trim();
  if (shape.closed) return quiet(mask);
  return shape.corners
    ? 'Tippe die Eckpunkte an. Ein Tipp auf den ersten Punkt schließt die Form.'
    : 'Zieh im Foto eine Linie um die Stelle. Beim Loslassen schließt sich die Form.';
};

/** Masken: wo der Film oder der Abzug anders belichtet wird. */
export function MaskPanel(props: Props) {
  const { masks, selected, brush } = props;
  const mask = masks.find((m) => m.id === selected);

  const effects = mask && (
    <>
      <Slider
        label="Belichtung Film"
        unit="EV"
        min={-FILM_RANGE}
        max={FILM_RANGE}
        step={0.1}
        value={mask.film}
        standard={0}
        onChange={(film) => props.onChange(mask.id, { film })}
        help={HELP.maskFilm}
      />
      <Slider
        label="Belichtung Abzug"
        unit="EV"
        min={-PRINT_RANGE}
        max={PRINT_RANGE}
        step={0.1}
        value={mask.print}
        standard={0}
        disabled={props.printNote !== ''}
        note={props.printNote}
        onChange={(print) => props.onChange(mask.id, { print })}
        help={HELP.maskPrint}
      />
      <Slider
        label="Kühl/Warm"
        min={-FILTER_RANGE}
        max={FILTER_RANGE}
        step={1}
        value={mask.warm}
        standard={0}
        disabled={props.printNote !== '' || props.filterNote !== ''}
        note={props.printNote === '' ? props.filterNote : ''}
        onChange={(warm) => props.onChange(mask.id, { warm })}
        help={HELP.maskWarm}
      />
      <Slider
        label="Grün/Magenta"
        min={-FILTER_RANGE}
        max={FILTER_RANGE}
        step={1}
        value={mask.tint}
        standard={0}
        disabled={props.printNote !== '' || props.filterNote !== ''}
        onChange={(tint) => props.onChange(mask.id, { tint })}
        help={HELP.maskTint}
      />
    </>
  );

  return (
    <div className="masks-panel">
      <div className="row add">
        {ADD.map(({ kind, label, icon: Icon }) => (
          <button key={kind} type="button" onClick={() => props.onAdd(kind)}>
            <Icon {...icon} />
            {label}
          </button>
        ))}
      </div>

      {masks.length === 0 ? (
        <p className="note">
          Noch keine Maske. Wähle eine Form und markiere die Stelle, die anders belichtet werden soll.
        </p>
      ) : (
        <ul className="mask-list" aria-label="Masken">
          {masks.map((item) => (
            <li key={item.id} data-selected={item.id === selected || undefined}>
              {item.id === selected ? (
                // Ein weiterer Klick auf den Namen der gewählten Maske benennt sie um.
                <input
                  className="pick name"
                  type="text"
                  aria-label="Name der Maske"
                  maxLength={40}
                  value={item.name ?? nameOf(masks, item)}
                  onChange={(event) => props.onChange(item.id, { name: event.target.value })}
                  onBlur={(event) => {
                    if (event.target.value.trim() === '') props.onChange(item.id, { name: undefined });
                  }}
                  onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
                />
              ) : (
                <button type="button" className="pick" onClick={() => props.onSelect(item.id)}>
                  {nameOf(masks, item)}
                  {!item.visible && <span className="tag">ausgeblendet</span>}
                </button>
              )}
              <button
                type="button"
                className="icon"
                aria-label={`${nameOf(masks, item)} ${item.visible ? 'ausblenden' : 'einblenden'}`}
                aria-pressed={!item.visible}
                onClick={() => props.onChange(item.id, { visible: !item.visible })}
              >
                {item.visible ? <Eye {...icon} /> : <EyeOff {...icon} />}
              </button>
              <button
                type="button"
                className="icon"
                aria-label={`${nameOf(masks, item)} löschen`}
                onClick={() => props.onDelete(item.id)}
              >
                <Trash2 {...icon} />
              </button>
            </li>
          ))}
        </ul>
      )}

      {mask && (
        <div className="mask-controls">
          {hint(mask) && <p className="note">{hint(mask)}</p>}

          {mask.shape.kind === 'brush' && (
            <>
              <Slider
                label="Größe"
                min={1}
                max={100}
                step={1}
                value={brush.size}
                standard={35}
                onChange={(size) => props.onBrush({ size })}
                help={HELP.brushSize}
              />
              <Slider
                label="Deckkraft"
                unit="%"
                min={5}
                max={100}
                step={1}
                value={Math.round(brush.opacity * 100)}
                standard={100}
                onChange={(value) => props.onBrush({ opacity: value / 100 })}
                help={HELP.brushOpacity}
              />
              <div className="row">
                <button
                  type="button"
                  aria-pressed={brush.erase}
                  onClick={() => props.onBrush({ erase: !brush.erase })}
                >
                  Radierer
                </button>
                <button
                  type="button"
                  disabled={mask.shape.strokes.length === 0}
                  onClick={() => props.onUndoStroke(mask.id)}
                >
                  <Undo2 {...icon} />
                  Strich zurück
                </button>
              </div>
            </>
          )}

          <Slider
            label="Weiche Kante"
            unit="%"
            min={0}
            max={100}
            step={1}
            value={Math.round(mask.feather * 100)}
            standard={Math.round({ brush: 0.35, ellipse: 0.45, lasso: 0.12 }[mask.shape.kind] * 100)}
            onChange={(value) => props.onChange(mask.id, { feather: value / 100 })}
            help={HELP.maskFeather}
          />

          {effects}

          <div className="row">
            <button
              type="button"
              aria-pressed={mask.invert}
              onClick={() => props.onChange(mask.id, { invert: !mask.invert })}
            >
              Umkehren
            </button>
            <button type="button" aria-pressed={props.tint} onClick={() => props.onTint(!props.tint)}>
              Maske einfärben
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
