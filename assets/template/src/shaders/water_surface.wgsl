// Water surface, in two passes.
//  heightMain: surface height (m). A broadband wave spectrum whose straight crests are bent by a
//              slow domain warp, short waves that come and go in wind patches, and drifting
//              non-periodic gradient-noise ripples on two scales. Nothing tiles or repeats.
//  slopeMain:  height + slope by central differences, read by refraction, caustics and glints.
// Touches on the water add rings to the height, so the slope pass, and with it refraction,
// caustics and glints, has them too. Other disturbances (fish wakes) can be added the same way.

struct Wave {
  dirK: vec4f,      // direction xy, wavenumber k, angular speed w
  ampPhase: vec4f,  // amplitude, phase, -, -
};
@group(1) @binding(0) var<storage, read> waves: array<Wave>;
@group(1) @binding(1) var heightOut: texture_storage_2d<r32float, write>;
@group(1) @binding(2) var heightIn: texture_2d<f32>;
@group(1) @binding(3) var surfaceOut: texture_storage_2d<rgba16float, write>;
struct Touches {
  shape: vec4f,                 // ring speed (m/s), wavenumber (1/m), fade time (s), life (s)
  count: vec4f,                 // x: how many of the items are in use
  items: array<vec4f, 8>,       // where (xy), when (z, s) and how strong (w: height of the first ring, m)
};
@group(1) @binding(4) var<uniform> touches: Touches;

/**
 * Rings spreading from one touch: a packet of a few crests that leaves the middle, travels
 * outwards, widens a little as it goes (longer waves get ahead of shorter ones) and dies away,
 * both with time and because the same disturbance is spread around an ever longer ring.
 */
fn ringsOf(p: vec2f, touch: vec4f, t: f32) -> f32 {
  let age = t - touch.z;
  if (age <= 0.0 || age >= touches.shape.w) { return 0.0; }
  let r = length(p - touch.xy);
  let width = 0.085 + 0.035 * age;                  // half the packet's depth (m)
  let s = r - touches.shape.x * age;                // distance beyond the front (negative: inside it)
  let x = (s + width) / width;
  if (abs(x) > 2.6) { return 0.0; }
  let packet = exp(-1.6 * x * x);
  let fade = exp(-age / touches.shape.z) * inverseSqrt(1.0 + r / 0.3)
           * (1.0 - exp(-age / 0.07)) * smoothstep(touches.shape.w, touches.shape.w - 1.2, age);
  return touch.w * fade * packet * cos(touches.shape.y * s);
}

const SHORT_K = 31.4;   // waves shorter than 20 cm are the ones a breeze raises and drops

@compute @workgroup_size(8, 8)
fn heightMain(@builtin(global_invocation_id) gid: vec3u) {
  let size = textureDimensions(heightOut);
  if (gid.x >= size.x || gid.y >= size.y) { return; }
  let p = S.water.xy + (vec2f(gid.xy) + 0.5) / vec2f(size) * S.water.zw;
  let t = S.timing.y;

  // slow domain warp: crests curve and wander instead of running in straight parallel lines
  let warp = vec2f(gnoised(p * 1.15 + vec2f(t * 0.021, 0.0), 11u).x,
                   gnoised(p * 1.15 + vec2f(5.2, 1.3 - t * 0.018), 13u).x) * 0.11
           + vec2f(gnoised(p * 3.1 + vec2f(-t * 0.03, 2.0), 15u).x,
                   gnoised(p * 3.1 + vec2f(9.0, t * 0.027), 17u).x) * 0.025;
  let q = p + warp;

  var longH = 0.0;
  var shortH = 0.0;
  let n = arrayLength(&waves);
  for (var i = 0u; i < n; i++) {
    let w = waves[i];
    let v = w.ampPhase.x * sin(w.dirK.z * dot(w.dirK.xy, q) - w.dirK.w * t + w.ampPhase.y);
    if (w.dirK.z < SHORT_K) { longH += v; } else { shortH += v; }
  }

  // organic ripples: two drifting, rotated layers of gradient noise whose interference keeps
  // changing shape
  let r1 = mat2x2f(0.8, 0.6, -0.6, 0.8);
  let r2 = mat2x2f(0.28, -0.96, 0.96, 0.28);
  let ripA = gnoised(r1 * q * 14.0 + vec2f(t * 0.33, t * 0.11), 31u).x
           + gnoised(r2 * q * 14.0 - vec2f(t * 0.27, -t * 0.19), 32u).x;
  let ripB = gnoised(r2 * q * 31.0 + vec2f(-t * 0.21, t * 0.44), 33u).x
           + gnoised(r1 * q * 31.0 + vec2f(t * 0.39, t * 0.17), 34u).x;
  let ripples = ripA * 0.0006 + ripB * 0.0002;

  let gust = windPatch(p, t);
  var h = longH + (shortH + ripples) * mix(0.5, 1.15, gust);
  let touched = u32(touches.count.x);
  for (var i = 0u; i < touched; i++) { h += ringsOf(p, touches.items[i], t); }
  textureStore(heightOut, gid.xy, vec4f(h, 0.0, 0.0, 1.0));
}

fn heightAt(c: vec2i) -> f32 {
  let s = vec2i(textureDimensions(heightIn));
  return textureLoad(heightIn, clamp(c, vec2i(0), s - 1), 0).x;
}

@compute @workgroup_size(8, 8)
fn slopeMain(@builtin(global_invocation_id) gid: vec3u) {
  let size = textureDimensions(surfaceOut);
  if (gid.x >= size.x || gid.y >= size.y) { return; }
  let c = vec2i(gid.xy);
  let ts = S.water.zw / vec2f(size);
  let gx = (heightAt(c + vec2i(1, 0)) - heightAt(c - vec2i(1, 0))) / (2.0 * ts.x);
  let gy = (heightAt(c + vec2i(0, 1)) - heightAt(c - vec2i(0, 1))) / (2.0 * ts.y);
  textureStore(surfaceOut, gid.xy, vec4f(heightAt(c), gx, gy, 0.0));
}
