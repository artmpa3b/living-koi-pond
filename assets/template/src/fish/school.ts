import { DEBUG, POND } from '../config';
import { refract, type Layout } from '../core/scene-uniforms';
import type { BedClearance } from './bed-clearance';
import { HALF_HEIGHT_MAX } from './koi-mesh';
import { isle, keepOut } from '../plants/lily-field';

export const JOINTS = 32;
export const KOI_FLOATS = 16 + JOINTS * 12;   // struct Koi in koi_common.wgsl

export const VARIETIES = { kohaku: 0, showa: 1, sanke: 2, yamabuki: 3, orenji: 4, cream: 5, kiutsuri: 6, platinum: 7 } as const;
export type Variety = keyof typeof VARIETIES;

type P3 = { x: number; y: number; z: number };
// joints other koi keep away from, and joints that must clear the stones (constant lists:
// nothing is allocated while the fish swim)
const KEEP_AWAY = [0, 11, 22, 31];
const OVER_BED = [0, 11, 24];
const SPACE = 0.12;     // personal space beyond half a body length each (m)
const EDGE = 0.16;      // the head keeps this far inside the view (m), so fins and tail stay in too
const MAX_TURN = 0.98;  // most the path's control polygon turns at one point when planned (rad)
const LOOK = 10;        // seconds each koi looks ahead along its path
const WAY_N = 32;       // the path ahead is kept as points 10 cm apart
const WAY_STEP = 0.1;
const PARTS = 5;        // points along a body compared when two koi may meet
const GIVE = 0.55;      // share of its speed a koi keeps while letting another by
const SLOWEST = 0.1;    // body lengths a second: koi drift and dawdle, but never hang still
const MIN_EDGE = 0.5;   // and its shortest side (m): together they keep every turn of the path wider than R_MIN
const R_MIN = 0.41;     // tightest turn a koi swims (m), a little over half a body length: no spinning on the spot
const KAPPA_MAX = 1 / R_MIN;
const STEER = 0.9;      // when checking that a path can go on: the turn (rad) and side (m) of each further step
const STEP = 0.52;
const STEER_C = Math.cos(STEER), STEER_S = Math.sin(STEER);
const LURE = 10;        // how much a place to feed at outweighs open water when a koi chooses its way (per metre)
const SLOT = 0.26;      // and how far from the place each koi's own spot beside it lies (m)
const SLIP = 0.1;       // the path may slide sideways under the head by at most this share of the koi's speed
// The body. Seen from above a koi is a stiff, muscular fish: head and shoulders stay in one
// line, the trunk gives a little, and the bending (into a turn, and with every tail beat)
// happens in the rear third.
const STIFF = 9;        // joints 0..9, the first 29% of the fish, are one straight piece
const BEND_MAX = 0.58;  // most the body curves into a turn, head to tail tip (rad, about 33 degrees)
const FLEX = new Float32Array(JOINTS);    // share of the path's turning each piece of the spine takes up
const SWING = new Float32Array(JOINTS);   // how far each joint swings with the tail beat (1 at the tail tip)
for (let j = 0; j < JOINTS; j++) {
  const f = Math.min(1, Math.max(0, ((j + 0.5) / (JOINTS - 1) - 0.34) / 0.56));
  FLEX[j] = f * f * (3 - 2 * f);
  const s = j / (JOINTS - 1);
  SWING[j] = 0.035 * Math.max(0, 1 - s / 0.3) ** 2 + Math.max(0, (s - 0.22) / 0.78) ** 2.3;
}
const TAU = Math.PI * 2;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

function mulberry32(a: number) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth, non-repeating 1-D noise in [-1, 1]: incommensurate sines with random phases. */
function wobble(rnd: () => number) {
  const f = [1, 2.13 + rnd() * 0.3, 3.71 + rnd() * 0.4];
  const p = [rnd() * TAU, rnd() * TAU, rnd() * TAU];
  return (t: number) => (Math.sin(f[0] * t + p[0]) + 0.6 * Math.sin(f[1] * t + p[1]) + 0.35 * Math.sin(f[2] * t + p[2])) / 1.95;
}

/** Do the segments a-b and c-d cross? */
function crosses(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number) {
  const d1 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax), d2 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
  const d3 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx), d4 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** Curvature (1/m) of a uniform cubic B-spline where it passes control point b, between a and c. */
function knotKappa(ax: number, ay: number, bx: number, by: number, cx: number, cy: number) {
  const ux = bx - ax, uy = by - ay, vx = cx - bx, vy = cy - by;
  const sl = Math.hypot(ux + vx, uy + vy);
  return sl < 1e-6 ? Infinity : (8 * Math.abs(ux * vy - uy * vx)) / (sl * sl * sl);
}

// The corners of the view the water lilies have to themselves (plants/lily-field.ts): per
// corner the two legs, along x and y, of a triangle that no control point of a path enters.
// What is left of the view is still convex, so the whole curve stays out of it as well.
// The koi swim in their part of the view, the stage, and everything here is measured from its
// middle. Where that middle lies in the pond is added only when positions leave this file
// (for drawing, for shadows) or are looked up in the pond (the stones below).
let ORIGIN = { x: 0, y: 0 };
let KEEP = new Float64Array(8);
/** Is (x, y), in a view of this half size, in a corner kept for the lilies? */
function inLilies(x: number, y: number, halfW: number, halfH: number) {
  for (let i = 0; i < 4; i++) {
    const kx = KEEP[i * 2];
    if (kx > 0 && (halfW - (i & 1 ? x : -x)) / kx + (halfH - (i & 2 ? y : -y)) / KEEP[i * 2 + 1] < 1) return true;
  }
  return false;
}

// And the leaves afloat in open water, their island: a disc no path crosses. A disc in the
// middle is not a corner cut off: the water round it is no longer convex, so here the path
// itself is tested (`overIsle`), and the control points' polygon is kept a little further
// out than the curve has to be, since the curve cuts the polygon's corners.
let ISLE = { x: 0, y: 0, r: 0 };
const ISLE_EDGE = 0.04;
/** Does the straight line from (ax, ay) to (bx, by) come within r of the island's middle? */
function nearIsle(ax: number, ay: number, bx: number, by: number, r: number) {
  if (ISLE.r <= 0) return false;
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? clamp(((ISLE.x - ax) * dx + (ISLE.y - ay) * dy) / l2, 0, 1) : 0;
  return Math.hypot(ax + dx * t - ISLE.x, ay + dy * t - ISLE.y) < r;
}
/** May a koi's head be at (x, y): inside the box mx by my, and not among the lilies? */
function inBox(x: number, y: number, mx: number, my: number) {
  return Math.abs(x) <= mx && Math.abs(y) <= my && !inLilies(x, y, mx + EDGE, my + EDGE);
}

/** Would a full circle of easy turns, to the left or to the right, fit in view from (x, y) heading (dx, dy)? */
function circles(x: number, y: number, dx: number, dy: number, mx: number, my: number) {
  for (let side = -1; side <= 1; side += 2) {
    let px = x, py = y, ax = dx, ay = dy, ok = true;
    for (let i = 0; i < 7 && ok; i++) {
      const nx = ax * STEER_C - ay * side * STEER_S;
      ay = ax * side * STEER_S + ay * STEER_C; ax = nx;
      px += ax * STEP; py += ay * STEP;
      ok = inBox(px, py, mx, my);
    }
    if (ok) return true;
  }
  return false;
}

/**
 * Can a path that arrives at (x, y) heading (dx, dy) go on for good without leaving the view
 * or turning tightly? It can if within `steps` more sides it comes to where a koi could
 * circle: from there it is never cornered. Bending towards the middle is tried first.
 */
function open(x: number, y: number, dx: number, dy: number, steps: number, mx: number, my: number): boolean {
  if (circles(x, y, dx, dy, mx, my)) return true;
  if (steps === 0) return false;
  const first = x * dy - y * dx >= 0 ? 1 : -1;
  for (let k = 0; k < 3; k++) {
    const t = k === 0 ? first : k === 1 ? 0 : -first;
    const ax = dx * (t ? STEER_C : 1) - dy * t * STEER_S, ay = dx * t * STEER_S + dy * (t ? STEER_C : 1);
    const nx = x + ax * STEP, ny = y + ay * STEP;
    if (inBox(nx, ny, mx, my) && !nearIsle(x, y, nx, ny, ISLE.r + ISLE_EDGE) && open(nx, ny, ax, ay, steps - 1, mx, my)) return true;
  }
  return false;
}

/**
 * The first step from (x, y) heading (dx, dy) that leads on for good: straight on if that
 * will do, else a turn (towards the middle first). Returns the turn as -1, 0 or 1, or 2 if
 * there is no such step.
 */
function wayOn(x: number, y: number, dx: number, dy: number, mx: number, my: number) {
  const first = x * dy - y * dx >= 0 ? 1 : -1;
  for (let k = 0; k < 3; k++) {
    const t = k === 0 ? 0 : k === 1 ? first : -first;
    const ax = dx * (t ? STEER_C : 1) - dy * t * STEER_S, ay = dx * t * STEER_S + dy * (t ? STEER_C : 1);
    const nx = x + ax * STEP, ny = y + ay * STEP;
    if (inBox(nx, ny, mx, my) && !nearIsle(x, y, nx, ny, ISLE.r + ISLE_EDGE) && open(nx, ny, ax, ay, 3, mx, my)) return t;
  }
  return 2;
}

interface Bounds { halfW: number; halfH: number }

/**
 * One koi. The head swims along a planned curve of wide turns. The body is stiff in front and
 * supple behind: head and shoulders lie in one line along the way just swum, the rear curves
 * after it (never by more than BEND_MAX), and on top comes the tail beat, a travelling wave
 * that is next to nothing at the head and grows towards the tail.
 */
class Koi {
  x = 0; y = 0;
  depth = 0.1;          // of the centre line, metres below the surface
  heading = 0;
  speed = 0;
  turnRate = 0;
  vz = 0;
  roll = 0;
  // The head swims along a smooth curve (a uniform cubic B-spline) through open water. Such a
  // curve never leaves the hull of its control points, so with those inside the view the fish
  // stays in view; and it has no corners, so every turn is gradual.
  readonly cp = new Float64Array(10);   // points 0..3 shape the stretch being swum, 4 comes after
  private u = 0;
  private replanT = 0;
  private pt = new Float64Array(6);     // scratch: position, tangent, second derivative
  readonly way = new Float64Array((WAY_N + 1) * 2);   // the path ahead of the head
  private wayLen = 0;                                 // how much of it is planned (m)
  giveWay = 1;            // below 1 while easing off to let another koi by
  private waited = 0;     // how long it has been doing so (s)
  private pushOn = 0;     // after waiting its share: seconds of swimming on regardless
  private hurry = false;
  cornered = 0;           // for the tests: 1 or 2 once it has had to plan without open water beyond, or a sharp turn
  private aside = 0;      // -1 / +1 while bearing right / left to pass an oncoming koi
  private at = new Float64Array(2);
  // a touch on the water, which a koi takes for food: it notices, makes for the place, noses
  // about there for a few seconds and loses interest
  private aim = new Float64Array(2);
  private notice = 0;     // seconds until it notices
  lured = 0;              // seconds it will still care (0: it does not)
  private fed = false;    // it has been to the place
  depthGoal = 0.1;
  phase = 0;            // tail beat
  amp = 0.05;
  glide = 0;
  burst = false;
  speedK = 0.8;
  finPhase = 0;         // left pectoral fin
  finPhaseR = 0;        // right one: the two scull on their own
  spreadL = 0.4;
  spreadR = 0.4;
  speedT = 0; depthT = 0;
  trail: P3[] = [];
  joints: P3[] = Array.from({ length: JOINTS }, () => ({ x: 0, y: 0, z: 0 }));
  private drift: (t: number) => number;
  private head: P3 = { x: 0, y: 0, z: 0 };
  private base = new Float32Array(JOINTS * 3);
  private ang = new Float32Array(JOINTS);         // scratch: how far each piece of the spine turns from the front's line
  private spine = new Float32Array(JOINTS * 2);   // scratch: the spine before the tail beat is added
  private slide = new Float64Array(4);            // how fast the two control points ahead are drifting (m/s)
  private push = new Float64Array(2);             // scratch: which way one of them should drift
  bent = 0;                                       // how much of BEND_MAX the body is using (0..1)
  private spare: P3[] = [];      // trail points waiting to be reused
  // character: every koi has its own rhythm
  readonly beatK: number;        // tail-beat tempo
  readonly ampK: number;         // how wide it swings
  readonly waveLen: number;      // body lengths per wave along the spine
  readonly glideK: number;       // how readily it stops beating and coasts
  readonly finK: number;         // pectoral sculling tempo

  constructor(readonly index: number, readonly len: number, readonly variety: number,
              readonly seed: number, readonly cruise: number, private rnd: () => number) {
    this.drift = wobble(rnd);
    this.phase = rnd() * TAU;
    this.finPhase = rnd() * TAU;
    this.finPhaseR = rnd() * TAU;
    this.speedT = rnd() * 4;
    this.depthT = rnd() * 6;
    this.beatK = 0.82 + 0.4 * rnd();
    this.ampK = 0.9 + 0.22 * rnd();
    this.waveLen = 1.05 + 0.25 * rnd();   // longer than the fish: the body never shows a whole S
    this.glideK = 0.5 + 1.2 * rnd();
    this.finK = 0.75 + 0.5 * rnd();
  }

  get halfHeight() { return HALF_HEIGHT_MAX * this.len; }
  get minDepth() { return this.halfHeight + 0.025; }   // back (and laid-back dorsal fin) stay under water

  /** The stage has moved in the pond: the koi stays where it is in the water. */
  move(dx: number, dy: number) {
    this.aim[0] += dx; this.aim[1] += dy;
    this.x += dx; this.y += dy;
    for (let i = 0; i < this.cp.length; i += 2) { this.cp[i] += dx; this.cp[i + 1] += dy; }
    for (let i = 0; i < this.way.length; i += 2) { this.way[i] += dx; this.way[i + 1] += dy; }
    for (const p of this.trail) { p.x += dx; p.y += dy; }
    for (const p of this.joints) { p.x += dx; p.y += dy; }
    this.head.x += dx; this.head.y += dy;
  }

  spawn(x: number, y: number, heading: number) {
    this.x = x; this.y = y; this.heading = heading;
    this.cp.fill(1e9);   // no path yet: fit() lays the first one
    this.depth = this.minDepth + 0.1 * this.rnd();
    this.depthGoal = this.depth;
    if (DEBUG.depth === DEBUG.depth) this.depth = this.depthGoal = Math.max(this.minDepth, DEBUG.depth);
    this.speed = this.cruise * this.len * 0.7;
    this.trail = [];
    const back = this.len * 1.15;
    for (let a = 0; a <= back; a += 0.006) {
      this.trail.push({ x: x - Math.cos(heading) * a, y: y - Math.sin(heading) * a, z: -this.depth });
    }
    this.computeJoints();
  }

  /**
   * Makes sure the path lies inside the view. If it does not (a new koi, or the window changed
   * shape) a new path is laid from where the koi is, on its present heading, curving back into
   * view: the koi is never moved, it swims back by itself.
   */
  fit(b: Bounds) {
    const mx = Math.max(0.05, b.halfW - EDGE), my = Math.max(0.05, b.halfH - EDGE);
    const c = this.cp;
    let inside = true;
    for (let i = 2; i < 10; i += 2) if (!inBox(c[i], c[i + 1], mx + 1e-6, my + 1e-6)) inside = false;
    if (inside) return;
    // the curve passes through the middle one of three evenly spaced points, along their line
    const hx = Math.cos(this.heading) * MIN_EDGE, hy = Math.sin(this.heading) * MIN_EDGE;
    c[0] = this.x - hx; c[1] = this.y - hy; c[2] = this.x; c[3] = this.y; c[4] = this.x + hx; c[5] = this.y + hy;
    this.u = 0;
    for (let k = 6; k < 10; k += 2) {
      const px = c[k - 2], py = c[k - 1];
      const prev = Math.atan2(py - c[k - 3], px - c[k - 4]);
      // a step it can swim on from for good, in wide turns; and if there is none (the koi is
      // outside the view): straight on while there is room, otherwise bending towards the middle
      const t = wayOn(px, py, Math.cos(prev), Math.sin(prev), mx, my);
      let a = prev + t * STEER, l = STEP;
      if (t === 2) {
        a = prev; l = MIN_EDGE;
        if (!inBox(px + Math.cos(a) * l, py + Math.sin(a) * l, mx, my)) {
          a = prev + clamp(wrap(Math.atan2(-py, -px) - prev), -MAX_TURN, MAX_TURN);
        }
      }
      c[k] = px + Math.cos(a) * l; c[k + 1] = py + Math.sin(a) * l;
    }
  }

  /** Something has touched the water: this koi will come and see, making for (x, y) beside the place. */
  attract(x: number, y: number) {
    const d = Math.hypot(this.x - x, this.y - y);
    this.aim[0] = x; this.aim[1] = y;
    this.notice = 0.15 + 0.35 * this.rnd() + 0.12 * Math.min(d, 2);   // the nearest is the first to notice
    this.lured = Math.min(26, 9 + d / 0.16);                        // long enough to turn round and swim there
    this.fed = false;
  }

  /**
   * Chooses the control point after next, the best of a handful of random ones: open water
   * away from where the others are going, an easy bend away, not where this koi has just been.
   * It can be chosen again until the path reaches it, so the plan keeps up with the others;
   * but a point that serves is only given up for another that does (`fresh`: there is none yet).
   */
  planNext(school: Koi[], b: Bounds, fresh = false) {
    const rnd = this.rnd, c = this.cp;
    const mx = Math.max(0.05, b.halfW - EDGE), my = Math.max(0.05, b.halfH - EDGE);
    const qx = c[6], qy = c[7];
    const prev = Math.atan2(qy - c[5], qx - c[4]);
    // (until it has been there; after that it peels away from the others as it always does)
    const lured = this.lured > 0 && this.notice <= 0 && !this.fed, aimX = this.aim[0], aimY = this.aim[1];
    const apart = lured ? 0.6 : 1;   // koi after the same food mind each other less (they still pass over and under)
    let best = -Infinity, bx = 0, by = 0;
    // round the island: the next stretch does not pass over it, and its side keeps off it (or,
    // from a point that has drifted close, comes no closer). A koi that is in among the leaves
    // all the same, the window having changed, swims out as it would swim anywhere.
    const roundIsle = ISLE.r > 0 && Math.hypot((c[2] + 4 * c[4] + qx) / 6 - ISLE.x, (c[3] + 4 * c[5] + qy) / 6 - ISLE.y) >= ISLE.r;
    const isleR = Math.min(ISLE.r + ISLE_EDGE, Math.hypot(qx - ISLE.x, qy - ISLE.y) - 0.01);
    // first only wide turns with open water beyond them; cornered, any wide turn; and only
    // when there is none of those, a sharper, shorter one
    for (let round = 0; round < 3 && best === -Infinity; round++) {
      if (round === 1 && !fresh && this.strain() <= 1) return;   // the point it has will do
      const maxTurn = round < 2 ? MAX_TURN : MAX_TURN + 0.45, reach = round < 2 ? 0.75 : 0.3;
      // (besides the random ones, the three steps the last check of open water was made with:
      // one of them is sure to do, so a koi that was not cornered never becomes so)
      for (let i = round === 0 ? -3 : 0; i < 36; i++) {
        const turn = i < 0 ? (i + 2) * STEER : (rnd() * 2 - 1) * maxTurn;
        const len = i < 0 ? STEP : MIN_EDGE + reach * rnd();
        const dir = prev + turn;
        const ux = Math.cos(dir), uy = Math.sin(dir);
        const x = qx + ux * len, y = qy + uy * len;
        if (!inBox(x, y, mx, my)) continue;
        if (roundIsle && (nearIsle(qx, qy, x, y, isleR) || this.overIsle(x, y))) continue;
        if (round < 2 && knotKappa(c[4], c[5], qx, qy, x, y) > KAPPA_MAX) continue;
        // only where the koi can swim on from for good without a tight turn
        if (round === 0 && !open(x, y, ux, uy, 3, mx, my)) continue;
        if (round > this.cornered) this.cornered = round;
        const hx = (qx + x) / 2, hy = (qy + y) / 2;                       // half way there
        let score = -0.35 * Math.abs(turn);
        for (const o of school) {
          if (o === this) continue;
          // clear of the whole stretch the other koi is about to swim
          const oc = o.cp;
          let near = Math.min(Math.hypot(x - o.x, y - o.y), Math.hypot(hx - o.x, hy - o.y));
          for (let k = 4; k < 10; k += 2) {
            near = Math.min(near, Math.hypot(x - oc[k], y - oc[k + 1]), Math.hypot(hx - oc[k], hy - oc[k + 1]));
            if (k < 8) {   // and of the middles of its sides
              const ux = (oc[k] + oc[k + 2]) / 2, uy = (oc[k + 1] + oc[k + 3]) / 2;
              near = Math.min(near, Math.hypot(x - ux, y - uy), Math.hypot(hx - ux, hy - uy));
            }
          }
          score += 3.2 * apart * Math.min(near, 1.6);
          // and better not across the path it has planned at all
          for (let k = 2; k < 8; k += 2) if (crosses(qx, qy, x, y, oc[k], oc[k + 1], oc[k + 2], oc[k + 3])) score -= 4 * apart;
        }
        score += 0.5 * Math.min(Math.hypot(x - c[2], y - c[3]), 1.2);     // new water, not where it has been
        // towards the place it takes for food (to end there, or to pass it half way)
        if (lured) score -= LURE * Math.min(Math.hypot(x - aimX, y - aimY), Math.hypot(hx - aimX, hy - aimY) + 0.1);
        if (score > best) { best = score; bx = x; by = y; }
      }
    }
    if (best === -Infinity) {
      this.cornered = 3;
      // boxed into a corner: curve back towards the middle
      const turn = clamp(wrap(Math.atan2(-qy, -qx) - prev), -1.6, 1.6);
      for (let i = 0; i < 9; i++) {
        // (that way if it can, else the nearest way to it that does not lead over the island)
        const t = turn + (i & 1 ? 1 : -1) * ((i + 1) >> 1) * 0.4;
        if (Math.abs(t) > 1.61) continue;
        let x = clamp(qx + Math.cos(prev + t) * 0.6, -mx, mx), y = clamp(qy + Math.sin(prev + t) * 0.6, -my, my);
        for (let j = 0; j < 12 && !inBox(x, y, mx, my); j++) { x *= 0.9; y *= 0.9; }   // and out of the lilies
        if (i === 0) { bx = x; by = y; }
        if (!roundIsle || !this.overIsle(x, y)) { bx = x; by = y; break; }
      }
    }
    c[8] = bx; c[9] = by;
  }

  /**
   * Which way one of the control points still ahead (k) should drift to get clear of the other
   * koi, their bodies now and the path they are about to swim: into `push`, at most 1 long.
   * The point is then moved slowly, so the curve bends without a jolt; this is how two koi on
   * converging courses drift apart.
   */
  private away(k: number, school: Koi[]) {
    const c = this.cp, R = 0.95;
    let ax = 0, ay = 0;
    for (const o of school) {
      if (o === this) continue;
      for (let m = 0; m < KEEP_AWAY.length + 2; m++) {
        let x: number, y: number;
        if (m < KEEP_AWAY.length) { const q = o.joints[KEEP_AWAY[m]]; x = q.x; y = q.y; }
        else { x = o.cp[m === KEEP_AWAY.length ? 4 : 6]; y = o.cp[m === KEEP_AWAY.length ? 5 : 7]; }
        const ex = c[k] - x, ey = c[k + 1] - y, d = Math.hypot(ex, ey);
        if (d < R && d > 1e-4) { const w = (1 - d / R) / d; ax += ex * w; ay += ey * w; }
      }
    }
    const al = Math.hypot(ax, ay), o = this.push;
    if (al < 1e-4) { o[0] = 0; o[1] = 0; return; }
    const s = Math.min(1, al) / al;
    o[0] = ax * s; o[1] = ay * s;
  }

  /** Would the stretch of path that ends with control point (x, y) pass over the island? */
  private overIsle(x: number, y: number) {
    const c = this.cp, x0 = c[8], y0 = c[9];
    c[8] = x; c[9] = y;
    let over = false;
    for (let i = 1; i <= 6 && !over; i++) {
      this.path(i / 6, 2);
      over = Math.hypot(this.pt[0] - ISLE.x, this.pt[1] - ISLE.y) < ISLE.r;
    }
    c[8] = x0; c[9] = y0;
    return over;
  }

  /** How far the path still ahead stays from the island's disc at its nearest (m; below 0 it crosses it). */
  private isleGap() {
    const c = this.cp;
    if (Math.hypot(c[4] - ISLE.x, c[5] - ISLE.y) > ISLE.r + 1.4) return 9;
    let gap = 9;
    for (let i = 0; i <= 4; i++) {
      this.path(this.u + ((1 - this.u) * i) / 4);
      gap = Math.min(gap, Math.hypot(this.pt[0] - ISLE.x, this.pt[1] - ISLE.y) - ISLE.r);
      this.path(i / 4, 2);
      gap = Math.min(gap, Math.hypot(this.pt[0] - ISLE.x, this.pt[1] - ISLE.y) - ISLE.r);
    }
    return gap;
  }

  /** Moves a control point, inside the view and never at the price of a tight turn. False if it stays put. */
  private shift(k: number, dx: number, dy: number, b: Bounds) {
    if (dx === 0 && dy === 0) return true;
    const c = this.cp, x0 = c[k], y0 = c[k + 1];
    const mx = b.halfW - EDGE, my = b.halfH - EDGE;
    if (!inBox(x0, y0, mx, my)) return false;   // on its way back into view: leave the path alone
    const before = this.strain(), free = k !== 6 || this.onward(mx, my);
    const gap = ISLE.r > 0 ? this.isleGap() : 9;
    c[k] = clamp(x0 + dx, -mx, mx);
    c[k + 1] = clamp(y0 + dy, -my, my);
    if (!inBox(c[k], c[k + 1], mx, my)) { c[k] = x0; c[k + 1] = y0; return false; }   // not in among the lilies
    if (gap < 9) {   // nor over their island, nor close enough to it to cut the corner
      const d = Math.hypot(c[k] - ISLE.x, c[k + 1] - ISLE.y), g = this.isleGap();
      if ((g < 0 && g < gap) || (d < ISLE.r + ISLE_EDGE && d < Math.hypot(x0 - ISLE.x, y0 - ISLE.y))) { c[k] = x0; c[k + 1] = y0; return false; }
    }
    const after = this.strain();
    // not if the path would turn too tightly, nor if it would then run into a corner
    if ((after > 1 && after >= before) || (free && k === 6 && !this.onward(mx, my))) { c[k] = x0; c[k + 1] = y0; return false; }
    return true;
  }

  /** Can the path go on for good from its last control point? */
  private onward(mx: number, my: number) {
    const c = this.cp, dx = c[8] - c[6], dy = c[9] - c[7], l = Math.hypot(dx, dy) || 1;
    return open(c[8], c[9], dx / l, dy / l, 3, mx, my);
  }

  /** Curvature of the path (1/m) at u (off 2: of the next stretch). */
  private kappaAt(u: number, off = 0) {
    this.path(u, off);
    const p = this.pt, tl = Math.max(0.05, Math.hypot(p[2], p[3]));
    return Math.abs(p[2] * p[5] - p[3] * p[4]) / (tl * tl * tl);
  }

  /**
   * How tightly the path still ahead turns at its tightest, as a share of the tightest turn a
   * koi swims: above 1 is too tight.
   */
  private strain() {
    const c = this.cp, u = this.u, least = MIN_EDGE - 0.03;
    if (Math.hypot(c[4] - c[2], c[5] - c[3]) < least || Math.hypot(c[6] - c[4], c[7] - c[5]) < least
      || Math.hypot(c[8] - c[6], c[9] - c[7]) < least) return 9;   // its sides bunching up
    return Math.max(
      this.kappaAt(u), this.kappaAt(0.5 + 0.5 * u), knotKappa(c[2], c[3], c[4], c[5], c[6], c[7]),
      this.kappaAt(0.5, 2), knotKappa(c[4], c[5], c[6], c[7], c[8], c[9])) / KAPPA_MAX;
  }

  /** The path ahead of the head as far as it is planned (this stretch and the next). */
  foresee() {
    const pt = this.pt, w = this.way;
    this.path(this.u);
    const tl0 = Math.max(0.05, Math.hypot(pt[2], pt[3]));
    const left = (1 - this.u) * tl0;
    this.path(0.5, 2);
    const tl1 = Math.max(0.05, Math.hypot(pt[2], pt[3]));
    this.wayLen = left + tl1;
    for (let k = 0; k <= WAY_N; k++) {
      const d = k * WAY_STEP;
      if (d <= left) this.path(this.u + d / tl0); else this.path(Math.min(1, (d - left) / tl1), 2);
      w[k * 2] = pt[0]; w[k * 2 + 1] = pt[1];
    }
  }

  /** A point of this koi's line, d metres ahead of the head along its path (on its body if negative), into `at`. */
  private where(d: number) {
    const o = this.at;
    if (d <= 0) {
      const q = this.joints[Math.min(JOINTS - 1, Math.round((-d / this.len) * (JOINTS - 1)))];
      o[0] = q.x; o[1] = q.y;
    } else {
      const k = Math.min(WAY_N, d / WAY_STEP), i = Math.min(WAY_N - 1, Math.floor(k)), f = k - i, w = this.way;
      o[0] = w[i * 2] + (w[i * 2 + 2] - w[i * 2]) * f; o[1] = w[i * 2 + 1] + (w[i * 2 + 3] - w[i * 2 + 1]) * f;
    }
    return o;
  }

  /**
   * Two koi whose paths cross need not meet. Each looks where both bodies will be over the
   * next seconds; the one that would run into the other's flank eases off a little and lets
   * it by, and the one in front keeps swimming so the way is soon clear. Two that meet head on
   * cannot wait each other out: each bears to its own right.
   *
   * Easing off is only ever a brief slowing, never a stop: a koi does not wait for one that is
   * itself waiting, and after a couple of seconds it swims on anyway (they pass one over the
   * other). Fish that stood still for each other looked frozen.
   */
  judge(school: Koi[], dt: number) {
    let give = 1, hurry = false, aside = 0;
    for (const o of school) {
      if (o === this) continue;
      const oncoming = Math.cos(this.heading - o.heading) < -0.3;
      const mayWait = o.giveWay === 1;   // never wait for a koi that is waiting itself
      let settled = false;
      for (let T = 1; T <= LOOK && !settled; T++) {
        const dm = this.speed * T, dn = o.speed * T;
        if (dm > this.wayLen || dn > o.wayLen) break;
        for (let m = 0; m < PARTS && !settled; m++) {
          const a = this.where(dm - (m * this.len) / (PARTS - 1)), ax = a[0], ay = a[1];
          for (let n = 0; n < PARTS; n++) {
            const q = o.where(dn - (n * o.len) / (PARTS - 1));
            if (Math.hypot(ax - q[0], ay - q[1]) > 0.26) continue;
            // my part m would meet its part n (0 is the head)
            if (oncoming) {
              // each bears to its own right (or left, if the other already lies to the right:
              // seen from both it is the same side, so they agree); one of them also eases off
              // a little, which gives the sidestep time to work
              const lat = -(o.x - this.x) * Math.sin(this.heading) + (o.y - this.y) * Math.cos(this.heading);
              aside = lat < -0.1 ? 1 : -1;
              if (mayWait && this.index > o.index && m <= 1 && n >= 1) give = GIVE; else hurry = true;
            } else if (m < n || (m === n && this.index > o.index)) {
              // crossing: the one that would run into the other's flank also bears away to pass
              // behind it, towards where the other is coming from, as boats do
              const s = Math.sin(this.heading - o.heading);
              if (Math.abs(s) > 0.25) aside = s > 0 ? 1 : -1;
              if (mayWait) give = GIVE; else hurry = true;
            } else hurry = true;
            settled = true;
            break;
          }
        }
      }
    }
    if (give < 1) {
      this.waited += dt;
      if (this.waited > 2.5) { this.waited = 0; this.pushOn = 6; }
    } else this.waited = Math.max(0, this.waited - 0.5 * dt);
    if (this.pushOn > 0) { this.pushOn -= dt; give = 1; }
    this.giveWay = give;
    this.hurry = hurry && give === 1;
    this.aside = aside;
  }

  /** Position, tangent and second derivative of the path at u, into `pt` (off 2: the next stretch). */
  private path(u: number, off = 0) {
    const c = off ? this.cp.subarray(off) : this.cp, o = this.pt, v = 1 - u, u2 = u * u;
    const b0 = (v * v * v) / 6, b1 = (3 * u2 * u - 6 * u2 + 4) / 6, b2 = (-3 * u2 * u + 3 * u2 + 3 * u + 1) / 6, b3 = (u2 * u) / 6;
    const d0 = -(v * v) / 2, d1 = (3 * u2 - 4 * u) / 2, d2 = (-3 * u2 + 2 * u + 1) / 2, d3 = u2 / 2;
    const e0 = v, e1 = 3 * u - 2, e2 = 1 - 3 * u, e3 = u;
    o[0] = b0 * c[0] + b1 * c[2] + b2 * c[4] + b3 * c[6]; o[1] = b0 * c[1] + b1 * c[3] + b2 * c[5] + b3 * c[7];
    o[2] = d0 * c[0] + d1 * c[2] + d2 * c[4] + d3 * c[6]; o[3] = d0 * c[1] + d1 * c[3] + d2 * c[5] + d3 * c[7];
    o[4] = e0 * c[0] + e1 * c[2] + e2 * c[4] + e3 * c[6]; o[5] = e0 * c[1] + e1 * c[3] + e2 * c[5] + e3 * c[7];
  }

  step(dt: number, t: number, school: Koi[], b: Bounds, bed: BedClearance) {
    const rnd = this.rnd;
    const L = this.len;
    const cx = Math.cos(this.heading), cy = Math.sin(this.heading);
    const bl = this.speed / L;   // body lengths per second

    // ---- a touch on the water: 1 while making for the place, 2 once there
    let lure = 0;
    if (this.lured > 0) {
      if (this.notice > 0) { this.notice -= dt; if (this.notice <= 0) this.replanT = 0; }
      else {
        this.lured -= dt;
        const ex = this.aim[0] - this.x, ey = this.aim[1] - this.y, d = Math.hypot(ex, ey);
        // there: at its spot, or so near with the spot abeam that only a loop away would bring
        // it closer (a koi does not turn on the spot)
        if (!this.fed && (d < 0.3 || (d < 0.45 && ex * cx + ey * cy < 0.26 * d))) { this.fed = true; this.lured = Math.min(this.lured, 3 + 3 * rnd()); }
        lure = this.fed || d < 0.38 ? 2 : 1;
      }
    }

    // ---- the others: give way rather than swim into one that lies ahead
    const lx = this.x + cx * 0.3, ly = this.y + cy * 0.3;
    let ahead = 1, nearest = 9, sidle = 0;
    let nearO: Koi | null = null;
    for (const o of school) {
      if (o === this) continue;
      const r = SPACE + 0.5 * (L + o.len);
      // when each is in the other's way, the koi with the lower number keeps going
      const ox = this.x - o.x, oy = this.y - o.y, od = Math.hypot(ox, oy) || 1;
      const facesMe = (ox * Math.cos(o.heading) + oy * Math.sin(o.heading)) / od > 0.3;
      const least = facesMe && o.index > this.index ? 0.85 : 0.65;
      // one passing over the other is no reason to dawdle: only give way at the same depth
      const level = Math.abs(this.depth - o.depth) < 0.12;
      for (let k = 0; k < KEEP_AWAY.length; k++) {
        const q = o.joints[KEEP_AWAY[k]];
        const ex = this.x - q.x, ey = this.y - q.y, d = Math.hypot(ex, ey);
        if (d < nearest) { nearest = d; nearO = o; }
        if (d < 0.5) {
          // which side of this koi's course it lies on (dead ahead or astern: the higher number goes right)
          const lat = ex * cy - ey * cx;
          sidle += (Math.abs(lat) > 0.04 ? -Math.sign(lat) : (this.index > o.index ? -1 : 1)) * (1 - d / 0.5);
        }
        if (level && d < r && d > 1e-4 && -(ex * cx + ey * cy) / d > 0.3) ahead = Math.min(ahead, least + (1 - least) * (d / r) ** 1.5);
      }
    }
    // ---- the two control points ahead drift clear of the others (m/s): the path bends under
    // the koi, which steers along it
    const pu = this.push, sl = this.slide;
    this.away(4, school);
    let v4x = 0.12 * pu[0], v4y = 0.12 * pu[1];
    this.away(6, school);
    let v6x = 0.4 * pu[0], v6y = 0.4 * pu[1];
    if (this.aside !== 0) {
      const k = -this.aside;
      v4x += cy * 0.08 * k; v4y -= cx * 0.08 * k; v6x += cy * 0.22 * k; v6y -= cx * 0.22 * k;
    }
    // a koi close alongside, whichever way it is heading: drift apart sideways
    if (sidle !== 0) {
      const k = clamp(sidle, -1, 1);
      v4x -= cy * 0.13 * k; v4y += cx * 0.13 * k; v6x -= cy * 0.3 * k; v6y += cx * 0.3 * k;
    }
    if (lure === 1) {
      // and towards the place: the path ahead bends that way under the koi, within the same limits
      // (each of the two sides ahead swings about its near end, as far round as a wide turn
      // allows, and no further out than the place)
      const c = this.cp, a = this.aim;
      for (let k = 4; k <= 6; k += 2) {
        const from = Math.atan2(c[k - 1] - c[k - 3], c[k - 2] - c[k - 4]);
        const ax = a[0] - c[k - 2], ay = a[1] - c[k - 1];
        const dir = from + clamp(wrap(Math.atan2(ay, ax) - from), -0.9, 0.9);
        const side = Math.max(MIN_EDGE + 0.04, Math.min(Math.hypot(c[k] - c[k - 2], c[k + 1] - c[k - 1]), Math.hypot(ax, ay)));
        const ex = c[k - 2] + Math.cos(dir) * side - c[k], ey = c[k - 1] + Math.sin(dir) * side - c[k + 1], d = Math.hypot(ex, ey);
        if (d < 0.02) continue;
        const v = Math.min(k === 4 ? 0.25 : 0.9, 3 * d) / d;
        if (k === 4) { v4x += ex * v; v4y += ey * v; } else { v6x += ex * v; v6y += ey * v; }
      }
    }
    // Moving those points also slides the curve under the head, the more the nearer the head
    // is to them. That slide is kept to a small share of the koi's own speed and eased in and
    // out, or the fish would be carried sideways and its body would kink.
    const ease = Math.min(1, dt / 0.4);
    sl[0] += (v4x - sl[0]) * ease; sl[1] += (v4y - sl[1]) * ease;
    sl[2] += (v6x - sl[2]) * ease; sl[3] += (v6y - sl[3]) * ease;
    const uu = this.u, w2 = (-3 * uu * uu * uu + 3 * uu * uu + 3 * uu + 1) / 6, w3 = (uu * uu * uu) / 6;
    const lim4 = (SLIP * this.speed) / w2, lim6 = Math.min(0.9, (SLIP * this.speed) / Math.max(w3, 1e-3));
    let sv = Math.hypot(sl[0], sl[1]);
    if (sv > lim4) { sl[0] *= lim4 / sv; sl[1] *= lim4 / sv; }
    sv = Math.hypot(sl[2], sl[3]);
    if (sv > lim6) { sl[2] *= lim6 / sv; sl[3] *= lim6 / sv; }
    if (!this.shift(4, sl[0] * dt, sl[1] * dt, b)) { sl[0] = 0; sl[1] = 0; }
    if (!this.shift(6, sl[2] * dt, sl[3] * dt, b)) { sl[2] = 0; sl[3] = 0; }
    // how tightly the path bends here (1: a turn of radius 0.4 body lengths)
    this.path(this.u);
    const pt = this.pt;
    const tl = Math.max(0.05, Math.hypot(pt[2], pt[3]));
    const kappa = Math.abs(pt[2] * pt[5] - pt[3] * pt[4]) / (tl * tl * tl);
    const bend = Math.min(1, kappa * L / 2.5);

    // ---- speed: cruise, dawdle, the odd short burst; beat-and-glide on the way
    this.speedT -= dt;
    if (this.speedT <= 0) {
      const r = rnd();
      this.burst = r < 0.08;
      if (this.burst) { this.speedK = 1.7 + rnd() * 0.4; this.speedT = 1.0 + rnd(); }
      else if (r < 0.3) { this.speedK = 0.42 + rnd() * 0.2; this.speedT = 3 + rnd() * 5; }
      else { this.speedK = 0.6 + rnd() * 0.55; this.speedT = 4 + rnd() * 6; }
    }
    // (briskly to the food, no coasting on the way; slowly once there)
    const speedK = lure === 1 ? Math.max(this.speedK, 1.6) : lure === 2 ? Math.min(this.speedK, 0.55) : this.speedK;
    if (lure === 1) this.glide = 0;
    let target = this.cruise * speedK * L;
    if (lure === 1) target = Math.max(target, 0.5 * L);
    target *= (1 - 0.3 * bend) * ahead * this.giveWay;   // slower through a tight bend, and give way
    target = Math.max(target, (SLOWEST + 0.02) * L);
    // (the one being let by swims on briskly, so the two are soon clear of each other)
    if (this.hurry) { target = Math.max(target, 1.2 * this.cruise * L); this.glide = 0; }
    // out of view (the window has just changed shape): swim briskly back in
    if (Math.abs(this.x) > b.halfW - 0.04 || Math.abs(this.y) > b.halfH - 0.04) { target = Math.max(target, 0.55 * L); this.glide = 0; }
    if (this.glide > 0) this.glide -= dt;
    else if (!this.burst && this.speed > 0.2 * L && this.speed >= target * 0.9 && rnd() < dt * 0.16 * this.glideK) this.glide = 0.8 + rnd() * 1.6;
    const gliding = this.glide > 0;
    if (gliding) this.speed -= this.speed * 0.22 * dt;
    else if (target > this.speed) this.speed = Math.min(target, this.speed + 0.25 * L * dt);
    else this.speed = Math.max(target, this.speed - (lure === 2 ? 0.3 : 0.12) * L * dt);   // (braking at the food, fins spread)
    this.speed = Math.max(Math.min(this.speed, 0.8 / Math.max(kappa, 0.1)), SLOWEST * L);   // never whips round a bend

    // ---- tail beat follows effort: larger, faster strokes to speed up, almost none while gliding
    const push = clamp((target - this.speed) / (0.12 * L), 0, 1);
    const effort = Math.min(1, bl / 0.5);
    // (even coasting, the body keeps a slow, shallow wave: a living fish is never rigid)
    // (amp is the swing of the tail tip, as a share of the body's length)
    const ampT = (gliding ? 0.018 : 0.034 + 0.03 * effort + 0.02 * push) * this.ampK;
    const freq = (gliding ? 0.4 : 0.55 + 1.3 * Math.min(bl, 0.8) + 0.8 * push) * this.beatK;
    this.amp += (ampT - this.amp) * Math.min(1, dt / 0.5);
    this.phase = (this.phase + TAU * freq * dt) % TAU;

    // ---- depth: drift between levels, always over the stones and under the surface
    this.depthT -= dt;
    const minC = this.minDepth;
    if (this.depthT <= 0) { this.depthGoal = minC + 0.2 * Math.pow(rnd(), 1.5); this.depthT = 6 + rnd() * 10; }
    if (DEBUG.depth === DEBUG.depth) this.depthGoal = DEBUG.depth;   // ?depth= (NaN when unset)
    let top = bed.topAt(lx + ORIGIN.x, ly + ORIGIN.y);
    for (let k = 0; k < OVER_BED.length; k++) { const q = this.joints[OVER_BED[k]]; top = Math.max(top, bed.topAt(q.x + ORIGIN.x, q.y + ORIGIN.y)); }
    const maxC = Math.max(minC, -top - this.halfHeight - 0.015);
    let dGoal = clamp(lure ? minC + 0.01 : this.depthGoal, minC, maxC);   // food floats: up to the surface for it
    if (nearO && nearest < 0.9) {
      // passing close to another koi: one goes over, the other under
      const under = this.depth > nearO.depth || (this.depth === nearO.depth && this.index > nearO.index);
      dGoal = under ? maxC : minC;
    }
    let vzT = clamp((dGoal - this.depth) * 0.6, -0.05, 0.05);
    if (this.depth > maxC + 0.005) vzT = -0.06;
    this.vz += (vzT - this.vz) * Math.min(1, dt / 0.7);
    this.depth = Math.max(minC * 0.95, this.depth + this.vz * dt);

    // ---- move the head and extend the trail the body will follow
    this.u += (this.speed * dt) / tl;
    this.replanT -= dt;
    if (this.u >= 1) {
      // on to the next stretch: drop the oldest control point, take up the planned one
      this.u -= 1;
      const c = this.cp;
      c.copyWithin(0, 2);
      sl[0] = sl[2]; sl[1] = sl[3]; sl[2] = 0; sl[3] = 0;   // the points have each moved up one place
      this.planNext(school, b, true);
      this.replanT = 1.5;
    } else if (this.replanT <= 0) { this.planNext(school, b); this.replanT = lure === 1 ? 0.35 : 1.5; }
    this.path(this.u);
    this.x = pt[0]; this.y = pt[1];
    const h = Math.atan2(pt[3], pt[2]);
    this.turnRate += (wrap(h - this.heading) / Math.max(dt, 1e-4) - this.turnRate) * Math.min(1, dt / 0.25);
    this.heading = h;
    this.roll += (clamp(this.turnRate * bl * 0.6, -0.22, 0.22) - this.roll) * Math.min(1, dt / 0.4);
    const last = this.trail[0];
    if (Math.hypot(this.x - last.x, this.y - last.y, -this.depth - last.z) >= 0.006) {
      const node = this.spare.pop() ?? { x: 0, y: 0, z: 0 };
      node.x = this.x; node.y = this.y; node.z = -this.depth;
      this.trail.unshift(node);
      let acc = 0;
      for (let i = 1; i < this.trail.length; i++) {
        const a = this.trail[i - 1], c = this.trail[i];
        acc += Math.hypot(a.x - c.x, a.y - c.y, a.z - c.z);
        if (acc > L * 1.15 + 0.03) {
          while (this.trail.length > i + 1) this.spare.push(this.trail.pop()!);
          break;
        }
      }
    }

    // ---- pectoral fins: spread and scull when slow or braking, tucked in when fast;
    // the fin on the inside of a turn opens wider
    const slow = clamp(1 - bl / 0.35, 0, 1);
    const brake = clamp((this.speed - target) / (0.08 * L), 0, 1);
    const turn = clamp(this.turnRate / 0.9, -1, 1);
    let spread = 0.2 + 0.5 * slow + 0.35 * brake;
    if (this.burst) spread *= 0.4;
    this.spreadL += (clamp(spread + 0.35 * Math.max(0, turn), 0, 1) - this.spreadL) * Math.min(1, dt / 0.35);
    this.spreadR += (clamp(spread + 0.35 * Math.max(0, -turn), 0, 1) - this.spreadR) * Math.min(1, dt / 0.35);
    this.finPhase += TAU * (0.8 + 0.9 * slow) * this.finK * dt;
    this.finPhaseR += TAU * (0.8 + 0.9 * slow) * this.finK * (1.0 + 0.25 * this.drift(t * 0.23 + 40 + this.index * 3.1)) * dt;
  }

  /**
   * Spine joints. The line the head has just swum (its trail, by arc length) gives the turn;
   * the body takes that up stiffly, and the tail beat is added last.
   */
  computeJoints() {
    const L = this.len, trail = this.trail, base = this.base, head = this.head, ang = this.ang, sp = this.spine;
    head.x = this.x; head.y = this.y; head.z = -this.depth;
    const n = trail.length + 1;        // the points of the path: the head, then its trail
    let seg = 0, segStart = 0;
    for (let j = 0; j < JOINTS; j++) {
      const a = (j / (JOINTS - 1)) * L;
      while (seg < n - 2) {
        const p = seg === 0 ? head : trail[seg - 1], q = trail[seg];
        const l = Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);
        if (segStart + l >= a) break;
        segStart += l; seg++;
      }
      const i0 = Math.min(seg, n - 2), i1 = Math.min(seg + 1, n - 1);
      const p = i0 === 0 ? head : trail[i0 - 1], q = trail[i1 - 1];
      const l = Math.max(1e-6, Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z));
      const f = (a - segStart) / l;   // may run past the end: extrapolate straight back
      base[j * 3] = p.x + (q.x - p.x) * f; base[j * 3 + 1] = p.y + (q.y - p.y) * f; base[j * 3 + 2] = p.z + (q.z - p.z) * f;
    }
    // The shape first, then where it lies. Head and shoulders are one straight piece (for now
    // along the chord of the trail under them); behind it each piece of the spine turns as the
    // trail does, the trunk only in part (FLEX), the tail in full.
    const fa = Math.atan2(base[1] - base[STIFF * 3 + 1], base[0] - base[STIFF * 3]);
    let prev = 0, rel = 0;
    for (let j = 0; j < JOINTS - 1; j++) {
      const a = Math.atan2(base[j * 3 + 1] - base[j * 3 + 4], base[j * 3] - base[j * 3 + 3]);
      rel = j === 0 ? wrap(a - fa) : rel + wrap(a - prev);
      prev = a;
      ang[j] = FLEX[j] * rel;
    }
    // (evened out along the body, so a wrinkle in the trail never shows as a kink)
    let most = 0, was = ang[0];
    for (let j = 1; j < JOINTS - 2; j++) {
      const v = 0.25 * was + 0.5 * ang[j] + 0.25 * ang[j + 1];
      was = ang[j]; ang[j] = v;
      if (Math.abs(v) > most) most = Math.abs(v);
    }
    most = Math.max(most, Math.abs(ang[JOINTS - 2]));
    // The whole curve is scaled down as it nears the most a koi bends: in a tight turn the
    // tail swings wide of the head's path, the body does not curl up.
    const k = most > 1e-5 ? (BEND_MAX * Math.tanh(most / BEND_MAX)) / most : 1;
    this.bent = (most * k) / BEND_MAX;
    let x = base[0], y = base[1];
    sp[0] = x; sp[1] = y;
    for (let j = 0; j < JOINTS - 1; j++) {
      const d = Math.hypot(base[j * 3 + 3] - base[j * 3], base[j * 3 + 4] - base[j * 3 + 1]);
      const a = fa + k * ang[j];
      x -= Math.cos(a) * d; y -= Math.sin(a) * d;
      sp[j * 2 + 2] = x; sp[j * 2 + 3] = y;
    }
    // A body that stiff cannot lie along the trail through a turn: laid from the head back, its
    // tail would swing wide, and the fish would seem to skid. So the whole body is turned about
    // the head until the tail tip is back on the line to where the trail says it should be: head
    // and tail tip keep to the way the head went, and the trunk between them cuts the corner
    // like a bowstring. The middle of the fish then moves along its own length, the head swings
    // into the turn and the tail out of it, as a real fish turns; and since the trail never
    // leaves the view, neither does the tail.
    const tx = sp[JOINTS * 2 - 2] - sp[0], ty = sp[JOINTS * 2 - 1] - sp[1];
    const bx = base[JOINTS * 3 - 3] - base[0], by = base[JOINTS * 3 - 2] - base[1];
    const lead = Math.atan2(tx * by - ty * bx, tx * bx + ty * by);
    const lc = Math.cos(lead), ls = Math.sin(lead);
    for (let j = 1; j < JOINTS; j++) {
      const ex = sp[j * 2] - sp[0], ey = sp[j * 2 + 1] - sp[1];
      sp[j * 2] = sp[0] + ex * lc - ey * ls; sp[j * 2 + 1] = sp[1] + ex * ls + ey * lc;
    }
    // The tail beat: one wave travelling towards the tail, next to nothing at the head and
    // most of it in the rear third; smaller while the body is already curved into a turn, so
    // the two never pile up.
    const swing = L * this.amp * (1 - 0.4 * this.bent);
    const out = this.joints;
    for (let j = 0; j < JOINTS; j++) {
      const s = j / (JOINTS - 1);
      const a = Math.max(0, j - 1) * 2, c = Math.min(JOINTS - 1, j + 1) * 2;
      const fx = sp[a] - sp[c], fy = sp[a + 1] - sp[c + 1], fl = Math.hypot(fx, fy) || 1;
      const lat = swing * SWING[j] * Math.sin((TAU * s) / this.waveLen - this.phase);
      const o = out[j];
      o.x = sp[j * 2] - (fy / fl) * lat; o.y = sp[j * 2 + 1] + (fx / fl) * lat; o.z = base[j * 3 + 2];
    }
  }

  write(buf: Float32Array, o: number) {
    const j = this.joints;
    buf[o] = this.len; buf[o + 1] = this.variety; buf[o + 2] = this.seed; buf[o + 3] = this.phase;
    const scull = 0.1 + 0.28 * clamp(1 - this.speed / this.len / 0.35, 0, 1);
    const pec = (spread: number, ph: number, at: number) => {
      buf[at] = 0.32 + 1.05 * spread + scull * Math.sin(ph);
      buf[at + 1] = 0.1 + 0.1 * spread;
      buf[at + 2] = 1.4 * scull * Math.cos(ph);
      buf[at + 3] = 0.25 + 0.2 * Math.sin(ph - 0.7);
    };
    pec(this.spreadL, this.finPhase, o + 4);
    pec(this.spreadR, this.finPhaseR, o + 8);
    buf[o + 12] = 0.35 + 0.22 * (this.spreadL + this.spreadR);
    // the thin trailing edge of the tail fin lags the spine's wave a little: the wave carries on
    // into the fin (its wave number along the fin, and its phase at the fin's root)
    const wave = TAU / this.waveLen;
    buf[o + 13] = wave * 0.22;
    buf[o + 14] = (0.006 + 0.3 * this.amp) * (1 - 0.4 * this.bent);
    buf[o + 15] = wave * 0.78 - Math.PI / 2;
    for (let i = 0; i < JOINTS; i++) {
      const a = j[Math.max(0, i - 1)], c = j[Math.min(JOINTS - 1, i + 1)];
      let fx = a.x - c.x, fy = a.y - c.y, fz = a.z - c.z;
      const fl = Math.hypot(fx, fy, fz) || 1; fx /= fl; fy /= fl; fz /= fl;
      // banked into turns: "up" leans towards the inside of the turn
      const sx = -fy, sy = fx, sl = Math.hypot(sx, sy) || 1;
      let ux = (sx / sl) * this.roll, uy = (sy / sl) * this.roll, uz = 1;
      // left = up x forward, then up = forward x left
      let yx = uy * fz - uz * fy, yy = uz * fx - ux * fz, yz = ux * fy - uy * fx;
      const yl = Math.hypot(yx, yy, yz) || 1; yx /= yl; yy /= yl; yz /= yl;
      ux = fy * yz - fz * yy; uy = fz * yx - fx * yz; uz = fx * yy - fy * yx;
      const b = o + 16 + i * 12;
      buf[b] = j[i].x + ORIGIN.x; buf[b + 1] = j[i].y + ORIGIN.y; buf[b + 2] = j[i].z; buf[b + 3] = 1;
      buf[b + 4] = yx; buf[b + 5] = yy; buf[b + 6] = yz; buf[b + 7] = 0;
      buf[b + 8] = ux; buf[b + 9] = uy; buf[b + 10] = uz; buf[b + 11] = 0;
    }
  }
}

/** The koi of the pond: behaviour on the CPU, one storage buffer of spines for the GPU. */
export class KoiSchool {
  readonly fish: Koi[] = [];
  readonly data: Float32Array;
  /** Per koi: min x, min y, max x, max y of the patch of water surface its shadow passes through. */
  readonly shadowBounds: Float32Array;
  private sunSlope: [number, number];
  private bounds: Bounds = { halfW: 1.6, halfH: 0.9 };
  private spawned = false;
  private time = 0;
  private rnd: () => number;
  private foreseeT = 0;

  constructor(private bed: BedClearance) {
    this.rnd = mulberry32(POND.fish.seed);
    const list = POND.fish.koi.slice(0, POND.fish.count);
    list.forEach(([variety, len], i) => {
      this.fish.push(new Koi(i, len, VARIETIES[variety], this.rnd() * 100, 0.22 + 0.16 * this.rnd(), this.rnd));
    });
    this.data = new Float32Array(Math.max(1, this.fish.length) * KOI_FLOATS);
    this.shadowBounds = new Float32Array(Math.max(1, this.fish.length) * 4);
    const el = (POND.sun.elevation * Math.PI) / 180, az = (POND.sun.azimuth * Math.PI) / 180;
    const d = refract([-Math.cos(el) * Math.cos(az), -Math.cos(el) * Math.sin(az), -Math.sin(el)], [0, 0, 1], 1 / POND.ior);
    this.sunSlope = [d[0] / d[2], d[1] / d[2]];
  }

  get count() { return this.fish.length; }
  get viewBounds() { return this.bounds; }
  /** Where the middle of the koi's part of the view lies in the pond. */
  get origin() { return ORIGIN; }

  /**
   * A touch on the water at (x, y) in the pond (m). The koi take it for food and come over:
   * to the place itself, or to the open water nearest to it within their part of the view.
   */
  lure(x: number, y: number) {
    if (!this.spawned) return;
    const mx = Math.max(0.05, this.bounds.halfW - EDGE), my = Math.max(0.05, this.bounds.halfH - EDGE);
    let px = clamp(x - ORIGIN.x, -mx, mx), py = clamp(y - ORIGIN.y, -my, my);
    for (let j = 0; j < 30 && !inBox(px, py, mx, my); j++) { px *= 0.94; py *= 0.94; }   // out of the lilies
    if (ISLE.r > 0) {   // and off their island
      const ex = px - ISLE.x, ey = py - ISLE.y, d = Math.hypot(ex, ey), r = ISLE.r + ISLE_EDGE + 0.06;
      if (d < r) { px = ISLE.x + (d > 1e-3 ? (ex / d) * r : r); py = ISLE.y + (d > 1e-3 ? (ey / d) * r : 0); }
    }
    // Each koi gets a place of its own beside it, a third of a turn apart, so that three large
    // fish do not all make for one point: taken in the order they lie round the place, turned
    // so that each has the least way to go.
    const open = (x: number, y: number) => inBox(x, y, mx, my) && (ISLE.r === 0 || Math.hypot(x - ISLE.x, y - ISLE.y) >= ISLE.r + ISLE_EDGE);
    const order = this.fish.map(f => ({ f, a: Math.atan2(f.y - py, f.x - px) })).sort((p, q) => p.a - q.a);
    const n = order.length;
    let sx = 0, sy = 0;
    order.forEach((o, k) => { sx += Math.cos(o.a - (k * TAU) / n); sy += Math.sin(o.a - (k * TAU) / n); });
    const base = Math.atan2(sy, sx);
    order.forEach((o, k) => {
      const a = base + (k * TAU) / n, x = px + SLOT * Math.cos(a), y = py + SLOT * Math.sin(a);
      if (n > 1 && open(x, y)) o.f.attract(x, y); else o.f.attract(px, py);
    });
  }

  setLayout(layout: Layout) {
    const halfH = POND.camera.viewHalfShort / Math.min(1, layout.aspect);
    const stage = layout.stage ?? { x: 0, y: 0, halfW: halfH * layout.aspect, halfH };
    if (this.spawned) for (const f of this.fish) f.move(ORIGIN.x - stage.x, ORIGIN.y - stage.y);
    ORIGIN = { x: stage.x, y: stage.y };
    this.bounds = { halfW: stage.halfW, halfH: stage.halfH };
    KEEP = keepOut(this.bounds.halfW, this.bounds.halfH);
    ISLE = isle(this.bounds.halfW, this.bounds.halfH);
    if (!this.spawned) this.spawn();
    for (const f of this.fish) f.fit(this.bounds);
  }

  private spawn() {
    const { halfW, halfH } = this.bounds;
    const mx = Math.max(0.05, halfW - EDGE), my = Math.max(0.05, halfH - EDGE);
    const n = this.fish.length;
    for (let i = 0; i < n; i++) {
      const f = this.fish[i];
      // the best of many random places and headings: the whole body in view, open water ahead,
      // and as far as can be from the koi already placed (head, middle and tail alike)
      let bx = 0, by = 0, bh = 0, best = -1;
      for (let tries = 0; tries < 400; tries++) {
        const x = (this.rnd() * 2 - 1) * mx, y = (this.rnd() * 2 - 1) * my, h = this.rnd() * TAU;
        const cx = Math.cos(h), cy = Math.sin(h);
        if (!inBox(x, y, mx, my) || !inBox(x + cx * MIN_EDGE, y + cy * MIN_EDGE, mx, my)) continue;
        if (inLilies(x - cx * f.len * 0.5, y - cy * f.len * 0.5, halfW, halfH) || inLilies(x - cx * f.len, y - cy * f.len, halfW, halfH)) continue;
        if (nearIsle(x - cx * f.len, y - cy * f.len, x + cx * MIN_EDGE, y + cy * MIN_EDGE, ISLE.r + ISLE_EDGE)) continue;
        if (!open(x + cx * MIN_EDGE, y + cy * MIN_EDGE, cx, cy, 3, mx, my)) continue;
        if (Math.abs(x - cx * f.len) > halfW - 0.06 || Math.abs(y - cy * f.len) > halfH - 0.06) continue;
        let near = 9;
        for (let j = 0; j < i; j++) {
          const o = this.fish[j], ox = Math.cos(o.heading) * o.len, oy = Math.sin(o.heading) * o.len;
          for (let a = 0; a <= 2; a++) for (let c = -1; c <= 2; c++) {
            near = Math.min(near, Math.hypot(x - cx * f.len * a / 2 - (o.x - ox * c / 2), y - cy * f.len * a / 2 - (o.y - oy * c / 2)));
          }
        }
        if (near > best) { best = near; bx = x; by = y; bh = h; }
      }
      if (best < 0) {
        // a view too small for that: side by side along its longer side
        bh = halfW >= halfH ? 0 : Math.PI / 2;
        const off = ((i + 0.5) / n * 2 - 1) * 0.6;
        bx = halfW >= halfH ? 0 : off * mx; by = halfW >= halfH ? off * my : 0;
      }
      f.spawn(bx, by, bh);
    }
    for (const f of this.fish) { f.fit(this.bounds); f.planNext(this.fish, this.bounds); }
    this.spawned = true;
  }

  update(dt: number) {
    const steps = Math.max(1, Math.ceil(dt / (1 / 60)));
    const h = dt / steps;
    for (let s = 0; s < steps; s++) {
      this.time += h;
      // four times a second every koi looks along its path and settles who gives way to whom
      this.foreseeT -= h;
      if (this.foreseeT <= 0) {
        this.foreseeT = 0.25;
        for (const f of this.fish) f.foresee();
        for (const f of this.fish) f.judge(this.fish, 0.25);
      }
      for (const f of this.fish) f.step(h, this.time, this.fish, this.bounds, this.bed);
    }
    const sb = this.shadowBounds, [kx, ky] = this.sunSlope;
    for (let i = 0; i < this.fish.length; i++) {
      const f = this.fish[i];
      f.computeJoints();
      f.write(this.data, i * KOI_FLOATS);
      // same projection as koi_shadow.wgsl: back along the sun ray to where it entered the water
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let j = 0; j < JOINTS; j++) {
        const p = f.joints[j];
        const ex = p.x + ORIGIN.x - kx * p.z, ey = p.y + ORIGIN.y - ky * p.z;
        if (ex < x0) x0 = ex; if (ex > x1) x1 = ex;
        if (ey < y0) y0 = ey; if (ey > y1) y1 = ey;
      }
      const pad = 0.3 * f.len;   // fins reach this far from the spine
      sb[i * 4] = x0 - pad; sb[i * 4 + 1] = y0 - pad; sb[i * 4 + 2] = x1 + pad; sb[i * 4 + 3] = y1 + pad;
    }
  }
}
