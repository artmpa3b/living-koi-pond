// Water lilies, colour pass: leaves, then the shade under each flower, then the flowers, into
// a layer of their own (premultiplied) that the pond pass lays over the finished water. They
// are above the water, so nothing here is refracted or tinted by it; they are lit by the same
// sun, sky and canopy shade as everything else.

@group(1) @binding(3) var fieldsTex: texture_2d<f32>;

struct VOut {
  @builtin(position) clip: vec4f,
  @location(0) q: vec2f,                          // across the leaf or flower, in radii, in its own frame
  @location(1) @interpolate(flat) k: u32,
  @location(2) @interpolate(flat) slope: vec2f,   // of the water under it, in its own frame
  @location(3) world: vec2f,
};

@vertex
fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) k: u32) -> VOut {
  let leaf = leaves[k];
  let f = afloat(k);
  let q = corner(vi) * QUAD;
  let c = cos(leaf.pos.w);
  let s = sin(leaf.pos.w);
  let w = f.centre + vec2f(c * q.x - s * q.y, s * q.x + c * q.y) * leaf.pos.z;
  let h = select(0.0, leaf.look.w, leaf.look.y > 1.5);   // a flower stands above the water
  var o: VOut;
  o.clip = vec4f((w - S.camera.xy) / ((S.camera.z - h) * S.camera.w * vec2f(S.timing.x, 1.0)), 0.0, 1.0);
  o.q = q;
  o.k = k;
  o.slope = vec2f(c * f.slope.x + s * f.slope.y, -s * f.slope.x + c * f.slope.y);
  o.world = w;
  return o;
}

// ---------------------------------------------------------------- leaf
// Veins of a water lily leaf: a dozen run out from where the stalk joins it and fork twice on
// the way to the rim. v is measured from that point, in radii.
fn padVeins(v: vec2f, seed: f32, px: f32) -> f32 {
  let r = length(v);
  let n = 8.0 + floor(hs(seed, 14.0) * 4.0);
  let u = atan2(v.y, v.x) / TAU * n + 0.5;
  let j = hs(seed, 30.0 + floor(u));
  let f = fract(u) - 0.5 + (j - 0.5) * 0.24 * smoothstep(0.0, 0.3, r);
  let a1 = abs(f) - 0.25 * smoothstep(0.2 + 0.22 * j, 1.0, r);
  let a2 = abs(abs(a1) - 0.1 * smoothstep(0.6 + 0.16 * j, 1.05, r));
  let arc = a2 * TAU / n * r;
  let w = mix(0.012, 0.004, smoothstep(0.0, 1.0, r));
  return (1.0 - smoothstep(w, w + max(px * 1.5, 0.004), arc)) * (0.5 + 0.5 * (1.0 - r));
}

fn padColour(q: vec2f, px: f32, leaf: Leaf, Ll: vec3f, slope: vec2f, sunI: f32) -> vec4f {
  let seed = leaf.look.x;
  let age = leaf.look.z;
  let sd = padSd(q, seed, leaf.look.w, age);
  let cover = clamp(0.5 - sd / px, 0.0, 1.0);
  let r = length(q);
  let phi = atan2(q.y, q.x);
  let er = q / max(r, 1e-4);

  // ---- colour: every leaf its own green, by age; lighter towards the middle and along the
  // veins, mottled, the old ones yellowing from the rim and spotted brown
  let h1 = hs(seed, 7.0);
  let h2 = hs(seed, 8.0);
  let young = smoothstep(0.3, 0.0, age);
  let old = smoothstep(0.6, 1.0, age);
  var deep = mix(vec3f(0.022, 0.09, 0.014), vec3f(0.036, 0.125, 0.012), h1);
  var lite = mix(vec3f(0.058, 0.175, 0.018), vec3f(0.088, 0.215, 0.016), h2);
  deep = mix(deep, vec3f(0.055, 0.16, 0.012), young * 0.8);
  lite = mix(lite, vec3f(0.125, 0.25, 0.016), young * 0.8);
  deep = mix(deep, vec3f(0.075, 0.095, 0.014), old * 0.8);
  lite = mix(lite, vec3f(0.185, 0.19, 0.02), old * 0.85);
  let mottle = fbm(q * 2.6 + seed * 3.1, 211u, 3);
  let grain = vnoise(q * 34.0 + seed, 215u);
  let rim = smoothstep(-0.14, -0.01, sd);
  var col = mix(deep, lite, clamp(0.12 + 0.95 * mottle - 0.28 * smoothstep(0.55, 1.0, r) + 0.3 * (1.0 - smoothstep(0.0, 0.5, r)), 0.0, 1.0));
  let vein = padVeins(q - padApex(seed), seed, px);
  col = mix(col, col * 1.45 + vec3f(0.012, 0.016, 0.0), vein * 0.55);
  col *= 0.93 + 0.14 * grain;
  col = mix(col, vec3f(0.105, 0.07, 0.035), rim * 0.5 * smoothstep(0.55, 0.9, hs(seed, 9.0)));   // some have a bronze rim
  let yellowing = smoothstep(0.35, 0.75, fbm(q * 3.3 + seed * 5.7, 223u, 3) + 0.35 * rim) * old;
  col = mix(col, vec3f(0.26, 0.21, 0.035), yellowing * 0.7);
  let blot = smoothstep(0.66, 0.76, fbm(q * 5.5 + seed * 9.1, 227u, 3) + 0.12 * rim) * (0.15 + 0.85 * old) * smoothstep(0.2, 0.6, age);
  col = mix(col, vec3f(0.072, 0.04, 0.018), blot * 0.8);
  // the very edge is thin and lets light through: a fine paler line round the leaf
  let lip = smoothstep(-0.05, -0.012, sd);
  col = mix(col, col * 1.3 + vec3f(0.02, 0.022, 0.0), lip * 0.45 * (1.0 - blot));

  // ---- relief: a shallow dish whose rim waves gently and turns up a little, the leaf's own
  // fine unevenness, and the tilt of the water it rides
  let m = 3.0 + floor(hs(seed, 11.0) * 3.0);
  let ph = hs(seed, 12.0) * TAU;
  let wav = 0.07 + 0.07 * hs(seed, 13.0);
  var g = er * (0.16 * r + 3.0 * wav * r * r * sin(m * phi + ph)) + vec2f(-er.y, er.x) * (wav * r * r * m * cos(m * phi + ph));
  g += gnoised(q * 5.0 + seed, 231u).yz * 0.07 + gnoised(q * 19.0 + seed, 233u).yz * 0.02;
  g += er * rim * 0.4;
  g -= er * vein * 0.06;
  let N = normalize(vec3f(-g - slope * 0.8, 1.0));

  // ---- light: sun and sky, and the soft sheen of the waxy skin
  let ndl = max(dot(N, Ll), 0.0);
  let H = normalize(Ll + vec3f(0.0, 0.0, 1.0));
  let sheen = ggx(max(dot(N, H), 0.0), 0.3) * 0.011 * (1.0 - 0.7 * blot) * (0.75 + 0.5 * mottle);
  let lit = col * (SUN_COLOR * sunI * ndl + SKY_AMBIENT * 1.7) + SUN_COLOR * sunI * sheen + vec3f(0.55, 0.72, 0.98) * 0.006;

  // ---- outside the rim: the dark line where water meets the leaf, and on the side away from
  // the sun a little shade, which is what shows that the leaf has thickness
  let out = max(sd, 0.0);
  let away = 0.5 - 0.5 * dot(er, normalize(Ll.xy));
  let shade = 0.34 * exp(-out / 0.012) + 0.3 * away * exp(-out / 0.045);
  return vec4f(lit * cover, cover + (1.0 - cover) * shade);
}

// ---------------------------------------------------------------- flower
fn petalColour(hit: Hit, under: f32, l: i32, tiltR: f32, r: f32, inner: f32, Ll: vec3f, sunI: f32, shadow: f32) -> vec3f {
  let fl = f32(l) * 0.25;                       // 0 outermost ring .. 1 innermost
  let t = clamp(hit.t, 0.0, 1.0);
  let s = clamp(hit.s, -1.0, 1.0);
  // pale at the foot, pink towards the tip, each petal its own depth of pink; the inner rings
  // paler; margins a shade lighter; fine veins along its length
  let deep = vec3f(0.5, 0.055, 0.125);
  let mid = vec3f(0.58, 0.15, 0.22);
  let pale = vec3f(0.64, 0.43, 0.43);
  let tip = smoothstep(0.12, 0.95, t);
  var col = mix(pale, mix(mid, deep, tip * (0.35 + 0.65 * hit.h)), tip * (0.95 - 0.4 * fl));
  col = mix(col, pale, 0.22 * smoothstep(0.3, 1.0, abs(s)));
  col *= 1.0 - 0.13 * tip * (0.5 + 0.5 * cos(s * 19.0 + hit.h * 6.0));
  col *= 0.9 + 0.2 * hit.h;                       // no two petals quite the same
  // cupped across like a spoon, rising towards the tip, where the margins curl in a little
  let side = vec2f(-hit.d.y, hit.d.x);
  let N = normalize(vec3f(-hit.d * tiltR * (0.5 + 0.9 * t) - side * s * abs(s) * (0.34 + 0.4 * t), 1.0));
  let wrap = clamp((dot(N, Ll) + 0.5) / 1.5, 0.0, 1.0);
  // deep between the petals little light arrives; some comes through the petals themselves
  let ao = mix(0.36, 1.0, smoothstep(inner * 0.5, inner * 1.3, r)) * (1.0 - 0.5 * under);
  let through = SUN_COLOR * sunI * (0.09 + 0.1 * tip * (1.0 - fl)) * vec3f(1.0, 0.62, 0.62);
  return col * ao * (SUN_COLOR * sunI * wrap * (1.0 - 0.75 * shadow) + SKY_AMBIENT * 1.9 + through);
}

// The heart of the flower: two rings of stamens with orange anthers round a pale yellow disc.
fn stamens(p: vec2f, px: f32, seed: f32, Ll: vec3f, sunI: f32) -> vec4f {
  let r = length(p);
  if (r > 0.27) { return vec4f(0.0); }
  let phi = atan2(p.y, p.x);
  var col = vec3f(0.16, 0.075, 0.012);            // deep in the cup, between the filaments
  var a = 1.0 - smoothstep(0.12, 0.145, r);       // the heart is solid; the outer stamens stand free
  for (var i = 0; i < 2; i++) {
    let fi = f32(i);
    let n = mix(34.0, 19.0, fi);
    let r0 = mix(0.07, 0.035, fi);
    let u = phi / TAU * n + fi * 0.5 + hs(seed, 60.0 + fi);
    let cell = floor(u);
    let j = hs(seed, 70.0 + cell + fi * 100.0);
    let end = mix(0.215, 0.12, fi) * (0.8 + 0.22 * j);
    let along = (r - r0) / (end - r0);            // 0 at the foot, 1 at the tip
    let f = fract(u) - 0.5 + (j - 0.5) * 0.4 + along * (hs(seed, 71.0 + cell) - 0.5) * 0.5;
    let arc = abs(f) * TAU / n * r;
    let w = mix(0.0055, 0.012, smoothstep(0.5, 0.78, along));   // the anther is thicker than the filament
    let m = (1.0 - smoothstep(w, w + max(px, 0.004), arc)) * step(0.0, along) * (1.0 - smoothstep(1.0, 1.08, along));
    let c = mix(vec3f(0.52, 0.36, 0.03), vec3f(0.56, 0.24, 0.015), smoothstep(0.5, 0.85, along)) * (0.75 + 0.5 * j);
    col = mix(col, c, m);
    a = max(a, m);
  }
  let disc = 1.0 - smoothstep(0.034, 0.048, r);
  col = mix(col, vec3f(0.5, 0.4, 0.06) * (0.8 + 0.3 * cos(phi * 13.0 + seed)), disc);
  col = mix(col, vec3f(0.2, 0.13, 0.015), 1.0 - smoothstep(0.0, 0.013, r));
  let side = dot(p / max(r, 1e-4), normalize(Ll.xy)) * smoothstep(0.03, 0.2, r);
  return vec4f(col * (SUN_COLOR * sunI * (0.78 - 0.22 * side) + SKY_AMBIENT * 1.9) * a, a);
}

fn flowerColour(p0: vec2f, px: f32, leaf: Leaf, Ll: vec3f, sunI: f32) -> vec4f {
  let seed = leaf.look.x;
  let open = leaf.look.z;
  let p = flowerSpace(p0, seed);
  let r = length(p);
  if (r > 1.25) { return vec4f(0.0); }
  // rings in front first, each seen through what the ones before it leave uncovered
  let st = stamens(p, px, seed, Ll, sunI);
  var rgb = st.rgb;
  var A = st.a;
  // a ring is shaded by those above it: by what covers the way from it towards the sun
  let toSun = normalize(Ll.xy) * 0.06;
  var shadow = 1.0 - smoothstep(0.15, 0.24, length(p + toSun));
  var inner = 0.2;
  for (var l = RINGS - 1; l >= 0; l--) {
    let rg = ring(l, open);
    let phase = ringPhase(l, seed);
    let rs = seed + f32(l) * 13.7;
    let rh = ringHit(p, rg, phase, rs);
    let a = clamp(0.5 - rh.hit.sd / px, 0.0, 1.0) * (1.0 - A);
    if (a > 0.0) {
      rgb += petalColour(rh.hit, rh.under, l, rg.tilt, r, inner, Ll, sunI, shadow) * a;
      A += a;
    }
    let above = ringHit(p + toSun * (1.0 + 0.25 * f32(RINGS - 1 - l)), rg, phase, rs).hit.sd;
    shadow = max(shadow, 1.0 - smoothstep(-0.05, 0.09, above));
    inner = rg.len;
  }
  return vec4f(rgb, A);
}

@fragment
fn fs(in: VOut) -> @location(0) vec4f {
  let leaf = leaves[in.k];
  let px = max(length(fwidth(in.q)) * 0.7071, 1e-4);   // one pixel, in radii
  let kind = leaf.look.y;
  // the sun as the leaf sees it, in its own frame
  let c = cos(leaf.pos.w);
  let s = sin(leaf.pos.w);
  let L = S.sunDir.xyz;
  let Ll = vec3f(c * L.x + s * L.y, -s * L.x + c * L.y, L.z);
  let sunI = S.sunDir.w * textureSampleLevel(fieldsTex, samp, waterUV(in.world), 0.0).b;
  if (kind < 0.5) { return padColour(in.q, px, leaf, Ll, in.slope, sunI); }
  if (kind < 1.5) {
    // under a flower the leaves and the water lie in its shade
    return vec4f(0.0, 0.0, 0.0, 0.4 * (1.0 - smoothstep(0.3, 1.05, length(in.q))));
  }
  return flowerColour(in.q, px, leaf, Ll, sunI);
}
