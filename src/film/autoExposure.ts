/**
 * Belichtungsautomatik wie in spektrafilm (utils/autoexposure.py, mittenbetont):
 * das Bild auf 256 Pixel verkleinern, Helligkeit mit einer Gaußglocke um die
 * Mitte wichten und auf Mittelgrau (0,184) bringen. Wird einmal je Datei über
 * das ganze Bild gerechnet, nie je Kachel.
 */
import { vignetteGain, type Vignette } from '../raw/dng.ts';
import type { LinearImage } from '../raw/types.ts';

const SIZE = 256;
const SIGMA = 0.2;

export function autoExposureEv(image: LinearImage, vignette: Vignette | null = null): number {
  const { width, height, data } = image;
  const scale = Math.min(1, SIZE / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const gain = vignette && vignetteGain(vignette, width, height);
  const long = Math.max(w, h);

  let weighted = 0;
  let weights = 0;
  for (let row = 0; row < h; row++) {
    const y = Math.min(height - 1, Math.floor(((row + 0.5) * height) / h));
    const dy = (row / h - 0.5) * (h / long);
    for (let column = 0; column < w; column++) {
      const x = Math.min(width - 1, Math.floor(((column + 0.5) * width) / w));
      const dx = (column / w - 0.5) * (w / long);
      const i = (y * width + x) * 3;
      // Leuchtdichte Y in Rec.2020.
      let luminance =
        (0.2627 * data[i]! + 0.678 * data[i + 1]! + 0.0593 * data[i + 2]!) / 65535;
      if (gain) luminance *= gain(x, y);
      const weight = Math.exp(-(dx * dx + dy * dy) / (2 * SIGMA * SIGMA));
      weighted += weight * luminance;
      weights += weight;
    }
  }
  const exposure = weighted / weights / 0.184;
  return exposure > 0 ? -Math.log2(exposure) : 0;
}
