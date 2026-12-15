import { toDisplay, type DisplayImage, type DisplaySpace } from '../display/toDisplay.ts';
import { decodeRaw } from './decode.ts';
import { rejectNonRaw } from './sniff.ts';
import type { DecodeQuality, DecodeTimings, RawInfo } from './types.ts';

export interface DecodeRequest {
  file: File;
  quality: DecodeQuality;
  maxEdge: number;
  space: DisplaySpace;
}

export type DecodeResponse =
  | {
      ok: true;
      info: RawInfo;
      preview: DisplayImage;
      /** Größe des vollen linearen Bilds vor dem Verkleinern. */
      linearWidth: number;
      linearHeight: number;
      timings: DecodeTimings;
    }
  | { ok: false; message: string };

self.onmessage = async (event: MessageEvent<DecodeRequest>) => {
  const { file, quality, maxEdge, space } = event.data;
  const reply = (response: DecodeResponse, transfer: Transferable[] = []) =>
    self.postMessage(response, { transfer });

  try {
    const bytes = await file.arrayBuffer();
    const rejection = rejectNonRaw(new Uint8Array(bytes, 0, Math.min(16, bytes.byteLength)));
    if (rejection) return reply({ ok: false, message: rejection });

    const { info, image, timings } = await decodeRaw(bytes, quality);
    const preview = toDisplay(image, maxEdge, space);
    reply(
      {
        ok: true,
        info,
        preview,
        linearWidth: image.width,
        linearHeight: image.height,
        timings,
      },
      [preview.data.buffer],
    );
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    reply({
      ok: false,
      message: `Die Datei ließ sich nicht entwickeln (${detail}). Prüf, ob es eine unbeschädigte RAW-Datei ist.`,
    });
  }
};
