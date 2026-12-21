import { POND } from '../config';
import { shaderModule } from '../core/gpu';
import type { Layout, Rect } from '../core/scene-uniforms';
import src from '../shaders/bed_clearance.wgsl?raw';

const GX = 96;

/**
 * The highest point of the bed over a coarse grid, read back from the GPU once per resize, so the
 * fish (simulated on the CPU) keep their bellies above the tallest stones.
 */
export class BedClearance {
  private tops: Float32Array | null = null;
  private gx = GX;
  private gy = 1;
  private rect: Rect = { x: 0, y: 0, w: 1, h: 1 };
  private generation = 0;
  private module: GPUShaderModule;

  constructor(private device: GPUDevice) {
    this.module = shaderModule(device, 'bed_clearance', src);
  }

  update(layout: Layout, geo: GPUTexture) {
    const d = this.device;
    const gen = ++this.generation;
    const gx = GX, gy = Math.max(8, Math.round((GX * layout.world.h) / layout.world.w));
    const pipe = d.createComputePipeline({
      label: 'bed-clearance', layout: 'auto',
      compute: { module: this.module, entryPoint: 'main', constants: { GX: gx, GY: gy } },
    });
    const size = gx * gy * 4;
    const out = d.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    const read = d.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const enc = d.createCommandEncoder({ label: 'bed-clearance' });
    const pass = enc.beginComputePass();
    pass.setPipeline(pipe);
    pass.setBindGroup(0, d.createBindGroup({
      layout: pipe.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: geo.createView() }, { binding: 1, resource: { buffer: out } }],
    }));
    pass.dispatchWorkgroups(Math.ceil(gx / 8), Math.ceil(gy / 8));
    pass.end();
    enc.copyBufferToBuffer(out, 0, read, 0, size);
    d.queue.submit([enc.finish()]);
    const rect = { ...layout.world };
    read.mapAsync(GPUMapMode.READ).then(() => {
      if (gen === this.generation) {
        this.tops = new Float32Array(read.getMappedRange().slice(0));
        this.gx = gx; this.gy = gy; this.rect = rect;
      }
      read.unmap(); read.destroy(); out.destroy();
    }).catch(() => { out.destroy(); });
  }

  /** Highest bed point (z, metres, negative) within about 5 cm of (x, y). */
  topAt(x: number, y: number): number {
    if (!this.tops) return -(POND.depth.base - POND.depth.variation) + POND.depth.stoneMax;
    const { rect, gx, gy, tops } = this;
    const cx = Math.floor(((x - rect.x) / rect.w) * gx);
    const cy = Math.floor(((y - rect.y) / rect.h) * gy);
    let top = -10;
    for (let j = cy - 1; j <= cy + 1; j++) for (let i = cx - 1; i <= cx + 1; i++) {
      const ii = Math.min(gx - 1, Math.max(0, i)), jj = Math.min(gy - 1, Math.max(0, j));
      top = Math.max(top, tops[jj * gx + ii]);
    }
    return top;
  }
}
