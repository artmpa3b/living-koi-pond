// How far the body bends. Healthy: headToTailBend max about 45 degrees, bentOver45 0.00 %,
// sharpestJoint max about 20 degrees. More than that reads as a snake or a ribbon.
// usage: node run.mjs <project> bend [aspect]
import { KoiSchool } from '@pond/fish/school';
import { POND } from '@pond/config';
const aspect = Number(process.argv[2] ?? 16 / 9);
const dt = 1 / 60, T = 15 * 60; const seeds = [119, 11, 222, 3333];
const total: number[] = [], kink: number[] = [], slip: number[] = [], tailOff: number[] = [], body: number[] = [], chord: number[] = [], radius: number[] = [], turnRate: number[] = [];
const plans = [0, 0, 0, 0];
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
for (const seed of seeds) {
  (POND as any).fish.seed = seed;
  const school = new KoiSchool({ topAt: () => -0.47 } as any);
  school.setLayout({ aspect } as any);
  const F = school.fish as any[]; const prev = F.map(f => [f.x, f.y]); let step = 0;
  const hist = F.map(f => [f.x, f.y, f.x, f.y]);
  F.forEach(f => { if ('cornered' in f) { const plan = f.planNext.bind(f); f.planNext = (a: any, b: any) => { f.cornered = 0; plan(a, b); plans[f.cornered]++; }; } });
  for (let t = 0; t < T; t += dt) {
    school.update(dt); step++;
    F.forEach((f, i) => {
      const dx = f.x - prev[i][0], dy = f.y - prev[i][1]; prev[i][0] = f.x; prev[i][1] = f.y;
      if (step % 6) return;
      const J = f.joints;
      const dir = (a: number, b: number) => Math.atan2(J[a].y - J[b].y, J[a].x - J[b].x);
      // how far the head's real motion is from where the head points
      if (Math.hypot(dx, dy) > 1e-5) slip.push(Math.abs(wrap(Math.atan2(dy, dx) - dir(0, 4))));
      // the real course of the head over the last two tenths of a second: how tightly it turns
      const h = hist[i], ax = h[2] - h[0], ay = h[3] - h[1], bx = f.x - h[2], by = f.y - h[3], bl = Math.hypot(bx, by);
      if (bl > 1e-4 && Math.hypot(ax, ay) > 1e-4) { const d = Math.abs(wrap(Math.atan2(by, bx) - Math.atan2(ay, ax))); radius.push(bl / Math.max(d, 1e-4)); turnRate.push(d / 0.1); }
      h[0] = h[2]; h[1] = h[3]; h[2] = f.x; h[3] = f.y;
      let sum = 0, mx = 0, pa = 0;
      for (let k = 0; k < 7; k++) { const a = dir(k * 4, k * 4 + 4); if (k) { const d = Math.abs(wrap(a - pa)); sum += d; if (d > mx) mx = d; } pa = a; }
      total.push(sum); kink.push(mx);
      body.push(Math.abs(wrap(dir(27, 31) - dir(0, 4))));
      chord.push(Math.hypot(J[0].x - J[31].x, J[0].y - J[31].y) / f.len);
      const hx = Math.cos(dir(0, 4)), hy = Math.sin(dir(0, 4));
      tailOff.push(Math.abs((J[31].x - J[0].x) * hy - (J[31].y - J[0].y) * hx) / f.len);
    });
  }
}
const q = (a: number[], p: number) => { const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
const deg = (r: number) => Math.round(r * 180 / Math.PI);
const share = (a: number[], f: (x: number) => boolean) => (100 * a.filter(f).length / a.length).toFixed(2) + '%';
console.log(JSON.stringify({
  aspect: +aspect.toFixed(2),
  headToTailBend_deg: { p50: deg(q(body, 0.5)), p90: deg(q(body, 0.9)), p99: deg(q(body, 0.99)), max: deg(q(body, 1)) },
  bentOver45: share(body, x => x > Math.PI / 4), bentOver60: share(body, x => x > Math.PI / 3), bentOver90: share(body, x => x > Math.PI / 2),
  allBendsAdded_deg: { p50: deg(q(total, 0.5)), p99: deg(q(total, 0.99)), max: deg(q(total, 1)) },
  sharpestJoint_deg: { p50: deg(q(kink, 0.5)), p99: deg(q(kink, 0.99)), max: deg(q(kink, 1)) },
  headToTail_BL: { min: +q(chord, 0).toFixed(2), p1: +q(chord, 0.01).toFixed(2) },
  tailOffAxis_BL: { p50: +q(tailOff, 0.5).toFixed(2), p99: +q(tailOff, 0.99).toFixed(2), max: +q(tailOff, 1).toFixed(2) },
  headCourseRadius_m: { min: +q(radius, 0).toFixed(2), p01: +q(radius, 0.001).toFixed(2), p1: +q(radius, 0.01).toFixed(2), p10: +q(radius, 0.1).toFixed(2) },
  turnsFasterThan06: share(turnRate, x => x > 0.6),
  slip_deg: { p50: deg(q(slip, 0.5)), p99: deg(q(slip, 0.99)), max: deg(q(slip, 1)) },
  plans: plans.join('/'),
}));
