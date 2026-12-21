import { POND } from '../config';
import { SHADOW_SIGMAS } from '../fish/koi-renderer';
import { profiler } from '../core/profiler';
import { shaderModule } from '../core/gpu';
import common from '../shaders/common.wgsl?raw';
import opticsSrc from '../shaders/water_optics.wgsl?raw';
import pondSrc from '../shaders/pond.wgsl?raw';

export interface PondInputs {
  surface: GPUTexture;
  geo: GPUTexture;
  albedo: GPUTexture;
  light: GPUTexture;
  caustics: GPUTexture;       // softened
  causticsSharp: GPUTexture;
  fields: GPUTexture;
  koi: GPUTexture;            // premultiplied koi colour
  koiDepth: GPUTexture;
  koiShadow: GPUTexture;
  lily: GPUTexture;           // premultiplied colour of the water lilies
  lilyShadow: GPUTexture;
}

/** Full-screen pass: refraction, water optics, surface reflection, tone mapping. */
export class PondRenderer {
  private pipe: GPURenderPipeline;
  private sceneGroup: GPUBindGroup;
  private group!: GPUBindGroup;
  private samp: GPUSampler;

  constructor(private device: GPUDevice, format: GPUTextureFormat, sceneBuffer: GPUBuffer) {
    const module = shaderModule(device, 'pond', common, opticsSrc, pondSrc);
    this.pipe = device.createRenderPipeline({
      label: 'pond', layout: 'auto',
      vertex: { module, entryPoint: 'vsFull' },
      fragment: {
        module, entryPoint: 'fs', targets: [{ format }],
        constants: {
          KOI_SHADOW: POND.fish.shadow.strength,
          KOI_SKY: POND.fish.shadow.sky,
          KOI_PEN_BASE: POND.fish.shadow.base,
          KOI_PEN_SPREAD: POND.fish.shadow.spread,
          KOI_SIG0: SHADOW_SIGMAS[0], KOI_SIG1: SHADOW_SIGMAS[1], KOI_SIG2: SHADOW_SIGMAS[2],
          LILY_SHADOW: POND.lilies.shadow, LILY_SKY: POND.lilies.sky,
          GRADE_GAMMA: POND.grade.gamma, GRADE_SATURATION: POND.grade.saturation, VIGNETTE: POND.grade.vignette,
          SHADOW_R: POND.grade.shadowTint[0], SHADOW_G: POND.grade.shadowTint[1], SHADOW_B: POND.grade.shadowTint[2],
        },
      },
      primitive: { topology: 'triangle-list' },
    });
    this.sceneGroup = device.createBindGroup({ layout: this.pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: sceneBuffer } }] });
    this.samp = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
  }

  bind(i: PondInputs) {
    this.group = this.device.createBindGroup({
      layout: this.pipe.getBindGroupLayout(1),
      entries: [
        { binding: 0, resource: i.surface.createView() }, { binding: 1, resource: i.geo.createView() },
        { binding: 2, resource: i.albedo.createView() }, { binding: 3, resource: i.light.createView() },
        { binding: 4, resource: i.caustics.createView() }, { binding: 5, resource: this.samp },
        { binding: 6, resource: i.causticsSharp.createView() },
        { binding: 7, resource: i.fields.createView() },
        { binding: 8, resource: i.koi.createView() },
        { binding: 9, resource: i.koiDepth.createView() },
        { binding: 10, resource: i.koiShadow.createView() },
        { binding: 11, resource: i.lily.createView() },
        { binding: 12, resource: i.lilyShadow.createView() },
      ],
    });
  }

  encode(enc: GPUCommandEncoder, target: GPUTextureView) {
    const pass = enc.beginRenderPass({
      label: 'pond',
      timestampWrites: profiler.tw('pond'),
      colorAttachments: [{ view: target, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } }],
    });
    pass.setPipeline(this.pipe);
    pass.setBindGroup(0, this.sceneGroup);
    pass.setBindGroup(1, this.group);
    pass.draw(3);
    pass.end();
  }
}
