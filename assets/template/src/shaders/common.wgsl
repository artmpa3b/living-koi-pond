// Shared by every pond shader. World units are metres: x right, y up (away from the
// viewer's bottom edge), z up. The water surface rests at z = 0; the bed is below it.

struct Scene {
  viewport: vec4f,  // canvas width, height, 1/width, 1/height (pixels)
  camera: vec4f,    // camera x, y, height above the water, tan(vertical fov / 2)
  timing: vec4f,    // aspect, time (s), delta time (s), exposure
  sunDir: vec4f,    // unit vector towards the sun; w = sun intensity
  sunRefr: vec4f,   // direction sunlight travels once refracted into the water (z < 0)
  sigma: vec4f,     // water extinction per metre (rgb); w = in-scattering strength
  world: vec4f,     // bed / caustic rectangle: x0, y0, width, height
  water: vec4f,     // water-surface rectangle (larger, so oblique light has a source)
  pond: vec4f,      // base depth, depth variation, tallest stone, index of refraction
};
@group(0) @binding(0) var<uniform> S: Scene;

const PI = 3.14159265;
const TAU = 6.28318531;

// ---------------------------------------------------------------- hashing
fn pcg(n: u32) -> u32 {
  var h = n * 747796405u + 2891336453u;
  h = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u;
  return (h >> 22u) ^ h;
}
fn hash2(p: vec2i, seed: u32) -> u32 {
  return pcg((bitcast<u32>(p.x) * 1597334677u) ^ pcg(bitcast<u32>(p.y) ^ (seed * 3812015801u)));
}
fn rand(p: vec2i, seed: u32) -> f32 { return f32(hash2(p, seed) >> 8u) / 16777216.0; }

// ---------------------------------------------------------------- noise
fn vnoise(p: vec2f, seed: u32) -> f32 {
  let i = vec2i(floor(p));
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(rand(i, seed), rand(i + vec2i(1, 0), seed), u.x),
             mix(rand(i + vec2i(0, 1), seed), rand(i + vec2i(1, 1), seed), u.x), u.y);
}
fn fbm(p: vec2f, seed: u32, octaves: i32) -> f32 {
  var s = 0.0; var a = 0.5; var q = p; var norm = 0.0;
  for (var i = 0; i < octaves; i++) {
    s += a * vnoise(q, seed + u32(i) * 17u);
    norm += a;
    q = mat2x2f(1.62, 1.18, -1.18, 1.62) * q;
    a *= 0.5;
  }
  return s / norm;
}

fn worldUV(p: vec2f) -> vec2f { return (p - S.world.xy) / S.world.zw; }
fn waterUV(p: vec2f) -> vec2f { return (p - S.water.xy) / S.water.zw; }

// ---------------------------------------------------------------- gradient noise
// Smooth, non-tiling gradient noise with analytic derivatives (quintic fade). Unlike value
// noise it has no blocky lattice look, so it is used for everything on and in the water.
// Returns (value ~[-0.7, 0.7], d/dx, d/dy).
fn grad2(i: vec2i, seed: u32) -> vec2f {
  let a = rand(i, seed) * TAU;
  return vec2f(cos(a), sin(a));
}
fn gnoised(p: vec2f, seed: u32) -> vec3f {
  let i = vec2i(floor(p));
  let f = fract(p);
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  let ga = grad2(i, seed);
  let gb = grad2(i + vec2i(1, 0), seed);
  let gc = grad2(i + vec2i(0, 1), seed);
  let gd = grad2(i + vec2i(1, 1), seed);
  let va = dot(ga, f);
  let vb = dot(gb, f - vec2f(1.0, 0.0));
  let vc = dot(gc, f - vec2f(0.0, 1.0));
  let vd = dot(gd, f - vec2f(1.0, 1.0));
  let k = va - vb - vc + vd;
  let v = va + u.x * (vb - va) + u.y * (vc - va) + u.x * u.y * k;
  let d = ga + u.x * (gb - ga) + u.y * (gc - ga) + u.x * u.y * (ga - gb - gc + gd)
        + du * (u.yx * k + vec2f(vb, vc) - va);
  return vec3f(v, d);
}

// Where a breeze touches the pond the fine ripples are strong, elsewhere the water is glassy.
// Shared by the surface simulation and the shading so glints follow the same patches.
fn windPatch(p: vec2f, t: f32) -> f32 {
  let n = gnoised(p * 0.65 + vec2f(t * 0.017, -t * 0.011), 21u).x
        + 0.5 * gnoised(p * 1.5 + vec2f(-t * 0.028, t * 0.019) + vec2f(3.7, 8.1), 23u).x;
  return smoothstep(-0.5, 0.45, n);
}
