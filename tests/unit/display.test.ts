import { describe, expect, it } from 'vitest';
import { toDisplay } from '../../src/display/toDisplay.ts';
import { rejectNonRaw } from '../../src/raw/sniff.ts';

const solid = (width: number, height: number, value: number) => ({
  width,
  height,
  data: new Uint16Array(width * height * 3).fill(value),
});

describe('toDisplay', () => {
  it.each(['srgb', 'display-p3'] as const)('lässt Weiß und Schwarz neutral (%s)', (space) => {
    expect([...toDisplay(solid(1, 1, 65535), 10, space).data]).toEqual([255, 255, 255, 255]);
    expect([...toDisplay(solid(1, 1, 0), 10, space).data]).toEqual([0, 0, 0, 255]);
  });

  it('kodiert 18 Prozent Grau wie sRGB', () => {
    const [r, g, b] = toDisplay(solid(1, 1, Math.round(0.18 * 65535)), 10, 'srgb').data;
    expect([r, g, b]).toEqual([118, 118, 118]);
  });

  it('mittelt beim Verkleinern im linearen Licht', () => {
    const image = solid(2, 2, 0);
    image.data.fill(65535, 0, 6); // obere Zeile weiß
    const out = toDisplay(image, 1, 'srgb');
    expect([out.width, out.height]).toEqual([1, 1]);
    // 50 % linear entspricht 188, ein Mittel nach Gamma wäre 128.
    expect(out.data[0]).toBe(188);
  });
});

describe('rejectNonRaw', () => {
  const head = (...bytes: (number | string)[]) =>
    new Uint8Array(
      bytes.flatMap((b) => (typeof b === 'string' ? [...b].map((c) => c.charCodeAt(0)) : [b])),
    );

  it('erkennt JPEG, PNG und HEIC', () => {
    expect(rejectNonRaw(head(0xff, 0xd8, 0xff, 0xe0))).toContain('JPEG');
    expect(rejectNonRaw(head(0x89, 'PNG'))).toContain('PNG');
    expect(rejectNonRaw(head(0, 0, 0, 24, 'ftypheic'))).toContain('HEIC');
  });

  it('lässt RAF, TIFF-basierte RAWs und CR3 durch', () => {
    expect(rejectNonRaw(head('FUJIFILMCCD-RAW '))).toBeNull();
    expect(rejectNonRaw(head('II', 42, 0))).toBeNull();
    expect(rejectNonRaw(head(0, 0, 0, 24, 'ftypcrx '))).toBeNull();
  });
});
