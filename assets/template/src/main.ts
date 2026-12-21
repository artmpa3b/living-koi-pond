import { DEBUG, POND } from './config';
import { initGpu } from './core/gpu';
import { profiler, wantStats } from './core/profiler';
import type { StatsOverlay } from './core/stats-overlay';
import { PondScene } from './pond-scene';
import { Pacer } from './core/pacing';
import { initHero } from './ui/hero';

// a page laid over the pond is there from the start, whatever becomes of the pond
const hero = initHero();

async function start() {
  const canvas = document.getElementById('pond') as HTMLCanvasElement;
  const gpu = await initGpu(canvas);
  const scene = new PondScene(gpu);

  const pacer = new Pacer(DEBUG.adaptive, DEBUG.limit);
  (globalThis as unknown as { pondPacing: unknown }).pondPacing = pacer.stats;
  // sharp on high-density screens, but within a pixel budget so big windows stay smooth
  const size = (scale: number): [number, number] => {
    const css = window.innerWidth * window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, POND.maxPixelRatio, Math.sqrt(POND.maxPixels / css)) * scale;
    return [Math.max(2, Math.round(window.innerWidth * dpr)), Math.max(2, Math.round(window.innerHeight * dpr))];
  };
  let pending = 0;
  let viewW = 0, viewH = 0;
  const resize = () => {
    if (window.innerWidth === viewW && window.innerHeight === viewH && pending) return;
    viewW = window.innerWidth; viewH = window.innerHeight;
    const [w, h] = size(pacer.scale);
    canvas.width = w; canvas.height = h;
    // (the bed is always generated for full sharpness; the text column keeps its part of the view)
    scene.resize(w, h, size(1)[1], hero.insets());
    pending = 1;
  };
  resize();
  hero.onStage = () => scene.setStage(hero.insets());
  // a click or a tap on the water: rings spread from it and the koi come over (the page's links
  // and buttons lie above the canvas and keep their own clicks)
  let touched = -1e9;
  canvas.addEventListener('pointerdown', e => {
    if (!e.isPrimary || e.button !== 0 || e.timeStamp - touched < 140) return;
    touched = e.timeStamp;
    scene.touch(e.clientX / window.innerWidth, e.clientY / window.innerHeight);
  });
  // adaptive quality changes only the number of pixels drawn; nothing is regenerated
  pacer.onScale = scale => {
    const [w, h] = size(scale);
    canvas.width = w; canvas.height = h;
    scene.setRenderSize(w, h);
  };
  // the bed is regenerated on resize, so wait until the window settles
  let timer = 0;
  window.addEventListener('resize', () => { clearTimeout(timer); timer = window.setTimeout(resize, 150); });

  // ?stats: a small overlay with frame rate and timings; its code is fetched only then
  let stats: StatsOverlay | null = null;
  if (wantStats) {
    import('./core/stats-overlay').then(m => {
      stats = new m.StatsOverlay(profiler.live, () => `${canvas.width} × ${canvas.height}  (scale ${pacer.scale.toFixed(2)})`);
    });
    (globalThis as unknown as { pondKoi: unknown }).pondKoi = () => scene.koiHeads();
    (globalThis as unknown as { pondLilies: unknown }).pondLilies = () => scene.lilyList();
    (globalThis as unknown as { pondTouch: unknown }).pondTouch = (u: number, v: number) => scene.touch(u, v);
  }

  const t0 = performance.now();
  let last = 0, shown = false;
  const loop = (now: number) => {
    requestAnimationFrame(loop);
    if (!pacer.tick(now)) return;
    const t = Math.min(DEBUG.freezeAt, (now - t0) / 1000);
    const dt = Math.min(0.1, Math.max(0, t - last));
    last = t;
    scene.frame(t, dt);
    if (!shown && t > 0.25) { shown = true; hero.ready(); }   // the pond first, then the page's words
    profiler.interval(now);
    if (stats) stats.frame(now);
  };
  requestAnimationFrame(loop);
}

start().catch(err => {
  console.error(err);
  hero.ready();
  const msg = document.createElement('div');
  msg.className = 'gpu-error';
  msg.textContent = `${err instanceof Error ? err.message : err} This pond needs a browser with WebGPU (recent Chrome, Edge or Safari).`;
  document.body.appendChild(msg);
});
