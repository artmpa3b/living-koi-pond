import { POND } from '../config';
import { profiler } from '../core/profiler';
import { shaderModule } from '../core/gpu';
import type { Layout } from '../core/scene-uniforms';
import common from '../shaders/common.wgsl?raw';
import opticsSrc from '../shaders/water_optics.wgsl?raw';
import lilyCommon from '../shaders/lily_common.wgsl?raw';
import lilySrc from '../shaders/lily.wgsl?raw';
import shadowSrc from '../shaders/lily_shadow.wgsl?raw';
import { LilyField } from './lily-field';

export interface LilyInputs { surface: GPUTexture; fields: GPUTexture }
type Swimmers = Parameters<LilyField['update']>[2];

/**
 * The water lilies: where they float (CPU, lily-field.ts), then two small GPU passes a frame:
 *  - shadow: their outlines, already softened, into a map over the water rect, read by the
 *    pond and koi shaders at the spot where a sun ray entered the water
 *  - colour: one quad per leaf and flower into `color` (premultiplied), which the pond pass
 *    lays over the finished water
 * With the lilies switched off both textures are a single empty texel and nothing is drawn.
 */
export class LilyRenderer {
  color!: GPUTexture;
  shadow!: GPUTexture;
  private field = new LilyField();
  private buf!: GPUBuffer;
  private pipe: GPURenderPipeline;
  private shadowPipe: GPURenderPipeline;
  private sceneGroups: GPUBindGroup[];
  private group!: GPUBindGroup;
  private shadowGroup!: GPUBindGroup;
  private colorPass!: GPURenderPassDescriptor;
  private shadowPass!: GPURenderPassDescriptor;
  private samp: GPUSampler;

  constructor(private device: GPUDevice, sceneBuffer: GPUBuffer) {
    const d = device;
    const module = shaderModule(d, 'lily', common, opticsSrc, lilyCommon, lilySrc);
    this.pipe = d.createRenderPipeline({
      label: 'lily', layout: 'auto',
      vertex: { module, entryPoint: 'vs' },
      fragment: {
        module, entryPoint: 'fs',
        targets: [{
          format: 'rgba16float',
          blend: {
            color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
            alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
          },
        }],
      },
      primitive: { topology: 'triangle-list' },
    });
    const shadowModule = shaderModule(d, 'lily_shadow', common, opticsSrc, lilyCommon, shadowSrc);
    // shades add up as light is lost: what one leaf lets through, the next takes its share of
    const lose: GPUBlendComponent = { srcFactor: 'one', dstFactor: 'one-minus-src', operation: 'add' };
    this.shadowPipe = d.createRenderPipeline({
      label: 'lily-shadow', layout: 'auto',
      vertex: { module: shadowModule, entryPoint: 'vsShadow' },
      fragment: { module: shadowModule, entryPoint: 'fsShadow', targets: [{ format: 'rgba8unorm', blend: { color: lose, alpha: lose } }] },
      primitive: { topology: 'triangle-list' },
    });
    this.sceneGroups = [this.pipe, this.shadowPipe].map(p => d.createBindGroup({
      layout: p.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: sceneBuffer } }],
    }));
    this.samp = d.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
  }

  /** Everything tied to the pond's layout: where the groups float, their shadow map. */
  resize(layout: Layout, inputs: LilyInputs) {
    const d = this.device;
    const stage = layout.stage;
    this.field.setView(stage.halfW, stage.halfH, stage.x, stage.y);
    this.buf?.destroy();
    this.buf = d.createBuffer({ label: 'lilies', size: this.field.data.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    d.queue.writeBuffer(this.buf, 0, this.field.data);

    this.shadow?.destroy();
    const texel = POND.lilies.texel, some = this.field.count > 0;
    const sw = some ? Math.min(2048, Math.max(64, Math.round(layout.water.w / texel))) : 1;
    const sh = some ? Math.min(2048, Math.max(64, Math.round(layout.water.h / texel))) : 1;
    this.shadow = d.createTexture({ label: 'lily-shadow', size: [sw, sh], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    this.shadowPass = {
      label: 'lily-shadow',
      timestampWrites: profiler.tw('lily-shadow'),
      colorAttachments: [{ view: this.shadow.createView(), loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 0 } }],
    };
    const shared: GPUBindGroupEntry[] = [
      { binding: 0, resource: { buffer: this.buf } },
      { binding: 1, resource: this.samp },
      { binding: 2, resource: inputs.surface.createView() },
    ];
    this.group = d.createBindGroup({ layout: this.pipe.getBindGroupLayout(1), entries: [...shared, { binding: 3, resource: inputs.fields.createView() }] });
    this.shadowGroup = d.createBindGroup({ layout: this.shadowPipe.getBindGroupLayout(1), entries: shared });
  }

  /** The colour layer follows the canvas size; this is all that changes when quality adapts. */
  setRenderSize(width: number, height: number) {
    this.color?.destroy();
    const size = this.field.count > 0 ? [width, height] : [1, 1];
    this.color = this.device.createTexture({ label: 'lily-color', size, format: 'rgba16float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    this.colorPass = {
      label: 'lily',
      timestampWrites: profiler.tw('lily'),
      colorAttachments: [{ view: this.color.createView(), loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 0 } }],
    };
  }

  update(dt: number, time: number, fish: Swimmers) {
    if (!this.field.count) return;
    this.field.update(dt, time, fish);
    this.device.queue.writeBuffer(this.buf, 0, this.field.data);
  }

  encode(enc: GPUCommandEncoder) {
    const n = this.field.count;
    if (!n) return;
    const sp = enc.beginRenderPass(this.shadowPass);
    sp.setPipeline(this.shadowPipe);
    sp.setBindGroup(0, this.sceneGroups[1]);
    sp.setBindGroup(1, this.shadowGroup);
    sp.draw(6, n);
    sp.end();
    const cp = enc.beginRenderPass(this.colorPass);
    cp.setPipeline(this.pipe);
    cp.setBindGroup(0, this.sceneGroups[0]);
    cp.setBindGroup(1, this.group);
    cp.draw(6, n);
    cp.end();
  }

  /** For inspection (?stats). */
  list() { return this.field.list(); }
}
