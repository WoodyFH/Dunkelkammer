/**
 * Die Filmrolle: mehrere Fotos mit demselben Film und denselben Einstellungen,
 * wie auf einer echten Rolle. Belichtung und Ausschnitt gehören zum einzelnen
 * Bild. Ein Foto darf auch ganz eigene Einstellungen bekommen. In voller
 * Auflösung liegt immer nur das gezeigte im Speicher.
 */
import { FILMS } from './film/films.ts';
import { NO_EDIT, type Edit } from './film/adjust.ts';
import { NO_GEOMETRY, type Geometry } from './film/geometry.ts';
import { NO_FOCUS, type Focus } from './film/focus.ts';
import { NO_LENS, type Lens } from './film/lens.ts';
import { NO_MASKS, type Mask } from './film/masks.ts';
import type { Settings } from './film/setup.ts';
import { decodeInWorker } from './raw/decodeInWorker.ts';

export interface RollLook {
  filmId: string;
  /** Geänderte Regler je Film. */
  chosen: Record<string, Partial<Settings>>;
  filmOn: boolean;
}

/** Ein Schritt, den „Rückgängig“ zurücknimmt. Ausschnitt-Schritte stehen in `history`. */
export type Step =
  | { kind: 'geometry' }
  | { kind: 'masks'; before: Mask[] }
  | { kind: 'focus'; before: Focus }
  | { kind: 'lens'; before: Lens };

export interface Photo {
  id: number;
  file: File;
  /** Kleines Bild für die Leiste. */
  thumb?: string;
  /** Ausschnitt mit den Schritten zum Zurücknehmen. */
  history: Geometry[];
  exposureEv: number;
  /** Licht, Farbe und Details dieses Bildes. */
  edit: Edit;
  /** Masken für Film und Abzug, in Koordinaten des ungeschnittenen Bilds. */
  masks: Mask[];
  /** Fokus: scharfer Bereich, Unschärfe außen, Nachschärfen innen. */
  focus: Focus;
  /** Filter vor dem Objektiv: Diffusion und Farbfilter. */
  lens: Lens;
  /** Die letzten Schritte an Ausschnitt, Masken und Fokus, der jüngste zuletzt. */
  undo: Step[];
  /** Eigene Einstellungen, sonst gelten die der Rolle. */
  own?: RollLook;
  /** Stand beim letzten Export. */
  saved?: string;
}

export const START_LOOK: RollLook = { filmId: FILMS[0]!.id, chosen: {}, filmOn: true };

export const newPhoto = (file: File, id: number): Photo => ({
  id,
  file,
  history: [NO_GEOMETRY],
  exposureEv: 0,
  edit: NO_EDIT,
  masks: NO_MASKS,
  focus: NO_FOCUS,
  lens: NO_LENS,
  undo: [],
});

/** Alles, was das exportierte Bild bestimmt. */
export const signature = (photo: Photo, look: RollLook) =>
  JSON.stringify([look, photo.history.at(-1), photo.exposureEv, photo.edit, photo.masks, photo.focus, photo.lens]);

const UNTOUCHED = JSON.stringify([START_LOOK, NO_GEOMETRY, 0, NO_EDIT, NO_MASKS, NO_FOCUS, NO_LENS]);

/** So, wie es ist, noch nicht exportiert. Vor dem Verwerfen wird dann gefragt. */
export const isUnsaved = (photo: Photo, shared: RollLook) =>
  photo.saved !== signature(photo, photo.own ?? shared);

/** Etwas ist eingestellt und noch nicht exportiert. Nur dann fragt auch das Neuladen. */
export const isEdited = (photo: Photo, shared: RollLook) =>
  isUnsaved(photo, shared) && signature(photo, photo.own ?? shared) !== UNTOUCHED;

/** Exportiert, und seither ist nichts geändert. */
export const isExported = (photo: Photo, shared: RollLook) =>
  photo.saved === signature(photo, photo.own ?? shared);

/** Ein kleines Bild aus dem eingebetteten JPEG, ohne die Datei zu entwickeln. */
export async function thumbnailOf(file: File): Promise<string | undefined> {
  const stop = new AbortController();
  let found: { jpeg: Uint8Array<ArrayBuffer>; flip: number } | undefined;
  try {
    await decodeInWorker({ file, quality: 'preview' }, stop.signal, {
      onThumbnail: (jpeg, flip) => {
        found = { jpeg, flip };
        stop.abort();
      },
      // Ohne eingebettetes Bild wird nicht weiterentwickelt.
      onDemosaic: () => stop.abort(),
    });
  } catch {
    // Abgebrochen, sobald genug da war.
  }
  if (!found) return undefined;
  const bitmap = await createImageBitmap(new Blob([found.jpeg], { type: 'image/jpeg' }));
  const sideways = (found.flip === 5 || found.flip === 6) && bitmap.width > bitmap.height;
  const scale = 160 / Math.max(bitmap.width, bitmap.height);
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);
  const canvas = new OffscreenCanvas(sideways ? height : width, sideways ? width : height);
  const context = canvas.getContext('2d')!;
  context.translate(canvas.width / 2, canvas.height / 2);
  if (sideways) context.rotate(found.flip === 5 ? -Math.PI / 2 : Math.PI / 2);
  context.drawImage(bitmap, -width / 2, -height / 2, width, height);
  bitmap.close();
  return URL.createObjectURL(await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 }));
}
