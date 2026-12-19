import type { Focus, FocusKind } from '../film/focus.ts';
import { HELP } from './help.tsx';
import { Slider } from './Slider.tsx';

interface Props {
  focus: Focus;
  onChange: (change: Partial<Focus>) => void;
  onKind: (kind: FocusKind) => void;
  onReset: (() => void) | null;
}

/** Fokus: was scharf bleibt, wie stark der Rest verschwimmt und was innen nachgeschärft wird. */
export function FocusPanel({ focus, onChange, onKind, onReset }: Props) {
  return (
    <div className="focus-panel">
      <div className="row">
        <button type="button" aria-pressed={focus.kind === 'radial'} onClick={() => onKind('radial')}>
          Radial
        </button>
        <button type="button" aria-pressed={focus.kind === 'linear'} onClick={() => onKind('linear')}>
          Linear
        </button>
      </div>
      <p className="note">
        Ziehe im Foto die Mitte und die Ränder des scharfen Bereichs. Der obere Punkt dreht ihn.
      </p>
      <Slider
        label="Unschärfe"
        min={0}
        max={100}
        step={1}
        value={focus.blur}
        standard={0}
        onChange={(blur) => onChange({ blur })}
        help={HELP.focusBlur}
      />
      <Slider
        label="Übergang"
        min={0}
        max={100}
        step={1}
        value={focus.transition}
        standard={50}
        onChange={(transition) => onChange({ transition })}
        help={HELP.focusTransition}
      />
      <Slider
        label="Nachschärfen"
        min={0}
        max={100}
        step={1}
        value={focus.sharpen}
        standard={0}
        onChange={(sharpen) => onChange({ sharpen })}
        help={HELP.focusSharpen}
      />
      <button type="button" disabled={!onReset} onClick={() => onReset?.()}>
        Fokus zurücksetzen
      </button>
    </div>
  );
}
