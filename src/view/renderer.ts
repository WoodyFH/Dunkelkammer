import { FROM_REC2020, type DisplaySpace } from '../color/spaces.ts';
import type { LinearImage } from '../raw/types.ts';
import { origin, type Size, type View } from './viewport.ts';

const SHADER = /* wgsl */ `
struct Uniforms {
  origin: vec2f,
  imageSize: vec2f,
  scale: f32,
  toDisplay: mat3x3f,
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
  let uv = (u.origin + position.xy / u.scale) / u.imageSize;
  let linear = textureSample(image, samp, uv).rgb;
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) {
    return vec4f(0.0);
  }
  return vec4f(encode(clamp(u.toDisplay * linear, vec3f(0.0), vec3f(1.0))), 1.0);
}
`;

/** Halbiert eine Mip-Stufe im linearen Licht. */
const MIP_SHADER = /* wgsl */ `
@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var source: texture_2d<f32>;

struct Out { @builtin(position) position: vec4f, @location(0) uv: vec2f }

@vertex fn fullscreen(@builtin(vertex_index) i: u32) -> Out {
  let corner = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return Out(vec4f(corner * 2.0 - 1.0, 0.0, 1.0), vec2f(corner.x, 1.0 - corner.y));
}

@fragment fn halve(in: Out) -> @location(0) vec4f {
  return textureSample(source, samp, in.uv);
}
`;

const TEXTURE_FORMAT: GPUTextureFormat = 'rgba16float';
/** Zeilen je Schreibvorgang, hält den Zwischenpuffer klein. */
const STRIP = 256;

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

/** Zeigt ein lineares Rec.2020-Bild mit Zoom. Farbwandlung erst im Shader. */
export class Renderer {
  private texture: GPUTexture | null = null;
  private bindGroup: GPUBindGroup | null = null;
  private readonly context: GPUCanvasContext;
  private readonly pipeline: GPURenderPipeline;
  private readonly mipPipeline: GPURenderPipeline;
  private readonly sampler: GPUSampler;
  private readonly uniforms: GPUBuffer;
  private readonly uniformData = new Float32Array(20);

  private constructor(
    private readonly device: GPUDevice,
    canvas: HTMLCanvasElement,
    space: DisplaySpace,
  ) {
    const context = canvas.getContext('webgpu');
    if (!context) throw new NoWebGpu();
    this.context = context;
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, colorSpace: space, alphaMode: 'premultiplied' });

    const build = (code: string, entry: string, target: GPUTextureFormat) => {
      const module = device.createShaderModule({ code });
      return device.createRenderPipeline({
        layout: 'auto',
        vertex: { module, entryPoint: 'fullscreen' },
        fragment: { module, entryPoint: entry, targets: [{ format: target }] },
      });
    };
    this.pipeline = build(SHADER, 'show', format);
    this.mipPipeline = build(MIP_SHADER, 'halve', TEXTURE_FORMAT);
    this.sampler = device.createSampler({
      magFilter: 'linear',
      minFilter: 'linear',
      mipmapFilter: 'linear',
    });
    this.uniforms = device.createBuffer({
      size: this.uniformData.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    // mat3x3f: drei Spalten zu je vier Werten ab Versatz 8 (Floats).
    const m = FROM_REC2020[space];
    for (let column = 0; column < 3; column++) {
      for (let row = 0; row < 3; row++) {
        this.uniformData[8 + column * 4 + row] = m[row * 3 + column]!;
      }
    }
  }

  static async create(canvas: HTMLCanvasElement, space: DisplaySpace): Promise<Renderer> {
    return new Renderer(await requestDevice(), canvas, space);
  }

  get lost(): Promise<GPUDeviceLostInfo> {
    return this.device.lost;
  }

  /** Lädt das Bild als Textur mit Mip-Stufen. Die alte Textur wird sofort frei. */
  async setImage(image: LinearImage): Promise<void> {
    const { width, height, data } = image;
    const levels = Math.floor(Math.log2(Math.max(width, height))) + 1;
    this.device.pushErrorScope('out-of-memory');
    this.device.pushErrorScope('validation');
    const texture = this.device.createTexture({
      size: [width, height],
      format: TEXTURE_FORMAT,
      mipLevelCount: levels,
      usage:
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_DST |
        GPUTextureUsage.RENDER_ATTACHMENT,
    });

    const strip = new Float16Array(width * Math.min(STRIP, height) * 4);
    for (let top = 0; top < height; top += STRIP) {
      const rows = Math.min(STRIP, height - top);
      let from = top * width * 3;
      for (let to = 0; to < width * rows * 4; to += 4) {
        strip[to] = data[from++]! / 65535;
        strip[to + 1] = data[from++]! / 65535;
        strip[to + 2] = data[from++]! / 65535;
        strip[to + 3] = 1;
      }
      this.device.queue.writeTexture(
        { texture, origin: [0, top] },
        strip,
        { bytesPerRow: width * 8 },
        [width, rows],
      );
    }
    this.buildMips(texture, levels);

    const invalid = await this.device.popErrorScope();
    const full = await this.device.popErrorScope();
    if (invalid || full) {
      texture.destroy();
      throw new Error(
        full
          ? 'Der Grafikspeicher reicht für dieses Bild nicht. Schließ andere Tabs und versuch es noch einmal.'
          : `Das Bild ließ sich nicht anzeigen (${invalid!.message}).`,
      );
    }

    this.texture?.destroy();
    this.texture = texture;
    this.bindGroup = this.device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.uniforms } },
        { binding: 1, resource: this.sampler },
        { binding: 2, resource: texture.createView() },
      ],
    });
  }

  private buildMips(texture: GPUTexture, levels: number) {
    const encoder = this.device.createCommandEncoder();
    for (let level = 1; level < levels; level++) {
      const source = texture.createView({ baseMipLevel: level - 1, mipLevelCount: 1 });
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: texture.createView({ baseMipLevel: level, mipLevelCount: 1 }),
            loadOp: 'clear',
            storeOp: 'store',
          },
        ],
      });
      pass.setPipeline(this.mipPipeline);
      pass.setBindGroup(
        0,
        this.device.createBindGroup({
          layout: this.mipPipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: this.sampler },
            { binding: 1, resource: source },
          ],
        }),
      );
      pass.draw(3);
      pass.end();
    }
    this.device.queue.submit([encoder.finish()]);
  }

  /**
   * Zeichnet den Ausschnitt. `full` ist die Bildgröße in voller Auflösung, die
   * Textur darf kleiner sein (Vorschau).
   */
  draw(view: View, full: Size) {
    if (!this.bindGroup) return;
    const surface = this.context.canvas;
    const corner = origin(view, surface);
    this.uniformData.set([corner.x, corner.y, full.width, full.height, view.scale]);
    this.device.queue.writeBuffer(this.uniforms, 0, this.uniformData);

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
    pass.setBindGroup(0, this.bindGroup);
    pass.draw(3);
    pass.end();
    this.device.queue.submit([encoder.finish()]);
  }

  destroy() {
    this.texture?.destroy();
    this.uniforms.destroy();
    this.texture = null;
    this.bindGroup = null;
  }
}
