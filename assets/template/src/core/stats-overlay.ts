/**
 * Optional performance overlay (?stats in the address). This module is loaded only then, so a
 * normal visit neither downloads nor runs any of it.
 *
 * It keeps the last ten seconds of frame times in a ring and repaints a few lines of text
 * twice a second; per frame it stores one number.
 */
export interface StatsSource {
  /** GPU time of a recent frame in ms; null where the browser offers no timestamp queries. */
  gpuMs: number | null;
  /** JavaScript time of the last frame in ms: all of it, and the koi update alone. */
  cpuFrameMs: number;
  cpuKoiMs: number;
}

const RING = 600;

export class StatsOverlay {
  private el: HTMLPreElement;
  private times = new Float32Array(RING);
  private stamps = new Float64Array(RING);
  private sorted = new Float32Array(RING);
  private count = 0;
  private last = 0;
  private nextPaint = 0;
  private gpu = 0; private cpu = 0; private koi = 0;   // smoothed

  constructor(private source: StatsSource, private size: () => string) {
    const el = document.createElement('pre');
    el.setAttribute('aria-hidden', 'true');
    el.style.cssText = 'position:fixed;left:12px;top:12px;margin:0;padding:10px 12px;border-radius:8px;'
      + 'background:rgba(12,18,10,.72);color:#e6efdc;font:12px/1.55 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;'
      + 'font-variant-numeric:tabular-nums;pointer-events:none;white-space:pre;z-index:10';
    el.textContent = 'measuring…';
    document.body.appendChild(el);
    this.el = el;
  }

  /** Call once per drawn frame, with the time of its animation frame. */
  frame(now: number) {
    if (this.last) {
      const i = this.count++ % RING;
      this.times[i] = now - this.last;
      this.stamps[i] = now;
    }
    this.last = now;
    const s = this.source;
    const k = this.count < 2 ? 1 : 0.08;
    if (s.gpuMs !== null) this.gpu += (s.gpuMs - this.gpu) * k;
    this.cpu += (s.cpuFrameMs - this.cpu) * k;
    this.koi += (s.cpuKoiMs - this.koi) * k;
    if (now >= this.nextPaint && this.count > 5) { this.nextPaint = now + 500; this.paint(now); }
  }

  private paint(now: number) {
    const n = Math.min(this.count, RING);
    // the last half second for the rate, two seconds for the average, ten for the spikes
    let fpsSum = 0, fpsN = 0, avgSum = 0, avgN = 0, m = 0;
    for (let i = 0; i < n; i++) {
      const age = now - this.stamps[i], d = this.times[i];
      if (age <= 500) { fpsSum += d; fpsN++; }
      if (age <= 2000) { avgSum += d; avgN++; }
      if (age <= 10000) this.sorted[m++] = d;
    }
    const win = this.sorted.subarray(0, m).sort();
    const median = win[m >> 1] || 0, p95 = win[Math.min(m - 1, Math.floor(m * 0.95))] || 0, worst = win[m - 1] || 0;
    // a spike: a frame that took half as long again as the usual one
    const limit = Math.max(median * 1.5, median + 4);
    let spikes = 0;
    for (let i = m - 1; i >= 0 && win[i] > limit; i--) spikes++;
    const f = (v: number, d = 1) => v.toFixed(d).padStart(6);
    const gpu = this.source.gpuMs === null ? '   n/a  (no timestamp queries in this browser)' : `${f(this.gpu, 2)} ms`;
    this.el.textContent =
      `FPS          ${f(fpsN ? 1000 / (fpsSum / fpsN) : 0)}\n` +
      `Frame time   ${f(avgN ? avgSum / avgN : 0)} ms avg   ${p95.toFixed(1)} ms p95\n` +
      `Spikes, 10 s ${String(spikes).padStart(6)}      worst ${worst.toFixed(1)} ms\n` +
      `GPU frame    ${gpu}\n` +
      `CPU update   ${f(this.cpu, 2)} ms      koi ${this.koi.toFixed(2)} ms\n` +
      `Canvas       ${this.size()}`;
  }
}
