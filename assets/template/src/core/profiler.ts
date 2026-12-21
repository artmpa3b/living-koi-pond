/**
 * Optional measuring. ?stats shows the overlay (core/stats-overlay.ts); ?gputime also prints
 * GPU time per pass to the console and keeps averages in `window.gpuTimes`, with audit
 * counters. Both use timestamp queries when the browser offers them. Without either, every
 * call here returns at once: nothing is measured in normal use.
 */
const NAMES = ['water-fields', 'water-surface', 'caustics-land', 'caustics', 'caustics-blur', 'lily-shadow', 'lily', 'koi-shadow', 'koi-shadow-blur', 'koi', 'pond'] as const;
type PassName = typeof NAMES[number];

const query = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
export const wantGpuTime = query.has('gputime');
export const wantStats = query.has('stats');
/** True when anything is being measured at all. */
export const measuring = wantGpuTime || wantStats;

class Profiler {
  private set: GPUQuerySet | null = null;
  private resolveBuf!: GPUBuffer;
  private readBuf!: GPUBuffer;
  private busy = false;
  private sums = new Map<string, number>();
  private frames = 0;
  /** The latest measurements, for the overlay. */
  readonly live = { gpuMs: null as number | null, cpuFrameMs: 0, cpuKoiMs: 0 };

  // frame pacing: intervals between animation frames, summarised every 3 s
  private lastNow = 0;
  private ints: number[] = [];
  interval(now: number) {
    if (!wantGpuTime) return;
    this.auditFrame();
    if (this.lastNow) this.ints.push(now - this.lastNow);
    this.lastNow = now;
    if (this.ints.length >= 180) {
      const s = this.ints.slice().sort((a, b) => a - b);
      const mean = s.reduce((a, b) => a + b, 0) / s.length;
      const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
      (globalThis as unknown as { pacing: unknown }).pacing = {
        fps: +(1000 / mean).toFixed(1), p50: +s[90].toFixed(1), p95: +s[171].toFixed(1), max: +s[179].toFixed(1),
        over20: s.filter(x => x > 20).length, heapMB: mem ? +(mem.usedJSHeapSize / 1e6).toFixed(2) : null,
      };
      this.ints.length = 0;
    }
  }

  private cpuSum = [0, 0]; private cpuN = 0;
  cpu(koi: number, frame: number) {
    this.live.cpuKoiMs = koi; this.live.cpuFrameMs = frame;
    if (!wantGpuTime) return;
    this.cpuSum[0] += koi; this.cpuSum[1] += frame;
    if (++this.cpuN >= 60) {
      (globalThis as unknown as { cpuTimes: unknown }).cpuTimes = { koiUpdate: +(this.cpuSum[0] / 60).toFixed(3), frame: +(this.cpuSum[1] / 60).toFixed(3) };
      this.cpuSum = [0, 0]; this.cpuN = 0;
    }
  }

  /** Audit counters (only with ?gputime): textures alive, draw calls and triangles per frame. */
  private audit(device: GPUDevice) {
    const BPP: Record<string, number> = { rgba16float: 8, r16float: 2, r32float: 4, rgba8unorm: 4, depth16unorm: 2, rgba32float: 16, bgra8unorm: 4 };
    const live = new Map<GPUTexture, { label: string; w: number; h: number; format: string; samples: number; mb: number }>();
    const create = device.createTexture.bind(device);
    device.createTexture = (desc: GPUTextureDescriptor) => {
      const t = create(desc);
      const size = desc.size as number[];
      const samples = desc.sampleCount ?? 1;
      const mb = (size[0] * size[1] * (BPP[desc.format] ?? 4) * samples) / 1e6;
      live.set(t, { label: desc.label ?? '?', w: size[0], h: size[1], format: desc.format, samples, mb: +mb.toFixed(2) });
      const destroy = t.destroy.bind(t);
      t.destroy = () => { live.delete(t); destroy(); };
      return t;
    };
    const g = globalThis as unknown as { gpuAudit: unknown };
    const counts = { draws: 0, triangles: 0, dispatches: 0, frames: 0 };
    const rp = GPURenderPassEncoder.prototype;
    const drawIndexed = rp.drawIndexed, draw = rp.draw;
    rp.drawIndexed = function (n: number, inst = 1, ...rest: number[]) { counts.draws++; counts.triangles += (n / 3) * inst; return drawIndexed.call(this, n, inst, ...rest); };
    rp.draw = function (n: number, inst = 1, ...rest: number[]) { counts.draws++; counts.triangles += (n / 3) * inst; return draw.call(this, n, inst, ...rest); };
    const cp = GPUComputePassEncoder.prototype;
    const dispatch = cp.dispatchWorkgroups;
    cp.dispatchWorkgroups = function (...a: [number, number?, number?]) { counts.dispatches++; return dispatch.apply(this, a); };
    this.auditFrame = () => {
      if (++counts.frames < 120) return;
      const textures = [...live.values()];
      g.gpuAudit = {
        drawsPerFrame: counts.draws / counts.frames, trianglesPerFrame: Math.round(counts.triangles / counts.frames),
        computeDispatchesPerFrame: counts.dispatches / counts.frames,
        textureMB: +textures.reduce((a, t) => a + t.mb, 0).toFixed(1), textures,
      };
      counts.draws = counts.triangles = counts.dispatches = counts.frames = 0;
    };
  }
  private auditFrame: () => void = () => {};

  init(device: GPUDevice) {
    if (wantGpuTime) this.audit(device);
    if (!measuring || !device.features.has('timestamp-query')) return;
    const n = NAMES.length * 2;
    this.set = device.createQuerySet({ type: 'timestamp', count: n });
    this.resolveBuf = device.createBuffer({ size: n * 8, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
    this.readBuf = device.createBuffer({ size: n * 8, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  }

  tw(name: PassName): GPUComputePassTimestampWrites | undefined {
    if (!this.set) return undefined;
    const i = NAMES.indexOf(name);
    return { querySet: this.set, beginningOfPassWriteIndex: i * 2, endOfPassWriteIndex: i * 2 + 1 };
  }

  endFrame(enc: GPUCommandEncoder) {
    if (!this.set || this.busy) return;
    enc.resolveQuerySet(this.set, 0, NAMES.length * 2, this.resolveBuf, 0);
    enc.copyBufferToBuffer(this.resolveBuf, 0, this.readBuf, 0, NAMES.length * 16);
  }

  afterSubmit() {
    if (!this.set || this.busy) return;
    this.busy = true;
    this.readBuf.mapAsync(GPUMapMode.READ).then(() => {
      const t = new BigInt64Array(this.readBuf.getMappedRange().slice(0));
      this.readBuf.unmap();
      // span: first pass begin to last pass end = how long the GPU worked on this frame
      // (the passes overlap on a tile-based GPU, so their own times add up to more than this)
      let lo = 0n, hi = 0n;
      for (let i = 0; i < NAMES.length; i++) {
        const a = t[i * 2], b = t[i * 2 + 1];
        if (a === 0n || b === 0n) continue;
        if (lo === 0n || a < lo) lo = a;
        if (b > hi) hi = b;
      }
      const span = Number(hi - lo) / 1e6;
      if (span > 0 && span < 1000) this.live.gpuMs = span;
      if (!wantGpuTime) { this.busy = false; return; }
      this.sums.set('span', (this.sums.get('span') ?? 0) + span);
      NAMES.forEach((name, i) => {
        const ms = Number(t[i * 2 + 1] - t[i * 2]) / 1e6;
        if (ms >= 0 && ms < 100) this.sums.set(name, (this.sums.get(name) ?? 0) + ms);
      });
      if (++this.frames >= 30) {
        const avg: Record<string, number> = {};
        let total = 0;
        for (const [k, v] of this.sums) { avg[k] = +(v / this.frames).toFixed(3); if (k !== 'span') total += v / this.frames; }
        avg.total = +total.toFixed(3);
        (globalThis as unknown as { gpuTimes: unknown }).gpuTimes = avg;
        console.log('[gpu ms]', JSON.stringify(avg));
        this.sums.clear(); this.frames = 0;
      }
      this.busy = false;
    }).catch(() => { this.busy = false; });
  }
}

export const profiler = new Profiler();
