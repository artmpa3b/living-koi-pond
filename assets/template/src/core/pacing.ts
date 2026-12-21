/**
 * Frame pacing and adaptive quality.
 *
 * Pacing. A frame that takes a little longer than the screen's refresh interval is shown for
 * two intervals, the next one for one, and the motion judders even though the average rate
 * looks fine. So the pond draws at one steady rate the hardware holds: every refresh on a
 * 60 Hz screen, every second refresh on a 120 Hz or 144 Hz one.
 *
 * Quality. If frames still arrive late, the picture is drawn with fewer pixels (the view stays
 * the same, it only gets a little softer), a step at a time, and goes back up once there has
 * been headroom for a while. A step up that brings the lateness back is remembered and not
 * tried again for a couple of minutes; and if lowering the resolution does not help at all,
 * the cause lies elsewhere (a background page, say) and the resolution is put back.
 */
const MIN_INTERVAL = 11;       // ms: never draw faster than ~90 frames a second
const MIN_SCALE = 0.55;        // of the configured resolution, per side
const STEP = 0.9;
const RATES = [60, 72, 75, 90, 100, 120, 144, 165, 240];   // common screen refresh rates, Hz
const WINDOW = 90;

export class Pacer {
  /** Resolution scale per side, 0.55 .. 1. */
  scale = 1;
  onScale: (scale: number) => void = () => {};
  /** For inspection: the steady rate being held and how many frames came late. */
  readonly stats = { refreshMs: 0, everyNth: 1, late: 0, frames: 0, scale: 1 };

  private deltas = new Float64Array(WINDOW);
  private sorted = new Float64Array(WINDOW);
  private count = 0;
  private lastTick = 0;
  private refresh = 1000 / 60;
  private lastDraw = 0;
  private late = 0;
  private frames = 0;
  private windowStart = 0;
  private quietUntil = 0;
  private ceiling = 1;
  private ceilingUntil = 0;
  private raisedAt = -1;
  private goodSince = 0;
  private drops = 0;         // steps down in a row
  private dropFrom = 1;      // the scale before that run began
  private dropShare = 0;     // and how many frames were late then
  private holdUntil = 0;

  constructor(private adaptive: boolean, private limit: boolean) {}

  /** Call on every animation frame; true when this one should be drawn. */
  tick(now: number): boolean {
    // the screen's refresh interval: a low quantile of the gaps between animation frames
    // (most gaps are one refresh; late ones are longer, jittery ones a little shorter),
    // snapped to the nearest common refresh rate
    if (this.lastTick) {
      const d = now - this.lastTick;
      if (d > 2 && d < 60) {
        this.deltas[this.count++ % WINDOW] = d;
        if (this.count >= 30 && this.count % 30 === 0) {
          const n = Math.min(this.count, WINDOW);
          const s = this.sorted;
          s.set(this.deltas);
          const part = s.subarray(0, n).sort();
          let r = part[Math.floor(n * 0.3)];
          for (let i = 0; i < RATES.length; i++) if (Math.abs(r - 1000 / RATES[i]) < 0.06 * r) r = 1000 / RATES[i];
          this.refresh = r;
        }
      }
    }
    this.lastTick = now;

    const every = this.limit ? Math.max(1, Math.ceil(MIN_INTERVAL / this.refresh - 0.08)) : 1;
    const target = this.refresh * every;
    const since = now - this.lastDraw;
    if (this.lastDraw && since < target - this.refresh * 0.4) return false;   // not this refresh
    this.lastDraw = now;
    this.stats.refreshMs = +this.refresh.toFixed(2); this.stats.everyNth = every;

    if (!this.windowStart || since > 250 || document.hidden) {
      // first frame, or the page was in the background: start counting afresh
      this.windowStart = now; this.late = 0; this.frames = 0; this.goodSince = now;
      return true;
    }
    this.frames++;
    if (since > target + this.refresh * 0.6) this.late++;   // shown at least one refresh too late
    if (now - this.windowStart >= 2000) {
      const share = this.late / this.frames;
      this.stats.late = this.late; this.stats.frames = this.frames;
      this.windowStart = now; this.late = 0; this.frames = 0;
      if (share > 0.02) this.goodSince = now;
      if (this.adaptive && now >= this.quietUntil) this.adapt(now, share);
    }
    return true;
  }

  private adapt(now: number, lateShare: number) {
    if (lateShare > 0.08 && this.scale > MIN_SCALE && now >= this.holdUntil) {
      if (this.drops === 0) { this.dropFrom = this.scale; this.dropShare = lateShare; }
      else if (this.drops >= 3 && lateShare > 0.85 * this.dropShare) {
        // three steps down changed nothing, so the lateness is not about pixels (a page in the
        // background is slowed down by the browser, for one): go back up and leave it alone
        this.drops = 0; this.holdUntil = now + 30000; this.raisedAt = -1;
        this.set(this.dropFrom, now);
        return;
      }
      this.drops++;
      if (this.raisedAt >= 0 && now - this.raisedAt < 8000) {
        // the last step up was too much: stay below it for a while
        this.ceiling = this.scale * STEP; this.ceilingUntil = now + 120000;
      }
      this.set(Math.max(MIN_SCALE, this.scale * STEP), now);
      this.raisedAt = -1;
    } else if (lateShare <= 0.02 && this.scale < 1 && now - this.goodSince > 5000) {
      this.drops = 0;
      const limit = now < this.ceilingUntil ? this.ceiling : 1;
      const next = Math.min(limit, this.scale / STEP);
      if (next > this.scale * 1.02) { this.set(next, now); this.raisedAt = now; }
      this.goodSince = now;
    }
  }

  private set(scale: number, now: number) {
    this.scale = scale; this.stats.scale = +scale.toFixed(3);
    this.quietUntil = now + 2500;   // let the new size settle before judging it
    this.windowStart = 0;
    this.onScale(scale);
  }
}
