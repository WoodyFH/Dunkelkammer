import { describe, expect, it } from 'vitest';
import { adjustOf, adjustPixel, detailOf, NO_EDIT, type Edit } from '../../src/film/adjust.ts';

const run = (edit: Partial<Edit>, rgb: [number, number, number]) =>
  adjustPixel(adjustOf({ ...NO_EDIT, ...edit }), rgb);
const luma = ([r, g, b]: number[]) => 0.2627 * r! + 0.678 * g! + 0.0593 * b!;

describe('Licht und Farbe', () => {
  it('lässt bei null alles bitgleich', () => {
    expect(run({}, [0.123, 0.456, 0.789])).toEqual([0.123, 0.456, 0.789]);
    expect(adjustOf(NO_EDIT).active).toBe(false);
  });

  it('Wärme macht Rot stärker und Blau schwächer, Helligkeit bleibt', () => {
    const warm = run({ temperature: 60 }, [0.2, 0.2, 0.2]);
    expect(warm[0]).toBeGreaterThan(warm[2]!);
    expect(luma(warm)).toBeCloseTo(0.2, 3);
    const cool = run({ temperature: -60 }, [0.2, 0.2, 0.2]);
    expect(cool[2]).toBeGreaterThan(cool[0]!);
  });

  it('Tönung geht ins Magenta oder ins Grüne', () => {
    expect(run({ tint: 60 }, [0.2, 0.2, 0.2])[1]).toBeLessThan(0.2);
    expect(run({ tint: -60 }, [0.2, 0.2, 0.2])[1]).toBeGreaterThan(0.2);
  });

  it('Sättigung ganz links ergibt Grau, Dynamik schont satte Farben', () => {
    const gray = run({ saturation: -100 }, [0.4, 0.2, 0.1]);
    expect(Math.max(...gray) - Math.min(...gray)).toBeLessThan(1e-6);
    const pale: [number, number, number] = [0.22, 0.2, 0.2];
    const rich: [number, number, number] = [0.5, 0.1, 0.05];
    const gain = (rgb: [number, number, number]) => {
      const out = run({ vibrance: 100 }, rgb);
      return Math.hypot(...out.map((v) => v - luma(out))) / Math.hypot(...rgb.map((v) => v - luma(rgb)));
    };
    expect(gain(pale)).toBeGreaterThan(gain(rich));
  });

  it('Lichter und Tiefen wirken nur in ihrem Bereich', () => {
    const level = (edit: Partial<Edit>, v: number) => luma(run(edit, [v, v, v]));
    expect(level({ highlights: -100 }, 1.5)).toBeLessThan(1.4);
    expect(Math.abs(level({ highlights: -100 }, 0.02) - 0.02)).toBeLessThan(0.002);
    expect(level({ shadows: 100 }, 0.02)).toBeGreaterThan(0.03);
    expect(Math.abs(level({ shadows: 100 }, 1.5) - 1.5)).toBeLessThan(0.05);
    // Mittelgrau bleibt bei Kontrast stehen.
    expect(level({ contrast: 80 }, 0.184)).toBeCloseTo(0.184, 4);
  });

  it('bleibt bei jeder Einstellung monoton und endlich', () => {
    const edits: Partial<Edit>[] = [
      { contrast: 100, highlights: 100, shadows: -100 },
      { whites: -100, blacks: 100, temperature: 100 },
      { contrast: -100, shadows: 100, saturation: 100, vibrance: -100 },
    ];
    for (const edit of edits) {
      let before = -1;
      for (let ev = -8; ev <= 4; ev += 0.25) {
        const v = 0.184 * 2 ** ev;
        const out = luma(run(edit, [v, v, v]));
        expect(Number.isFinite(out)).toBe(true);
        expect(out).toBeGreaterThanOrEqual(before - 1e-9);
        before = out;
      }
    }
  });

  it('übersetzt die Details in Stärken', () => {
    expect(detailOf({ ...NO_EDIT, sharpness: 50, structure: -40, colorNoise: -5 })).toEqual({
      sharpness: 0.5,
      structure: -0.4,
      colorNoise: 0,
    });
  });
});
