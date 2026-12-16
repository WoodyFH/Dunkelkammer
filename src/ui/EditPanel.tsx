import { Crop, Frame, RotateCcw, RotateCw, Sun, Undo2 } from 'lucide-react';
import { useId } from 'react';
import { ASPECTS, NO_GEOMETRY, type Aspect, type Geometry } from '../film/geometry.ts';
import { TARGETS } from '../film/meter.ts';
import { HELP, useHelp } from './help.tsx';
import { Slider } from './Slider.tsx';

export type Tool = 'crop' | 'align' | 'meter' | null;

interface Props {
  geometry: Geometry;
  /** `key` fasst rasche Änderungen desselben Reglers zu einem Schritt zusammen. */
  onGeometry: (change: Partial<Geometry>, key: string) => void;
  onUndo: (() => void) | null;
  onReset: (() => void) | null;
  tool: Tool;
  onTool: (tool: Tool) => void;
  /** Ecken frei ziehen. */
  corners: boolean;
  onCorners: (on: boolean) => void;
  film: string;
  filmOn: boolean;
  onFilmOn: (on: boolean) => void;
  exposureEv: number;
  onExposure: (ev: number) => void;
  /** Eine Stelle ist angetippt. */
  marked: boolean;
  onTarget: (lightness: number) => void;
  /** Ergebnis der letzten Messung. */
  message: string;
}

const icon = { 'aria-hidden': true, size: 16, strokeWidth: 1.5 } as const;

/** Bearbeiten: was mit dem Foto vor dem Film geschieht. */
export function EditPanel(props: Props) {
  const { geometry, onGeometry, tool, onTool } = props;
  const id = useId();
  const aspect = useHelp('Seitenverhältnis', HELP.aspect);
  const meter = tool === 'meter';
  const crop = tool === 'crop';
  const align = tool === 'align';

  return (
    <section className="edit" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="visually-hidden">
        Bearbeiten
      </h2>

      <label className="switch">
        <input
          type="checkbox"
          role="switch"
          checked={props.filmOn}
          onChange={(event) => props.onFilmOn(event.target.checked)}
        />
        <span>
          Film <span className="tag">{props.filmOn ? props.film : 'ausgeschaltet'}</span>
        </span>
      </label>

      <Slider
        label="Belichtung"
        unit="EV"
        min={-3}
        max={3}
        step={0.1}
        value={props.exposureEv}
        standard={0}
        onChange={props.onExposure}
        help={props.filmOn ? HELP.exposure : HELP.exposureOff}
      />

      <button type="button" aria-pressed={meter} onClick={() => onTool(meter ? null : 'meter')}>
        <Sun {...icon} />
        Belichtungsmesser
      </button>
      {meter && (
        <div className="meter">
          <p className="note">
            {props.marked
              ? 'Wie hell soll die markierte Stelle werden?'
              : 'Tippe im Foto auf die Stelle, die du messen willst.'}
          </p>
          <div className="row">
            {TARGETS.map((target) => (
              <button
                key={target.id}
                type="button"
                disabled={!props.marked}
                onClick={() => props.onTarget(target.lightness)}
              >
                {target.label}
              </button>
            ))}
          </div>
          <p className="note" role="status">
            {props.message}
          </p>
        </div>
      )}

      <button type="button" aria-pressed={crop} onClick={() => onTool(crop ? null : 'crop')}>
        <Crop {...icon} />
        {crop ? 'Zuschnitt fertig' : 'Zuschneiden'}
      </button>
      {crop && (
        <>
          <div className="select">
            {aspect.button}
            {aspect.text}
            <div className="row">
              <select
                aria-label="Seitenverhältnis"
                value={geometry.aspect}
                onChange={(event) =>
                  onGeometry({ aspect: event.target.value as Aspect, crop: null }, 'aspect')
                }
              >
                {ASPECTS.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => onGeometry({ portrait: !geometry.portrait, crop: null }, 'portrait')}
                disabled={geometry.aspect === 'free' || geometry.aspect === '1:1'}
              >
                Hoch/Quer
              </button>
            </div>
          </div>

          <div className="row">
            <button type="button" onClick={() => onGeometry({ turns: (geometry.turns + 3) % 4, crop: null }, 'left')}>
              <RotateCcw {...icon} />
              90° links
            </button>
            <button type="button" onClick={() => onGeometry({ turns: (geometry.turns + 1) % 4, crop: null }, 'right')}>
              <RotateCw {...icon} />
              90° rechts
            </button>
          </div>

        </>
      )}

      <button
        type="button"
        aria-pressed={align}
        onClick={() => {
          props.onCorners(false);
          onTool(align ? null : 'align');
        }}
      >
        <Frame {...icon} />
        {align ? 'Ausrichten fertig' : 'Drehen und Perspektive'}
      </button>
      {align && (
        <>
          <Slider
            label="Gerade drehen"
            unit="°"
            min={-45}
            max={45}
            step={0.1}
            value={geometry.angle}
            standard={0}
            onChange={(angle) => onGeometry({ angle }, 'angle')}
            help={HELP.angle}
          />
          <Slider
            label="Perspektive senkrecht"
            min={-100}
            max={100}
            step={1}
            value={geometry.vertical}
            standard={0}
            onChange={(vertical) => onGeometry({ vertical }, 'vertical')}
            help={HELP.vertical}
          />
          <Slider
            label="Perspektive waagrecht"
            min={-100}
            max={100}
            step={1}
            value={geometry.horizontal}
            standard={0}
            onChange={(horizontal) => onGeometry({ horizontal }, 'horizontal')}
            help={HELP.horizontal}
          />
          <div className="row">
            <button type="button" aria-pressed={props.corners} onClick={() => props.onCorners(!props.corners)}>
              Ecken ziehen
            </button>
            {props.corners && (
              <button type="button" onClick={() => onGeometry({ corners: NO_GEOMETRY.corners }, 'corners-reset')}>
                Ecken zurück
              </button>
            )}
          </div>
        </>
      )}

      <div className="row">
        <button type="button" disabled={!props.onUndo} onClick={() => props.onUndo?.()}>
          <Undo2 {...icon} />
          Rückgängig
        </button>
        <button type="button" disabled={!props.onReset} onClick={() => props.onReset?.()}>
          Ausschnitt zurücksetzen
        </button>
      </div>
    </section>
  );
}
