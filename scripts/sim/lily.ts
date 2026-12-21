// Koi and water lilies: how often part of a fish is under a leaf or a flower.
// Healthy: headUnderLeaf 0.00-0.01 %, bodySpineUnderLeaf under 0.3 %.
// usage: node run.mjs <project> lily [aspect]
import { KoiSchool } from '@pond/fish/school';
import { POND } from '@pond/config';
import { lilies } from '@pond/plants/lily-field';
const aspect = +(process.argv[2] ?? 16 / 9);
const dt = 1 / 60, T = 15 * 60; const seeds = [4127, 11, 222, 3333];
const halfH = 0.9 / Math.min(1, aspect), halfW = halfH * aspect;
const items = lilies(halfW, halfH).filter(i => i.kind !== 1);
let n = 0, headUnder = 0, anyUnder = 0, bodyUnder = 0, jointsUnder = 0, joints = 0, worstRun = 0, run = 0, deepest = 0;
for (const seed of seeds) {
  (POND as any).fish.seed = seed;
  const school = new KoiSchool({ topAt: () => -0.47 } as any);
  school.setLayout({ aspect } as any);
  const F = school.fish as any[];
  for (let t = 0; t < T; t += dt) {
    school.update(dt);
    if (Math.round(t / dt) % 6) continue;
    for (const f of F) {
      n++;
      let head = false, body = false, any = false;
      for (let j = 0; j < 32; j++) {
        const p = f.joints[j]; joints++;
        for (const it of items) {
          const d = Math.hypot(p.x - it.x, p.y - it.y);
          if (d < it.r * 0.95) { any = true; jointsUnder++; if (j < 6) head = true; if (j < 22) body = true; deepest = Math.max(deepest, it.r - d); break; }
        }
      }
      if (head) headUnder++; if (body) bodyUnder++; if (any) { anyUnder++; run += 0.1; worstRun = Math.max(worstRun, run); } else run = 0;
    }
  }
}
const pct = (a: number, b: number) => (100 * a / b).toFixed(2) + '%';
console.log(JSON.stringify({ aspect: +aspect.toFixed(2), leaves: items.length, headUnderLeaf: pct(headUnder, n), bodySpineUnderLeaf: pct(bodyUnder, n), anySpineJointUnderLeaf: pct(anyUnder, n), shareOfSpineHidden: pct(jointsUnder, joints), deepestUnder_cm: +(deepest * 100).toFixed(1) }));
