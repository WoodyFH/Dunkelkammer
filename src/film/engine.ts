/**
 * Rechnet ein ganzes Bild durch das Filmmodell, mit allem, was Nachbarpixel
 * braucht: Streuung und Halation vor der Entwicklung, Diffusion der Kuppler,
 * Korn und die Schärfung beim Scan. Große Bilder laufen in Kacheln mit Rand.
 *
 * Längen sind in Mikrometern auf dem Film angegeben und werden über die
 * Pixelgröße der jeweiligen Ebene umgerechnet. Werte über das ganze Bild (Lichter,
 * weiter Ausläufer der Kuppler) stehen vor den Kacheln fest.
 */
import {
  BLUR_SHADER,
  gaussianKernel,
  RECURSIVE_FROM,
  RECURSIVE_SHADER,
  recursiveCoefficients,
  type Kernel,
} from './blur.ts';
import { FilmProcessor } from './gpu.ts';
import { diffusionOf, LOCAL_UM } from './lens.ts';
import type { FilmSetup } from './setup.ts';

/** Lichterschätzung: Stärke in Stufen und hellster Rohwert des ganzen Bilds. */
export interface Boost {
  ev: number;
  maxRaw: number;
}

export interface RenderOptions {
  /** Lineares Rec.2020 mit Mip-Stufen. */
  source: GPUTexture;
  /** Mip-Stufe, in der gerechnet wird. 0 ist volle Auflösung. */
  level: number;
  /** Größe eines Pixels der Quelle (Stufe 0) auf dem Film, in µm. */
  sourcePixelUm: number;
  /**
   * Größe eines Pixels in voller Auflösung, in µm. Korn- und Scanfilter sind in
   * diesen Pixeln definiert. Ohne Angabe wie die Quelle.
   */
  fullPixelUm?: number;
  /** Kantenlänge des Kachelpuffers, nur für die Tests. */
  tileSide?: number;
  /** Speicherbare rgba16float-Textur in der Größe der Stufe. */
  target?: GPUTexture;
  boost?: Boost;
  grain?: boolean;
  /** Ausschnitt: Größe auf Stufe 0 der Quelle und Ergebnispixel zu Quellpixel. */
  frame?: { width: number; height: number; toSource: readonly number[] };
  /** Anteil der fertigen Kacheln, für die Anzeige beim Export. */
  onProgress?: (done: number) => void;
  /** Ohne Film entwickeln. */
  filmOff?: boolean;
  /** Masken für Film und Abzug, in Koordinaten des ungeschnittenen Bilds. */
  masks?: { texture: GPUTexture; film: boolean; print: boolean; filmKey: string };
  /** Streulicht beim Betrachten des Abzugs (nur sein Mittelwert). */
  glare?: boolean;
  seed?: number;
  /** Ergebnisse auch als Zahlen zurückgeben (Tests). */
  capture?: boolean;
  signal?: AbortSignal;
}

export interface Captured {
  width: number;
  height: number;
  /** Dichte des Negativs nach Kupplern und Korn, je Pixel drei Werte. */
  cmy: Float32Array;
  /** Lineares Licht im Ausgabefarbraum. */
  rgb: Float32Array;
}

const TILE_FLOATS = 88;
const BLUR_FLOATS = 12 + 10 * 4;
const RECURSIVE_FLOATS = 24;
/** Kantenlänge des Kachelpuffers, Kern plus Rand. */
const BUFFER_SIDE = 1024;
/** Passt das Bild samt Rand in so viele Zellen, wird es in einem Stück gerechnet. */
const SINGLE_TILE_CELLS = 1536 * 1152;
/** Das weit gestreute Licht des Diffusionsfilters wird in Pixeln dieser Größe (µm) gerechnet. */
const DIFFUSION_PIXEL_UM = 30;
/** Rand um das Bild für diesen Vorlauf, in Pixeln des groben Felds, höchstens. */
const DIFFUSION_PAD = 256;
/** Ab dieser Pixelgröße wird der weite Ausläufer der Kuppler gerechnet. */
const TAIL_PIXEL_UM = 40;

/** Radien für Schärfe, Struktur und Farbrauschen, in µm auf dem Film (35 mm). */
const SHARP_UM = 9;
const STRUCTURE_UM = 280;
const CHROMA_UM = 22;

const BINDINGS = [
  'uniform',
  'storage',
  'storage',
  'storage',
  'storage',
  'texture',
  'storageTexture',
  'read-only-storage',
  'storage',
  'texture',
  'read-only-storage',
] as const;

const PASSES = [
  'tileExpose',
  'diffSource',
  'tileDiffuse',
  'tileNeutral',
  'tileChroma',
  'tileDetail',
  'tailSource',
  'tileDevelopLog',
  'tileDevelopFinal',
  'tileGrain',
  'tilePrintScan',
  'tileFinish',
] as const;
type Pass = (typeof PASSES)[number];

interface Programs {
  passes: Record<Pass, GPUComputePipeline>;
  blur: GPUComputePipeline;
  rows: GPUComputePipeline;
  columns: GPUComputePipeline;
  params: GPUBindGroupLayout;
  tile: GPUBindGroupLayout;
}

/** Ein Rechenschritt: Programm, Bindungen und Größe. */
interface Job {
  pipeline: GPUComputePipeline;
  groups: GPUBindGroup[];
  width: number;
  height: number;
  /** Zeilenweise Programme arbeiten eine Zeile je Aufruf. */
  lines?: number;
}

/** Die großen Puffer, von Rechnung zu Rechnung wiederverwendet. */
interface Buffers {
  cells: number;
  /** Zellen des Felds für den Diffusionsfilter, 0 ohne Filter. */
  diffCells: number;
  a: GPUBuffer;
  b: GPUBuffer;
  d: GPUBuffer;
  t: GPUBuffer;
  e: GPUBuffer;
  tail: GPUBuffer;
  diff: GPUBuffer;
}

const programCache = new WeakMap<GPUDevice, Map<GPUShaderModule, Promise<Programs>>>();

async function buildPrograms(device: GPUDevice, module: GPUShaderModule): Promise<Programs> {
  const compute = GPUShaderStage.COMPUTE;
  const params = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: compute, buffer: { type: 'uniform' } },
      { binding: 1, visibility: compute, buffer: { type: 'read-only-storage' } },
    ],
  });
  const tile = device.createBindGroupLayout({
    entries: BINDINGS.map((type, binding): GPUBindGroupLayoutEntry => {
      const entry = { binding, visibility: compute };
      if (type === 'texture') return { ...entry, texture: { sampleType: 'float' } };
      if (type === 'storageTexture') {
        return { ...entry, storageTexture: { format: 'rgba16float', access: 'write-only' } };
      }
      return { ...entry, buffer: { type } };
    }),
  });
  const layout = device.createPipelineLayout({ bindGroupLayouts: [params, tile] });
  const pipelines = await Promise.all(
    PASSES.map((entryPoint) =>
      device.createComputePipelineAsync({ layout, compute: { module, entryPoint } }),
    ),
  );
  const compile = async (code: string, entryPoint: string) => {
    const shader = device.createShaderModule({ code });
    const errors = (await shader.getCompilationInfo()).messages.filter((m) => m.type === 'error');
    if (errors.length > 0) {
      throw new Error(`Shaderfehler in Zeile ${errors[0]!.lineNum}: ${errors[0]!.message}`);
    }
    return device.createComputePipelineAsync({
      layout: 'auto',
      compute: { module: shader, entryPoint },
    });
  };
  const [blur, rows, columns] = await Promise.all([
    compile(BLUR_SHADER, 'blur'),
    compile(RECURSIVE_SHADER, 'rows'),
    compile(RECURSIVE_SHADER, 'columns'),
  ]);
  const passes = Object.fromEntries(PASSES.map((name, i) => [name, pipelines[i]!])) as Record<
    Pass,
    GPUComputePipeline
  >;
  return { passes, blur, rows, columns, params, tile };
}

export class FilmEngine {
  private buffers: Buffers | null = null;
  /** Wofür die Puffer gerade gültige Zwischenergebnisse halten. */
  private held = { upstream: '', grain: '' };
  private readonly sources = new WeakMap<GPUTexture, number>();
  private sourceCount = 0;

  private constructor(
    private readonly device: GPUDevice,
    private readonly processor: FilmProcessor,
    private readonly programs: Programs,
    private setup: FilmSetup,
  ) {}

  static async create(device: GPUDevice, setup: FilmSetup): Promise<FilmEngine> {
    const processor = await FilmProcessor.create(device, setup);
    let byModule = programCache.get(device);
    if (!byModule) programCache.set(device, (byModule = new Map()));
    let programs = byModule.get(processor.module);
    if (!programs) byModule.set(processor.module, (programs = buildPrograms(device, processor.module)));
    return new FilmEngine(device, processor, await programs, setup);
  }

  update(setup: FilmSetup) {
    this.setup = setup;
    this.processor.update(setup);
  }

  async render(options: RenderOptions): Promise<Captured | undefined> {
    const { device, setup } = this;
    const { film } = setup;
    const { source, level, sourcePixelUm, signal } = options;
    const { frame } = options;
    const width = Math.max(1, (frame?.width ?? source.width) >> level);
    const height = Math.max(1, (frame?.height ?? source.height) >> level);
    const pixelUm = sourcePixelUm * 2 ** level;
    const fullPixelUm = options.fullPixelUm ?? sourcePixelUm;
    const px = (um: readonly number[]) => um.map((v) => v / pixelUm);

    // ---- Filter als Sigma in Pixeln dieser Ebene --------------------------
    const halo = film.halation;
    const scatterCore = px(halo.scatterCoreUm);
    const scatterTail = film.exponentialFit.map(([amplitude, ratio]) => ({
      amplitude,
      sigmas: px(halo.scatterTailUm).map((v) => v * ratio),
    }));
    const halationStrength = setup.halation.strength;
    const halationOn = halationStrength.some((v) => v > 0);
    const halationSigmas = px(setup.halation.firstSigmaUm);
    const bounceSum = Array.from({ length: halo.bounces }, (_, k) => halo.bounceDecay ** k).reduce(
      (a, b) => a + b,
      0,
    );
    const couplerPx = film.couplerDiffusion.sizeUm / pixelUm;
    const couplerCore = [couplerPx, couplerPx, couplerPx];

    const grain = this.grainValues(pixelUm);
    const grainOn = options.grain !== false;
    // Die Filter von Korn und Scan sind in Pixeln der vollen Auflösung definiert.
    const scale = fullPixelUm / pixelUm;
    const cloudBlur = grain.cloud.map((c) =>
      grainOn ? film.grain.blurDyeClouds * Math.sqrt(c) : 0,
    );
    const finalPx = grainOn ? film.grain.blurPixels * scale : 0;
    const grainBlur = [finalPx, finalPx, finalPx];
    const unsharpSigma = film.unsharpMask[0];
    const { unsharpAmount } = setup;
    const unsharpPx = unsharpSigma * scale;
    const unsharp = [unsharpPx, unsharpPx, unsharpPx];

    // ---- Diffusionsfilter vor dem Objektiv ---------------------------------
    // Enge Kerne rechnet jede Kachel selbst, weite einmal über das ganze Bild und
    // etwas darüber hinaus, in grober Auflösung. So bleiben die Kachelränder klein.
    const lens = options.filmOff ? null : diffusionOf(setup.lens);
    const used = lens?.gaussians.filter((g) => Math.max(...g.weights) > 1e-4) ?? [];
    const near = used.filter((g) => g.sigmaUm <= LOCAL_UM);
    const far = used.filter((g) => g.sigmaUm > LOCAL_UM);
    const diffSteps = Math.min(
      Math.max(0, Math.ceil(Math.log2(DIFFUSION_PIXEL_UM / pixelUm))),
      source.mipLevelCount - 1 - level,
    );
    const diffLevel = level + diffSteps;
    const coarseUm = pixelUm * 2 ** diffSteps;
    const diffWidth = Math.max(1, (frame?.width ?? source.width) >> diffLevel);
    const diffHeight = Math.max(1, (frame?.height ?? source.height) >> diffLevel);
    const diffPad =
      far.length > 0
        ? Math.min(DIFFUSION_PAD, Math.ceil((3 * Math.max(...far.map((g) => g.sigmaUm))) / coarseUm))
        : 0;
    const diffFieldWidth = diffWidth + 2 * diffPad;
    const diffFieldHeight = diffHeight + 2 * diffPad;
    const diffCells = far.length > 0 ? diffFieldWidth * diffFieldHeight : 0;

    // ---- Kacheln ----------------------------------------------------------
    // Wie weit ein Filter trägt: bis 3 Sigma, rekursiv etwas weiter.
    const extent = (sigmas: number[]) =>
      Math.max(...sigmas.map((s) => Math.ceil((s >= RECURSIVE_FROM ? 5 : 3) * s + 0.5)));
    const { detail } = setup;
    const sharpOn = detail.sharpness !== 0 || setup.focus.sharpen > 0;
    const detailSigmas = {
      sharp: px([SHARP_UM, SHARP_UM, SHARP_UM]),
      structure: px([STRUCTURE_UM, STRUCTURE_UM, STRUCTURE_UM]),
      chroma: px([CHROMA_UM, CHROMA_UM, CHROMA_UM]),
    };
    const reach =
      (sharpOn ? extent(detailSigmas.sharp) : 0) +
      (detail.structure !== 0 ? extent(detailSigmas.structure) : 0) +
      (detail.colorNoise !== 0 ? extent(detailSigmas.chroma) : 0) +
      extent(scatterTail.at(-1)!.sigmas) +
      (halationOn ? extent(halationSigmas.map((s) => s * Math.sqrt(halo.bounces))) : 0) +
      (near.length > 0 ? extent(near.map((g) => g.sigmaUm / pixelUm)) : 0) +
      extent(couplerCore) +
      extent(cloudBlur) +
      extent(grainBlur) +
      extent(unsharp);
    const margin = Math.ceil((reach + 4) / 8) * 8;
    const round8 = (v: number) => Math.ceil(v / 8) * 8;
    const full = [round8(width + 2 * margin), round8(height + 2 * margin)] as const;
    const single = !options.tileSide && full[0] * full[1] <= SINGLE_TILE_CELLS;
    const side = Math.max(options.tileSide ?? BUFFER_SIDE, 2 * margin + 256);
    const [size, rows] = single ? full : [Math.min(side, full[0]), Math.min(side, full[1])];
    const core = size - 2 * margin;
    const coreRows = rows - 2 * margin;

    // ---- Weiter Ausläufer der Kuppler, einmal über das ganze Bild --------
    const coupler = film.couplerDiffusion;
    const steps = Math.min(
      Math.max(0, Math.ceil(Math.log2(TAIL_PIXEL_UM / pixelUm))),
      source.mipLevelCount - 1 - level,
    );
    const tailLevel = level + steps;
    const tailWidth = Math.max(1, (frame?.width ?? source.width) >> tailLevel);
    const tailHeight = Math.max(1, (frame?.height ?? source.height) >> tailLevel);
    const tailOn = !options.filmOff && coupler.sizeUm > 0 && coupler.tailWeight > 0;

    // ---- Puffer -----------------------------------------------------------
    const owned: GPUBuffer[] = [];
    const buffer = (bytes: number, usage: number) => {
      const created = device.createBuffer({ size: bytes, usage });
      owned.push(created);
      return created;
    };
    const { a, b, d, t, e, tail: tailBuffer, diff: diffBuffer } = this.reserve(
      Math.max(size * rows, tailWidth * tailHeight, diffCells),
      diffCells,
    );
    const uniform = (data: ArrayBuffer | Float32Array<ArrayBuffer>) => {
      const created = buffer(data.byteLength, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
      device.queue.writeBuffer(created, 0, data);
      return created;
    };

    const placeholder = device.createTexture({
      size: [1, 1],
      format: 'rgba16float',
      usage: GPUTextureUsage.STORAGE_BINDING,
    });
    const target = options.target ?? placeholder;
    // Ohne Masken liegt hier eine leere Textur, der Shader liest sie nicht.
    const noMasks = options.masks
      ? undefined
      : device.createTexture({
          size: [1, 1],
          format: 'rgba16float',
          usage: GPUTextureUsage.TEXTURE_BINDING,
        });
    const maskView = (options.masks?.texture ?? noMasks!).createView();

    const tileUniform = () =>
      buffer(TILE_FLOATS * 4, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    const mainTile = tileUniform();
    const tailTile = tileUniform();
    const diffTile = tileUniform();
    const tileGroup = (tile: GPUBuffer, field: GPUBuffer, diffField: GPUBuffer) =>
      device.createBindGroup({
        layout: this.programs.tile,
        entries: [
          { binding: 0, resource: { buffer: tile } },
          { binding: 1, resource: { buffer: a } },
          { binding: 2, resource: { buffer: b } },
          { binding: 3, resource: { buffer: d } },
          { binding: 4, resource: { buffer: t } },
          { binding: 5, resource: source.createView() },
          { binding: 6, resource: target.createView({ baseMipLevel: 0, mipLevelCount: 1 }) },
          { binding: 7, resource: { buffer: field } },
          { binding: 8, resource: { buffer: e } },
          { binding: 9, resource: maskView },
          { binding: 10, resource: { buffer: diffField } },
        ],
      });
    const paramsGroup = device.createBindGroup({
      layout: this.programs.params,
      entries: [
        { binding: 0, resource: { buffer: this.processor.params } },
        { binding: 1, resource: { buffer: this.processor.tables } },
      ],
    });
    // Der Vorlauf liest das Feld noch nicht und bekommt einen Platzhalter.
    const unused = buffer(16, GPUBufferUsage.STORAGE);
    const mainGroup = tileGroup(mainTile, tailBuffer, diffBuffer);
    const tailGroup = tileGroup(tailTile, unused, unused);
    const diffGroup = tileGroup(diffTile, unused, unused);

    const pass = (name: Pass, group: GPUBindGroup, w: number, h: number): Job => ({
      pipeline: this.programs.passes[name],
      groups: [paramsGroup, group],
      width: w,
      height: h,
    });
    const bindJob = (
      pipeline: GPUComputePipeline,
      entries: [number, GPUBuffer][],
      w: number,
      h: number,
      lines?: number,
    ): Job => ({
      pipeline,
      groups: [
        device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: entries.map(([binding, item]) => ({ binding, resource: { buffer: item } })),
        }),
      ],
      width: w,
      height: h,
      lines,
    });
    const blurJob = (
      from: GPUBuffer,
      to: GPUBuffer,
      kernel: Kernel,
      vertical: boolean,
      gain: readonly number[],
      keep: number,
      w: number,
      h: number,
    ): Job => {
      const data = new ArrayBuffer(BLUR_FLOATS * 4);
      new Uint32Array(data, 0, 4).set([w, h, kernel.radius, vertical ? 1 : 0]);
      const floats = new Float32Array(data);
      floats.set(gain, 4);
      floats[8] = keep;
      floats.set(kernel.weights, 12);
      return bindJob(
        this.programs.blur,
        [
          [0, uniform(data)],
          [1, from],
          [2, to],
        ],
        w,
        h,
      );
    };
    /** Rekursiver Filter: Zeilen von from nach t, Spalten von t nach to. */
    const recursive = (
      from: GPUBuffer,
      to: GPUBuffer,
      sigmas: readonly number[],
      gain: readonly number[],
      keep: number,
      w: number,
      h: number,
    ): Job[] => {
      const data = new ArrayBuffer(RECURSIVE_FLOATS * 4);
      new Uint32Array(data, 0, 2).set([w, h]);
      const floats = new Float32Array(data);
      floats[2] = keep;
      floats.set(gain, 4);
      // Kanäle mit kleinem Sigma werden durch die Verstärkung ausgeblendet.
      const channels = sigmas.map((s) => recursiveCoefficients(Math.max(s, RECURSIVE_FROM)));
      for (let k = 0; k < 4; k++) floats.set(channels.map((c) => c[k]!), 8 + k * 4);
      const values = uniform(data);
      return [
        bindJob(
          this.programs.rows,
          [
            [0, values],
            [1, from],
            [2, t],
          ],
          w,
          h,
          h,
        ),
        bindJob(
          this.programs.columns,
          [
            [0, values],
            [2, to],
            [3, t],
          ],
          w,
          h,
          w,
        ),
      ];
    };
    const one = gaussianKernel([0, 0, 0]);
    const ones = [1, 1, 1];
    /**
     * Weichzeichnen von `from` nach `to`: je Kanal nach Sigma mit dem kurzen
     * oder dem rekursiven Filter. Ergebnis = gain · Filter + keep · to.
     */
    const soften = (
      from: GPUBuffer,
      to: GPUBuffer,
      sigmas: readonly number[],
      gain: readonly number[] = ones,
      keep = 0,
      w = size,
      h = rows,
    ): Job[] => {
      const large = sigmas.map((s) => (s >= RECURSIVE_FROM ? 1 : 0));
      const jobs: Job[] = [];
      const anySmall = large.includes(0);
      if (anySmall) {
        const kernel = gaussianKernel(sigmas.map((s, c) => (large[c] ? 0 : s)));
        jobs.push(
          blurJob(from, t, kernel, false, ones, 0, w, h),
          blurJob(t, to, kernel, true, gain.map((g, c) => (large[c] ? 0 : g)), keep, w, h),
        );
      }
      if (large.includes(1)) {
        if (anySmall && from === to) throw new Error('Gemischte Sigmas brauchen zwei Puffer.');
        jobs.push(
          ...recursive(
            from,
            to,
            sigmas,
            gain.map((g, c) => g * large[c]!),
            anySmall ? 1 : keep,
            w,
            h,
          ),
        );
      }
      return jobs;
    };
    const copy = (from: GPUBuffer, to: GPUBuffer, gain: readonly number[] = ones, keep = 0) =>
      blurJob(from, to, one, false, gain, keep, size, rows);

    // ---- Ablauf je Kachel -------------------------------------------------
    const jobs: Job[] = [pass('tileExpose', mainGroup, size, rows)];

    // Details am Foto, noch vor dem Film: erst das Farbrauschen, dann Schärfe
    // und Struktur als unscharfe Maske.
    if (detail.colorNoise !== 0) {
      jobs.push(...soften(a, d, detailSigmas.chroma), pass('tileChroma', mainGroup, size, rows));
    }
    if (sharpOn || detail.structure !== 0) {
      if (sharpOn) jobs.push(...soften(a, d, detailSigmas.sharp));
      if (detail.structure !== 0) jobs.push(...soften(a, e, detailSigmas.structure));
      jobs.push(pass('tileDetail', mainGroup, size, rows));
    }

    // Diffusionsfilter: ungestreutes Licht plus Summe von Gaußkernen. Die weiten
    // Kerne liegen schon im Feld und kommen zuletzt dazu.
    if (lens) {
      const p = lens.scatter;
      jobs.push(copy(a, d, [1 - p, 1 - p, 1 - p]));
      for (const g of near) {
        const sigma = g.sigmaUm / pixelUm;
        jobs.push(...soften(a, d, [sigma, sigma, sigma], g.weights.map((w) => w * p), 1));
      }
      jobs.push(copy(d, a));
      if (far.length > 0) jobs.push(pass('tileDiffuse', mainGroup, size, rows));
    }

    // Streuung in der Emulsion: Gaußkern plus exponentieller Ausläufer.
    const tailShare = halo.scatterTailWeight;
    jobs.push(...soften(a, d, scatterCore, tailShare.map((w) => 1 - w), 0));
    for (const { amplitude, sigmas } of scatterTail) {
      jobs.push(...soften(a, d, sigmas, tailShare.map((w) => w * amplitude), 1));
    }

    // Halation: Rückreflexion, je Reflexion mit √k breiterem Sigma.
    if (halationOn) {
      const rest = halationStrength.map((s) => 1 / (1 + s));
      jobs.push(copy(d, a, rest));
      for (let k = 0; k < halo.bounces; k++) {
        const weight = halo.bounceDecay ** k / bounceSum;
        jobs.push(
          ...soften(
            d,
            a,
            halationSigmas.map((s) => s * Math.sqrt(k + 1)),
            halationStrength.map((s, c) => s * weight * rest[c]!),
            1,
          ),
        );
      }
    } else {
      jobs.push(copy(d, a));
    }

    jobs.push(pass('tileDevelopLog', mainGroup, size, rows));
    if (extent(couplerCore) > 1) jobs.push(...soften(b, b, couplerCore));
    jobs.push(pass('tileDevelopFinal', mainGroup, size, rows));
    const fromGrain = jobs.length;
    jobs.push(pass('tileGrain', mainGroup, size, rows));
    if (gaussianKernel(cloudBlur).radius > 0) jobs.push(...soften(a, a, cloudBlur));
    if (gaussianKernel(grainBlur).radius > 0) jobs.push(...soften(a, a, grainBlur));
    const fromPrint = jobs.length;
    jobs.push(pass('tilePrintScan', mainGroup, size, rows));
    const sharpen = unsharpAmount > 0 && gaussianKernel(unsharp).radius > 0;
    if (sharpen) jobs.push(...soften(b, e, unsharp));
    jobs.push(pass('tileFinish', mainGroup, size, rows));
    if (options.filmOff) jobs.splice(0, jobs.length, pass('tileNeutral', mainGroup, size, rows));

    // ---- Kennwerte der Kachel ---------------------------------------------
    const tileData = new ArrayBuffer(TILE_FLOATS * 4);
    const floats = new Float32Array(tileData);
    const ints = new Int32Array(tileData);
    const boost = boostCurve(options.boost, film.halation);
    // Streulicht entsteht beim Betrachten eines Abzugs, nicht beim Dia.
    const viewing = setup.viewingWhite.map((v) =>
      options.glare === false || setup.direct ? 0 : (v * film.glarePercent) / 100,
    );
    const fill = (
      origin: [number, number],
      levelIndex: number,
      image: [number, number],
      tailWeight: number,
    ) => {
      ints.set([origin[0], origin[1], size, levelIndex, image[0], image[1], core, margin]);
      ints[19] = rows;
      floats.set(boost, 8);
      floats.set([tailWidth, tailHeight, 2 ** steps, tailWeight], 12);
      floats[16] = sharpen ? unsharpAmount : 0;
      ints[17] = options.seed ?? 1;
      // 2: Schwarz-Weiß, ein gemeinsames Korn.
      ints[18] = grainOn ? (setup.bw ? 2 : 1) : 0;
      floats.set(viewing, 20);
      floats.set(grain.values, 24);
      const { masks } = options;
      // Der Abzug kennt keine Masken, wo es keinen gibt.
      ints[81] = (masks?.film ? 1 : 0) | (masks?.print && !setup.direct && !options.filmOff ? 2 : 0);
      floats.set(far.length > 0 ? [diffFieldWidth, diffFieldHeight, 2 ** diffSteps, diffPad] : [0, 0, 1, 0], 84);
      if (frame) {
        // WGSL legt die Matrix spaltenweise ab.
        const m = frame.toSource;
        for (let c = 0; c < 3; c++) floats.set([m[c]!, m[3 + c]!, m[6 + c]!], 68 + c * 4);
        ints[80] = 1;
      }
    };

    // Passt das Bild in eine Kachel, bleiben ihre Zwischenergebnisse gültig:
    // Die Druckfarbe braucht nur Abzug und Scan, die Korngröße alles ab dem Korn.
    let id = this.sources.get(source);
    if (id === undefined) this.sources.set(source, (id = ++this.sourceCount));
    const upstream = JSON.stringify([
      id, level, size, rows, margin, steps, film.stock, setup.exposureFactor, setup.gamma,
      setup.halation, boost, setup.couplerMatrix, sourcePixelUm, fullPixelUm, setup.push,
      setup.adjust, setup.detail, setup.focus, lens,
      frame, options.filmOff, options.masks?.film ? options.masks.filmKey : '',
    ]);
    const grainKey = JSON.stringify([upstream, setup.grainSize, grainOn, options.seed ?? 1]);
    const reusable = single && !options.capture && !options.filmOff;
    const start =
      !reusable || this.held.upstream !== upstream
        ? 0
        : this.held.grain !== grainKey
          ? fromGrain
          : fromPrint;
    // Während der Rechnung ist nichts gültig, auch nach einem Abbruch.
    this.held = { upstream: '', grain: '' };

    const encode = (encoder: GPUCommandEncoder, list: Job[]) => {
      const compute = encoder.beginComputePass();
      for (const job of list) {
        compute.setPipeline(job.pipeline);
        job.groups.forEach((group, index) => compute.setBindGroup(index, group));
        if (job.lines) compute.dispatchWorkgroups(Math.ceil(job.lines / 64));
        else compute.dispatchWorkgroups(Math.ceil(job.width / 8), Math.ceil(job.height / 8));
      }
      compute.end();
    };

    try {
      if (tailOn && start === 0) {
        fill([0, 0], tailLevel, [tailWidth, tailHeight], 0);
        device.queue.writeBuffer(tailTile, 0, tileData);
        const tailJobs = [pass('tailSource', tailGroup, tailWidth, tailHeight)];
        film.exponentialFit.forEach(([amplitude, ratio], i) => {
          const sigma = (ratio * coupler.tailUm) / (pixelUm * 2 ** steps);
          const gain = amplitude * coupler.tailWeight;
          tailJobs.push(
            ...soften(
              b,
              a,
              [sigma, sigma, sigma],
              [gain, gain, gain],
              i === 0 ? 0 : 1,
              tailWidth,
              tailHeight,
            ),
          );
        });
        const encoder = device.createCommandEncoder();
        encode(encoder, tailJobs);
        encoder.copyBufferToBuffer(a, 0, tailBuffer, 0, tailBuffer.size);
        device.queue.submit([encoder.finish()]);
      }

      if (far.length > 0 && start === 0) {
        fill([0, 0], diffLevel, [diffWidth, diffHeight], 0);
        device.queue.writeBuffer(diffTile, 0, tileData);
        const p = lens!.scatter;
        const fieldJobs = [pass('diffSource', diffGroup, diffFieldWidth, diffFieldHeight)];
        far.forEach((g, i) => {
          const sigma = g.sigmaUm / coarseUm;
          fieldJobs.push(
            ...soften(
              b,
              a,
              [sigma, sigma, sigma],
              g.weights.map((w) => w * p),
              i === 0 ? 0 : 1,
              diffFieldWidth,
              diffFieldHeight,
            ),
          );
        });
        const encoder = device.createCommandEncoder();
        encode(encoder, fieldJobs);
        encoder.copyBufferToBuffer(a, 0, diffBuffer, 0, diffCells * 16);
        device.queue.submit([encoder.finish()]);
      }

      const captured: Captured | undefined = options.capture
        ? {
            width,
            height,
            cmy: new Float32Array(width * height * 3),
            rgb: new Float32Array(width * height * 3),
          }
        : undefined;
      const readback = captured
        ? [a, t].map(() =>
            buffer(size * rows * 16, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST),
          )
        : [];

      for (let y = 0; y < height; y += coreRows) {
        for (let x = 0; x < width; x += core) {
          signal?.throwIfAborted();
          fill([x - margin, y - margin], level, [width, height], tailOn ? coupler.tailWeight : 0);
          device.queue.writeBuffer(mainTile, 0, tileData);
          const encoder = device.createCommandEncoder();
          encode(encoder, jobs.slice(start));
          if (captured) {
            encoder.copyBufferToBuffer(a, 0, readback[0]!, 0, size * rows * 16);
            encoder.copyBufferToBuffer(t, 0, readback[1]!, 0, size * rows * 16);
          }
          device.queue.submit([encoder.finish()]);
          // Warten hält die Warteschlange kurz und lässt Abbrüche zu.
          await device.queue.onSubmittedWorkDone();
          const across = Math.ceil(width / core);
          const finished = Math.floor(y / coreRows) * across + Math.floor(x / core) + 1;
          options.onProgress?.(finished / (across * Math.ceil(height / coreRows)));

          if (captured) {
            for (const [i, out] of [captured.cmy, captured.rgb].entries()) {
              await readback[i]!.mapAsync(GPUMapMode.READ);
              const values = new Float32Array(readback[i]!.getMappedRange());
              for (let row = 0; row < Math.min(coreRows, height - y); row++) {
                for (let column = 0; column < Math.min(core, width - x); column++) {
                  const from = ((row + margin) * size + column + margin) * 4;
                  out.set(values.subarray(from, from + 3), ((y + row) * width + x + column) * 3);
                }
              }
              readback[i]!.unmap();
            }
          }
        }
      }
      await device.queue.onSubmittedWorkDone();
      if (reusable) this.held = { upstream, grain: grainKey };
      return captured;
    } finally {
      for (const item of owned) item.destroy();
      placeholder.destroy();
      noMasks?.destroy();
    }
  }

  /** Die großen Puffer, neu angelegt nur, wenn mehr Platz gebraucht wird. */
  private reserve(cells: number, diffCells: number): Buffers {
    if (this.buffers && this.buffers.cells >= cells && this.buffers.diffCells >= diffCells) {
      return this.buffers;
    }
    // Wächst nur eines, bleibt der größere Wert des anderen erhalten.
    cells = Math.max(cells, this.buffers?.cells ?? 0);
    diffCells = Math.max(diffCells, this.buffers?.diffCells ?? 0);
    this.releaseBuffers();
    const create = () =>
      this.device.createBuffer({
        size: cells * 16,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
      });
    this.buffers = {
      cells,
      diffCells,
      a: create(),
      b: create(),
      d: create(),
      t: create(),
      e: create(),
      tail: create(),
      diff: this.device.createBuffer({
        size: Math.max(16, diffCells * 16),
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
      }),
    };
    this.held = { upstream: '', grain: '' };
    return this.buffers;
  }

  private releaseBuffers() {
    if (!this.buffers) return;
    const { cells: _, diffCells: __, ...buffers } = this.buffers;
    for (const item of Object.values(buffers)) item.destroy();
    this.buffers = null;
  }

  /**
   * Körner je Pixel und Teilschicht, wie apply_grain_to_density_layers in
   * spektrafilm. `cloud` ist das mittlere Quadrat der Farbstoffwolken je Kanal.
   */
  private grainValues(pixelUm: number) {
    const { curvesLayers, film, grainSize } = this.setup;
    const grain = film.grain;
    const max = [0, 1, 2].map(() => [0, 0, 0]);
    for (let i = 0; i < curvesLayers.length; i++) {
      const layer = Math.floor(i / 3) % 3;
      const channel = i % 3;
      max[layer]![channel] = Math.max(max[layer]![channel]!, curvesLayers[i]!);
    }
    const total = [0, 1, 2].map((c) => max[0]![c]! + max[1]![c]! + max[2]![c]!);

    // Reihenfolge wie im Shader: count, max, densityMin, fog, uniformity.
    const values = new Float32Array(44);
    const cloud = [0, 0, 0];
    for (let layer = 0; layer < 3; layer++) {
      for (let c = 0; c < 3; c++) {
        const fraction = max[layer]![c]! / total[c]!;
        const fog = fraction * grain.densityMin[c]!;
        const top = max[layer]![c]! + fog;
        const particle =
          grain.particleAreaUm2 *
          grainSize *
          grain.particleScale[c]! *
          grain.particleScaleLayers[layer]!;
        const count = (pixelUm ** 2 * fraction) / particle;
        values[layer * 4 + c] = count;
        values[12 + layer * 4 + c] = top;
        values[28 + layer * 4 + c] = fog;
        cloud[c]! += top / count / 3;
      }
    }
    values.set(grain.densityMin, 24);
    values.set(grain.uniformity, 40);
    return { values, cloud };
  }

  destroy() {
    this.releaseBuffers();
    this.processor.destroy();
  }
}

/** Kennwerte der Lichterkurve aus spektrafilms boost_highlights. */
function boostCurve(
  boost: Boost | undefined,
  { boostRange, protectEv }: { boostRange: number; protectEv: number },
): number[] {
  if (!boost || boost.ev <= 0 || boost.maxRaw <= 0) return [0, 0, 0, 0];
  const max = boost.maxRaw;
  const threshold = Math.min(0.184 * 2 ** protectEv, max);
  if (threshold === max) return [0, 0, 0, 0];
  const a = 28 ** (1 - boostRange);
  const x0 = threshold / max;
  const denominator = Math.exp(a * (1 - x0)) - a * (1 - x0) - 1;
  const k = (2 ** boost.ev - 1) / denominator;
  return [threshold, a, k * max, 1 / max];
}
