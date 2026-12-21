import { POND } from '../config';

const deg = Math.PI / 180;
type V3 = [number, number, number];

export function refract(i: V3, n: V3, eta: number): V3 {
  const d = i[0] * n[0] + i[1] * n[1] + i[2] * n[2];
  const k = 1 - eta * eta * (1 - d * d);
  const s = eta * d + Math.sqrt(k);
  return [eta * i[0] - s * n[0], eta * i[1] - s * n[1], eta * i[2] - s * n[2]];
}

export interface Rect { x: number; y: number; w: number; h: number }

/** World layout that follows the canvas aspect: what the camera sees and what must be simulated. */
export class Layout {
  aspect = 1;
  tanHalfFov = POND.camera.viewHalfShort / POND.camera.height;  // vertical, set per aspect
  world: Rect = { x: 0, y: 0, w: 1, h: 1 };  // bed and caustics
  water: Rect = { x: 0, y: 0, w: 1, h: 1 };  // surface waves
  /**
   * The part of the view the koi swim in and the plants float in (m, measured from the middle
   * of the view): all of it, unless the page keeps a share of it clear for its text.
   */
  stage = { x: 0, y: 0, halfW: 1, halfH: 1 };
  private inset = [0, 0, 0, 0];   // left, right, top, bottom, as shares of the view

  /** Keeps these shares of the view clear of koi and plants, from each edge. False if nothing changed. */
  setInsets(left = 0, right = 0, top = 0, bottom = 0) {
    const next = [left, right, top, bottom].map(v => Math.min(0.6, Math.max(0, v)));
    if (next.every((v, i) => Math.abs(v - this.inset[i]) < 1e-4)) return false;
    this.inset = next;
    this.place();
    return true;
  }

  private place() {
    const halfH = POND.camera.viewHalfShort / Math.min(1, this.aspect), halfW = halfH * this.aspect;
    const [l, r, t, b] = this.inset;
    const x0 = halfW * (2 * l - 1), x1 = halfW * (1 - 2 * r), y0 = halfH * (2 * b - 1), y1 = halfH * (1 - 2 * t);
    this.stage = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, halfW: (x1 - x0) / 2, halfH: (y1 - y0) / 2 };
  }

  update(aspect: number) {
    this.aspect = aspect;
    // keep the shorter screen side at a constant span, so stones read the same size on any screen
    const halfH = POND.camera.viewHalfShort / Math.min(1, aspect);
    this.tanHalfFov = halfH / POND.camera.height;
    // Rays at the screen corners keep travelling outwards under water, so the bed must
    // extend past the visible surface by (deepest point) * tan(refracted corner angle).
    const tanAir = this.tanHalfFov * Math.hypot(aspect, 1);
    const sinW = tanAir / Math.hypot(1, tanAir) / POND.ior;
    const reach = (POND.depth.base + POND.depth.variation) * (sinW / Math.sqrt(1 - sinW * sinW));
    const hy = halfH + reach + POND.bedMargin;
    const hx = halfH * aspect + reach + POND.bedMargin;
    this.world = { x: -hx, y: -hy, w: 2 * hx, h: 2 * hy };
    const m = POND.waterMargin;
    this.water = { x: -hx - m, y: -hy - m, w: 2 * (hx + m), h: 2 * (hy + m) };
    this.place();
  }
}

/** The `Scene` uniform shared by every shader (see common.wgsl). */
export class SceneUniforms {
  readonly buffer: GPUBuffer;
  private data = new Float32Array(36);

  constructor(private device: GPUDevice) {
    this.buffer = device.createBuffer({ label: 'scene', size: this.data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  }

  write(width: number, height: number, layout: Layout, time: number, dt: number) {
    const { sun, depth, ior, extinction, scattering, exposure, camera } = POND;
    const el = sun.elevation * deg, az = sun.azimuth * deg;
    const toSun: V3 = [Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el)];
    const inWater = refract([-toSun[0], -toSun[1], -toSun[2]], [0, 0, 1], 1 / ior);
    const d = this.data;
    d.set([width, height, 1 / width, 1 / height], 0);
    d.set([0, 0, camera.height, layout.tanHalfFov], 4);
    d.set([layout.aspect, time, dt, exposure], 8);
    d.set([...toSun, sun.intensity], 12);
    d.set([...inWater, 0], 16);
    d.set([...extinction, scattering], 20);
    d.set([layout.world.x, layout.world.y, layout.world.w, layout.world.h], 24);
    d.set([layout.water.x, layout.water.y, layout.water.w, layout.water.h], 28);
    d.set([depth.base, depth.variation, depth.stoneMax, ior], 32);
    this.device.queue.writeBuffer(this.buffer, 0, d);
  }
}
