/** Rechnet das Filmmodell auf der Grafikkarte. */
import { M16_INVERSE } from './cam16.ts';
import type { Matrix } from './data.ts';
import { filmShader, tableLayout, TILE, type TableLayout } from './shader.ts';
import type { FilmSetup } from './setup.ts';

const M16: Matrix = [
  [0.401288, 0.650173, -0.051461],
  [-0.250268, 1.204414, 0.045854],
  [-0.002079, 0.048952, 0.953127],
];

/** Sieben 3×3-Matrizen (je 12 Floats) und acht vec4. */
const PARAM_FLOATS = 7 * 12 + 8 * 4;

interface Programs {
  layout: TableLayout;
  image: GPUComputePipeline;
  values: GPUComputePipeline;
}

const programs = new WeakMap<GPUDevice, Promise<Programs>>();

function build(device: GPUDevice, layout: TableLayout): Promise<Programs> {
  let cached = programs.get(device);
  if (!cached) {
    cached = (async () => {
      const module = device.createShaderModule({ code: filmShader(layout) });
      const errors = (await module.getCompilationInfo()).messages.filter((m) => m.type === 'error');
      if (errors.length > 0) {
        const first = errors[0]!;
        throw new Error(`Shaderfehler in Zeile ${first.lineNum}: ${first.message}`);
      }
      const pipeline = (entryPoint: string) =>
        device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint } });
      const [image, values] = await Promise.all([
        pipeline('developImage'),
        pipeline('developValues'),
      ]);
      return { layout, image, values };
    })();
    programs.set(device, cached);
  }
  return cached;
}

export class FilmProcessor {
  private constructor(
    private readonly device: GPUDevice,
    private readonly programs: Programs,
    private readonly params: GPUBuffer,
    private readonly tables: GPUBuffer,
  ) {}

  static async create(device: GPUDevice, setup: FilmSetup): Promise<FilmProcessor> {
    const [, , lightnessCount] = setup.output.lightnessGrid;
    const layout = tableLayout(setup.lutSize, lightnessCount, setup.output.hueCount);
    const programs = await build(device, layout);
    const params = device.createBuffer({
      size: PARAM_FLOATS * 4,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const tables = device.createBuffer({
      size: layout.total * 16,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    const processor = new FilmProcessor(device, programs, params, tables);
    processor.update(setup);
    return processor;
  }

  /** Überträgt Tabellen und Kennwerte, etwa nach einer Reglerbewegung. */
  update(setup: FilmSetup) {
    const { layout } = this.programs;
    const tables = new Float32Array(layout.total * 4);
    const put = (at: number, values: ArrayLike<number>, stride: number) => {
      const count = values.length / stride;
      for (let i = 0; i < count; i++) {
        for (let c = 0; c < stride; c++) tables[(at + i) * 4 + c] = values[i * stride + c]!;
      }
    };
    put(layout.tc, setup.tcLut, 3);
    put(layout.curvesNormalized, setup.curvesNormalized, 3);
    put(layout.curvesBefore, setup.curvesBeforeCouplers, 3);
    put(layout.printCurves, setup.printCurves, 3);
    put(layout.filmSpectral, setup.filmSpectral, 4);
    put(layout.paperLight, setup.paperLight, 3);
    put(layout.paperSpectral, setup.paperSpectral, 4);
    put(layout.scanLight, setup.scanLight, 3);
    tables.set(setup.maxChroma, layout.maxChroma * 4);
    this.device.queue.writeBuffer(this.tables, 0, tables);

    const params = new Float32Array(PARAM_FLOATS);
    let at = 0;
    // WGSL legt Matrizen spaltenweise ab, jede Spalte auf vier Floats.
    const matrix = (m: Matrix | readonly (readonly number[])[]) => {
      for (let column = 0; column < 3; column++) {
        for (let row = 0; row < 3; row++) params[at + column * 4 + row] = m[row]![column]!;
      }
      at += 12;
    };
    const vector = (...values: number[]) => {
      params.set(values, at);
      at += 4;
    };
    matrix(setup.inputToXyz);
    matrix(setup.couplerMatrix);
    matrix(setup.xyzToRgb);
    matrix(setup.output.rgbToXyz);
    matrix(setup.output.xyzToRgb);
    matrix(M16);
    matrix(M16_INVERSE);
    const [filmLo, filmHi] = setup.filmLog;
    const [printLo, printHi] = setup.printLog;
    vector(setup.exposureFactor, filmLo, filmHi, setup.positive ? 1 : 0);
    vector(setup.printFactor, printLo, printHi);
    vector(...setup.densityMax);
    vector(setup.cam.luminance, setup.cam.nbb, setup.cam.exponent, setup.cam.chromaBase);
    vector(...setup.cam.adaptation, setup.cam.white);
    vector(...setup.output.lightnessGrid, setup.output.hueCount);
    vector(...setup.knee, setup.output.whiteJp);
    vector(...setup.lightnessKnee);
    this.device.queue.writeBuffer(this.params, 0, params);
  }

  private shared(pipeline: GPUComputePipeline): GPUBindGroup {
    return this.device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.params } },
        { binding: 1, resource: { buffer: this.tables } },
      ],
    });
  }

  /**
   * Entwickelt `source` (lineares Rec.2020) nach `target` (lineares Licht im
   * Ausgabefarbraum). Jede Kachel ist ein eigener Auftrag, damit schwache
   * Grafikkarten nicht in eine Zeitsperre laufen.
   */
  async developImage(source: GPUTexture, target: GPUTexture): Promise<void> {
    const pipeline = this.programs.image;
    const offset = this.device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const global = this.shared(pipeline);
    const images = this.device.createBindGroup({
      layout: pipeline.getBindGroupLayout(1),
      entries: [
        { binding: 0, resource: source.createView({ baseMipLevel: 0, mipLevelCount: 1 }) },
        { binding: 1, resource: target.createView({ baseMipLevel: 0, mipLevelCount: 1 }) },
        { binding: 2, resource: { buffer: offset } },
      ],
    });

    for (let y = 0; y < source.height; y += TILE) {
      for (let x = 0; x < source.width; x += TILE) {
        this.device.queue.writeBuffer(offset, 0, new Uint32Array([x, y, 0, 0]));
        const encoder = this.device.createCommandEncoder();
        const pass = encoder.beginComputePass();
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, global);
        pass.setBindGroup(1, images);
        pass.dispatchWorkgroups(
          Math.ceil(Math.min(TILE, source.width - x) / 8),
          Math.ceil(Math.min(TILE, source.height - y) / 8),
        );
        pass.end();
        this.device.queue.submit([encoder.finish()]);
      }
    }
    await this.device.queue.onSubmittedWorkDone();
    offset.destroy();
  }

  /**
   * Für die Tests: `rgb` sind aufeinanderfolgende Tripel, zurück kommen je
   * Pixel die fünf Zwischenergebnisse als Tripel.
   */
  async developValues(rgb: ArrayLike<number>): Promise<Float32Array[]> {
    const pipeline = this.programs.values;
    const count = rgb.length / 3;
    const data = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      for (let c = 0; c < 3; c++) data[i * 4 + c] = rgb[i * 3 + c]!;
    }
    const buffer = (size: number, usage: number) => this.device.createBuffer({ size, usage });
    const inputs = buffer(data.byteLength, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
    const size = count * 5 * 16;
    const outputs = buffer(size, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
    const readback = buffer(size, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);
    this.device.queue.writeBuffer(inputs, 0, data);

    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, this.shared(pipeline));
    pass.setBindGroup(
      2,
      this.device.createBindGroup({
        layout: pipeline.getBindGroupLayout(2),
        entries: [
          { binding: 0, resource: { buffer: inputs } },
          { binding: 1, resource: { buffer: outputs } },
        ],
      }),
    );
    pass.dispatchWorkgroups(Math.ceil(count / 64));
    pass.end();
    encoder.copyBufferToBuffer(outputs, 0, readback, 0, size);
    this.device.queue.submit([encoder.finish()]);

    await readback.mapAsync(GPUMapMode.READ);
    const all = new Float32Array(readback.getMappedRange());
    const taps = Array.from({ length: 5 }, (_, tap) => {
      const values = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        values.set(all.subarray((i * 5 + tap) * 4, (i * 5 + tap) * 4 + 3), i * 3);
      }
      return values;
    });
    inputs.destroy();
    outputs.destroy();
    readback.destroy();
    return taps;
  }

  destroy() {
    this.params.destroy();
    this.tables.destroy();
  }
}
