// Entwickelt alle Dateien aus testdata/ mit unserem Decoder und legt die
// linearen 16-Bit-Werte für den Vergleich mit rawpy ab.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { decodeRaw } from '../src/raw/decode.ts';

const out = new URL('./out/decode/', import.meta.url);
mkdirSync(out, { recursive: true });

const quality = process.argv[2] ?? 'full';
for (const name of readdirSync(new URL('../testdata/', import.meta.url))) {
  const bytes = readFileSync(new URL(`../testdata/${name}`, import.meta.url));
  const { info, image } = await decodeRaw(new Uint8Array(bytes).buffer, quality);
  writeFileSync(new URL(`${name}.${quality}.u16`, out), new Uint8Array(image.data.buffer));
  writeFileSync(
    new URL(`${name}.${quality}.json`, out),
    JSON.stringify({ name, quality, width: image.width, height: image.height, cfa: info.cfa }),
  );
  console.log(`${name} (${quality}): ${image.width} x ${image.height}`);
}
