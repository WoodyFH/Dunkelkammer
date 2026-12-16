import { FROM_REC2020, type DisplaySpace } from '../color/spaces.ts';
import { FilmProcessor } from '../film/gpu.ts';
import type { FilmSetup } from '../film/setup.ts';
import { vignetteGain, type Vignette } from '../raw/dng.ts';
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

/** 'film' ist der Abzug, 'neutral' die RAW-Entwicklung ohne Film. */
export type Show = 'film' | 'neutral';

export interface Picture {
  image: LinearImage;
  vignette: Vignette | null;
}

interface Layer {
  texture: GPUTexture;
  bindGroup: GPUBindGroup;
  uniforms: GPUBuffer;
}

/** Hält das lineare Bild und den Abzug als Texturen und zeigt sie mit Zoom. */
export class Renderer {
  private layers: Record<Show, Layer> | null = null;
  private film: FilmProcessor | null = null;
  private readonly context: GPUCanvasContext;
  private readonly pipeline: GPURenderPipeline;
  private readonly mipPipeline: GPURenderPipeline;
  private readonly sampler: GPUSampler;
  private readonly toDisplay: Record<Show, number[]>;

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
    // Der Abzug liegt schon im Ausgabefarbraum, nur das Neutrale wird gewandelt.
    this.toDisplay = {
      film: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      neutral: [...FROM_REC2020[space]],
    };
  }

  static async create(canvas: HTMLCanvasElement, space: DisplaySpace): Promise<Renderer> {
    return new Renderer(await requestDevice(), canvas, space);
  }

  get lost(): Promise<GPUDeviceLostInfo> {
    return this.device.lost;
  }

  /**
   * Lädt das lineare Bild, rechnet daraus den Abzug und ersetzt die alten
   * Texturen.
   */
  async setImage({ image, vignette }: Picture, setup: FilmSetup): Promise<void> {
    const { width, height } = image;
    this.device.pushErrorScope('out-of-memory');
    this.device.pushErrorScope('validation');

    const neutral = this.createTexture(width, height, GPUTextureUsage.COPY_DST);
    this.upload(neutral, image, vignette);
    const film = this.createTexture(width, height, GPUTextureUsage.STORAGE_BINDING);
    if (this.film) this.film.update(setup);
    else this.film = await FilmProcessor.create(this.device, setup);
    await this.film.developImage(neutral, film);
    this.buildMips(neutral);
    this.buildMips(film);

    const invalid = await this.device.popErrorScope();
    const full = await this.device.popErrorScope();
    if (invalid || full) {
      neutral.destroy();
      film.destroy();
      throw new Error(
        full
          ? 'Der Grafikspeicher reicht für dieses Bild nicht. Schließ andere Tabs und versuch es noch einmal.'
          : `Das Bild ließ sich nicht entwickeln (${invalid!.message}).`,
      );
    }

    this.releaseLayers();
    this.layers = { film: this.layer(film), neutral: this.layer(neutral) };
  }

  private createTexture(width: number, height: number, usage: number): GPUTexture {
    return this.device.createTexture({
      size: [width, height],
      format: TEXTURE_FORMAT,
      mipLevelCount: Math.floor(Math.log2(Math.max(width, height))) + 1,
      usage: usage | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
    });
  }

  /** Schreibt in Streifen, die Randaufhellung wird dabei gleich eingerechnet. */
  private upload(texture: GPUTexture, image: LinearImage, vignette: Vignette | null) {
    const { width, height, data } = image;
    const gain = vignette && vignetteGain(vignette, width, height);
    const strip = new Float16Array(width * Math.min(STRIP, height) * 4);
    for (let top = 0; top < height; top += STRIP) {
      const rows = Math.min(STRIP, height - top);
      let from = top * width * 3;
      let to = 0;
      for (let y = top; y < top + rows; y++) {
        for (let x = 0; x < width; x++) {
          const scale = gain ? gain(x, y) / 65535 : 1 / 65535;
          strip[to++] = data[from++]! * scale;
          strip[to++] = data[from++]! * scale;
          strip[to++] = data[from++]! * scale;
          strip[to++] = 1;
        }
      }
      this.device.queue.writeTexture(
        { texture, origin: [0, top] },
        strip,
        { bytesPerRow: width * 8 },
        [width, rows],
      );
    }
  }

  private layer(texture: GPUTexture): Layer {
    const uniforms = this.device.createBuffer({
      size: 80,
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

  private releaseLayers() {
    for (const layer of Object.values(this.layers ?? {})) {
      layer.texture.destroy();
      layer.uniforms.destroy();
    }
    this.layers = null;
  }

  private buildMips(texture: GPUTexture) {
    const levels = texture.mipLevelCount;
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
  draw(view: View, full: Size, show: Show) {
    const layer = this.layers?.[show];
    if (!layer) return;
    const surface = this.context.canvas;
    const corner = origin(view, surface);
    // Uniforms: Ecke, Bildgröße, Maßstab, dann die Matrix ab Float 8.
    const data = new Float32Array(20);
    data.set([corner.x, corner.y, full.width, full.height, view.scale]);
    const m = this.toDisplay[show];
    for (let column = 0; column < 3; column++) {
      for (let row = 0; row < 3; row++) data[8 + column * 4 + row] = m[row * 3 + column]!;
    }
    this.device.queue.writeBuffer(layer.uniforms, 0, data);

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
    pass.setBindGroup(0, layer.bindGroup);
    pass.draw(3);
    pass.end();
    this.device.queue.submit([encoder.finish()]);
  }

  destroy() {
    this.releaseLayers();
    this.film?.destroy();
    this.film = null;
  }
}
