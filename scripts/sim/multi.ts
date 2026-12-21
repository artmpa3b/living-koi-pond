// How much the koi get in each other's way: 8 schools x 20 minutes of ordinary swimming.
// Healthy (three koi, 16:9): overlapFromAbove about 10-12 %, sameDepthCollision under 5 %,
// atBorder 0 %. Narrower views crowd them: about 15-20 % at 1.3, 20-30 % in an upright view.
// usage: node run.mjs <project> multi [aspect]
import { KoiSchool } from '@pond/fish/school';
import { POND } from '@pond/config';
const aspect = Number(process.argv[2] ?? 16 / 9), halfH = 0.9 / Math.min(1, aspect), halfW = halfH * aspect;
const dt = 1 / 60, T = 20 * 60; const seeds = [4127, 11, 222, 3333, 44, 5, 606, 77];
let steps = 0, o2 = 0, o3 = 0, border = 0, events = 0, close = 0, sumMin = 0, thirds = 0, brisk = 0, worstBorder = 0;
for (const seed of seeds) {
  (POND as any).fish.seed = seed;
  const school = new KoiSchool({ topAt: () => -0.47 } as any);
  school.setLayout({ aspect } as any);
  const F = school.fish as any[]; const n = F.length; let was = false; const run = new Array(n).fill(0); const ph = F.map(f => f.heading);
  for (let t = 0; t < T; t += dt) {
    school.update(dt); steps++;
    let b2 = 9, b3 = 9, mp = 9;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const a = F[i], b = F[j]; mp = Math.min(mp, Math.hypot(a.x - b.x, a.y - b.y));
      for (let p = 0; p < 32; p += 3) for (let q = 0; q < 32; q += 3) {
        const d = Math.hypot(a.joints[p].x - b.joints[q].x, a.joints[p].y - b.joints[q].y);
        if (d < b2) b2 = d; if (d < b3 && Math.abs(a.joints[p].z - b.joints[q].z) < 0.13) b3 = d;
      }
    }
    const ov = b2 < 0.14; if (ov) o2++; if (ov && !was) events++; was = ov;
    if (b3 < 0.14) o3++; if (b2 < 0.35) close++; sumMin += mp;
    let bd = false; const cols = new Set<number>();
    for (let i = 0; i < n; i++) { const f = F[i]; let o = false;
      for (let p = 0; p < 32; p++) { const J = f.joints[p]; if (Math.abs(J.x) > halfW - 0.09 || Math.abs(J.y) > halfH - 0.09) o = true; }
      if (o) { bd = true; run[i] += dt; worstBorder = Math.max(worstBorder, run[i]); } else run[i] = 0;
      cols.add(Math.min(2, Math.floor(((aspect >= 1 ? f.x + halfW : f.y + halfH) / (2 * (aspect >= 1 ? halfW : halfH))) * 3)));
      const dh = Math.abs(Math.atan2(Math.sin(f.heading - ph[i]), Math.cos(f.heading - ph[i]))) / dt; ph[i] = f.heading; if (dh > 0.6) brisk++;
    }
    if (bd) border++; if (cols.size === 3) thirds++;
  }
}
const pc = (x: number) => (100 * x / steps).toFixed(1) + '%'; const mins = steps * dt / 60;
console.log(JSON.stringify({ minutes: mins, overlapFromAbove: pc(o2), sameDepthCollision: pc(o3), crossingsPerMin: +(events / mins).toFixed(2), meanCrossing_s: +(o2 * dt / Math.max(1, events)).toFixed(1), within35cm: pc(close), meanNearestHeads: +(sumMin / steps).toFixed(2), atBorder: pc(border), longestAtBorder_s: +worstBorder.toFixed(1), oneInEachThird: pc(thirds), turnOver06: pc(brisk / 3) }));
