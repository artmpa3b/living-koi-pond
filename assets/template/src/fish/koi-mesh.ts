/**
 * One koi mesh shared by every fish (instanced). It is built in "spine space", in units of the
 * fish's total length (snout to tail tip = 1):
 *   s  along the spine, 0 at the snout, 1 at the tip of the tail fin
 *   y  to the fish's left
 *   z  up
 * The vertex shader bends it along each fish's animated spine and poses the paired fins.
 *
 * Vertex layout (12 floats):
 *   a0 = (s, y, z, part)      rest position; for paired fins the attachment point
 *   a1 = (ns, ny, nz, side)   rest normal; side = +1 left / -1 right for paired fins
 *   a2 = body: (y/halfWidth, z/halfHeight, arc length from the dorsal line, 0)
 *        fins: (u along the fin, v across it, 0, 0)
 * Parts: 0 body, 1 pectoral fins, 2 pelvic fins, 3 dorsal fin, 4 tail (caudal) fin.
 */

export const BODY_END = 0.78;          // where the body meets the tail fin
export const HALF_HEIGHT_MAX = 0.094;  // tallest half-height of the body (fraction of length)
const STRIDE = 12;

// Top-view half-width and half-height along the body, read from koi photographed from above:
// a blunt rounded head, widest about a third of the way back, a slim caudal peduncle.
const PROFILE: [number, number, number][] = [
  [0.000, 0.000, 0.000],
  [0.004, 0.018, 0.012],
  [0.012, 0.032, 0.022],
  [0.025, 0.044, 0.031],
  [0.050, 0.058, 0.045],
  [0.090, 0.071, 0.059],
  [0.140, 0.082, 0.072],
  [0.200, 0.091, 0.083],
  [0.270, 0.097, 0.090],
  [0.340, 0.098, 0.094],
  [0.420, 0.093, 0.092],
  [0.500, 0.080, 0.083],
  [0.580, 0.061, 0.068],
  [0.650, 0.043, 0.053],
  [0.710, 0.030, 0.041],
  [0.750, 0.025, 0.034],
  [0.768, 0.0228, 0.024],   // the peduncle flattens into the base of the tail fin: no step,
  [0.780, 0.0215, 0.009],   // so no dark line where the body ends
];

/** Monotone cubic (Fritsch-Carlson): smooth, and never overshoots the table. */
function monotone(xs: number[], ys: number[]) {
  const n = xs.length;
  const d: number[] = [];
  const m: number[] = new Array(n).fill(0);
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  return (x: number) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], t = (x - xs[i]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i]
      + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  };
}

export const halfWidth = monotone(PROFILE.map(p => p[0]), PROFILE.map(p => p[1]));
export const halfHeight = monotone(PROFILE.map(p => p[0]), PROFILE.map(p => p[2]));

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** Superellipse cross-section: a broad, muscular back and a slightly flatter, fuller belly. */
function section(s: number, th: number): [number, number, number, number] {
  const c = Math.cos(th), si = Math.sin(th);
  const top = si >= 0;
  const e = 2 / (top ? 2.3 : 2.5);
  const yn = Math.sign(c) * Math.pow(Math.abs(c), e);
  const zn = Math.sign(si) * Math.pow(Math.abs(si), e);
  return [halfWidth(s) * yn, halfHeight(s) * (top ? 1 : 0.94) * zn, yn, zn];
}

const EYE_S = 0.068, EYE_TH = 0.42;
function basePoint(s: number, th: number): V3 { const [y, z] = section(s, th); return [s, y, z]; }
function baseNormal(s: number, th: number): V3 {
  const h = 1e-4;
  const ds = sub(basePoint(Math.min(BODY_END, s + h), th), basePoint(Math.max(0, s - h), th));
  const dt = sub(basePoint(s, th + h), basePoint(s, th - h));
  return norm(cross(dt, ds));
}
const EYES: V3[] = [basePoint(EYE_S, EYE_TH), basePoint(EYE_S, Math.PI - EYE_TH)];

/** Where the gill cover ends, sweeping back down the sides of the head (koi.wgsl draws its edge). */
export const gillLine = (zn: number) => 0.158 + 0.03 * (1 - zn * zn);

/** Body surface with the eyes bulging slightly out of the head and the gill covers standing proud. */
function bodyPoint(s: number, th: number): V3 {
  const p = basePoint(s, th);
  let bump = 0;
  // gill covers: the cheek swells towards its rear edge, then steps down onto the shoulder
  const [, , yn, zn] = section(s, th);
  const g = s - gillLine(zn);
  const side = smoothstep(0.3, 0.8, Math.abs(yn)) * smoothstep(-0.75, -0.2, zn);
  bump += 0.0034 * side * Math.exp(-(g * g) / (g < 0 ? 0.04 * 0.04 : 0.012 * 0.012));
  for (const e of EYES) {
    const d2 = (p[0] - e[0]) ** 2 + (p[1] - e[1]) ** 2 + (p[2] - e[2]) ** 2;
    bump += 0.0042 * Math.exp(-d2 / (0.0105 * 0.0105));
  }
  if (bump < 1e-6) return p;
  const n = baseNormal(s, th);
  return [p[0] + n[0] * bump, p[1] + n[1] * bump, p[2] + n[2] * bump];
}

export interface KoiMesh {
  vertices: Float32Array;
  indices: Uint32Array;
  bodyIndexCount: number;
  eye: V3;   // left eye centre, mirrored for the right one
}

export function buildKoiMesh(): KoiMesh {
  const v: number[] = [];
  const idx: number[] = [];
  const push = (a0: number[], a1: number[], a2: number[]) => { v.push(...a0, ...a1, ...a2); return v.length / STRIDE - 1; };

  // ---- body: rings along the spine, denser at the rounded head and the slim tail
  const R = 72, M = 44;
  const base = v.length / STRIDE;
  for (let i = 0; i < R; i++) {
    const t = i / (R - 1);
    const s = BODY_END * (0.55 * t + 0.45 * (1 - Math.cos(Math.PI * t)) / 2);
    const ring: V3[] = [];
    for (let k = 0; k <= M; k++) ring.push(bodyPoint(s, -Math.PI / 2 + (2 * Math.PI * k) / M));
    // arc length around the section, measured from the dorsal line (for the scale pattern)
    const cum = [0];
    for (let k = 1; k <= M; k++) cum.push(cum[k - 1] + Math.hypot(ring[k][1] - ring[k - 1][1], ring[k][2] - ring[k - 1][2]));
    for (let k = 0; k <= M; k++) {
      const th = -Math.PI / 2 + (2 * Math.PI * k) / M;
      const [, , yn, zn] = section(s, th);
      let n: V3;
      if (i === 0) n = [-1, 0, 0];
      else {
        const h = 1e-4;
        const ds = sub(bodyPoint(Math.min(BODY_END, s + h), th), bodyPoint(s - h, th));
        const dt = sub(bodyPoint(s, th + h), bodyPoint(s, th - h));
        n = norm(cross(dt, ds));
      }
      push([...ring[k], 0], [...n, 0], [yn, zn, cum[k] - cum[M / 2], 0]);
    }
  }
  for (let i = 0; i < R - 1; i++) for (let k = 0; k < M; k++) {
    const a = base + i * (M + 1) + k, b = a + 1, c = a + M + 1, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  // round cap where the peduncle meets the tail fin
  const last = base + (R - 1) * (M + 1);
  const cap = push([BODY_END + 0.004, 0, 0, 0], [0.5, 0, 0.87, 0], [0, 1, 0, 0]);
  for (let k = 0; k < M; k++) idx.push(last + k, cap, last + k + 1);
  const bodyIndexCount = idx.length;

  // ---- fins: (u, v) grids; their shape and motion live in the vertex shader
  const grid = (nu: number, nv: number, vert: (u: number, w: number) => number) => {
    const first = v.length / STRIDE;
    for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) vert(i / nu, -1 + (2 * j) / nv);
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      const a = first + i * (nv + 1) + j, b = a + 1, c = a + nv + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  };
  // pectoral fins: big, rounded, low on the flanks just behind the gill covers
  for (const side of [1, -1]) {
    const s = 0.165;
    grid(12, 10, (u, w) => push([s, side * 0.84 * halfWidth(s), -0.4 * halfHeight(s), 1], [0, 0, 0, side], [u, w, 0, 0]));
  }
  // pelvic fins: smaller, under the belly, mostly hidden from above
  for (const side of [1, -1]) {
    const s = 0.415;
    grid(6, 6, (u, w) => push([s, side * 0.42 * halfWidth(s), -0.85 * halfHeight(s), 2], [0, 0, 0, side], [u, w, 0, 0]));
  }
  // dorsal fin: a long, low sail along the back, laid back the way a cruising koi carries it
  grid(24, 4, (a, w) => {
    const h01 = (w + 1) / 2;
    const s0 = 0.30 + a * 0.29;
    const hd = 0.055 * (1 - 0.55 * a) * Math.min(1, a / 0.06) * (1 - 0.7 * smoothstep(0.88, 1, a));
    const s = s0 + h01 * hd * 0.85;
    const z = halfHeight(s0) * 0.97 + h01 * hd * 0.5;
    return push([s, 0, z, 3], [0, 1, 0, 0], [a, h01, 0, 0]);
  });
  // tail fin: a forked fan with cupped lobes and a notch in the middle
  grid(18, 18, (a, w) => {
    const sr = 0.745;
    const ste = sr + 0.255 * (1 - 0.24 * Math.pow(1 - Math.abs(w), 1.6)) * (1 - 0.05 * Math.pow(Math.abs(w), 6));
    const s = sr + a * (ste - sr);
    // as wide as the peduncle where it leaves the body (no step in the outline), then flaring
    const span = 0.021 + 0.051 * Math.pow(Math.max(0, a - 0.12) / 0.88, 1.2);
    const y = w * span;
    const z = -0.3 * Math.abs(y);
    const n = norm([0, 0.3 * Math.sign(y), 1]);
    return push([s, y, z, 4], [...n, 0], [a, w, 0, 0]);
  });

  return { vertices: new Float32Array(v), indices: new Uint32Array(idx), bodyIndexCount, eye: EYES[0] };
}

function smoothstep(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
