import type { DecodeMessage, DecodeRequest, DecodeResult } from './decoder.worker.ts';

export interface WorkerHooks {
  onThumbnail?: (jpeg: Uint8Array<ArrayBuffer>, flip: number) => void;
  onDemosaic?: () => void;
}

/**
 * Jeder Lauf bekommt einen eigenen Worker. WASM-Speicher wächst nur und gibt
 * nichts zurück, erst das Beenden des Workers macht ihn frei (iPhone).
 */
export function decodeInWorker(
  request: DecodeRequest,
  signal: AbortSignal,
  hooks: WorkerHooks = {},
): Promise<DecodeResult> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./decoder.worker.ts', import.meta.url), { type: 'module' });
    const fail = (reason: unknown) => {
      worker.terminate();
      reject(reason);
    };

    signal.addEventListener('abort', () => fail(signal.reason), { once: true });
    worker.onmessage = ({ data }: MessageEvent<DecodeMessage>) => {
      if (data.type === 'thumbnail') hooks.onThumbnail?.(data.jpeg, data.flip);
      else if (data.type === 'demosaic') hooks.onDemosaic?.();
      else if (data.type === 'error') fail(new Error(data.message));
      else {
        worker.terminate();
        resolve({ info: data.info, image: data.image, timings: data.timings });
      }
    };
    worker.onerror = (event) =>
      fail(
        new Error(
          `Der Decoder ist abgebrochen (${event.message || 'vermutlich zu wenig Speicher'}). Schließ andere Tabs und versuch es noch einmal.`,
        ),
      );
    worker.postMessage(request);
  });
}
