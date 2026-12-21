// Touches on the water: do the koi come, how soon, and do they keep their manners on the way?
// A touch at a random place every 15-35 s. Healthy (16:9): about 90 % of the koi come within
// the time they stay interested, half of them within 6-7 s; bentOver45 0.00 %, spineOutside
// 0.00 %, headUnderLeaf 0.00 %. Overlap is higher while they gather (20-30 %): that is the point.
// usage: node run.mjs <project> lure [aspect] [seconds between touches]
import { KoiSchool } from '@pond/fish/school';
import { POND } from '@pond/config';
import { lilies } from '@pond/plants/lily-field';
const aspect = +(process.argv[2] ?? 16 / 9), every = +(process.argv[3] ?? 25);
const dt = 1 / 60, T = 12 * 60; const seeds = [4127, 11, 222, 3333, 59, 606];
const halfH = 0.9 / Math.min(1, aspect), halfW = halfH * aspect;
const items = lilies(halfW, halfH).filter((i: any) => i.kind !== 1);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
let rs = 12345; const rnd = () => { rs = (rs * 1664525 + 1013904223) >>> 0; return rs / 4294967296; };
const arrive: number[] = [], allThere: number[] = [], nearest: number[] = [], body: number[] = [], bodyL: number[] = [], kink: number[] = [], radius: number[] = [], margin: number[] = [];
let clicks = 0, never = 0, n = 0, nL = 0, ovL = 0, ovF = 0, sL = 0, sF = 0, headUnder = 0, bodyUnder = 0, out = 0, sameL = 0, sameF = 0, luredTime = 0, speedMax = 0;
for (const seed of seeds) {
  (POND as any).fish.seed = seed;
  const school = new KoiSchool({ topAt: () => -0.47 } as any);
  school.setLayout({ aspect } as any);
  const F = school.fish as any[]; const b = (school as any).viewBounds; let step = 0;
  const hist = F.map(f => [f.x, f.y, f.x, f.y]);
  let next = 20, t0 = -1, got: number[] = [], best: number[] = [], tx = 0, ty = 0;
  const close = () => { if (t0 < 0) return; got.forEach((g, i) => { if (g < 0) never++; else arrive.push(g); nearest.push(best[i]); }); if (got.every(g => g >= 0)) allThere.push(Math.max(...got)); };
  for (let t = 0; t < T; t += dt) {
    if (t >= next) {
      close();
      next += every * (0.6 + 0.8 * rnd());
      tx = (rnd() * 2 - 1) * halfW; ty = (rnd() * 2 - 1) * halfH;
      school.lure(tx, ty); clicks++; t0 = t; got = F.map(() => -1); best = F.map(() => 9);
      // where they will really go: the open water nearest to the place
      tx = 0; ty = 0; F.forEach(f => { tx += f.aim[0] / F.length; ty += f.aim[1] / F.length; });
    }
    school.update(dt); step++;
    const lured = F.some(f => f.lured > 0);
    if (lured) luredTime += dt;
    F.forEach((f, i) => {
      if (t0 >= 0 && got[i] < 0 && f.fed) got[i] = t - t0;
      if (t0 >= 0 && t - t0 < 25) best[i] = Math.min(best[i], Math.hypot(f.x - tx, f.y - ty));
      speedMax = Math.max(speedMax, f.speed / f.len);
    });
    if (step % 6) continue;
    let b2 = 9, b3 = 9;
    for (let i = 0; i < F.length; i++) for (let j = i + 1; j < F.length; j++) {
      const a = F[i], c = F[j];
      for (let p = 0; p < 32; p += 3) for (let q = 0; q < 32; q += 3) {
        const d = Math.hypot(a.joints[p].x - c.joints[q].x, a.joints[p].y - c.joints[q].y);
        if (d < b2) b2 = d; if (d < b3 && Math.abs(a.joints[p].z - c.joints[q].z) < 0.13) b3 = d;
      }
    }
    if (lured) { sL++; if (b2 < 0.14) ovL++; if (b3 < 0.14) sameL++; } else { sF++; if (b2 < 0.14) ovF++; if (b3 < 0.14) sameF++; }
    F.forEach((f, i) => {
      const J = f.joints; n++;
      const dir = (a: number, c: number) => Math.atan2(J[a].y - J[c].y, J[a].x - J[c].x);
      const bend = Math.abs(wrap(dir(27, 31) - dir(0, 4)));
      body.push(bend); if (f.lured > 0) { bodyL.push(bend); nL++; }
      let mx = 0, pa = 0;
      for (let k = 0; k < 7; k++) { const a = dir(k * 4, k * 4 + 4); if (k) { const d = Math.abs(wrap(a - pa)); if (d > mx) mx = d; } pa = a; }
      kink.push(mx);
      const h = hist[i], ax = h[2] - h[0], ay = h[3] - h[1], bx = f.x - h[2], by = f.y - h[3], bl = Math.hypot(bx, by);
      if (bl > 1e-4 && Math.hypot(ax, ay) > 1e-4) radius.push(bl / Math.max(Math.abs(wrap(Math.atan2(by, bx) - Math.atan2(ay, ax))), 1e-4));
      h[0] = h[2]; h[1] = h[3]; h[2] = f.x; h[3] = f.y;
      let m = 9, head = false, bodyU = false;
      J.forEach((j: any, k: number) => {
        m = Math.min(m, b.halfW - Math.abs(j.x), b.halfH - Math.abs(j.y));
        for (const it of items) if (Math.hypot(j.x - it.x, j.y - it.y) < it.r * 0.95) { if (k < 6) head = true; if (k < 22) bodyU = true; break; }
      });
      margin.push(m); if (m < 0) out++; if (head) headUnder++; if (bodyU) bodyUnder++;
    });
  }
  close();
}
const q = (a: number[], p: number) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : NaN; };
const deg = (r: number) => Math.round(r * 180 / Math.PI), pct = (a: number, c: number) => (100 * a / Math.max(1, c)).toFixed(2) + '%';
console.log(JSON.stringify({
  aspect: +aspect.toFixed(2), clicks, fishVisits: arrive.length, neverCame: pct(never, never + arrive.length),
  arrive_s: { p50: +q(arrive, 0.5).toFixed(1), p90: +q(arrive, 0.9).toFixed(1), max: +q(arrive, 1).toFixed(1) },
  allThreeCame: pct(allThere.length, clicks), allThree_s: { p50: +q(allThere, 0.5).toFixed(1), p90: +q(allThere, 0.9).toFixed(1) },
  nearestToPlace_m: { p50: +q(nearest, 0.5).toFixed(2), p90: +q(nearest, 0.9).toFixed(2), max: +q(nearest, 1).toFixed(2) },
  shareOfTimeLured: pct(luredTime, seeds.length * T),
  overlapWhileLured: pct(ovL, sL), overlapOtherwise: pct(ovF, sF), sameDepthWhileLured: pct(sameL, sL), sameDepthOtherwise: pct(sameF, sF),
  bend_deg: { p99: deg(q(body, 0.99)), max: deg(q(body, 1)), luredP99: deg(q(bodyL, 0.99)), luredMax: deg(q(bodyL, 1)) }, bentOver45: pct(body.filter(x => x > Math.PI / 4).length, body.length),
  sharpestJoint_deg: { p99: deg(q(kink, 0.99)), max: deg(q(kink, 1)) },
  headCourseRadius_m: { min: +q(radius, 0).toFixed(2), p01: +q(radius, 0.001).toFixed(2), p1: +q(radius, 0.01).toFixed(2) },
  spineOutside: pct(out, n), spineMargin_min_m: +q(margin, 0).toFixed(3), headUnderLeaf: pct(headUnder, n), bodyUnderLeaf: pct(bodyUnder, n), fastest_BLs: +speedMax.toFixed(2),
}));
