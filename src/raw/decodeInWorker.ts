import type { DecodeRequest, DecodeResponse } from './decoder.worker.ts';

/**
 * Jeder Lauf bekommt einen eigenen Worker. WASM-Speicher wächst nur und gibt
 * nichts zurück, erst das Beenden des Workers macht ihn frei (iPhone).
 */
export function decodeInWorker(request: DecodeRequest, signal: AbortSignal): Promise<DecodeResponse> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./decoder.worker.ts', import.meta.url), { type: 'module' });
    const finish = () => worker.terminate();

    signal.addEventListener('abort', () => {
      finish();
      reject(signal.reason);
    });
    worker.onmessage = (event: MessageEvent<DecodeResponse>) => {
      finish();
      resolve(event.data);
    };
    worker.onerror = (event) => {
      finish();
      resolve({
        ok: false,
        message: `Der Decoder ist abgebrochen (${event.message || 'vermutlich zu wenig Speicher'}). Schließ andere Tabs und versuch es noch einmal.`,
      });
    };
    worker.postMessage(request);
  });
}
