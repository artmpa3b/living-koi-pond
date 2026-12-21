import { profiler } from '../core/profiler';
import { shaderModule } from '../core/gpu';
import type { Layout } from '../core/scene-uniforms';
import common from '../shaders/common.wgsl?raw';
import fieldsSrc from '../shaders/water_fields.wgsl?raw';

const WIDTH = 512;

/** Low-frequency fields over the water (wind, turbidity, canopy light), updated every frame. */
export class WaterFields {
  texture!: GPUTexture;
  private pipe: GPUComputePipeline;
  private sceneGroup: GPUBindGroup;
  private group!: GPUBindGroup;
  private size: [number, number] = [1, 1];

  constructor(private device: GPUDevice, sceneBuffer: GPUBuffer) {
    this.pipe = device.createComputePipeline({
      label: 'water-fields', layout: 'auto',
      compute: { module: shaderModule(device, 'water_fields', common, fieldsSrc), entryPoint: 'main' },
    });
    this.sceneGroup = device.createBindGroup({ layout: this.pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: sceneBuffer } }] });
  }

  resize(layout: Layout) {
    this.size = [WIDTH, Math.max(16, Math.round((WIDTH * layout.water.h) / layout.water.w))];
    this.texture?.destroy();
    this.texture = this.device.createTexture({
      label: 'water-fields', size: this.size, format: 'rgba8unorm',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.group = this.device.createBindGroup({ layout: this.pipe.getBindGroupLayout(1), entries: [{ binding: 0, resource: this.texture.createView() }] });
  }

  encode(enc: GPUCommandEncoder) {
    const pass = enc.beginComputePass({ label: 'water-fields', timestampWrites: profiler.tw('water-fields') });
    pass.setPipeline(this.pipe);
    pass.setBindGroup(0, this.sceneGroup);
    pass.setBindGroup(1, this.group);
    pass.dispatchWorkgroups(Math.ceil(this.size[0] / 8), Math.ceil(this.size[1] / 8));
    pass.end();
  }
}
