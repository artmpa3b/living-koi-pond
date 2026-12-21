import { profiler } from '../core/profiler';
import { POND } from '../config';
import { shaderModule } from '../core/gpu';
import type { Layout } from '../core/scene-uniforms';
import common from '../shaders/common.wgsl?raw';
import causticsSrc from '../shaders/caustics.wgsl?raw';
import blurSrc from '../shaders/caustics_blur.wgsl?raw';

const GRID_X = 760;
const TEX_X = 1400;

/**
 * Light focused on the bed by the moving surface, in bed space.
 *  sharp: the raw physical caustics
 *  texture: the same, softened by forward scattering (what most of the shading uses)
 */
export class Caustics {
  sharp!: GPUTexture;
  texture!: GPUTexture;
  private temp!: GPUTexture;
  private landPipe: GPUComputePipeline;
  private pipe: GPURenderPipeline;
  private blurPipes: GPUComputePipeline[];
  private land!: GPUTexture;
  private grid: [number, number] = [1, 1];
  private landGroups: GPUBindGroup[] = [];
  private samp: GPUSampler;
  private index!: GPUBuffer;
  private indexCount = 0;
  private gridBuf: GPUBuffer;
  private groups: GPUBindGroup[] = [];
  private blurGroups: GPUBindGroup[] = [];
  private texSize: [number, number] = [1, 1];
  private sharpView!: GPUTextureView;

  constructor(private device: GPUDevice, private sceneBuffer: GPUBuffer) {
    const module = shaderModule(device, 'caustics', common, causticsSrc);
    this.gridBuf = device.createBuffer({ label: 'caustic-grid', size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const add: GPUBlendComponent = { srcFactor: 'one', dstFactor: 'one', operation: 'add' };
    this.landPipe = device.createComputePipeline({ label: 'caustics-land', layout: 'auto', compute: { module, entryPoint: 'landMain' } });
    this.pipe = device.createRenderPipeline({
      label: 'caustics', layout: 'auto',
      vertex: { module, entryPoint: 'vs' },
      fragment: { module, entryPoint: 'fs', targets: [{ format: 'rgba16float', blend: { color: add, alpha: add } }] },
      primitive: { topology: 'triangle-list' },
    });
    this.samp = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
    const blur = shaderModule(device, 'caustics_blur', blurSrc);
    this.blurPipes = [[1, 0], [0, 1]].map(([x, y]) => device.createComputePipeline({
      label: 'caustics-blur', layout: 'auto',
      compute: { module: blur, entryPoint: 'main', constants: { DIR_X: x, DIR_Y: y, SIGMA: POND.caustics.blurTexels } },
    }));
  }

  resize(layout: Layout, surface: GPUTexture, bedGeo: GPUTexture) {
    const d = this.device;
    const gx = GRID_X, gy = Math.max(16, Math.round((GRID_X * layout.water.h) / layout.water.w));
    d.queue.writeBuffer(this.gridBuf, 0, new Uint32Array([gx, gy, 0, 0]));
    const idx = new Uint32Array((gx - 1) * (gy - 1) * 6);
    let o = 0;
    for (let y = 0; y < gy - 1; y++) for (let x = 0; x < gx - 1; x++) {
      const a = y * gx + x;
      idx.set([a, a + 1, a + gx, a + gx, a + 1, a + gx + 1], o); o += 6;
    }
    this.grid = [gx, gy];
    this.land?.destroy();
    this.land = d.createTexture({ label: 'caustics-land', size: [gx, gy], format: 'rgba32float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
    this.index?.destroy();
    this.index = d.createBuffer({ label: 'caustic-index', size: idx.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    d.queue.writeBuffer(this.index, 0, idx);
    this.indexCount = idx.length;

    const tw = TEX_X, th = Math.max(64, Math.round((tw * layout.world.h) / layout.world.w));
    this.texSize = [tw, th];
    for (const t of [this.sharp, this.temp, this.texture]) t?.destroy();
    this.sharp = d.createTexture({ label: 'caustics-sharp', size: [tw, th], format: 'rgba16float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    const storage = GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING;
    this.temp = d.createTexture({ label: 'caustics-temp', size: [tw, th], format: 'rgba16float', usage: storage });
    this.texture = d.createTexture({ label: 'caustics-soft', size: [tw, th], format: 'rgba16float', usage: storage });

    const samp = this.samp;
    const scene = (layout: GPUBindGroupLayout) => d.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: this.sceneBuffer } }] });
    this.landGroups = [scene(this.landPipe.getBindGroupLayout(0)), d.createBindGroup({
      layout: this.landPipe.getBindGroupLayout(1),
      entries: [
        { binding: 0, resource: surface.createView() }, { binding: 1, resource: bedGeo.createView() },
        { binding: 2, resource: samp }, { binding: 3, resource: { buffer: this.gridBuf } },
        { binding: 4, resource: this.land.createView() },
      ],
    })];
    this.groups = [scene(this.pipe.getBindGroupLayout(0)), d.createBindGroup({
      layout: this.pipe.getBindGroupLayout(1),
      entries: [{ binding: 3, resource: { buffer: this.gridBuf } }, { binding: 5, resource: this.land.createView() }],
    })];
    const pass = (p: GPUComputePipeline, from: GPUTexture, to: GPUTexture) => d.createBindGroup({
      layout: p.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: from.createView() }, { binding: 1, resource: to.createView() }, { binding: 2, resource: samp }],
    });
    this.blurGroups = [pass(this.blurPipes[0], this.sharp, this.temp), pass(this.blurPipes[1], this.temp, this.texture)];
    this.sharpView = this.sharp.createView();
  }

  encode(enc: GPUCommandEncoder) {
    const lp = enc.beginComputePass({ label: 'caustics-land', timestampWrites: profiler.tw('caustics-land') });
    lp.setPipeline(this.landPipe);
    lp.setBindGroup(0, this.landGroups[0]);
    lp.setBindGroup(1, this.landGroups[1]);
    lp.dispatchWorkgroups(Math.ceil(this.grid[0] / 8), Math.ceil(this.grid[1] / 8));
    lp.end();
    const rp = enc.beginRenderPass({
      timestampWrites: profiler.tw('caustics'),
      label: 'caustics',
      colorAttachments: [{ view: this.sharpView, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 0 } }],
    });
    rp.setIndexBuffer(this.index, 'uint32');
    rp.setPipeline(this.pipe);
    rp.setBindGroup(0, this.groups[0]);
    rp.setBindGroup(1, this.groups[1]);
    rp.drawIndexed(this.indexCount);
    rp.end();
    const cp = enc.beginComputePass({ label: 'caustics-blur', timestampWrites: profiler.tw('caustics-blur') });
    for (let i = 0; i < 2; i++) {
      cp.setPipeline(this.blurPipes[i]);
      cp.setBindGroup(0, this.blurGroups[i]);
      cp.dispatchWorkgroups(Math.ceil(this.texSize[0] / 8), Math.ceil(this.texSize[1] / 8));
    }
    cp.end();
  }
}
