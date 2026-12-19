/**
 * Hält das lineare Bild und die Abzüge als Texturen, rechnet sie nach und zeigt
 * sie mit Zoom. Die Vorschau entsteht in verkleinerter Auflösung sofort, die
 * volle Auflösung erst, wenn sie gebraucht wird. Neue Reglerwerte brechen eine
 * laufende Rechnung in voller Auflösung ab.
 */
import { multiply, type Framing } from '../film/geometry.ts';
import { easeOut, FADE_MS, reduced } from './motion.ts';
import { FROM_REC2020, type DisplaySpace } from '../color/spaces.ts';
import { FilmEngine, type Boost } from '../film/engine.ts';
import type { MaskField } from '../film/masks.ts';
import type { FilmSetup } from '../film/setup.ts';
import { buildMips, createImageTexture, writeImage } from '../film/texture.ts';
import { vignetteGain, type Vignette } from '../raw/dng.ts';
import type { LinearImage } from '../raw/types.ts';
import { exportJpeg, readStrips } from './exportJpeg.ts';
import { origin, type Size, type View } from './viewport.ts';

const SHADER = /* wgsl */ `
struct Uniforms {
  origin: vec2f,
  imageSize: vec2f,
  scale: f32,
  alpha: f32,
  toDisplay: mat3x3f,
  // Bildkoordinaten zu Texturkoordinaten, beim Neutralen mit dem Ausschnitt
  map: mat3x3f,
}

@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var image: texture_2d<f32>;

@vertex fn fullscreen(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let corner = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(corner * 2.0 - 1.0, 0.0, 1.0);
}

// sRGB-Kennlinie, die auch Display P3 verwendet.
fn encode(c: vec3f) -> vec3f {
  return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, 12.92 * c, c <= vec3f(0.0031308));
}

@fragment fn show(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let at = u.origin + position.xy / u.scale;
  let q = u.map * vec3f(at, 1.0);
  let uv = q.xy / q.z;
  // Die Verkleinerungsstufe selbst bestimmen: Am Bildrand verrechnet sich die
  // Grafikkarte sonst und nimmt die kleinste, das gäbe einen einfarbigen Rahmen.
  let dims = vec2f(textureDimensions(image));
  let step = length(vec2f(u.map[0].x * dims.x, u.map[0].y * dims.y)) / u.scale;
  let linear = textureSampleLevel(image, samp, uv, log2(max(step, 1.0))).rgb;
  if (any(at < vec2f(0.0)) || any(at > u.imageSize)
    || any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) {
    return vec4f(0.0);
  }
  // Vormultipliziert, damit sich zwei Abzüge überblenden lassen.
  return vec4f(encode(clamp(u.toDisplay * linear, vec3f(0.0), vec3f(1.0))) * u.alpha, u.alpha);
}
`;

/** Längste Kante der Vorschau, höchstens. */
const PREVIEW_EDGE = 1600;
/** Längste Kante eines Bilds im Kontaktbogen, höchstens. */
const SHEET_EDGE = 520;
/** Kleinbild: lange Kante 36 mm, hier wie in spektrafilm 35 mm. */

export class NoWebGpu extends Error {}

let shared: Promise<GPUDevice> | undefined;

/** Ein Gerät für die ganze App. Nach einem Verlust wird neu angefragt. */
function requestDevice(): Promise<GPUDevice> {
  shared ??= (async () => {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter) throw new NoWebGpu();
    const device = await adapter.requestDevice();
    void device.lost.then(() => (shared = undefined));
    return device;
  })().catch((error) => {
    shared = undefined;
    throw error;
  });
  return shared;
}

/** 'film' ist der Abzug, 'neutral' die RAW-Entwicklung ohne Film. */
/** 'before' ist der Abzug ohne die Bearbeitungen aus dem Bearbeiten-Reiter. */
export type Show = 'film' | 'neutral' | 'before';

export interface Picture {
  image: LinearImage;
  vignette: Vignette | null;
  /** Aus der Dekodierung in voller Auflösung, nicht aus der Vorschau. */
  complete: boolean;
}

export interface Look {
  setup: FilmSetup;
  boost: Boost;
  /** Ausschnitt und Entzerrung. */
  framing: Framing;
  /** Ohne Film entwickeln. */
  off?: boolean;
  /** Welcher Film. Wechselt er, wird weich übergeblendet. */
  key: string;
  /** Masken für Film und Abzug, in Koordinaten des ungeschnittenen Bilds. */
  masks?: MaskField;
}

/** Mittelwert einer kleinen Fläche der linearen Daten. */
export interface Sample {
  rgb: [number, number, number];
  /** Die Stelle ist im RAW ausgebrannt. */
  blown: boolean;
}

export type Stage = 'preview' | 'full';

export interface SheetRequest {
  items: { id: string; look: Look }[];
  onImage: (id: string, image: ImageData) => void;
}

export interface RendererEvents {
  /** Eine Rechnung beginnt, oder alles ist fertig (null). */
  onBusy: (stage: Stage | null) => void;
  /** Ein Abzug ist fertig und kann gezeigt werden. `look` sind seine Werte. */
  onRendered: (stage: Stage, ms: number, look: Look) => void;
  onError: (message: string) => void;
  /** Fortschritt der Rechnung in voller Auflösung. */
  onProgress?: (done: number) => void;
  /** Der Vergleich ohne Bearbeitung ist fertig gerechnet. */
  onBefore?: () => void;
}

interface Layer {
  texture: GPUTexture;
  bindGroup: GPUBindGroup;
  uniforms: GPUBuffer;
  /** Mit welchem Ausschnitt gerechnet wurde. */
  framing?: Framing;
  key?: string;
}

const OUT_OF_MEMORY =
  'Der Grafikspeicher reicht für dieses Bild nicht. Schließ andere Tabs und versuch es noch einmal.';

export class Renderer {
  private readonly context: GPUCanvasContext;
  private readonly pipeline: GPURenderPipeline;
  private readonly sampler: GPUSampler;
  private readonly toDisplay: Record<Show, number[]>;

  private engine: FilmEngine | null = null;
  /** Die Maskentextur, solange ihr Inhalt derselbe bleibt. */
  private maskTexture: { key: string; texture: GPUTexture } | null = null;
  private input: Layer | null = null;
  private preview: Layer | null = null;
  private full: Layer | null = null;
  /** Vorschau ohne die Bearbeitungen, nur gerechnet, solange der Vergleich gehalten wird. */
  private before: Layer | null = null;
  private beforeLook: Look | null = null;
  private wantBefore = false;
  private beforeDone: Look | null = null;
  /** Der alte Abzug, während der neue eingeblendet wird. */
  private fade: { from: Layer; start: number } | null = null;

  private gain: ((x: number, y: number) => number) | null = null;
  private pendingPicture: { picture: Picture; size: Size } | null = null;
  private look: Look | null = null;
  private fullSize: Size = { width: 1, height: 1 };
  private wantFull = false;
  private complete = false;
  private version = 0;
  private previewVersion = -1;
  private fullVersion = -1;
  private abort: AbortController | null = null;
  private running: Promise<void> | null = null;
  /** Seit Beginn der laufenden Runde ist etwas Neues gekommen. */
  private again = false;
  private destroyed = false;
  private sheet: (SheetRequest & { done: () => void; fail: (error: Error) => void }) | null = null;
  /** Während des Exports wird nichts gerechnet, sonst änderte sich das Bild unter ihm. */
  private locked = false;

  private constructor(
    private readonly device: GPUDevice,
    canvas: HTMLCanvasElement,
    private readonly space: DisplaySpace,
    private readonly events: RendererEvents,
  ) {
    const context = canvas.getContext('webgpu');
    if (!context) throw new NoWebGpu();
    this.context = context;
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, colorSpace: space, alphaMode: 'premultiplied' });

    const module = device.createShaderModule({ code: SHADER });
    this.pipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module, entryPoint: 'fullscreen' },
      fragment: {
        module,
        entryPoint: 'show',
        targets: [
          {
            format,
            blend: {
              color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
              alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
            },
          },
        ],
      },
    });
    this.sampler = device.createSampler({
      magFilter: 'linear',
      minFilter: 'linear',
      mipmapFilter: 'linear',
    });
    // Die Abzüge liegen schon im Ausgabefarbraum, nur das Neutrale wird gewandelt.
    this.toDisplay = {
      film: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      before: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      neutral: [...FROM_REC2020[space]],
    };
  }

  static async create(
    canvas: HTMLCanvasElement,
    space: DisplaySpace,
    events: RendererEvents,
  ): Promise<Renderer> {
    return new Renderer(await requestDevice(), canvas, space, events);
  }

  get lost(): Promise<GPUDeviceLostInfo> {
    return this.device.lost;
  }

  /** Neues Bild, als Vorschau oder in voller Auflösung. `size` ist die volle Größe. */
  setPicture(picture: Picture, size: Size) {
    this.pendingPicture = { picture, size };
    this.abort?.abort();
    this.start();
  }

  setLook(look: Look) {
    this.look = look;
    this.version++;
    this.abort?.abort();
    this.start();
  }

  /** Das Aussehen ohne Bearbeitung. Gerechnet wird erst, wenn es gebraucht wird. */
  setBefore(look: Look | null) {
    this.beforeLook = look;
    if (this.wantBefore) this.start();
  }

  setWantBefore(want: boolean) {
    this.wantBefore = want;
    if (want) this.start();
  }

  setWantFull(want: boolean) {
    this.wantFull = want;
    if (want) this.start();
  }

  private start() {
    if (this.destroyed) return;
    if (this.running) {
      // Die Runde kann gerade enden, dann würde der Auftrag sonst liegen bleiben.
      this.again = true;
      return;
    }
    this.again = false;
    let failed = false;
    this.running = this.work()
      .catch((error: Error) => {
        failed = true;
        this.events.onError(error.message);
      })
      .finally(() => {
        this.running = null;
        if (this.destroyed) return;
        if (this.again && !failed) this.start();
        else this.events.onBusy(null);
      });
  }

  /** Arbeitet ab, was aussteht: erst das Bild, dann Vorschau, dann volle Auflösung. */
  private async work() {
    while (!this.destroyed && !this.locked) {
      if (this.pendingPicture) {
        await this.load();
        continue;
      }
      if (this.sheet) {
        await this.developSheet();
        continue;
      }
      if (!this.input || !this.look) return;
      const look = this.look;
      const { setup, boost } = look;
      const version = this.version;
      const source = this.input.texture;
      const sourcePixelUm = setup.longUm / Math.max(source.width, source.height);
      const fullPixelUm = setup.longUm / Math.max(this.fullSize.width, this.fullSize.height);

      const stale = this.previewVersion !== version;
      if (!stale && !(this.wantFull && this.complete && this.fullVersion !== version)) {
        if (this.wantBefore && this.beforeLook && this.beforeDone !== this.beforeLook) {
          await this.developBefore();
          continue;
        }
        return;
      }

      this.events.onBusy(stale ? 'preview' : 'full');
      const start = performance.now();
      if (this.engine) this.engine.update(setup);
      else this.engine = await FilmEngine.create(this.device, setup);

      const frame = this.frameOf(look, source);
      const level = stale ? previewLevel(frame ?? source) : 0;
      // Passt die vorhandene Textur nicht, wird in eine neue gerechnet und erst
      // danach getauscht. So bleibt das alte Bild bis dahin sichtbar.
      // Bei einem anderen Film bleibt der alte Abzug zum Überblenden stehen.
      const swap = stale && !!this.preview && this.preview.key !== look.key && !reduced();
      const layer = this.target(stale ? (swap ? null : this.preview) : this.full, frame ?? source, level);
      this.abort = new AbortController();
      try {
        await this.checked(() =>
          this.engine!.render({
            source,
            level,
            sourcePixelUm,
            fullPixelUm,
            target: layer.texture,
            boost,
            frame,
            filmOff: look.off,
            masks: this.masksOf(look),
            onProgress: stale ? undefined : this.events.onProgress,
            grain: true,
            glare: true,
            // Die Vorschau läuft immer zu Ende, sonst sieht man beim Ziehen nichts.
            signal: stale ? undefined : this.abort!.signal,
          }),
        );
      } catch (error) {
        if (layer !== this.preview && layer !== this.full) this.release(layer);
        if (this.abort.signal.aborted) continue;
        throw error;
      }
      buildMips(this.device, layer.texture);
      await this.device.queue.onSubmittedWorkDone();
      layer.framing = look.framing;
      layer.key = look.key;
      if (stale) {
        if (swap) {
          this.release(this.fade?.from ?? null);
          this.fade = { from: this.preview!, start: performance.now() };
        } else if (this.preview !== layer) this.release(this.preview);
        this.preview = layer;
        this.previewVersion = version;
      } else {
        if (this.full !== layer) this.release(this.full);
        this.full = layer;
        this.fullVersion = version;
      }
      if (this.destroyed) return;
      this.events.onRendered(stale ? 'preview' : 'full', performance.now() - start, look);
    }
  }

  /** Die Vorschau mit Film, aber ohne die Bearbeitungen. */
  private async developBefore() {
    const look = this.beforeLook!;
    const source = this.input!.texture;
    const { setup, boost } = look;
    if (this.engine) this.engine.update(setup);
    else this.engine = await FilmEngine.create(this.device, setup);
    const frame = this.frameOf(look, source);
    const level = previewLevel(frame ?? source);
    const layer = this.target(this.before, frame ?? source, level);
    const abort = new AbortController();
    this.abort = abort;
    try {
      await this.checked(() =>
        this.engine!.render({
          source,
          level,
          sourcePixelUm: setup.longUm / Math.max(source.width, source.height),
          fullPixelUm: setup.longUm / Math.max(this.fullSize.width, this.fullSize.height),
          target: layer.texture,
          boost,
          frame,
          grain: true,
          glare: true,
          signal: abort.signal,
        }),
      );
    } catch (error) {
      if (layer !== this.before) this.release(layer);
      // Neue Werte haben die Rechnung abgebrochen, die Schleife beginnt von vorn.
      if (abort.signal.aborted) return;
      throw error;
    }
    buildMips(this.device, layer.texture);
    await this.device.queue.onSubmittedWorkDone();
    layer.framing = look.framing;
    layer.key = look.key;
    if (this.before !== layer) this.release(this.before);
    this.before = layer;
    this.beforeDone = look;
    if (!this.destroyed) this.events.onBefore?.();
  }

  /** Dasselbe Bild klein auf mehreren Filmen. */
  contactSheet(request: SheetRequest): Promise<void> {
    return new Promise((done, fail) => {
      this.sheet = { ...request, done, fail };
      this.abort?.abort();
      this.start();
    });
  }

  private async developSheet() {
    const sheet = this.sheet!;
    if (!this.input) {
      this.sheet = null;
      sheet.fail(new Error('Noch ist kein Bild geladen.'));
      return;
    }
    const source = this.input.texture;
    // Alle Einträge zeigen denselben Ausschnitt.
    const frame = sheet.items[0] && this.frameOf(sheet.items[0].look, source);
    const size = frame ?? source;
    let level = 0;
    while (Math.max(size.width, size.height) >> level > SHEET_EDGE) level++;
    const texture = createImageTexture(
      this.device,
      Math.max(1, size.width >> level),
      Math.max(1, size.height >> level),
      GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC,
    );
    try {
      for (const { id, look } of sheet.items) {
        // Abgebrochen, weil der Bogen geschlossen oder ein neuer verlangt wurde.
        if (this.destroyed || this.sheet !== sheet) break;
        if (this.engine) this.engine.update(look.setup);
        else this.engine = await FilmEngine.create(this.device, look.setup);
        await this.checked(() =>
          this.engine!.render({
            source,
            level,
            sourcePixelUm: look.setup.longUm / Math.max(source.width, source.height),
            fullPixelUm: look.setup.longUm / Math.max(this.fullSize.width, this.fullSize.height),
            target: texture,
            boost: look.boost,
            frame,
            masks: this.masksOf(look),
            grain: true,
            glare: true,
          }),
        );
        // Gelesen wird in Streifen, gezeigt das ganze Bild.
        const whole = new ImageData(texture.width, texture.height, { colorSpace: this.space });
        await readStrips(this.device, texture, this.space, (image, top) =>
          whole.data.set(image.data, top * texture.width * 4),
        );
        sheet.onImage(id, whole);
      }
      sheet.done();
    } catch (error) {
      sheet.fail(error as Error);
    } finally {
      texture.destroy();
      if (this.sheet === sheet) this.sheet = null;
    }
  }

  private async checked(run: () => Promise<unknown>) {
    this.device.pushErrorScope('out-of-memory');
    this.device.pushErrorScope('validation');
    let failure: unknown;
    try {
      await run();
    } catch (error) {
      failure = error;
    }
    const invalid = await this.device.popErrorScope();
    const full = await this.device.popErrorScope();
    if (failure) throw failure;
    if (full) throw new Error(OUT_OF_MEMORY);
    if (invalid) throw new Error(`Das Bild ließ sich nicht entwickeln (${invalid.message}).`);
  }

  private async load() {
    const { picture, size } = this.pendingPicture!;
    this.pendingPicture = null;
    const { image, vignette } = picture;
    // Der alte Abzug der Vorschau bleibt sichtbar, bis der neue gerechnet ist.
    this.release(this.input);
    this.release(this.full);
    this.release(this.before);
    this.release(this.fade?.from ?? null);
    this.before = null;
    this.beforeDone = null;
    this.input = this.full = null;
    this.fade = null;
    this.previewVersion = this.fullVersion = -1;
    this.fullSize = size;
    this.complete = picture.complete;

    await this.checked(async () => {
      const texture = createImageTexture(
        this.device,
        image.width,
        image.height,
        GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
      );
      const gain = vignette && vignetteGain(vignette, image.width, image.height);
      this.gain = gain;
      writeImage(this.device, texture, image.data, 1 / 65535, gain);
      buildMips(this.device, texture);
      this.input = this.layer(texture);
    });
  }

  /** Legt die Masken auf die Grafikkarte, wenn sie neu sind. */
  private masksOf(look: Look): { texture: GPUTexture; film: boolean; print: boolean; filmKey: string } | undefined {
    const field = look.masks;
    if (!field) return undefined;
    if (this.maskTexture?.key !== field.key) {
      this.maskTexture?.texture.destroy();
      const texture = this.device.createTexture({
        size: [field.width, field.height],
        format: 'rgba16float',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
      this.device.queue.writeTexture(
        { texture },
        field.data as Uint16Array<ArrayBuffer>,
        { bytesPerRow: field.width * 8 },
        [field.width, field.height],
      );
      this.maskTexture = { key: field.key, texture };
    }
    return {
      texture: this.maskTexture.texture,
      film: field.film,
      print: field.print,
      filmKey: field.filmKey,
    };
  }

  /** Der Ausschnitt in Pixeln der Eingabetextur, die auch halb so groß sein kann. */
  private frameOf({ framing }: Look, source: GPUTexture) {
    if (framing.identity) return undefined;
    const s = source.width / this.fullSize.width;
    const m = framing.toSource;
    return {
      width: Math.max(1, Math.round(framing.width * s)),
      height: Math.max(1, Math.round(framing.height * s)),
      // Eingabe- und Ergebnispixel sind um denselben Faktor kleiner.
      toSource: [m[0], m[1], m[2] * s, m[3], m[4], m[5] * s, m[6] / s, m[7] / s, m[8]],
    };
  }

  /**
   * Mittelwert um einen Bildpunkt (Pixel der vollen Auflösung), aus den
   * linearen Daten auf der Grafikkarte.
   */
  async sample(x: number, y: number): Promise<Sample> {
    if (!this.input) throw new Error('Noch ist kein Bild geladen.');
    const texture = this.input.texture;
    const s = texture.width / this.fullSize.width;
    const side = Math.max(4, Math.round(Math.max(texture.width, texture.height) * 0.008));
    const clamp = (v: number, max: number) => Math.min(Math.max(Math.round(v), 0), max);
    const left = clamp(x * s - side / 2, texture.width - side);
    const top = clamp(y * s - side / 2, texture.height - side);
    const bytesPerRow = Math.ceil((side * 8) / 256) * 256;
    const buffer = this.device.createBuffer({
      size: bytesPerRow * side,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });
    const encoder = this.device.createCommandEncoder();
    encoder.copyTextureToBuffer(
      { texture, origin: [left, top] },
      { buffer, bytesPerRow },
      [side, side],
    );
    this.device.queue.submit([encoder.finish()]);
    await buffer.mapAsync(GPUMapMode.READ);
    const values = new Float16Array(buffer.getMappedRange());
    const sum: [number, number, number] = [0, 0, 0];
    let blown = 0;
    for (let row = 0; row < side; row++) {
      for (let column = 0; column < side; column++) {
        const at = (row * bytesPerRow) / 2 + column * 4;
        const gain = this.gain?.(left + column, top + row) ?? 1;
        let max = 0;
        for (let c = 0; c < 3; c++) {
          sum[c]! += values[at + c]!;
          max = Math.max(max, values[at + c]! / gain);
        }
        if (max >= 0.999) blown++;
      }
    }
    buffer.destroy();
    const n = side * side;
    return { rgb: [sum[0] / n, sum[1] / n, sum[2] / n], blown: blown > n / 2 };
  }

  private target(existing: Layer | null, source: { width: number; height: number }, level: number): Layer {
    const width = Math.max(1, source.width >> level);
    const height = Math.max(1, source.height >> level);
    if (existing?.texture.width === width && existing.texture.height === height) return existing;
    return this.layer(
      createImageTexture(
        this.device,
        width,
        height,
        GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC,
      ),
    );
  }

  private layer(texture: GPUTexture): Layer {
    const uniforms = this.device.createBuffer({
      size: 128,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const bindGroup = this.device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: uniforms } },
        { binding: 1, resource: this.sampler },
        { binding: 2, resource: texture.createView() },
      ],
    });
    return { texture, bindGroup, uniforms };
  }

  private release(layer: Layer | null) {
    layer?.texture.destroy();
    layer?.uniforms.destroy();
  }

  /** Volle Auflösung, sofern sie zu den aktuellen Reglern passt. */
  get fullReady(): boolean {
    return !!this.full && this.fullVersion === this.version;
  }

  /**
   * Zeichnet den Ausschnitt. `size` ist die Bildgröße in voller Auflösung, die
   * Textur darf kleiner sein (Vorschau).
   */
  /** Gibt zurück, ob noch eine Überblendung läuft. */
  draw(view: View, size: Size, show: Show, framing: Framing): boolean {
    // Liegt die volle Auflösung vor, zeigt sie jede Zoomstufe, mit demselben
    // Korn wie im Export.
    const film = this.fullReady ? this.full : this.preview;
    const layer = show === 'neutral' ? this.input : show === 'before' ? (this.before ?? film) : film;
    if (!layer) return false;

    // Der Stapel von unten nach oben, je mit seiner Deckkraft.
    let stack: [Layer, number][] = [[layer, 1]];
    let fading = false;
    if (this.fade && show !== 'neutral' && layer === this.preview) {
      const alpha = easeOut(Math.min(1, (performance.now() - this.fade.start) / FADE_MS));
      if (alpha < 1) {
        stack = [[this.fade.from, 1], [layer, alpha]];
        fading = true;
      } else {
        this.release(this.fade.from);
        this.fade = null;
      }
    }

    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: this.context.getCurrentTexture().createView(),
          loadOp: 'clear',
          storeOp: 'store',
          clearValue: [0, 0, 0, 0],
        },
      ],
    });
    pass.setPipeline(this.pipeline);
    for (const [item, alpha] of stack) {
      this.uniforms(item, view, size, show, framing, alpha);
      pass.setBindGroup(0, item.bindGroup);
      pass.draw(3);
    }
    pass.end();
    this.device.queue.submit([encoder.finish()]);
    return fading;
  }

  private uniforms(layer: Layer, view: View, size: Size, show: Show, framing: Framing, alpha: number) {
    const corner = origin(view, this.context.canvas);
    // Ecke, Bildgröße, Maßstab, Deckkraft, dann die Matrizen ab Float 8 und 20.
    const data = new Float32Array(32);
    data.set([corner.x, corner.y, size.width, size.height, view.scale, alpha]);
    const m = this.toDisplay[show];
    for (let column = 0; column < 3; column++) {
      for (let row = 0; row < 3; row++) data[8 + column * 4 + row] = m[row * 3 + column]!;
    }
    // Vom gezeigten Punkt zum Bild und von dort in die Textur: ungeschnitten
    // beim Neutralen, sonst mit dem Ausschnitt, mit dem gerechnet wurde.
    const own = show === 'neutral' ? undefined : layer.framing;
    const t = own ? multiply(own.fromSource, framing.toSource) : framing.toSource;
    const width = own?.width ?? this.fullSize.width;
    const height = own?.height ?? this.fullSize.height;
    const map = [
      t[0] / width, t[1] / width, t[2] / width,
      t[3] / height, t[4] / height, t[5] / height,
      t[6], t[7], t[8],
    ];
    for (let column = 0; column < 3; column++) {
      for (let row = 0; row < 3; row++) data[20 + column * 4 + row] = map[row * 3 + column]!;
    }
    this.device.queue.writeBuffer(layer.uniforms, 0, data);
  }

  /** JPEG in voller Auflösung. Nur gültig, wenn `fullReady` stimmt. */
  async exportJpeg(onProgress?: (done: number) => void): Promise<Blob> {
    if (!this.fullReady) throw new Error('Die volle Auflösung ist noch nicht fertig.');
    this.locked = true;
    try {
      return await exportJpeg(this.device, this.full!.texture, this.space, onProgress);
    } finally {
      this.locked = false;
      this.start();
    }
  }

  closeContactSheet() {
    this.sheet = null;
  }

  destroy() {
    this.destroyed = true;
    this.abort?.abort();
    void (this.running ?? Promise.resolve()).finally(() => {
      this.release(this.input);
      this.release(this.preview);
      this.release(this.full);
      this.release(this.before);
      this.release(this.fade?.from ?? null);
      this.input = this.preview = this.full = this.before = null;
      this.fade = null;
      this.engine?.destroy();
      this.engine = null;
      this.maskTexture?.texture.destroy();
      this.maskTexture = null;
      this.device.destroy();
    });
  }
}

/** Erste Mip-Stufe, die in die Vorschau passt. */
export function previewLevel(source: { width: number; height: number }): number {
  let level = 0;
  while (Math.max(source.width, source.height) >> level > PREVIEW_EDGE) level++;
  return level;
}
