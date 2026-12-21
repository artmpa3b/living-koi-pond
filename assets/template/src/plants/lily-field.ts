import { POND } from '../config';

/**
 * Where the water lilies float and how they stir.
 *
 * Most groups sit in corners of the view, anchored to the frame as the koi's swimming room
 * is: on any screen they frame the pond. Each has a triangle of its corner to itself
 * (`keepOut`): no koi's head swims into it, so the fish pass by the leaves, at most a fin or
 * the tail under the rim of one. One more group, leaves only, floats in open water a little
 * right of the middle and ties the corners together; the koi swim round it (`isle`).
 *
 * Nothing here is simulated leaf by leaf. A leaf drifts a few millimetres and turns a degree
 * or two on slow sums of sines (shared in part by its group), and gives way a little, on a
 * spring, when a koi swims past close under the surface. Riding the waves is added on the GPU
 * (lily_common.wgsl), from the water surface the pond already computes.
 */

/** One floating thing as the shaders see it (struct Leaf in lily_common.wgsl). */
export const LEAF_FLOATS = 8;
export const KIND = { pad: 0, shade: 1, flower: 2 } as const;

interface Item {
  x: number; y: number; r: number; rot: number; seed: number; kind: number;
  a: number;      // leaf: age, 0 fresh .. 1 old;          flower: how far open, 0..1
  b: number;      // leaf: half-angle of its notch (rad);  flower: height above the water (m)
  group: number;
  link: number;   // the shade under a flower moves with that flower (its index), else -1
}

// Measured from the two edges of the view that meet in the group's corner (m): a along x, b
// along y. Leaves: a, b, radius, where the notch points (degrees, in the same mirrored frame),
// age, notch half-angle (degrees). Flowers: a, b, radius, how far open.
type PadDef = readonly [number, number, number, number, number, number];
type FlowerDef = readonly [number, number, number, number];
interface Group {
  corner: number;                    // 0 bottom left, 1 bottom right, 2 top left, 3 top right
  keep: readonly [number, number];   // legs of the triangle the koi keep out of, along x and y
  minHalfW: number;                  // left out of views narrower than this (half width, m)
  pads: readonly PadDef[];
  flowers: readonly FlowerDef[];
}

const GROUPS: readonly Group[] = [
  {
    // the main group: six leaves and two flowers
    corner: 0, keep: [1.04, 0.88], minHalfW: 0,
    pads: [
      [0.148, 0.171, 0.118, 205, 0.42, 9], [0.422, 0.114, 0.1, 318, 0.3, 12], [0.125, 0.439, 0.088, 72, 0.55, 6],
      [0.382, 0.37, 0.08, 148, 0.08, 14], [0.667, 0.097, 0.071, 28, 0.92, 10], [0.097, 0.576, 0.059, 251, 0.2, 11],
    ],
    flowers: [[0.279, 0.245, 0.101, 1], [0.535, 0.235, 0.083, 0.72]],
  },
  {
    corner: 3, keep: [0.86, 0.74], minHalfW: 0,
    pads: [[0.137, 0.148, 0.109, 118, 0.36, 8], [0.382, 0.097, 0.078, 262, 0.14, 13], [0.108, 0.393, 0.071, 12, 0.62, 10], [0.4, 0.3, 0.062, 190, 0.3, 7]],
    flowers: [[0.33, 0.285, 0.092, 0.9]],
  },
  {
    corner: 1, keep: [0.55, 0.5], minHalfW: 1.3,
    pads: [[0.114, 0.108, 0.092, 240, 0.48, 11], [0.314, 0.068, 0.061, 65, 0.86, 8], [0.074, 0.296, 0.052, 335, 0.12, 13]],
    flowers: [],
  },
];

// The island: a tight, lopsided group of leaves in open water. Where its middle is, as a share
// of the view's half width and half height; then its leaves, as above but measured from that
// middle (x to the right, y up, the notch's direction in degrees as it is).
const ISLAND = {
  at: [0.22, 0.1],
  pads: [
    [-0.07, -0.04, 0.115, 200, 0.38, 10], [0.1, 0.04, 0.095, 40, 0.18, 13],
    [-0.02, 0.125, 0.08, 290, 0.6, 8], [0.08, -0.105, 0.062, 120, 0.05, 12],
  ] as readonly PadDef[],
};
const ISLE_CLEAR = 0.085;      // a koi's head passes at least this far from the island's leaves (m): half its body's width and a little more

// The pond in view is always 1.8 m on its short side, but a narrow or upright window shows
// much less water than a wide one, and three koi need most of it. So there the plants are
// smaller and sit closer in: by this factor, 1 from a half width of FULL_W up.
const FULL_W = 1.55, SMALL = 0.74;
const small = (halfW: number) => Math.min(1, Math.max(SMALL, halfW / FULL_W));

/** The island's leaves in a view of this size (fewer and smaller where the water is narrow), with the circle that holds them. */
function island(halfW: number, halfH: number) {
  if (!POND.lilies.on) return null;
  const narrow = halfW < 1.4, k = small(halfW);
  const pads = ISLAND.pads.slice(0, narrow ? 3 : 4).map(p => [p[0] * k, p[1] * k, p[2] * k, p[3], p[4], p[5]]);
  // the smallest circle round all of them, near enough: step towards whichever reaches furthest
  let cx = 0, cy = 0, r = 0;
  for (let i = 1; i <= 60; i++) {
    let far = pads[0]; r = 0;
    for (const p of pads) { const d = Math.hypot(p[0] - cx, p[1] - cy) + p[2]; if (d > r) { r = d; far = p; } }
    if (i < 60) { cx += (far[0] - cx) / (i + 1); cy += (far[1] - cy) / (i + 1); }
  }
  const x0 = ISLAND.at[0] * halfW, y0 = ISLAND.at[1] * halfH;
  return { pads, x0, y0, x: x0 + cx, y: y0 + cy, r };
}

/**
 * The disc of open water the koi leave to the island: no path crosses it (r 0: there is none,
 * or the view is a close-up with no room to swim round).
 */
export function isle(halfW: number, halfH: number) {
  const is = island(halfW, halfH);
  if (!is || Math.min(halfW, halfH) < 0.75) return { x: 0, y: 0, r: 0 };
  return { x: is.x, y: is.y, r: is.r + ISLE_CLEAR };
}

const FLOWER_HEIGHT = 0.05;   // a flower stands this far above the water (m)
const deg = Math.PI / 180;

function shown(g: Group, halfW: number) { return POND.lilies.on && halfW >= g.minHalfW; }

/**
 * Per corner (0 bottom left, 1 bottom right, 2 top left, 3 top right) the two legs, along x
 * and along y from the corner of the view, of the triangle the koi leave to the lilies; 0, 0
 * where there are none.
 */
export function keepOut(halfW: number, halfH: number): Float64Array {
  const k = new Float64Array(8);
  if (Math.min(halfW, halfH) < 0.75) return k;   // a close-up: no room to swim round them
  for (const g of GROUPS) {
    if (!shown(g, halfW)) continue;
    k[g.corner * 2] = g.keep[0] * small(halfW);
    k[g.corner * 2 + 1] = g.keep[1] * small(halfW);
  }
  return k;
}

const ISLAND_GROUP = GROUPS.length;

/** Everything afloat in a view of this size, in drawing order: leaves, shades, flowers. */
export function lilies(halfW: number, halfH: number): Item[] {
  const pads: Item[] = [], shades: Item[] = [], flowers: Item[] = [];
  const az = POND.sun.azimuth * deg, el = POND.sun.elevation * deg, k = small(halfW);
  GROUPS.forEach((g, gi) => {
    if (!shown(g, halfW)) return;
    const sx = g.corner & 1 ? 1 : -1, sy = g.corner & 2 ? 1 : -1;
    const at = (a: number, b: number) => [sx * (halfW - a * k), sy * (halfH - b * k)];
    g.pads.forEach(([a, b, r, rot, age, notch], i) => {
      const [x, y] = at(a, b), t = rot * deg;
      pads.push({ x, y, r: r * k, rot: Math.atan2(-sy * Math.sin(t), -sx * Math.cos(t)), seed: 1 + gi * 17.3 + i * 5.71, kind: KIND.pad, a: age, b: notch * deg, group: gi, link: -1 });
    });
    g.flowers.forEach(([a, b, r0, open], i) => {
      const [x, y] = at(a, b), seed = 3 + gi * 11.9 + i * 7.37, r = r0 * k;
      // its shade falls on the leaves beside it, away from the sun by its height
      const off = (FLOWER_HEIGHT * k) / Math.tan(el) + 0.1 * r;
      shades.push({ x: x - Math.cos(az) * off, y: y - Math.sin(az) * off, r: r * 1.05, rot: 0, seed, kind: KIND.shade, a: 0, b: 0, group: gi, link: flowers.length });
      flowers.push({ x, y, r, rot: seed * 2.4, seed, kind: KIND.flower, a: open, b: FLOWER_HEIGHT * k, group: gi, link: -1 });
    });
  });
  const is = island(halfW, halfH);
  if (is) {
    is.pads.forEach(([dx, dy, r, rot, age, notch], i) => {
      pads.push({ x: is.x0 + dx, y: is.y0 + dy, r, rot: rot * deg, seed: 2 + ISLAND_GROUP * 17.3 + i * 5.71, kind: KIND.pad, a: age, b: notch * deg, group: ISLAND_GROUP, link: -1 });
    });
  }
  for (const s of shades) s.link += pads.length + shades.length;
  return [...pads, ...shades, ...flowers];
}

/** A point of a koi the leaves feel: where it is and how deep (z below the surface is negative). */
interface Swimmer { speed: number; heading: number; joints: readonly { x: number; y: number; z: number }[] }
const FELT = [0, 12, 24];   // head, middle and tail root of the spine

const frac = (v: number) => v - Math.floor(v);
const hash = (seed: number, i: number) => frac(Math.sin(seed * 12.9898 + i * 78.233) * 43758.5453);

export class LilyField {
  /** LEAF_FLOATS per item, ready for the GPU. */
  data = new Float32Array(LEAF_FLOATS);
  count = 0;
  private items: Item[] = [];
  private wake = new Float32Array(0);   // per item: offset x, y (m), turn (rad) and their rates
  private ox = 0;                       // where the middle of the plants' part of the view lies in the pond
  private oy = 0;

  /** Lays the plants out in a part of the view of this half size, its middle at (ox, oy) in the pond. */
  setView(halfW: number, halfH: number, ox = 0, oy = 0) {
    this.ox = ox; this.oy = oy;
    this.items = lilies(halfW, halfH);
    this.count = this.items.length;
    this.data = new Float32Array(Math.max(1, this.count) * LEAF_FLOATS);
    this.wake = new Float32Array(this.count * 6);
    this.items.forEach((it, i) => {
      this.data.set([it.x + ox, it.y + oy, it.r, it.rot, it.seed, it.kind, it.a, it.b], i * LEAF_FLOATS);
    });
  }

  update(dt: number, t: number, fish: readonly Swimmer[]) {
    const d = this.data, w = this.wake;
    for (let i = 0; i < this.count; i++) {
      const it = this.items[i], o = i * LEAF_FLOATS, q = i * 6;
      if (it.link >= 0) continue;   // done below, with its flower
      const flower = it.kind === KIND.flower;
      // slow drift: the group as a whole, and each leaf a little by itself
      const g = it.group * 2.17, s = it.seed;
      const own = flower ? 0.0012 : 0.0026, turn = flower ? 0.012 : 0.024;
      const w1 = 0.17 + 0.16 * hash(s, 1), w2 = 0.29 + 0.2 * hash(s, 2), p1 = hash(s, 3) * 6.283, p2 = hash(s, 4) * 6.283;
      let ox = 0.004 * Math.sin(0.097 * t + g) + 0.0022 * Math.sin(0.23 * t + g * 1.7) + own * Math.sin(w1 * t + p1);
      let oy = 0.004 * Math.sin(0.083 * t + g + 1.3) + 0.0022 * Math.sin(0.19 * t + g * 2.3) + own * Math.sin(w2 * t + p2);
      let orot = turn * Math.sin(0.13 * t + p2) + 0.4 * turn * Math.sin(0.31 * t + p1);

      // the water a passing koi pushes aside nudges the leaf away and turns it a little
      let fx = 0, fy = 0, torque = 0;
      for (const f of fish) {
        const hx = Math.cos(f.heading), hy = Math.sin(f.heading);
        for (const j of FELT) {
          const p = f.joints[j], dx = it.x - p.x, dy = it.y - p.y, d2 = dx * dx + dy * dy;
          if (d2 > 0.2) continue;
          const dist = Math.sqrt(d2) + 1e-4;
          const near = Math.exp(-d2 / 0.05) * Math.max(0.15, 1 + p.z / 0.35) * f.speed;
          fx += (dx / dist) * near; fy += (dy / dist) * near;
          torque += ((hx * dy - hy * dx) / dist) * near;
        }
      }
      const K = flower ? 0.03 : 0.07, W0 = 1.1, DAMP = 2 * 0.65 * W0;
      w[q + 3] += (K * fx - W0 * W0 * w[q] - DAMP * w[q + 3]) * dt;
      w[q + 4] += (K * fy - W0 * W0 * w[q + 1] - DAMP * w[q + 4]) * dt;
      w[q + 5] += (K * 4 * torque - W0 * W0 * w[q + 2] - DAMP * w[q + 5]) * dt;
      w[q] += w[q + 3] * dt; w[q + 1] += w[q + 4] * dt; w[q + 2] += w[q + 5] * dt;
      ox += w[q]; oy += w[q + 1]; orot += w[q + 2];

      d[o] = it.x + ox + this.ox; d[o + 1] = it.y + oy + this.oy; d[o + 3] = it.rot + orot;
    }
    for (let i = 0; i < this.count; i++) {
      const it = this.items[i];
      if (it.link < 0) continue;
      const o = i * LEAF_FLOATS, f = it.link * LEAF_FLOATS, fl = this.items[it.link];
      d[o] = it.x + d[f] - fl.x; d[o + 1] = it.y + d[f + 1] - fl.y;
    }
  }

  /** For inspection (?stats): every leaf and flower, where it floats now. */
  list() {
    return this.items.map((it, i) => ({ kind: it.kind, x: this.data[i * LEAF_FLOATS], y: this.data[i * LEAF_FLOATS + 1], r: it.r, baseX: it.x + this.ox, baseY: it.y + this.oy }));
  }
}
