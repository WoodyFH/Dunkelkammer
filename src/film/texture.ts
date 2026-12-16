/** Bilder als rgba16float-Texturen mit Mip-Stufen im linearen Licht. */

/** Halbiert eine Mip-Stufe. */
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

const FORMAT: GPUTextureFormat = 'rgba16float';
/** Zeilen je Schreibvorgang, hält den Zwischenpuffer klein. */
const STRIP = 256;

export function createImageTexture(
  device: GPUDevice,
  width: number,
  height: number,
  usage: number,
): GPUTexture {
  return device.createTexture({
    size: [width, height],
    format: FORMAT,
    mipLevelCount: Math.floor(Math.log2(Math.max(width, height))) + 1,
    usage: usage | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
  });
}

/**
 * Schreibt RGB-Werte in Stufe 0. `scale` bringt die Werte auf 1 = Weiß, `gain`
 * rechnet je Pixel eine Verstärkung ein (Randaufhellung).
 */
export function writeImage(
  device: GPUDevice,
  texture: GPUTexture,
  data: ArrayLike<number>,
  scale: number,
  gain?: ((x: number, y: number) => number) | null,
) {
  const { width, height } = texture;
  const strip = new Float16Array(width * Math.min(STRIP, height) * 4);
  for (let top = 0; top < height; top += STRIP) {
    const rows = Math.min(STRIP, height - top);
    let from = top * width * 3;
    let to = 0;
    for (let y = top; y < top + rows; y++) {
      for (let x = 0; x < width; x++) {
        const factor = gain ? gain(x, y) * scale : scale;
        strip[to++] = data[from++]! * factor;
        strip[to++] = data[from++]! * factor;
        strip[to++] = data[from++]! * factor;
        strip[to++] = 1;
      }
    }
    device.queue.writeTexture(
      { texture, origin: [0, top] },
      strip,
      { bytesPerRow: width * 8 },
      [width, rows],
    );
  }
}

const mipPipelines = new WeakMap<GPUDevice, { pipeline: GPURenderPipeline; sampler: GPUSampler }>();

export function buildMips(device: GPUDevice, texture: GPUTexture) {
  let mips = mipPipelines.get(device);
  if (!mips) {
    const module = device.createShaderModule({ code: MIP_SHADER });
    mips = {
      pipeline: device.createRenderPipeline({
        layout: 'auto',
        vertex: { module, entryPoint: 'fullscreen' },
        fragment: { module, entryPoint: 'halve', targets: [{ format: FORMAT }] },
      }),
      sampler: device.createSampler({ magFilter: 'linear', minFilter: 'linear' }),
    };
    mipPipelines.set(device, mips);
  }

  const encoder = device.createCommandEncoder();
  for (let level = 1; level < texture.mipLevelCount; level++) {
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: texture.createView({ baseMipLevel: level, mipLevelCount: 1 }),
          loadOp: 'clear',
          storeOp: 'store',
        },
      ],
    });
    pass.setPipeline(mips.pipeline);
    pass.setBindGroup(
      0,
      device.createBindGroup({
        layout: mips.pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: mips.sampler },
          {
            binding: 1,
            resource: texture.createView({ baseMipLevel: level - 1, mipLevelCount: 1 }),
          },
        ],
      }),
    );
    pass.draw(3);
    pass.end();
  }
  device.queue.submit([encoder.finish()]);
}
