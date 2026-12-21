// Pass 1 of the bed: a heightfield of river stones resting on sand, and their colours.
// Every stone is an individual, randomly sized, squashed, rotated and wobbly-edged dome;
// several size classes are stacked and the highest surface wins, as when stones pile up.

@group(1) @binding(0) var heightOut: texture_storage_2d<r32float, write>;
@group(1) @binding(1) var albedoOut: texture_storage_2d<rgba8unorm, write>;

struct Hit {
  h: f32,       // height above the local bed (m)
  layer: u32,   // size class, 99 = sand
  id: vec2i,    // stone cell, used as its identity
  q: vec2f,     // position in the stone's own frame (-1..1)
  d: f32,       // normalised distance from the stone's centre
};

// where big stones gather and where gravel and sand take over
fn zone(p: vec2f) -> f32 { return smoothstep(0.32, 0.72, fbm(p * 0.9 + vec2f(3.1, 7.4), 41u, 4)); }

fn stoneLayer(p: vec2f, cell: f32, rmin: f32, rmax: f32, pLow: f32, pHigh: f32,
              hmin: f32, hmax: f32, seed: u32, layer: u32, best: ptr<function, Hit>) {
  let c = vec2i(floor(p / cell));
  for (var j = -1; j <= 1; j++) {
    for (var i = -1; i <= 1; i++) {
      let id = c + vec2i(i, j);
      let ctr = (vec2f(id) + vec2f(rand(id, seed + 1u), rand(id, seed + 2u))) * cell;
      if (rand(id, seed) > mix(pLow, pHigh, zone(ctr))) { continue; }
      let r = mix(rmin, rmax, rand(id, seed + 3u)) * cell;
      let d0 = p - ctr;
      if (dot(d0, d0) > r * r * 1.3) { continue; }
      let ang = rand(id, seed + 5u) * TAU;
      let cs = cos(ang);
      let sn = sin(ang);
      let loc = vec2f(cs * d0.x + sn * d0.y, -sn * d0.x + cs * d0.y);
      let asp = mix(0.56, 1.0, rand(id, seed + 4u));
      let q = loc / vec2f(r, r * asp);
      let th = atan2(q.y, q.x);
      let ph = rand(id, seed + 8u) * TAU;
      let wob = 1.0 + 0.06 * sin(2.0 * th + ph) + 0.045 * sin(3.0 * th + ph * 1.7) + 0.022 * sin(5.0 * th + ph * 2.3);
      let d = length(q) / wob;
      if (d >= 1.0) { continue; }
      let tops = mix(1.6, 2.8, rand(id, seed + 9u));              // flatter or rounder tops
      let prof = pow(1.0 - pow(d, tops), 0.5);
      let hm = mix(hmin, hmax, rand(id, seed + 6u)) * mix(0.7, 1.0, asp);
      let h = hm * prof - hm * 0.4 * rand(id, seed + 7u);          // some sit deeper in the sand
      if (h > (*best).h) { *best = Hit(h, layer, id, q, d); }
    }
  }
}

fn floorBase(p: vec2f) -> f32 {
  let n = fbm(p * 0.45 + vec2f(11.0, 5.0), 7u, 4) * 2.0 - 1.0;
  let slope = p.x * 0.42 - p.y * 0.12;                           // shallow on the left, deeper to the right
  return -(S.pond.x + S.pond.y * clamp(n * 1.4 + slope, -1.0, 1.0));
}

fn sandHeight(p: vec2f) -> f32 {
  let ripple = sin(dot(p, vec2f(38.0, 21.0)) + fbm(p * 6.0, 5u, 3) * 6.0) * 0.0006;
  return 0.0022 * fbm(p * 40.0, 3u, 4) + 0.0007 * vnoise(p * 420.0, 9u) + ripple - 0.002;
}

fn sandAlbedo(p: vec2f) -> vec3f {
  let grain = vnoise(p * 1100.0, 21u);
  let m = fbm(p * 18.0, 23u, 4);
  var c = mix(vec3f(0.17, 0.15, 0.10), vec3f(0.33, 0.29, 0.20), m);
  c *= 0.87 + 0.26 * grain;
  // a few flecks of dark grit and pale quartz, kept faint so the bed stays a quiet backdrop
  let fl = rand(vec2i(floor(p * 700.0)), 27u);
  c = select(c, c * 0.65, fl > 0.95);
  c = select(c, mix(c, vec3f(0.55, 0.52, 0.46), 0.4), fl < 0.02);
  return c;
}

const STONE_MEAN = vec3f(0.31, 0.27, 0.22);   // the average of the stone kinds below

fn stoneAlbedo(hit: Hit, p: vec2f) -> vec3f {
  let s = hash2(hit.id, 100u + hit.layer * 31u);
  let r0 = f32(s & 255u) / 255.0;
  let r1 = f32((s >> 8u) & 255u) / 255.0;
  let r2 = f32((s >> 16u) & 255u) / 255.0;
  let r3 = f32((s >> 24u) & 255u) / 255.0;
  let q = hit.q;
  var base: vec3f;
  var speckle = 0.0;
  if (r0 < 0.22) { base = vec3f(0.30, 0.29, 0.27); speckle = 1.0; }        // grey granite
  else if (r0 < 0.40) { base = vec3f(0.42, 0.33, 0.22); }                  // sandstone
  else if (r0 < 0.53) { base = vec3f(0.12, 0.13, 0.14); }                  // slate
  else if (r0 < 0.63) { base = vec3f(0.56, 0.53, 0.47); }                  // quartzite
  else if (r0 < 0.75) { base = vec3f(0.36, 0.21, 0.12); }                  // iron-stained
  else if (r0 < 0.88) { base = vec3f(0.17, 0.19, 0.15); }                  // green basalt
  else { base = vec3f(0.28, 0.24, 0.20); speckle = 0.6; }                  // mixed pebble
  // the stones of one stream bed are kin: each kind keeps its character, but none stands out
  // as much darker, paler or redder than its neighbours (the koi are the subject)
  base = mix(base, STONE_MEAN, 0.36);
  base *= (0.85 + 0.30 * r1) * 0.8;
  // mottling travels with the stone, so no two stones repeat
  let seed = 300u + (s & 4095u);
  let mott = fbm(q * 2.3 + vec2f(r1, r2) * 40.0, seed, 4);
  var col = base * (0.83 + 0.34 * mott);
  col = mix(col, col * vec3f(1.15, 1.0, 0.8), smoothstep(0.55, 0.8, fbm(q * 1.2, seed + 9u, 3)) * 0.3);
  if (speckle > 0.0) {
    let g = rand(vec2i(floor(p * 500.0)), seed);          // grain size is absolute, not per stone
    col = mix(col, col * 0.78, step(0.9, g) * speckle);
    col = mix(col, vec3f(0.5, 0.48, 0.45), step(g, 0.04) * speckle * 0.22);
  }
  if (r3 < 0.2) {                                                        // quartz vein
    let a = r2 * PI;
    let v = abs(dot(q, vec2f(cos(a), sin(a))) + (fbm(q * 3.0, seed + 5u, 3) - 0.5) * 0.35 - (r1 - 0.5) * 0.6);
    col = mix(col, col * 1.3 + vec3f(0.04), (1.0 - smoothstep(0.015, 0.08, v)) * 0.3);   // faint, not a white outline
  }
  // fine mineral grain, sized in world units
  col *= 0.965 + 0.07 * vnoise(p * 260.0, seed + 11u);
  // wet, darker rim where the stone meets the sediment
  col *= mix(0.5, 1.0, smoothstep(1.0, 0.55, hit.d));
  return col;
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let size = textureDimensions(heightOut);
  if (gid.x >= size.x || gid.y >= size.y) { return; }
  let p = S.world.xy + (vec2f(gid.xy) + 0.5) / vec2f(size) * S.world.zw;

  var best = Hit(sandHeight(p), 99u, vec2i(0), vec2f(0.0), 1.0);
  //           cell   rmin  rmax  pLow  pHigh  hmin    hmax    seed   layer
  stoneLayer(p, 0.20, 0.55, 0.95, 0.04, 0.55, 0.045, 0.085, 1000u, 0u, &best);
  stoneLayer(p, 0.078, 0.62, 0.98, 0.72, 1.0, 0.024, 0.042, 2000u, 1u, &best);
  stoneLayer(p, 0.041, 0.55, 0.93, 0.8, 0.9, 0.011, 0.019, 3000u, 2u, &best);
  stoneLayer(p, 0.019, 0.5, 0.92, 0.95, 0.85, 0.004, 0.008, 4000u, 3u, &best);
  stoneLayer(p, 0.0085, 0.5, 0.9, 0.85, 0.55, 0.0022, 0.0042, 5000u, 4u, &best);

  var col: vec3f;
  if (best.layer == 99u) { col = sandAlbedo(p); } else { col = stoneAlbedo(best, p); }

  // biofilm: thin olive algae, heavier in some regions and on stone tops
  let algae = smoothstep(0.3, 0.75, fbm(p * 1.4 + vec2f(2.0, 9.0), 51u, 5));
  let film = algae * (0.15 + 0.3 * smoothstep(0.0, 0.03, best.h)) + 0.05;
  let algaeCol = mix(vec3f(0.10, 0.14, 0.04), vec3f(0.15, 0.18, 0.06), fbm(p * 11.0, 57u, 3));
  col = mix(col, algaeCol, clamp(film, 0.0, 0.75));
  // silt settles in the low gaps
  col = mix(col, vec3f(0.14, 0.13, 0.08), (1.0 - smoothstep(-0.002, 0.006, best.h)) * 0.5);

  let h = floorBase(p) + best.h;
  textureStore(heightOut, gid.xy, vec4f(h, 0.0, 0.0, 1.0));
  textureStore(albedoOut, gid.xy, vec4f(sqrt(clamp(col, vec3f(0.0), vec3f(1.0))), 1.0));   // sqrt: more precision in darks
}
