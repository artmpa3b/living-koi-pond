// Do the koi ever hang still? Healthy: slowerThan01BL 0 %, stallsOver4sPerMin 0.
// usage: node run.mjs <project> stall [aspect] [zoom]
import { KoiSchool } from '@pond/fish/school';
import { POND } from '@pond/config';
const aspect = Number(process.argv[2] ?? 16 / 9); const zoom = Number(process.argv[3] ?? 0.9);
(POND as any).camera.viewHalfShort = zoom;
const dt = 1 / 60, T = 20 * 60; const seeds = [98, 11, 222, 3333];
let steps = 0, slow = 0, crawl = 0, allSlow = 0, longest = 0, sumV = 0, stalls = 0;
for (const seed of seeds) {
  (POND as any).fish.seed = seed;
  const school = new KoiSchool({ topAt: () => -0.47 } as any);
  school.setLayout({ aspect } as any);
  const F = school.fish as any[]; const run = F.map(() => 0);
  for (let t = 0; t < T; t += dt) {
    school.update(dt); steps++;
    let n = 0;
    F.forEach((f, i) => { const v = f.speed / f.len; sumV += f.speed; if (v < 0.1) { slow++; n++; run[i] += dt; if (run[i] > longest) longest = run[i]; } else { if (run[i] > 4) stalls++; run[i] = 0; } if (v < 0.06) crawl++; });
    if (n === F.length) allSlow++;
  }
}
const pc = (x: number, d: number) => (100 * x / d).toFixed(1) + '%';
console.log(JSON.stringify({ aspect: +aspect.toFixed(2), zoom, meanSpeed_m_s: +(sumV / steps / 3).toFixed(3), slowerThan01BL: pc(slow, steps * 3), slowerThan006BL: pc(crawl, steps * 3), allThreeSlow: pc(allSlow, steps), longestSlow_s: +longest.toFixed(1), stallsOver4sPerMin: +(stalls / (steps * dt / 60)).toFixed(2) }));
