import { autoExposureEv } from '../film/autoExposure.ts';
import { findHighlights, type Highlights } from '../film/highlights.ts';
import { decodeRaw } from './decode.ts';
import { readCorrections, rotateVignette, type Vignette } from './dng.ts';
import { rejectNonRaw } from './sniff.ts';
import type { DecodeQuality, DecodeTimings, LinearImage, RawInfo } from './types.ts';

export interface DecodeRequest {
  file: File;
  quality: DecodeQuality;
}

export interface DecodeResult {
  info: RawInfo;
  image: LinearImage;
  timings: DecodeTimings;
  /** Randaufhellung aus dem DNG, schon wie das Bild gedreht. */
  vignette: Vignette | null;
  /** Vorgeschriebene Korrekturen der Datei, die nicht angewandt werden. */
  skipped: string[];
  autoExposureEv: number;
  highlights: Highlights;
}

export type DecodeMessage =
  | { type: 'thumbnail'; jpeg: Uint8Array<ArrayBuffer>; flip: number }
  | { type: 'demosaic' }
  | ({ type: 'done' } & DecodeResult)
  | { type: 'error'; message: string };

self.onmessage = async (event: MessageEvent<DecodeRequest>) => {
  const { file, quality } = event.data;
  const send = (message: DecodeMessage, transfer: Transferable[] = []) =>
    self.postMessage(message, { transfer });

  try {
    const bytes = await file.arrayBuffer();
    const rejection = rejectNonRaw(new Uint8Array(bytes, 0, Math.min(16, bytes.byteLength)));
    if (rejection) return send({ type: 'error', message: rejection });

    const result = await decodeRaw(bytes, quality, {
      onThumbnail: (jpeg, flip) => send({ type: 'thumbnail', jpeg, flip }, [jpeg.buffer]),
      onDemosaic: () => send({ type: 'demosaic' }),
    });
    const corrections = readCorrections(bytes);
    const vignette =
      corrections.vignette && rotateVignette(corrections.vignette, result.info.flip);
    const highlights = findHighlights(result.image, vignette);
    send(
      {
        type: 'done',
        highlights,
        ...result,
        vignette,
        skipped: corrections.skipped,
        autoExposureEv: autoExposureEv(result.image, vignette),
      },
      [result.image.data.buffer, highlights.samples.buffer],
    );
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    send({
      type: 'error',
      message: `Die Datei ließ sich nicht entwickeln (${detail}). Prüf, ob es eine unbeschädigte RAW-Datei ist.`,
    });
  }
};
