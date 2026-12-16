/**
 * Liest einen Abzug (lineares Licht, rgba16float) in Streifen zurück, kodiert
 * ihn und speichert ein JPEG. Es enthält keine Metadaten, also weder Ort noch
 * Zeit.
 */
import { encodeSrgb, type DisplaySpace } from '../color/spaces.ts';

const STRIP = 256;
const QUALITY = 0.93;
const STEPS = 65535;

let table: Float32Array | undefined;

function encodeTable(): Float32Array {
  table ??= Float32Array.from({ length: STEPS + 1 }, (_, i) => encodeSrgb(i / STEPS) * 255);
  return table;
}

/**
 * Liest eine rgba16float-Textur in Streifen zurück und liefert sie fertig
 * kodiert. So bleibt der Zwischenspeicher auch bei 16 MP klein.
 */
export async function readStrips(
  device: GPUDevice,
  texture: GPUTexture,
  space: DisplaySpace,
  strip: (image: ImageData, top: number) => void,
): Promise<void> {
  const { width, height } = texture;
  const bytesPerRow = Math.ceil((width * 8) / 256) * 256;
  const buffer = device.createBuffer({
    size: bytesPerRow * STRIP,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });
  const lut = encodeTable();
  try {
    for (let top = 0; top < height; top += STRIP) {
      const rows = Math.min(STRIP, height - top);
      const encoder = device.createCommandEncoder();
      encoder.copyTextureToBuffer(
        { texture, origin: [0, top] },
        { buffer, bytesPerRow },
        [width, rows],
      );
      device.queue.submit([encoder.finish()]);
      await buffer.mapAsync(GPUMapMode.READ);
      const linear = new Float16Array(buffer.getMappedRange());
      const image = new ImageData(width, rows, { colorSpace: space });
      const out = image.data;
      for (let y = 0; y < rows; y++) {
        let from = (y * bytesPerRow) / 2;
        let to = y * width * 4;
        // Fester Rauschanteil unter einer Stufe, gegen Streifen in Verläufen.
        let noise = ((top + y) * 2654435761) >>> 0;
        for (let x = 0; x < width; x++) {
          for (let c = 0; c < 3; c++) {
            noise = (Math.imul(noise, 1664525) + 1013904223) >>> 0;
            const v = linear[from++]!;
            const index = v <= 0 ? 0 : v >= 1 ? STEPS : Math.round(v * STEPS);
            out[to++] = lut[index]! + noise / 2 ** 32 - 0.5;
          }
          from++;
          out[to++] = 255;
        }
      }
      buffer.unmap();
      strip(image, top);
    }
  } finally {
    buffer.destroy();
  }
}

export async function exportJpeg(
  device: GPUDevice,
  texture: GPUTexture,
  space: DisplaySpace,
  onProgress?: (done: number) => void,
): Promise<Blob> {
  const canvas = new OffscreenCanvas(texture.width, texture.height);
  const context = canvas.getContext('2d', { colorSpace: space });
  if (!context) throw new Error('Der Browser kann so große Bilder nicht speichern.');
  await readStrips(device, texture, space, (image, top) => {
    context.putImageData(image, 0, top);
    onProgress?.((top + image.height) / texture.height);
  });
  return canvas.convertToBlob({ type: 'image/jpeg', quality: QUALITY });
}
