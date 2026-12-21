import { POND } from '../config';
import { shaderModule } from '../core/gpu';
import type { Layout } from '../core/scene-uniforms';
import common from '../shaders/common.wgsl?raw';
import generateSrc from '../shaders/bed_generate.wgsl?raw';
import lightSrc from '../shaders/bed_light.wgsl?raw';

/**
 * The pond floor, generated on the GPU once per resize:
 *  - geo:    normal.xyz + height (m), filterable, used for ray marching and lighting
 *  - albedo: sqrt-encoded colour of stones, sand and algae
 *  - light:  ambient occlusion + soft sun visibility
 */
export class PondBed {
  geo!: GPUTexture;
  albedo!: GPUTexture;
  light!: GPUTexture;
  private height!: GPUTexture;
  private genPipe: GPUComputePipeline;
  private lightPipe: GPUComputePipeline;

  constructor(private device: GPUDevice, private sceneBuffer: GPUBuffer) {
    this.genPipe = device.createComputePipeline({
      label: 'bed-generate', layout: 'auto',
      compute: { module: shaderModule(device, 'bed_generate', common, generateSrc), entryPoint: 'main' },
    });
    this.lightPipe = device.createComputePipeline({
      label: 'bed-light', layout: 'auto',
      compute: { module: shaderModule(device, 'bed_light', common, lightSrc), entryPoint: 'main' },
    });
  }

  /** Texel density follows the screen so stones stay crisp without wasting memory. */
  generate(layout: Layout, canvasHeight: number) {
    const d = this.device;
    const perMetre = canvasHeight / (layout.tanHalfFov * 2 * POND.camera.height) * 1.1;
    let h = Math.ceil(layout.world.h * perMetre);
    let w = Math.ceil(layout.world.w * perMetre);
    const limit = Math.min(4096, d.limits.maxTextureDimension2D);
    const k = Math.min(1, limit / w, 2600 / h);
    w = Math.max(64, Math.floor(w * k)); h = Math.max(64, Math.floor(h * k));

    for (const t of [this.height, this.geo, this.albedo, this.light]) t?.destroy();
    const tex = (format: GPUTextureFormat, label: string) => d.createTexture({
      label, size: [w, h], format, usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.height = tex('r32float', 'bed-height');
    this.geo = tex('rgba16float', 'bed-geo');
    this.albedo = tex('rgba8unorm', 'bed-albedo');
    this.light = tex('rgba8unorm', 'bed-light');

    const scene = (p: GPUComputePipeline) => d.createBindGroup({ layout: p.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: this.sceneBuffer } }] });
    const enc = d.createCommandEncoder({ label: 'bed' });
    const pass = enc.beginComputePass();
    pass.setPipeline(this.genPipe);
    pass.setBindGroup(0, scene(this.genPipe));
    pass.setBindGroup(1, d.createBindGroup({
      layout: this.genPipe.getBindGroupLayout(1),
      entries: [{ binding: 0, resource: this.height.createView() }, { binding: 1, resource: this.albedo.createView() }],
    }));
    pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8));
    pass.setPipeline(this.lightPipe);
    pass.setBindGroup(0, scene(this.lightPipe));
    pass.setBindGroup(1, d.createBindGroup({
      layout: this.lightPipe.getBindGroupLayout(1),
      entries: [
        { binding: 0, resource: this.height.createView() },
        { binding: 1, resource: this.geo.createView() },
        { binding: 2, resource: this.light.createView() },
      ],
    }));
    pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8));
    pass.end();
    d.queue.submit([enc.finish()]);
    // the height was only needed to derive normals and light: free its memory
    this.height.destroy();
  }
}
