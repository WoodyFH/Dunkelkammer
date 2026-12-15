import { describe, expect, it } from 'vitest';
import { rejectNonRaw } from '../../src/raw/sniff.ts';

const head = (...bytes: (number | string)[]) =>
  new Uint8Array(
    bytes.flatMap((b) => (typeof b === 'string' ? [...b].map((c) => c.charCodeAt(0)) : [b])),
  );

describe('rejectNonRaw', () => {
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
