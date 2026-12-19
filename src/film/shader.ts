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
  lamp: number;
  paperSensitivity: number;
  paperSpectral: number;
  scanLight: number;
  curvesLayers: number;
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
    lamp: take(wavelengths),
    paperSensitivity: take(wavelengths),
    paperSpectral: take(wavelengths),
    scanLight: take(wavelengths),
    curvesLayers: take(curveSize * 3),
    maxChroma: take(Math.ceil((lightnessCount * hueCount) / 4)),
    total: next,
  };
}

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
  // Abzugsfaktor, Anfang und Ende der Papierachse, 1 beim Direktscan eines Dias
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
  // Gamma der Entwicklung (Push/Pull)
  push: vec4f,
  // Vorbelichtung des Papiers
  preflash: vec4f,
  // Arbeitsfarbraum zur Ausgabe, für die Ansicht ohne Film
  neutral: mat3x3f,
  // Weißabgleich, dann Kontrast, Lichter, Tiefen, Weiß, dann Schwarz,
  // Sättigung, Dynamik und ein Schalter, zuletzt Schärfe, Struktur, Farbrauschen
  gains: vec4f,
  tone: vec4f,
  tone2: vec4f,
  detail: vec4f,
  // Dichte der Druckfilter in CC (Cyan, Magenta, Gelb), dann ein Schalter, ob sie
  // sich je Pixel verschieben lassen
  printCc: vec4f,
  // Fokus: Art (0 aus, 1 radial, 2 linear), Mitte, Drehung
  focusA: vec4f,
  // Halbachsen (linear: halbe Breite), Breite des Übergangs
  focusB: vec4f,
  // Größte Unschärfe (Anteil der langen Kante), Nachschärfen
  focusC: vec4f,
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

fn smooth3(a: f32, b: f32, x: f32) -> f32 {
  let t = clamp((x - a) / (b - a), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

const LUMA = vec3f(0.2627, 0.678, 0.0593);

// Licht und Farbe des Fotos, vor dem Film. Null ändert nichts.
fn adjustPixel(input: vec3f) -> vec3f {
  if (p.tone2.w < 0.5) { return input; }
  let balanced = max(input * p.gains.rgb, vec3f(0.0));
  let y = max(dot(balanced, LUMA), 1e-6);
  let s = log2(y / 0.184);
  var t = s * (1.0 + p.tone.x);
  t += p.tone.y * 1.5 * smooth3(-0.5, 2.5, s);
  t += p.tone.z * 1.5 * (1.0 - smooth3(-3.5, 0.5, s));
  t += p.tone.w * smooth3(1.0, 3.5, s);
  t += p.tone2.x * (1.0 - smooth3(-6.0, -2.5, s));
  let toned = balanced * (0.184 * exp2(t) / y);
  let level = dot(toned, LUMA);
  let m = toned - vec3f(level);
  let chroma = min(1.0, 2.0 * length(m) / max(level, 1e-6));
  let k = max(0.0, 1.0 + p.tone2.y + p.tone2.z * (1.0 - chroma));
  return max(vec3f(level) + m * k, vec3f(0.0));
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

// Menge der Hemmstoffe je Schicht, aus der Dichte vor den Kupplern.
fn couplerCorrection(logE: vec3f) -> vec3f {
  let density = curve(CURVESNORMALIZED, logE * p.push.x, p.film.y, p.film.z);
  let silver = select(density, p.densityMax.rgb - density, p.film.w > 0.5);
  // Zeilenvektor mal Matrix: Summe über die abgebenden Schichten.
  return silver * p.couplers;
}

fn densityAfterCouplers(logE: vec3f) -> vec3f {
  return curve(CURVESBEFORE, logE * p.push.x, p.film.y, p.film.z);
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
  out.logFilm = log10Safe(filmRaw(adjustPixel(rgb)) * p.film.x);
  out.cmyFilm = densityAfterCouplers(out.logFilm - couplerCorrection(out.logFilm));
  var scanned = out.cmyFilm;
  if (p.print.w < 0.5) {
    let printRaw = throughDyes(out.cmyFilm, FILMSPECTRAL, PAPERLIGHT);
    out.logPrint = log10Safe(printRaw * p.print.x + p.preflash.rgb);
    out.cmyPrint = curve(PRINTCURVES, out.logPrint, p.print.y, p.print.z);
    scanned = out.cmyPrint;
  }
  let xyz = throughDyes(scanned, PAPERSPECTRAL, SCANLIGHT) + 1e-10;
  out.linear = compressGamut(p.xyzToRgb * xyz);
  return out;
}

// ---- Ganzes Bild in Kacheln ----------------------------------------------

struct Tile {
  // Bildpunkt (Ebene level) links oben im Puffer, also Kachel minus Rand
  origin: vec2i,
  // Breite des Puffers, seine Höhe steht in rows
  size: u32,
  level: u32,
  image: vec2u,
  core: u32,
  margin: u32,
  // Lichterschätzung: Schwelle, a, k·Max, 1/Max (k·Max = 0 schaltet ab)
  boost: vec4f,
  // Breite, Höhe, Verkleinerung, Gewicht des Ausläufers
  tail: vec4f,
  unsharp: f32,
  seed: u32,
  grain: u32,
  rows: u32,
  // Streulicht auf dem Abzug, wird zu XYZ addiert
  glare: vec4f,
  // Je Teilschicht: Körner je Pixel, höchste Dichte, Grundschleier
  grainCount: array<vec4f, 3>,
  grainMax: array<vec4f, 3>,
  densityMin: vec4f,
  grainFog: array<vec4f, 3>,
  uniformity: vec4f,
  // Ausschnitt: Ergebnispixel zu Pixel der Quelle (beides Stufe 0)
  frame: mat3x3f,
  framed: u32,
  // Bit 0: Masken ändern die Belichtung des Films, Bit 1: den Abzug
  masks: u32,
  // Diffusionsfilter: Breite und Höhe des Felds mit Rand, Verkleinerung, Rand
  diff: vec4f,
}

@group(1) @binding(0) var<uniform> tile: Tile;
@group(1) @binding(1) var<storage, read_write> bufA: array<vec4f>;
@group(1) @binding(2) var<storage, read_write> bufB: array<vec4f>;
@group(1) @binding(3) var<storage, read_write> bufD: array<vec4f>;
@group(1) @binding(4) var<storage, read_write> bufT: array<vec4f>;
@group(1) @binding(5) var source: texture_2d<f32>;
@group(1) @binding(6) var developed: texture_storage_2d<rgba16float, write>;
@group(1) @binding(7) var<storage, read> tailField: array<vec4f>;
@group(1) @binding(8) var<storage, read_write> bufE: array<vec4f>;
// Masken in Koordinaten des ungeschnittenen Bilds: Film (EV), Abzug (EV), Gelb, Magenta
@group(1) @binding(9) var maskTex: texture_2d<f32>;
// Das gestreute Licht des Diffusionsfilters über das ganze Bild, grob gerechnet
@group(1) @binding(10) var<storage, read> diffField: array<vec4f>;

fn mirrorIndex(i: i32, n: i32) -> i32 {
  let period = 2 * n;
  var k = i % period;
  if (k < 0) { k += period; }
  if (k >= n) { k = period - 1 - k; }
  return k;
}

// Bildpunkt zu einem Pufferpunkt, außerhalb des Bilds gespiegelt.
fn imagePoint(local: vec2u) -> vec2u {
  let g = tile.origin + vec2i(local);
  return vec2u(
    u32(mirrorIndex(g.x, i32(tile.image.x))),
    u32(mirrorIndex(g.y, i32(tile.image.y))),
  );
}

// Hebt die hellsten Stellen an, wo der Sensor übersteuert war (Näherung).
fn boost(raw: vec3f) -> vec3f {
  if (tile.boost.z == 0.0) { return raw; }
  let dx = max(raw - tile.boost.x, vec3f(0.0)) * tile.boost.w;
  return raw + tile.boost.z * (exp(tile.boost.y * dx) - tile.boost.y * dx - 1.0);
}

// Das Bild an einem Punkt des Ergebnisses. Mit Ausschnitt wird durch die
// Umrechnung gelesen, auch knapp außerhalb, damit Licht von dort hereinscheint.
fn picture(at: vec2i) -> vec3f {
  if (tile.framed == 0u) {
    let p = vec2i(
      mirrorIndex(at.x, i32(tile.image.x)),
      mirrorIndex(at.y, i32(tile.image.y)),
    );
    return textureLoad(source, p, tile.level).rgb;
  }
  let scale = f32(1u << tile.level);
  let q = tile.frame * vec3f((vec2f(at) + 0.5) * scale, 1.0);
  let s = q.xy / q.z / scale - 0.5;
  let base = vec2i(floor(s));
  let f = s - vec2f(base);
  let size = vec2i(textureDimensions(source, tile.level));
  let lo = vec2i(mirrorIndex(base.x, size.x), mirrorIndex(base.y, size.y));
  let hi = vec2i(mirrorIndex(base.x + 1, size.x), mirrorIndex(base.y + 1, size.y));
  let top = mix(
    textureLoad(source, lo, tile.level).rgb,
    textureLoad(source, vec2i(hi.x, lo.y), tile.level).rgb,
    f.x,
  );
  let bottom = mix(
    textureLoad(source, vec2i(lo.x, hi.y), tile.level).rgb,
    textureLoad(source, hi, tile.level).rgb,
    f.x,
  );
  return mix(top, bottom, f.y);
}

// Der Ort eines Ergebnispixels im ungeschnittenen Bild, 0 bis 1.
fn sourceUv(at: vec2i) -> vec2f {
  if (tile.framed == 0u) {
    let q = vec2f(
      f32(mirrorIndex(at.x, i32(tile.image.x))),
      f32(mirrorIndex(at.y, i32(tile.image.y))),
    );
    return (q + 0.5) / vec2f(tile.image);
  }
  let scale = f32(1u << tile.level);
  let q = tile.frame * vec3f((vec2f(at) + 0.5) * scale, 1.0);
  return q.xy / q.z / vec2f(textureDimensions(source, 0));
}

// Die Masken an einem Ergebnispixel, weich zwischen den Texturpixeln.
fn maskAt(at: vec2i) -> vec4f {
  let size = vec2f(textureDimensions(maskTex));
  let s = clamp(sourceUv(at), vec2f(0.0), vec2f(1.0)) * size - 0.5;
  let base = vec2i(floor(s));
  let f = s - floor(s);
  let last = vec2i(size) - 1;
  let lo = clamp(base, vec2i(0), last);
  let hi = clamp(base + 1, vec2i(0), last);
  let top = mix(textureLoad(maskTex, lo, 0), textureLoad(maskTex, vec2i(hi.x, lo.y), 0), f.x);
  let bottom = mix(textureLoad(maskTex, vec2i(lo.x, hi.y), 0), textureLoad(maskTex, hi, 0), f.x);
  return mix(top, bottom, f.y);
}

// Belichtungsfaktor des Films an einem Pixel, mit der Maske für die Filmbelichtung.
fn filmGain(at: vec2i) -> f32 {
  if ((tile.masks & 1u) == 0u) { return p.film.x; }
  return p.film.x * exp2(maskAt(at).x);
}

// ---- Fokus -----------------------------------------------------------------

// Wie unscharf ein Ort ist: 0 im scharfen Bereich, 1 ganz außen.
fn focusBlur(at: vec2i) -> f32 {
  if (p.focusA.x < 0.5) { return 0.0; }
  let dims = vec2f(textureDimensions(source, 0));
  let pos = (sourceUv(at) - p.focusA.yz) * dims / max(dims.x, dims.y);
  let c = cos(p.focusA.w);
  let s = sin(p.focusA.w);
  let along = pos.x * c + pos.y * s;
  let across = -pos.x * s + pos.y * c;
  if (p.focusA.x < 1.5) {
    let r = length(vec2f(along / p.focusB.x, across / p.focusB.y));
    return smooth3(1.0, 1.0 + p.focusB.z, r);
  }
  return smooth3(p.focusB.x, p.focusB.x + p.focusB.z, abs(across));
}

// Ein Ort des Quellbilds in Pixeln der Stufe 0.
fn sourcePos(at: vec2i) -> vec2f {
  let scale = f32(1u << tile.level);
  if (tile.framed == 0u) { return (vec2f(at) + 0.5) * scale; }
  let q = tile.frame * vec3f((vec2f(at) + 0.5) * scale, 1.0);
  return q.xy / q.z;
}

// Wie picture, an einem Ort zwischen den Pixeln und aus einer gröberen Stufe.
fn pictureAt(pos: vec2f, coarser: u32) -> vec3f {
  let lvl = tile.level + coarser;
  let size = vec2i(textureDimensions(source, lvl));
  let scale = f32(1u << tile.level);
  var s: vec2f;
  if (tile.framed == 0u) {
    s = pos * scale / f32(1u << lvl);
  } else {
    let q = tile.frame * vec3f(pos * scale, 1.0);
    s = q.xy / q.z / f32(1u << lvl);
  }
  let base = vec2i(floor(s));
  return textureLoad(source, vec2i(mirrorIndex(base.x, size.x), mirrorIndex(base.y, size.y)), lvl).rgb;
}

const GOLDEN: f32 = 2.39996323;
const DISC: u32 = 40u;

// Das Foto an einem Pixel, vor dem Film: mit Objektivunschärfe als Scheibe.
fn scene(at: vec2i) -> vec3f {
  var radius = 0.0;
  if (p.focusC.x > 0.0) {
    let b = focusBlur(at);
    if (b > 0.0) {
      let step = length(sourcePos(at + vec2i(1, 0)) - sourcePos(at));
      let dims = vec2f(textureDimensions(source, 0));
      radius = p.focusC.x * b * max(dims.x, dims.y) / max(step, 1e-6);
    }
  }
  if (radius < 0.6) { return adjustPixel(picture(at)); }

  // Die Abtastpunkte liegen auf einer Spirale, je Pixel gedreht, damit keine
  // Ringe stehen bleiben. Gröbere Stufen der Quelle füllen die Lücken.
  let spacing = radius * 0.28;
  let coarser = min(u32(max(floor(log2(max(spacing, 1.0))), 0.0)), textureNumLevels(source) - 1u - tile.level);
  let h = pcg4d(vec4u(bitcast<u32>(at.x), bitcast<u32>(at.y), 7u, 0u));
  let turn = f32(h.x >> 8u) / 16777216.0 * 6.28318530718;
  let center = vec2f(at) + 0.5;
  var sum = vec3f(0.0);
  for (var i = 0u; i < DISC; i++) {
    let d = radius * sqrt((f32(i) + 0.5) / f32(DISC));
    let a = f32(i) * GOLDEN + turn;
    sum += pictureAt(center + d * vec2f(cos(a), sin(a)), coarser);
  }
  return adjustPixel(sum / f32(DISC));
}

fn exposed(at: vec2i) -> vec3f {
  return boost(filmRaw(scene(at)) * filmGain(at));
}

@compute @workgroup_size(8, 8)
fn tileExpose(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= vec2u(tile.size, tile.rows))) { return; }
  bufA[id.y * tile.size + id.x] = vec4f(exposed(tile.origin + vec2i(id.xy)), 0.0);
}

// Ohne Film: nur Belichtung und Ausgabefarbraum, wie die neutrale Ansicht.
@compute @workgroup_size(8, 8)
fn tileNeutral(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= vec2u(tile.size, tile.rows))) { return; }
  let at = tile.origin + vec2i(id.xy);
  let rgb = clamp(p.neutral * (scene(at) * filmGain(at)), vec3f(0.0), vec3f(1.0));
  bufT[id.y * tile.size + id.x] = vec4f(rgb, 1.0);
  let inner = id.xy - vec2u(tile.margin);
  if (all(id.xy >= vec2u(tile.margin))
    && all(inner < vec2u(tile.size, tile.rows) - 2u * tile.margin)
    && all(at < vec2i(tile.image))) {
    textureStore(developed, at, vec4f(rgb, 1.0));
  }
}

// Farbrauschen: Die Farbe wird weichgezeichnet, die Helligkeit bleibt.
@compute @workgroup_size(8, 8)
fn tileChroma(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= vec2u(tile.size, tile.rows))) { return; }
  let i = id.y * tile.size + id.x;
  let a = bufA[i].rgb;
  let blurred = bufD[i].rgb;
  let color = mix(a - vec3f(dot(a, LUMA)), blurred - vec3f(dot(blurred, LUMA)), p.detail.z);
  bufA[i] = vec4f(max(vec3f(dot(a, LUMA)) + color, vec3f(0.0)), 0.0);
}

// Schärfe (kleiner Radius) und Struktur (großer Radius) als unscharfe Maske.
@compute @workgroup_size(8, 8)
fn tileDetail(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= vec2u(tile.size, tile.rows))) { return; }
  let i = id.y * tile.size + id.x;
  let a = bufA[i].rgb;
  // Das Nachschärfen des Fokus gilt dort, wo es scharf bleibt.
  var sharpness = p.detail.x;
  if (p.focusC.y > 0.0) {
    sharpness += p.focusC.y * (1.0 - focusBlur(tile.origin + vec2i(id.xy)));
  }
  bufA[i] = vec4f(max(a + sharpness * (a - bufD[i].rgb) + p.detail.y * (a - bufE[i].rgb), vec3f(0.0)), 0.0);
}

// Vorlauf für den Diffusionsfilter: die Belichtung über das ganze Bild und etwas
// darüber hinaus, damit auch Licht von außen streut.
@compute @workgroup_size(8, 8)
fn diffSource(@builtin(global_invocation_id) id: vec3u) {
  let size = vec2u(tile.diff.xy);
  if (any(id.xy >= size)) { return; }
  let pad = vec2i(i32(tile.diff.w));
  bufB[id.y * size.x + id.x] = vec4f(exposed(vec2i(id.xy) - pad), 0.0);
}

fn diffAt(at: vec2i) -> vec3f {
  let size = vec2i(tile.diff.xy);
  let position = (vec2f(at) + 0.5) / tile.diff.z - 0.5 + tile.diff.w;
  let base = vec2i(floor(position));
  let f = position - floor(position);
  let lo = clamp(base, vec2i(0), size - 1);
  let hi = clamp(base + 1, vec2i(0), size - 1);
  let top = mix(diffField[lo.y * size.x + lo.x].rgb, diffField[lo.y * size.x + hi.x].rgb, f.x);
  let bottom = mix(diffField[hi.y * size.x + lo.x].rgb, diffField[hi.y * size.x + hi.x].rgb, f.x);
  return mix(top, bottom, f.y);
}

// Zum Licht der Kachel kommt das weit gestreute Licht des Diffusionsfilters.
@compute @workgroup_size(8, 8)
fn tileDiffuse(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= vec2u(tile.size, tile.rows))) { return; }
  let i = id.y * tile.size + id.x;
  bufA[i] = vec4f(bufA[i].rgb + diffAt(tile.origin + vec2i(id.xy)), 0.0);
}

// Vorlauf über das ganze Bild in kleiner Auflösung, für den weiten Ausläufer
// der Kuppler.
@compute @workgroup_size(8, 8)
fn tailSource(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= tile.image)) { return; }
  let logE = log10Safe(exposed(vec2i(id.xy)));
  bufB[id.y * tile.image.x + id.x] = vec4f(couplerCorrection(logE), 0.0);
}

fn tailAt(at: vec2u) -> vec3f {
  let size = vec2i(tile.tail.xy);
  let position = (vec2f(at) + 0.5) / tile.tail.z - 0.5;
  let base = vec2i(floor(position));
  let f = position - vec2f(base);
  let lo = clamp(base, vec2i(0), size - 1);
  let hi = clamp(base + 1, vec2i(0), size - 1);
  let top = mix(tailField[lo.y * size.x + lo.x].rgb, tailField[lo.y * size.x + hi.x].rgb, f.x);
  let bottom = mix(tailField[hi.y * size.x + lo.x].rgb, tailField[hi.y * size.x + hi.x].rgb, f.x);
  return mix(top, bottom, f.y);
}

// Belichtung zu log10, dazu die Hemmstoffe vor ihrer Ausbreitung.
@compute @workgroup_size(8, 8)
fn tileDevelopLog(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= vec2u(tile.size, tile.rows))) { return; }
  let i = id.y * tile.size + id.x;
  let logE = log10Safe(bufA[i].rgb);
  bufA[i] = vec4f(logE, 0.0);
  bufB[i] = vec4f(couplerCorrection(logE), 0.0);
}

@compute @workgroup_size(8, 8)
fn tileDevelopFinal(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= vec2u(tile.size, tile.rows))) { return; }
  let i = id.y * tile.size + id.x;
  var correction = bufB[i].rgb;
  if (tile.tail.w > 0.0) {
    correction = (1.0 - tile.tail.w) * correction + tailAt(imagePoint(id.xy));
  }
  bufD[i] = vec4f(densityAfterCouplers(bufA[i].rgb - correction), 0.0);
}

// ---- Korn -----------------------------------------------------------------

fn pcg4d(seed: vec4u) -> vec4u {
  var v = seed * 1664525u + 1013904223u;
  v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
  v ^= v >> vec4u(16u);
  v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
  return v;
}

// Poisson-Ziehung, bei vielen Körnern als Normalverteilung.
fn poisson(lambda: f32, u: vec2f) -> f32 {
  if (lambda < 20.0) {
    var probability = exp(-lambda);
    var sum = probability;
    var k = 0.0;
    while (u.x > sum && k < 80.0) {
      k += 1.0;
      probability *= lambda / k;
      sum += probability;
    }
    return k;
  }
  let z = sqrt(-2.0 * log(max(u.x, 1e-7))) * cos(6.28318530718 * u.y);
  return max(floor(lambda + sqrt(lambda) * z + 0.5), 0.0);
}

// Dichte der drei Teilschichten eines Kanals bei gegebener Gesamtdichte. Beim
// Dia fallen die Kurven, dann wird mit umgekehrtem Vorzeichen gesucht.
fn layerDensities(density: f32, channel: u32) -> vec3f {
  let sign = select(1.0, -1.0, p.film.w > 0.5);
  let x = sign * density;
  var lo = 0u;
  var hi = CURVESIZE - 1u;
  while (hi - lo > 1u) {
    let mid = (lo + hi) / 2u;
    if (sign * t[CURVESNORMALIZED + mid][channel] <= x) { lo = mid; } else { hi = mid; }
  }
  let below = sign * t[CURVESNORMALIZED + lo][channel];
  let above = sign * t[CURVESNORMALIZED + hi][channel];
  let f = select(0.0, clamp((x - below) / (above - below), 0.0, 1.0), above > below);
  var out = vec3f(0.0);
  for (var layer = 0u; layer < 3u; layer++) {
    out[layer] = mix(
      t[CURVESLAYERS + lo * 3u + layer][channel],
      t[CURVESLAYERS + hi * 3u + layer][channel],
      f,
    );
  }
  return out;
}

// Entwickelte Körner je Pixel, Farbschicht und Teilschicht. Poisson über die
// Körner und Binomial über die Entwicklung ergeben zusammen wieder Poisson.
fn grain(density: vec3f, at: vec2u) -> vec3f {
  var out = vec3f(0.0);
  // Schwarz-Weiß hat nur eine Silberschicht.
  let channels = select(3u, 1u, tile.grain == 2u);
  for (var c = 0u; c < channels; c++) {
    let layers = layerDensities(density[c], c);
    for (var layer = 0u; layer < 3u; layer++) {
      let count = tile.grainCount[layer][c];
      let top = tile.grainMax[layer][c];
      let value = layers[layer] + tile.grainFog[layer][c];
      let probability = clamp(value / top, 1e-6, 1.0 - 1e-6);
      let saturation = 1.0 - probability * tile.uniformity[c] * (1.0 - 1e-6);
      let random = pcg4d(vec4u(at, c * 3u + layer, tile.seed));
      let u = vec2f(random.xy >> vec2u(8u)) / 16777216.0;
      let developedGrains = poisson(count * probability / saturation, u);
      out[c] += developedGrains * (top / count) * saturation;
    }
  }
  if (channels == 1u) { out = vec3f(out.x); }
  return out - tile.densityMin.rgb;
}

@compute @workgroup_size(8, 8)
fn tileGrain(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= vec2u(tile.size, tile.rows))) { return; }
  let i = id.y * tile.size + id.x;
  var density = bufD[i].rgb;
  if (tile.grain != 0u) { density = grain(density, imagePoint(id.xy)); }
  bufA[i] = vec4f(density, 0.0);
}

// ---- Abzug und Scan -------------------------------------------------------

// Licht durch das Negativ auf das Papier, mit verschobenen Druckfiltern. Wie
// paperLight in setup.ts, nur mit der Dichte der Filter an diesem Pixel.
fn printThrough(density: vec3f, warm: f32, tint: f32) -> vec3f {
  let cc = vec3f(p.printCc.x, p.printCc.y - tint, p.printCc.z - warm);
  let gate = exp2(-cc * (LOG2_10 / 100.0));
  var out = vec3f(0.0);
  for (var l = 0u; l < WAVELENGTHS; l++) {
    let dye = t[FILMSPECTRAL + l];
    let transmitted = exp2(-(dot(density, dye.rgb) + dye.a) * LOG2_10);
    let lamp = t[LAMP + l];
    let light = lamp.a
      * (1.0 - (1.0 - lamp.r) * (1.0 - gate.x))
      * (1.0 - (1.0 - lamp.g) * (1.0 - gate.y))
      * (1.0 - (1.0 - lamp.b) * (1.0 - gate.z));
    out += transmitted * light * t[PAPERSENSITIVITY + l].rgb;
  }
  return out;
}

// Abzug und Scan. Ein Dia wird ohne Abzug gescannt. Die Maske an diesem Pixel
// gibt die Belichtung des Abzugs, Gelb und Magenta (Film siehe maskAt).
fn printAndScan(cmyFilm: vec3f, mask: vec4f) -> vec3f {
  var scanned = cmyFilm;
  if (p.print.w < 0.5) {
    var printRaw = throughDyes(cmyFilm, FILMSPECTRAL, PAPERLIGHT);
    if (mask.z != 0.0 || mask.w != 0.0) { printRaw = printThrough(cmyFilm, mask.z, mask.w); }
    let gain = select(p.print.x, p.print.x * exp2(mask.y), mask.y != 0.0);
    let logPrint = log10Safe(printRaw * gain + p.preflash.rgb);
    scanned = curve(PRINTCURVES, logPrint, p.print.y, p.print.z);
  }
  let xyz = throughDyes(scanned, PAPERSPECTRAL, SCANLIGHT) + 1e-10 + tile.glare.rgb;
  return compressGamut(p.xyzToRgb * xyz);
}

@compute @workgroup_size(8, 8)
fn tilePrintScan(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= vec2u(tile.size, tile.rows))) { return; }
  let i = id.y * tile.size + id.x;
  var mask = vec4f(0.0);
  if ((tile.masks & 2u) != 0u) { mask = maskAt(tile.origin + vec2i(id.xy)); }
  bufB[i] = vec4f(printAndScan(bufA[i].rgb, mask), 0.0);
}

// Unscharf maskieren (bufE ist die weiche Fassung) und die Kachel ablegen.
@compute @workgroup_size(8, 8)
fn tileFinish(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= vec2u(tile.size, tile.rows))) { return; }
  let i = id.y * tile.size + id.x;
  var rgb = bufB[i].rgb;
  if (tile.unsharp > 0.0) { rgb += tile.unsharp * (rgb - bufE[i].rgb); }
  rgb = clamp(rgb, vec3f(0.0), vec3f(1.0));
  bufT[i] = vec4f(rgb, 1.0);
  let inner = id.xy - vec2u(tile.margin);
  let at = tile.origin + vec2i(id.xy);
  if (all(id.xy >= vec2u(tile.margin))
    && all(inner < vec2u(tile.size, tile.rows) - 2u * tile.margin)
    && all(at < vec2i(tile.image))) {
    textureStore(developed, at, vec4f(rgb, 1.0));
  }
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
