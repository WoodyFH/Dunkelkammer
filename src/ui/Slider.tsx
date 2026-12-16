import { RotateCcw } from 'lucide-react';
import { useId, useState } from 'react';
import { useHelp } from './help.tsx';

interface Props {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  /** Startwert des Films, am Regler markiert. */
  standard: number;
  onChange: (value: number) => void;
  unit?: string;
  /** Zahl im Eingabefeld, falls sie vom Reglerwert abweicht. */
  show?: (value: number) => number;
  read?: (shown: number) => number;
  /** Der Wert ist geschätzt und nicht gemessen. */
  approximate?: boolean;
  note?: string;
  disabled?: boolean;
  /** Erklärung, die beim Antippen des Namens erscheint. */
  help?: string;
}

const round = (value: number) => Math.round(value * 100) / 100;

/**
 * Regler mit Zahlenfeld. Der Startwert ist markiert, Doppeltippen oder der
 * Pfeil setzen zurück.
 */
export function Slider(props: Props) {
  const { label, value, min, max, step, standard, onChange, unit, note, disabled } = props;
  const show = props.show ?? ((v: number) => v);
  const read = props.read ?? ((v: number) => v);
  const id = useId();
  const help = useHelp(label, props.help);
  // Während getippt wird, bleibt der Text stehen, auch wenn er noch keine Zahl ist.
  const [draft, setDraft] = useState<string | null>(null);
  const [lastTap, setLastTap] = useState(0);
  const changed = !disabled && Math.abs(value - standard) > 1e-9;
  const position = (standard - min) / (max - min);
  const clamp = (v: number) => Math.min(max, Math.max(min, v));

  const reset = () => {
    setDraft(null);
    onChange(standard);
  };

  return (
    <div className="slider">
      <div className="slider-head">
        {help.button}
        {props.approximate && <span className="tag">Näherung</span>}
        <button
          type="button"
          className="icon reset"
          aria-label={`${label} zurücksetzen`}
          onClick={reset}
          data-hidden={!changed}
        >
          <RotateCcw aria-hidden="true" size={16} strokeWidth={1.5} />
        </button>
        <span className="value">
          <input
            type="number"
            inputMode="decimal"
            aria-label={`${label}, Wert`}
            min={round(show(min))}
            max={round(show(max))}
            step="any"
            disabled={disabled}
            value={draft ?? String(round(show(value)))}
            onChange={(event) => {
              setDraft(event.target.value);
              const next = event.target.valueAsNumber;
              if (Number.isFinite(next)) onChange(clamp(read(next)));
            }}
            onBlur={() => setDraft(null)}
          />
          <span aria-hidden="true">{unit}</span>
        </span>
      </div>
      {help.text}
      <div className="track" style={{ ['--standard' as string]: position }}>
        <span className="marker" aria-hidden="true" />
        <input
          id={id}
          type="range"
          aria-label={label}
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          aria-valuetext={`${round(show(value))} ${unit ?? ''}`}
          onChange={(event) => {
            setDraft(null);
            onChange(event.target.valueAsNumber);
          }}
          onDoubleClick={reset}
          onPointerUp={(event) => {
            // iOS meldet auf Reglern kein dblclick.
            if (event.pointerType !== 'touch') return;
            if (event.timeStamp - lastTap < 300) reset();
            setLastTap(event.timeStamp);
          }}
        />
      </div>
      {note && <p className="note">{note}</p>}
    </div>
  );
}
