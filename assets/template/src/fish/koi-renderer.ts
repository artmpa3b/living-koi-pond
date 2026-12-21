import { profiler } from '../core/profiler';
import { POND } from '../config';
import { shaderModule } from '../core/gpu';
import type { Layout } from '../core/scene-uniforms';
import common from '../shaders/common.wgsl?raw';
import opticsSrc from '../shaders/water_optics.wgsl?raw';
import koiCommon from '../shaders/koi_common.wgsl?raw';
import koiSrc from '../shaders/koi.wgsl?raw';
import shadowSrc from '../shaders/koi_shadow.wgsl?raw';
import blurSrc from '../shaders/koi_shadow_blur.wgsl?raw';
import { BedClearance } from './bed-clearance';
import { buildKoiMesh } from './koi-mesh';
import { KoiSchool } from './school';

const SAMPLES = 4;
/** Softness levels of the koi shadow map (Gaussian sigma, texels); the pond blends between them. */
export const SHADOW_SIGMAS = [1.0, 3.0, 8.0] as const;
const SHADOW_RADIUS = 20;   // texels: 2.5 sigma of the widest level
// profiling only: ?ablate=koicolor,koishadow leaves those passes empty to measure their cost
const ABLATE = new URLSearchParams(location.search).get('ablate') ?? '';

export interface KoiInputs { caustics: GPUTexture; geo: GPUTexture; fields: GPUTexture; lilyShadow: GPUTexture }

/**
 * The koi: behaviour (CPU), then two GPU passes each frame:
 *  - shadow: fish silhouettes (and their depth) projected along the sun into the water rect,
 *    then blurred to three softness levels
 *  - colour: fish rendered through flat water with 4x MSAA into `color` (premultiplied) and
 *    `depth` (depth x coverage); the pond pass composites them with the wave distortion
 */
export class KoiRenderer {
  color!: GPUTexture;
  depth!: GPUTexture;
  shadow!: GPUTexture;
  private school: KoiSchool;
  private clearance: BedClearance;
  private fishBuf: GPUBuffer;
  private vbuf: GPUBuffer;
  private ibuf: GPUBuffer;
  private bodyCount: number;
  private finCount: number;
  private bodyPipe: GPURenderPipeline;
  private finPipe: GPURenderPipeline;
  private shadowPipe: GPURenderPipeline;
  private blurPipes: GPURenderPipeline[];
  private groupLayout: GPUBindGroupLayout;
  private sceneGroup: GPUBindGroup;
  private group!: GPUBindGroup;
  private shadowGroups!: GPUBindGroup[];
  private blurGroups: GPUBindGroup[] = [];
  private msColor!: GPUTexture;
  private msDepth!: GPUTexture;
  private zbuf!: GPUTexture;
  private shadowSharp!: GPUTexture;
  private shadowSize: [number, number] = [1, 1];
  private shadowPass!: GPURenderPassDescriptor;
  private blurPasses!: GPURenderPassDescriptor[];
  private colorPass!: GPURenderPassDescriptor;
  private layout!: Layout;
  private rects = new Float32Array(POND.fish.koi.length * 4);
  private shadowTemp!: GPUTexture;
  private samp: GPUSampler;

  constructor(private device: GPUDevice, private sceneBuffer: GPUBuffer) {
    const d = device;
    this.clearance = new BedClearance(d);
    this.school = new KoiSchool(this.clearance);
    this.fishBuf = d.createBuffer({ label: 'koi', size: this.school.data.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });

    const mesh = buildKoiMesh();
    this.vbuf = d.createBuffer({ label: 'koi-vertices', size: mesh.vertices.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    d.queue.writeBuffer(this.vbuf, 0, mesh.vertices);
    this.ibuf = d.createBuffer({ label: 'koi-indices', size: mesh.indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    d.queue.writeBuffer(this.ibuf, 0, mesh.indices);
    this.bodyCount = mesh.bodyIndexCount;
    this.finCount = mesh.indices.length - mesh.bodyIndexCount;

    const vertexLayout: GPUVertexBufferLayout = {
      arrayStride: 48,
      attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x4' },
        { shaderLocation: 1, offset: 16, format: 'float32x4' },
        { shaderLocation: 2, offset: 32, format: 'float32x4' },
      ],
    };
    const VF = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
    const sceneLayout = d.createBindGroupLayout({ entries: [{ binding: 0, visibility: VF, buffer: { type: 'uniform' } }] });
    this.groupLayout = d.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: VF, buffer: { type: 'read-only-storage' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 5, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      ],
    });
    const layout = d.createPipelineLayout({ bindGroupLayouts: [sceneLayout, this.groupLayout] });
    this.sceneGroup = d.createBindGroup({ layout: sceneLayout, entries: [{ binding: 0, resource: { buffer: sceneBuffer } }] });

    const module = shaderModule(d, 'koi', common, opticsSrc, koiCommon, koiSrc);
    const [ex, ey, ez] = mesh.eye;
    const constants = {
      EYE_S: ex, EYE_Y: Math.abs(ey), EYE_Z: ez,
      LILY_SHADOW: POND.lilies.shadow, LILY_PEN_BASE: POND.fish.shadow.base, LILY_PEN_SPREAD: POND.fish.shadow.spread,
    };
    const premul: GPUBlendState = {
      color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
      alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    };
    const pipe = (label: string, blend: GPUBlendState | undefined, depthWrite: boolean, cullMode: GPUCullMode) => d.createRenderPipeline({
      label, layout,
      vertex: { module, entryPoint: 'vs', buffers: [vertexLayout] },
      fragment: { module, entryPoint: 'fs', constants, targets: [{ format: 'rgba16float', blend }, { format: 'r16float', blend }] },
      primitive: { topology: 'triangle-list', cullMode },
      depthStencil: { format: 'depth16unorm', depthWriteEnabled: depthWrite, depthCompare: 'less' },
      multisample: { count: SAMPLES },
    });
    this.bodyPipe = pipe('koi-body', undefined, true, 'back');   // the far side of a body is never seen
    this.finPipe = pipe('koi-fins', premul, false, 'none');                   // fins are thin sheets

    const shadowModule = shaderModule(d, 'koi_shadow', common, koiCommon, shadowSrc);
    const max: GPUBlendComponent = { srcFactor: 'one', dstFactor: 'one', operation: 'max' };
    this.shadowPipe = d.createRenderPipeline({
      label: 'koi-shadow', layout: 'auto',
      vertex: { module: shadowModule, entryPoint: 'vsShadow', buffers: [vertexLayout] },
      fragment: { module: shadowModule, entryPoint: 'fsShadow', targets: [{ format: 'rgba16float', blend: { color: max, alpha: max } }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
    });
    const blur = shaderModule(d, 'koi_shadow_blur', blurSrc);
    const [SIG0, SIG1, SIG2] = SHADOW_SIGMAS;
    this.blurPipes = [[1, 0, 1], [0, 1, 0]].map(([x, y, first]) => d.createRenderPipeline({
      label: 'koi-shadow-blur', layout: 'auto',
      vertex: { module: blur, entryPoint: 'vsBlur' },
      fragment: {
        module: blur, entryPoint: 'fsBlur', targets: [{ format: 'rgba16float' }],
        constants: { DIR_X: x, DIR_Y: y, FIRST: first, SIG0, SIG1, SIG2, RADIUS: SHADOW_RADIUS },
      },
      primitive: { topology: 'triangle-list' },
    }));
    this.samp = d.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
  }

  /** The colour targets follow the canvas size; this is all that changes when quality adapts. */
  setRenderSize(width: number, height: number) {
    const d = this.device;
    for (const t of [this.color, this.depth, this.msColor, this.msDepth, this.zbuf]) t?.destroy();
    const RA = GPUTextureUsage.RENDER_ATTACHMENT;
    const TB = GPUTextureUsage.TEXTURE_BINDING;
    this.color = d.createTexture({ label: 'koi-color', size: [width, height], format: 'rgba16float', usage: RA | TB });
    this.depth = d.createTexture({ label: 'koi-depth', size: [width, height], format: 'r16float', usage: RA | TB });
    this.msColor = d.createTexture({ label: 'koi-color-ms', size: [width, height], format: 'rgba16float', usage: RA, sampleCount: SAMPLES });
    this.msDepth = d.createTexture({ label: 'koi-depth-ms', size: [width, height], format: 'r16float', usage: RA, sampleCount: SAMPLES });
    this.zbuf = d.createTexture({ label: 'koi-z', size: [width, height], format: 'depth16unorm', usage: RA, sampleCount: SAMPLES });
    // pass descriptors are built once here, not every frame
    this.colorPass = {
      label: 'koi',
      timestampWrites: profiler.tw('koi'),
      colorAttachments: [
        { view: this.msColor.createView(), resolveTarget: this.color.createView(), loadOp: 'clear', storeOp: 'discard', clearValue: { r: 0, g: 0, b: 0, a: 0 } },
        { view: this.msDepth.createView(), resolveTarget: this.depth.createView(), loadOp: 'clear', storeOp: 'discard', clearValue: { r: 0, g: 0, b: 0, a: 0 } },
      ],
      depthStencilAttachment: { view: this.zbuf.createView(), depthLoadOp: 'clear', depthClearValue: 1, depthStoreOp: 'discard' },
    };
  }

  /** Everything tied to the pond's layout: behaviour bounds, bed clearance, the shadow map. */
  resize(layout: Layout, inputs: KoiInputs) {
    const d = this.device;
    this.layout = layout;
    this.school.setLayout(layout);
    this.clearance.update(layout, inputs.geo);

    for (const t of [this.shadow, this.shadowSharp, this.shadowTemp]) t?.destroy();
    const RA = GPUTextureUsage.RENDER_ATTACHMENT;
    const TB = GPUTextureUsage.TEXTURE_BINDING;

    // the shadow map covers the water rect at a fixed size per texel, whatever the window shape
    const texel = POND.fish.shadow.texel;
    const sw = Math.min(2048, Math.max(64, Math.round(layout.water.w / texel)));
    const sh = Math.min(2048, Math.max(64, Math.round(layout.water.h / texel)));
    this.shadowSize = [sw, sh];
    this.shadowSharp = d.createTexture({ label: 'koi-shadow-sharp', size: [sw, sh], format: 'rgba16float', usage: RA | TB });
    this.shadowTemp = d.createTexture({ label: 'koi-shadow-temp', size: [sw, sh], format: 'rgba16float', usage: RA | TB });
    this.shadow = d.createTexture({ label: 'koi-shadow', size: [sw, sh], format: 'rgba16float', usage: RA | TB });
    const clear = { r: 0, g: 0, b: 0, a: 0 };
    const target = (t: GPUTexture, name: 'koi-shadow' | 'koi-shadow-blur' | null): GPURenderPassDescriptor => ({
      label: t.label,
      timestampWrites: name ? profiler.tw(name) : undefined,
      colorAttachments: [{ view: t.createView(), loadOp: 'clear', storeOp: 'store', clearValue: clear }],
    });
    this.shadowPass = target(this.shadowSharp, 'koi-shadow');
    this.blurPasses = [target(this.shadowTemp, 'koi-shadow-blur'), target(this.shadow, null)];

    this.group = d.createBindGroup({
      layout: this.groupLayout,
      entries: [
        { binding: 0, resource: { buffer: this.fishBuf } },
        { binding: 1, resource: this.samp },
        { binding: 2, resource: inputs.caustics.createView() },
        { binding: 3, resource: inputs.geo.createView() },
        { binding: 4, resource: inputs.fields.createView() },
        { binding: 5, resource: inputs.lilyShadow.createView() },
      ],
    });
    this.shadowGroups = [
      d.createBindGroup({ layout: this.shadowPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: this.sceneBuffer } }] }),
      d.createBindGroup({ layout: this.shadowPipe.getBindGroupLayout(1), entries: [{ binding: 0, resource: { buffer: this.fishBuf } }] }),
    ];
    this.blurGroups = [this.shadowSharp, this.shadowTemp].map((src, i) => d.createBindGroup({
      layout: this.blurPipes[i].getBindGroupLayout(0),
      entries: [{ binding: 0, resource: src.createView() }],
    }));
  }

  /** For inspection: each koi's head, depth and speed (in the pond, from the middle of the view), and the part of the view they swim in. */
  heads() {
    const b = this.school.viewBounds, o = this.school.origin;
    return { halfW: b.halfW, halfH: b.halfH, x: o.x, y: o.y, koi: this.school.fish.map(f => ({ x: f.x + o.x, y: f.y + o.y, depth: f.depth, speed: f.speed, joints: f.joints.map(j => [j.x + o.x, j.y + o.y]) })) };
  }

  /** The koi themselves, for what reacts to them (the water lilies). */
  get swimmers() { return this.school.fish; }

  /** A touch on the water at (x, y) in the pond (m): the koi come over. */
  lure(x: number, y: number) { this.school.lure(x, y); }

  update(dt: number) {
    if (!this.school.count) return;
    this.school.update(dt);
    this.device.queue.writeBuffer(this.fishBuf, 0, this.school.data);
  }

  /**
   * Where each fish can leave a shadow in the map, in texels: its outline projected along the
   * sun, grown by the fins and the widest blur. Only these rectangles are blurred.
   */
  private shadowRects() {
    const [sw, sh] = this.shadowSize;
    const { water } = this.layout;
    const b = this.school.shadowBounds;
    const pad = SHADOW_RADIUS + 2;
    const r = this.rects;
    for (let i = 0; i < this.school.count; i++) {
      const x0 = Math.max(0, Math.floor(((b[i * 4] - water.x) / water.w) * sw) - pad);
      const y0 = Math.max(0, Math.floor(((b[i * 4 + 1] - water.y) / water.h) * sh) - pad);
      const x1 = Math.min(sw, Math.ceil(((b[i * 4 + 2] - water.x) / water.w) * sw) + pad);
      const y1 = Math.min(sh, Math.ceil(((b[i * 4 + 3] - water.y) / water.h) * sh) + pad);
      r[i * 4] = x0; r[i * 4 + 1] = y0; r[i * 4 + 2] = Math.max(0, x1 - x0); r[i * 4 + 3] = Math.max(0, y1 - y0);
    }
  }

  encode(enc: GPUCommandEncoder) {
    const n = ABLATE.includes('koishadow') ? 0 : this.school.count;
    const sp = enc.beginRenderPass(this.shadowPass);
    if (n) {
      sp.setPipeline(this.shadowPipe);
      sp.setBindGroup(0, this.shadowGroups[0]);
      sp.setBindGroup(1, this.shadowGroups[1]);
      sp.setVertexBuffer(0, this.vbuf);
      sp.setIndexBuffer(this.ibuf, 'uint32');
      sp.drawIndexed(this.bodyCount + this.finCount, n);
    }
    sp.end();
    if (n) this.shadowRects();
    for (let p = 0; p < 2; p++) {
      const bp = enc.beginRenderPass(this.blurPasses[p]);
      bp.setPipeline(this.blurPipes[p]);
      bp.setBindGroup(0, this.blurGroups[p]);
      for (let i = 0; i < n; i++) {
        const w = this.rects[i * 4 + 2], h = this.rects[i * 4 + 3];
        if (w < 1 || h < 1) continue;
        bp.setScissorRect(this.rects[i * 4], this.rects[i * 4 + 1], w, h);
        bp.draw(3);
      }
      bp.end();
    }

    const pass = enc.beginRenderPass(this.colorPass);
    if (this.school.count && !ABLATE.includes('koicolor')) {
      pass.setBindGroup(0, this.sceneGroup);
      pass.setBindGroup(1, this.group);
      pass.setVertexBuffer(0, this.vbuf);
      pass.setIndexBuffer(this.ibuf, 'uint32');
      pass.setPipeline(this.bodyPipe);
      pass.drawIndexed(this.bodyCount, n);
      pass.setPipeline(this.finPipe);
      pass.drawIndexed(this.finCount, n, this.bodyCount);
    }
    pass.end();
  }
}
