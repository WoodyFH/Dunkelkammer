/**
 * Weichzeichnen auf Speicherpuffern, je Farbkanal mit eigenem Sigma, genau wie
 * spektrafilm (utils/fast_gaussian_filter.py):
 *
 * - unter Sigma 3 ein Gaußfilter mit Radius ⌊3σ + 0,5⌋, Ränder gespiegelt
 * - ab Sigma 3 der rekursive Filter nach Young und van Vliet (2002), Ränder
 *   fortgesetzt. Er kostet bei jedem Radius gleich viel und hat längere
 *   Ausläufer als eine Gaußkurve, was neben hellen Lichtern sichtbar ist.
 */
export const RECURSIVE_FROM = 3;
const MAX_RADIUS = 9;

export interface Kernel {
  radius: number;
  /** Je Abstand 0…radius vier Werte: Gewicht für R, G, B und ungenutzt. */
  weights: Float32Array;
}

/** Gewichte für Sigma unter 3. Sigma 0 lässt den Kanal unverändert. */
export function gaussianKernel(sigmas: readonly number[]): Kernel {
  const radii = sigmas.map((s) => Math.min(MAX_RADIUS, Math.floor(3 * s + 0.5)));
  const radius = Math.max(...radii);
  const weights = new Float32Array((MAX_RADIUS + 1) * 4);
  for (let c = 0; c < 3; c++) {
    const r = radii[c]!;
    const values = Array.from({ length: r + 1 }, (_, i) =>
      r === 0 ? 1 : Math.exp(-0.5 * (i / sigmas[c]!) ** 2),
    );
    const sum = values[0]! + 2 * values.slice(1).reduce((a, b) => a + b, 0);
    values.forEach((v, i) => (weights[i * 4 + c] = v / sum));
  }
  return { radius, weights };
}

/** Koeffizienten B, B1, B2, B3 des rekursiven Filters für ein Sigma ab 0,5. */
export function recursiveCoefficients(sigma: number): [number, number, number, number] {
  const q =
    sigma >= 2.5 ? 0.98711 * sigma - 0.9633 : 3.97156 - 4.14554 * Math.sqrt(1 - 0.26891 * sigma);
  const q2 = q * q;
  const q3 = q2 * q;
  const b0 = 1.57825 + 2.44413 * q + 1.4281 * q2 + 0.422205 * q3;
  const b1 = 2.44413 * q + 2.85619 * q2 + 1.26661 * q3;
  const b2 = -(1.4281 * q2 + 1.26661 * q3);
  const b3 = 0.422205 * q3;
  return [1 - (b1 + b2 + b3) / b0, b1 / b0, b2 / b0, b3 / b0];
}

export const BLUR_SHADER = /* wgsl */ `
struct Blur {
  size: vec2u,
  radius: i32,
  // 0 waagrecht, 1 senkrecht
  vertical: u32,
  gain: vec4f,
  keep: f32,
  weights: array<vec4f, ${MAX_RADIUS + 1}>,
}

@group(0) @binding(0) var<uniform> b: Blur;
@group(0) @binding(1) var<storage, read> source: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> result: array<vec4f>;

// Gespiegelt wie scipy mit mode='reflect'.
fn mirror(i: i32, n: i32) -> i32 {
  let period = 2 * n;
  var k = i % period;
  if (k < 0) { k += period; }
  if (k >= n) { k = period - 1 - k; }
  return k;
}

@compute @workgroup_size(8, 8)
fn blur(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= b.size)) { return; }
  let width = i32(b.size.x);
  let height = i32(b.size.y);
  let x = i32(id.x);
  let y = i32(id.y);
  var sum = source[y * width + x].rgb * b.weights[0].rgb;
  for (var k = 1; k <= b.radius; k++) {
    var low: i32;
    var high: i32;
    if (b.vertical == 0u) {
      low = y * width + mirror(x - k, width);
      high = y * width + mirror(x + k, width);
    } else {
      low = mirror(y - k, height) * width + x;
      high = mirror(y + k, height) * width + x;
    }
    sum += (source[low].rgb + source[high].rgb) * b.weights[k].rgb;
  }
  let at = y * width + x;
  var value = b.gain.rgb * sum;
  if (b.keep != 0.0) { value += b.keep * result[at].rgb; }
  result[at] = vec4f(value, 0.0);
}
`;

export const RECURSIVE_SHADER = /* wgsl */ `
struct Recursive {
  size: vec2u,
  keep: f32,
  gain: vec4f,
  // Je Kanal: B, B1, B2, B3
  b: vec4f,
  b1: vec4f,
  b2: vec4f,
  b3: vec4f,
}

@group(0) @binding(0) var<uniform> f: Recursive;
@group(0) @binding(1) var<storage, read> source: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> result: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> work: array<vec4f>;

// Eine Zeile je Aufruf: vorwärts von source nach result, dann rückwärts.
@compute @workgroup_size(64)
fn rows(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= f.size.y) { return; }
  let width = f.size.x;
  let start = id.x * width;
  var w1 = source[start].rgb;
  var w2 = w1;
  var w3 = w1;
  for (var x = 0u; x < width; x++) {
    let w = f.b.rgb * source[start + x].rgb + f.b1.rgb * w1 + f.b2.rgb * w2 + f.b3.rgb * w3;
    result[start + x] = vec4f(w, 0.0);
    w3 = w2; w2 = w1; w1 = w;
  }
  var y1 = w1;
  var y2 = w1;
  var y3 = w1;
  for (var i = 0u; i < width; i++) {
    let at = start + width - 1u - i;
    let y = f.b.rgb * result[at].rgb + f.b1.rgb * y1 + f.b2.rgb * y2 + f.b3.rgb * y3;
    result[at] = vec4f(y, 0.0);
    y3 = y2; y2 = y1; y1 = y;
  }
}

// Eine Spalte je Aufruf: vorwärts in work, rückwärts nach result.
@compute @workgroup_size(64)
fn columns(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= f.size.x) { return; }
  let width = f.size.x;
  let height = f.size.y;
  var w1 = work[id.x].rgb;
  var w2 = w1;
  var w3 = w1;
  for (var y = 0u; y < height; y++) {
    let at = y * width + id.x;
    let w = f.b.rgb * work[at].rgb + f.b1.rgb * w1 + f.b2.rgb * w2 + f.b3.rgb * w3;
    work[at] = vec4f(w, 0.0);
    w3 = w2; w2 = w1; w1 = w;
  }
  var y1 = w1;
  var y2 = w1;
  var y3 = w1;
  for (var i = 0u; i < height; i++) {
    let at = (height - 1u - i) * width + id.x;
    let y = f.b.rgb * work[at].rgb + f.b1.rgb * y1 + f.b2.rgb * y2 + f.b3.rgb * y3;
    var value = f.gain.rgb * y;
    if (f.keep != 0.0) { value += f.keep * result[at].rgb; }
    result[at] = vec4f(value, 0.0);
    y3 = y2; y2 = y1; y1 = y;
  }
}
`;
