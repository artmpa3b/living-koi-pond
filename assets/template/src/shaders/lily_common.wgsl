// Water lilies: floating leaves and flowers. Each is one small quad; its outline, veins,
// petals and shading are worked out per pixel from a handful of numbers, so a leaf costs two
// triangles and no texture. This part is shared by the colour pass and the shadow pass.

struct Leaf {
  pos: vec4f,    // centre x, y (m), radius (m), rotation (rad)
  // seed; kind: 0 leaf, 1 the shade under a flower, 2 flower;
  // leaf: age 0..1 and the half-angle of its notch (rad); flower: how far open 0..1 and its height above the water (m)
  look: vec4f,
};
@group(1) @binding(0) var<storage, read> leaves: array<Leaf>;
@group(1) @binding(1) var samp: sampler;
@group(1) @binding(2) var surfaceTex: texture_2d<f32>;

const QUAD = 1.3;     // the quad reaches this many radii from the centre: room for the shade along the rim
const RIDE = 0.12;    // how far a floating thing is carried along by a wave, per unit of its slope (m)

fn hs(seed: f32, i: f32) -> f32 { return fract(sin(seed * 12.9898 + i * 78.233) * 43758.5453); }

fn corner(vi: u32) -> vec2f {
  var c = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0));
  return c[vi];
}

// Riding the water: a leaf follows the slope of the surface under it, averaged over its own
// size, so only waves longer than the leaf move it. It tilts with them and is carried a few
// millimetres to and fro, as anything afloat is.
struct Afloat { centre: vec2f, slope: vec2f };
fn afloat(k: u32) -> Afloat {
  let c = leaves[k].pos.xy;
  let r = leaves[k].pos.z * 0.6;
  var s = textureSampleLevel(surfaceTex, samp, waterUV(c), 0.0).yz;
  s += textureSampleLevel(surfaceTex, samp, waterUV(c + vec2f(r, 0.0)), 0.0).yz;
  s += textureSampleLevel(surfaceTex, samp, waterUV(c - vec2f(r, 0.0)), 0.0).yz;
  s += textureSampleLevel(surfaceTex, samp, waterUV(c + vec2f(0.0, r)), 0.0).yz;
  s += textureSampleLevel(surfaceTex, samp, waterUV(c - vec2f(0.0, r)), 0.0).yz;
  s *= 0.2;
  return Afloat(c + s * RIDE, s);
}

// ---------------------------------------------------------------- the leaf
// Distance to the leaf's outline, in radii (negative inside). q is in the leaf's own frame:
// the notch opens along +x. No two leaves alike: the outline is a circle pushed in and out by
// a few slow waves and a fine scalloping, the notch is a V whose two sides differ and whose
// corners are rounded, and here and there something has taken a bite out of the rim.
fn padApex(seed: f32) -> vec2f { return vec2f(0.02 + 0.06 * hs(seed, 5.0), 0.0); }

fn padSd(q: vec2f, seed: f32, notch: f32, age: f32) -> f32 {
  let r = length(q);
  let phi = atan2(q.y, q.x);
  let a = vec4f(hs(seed, 1.0), hs(seed, 2.0), hs(seed, 3.0), hs(seed, 4.0)) * TAU;
  let rho = 0.935 + 0.038 * sin(2.0 * phi + a.x) + 0.022 * sin(3.0 * phi + a.y) + 0.012 * sin(5.0 * phi + a.z)
          + 0.007 * sin(8.0 * phi + a.w) + 0.004 * sin(13.0 * phi + a.x * 3.0) + 0.003 * sin(21.0 * phi + a.y * 5.0);
  var sd = r - rho;
  let v = q - padApex(seed);
  let rr = length(v);
  let lop = (hs(seed, 6.0) - 0.5) * 0.7;
  let flare = 1.3 + 1.6 * hs(seed, 7.5);
  let al = notch * (1.0 + sign(v.y) * lop) * (1.0 + flare * pow(smoothstep(0.5, 1.02, rr), 2.0));
  let dW = rr * sin(clamp(atan2(abs(v.y), v.x) - al, -1.5708, 1.5708));
  sd = max(sd, -dW);
  for (var b = 0; b < 2; b++) {
    let fb = f32(b);
    if (hs(seed, 20.0 + fb) < 0.2 + 0.5 * age) {
      let th = 0.6 + hs(seed, 22.0 + fb) * (TAU - 1.2);
      let rb = 0.03 + 0.055 * hs(seed, 24.0 + fb);
      sd = max(sd, rb - length(q - vec2f(cos(th), sin(th)) * (0.96 + 0.5 * rb)));
    }
  }
  return sd;
}

// ---------------------------------------------------------------- the flower
// Five rings of petals, from the outermost, which lie almost flat on the water, to the
// innermost, which stand nearly upright round the stamens. Seen from above an upright petal
// is short; `tilt` is how steeply the ring rises.
const RINGS = 5;
struct Ring { n: f32, len: f32, wid: f32, tilt: f32 };
fn ring(l: i32, open: f32) -> Ring {
  var N = array<f32, 5>(9.0, 8.0, 8.0, 6.0, 5.0);
  var LEN = array<f32, 5>(1.0, 0.87, 0.71, 0.54, 0.38);
  var WID = array<f32, 5>(0.2, 0.19, 0.17, 0.145, 0.115);
  var TILT = array<f32, 5>(0.1, 0.26, 0.48, 0.78, 1.1);
  let shut = 1.0 - open;
  return Ring(N[l], LEN[l] * (1.0 - 0.16 * shut * (1.0 - f32(l) * 0.25)), WID[l], TILT[l] + 0.4 * shut);
}

// A flower is never a perfect rosette: it leans, so from above it is a little longer one way.
fn flowerSpace(p: vec2f, seed: f32) -> vec2f {
  let sa = hs(seed, 41.0) * TAU;
  let ax = vec2f(cos(sa), sin(sa));
  return p + ax * dot(p, ax) * (0.05 + 0.09 * hs(seed, 40.0));
}

struct Hit {
  sd: f32,     // distance to the petal's outline, in flower radii (negative inside)
  t: f32,      // along the petal: 0 at its foot, 1 at the tip
  s: f32,      // across it: -1 and 1 at the margins
  h: f32,      // a number of its own
  d: vec2f,    // the way it points
};

// One petal: number k of n in its ring. Each has its own length, width, direction and bow.
fn petal(p: vec2f, k: f32, n: f32, len: f32, wid: f32, phase: f32, seed: f32) -> Hit {
  let kk = k - n * floor(k / n);
  let h1 = hs(seed, kk * 7.13 + n * 1.7);
  let h2 = hs(seed, kk * 3.71 + n * 2.3 + 0.5);
  let ang = phase + (k + (h1 - 0.5) * 0.46) * TAU / n;
  let L = len * (0.84 + 0.26 * h2);
  let W = wid * (0.84 + 0.3 * hs(seed, kk * 5.3 + n));
  let d = vec2f(cos(ang), sin(ang));
  let x = dot(p, d);
  let t = x / L;
  let tc = clamp(t, 0.0, 1.0);
  let y = d.x * p.y - d.y * p.x + (h2 - 0.5) * 0.3 * L * tc * (1.0 - tc);
  // broadest below the middle, narrowing to a short point
  let hw = W * 2.5 * pow(tc, 0.55) * pow(1.0 - tc, 0.92);
  return Hit(max(abs(y) - hw, max(-x, x - L)), t, y / max(hw, 1e-3), h1, d);
}

// The petal of a ring that is seen at p. Neighbours overlap: every other one lies on top.
// `under` is how close p is to the edge of a petal lying over the one returned (0 far .. 1).
struct RingHit { hit: Hit, under: f32 };
fn ringHit(p: vec2f, rg: Ring, phase: f32, seed: f32) -> RingHit {
  let u = (atan2(p.y, p.x) - phase) / TAU * rg.n;
  let k0 = floor(u + 0.5);
  let k1 = k0 + select(-1.0, 1.0, u > k0);
  let a = petal(p, k0, rg.n, rg.len, rg.wid, phase, seed);
  let b = petal(p, k1, rg.n, rg.len, rg.wid, phase, seed);
  let aTop = fract(k0 * 0.5) > 0.25;
  if (a.sd < 0.0 && b.sd < 0.0) {
    if (aTop) { return RingHit(a, 0.0); }
    return RingHit(b, 0.0);
  }
  if (a.sd < b.sd) { return RingHit(a, select(0.0, 1.0 - smoothstep(0.0, 0.11, b.sd), !aTop)); }
  return RingHit(b, select(0.0, 1.0 - smoothstep(0.0, 0.11, a.sd), aTop));
}

fn ringPhase(l: i32, seed: f32) -> f32 { return hs(seed, 50.0 + f32(l)) * TAU; }

// Outline of the whole flower (for its shadow), in flower radii.
fn flowerSd(p0: vec2f, seed: f32, open: f32) -> f32 {
  let p = flowerSpace(p0, seed);
  var sd = length(p) - 0.45;
  for (var l = 0; l < 2; l++) {
    sd = min(sd, ringHit(p, ring(l, open), ringPhase(l, seed), seed + f32(l) * 13.7).hit.sd);
  }
  return sd;
}
