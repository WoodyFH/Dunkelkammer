import { Aperture, Contrast, CircleDot, Crop, Focus, Frame, Layers, Palette, RotateCcw, RotateCw, Sun, Undo2 } from 'lucide-react';
import { useId, useState, type ComponentProps } from 'react';
import type { Edit } from '../film/adjust.ts';
import { ASPECTS, NO_GEOMETRY, type Aspect, type Geometry } from '../film/geometry.ts';
import { TARGETS } from '../film/meter.ts';
import { HELP, useHelp } from './help.tsx';
import { FocusPanel } from './FocusPanel.tsx';
import { LensPanel } from './LensPanel.tsx';
import { MaskPanel } from './MaskPanel.tsx';
import { Section } from './Section.tsx';
import { Slider } from './Slider.tsx';

export type Tool = 'crop' | 'align' | 'meter' | 'masks' | 'focus' | null;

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
  edit: Edit;
  onEdit: (change: Partial<Edit>) => void;
  /** Zahl der Fotos in der Rolle. */
  count: number;
  onApplyAll: () => void;
  maskPanel: ComponentProps<typeof MaskPanel>;
  focusPanel: ComponentProps<typeof FocusPanel>;
  lensPanel: ComponentProps<typeof LensPanel>;
}

/** Ein Regler von −100 bis 100, null ändert nichts. */
function EditSlider(props: {
  label: string;
  field: keyof Edit;
  edit: Edit;
  onEdit: (change: Partial<Edit>) => void;
  help: string;
  /** Nur nach rechts, etwa bei der Schärfe. */
  positive?: boolean;
}) {
  const { label, field, edit, onEdit, help, positive } = props;
  return (
    <Slider
      label={label}
      min={positive ? 0 : -100}
      max={100}
      step={1}
      value={edit[field]}
      standard={0}
      onChange={(value) => onEdit({ [field]: value })}
      help={help}
    />
  );
}

type Group = 'light' | 'color' | 'detail' | 'lens';

const icon = { 'aria-hidden': true, size: 16, strokeWidth: 1.5 } as const;

/** Bearbeiten: was mit dem Foto vor dem Film geschieht. */
export function EditPanel(props: Props) {
  const { geometry, onGeometry, tool, onTool } = props;
  const id = useId();
  const aspect = useHelp('Seitenverhältnis', HELP.aspect);
  const [group, setGroup] = useState<Group | null>(null);
  const toggle = (next: Group) => setGroup(group === next ? null : next);
  const field = (label: string, key: keyof Edit, help: string, positive = false) => (
    <EditSlider label={label} field={key} edit={props.edit} onEdit={props.onEdit} help={help} positive={positive} />
  );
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

      <Section
        open={meter}
        onToggle={() => onTool(meter ? null : 'meter')}
        icon={<Sun {...icon} />}
        label="Belichtungsmesser"
      >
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
      </Section>

      <Section
        open={group === 'light'}
        onToggle={() => toggle('light')}
        icon={<Contrast {...icon} />}
        label="Licht"
      >
        {field('Kontrast', 'contrast', HELP.contrast)}
        {field('Lichter', 'highlights', HELP.highlights)}
        {field('Tiefen', 'shadows', HELP.shadows)}
        {field('Weiß', 'whites', HELP.whites)}
        {field('Schwarz', 'blacks', HELP.blacks)}
      </Section>

      <Section
        open={group === 'color'}
        onToggle={() => toggle('color')}
        icon={<Palette {...icon} />}
        label="Farbe"
      >
        {field('Temperatur', 'temperature', HELP.temperature)}
        {field('Tönung', 'tint', HELP.tone)}
        {field('Sättigung', 'saturation', HELP.colorSaturation)}
        {field('Dynamik', 'vibrance', HELP.vibrance)}
      </Section>

      <Section
        open={group === 'detail'}
        onToggle={() => toggle('detail')}
        icon={<Focus {...icon} />}
        label="Details"
      >
        {field('Schärfe', 'sharpness', HELP.sharpness, true)}
        {field('Struktur', 'structure', HELP.structure)}
        {field('Farbrauschen', 'colorNoise', HELP.colorNoise, true)}
      </Section>

      <Section
        open={group === 'lens'}
        onToggle={() => toggle('lens')}
        icon={<CircleDot {...icon} />}
        label="Filter vor dem Objektiv"
      >
        <LensPanel {...props.lensPanel} />
      </Section>

      <Section
        open={tool === 'focus'}
        onToggle={() => onTool(tool === 'focus' ? null : 'focus')}
        icon={<Aperture {...icon} />}
        label={tool === 'focus' ? 'Fokus fertig' : 'Fokus'}
      >
        <FocusPanel {...props.focusPanel} />
      </Section>

      <Section
        open={tool === 'masks'}
        onToggle={() => onTool(tool === 'masks' ? null : 'masks')}
        icon={<Layers {...icon} />}
        label={tool === 'masks' ? 'Masken fertig' : 'Masken'}
      >
        <MaskPanel {...props.maskPanel} />
      </Section>

      <Section
        open={crop}
        onToggle={() => onTool(crop ? null : 'crop')}
        icon={<Crop {...icon} />}
        label={crop ? 'Zuschnitt fertig' : 'Zuschneiden'}
      >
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

      </Section>

      <Section
        open={align}
        onToggle={() => {
          props.onCorners(false);
          onTool(align ? null : 'align');
        }}
        icon={<Frame {...icon} />}
        label={align ? 'Ausrichten fertig' : 'Drehen und Perspektive'}
      >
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
      </Section>

      {props.count > 1 && (
        <button type="button" onClick={props.onApplyAll}>
          Licht, Farbe und Details auf alle Fotos übertragen
        </button>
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
