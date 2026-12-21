// Do the koi stay inside their part of the view? Healthy: spineOutside 0.00 %, spineMargin min
// around 5 cm or more.
// usage: node run.mjs <project> edge [aspect]
import { KoiSchool } from '@pond/fish/school';
import { POND } from '@pond/config';
const aspect = Number(process.argv[2] ?? 16 / 9);
const dt = 1 / 60; const margin: number[] = [], bodyMargin: number[] = []; let n = 0, tailNear = 0, bodyNear = 0, out = 0; const who = new Array(32).fill(0);
for (const seed of [119, 11, 222, 3333]) {
  (POND as any).fish.seed = seed;
  const school = new KoiSchool({ topAt: () => -0.47 } as any);
  school.setLayout({ aspect } as any);
  const F = school.fish as any[]; const b = (school as any).viewBounds; let step = 0;
  for (let t = 0; t < 900; t += dt) {
    school.update(dt); if (++step % 6) continue;
    for (const f of F) {
      let m = 9, mb = 9, at = 0;
      f.joints.forEach((j: any, k: number) => { const d = Math.min(b.halfW - Math.abs(j.x), b.halfH - Math.abs(j.y)); if (d < m) { m = d; at = k; } if (k <= 24 && d < mb) mb = d; });
      margin.push(m); bodyMargin.push(mb); n++;
      if (m < 0.09) { tailNear++; who[at]++; } if (mb < 0.09) bodyNear++; if (m < 0) out++;
    }
  }
}
const q = (a: number[], p: number) => { const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
console.log(JSON.stringify({ aspect: +aspect.toFixed(2), anyJointWithin9cm: (100 * tailNear / n).toFixed(1) + '%', bodyJointWithin9cm: (100 * bodyNear / n).toFixed(1) + '%', spineOutside: (100 * out / n).toFixed(2) + '%',
  spineMargin_m: { min: +q(margin, 0).toFixed(3), p01: +q(margin, 0.001).toFixed(3), p1: +q(margin, 0.01).toFixed(3) }, bodyMargin_m: { min: +q(bodyMargin, 0).toFixed(3), p1: +q(bodyMargin, 0.01).toFixed(3) }, nearestJoint: who.map((v, k) => v ? k + ':' + v : '').filter(Boolean).join(' ') }));
