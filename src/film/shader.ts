/**
 * WGSL-Fassung von model.ts. Alle Tabellen liegen in einem Speicherpuffer aus
 * vec4, die Versätze werden beim Bauen eingesetzt.
 */
export interface TableLayout {
  lutSize: number;
  curveSize: number;
  wavelengths: number;
  tc: number;
  curvesNormalized: number;
  curvesBefore: number;
  printCurves: number;
  filmSpectral: number;
  paperLight: number;
  paperSpectral: number;
  scanLight: number;
  maxChroma: number;
  total: number;
}

export function tableLayout(
  lutSize: number,
  lightnessCount: number,
  hueCount: number,
): TableLayout {
  const curveSize = 256;
  const wavelengths = 81;
  let next = 0;
  const take = (count: number) => {
    const at = next;
    next += count;
    return at;
  };
  return {
    lutSize,
    curveSize,
    wavelengths,
    tc: take(lutSize * lutSize),
    curvesNormalized: take(curveSize),
    curvesBefore: take(curveSize),
    printCurves: take(curveSize),
    filmSpectral: take(wavelengths),
    paperLight: take(wavelengths),
    paperSpectral: take(wavelengths),
    scanLight: take(wavelengths),
    maxChroma: take(Math.ceil((lightnessCount * hueCount) / 4)),
    total: next,
  };
}

/** Kantenlänge der Kacheln, in denen das Bild gerechnet wird. */
export const TILE = 512;

export function filmShader(layout: TableLayout): string {
  const constants = Object.entries(layout)
    .map(([name, value]) => `const ${name.toUpperCase()}: u32 = ${value}u;`)
    .join('\n');

  return /* wgsl */ `
${constants}

struct Params {
  inputToXyz: mat3x3f,
  couplers: mat3x3f,
  xyzToRgb: mat3x3f,
  outputRgbToXyz: mat3x3f,
  outputXyzToRgb: mat3x3f,
  cone: mat3x3f,
  coneInverse: mat3x3f,
  // Belichtungsfaktor, Anfang und Ende der Filmachse, 1 bei Diafilm
  film: vec4f,
  // Abzugsfaktor, Anfang und Ende der Papierachse
  print: vec4f,
  densityMax: vec4f,
  // F_L, N_bb, Exponent c·z, Buntheitsbasis
  cam: vec4f,
  // Anpassung je Zapfenkanal, achromatisches Weiß
  adaptation: vec4f,
  // Kleinste und größte Helligkeit, Stützstellen, Zahl der Farbtöne
  lightness: vec4f,
  // Schwelle, Grenze, Potenz, J' des Weißpunkts
  knee: vec4f,
  lightnessKnee: vec4f,
}

@group(0) @binding(0) var<uniform> p: Params;
@group(0) @binding(1) var<storage, read> t: array<vec4f>;

const LOG10_2: f32 = 0.30102999566;
const LOG2_10: f32 = 3.32192809489;

fn log10Safe(v: vec3f) -> vec3f {
  return log2(max(v, vec3f(0.0)) + 1e-10) * LOG10_2;
}

// Mitchell-Netravali mit B = C = 1/3.
fn mitchell(value: f32) -> f32 {
  let x = abs(value);
  if (x < 1.0) {
    return ((7.0 * x - 12.0) * x * x + 16.0 / 3.0) / 6.0;
  }
  if (x < 2.0) {
    return (((-7.0 / 3.0 * x + 12.0) * x - 20.0) * x + 32.0 / 3.0) / 6.0;
  }
  return 0.0;
}

fn reflectIndex(i: i32) -> u32 {
  let n = i32(LUTSIZE);
  if (i < 0) { return u32(-i); }
  if (i >= n) { return u32(2 * (n - 1) - i); }
  return u32(i);
}

fn lookupTc(tc: vec2f) -> vec3f {
  let n = i32(LUTSIZE);
  let x = clamp(tc * f32(n - 1), vec2f(0.0), vec2f(f32(n - 1)));
  let base = min(vec2i(floor(x)), vec2i(n - 2));
  let f = x - vec2f(base);
  var sum = 0.0;
  var out = vec3f(0.0);
  for (var i = 0; i < 4; i++) {
    let wx = mitchell(f.x + f32(1 - i));
    let row = reflectIndex(base.x - 1 + i) * LUTSIZE;
    for (var j = 0; j < 4; j++) {
      let weight = wx * mitchell(f.y + f32(1 - j));
      sum += weight;
      out += weight * t[TC + row + reflectIndex(base.y - 1 + j)].rgb;
    }
  }
  return out / sum;
}

fn filmRaw(rgb: vec3f) -> vec3f {
  let xyz = p.inputToXyz * rgb;
  let total = xyz.x + xyz.y + xyz.z;
  let xy = xyz.xy / max(total, 1e-10);
  let ty = clamp(xy.y / max(1.0 - xy.x, 1e-10), 0.0, 1.0);
  let tx = clamp((1.0 - xy.x) * (1.0 - xy.x), 0.0, 1.0);
  return lookupTc(vec2f(tx, ty)) * total;
}

// Lineare Interpolation auf der gleichmäßigen Achse, Ränder gehalten.
fn curve(table: u32, value: vec3f, lo: f32, hi: f32) -> vec3f {
  let last = f32(CURVESIZE - 1u);
  let position = clamp((value - lo) / (hi - lo) * last, vec3f(0.0), vec3f(last));
  let i = min(vec3u(position), vec3u(CURVESIZE - 2u));
  let f = position - vec3f(i);
  let a = vec3f(t[table + i.x].r, t[table + i.y].g, t[table + i.z].b);
  let b = vec3f(t[table + i.x + 1u].r, t[table + i.y + 1u].g, t[table + i.z + 1u].b);
  return mix(a, b, f);
}

fn developFilm(logE: vec3f) -> vec3f {
  let density = curve(CURVESNORMALIZED, logE, p.film.y, p.film.z);
  let silver = select(density, p.densityMax.rgb - density, p.film.w > 0.5);
  // Zeilenvektor mal Matrix: Summe über die abgebenden Schichten.
  let corrected = logE - silver * p.couplers;
  return curve(CURVESBEFORE, corrected, p.film.y, p.film.z);
}

// Licht durch ein Farbmaterial, gewichtet mit drei Spektren.
fn throughDyes(density: vec3f, spectral: u32, weights: u32) -> vec3f {
  var out = vec3f(0.0);
  for (var l = 0u; l < WAVELENGTHS; l++) {
    let dye = t[spectral + l];
    let transmitted = exp2(-(dot(density, dye.rgb) + dye.a) * LOG2_10);
    out += transmitted * t[weights + l].rgb;
  }
  return out;
}

fn compressCone(v: vec3f) -> vec3f {
  let q = pow(max(p.cam.x * abs(v) / 100.0, vec3f(1e-12)), vec3f(0.42));
  return 400.0 * sign(v) * q / (27.13 + q) + 0.1;
}

fn expandCone(v: vec3f) -> vec3f {
  let x = v - 0.1;
  let m = abs(x);
  let base = max(27.13 * m / (400.0 - m), vec3f(1e-12));
  return sign(x) * (100.0 / p.cam.x) * pow(base, vec3f(1.0 / 0.42));
}

fn xyzToUcs(xyz: vec3f) -> vec3f {
  let rgb = compressCone((p.cone * (xyz * 100.0)) * p.adaptation.rgb);
  let a = rgb.r - 12.0 * rgb.g / 11.0 + rgb.b / 11.0;
  let b = (rgb.r + rgb.g - 2.0 * rgb.b) / 9.0;
  let radius = length(vec2f(a, b));
  var hue = 0.0;
  if (radius > 1e-9) { hue = atan2(b, a); }
  let achromatic = (2.0 * rgb.r + rgb.g + rgb.b / 20.0 - 0.305) * p.cam.y;
  let j = 100.0 * sign(achromatic) * pow(max(abs(achromatic / p.adaptation.a), 1e-12), p.cam.z);
  let eccentricity = 0.25 * (cos(hue + 2.0) + 3.8);
  let s = (50000.0 / 13.0) * p.cam.y * eccentricity * radius
    / (rgb.r + rgb.g + 21.0 * rgb.b / 20.0);
  let chroma = sign(s) * pow(max(abs(s), 1e-12), 0.9) * sqrt(abs(j) / 100.0) * p.cam.w;
  let colorfulness = chroma * pow(p.cam.x, 0.25);
  let jp = 1.7 * j / (1.0 + 0.007 * j);
  let mp = log(1.0 + 0.0228 * colorfulness) / 0.0228;
  return vec3f(jp, mp * cos(hue), mp * sin(hue));
}

fn ucsToXyz(jp: f32, chromaPrime: f32, hue: f32) -> vec3f {
  let colorfulness = (exp(0.0228 * chromaPrime) - 1.0) / 0.0228;
  let j = jp / (1.7 - 0.007 * jp);
  let chroma = colorfulness / pow(p.cam.x, 0.25);
  let jScale = sqrt(max(j, 1e-12) / 100.0);
  let s = pow(max(chroma / (jScale * p.cam.w), 0.0), 1.0 / 0.9);
  let eccentricity = 0.25 * (cos(hue + 2.0) + 3.8);
  let achromatic = p.adaptation.a * sign(j) * pow(max(abs(j / 100.0), 1e-12), 1.0 / p.cam.z);
  let p2 = achromatic / p.cam.y + 0.305;
  let p3 = 21.0 / 20.0;

  var a = 0.0;
  var b = 0.0;
  if (s > 1e-9) {
    let p1 = (50000.0 / 13.0) * p.cam.y * eccentricity / s;
    let sn = sin(hue);
    let cs = cos(hue);
    let n = p2 * (2.0 + p3) * (460.0 / 1403.0);
    if (abs(sn) >= abs(cs)) {
      b = n / (p1 / sn + (2.0 + p3) * (220.0 / 1403.0) * (cs / sn) - 27.0 / 1403.0
        + p3 * (6300.0 / 1403.0));
      a = b * cs / sn;
    } else {
      a = n / (p1 / cs + (2.0 + p3) * (220.0 / 1403.0)
        - (27.0 / 1403.0 - p3 * (6300.0 / 1403.0)) * (sn / cs));
      b = a * sn / cs;
    }
  }
  let rgb = vec3f(
    460.0 * p2 + 451.0 * a + 288.0 * b,
    460.0 * p2 - 891.0 * a - 261.0 * b,
    460.0 * p2 - 220.0 * a - 6300.0 * b,
  ) / 1403.0;
  return (p.coneInverse * (expandCone(rgb) / p.adaptation.rgb)) / 100.0;
}

fn reinhard(d: f32, k: vec3f) -> f32 {
  if (d <= k.x) { return d; }
  let scale = k.y - k.x;
  let x = (d - k.x) / scale;
  return k.x + scale * x / pow(1.0 + pow(x, k.z), 1.0 / k.z);
}

fn chromaAt(row: u32, column: u32) -> f32 {
  let i = row * u32(p.lightness.w) + column;
  return t[MAXCHROMA + i / 4u][i % 4u];
}

fn maxChroma(lightness: f32, hue: f32) -> f32 {
  let lo = p.lightness.x;
  let hi = p.lightness.y;
  let count = i32(p.lightness.z);
  let hues = i32(p.lightness.w);
  let h = (hue + 3.14159265359) / (6.28318530718 / f32(hues));
  let h0 = ((i32(floor(h)) % hues) + hues) % hues;
  let h1 = (h0 + 1) % hues;
  let hf = h - floor(h);
  let l = (clamp(lightness, lo, hi) - lo) / (hi - lo) * f32(count - 1);
  let l0 = clamp(i32(floor(l)), 0, count - 2);
  let lf = l - f32(l0);
  let below = mix(chromaAt(u32(l0), u32(h0)), chromaAt(u32(l0), u32(h1)), hf);
  let above = mix(chromaAt(u32(l0 + 1), u32(h0)), chromaAt(u32(l0 + 1), u32(h1)), hf);
  return mix(below, above, lf);
}

// Holt Farben außerhalb des Zielfarbraums herein.
fn compressGamut(rgb: vec3f) -> vec3f {
  let ucs = xyzToUcs(p.outputRgbToXyz * rgb);
  let white = p.knee.w;
  let lightness = reinhard(ucs.x / white, p.lightnessKnee.xyz) * white;
  let chroma = length(ucs.yz);
  var hue = 0.0;
  if (chroma > 1e-9) { hue = atan2(ucs.z, ucs.y); }
  let limit = max(maxChroma(lightness, hue), 1e-9);
  let next = reinhard(chroma / limit, p.knee.xyz) * limit;
  return p.outputXyzToRgb * ucsToXyz(lightness, next, hue);
}

struct Taps {
  logFilm: vec3f,
  cmyFilm: vec3f,
  logPrint: vec3f,
  cmyPrint: vec3f,
  // Lineares Licht im Ausgabefarbraum, noch ohne Kennlinie.
  linear: vec3f,
}

fn developPixel(rgb: vec3f) -> Taps {
  var out: Taps;
  out.logFilm = log10Safe(filmRaw(rgb) * p.film.x);
  out.cmyFilm = developFilm(out.logFilm);
  let printRaw = throughDyes(out.cmyFilm, FILMSPECTRAL, PAPERLIGHT);
  out.logPrint = log10Safe(printRaw * p.print.x);
  out.cmyPrint = curve(PRINTCURVES, out.logPrint, p.print.y, p.print.z);
  let xyz = throughDyes(out.cmyPrint, PAPERSPECTRAL, SCANLIGHT) + 1e-10;
  out.linear = compressGamut(p.xyzToRgb * xyz);
  return out;
}

// Ganzes Bild, kachelweise.
@group(1) @binding(0) var source: texture_2d<f32>;
@group(1) @binding(1) var developed: texture_storage_2d<rgba16float, write>;
@group(1) @binding(2) var<uniform> tile: vec4u;

@compute @workgroup_size(8, 8)
fn developImage(@builtin(global_invocation_id) id: vec3u) {
  let at = tile.xy + id.xy;
  if (any(at >= textureDimensions(source))) { return; }
  let rgb = textureLoad(source, at, 0).rgb;
  let linear = clamp(developPixel(rgb).linear, vec3f(0.0), vec3f(1.0));
  textureStore(developed, at, vec4f(linear, 1.0));
}

// Für die Tests: beliebige Eingaben, alle Zwischenergebnisse.
@group(2) @binding(0) var<storage, read> inputs: array<vec4f>;
@group(2) @binding(1) var<storage, read_write> outputs: array<vec4f>;

fn encode(c: vec3f) -> vec3f {
  return select(1.055 * pow(max(c, vec3f(0.0)), vec3f(1.0 / 2.4)) - 0.055, 12.92 * c,
    c <= vec3f(0.0031308));
}

@compute @workgroup_size(64)
fn developValues(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= arrayLength(&inputs)) { return; }
  let taps = developPixel(inputs[id.x].rgb);
  let at = id.x * 5u;
  outputs[at] = vec4f(taps.logFilm, 0.0);
  outputs[at + 1u] = vec4f(taps.cmyFilm, 0.0);
  outputs[at + 2u] = vec4f(taps.logPrint, 0.0);
  outputs[at + 3u] = vec4f(taps.cmyPrint, 0.0);
  outputs[at + 4u] = vec4f(encode(taps.linear), 0.0);
}
`;
}
