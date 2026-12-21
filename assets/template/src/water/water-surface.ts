import { profiler } from '../core/profiler';
import { POND } from '../config';
import { shaderModule } from '../core/gpu';
import type { Layout } from '../core/scene-uniforms';
import common from '../shaders/common.wgsl?raw';
import surfaceSrc from '../shaders/water_surface.wgsl?raw';

function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A sheltered pond's wave spectrum: a handful of long, gentle swells and a broad spread of
 * shorter waves, with real gravity-capillary dispersion. Short waves are weaker than long ones
 * so they shift the light around softly instead of focusing it into a hard net; the finest
 * detail comes from non-periodic noise in the shader.
 */
function waveSpectrum(): Float32Array {
  const w = POND.waves;
  const rnd = mulberry32(w.seed);
  const out = new Float32Array(w.count * 8);
  for (let i = 0; i < w.count; i++) {
    const f = (i + rnd()) / w.count;
    const lambda = w.minWavelength * Math.pow(w.maxWavelength / w.minWavelength, f);
    const k = (2 * Math.PI) / lambda;
    const gauss = (rnd() + rnd() + rnd() - 1.5) * 1.15;
    const back = rnd() < 0.3 ? Math.PI : 0;                 // ripples reflected from the banks
    const ang = ((w.windAngle + gauss * w.spread) * Math.PI) / 180 + back;
    const omega = Math.sqrt(9.81 * k + (0.074 / 1000) * k * k * k) * w.timeScale;
    // steepness falls off towards short waves (a*k ~ lambda^0.35)
    const steep = w.steepness * (0.5 + rnd()) * Math.pow(lambda / w.maxWavelength, 0.25);
    out.set([Math.cos(ang), Math.sin(ang), k, omega, steep / k, rnd() * Math.PI * 2, 0, 0], i * 8);
  }
  return out;
}

const TOUCHES = 8;   // as many touches as water_surface.wgsl keeps rings for

/** Surface height and slope, recomputed every frame on the GPU (height pass, then slope pass). */
export class WaterSurface {
  texture!: GPUTexture;           // rgba16float: height, dh/dx, dh/dy
  private height!: GPUTexture;    // r32float scratch height
  private heightPipe: GPUComputePipeline;
  private slopePipe: GPUComputePipeline;
  private waves: GPUBuffer;
  private heightGroups!: GPUBindGroup[];
  private slopeGroups!: GPUBindGroup[];
  private size: [number, number] = [1, 1];
  // touches on the water: the last few, each a ring packet the height pass adds
  private touches: GPUBuffer;
  private touchData = new Float32Array(8 + TOUCHES * 4);
  private touchList: number[][] = [];   // x, y, time, height
  private touchDirty = true;

  constructor(private device: GPUDevice, private sceneBuffer: GPUBuffer) {
    const module = shaderModule(device, 'water_surface', common, surfaceSrc);
    this.heightPipe = device.createComputePipeline({ label: 'water-height', layout: 'auto', compute: { module, entryPoint: 'heightMain' } });
    this.slopePipe = device.createComputePipeline({ label: 'water-slope', layout: 'auto', compute: { module, entryPoint: 'slopeMain' } });
    const spectrum = waveSpectrum();
    this.waves = device.createBuffer({ label: 'waves', size: spectrum.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.waves, 0, spectrum);
    this.touches = device.createBuffer({ label: 'touches', size: this.touchData.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  }

  /** Rings start spreading from (x, y) (m) at `time` (s); `strength` 1 is a firm touch. */
  touch(x: number, y: number, time: number, strength = 1) {
    if (this.touchList.length === TOUCHES) this.touchList.shift();   // the oldest has all but died away
    this.touchList.push([x, y, time, POND.touch.height * strength]);
    this.touchDirty = true;
  }

  /** Forgets the touches whose rings have died away, and tells the GPU when the list has changed. */
  private writeTouches(time: number) {
    const life = POND.touch.life, n = this.touchList.length;
    // (a clock that has gone back, as after a reload of the scene, forgets them all)
    this.touchList = this.touchList.filter(t => time - t[2] < life && time >= t[2]);
    if (!this.touchDirty && this.touchList.length === n) return;
    this.touchDirty = false;
    const d = this.touchData, c = POND.touch;
    d.fill(0);
    d.set([c.speed, (2 * Math.PI) / c.wavelength, c.fade, c.life, this.touchList.length], 0);
    this.touchList.forEach((t, i) => d.set(t, 8 + i * 4));
    this.device.queue.writeBuffer(this.touches, 0, d);
  }

  resize(layout: Layout) {
    const d = this.device;
    const w = POND.waves.resolution;
    const h = Math.max(64, Math.round((w * layout.water.h) / layout.water.w));
    this.size = [w, h];
    this.texture?.destroy();
    this.height?.destroy();
    const usage = GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING;
    this.height = d.createTexture({ label: 'water-height', size: this.size, format: 'r32float', usage });
    this.texture = d.createTexture({ label: 'water-surface', size: this.size, format: 'rgba16float', usage });
    const scene = (p: GPUComputePipeline) => d.createBindGroup({ layout: p.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: this.sceneBuffer } }] });
    this.heightGroups = [scene(this.heightPipe), d.createBindGroup({
      layout: this.heightPipe.getBindGroupLayout(1),
      entries: [{ binding: 0, resource: { buffer: this.waves } }, { binding: 1, resource: this.height.createView() },
        { binding: 4, resource: { buffer: this.touches } }],
    })];
    this.slopeGroups = [scene(this.slopePipe), d.createBindGroup({
      layout: this.slopePipe.getBindGroupLayout(1),
      entries: [{ binding: 2, resource: this.height.createView() }, { binding: 3, resource: this.texture.createView() }],
    })];
  }

  encode(enc: GPUCommandEncoder, time: number) {
    this.writeTouches(time);
    const pass = enc.beginComputePass({ label: 'water-surface', timestampWrites: profiler.tw('water-surface') });
    const [x, y] = [Math.ceil(this.size[0] / 8), Math.ceil(this.size[1] / 8)];
    pass.setPipeline(this.heightPipe);
    pass.setBindGroup(0, this.heightGroups[0]);
    pass.setBindGroup(1, this.heightGroups[1]);
    pass.dispatchWorkgroups(x, y);
    pass.setPipeline(this.slopePipe);
    pass.setBindGroup(0, this.slopeGroups[0]);
    pass.setBindGroup(1, this.slopeGroups[1]);
    pass.dispatchWorkgroups(x, y);
    pass.end();
  }
}
