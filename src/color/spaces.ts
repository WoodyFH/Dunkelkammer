export type DisplaySpace = 'display-p3' | 'srgb';

/** Lineares Rec.2020 nach linearem Display P3 bzw. sRGB (alle D65), zeilenweise. */
export const FROM_REC2020: Record<DisplaySpace, readonly number[]> = {
  'display-p3': [
    1.343578, -0.28218, -0.061399, -0.065298, 1.075788, -0.01049, 0.002822, -0.019598, 1.016777,
  ],
  srgb: [
    1.660491, -0.587641, -0.07285, -0.12455, 1.1329, -0.008349, -0.018151, -0.100579, 1.11873,
  ],
};

/** sRGB-Kennlinie, die auch Display P3 verwendet. */
export function encodeSrgb(linear: number): number {
  return linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055;
}
