import { LibRaw } from '@colorhythm/libraw-wasm';
import type { DecodeHooks, DecodeQuality, DecodeTimings, LinearImage, RawInfo } from './types.ts';

/** LibRaw-Nummer für lineares Rec.2020. */
const OUTPUT_REC2020 = 8;
/** LibRaw-Kennung für das 6×6-Muster von X-Trans. */
const FILTERS_XTRANS = 9;

export interface Decoded {
  info: RawInfo;
  image: LinearImage;
  timings: DecodeTimings;
}

/**
 * Dekodiert eine RAW-Datei neutral: Schwarzwert, Weißabgleich der Kamera,
 * Demosaicing und Farbmatrix. Keine Aufhellung, keine Gammakurve, kein
 * Schärfen, kein Entrauschen.
 *
 * Läuft im Web Worker und in Node (Tests).
 */
export async function decodeRaw(
  bytes: ArrayBuffer,
  quality: DecodeQuality,
  hooks: DecodeHooks = {},
): Promise<Decoded> {
  const module = await LibRaw.initialize();
  const decoder = new LibRaw();
  // Der Konstruktor initialisiert asynchron. waitUntilReady() kann davor
  // zurückkehren, deshalb wird auf den Status gewartet.
  while (decoder.status !== 'ready') await new Promise((done) => setTimeout(done, 0));

  try {
    const t0 = performance.now();
    decoder.open(bytes);
    if (hooks.onThumbnail) {
      const jpeg = readThumbnail(decoder);
      if (jpeg) hooks.onThumbnail(jpeg, decoder.getFlip());
    }
    decoder.unpack();
    const info = readInfo(decoder);
    const t1 = performance.now();
    hooks.onDemosaic?.();

    decoder.setUseCameraWb(1);
    decoder.setOutputColor(OUTPUT_REC2020);
    decoder.setOutputBps(16);
    decoder.setGamma(0, 1);
    decoder.setGamma(1, 1);
    decoder.setNoAutoBright(1);
    // LibRaw würde sonst den Weißpunkt aus dem Bildinhalt verschieben.
    decoder.setAdjustMaximumThr(0);
    decoder.setHighlight(0);
    const { demosaic, half } = demosaicFor(info.cfa, quality);
    decoder.setDemosaic(demosaic);
    decoder.setHalfSize(half ? 1 : 0);
    decoder.dcrawProcess();
    const processed = decoder.dcrawMakeMemImage();
    const t2 = performance.now();

    if (processed.bits !== 16 || processed.colors !== 3) {
      throw new Error(
        `Unerwartetes Ausgabeformat: ${processed.bits} Bit mit ${processed.colors} Kanälen`,
      );
    }
    const raw = processed.data as Uint8Array;
    // Kopie in einen eigenen, auf 2 Byte ausgerichteten Puffer.
    const data = new Uint16Array(raw.slice().buffer);

    return {
      info,
      image: { width: processed.width, height: processed.height, data },
      timings: {
        openMs: t1 - t0,
        demosaicMs: t2 - t1,
        wasmBytes: (module as unknown as { HEAPU8: Uint8Array }).HEAPU8.buffer.byteLength,
      },
    };
  } finally {
    decoder.dispose();
  }
}

function readThumbnail(decoder: LibRaw): Uint8Array<ArrayBuffer> | null {
  try {
    decoder.unpackThumb();
    // Der Wrapper liefert den Typ als Namen der LibRaw-Konstante.
    const thumb = decoder.dcrawMakeMemThumb() as unknown as { type_: string; data: Uint8Array };
    return thumb.type_ === 'LIBRAW_IMAGE_JPEG' ? new Uint8Array(thumb.data) : null;
  } catch {
    // Ohne Vorschaubild geht es auch.
    return null;
  }
}

/**
 * LibRaws Qualitätsnummern bedeuten je nach Sensor etwas anderes. Bei X-Trans
 * ist 0 linear, 1 VNG, 2 Markesteijn mit einem und ab 3 mit drei Durchgängen.
 */
function demosaicFor(cfa: RawInfo['cfa'], quality: DecodeQuality) {
  if (cfa === 'xtrans') {
    return { demosaic: { preview: 0, full: 2, fine: 3 }[quality], half: false };
  }
  return { demosaic: 3, half: quality === 'preview' };
}

function readInfo(decoder: LibRaw): RawInfo {
  const params = decoder.getIParams();
  const filters = decoder.getFilters() >>> 0;
  const cfa = filters === FILTERS_XTRANS ? 'xtrans' : filters > 1000 ? 'bayer' : 'other';

  const size = cfa === 'xtrans' ? 6 : 2;
  const pattern =
    cfa === 'other'
      ? []
      : Array.from({ length: size }, (_, row) =>
          Array.from(
            { length: size },
            (_, col) => String(params.cdesc)[decoder.color(row, col)] ?? '?',
          ).join(''),
        );

  const green = decoder.getCamMul(1) || 1;

  return {
    make: String(params.make),
    model: String(params.model),
    software: String(params.software),
    sensorWidth: decoder.getActiveWidth(),
    sensorHeight: decoder.getActiveHeight(),
    storedWidth: decoder.getRawWidth(),
    storedHeight: decoder.getRawHeight(),
    flip: decoder.getFlip(),
    blackLevels: [0, 1, 2, 3].map((i) => decoder.getBlackLevel(i)),
    whiteLevel: decoder.getColorMaximum(),
    cfa,
    pattern,
    whiteBalance: [0, 1, 2].map((i) => decoder.getCamMul(i) / green),
  };
}
