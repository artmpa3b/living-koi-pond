// Koi colour pass. Each fish is drawn as it is seen through a flat water surface (the pond pass
// adds the extra wobble of the waves). Output is premultiplied: light leaving the fish after the
// water between it and the surface has absorbed and scattered it, plus coverage and depth.

@group(1) @binding(1) var samp: sampler;
@group(1) @binding(2) var causticTex: texture_2d<f32>;
@group(1) @binding(3) var geoTex: texture_2d<f32>;
@group(1) @binding(4) var fieldsTex: texture_2d<f32>;
@group(1) @binding(5) var lilyShadowTex: texture_2d<f32>;   // shade of the floating leaves (lily_shadow.wgsl)

override LILY_SHADOW: f32 = 0.9;
override LILY_PEN_BASE: f32 = 0.004;
override LILY_PEN_SPREAD: f32 = 0.09;

override EYE_S: f32 = 0.068;
override EYE_Y: f32 = 0.05;
override EYE_Z: f32 = 0.02;

struct VOut {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
  @location(1) nrm: vec3f,
  @location(2) rest: vec4f,
  @location(3) aux: vec4f,
  @location(4) @interpolate(flat) id: u32,
};

// Where a point under the water appears on screen: solve Snell's law for the spot on the (flat)
// surface where the camera ray bends towards it, then project that spot.
fn projectThroughWater(p: vec3f) -> vec4f {
  let H = S.camera.z;
  let ior = S.pond.w;
  let h = max(-p.z, 0.0005);
  let d = p.xy - S.camera.xy;
  let r = length(d);
  var rs = r * H / (H + h / ior);   // paraxial first guess
  for (var i = 0; i < 3; i++) {
    let a = sqrt(rs * rs + H * H);
    let b = sqrt((r - rs) * (r - rs) + h * h);
    let f = rs / a - ior * (r - rs) / b;
    let df = H * H / (a * a * a) + ior * h * h / (b * b * b);
    rs = clamp(rs - f / df, 0.0, r);
  }
  let s = d * (rs / max(r, 1e-6));
  let ndc = vec2f(s.x / (H * S.camera.w * S.timing.x), s.y / (H * S.camera.w));
  return vec4f(ndc, clamp(h, 0.0, 1.0), 1.0);
}

@vertex
fn vs(@location(0) a0: vec4f, @location(1) a1: vec4f, @location(2) a2: vec4f,
      @builtin(instance_index) k: u32) -> VOut {
  let d = deformKoi(a0, a1, a2, k);
  var o: VOut;
  o.clip = projectThroughWater(d.pos);
  o.world = d.pos;
  o.nrm = d.nrm;
  o.rest = a0;
  o.aux = a2;
  o.id = k;
  return o;
}

// ---------------------------------------------------------------- colour patterns
const WHITE = vec3f(0.78, 0.76, 0.70);
const HI = vec3f(0.68, 0.085, 0.028);        // koi red: deep where the pigment is thick,
const HI_THIN = vec3f(0.80, 0.24, 0.045);    // orange where it is thin
const SUMI = vec3f(0.022, 0.021, 0.026);     // koi black
const GOLD = vec3f(0.80, 0.47, 0.18);        // golden-cream of a Yamabuki Ogon: deepest along the back,
const GOLD_PALE = vec3f(0.82, 0.64, 0.41);   // paler cream on the head, down the flanks and in the fins
const ORANGE = vec3f(0.92, 0.28, 0.035);
const CREAM = vec3f(0.80, 0.69, 0.50);
const KI = vec3f(0.88, 0.62, 0.08);       // yellow of Ki Utsuri
const PLATINUM = vec3f(0.85, 0.86, 0.84);

struct Mat { alb: vec3f, alpha: f32, metal: f32, rough: f32, spec: f32 };

// Large colour patches from smooth noise in the fish's own body coordinates. Scales overlap
// from head to tail, so where a patch begins (its front edge) the colour shows softly through
// the white scales on top (sashi), while its rear edge is crisp (kiwa).
fn patchMask(q: vec2f, seed: f32, freq: vec2f, th: f32, aa: f32) -> f32 {
  let p = q * freq + vec2f(seed * 3.17, seed * 1.93);
  let a = gnoised(p, 301u);
  let b = gnoised(p * 2.7 + vec2f(5.1, 2.3), 307u);
  let n = a.x + 0.28 * b.x;
  let towardsTail = (a.y + 0.28 * 2.7 * b.y) * freq.x;
  let w = mix(0.012, 0.075, smoothstep(-3.0, 3.0, towardsTail)) + aa;
  return smoothstep(th - w, th + w, n);
}

// Overlapping scales in staggered rows: a faint shadow just behind each scale's rim, plus a
// random value per scale. Fades out before the scales get small enough to shimmer.
struct Scale { shade: f32, rnd: f32, off: vec2f, fade: f32 };
fn scales(s: f32, arc: f32, size: f32, fw: f32) -> Scale {
  let q = vec2f(s, arc) / size;
  let row = floor(q.y);
  // staggered rows, each nudged a little so the scales never line up into a grid
  let qx = q.x + 0.5 * (row - 2.0 * floor(row * 0.5)) + 0.18 * (rand(vec2i(i32(row), 5), 431u) - 0.5);
  let cell = vec2i(i32(floor(qx)), i32(row));
  let fx = fract(qx);
  let fy = fract(q.y);
  let rim = 0.4 + (0.42 + 0.16 * rand(cell, 437u)) * sqrt(max(0.0, 1.0 - (2.0 * fy - 1.0) * (2.0 * fy - 1.0)));
  let dist = fx - rim;
  let px = max(fw / size, 1e-4);
  // a thin bright rim, then the shadow it casts on the scale behind
  let shade = exp(-max(dist, 0.0) / 0.22) * smoothstep(-px * 1.5, px * 1.5, dist)
            - 0.5 * smoothstep(-0.1 - px, -0.02, dist) * (1.0 - smoothstep(-0.02, px, dist));
  let fade = 1.0 - smoothstep(0.22, 0.55, fw / size);
  // past the rim lies the next scale back, so a scale's outline is two rounded rims, not a box
  let own = dist < 0.0;
  let id = cell + vec2i(select(1, 0, own), 0);
  return Scale(shade * fade, rand(id, 433u), vec2f(select(fx - 1.5, fx - 0.5, own), fy - 0.5), fade);
}

// q: where the pattern is read (the middle of the scale this point lies on)
fn bodyMat(variety: u32, seed: f32, q: vec2f, s: f32, zN: f32, aa: f32) -> Mat {
  // pigment is never even: thick and deep in places, thin and orange in others
  let thick = 0.5 + 0.5 * gnoised(q * vec2f(11.0, 17.0) + vec2f(seed * 1.31, 7.7), 313u).x;
  let hi = mix(HI_THIN, HI, smoothstep(0.0, 0.6, thick));
  let sumiCol = SUMI * (1.0 + 1.6 * (1.0 - smoothstep(0.0, 0.55, thick)));
  let back = smoothstep(-0.55, 0.05, zN);                     // patterns sit on the back and upper flanks
  let snout = smoothstep(0.02, 0.05, s);
  let tailBand = 1.0 - smoothstep(0.66, 0.74, s);             // a clean band before the tail
  let head = 1.0 - smoothstep(0.06, 0.2, s);
  // wet skin under water hardly reflects: a faint, broad sheen, never a hard highlight
  var m = Mat(WHITE, 1.0, 0.0, 0.46, 0.028);
  switch variety {
    case 0u: {   // Kohaku: white with large red patches, usually one on the head
      let red = patchMask(q, seed, vec2f(5.0, 8.5), -0.04 - 0.22 * head, aa) * back * snout * tailBand;
      m.alb = mix(WHITE, hi, red);
    }
    case 1u: {   // Showa: black base wrapped by red and white
      let red = patchMask(q, seed, vec2f(4.6, 8.0), 0.05 - 0.2 * head, aa) * back * snout * tailBand;
      let white = patchMask(q, seed + 4.1, vec2f(4.2, 7.5), 0.02, aa) * (1.0 - red);
      m.alb = mix(mix(sumiCol, WHITE, white), hi, red);
    }
    case 2u: {   // Sanke: Kohaku with small black spots on the back, none on the head
      let red = patchMask(q, seed, vec2f(5.2, 8.5), 0.0 - 0.18 * head, aa) * back * snout * tailBand;
      let sumi = patchMask(q, seed + 9.3, vec2f(10.0, 13.0), 0.3, aa) * back
                 * smoothstep(0.2, 0.28, s) * (1.0 - smoothstep(0.64, 0.72, s));
      m.alb = mix(mix(WHITE, hi, red), sumiCol, sumi);
    }
    case 3u: {   // Yamabuki Ogon: solid metallic gold
      // satin, not chrome: the sheen comes from each scale, the head is paler and smoother
      let flank = 1.0 - smoothstep(0.0, 0.8, zN);
      m.alb = mix(GOLD, GOLD_PALE, clamp(0.6 * head + 0.6 * flank, 0.0, 1.0)) * (0.88 + 0.2 * thick);
      m.metal = 0.3; m.rough = 0.56;
    }
    case 4u: {   // Orenji Ogon: metallic orange
      m.alb = ORANGE * (0.88 + 0.2 * thick);
      m.metal = 0.36; m.rough = 0.52;
    }
    case 5u: {   // cream, with a soft pearly sheen
      m.alb = CREAM * (0.94 + 0.06 * back);
      m.metal = 0.12; m.rough = 0.48;
    }
    case 6u: {   // Ki Utsuri: black with yellow
      let ki = patchMask(q, seed, vec2f(4.6, 8.0), -0.05 - 0.2 * head, aa) * snout;
      m.alb = mix(sumiCol, KI, ki);
    }
    default: {   // Platinum Ogon
      m.alb = PLATINUM * (0.9 + 0.16 * thick);
      m.metal = 0.42; m.rough = 0.5;
    }
  }
  return m;
}

fn finColour(variety: u32) -> vec3f {
  switch variety {
    case 3u: { return GOLD_PALE; }
    case 4u: { return ORANGE * 1.05; }
    case 5u: { return CREAM; }
    case 6u: { return KI; }
    case 7u: { return PLATINUM; }
    default: { return WHITE; }
  }
}

// Fins are thin and translucent, stiffened by bony rays that fan out from the root.
fn finMat(variety: u32, part: u32, u: f32, v: f32, rayAA: f32) -> Mat {
  var rays: f32;
  var edge: f32;
  if (part == 3u) {            // dorsal: rays run up from the base
    rays = u * 16.0; edge = v;
  } else if (part == 4u) {     // tail: rays fan out from the peduncle
    rays = (v + 1.0) * 9.0; edge = max(abs(v) * 0.5, u);
  } else {
    rays = (v + 1.0) * 4.5; edge = max(abs(v), u);
  }
  // the bony rays split in two on their way out, so the fin's edge is finely ribbed
  let branch = smoothstep(0.45, 0.7, u) * (1.0 - smoothstep(0.15, 0.3, rayAA));
  let ray = mix(smoothstep(0.5, 1.0, cos(TAU * rays)), smoothstep(0.35, 1.0, cos(TAU * rays * 2.0)) * 0.8, branch)
          * (1.0 - smoothstep(0.3, 0.6, rayAA));
  var col = finColour(variety);
  if (part == 1u && (variety == 1u || variety == 6u)) {
    // motoguro: black at the root of the pectoral fins
    col = mix(SUMI, col, smoothstep(0.22, 0.46, u + 0.06 * sin(v * 7.0)));
  }
  if (variety == 6u) { col = mix(col, SUMI, ray * (1.0 - smoothstep(0.15, 0.55, u)) * 0.8); }
  col = mix(col, col * 1.12 + 0.02, ray);
  // thick and milky at the root, a thin clear membrane towards the edge
  var alpha = mix(0.62, 0.16, smoothstep(0.0, 0.9, edge)) + 0.24 * ray;
  if (part == 1u || part == 2u) {
    // the first ray of a paired fin is a stout spine: an opaque leading edge
    alpha += 0.3 * smoothstep(0.55, 0.95, v) * (1.0 - smoothstep(0.75, 1.0, u));
  }
  alpha = min(alpha, 0.9) * (1.0 - 0.85 * smoothstep(0.8, 1.0, edge));
  var m = Mat(col, alpha, 0.0, 0.5, 0.02);
  if (variety == 3u) { m.metal = 0.1; m.rough = 0.56; }
  if (variety == 7u) { m.metal = 0.25; m.rough = 0.5; }
  if (variety == 4u) { m.metal = 0.2; m.rough = 0.5; }
  return m;
}

// What a mirror-like fish skin sees under water: the bright sky squeezed into Snell's window
// overhead, and beyond it the dim green water reflected by the underside of the surface.
fn envUnder(R: vec3f, depth: f32, sigma: vec3f, scatterCol: vec3f, sunI: f32) -> vec3f {
  let window = smoothstep(0.55, 0.78, R.z);
  let sky = vec3f(0.85, 0.97, 1.08) * 1.1 * exp(-sigma * depth);
  let water = scatterCol * sunI * 0.06;
  return mix(water, sky, window);
}

fn fieldsAt(p: vec2f) -> vec4f { return textureSampleLevel(fieldsTex, samp, waterUV(p), 0.0); }

struct FOut { @location(0) color: vec4f, @location(1) depth: vec4f };

@fragment
fn fs(in: VOut) -> FOut {
  // screen-space footprints first, while control flow is uniform
  let fwRest = fwidth(in.rest.xy);
  let fwArc = fwidth(in.aux.z);
  let fwFin = fwidth(in.aux.xy);

  let k = in.id;
  let info = fish[k].info;
  let variety = u32(info.y + 0.5);
  let seed = info.z;
  let part = u32(in.rest.w + 0.5);
  let s = in.rest.x;
  let P = in.world;

  var n = normalize(in.nrm);
  var m: Mat;
  var scaleShade = 0.0;
  var scaleRand = 0.5;
  var scaleTilt = 0.0;
  var eye = 0.0;
  var flesh = 0.0;   // 1 where a fin is still solid body
  if (part == 0u) {
    let aa = length(fwRest * vec2f(5.0, 8.5)) * 0.8;
    // scales cover the body from behind the gill cover to the tail
    let SIZE = 0.0175;
    let sc = scales(s, in.aux.z, SIZE, max(fwRest.x, fwArc));
    let scaleZone = smoothstep(0.16, 0.2, s) * (1.0 - smoothstep(0.73, 0.77, s));
    // the pigment lies in the scales, so a colour patch ends along their rounded edges: read
    // the pattern at the middle of the scale (while scales are large enough to be seen)
    let snap = 0.75 * scaleZone * sc.fade;
    // (along the body the edge follows the scales' rounded tips; across it, each scale is
    // read a little to one side or the other, so an edge that runs along the body breaks up
    // scale by scale instead of into long streaks one row wide)
    let q = vec2f(s, in.rest.y)
          - vec2f(sc.off.x, sc.off.y * 0.45 * (1.0 - 0.5 * in.aux.x * in.aux.x) + (sc.rnd - 0.5) * 0.8) * SIZE * snap;
    m = bodyMat(variety, seed, q, s, in.aux.y, aa);
    scaleShade = sc.shade * scaleZone;
    scaleRand = sc.rnd;
    scaleTilt = scaleZone * sc.fade;
    // fukurin: the skin between the scales shows as a fine net, clearest on metallic koi
    var reticulation = 0.24;
    if (variety == 5u || variety == 4u || variety == 7u) { reticulation = 0.36; }
    if (variety == 3u) { reticulation = 0.44; }
    m.alb *= 1.0 - reticulation * scaleShade;
    // no two scales carry quite the same amount of pigment
    m.alb *= 1.0 + (0.2 * scaleRand - 0.1) * scaleZone * sc.fade;
    // living skin is never perfectly even: blotches, and a fine grain on the bare head
    let mottle = gnoised(vec2f(s, in.rest.y) * vec2f(38.0, 52.0) + seed, 331u).x;
    let cloud = gnoised(vec2f(s, in.rest.y) * vec2f(9.0, 13.0) + seed * 2.3, 337u).x;
    m.alb *= 1.0 + 0.09 * mottle + 0.07 * cloud;
    // the head has no scales: thinner skin over the skull, a little warmer and translucent
    let bare = 1.0 - smoothstep(0.15, 0.19, s);
    m.alb = mix(m.alb, m.alb * vec3f(1.04, 0.97, 0.9), 0.55 * bare);
    // a shallow groove along the back where the dorsal fin stands, and the darker dorsal line
    let ridge = exp(-in.aux.x * in.aux.x / (0.09 * 0.09)) * smoothstep(0.24, 0.3, s) * (1.0 - smoothstep(0.6, 0.66, s));
    m.alb *= 1.0 - select(0.12, 0.2, variety == 3u) * ridge * smoothstep(0.2, 0.9, in.aux.y);
    // edge of the gill cover, sweeping back down the sides of the head, with the shadow it casts
    let gill = s - (0.158 + 0.03 * (1.0 - in.aux.y * in.aux.y));
    let gillSide = smoothstep(0.98, 0.6, in.aux.y);
    m.alb *= 1.0 - 0.3 * exp(-gill * gill / (0.003 * 0.003 + fwRest.x * fwRest.x)) * gillSide;
    m.alb *= 1.0 - 0.1 * smoothstep(0.0, 0.004, gill) * (1.0 - smoothstep(0.004, 0.03, gill)) * gillSide;
    // cheek plate in front of it: a fainter curved seam behind the eye
    let cheek = s - (0.105 + 0.02 * (1.0 - in.aux.y * in.aux.y));
    m.alb *= 1.0 - 0.09 * exp(-cheek * cheek / (0.004 * 0.004 + fwRest.x * fwRest.x)) * gillSide * smoothstep(0.25, 0.6, abs(in.aux.x));
    // mouth: fleshy lips at the tip of the snout and the fold behind the upper lip
    let lip = 1.0 - smoothstep(0.004, 0.013, s);
    m.alb = mix(m.alb, m.alb * vec3f(1.0, 0.8, 0.74), 0.6 * lip);
    let fold = s - (0.015 - 0.9 * in.rest.y * in.rest.y / 0.03);
    m.alb *= 1.0 - 0.22 * exp(-fold * fold / (0.0022 * 0.0022 + fwRest.x * fwRest.x)) * (1.0 - smoothstep(0.02, 0.03, abs(in.rest.y)));
    // nostrils
    let ny = abs(in.rest.y) - 0.0145;
    let nos = exp(-((s - 0.03) * (s - 0.03) + ny * ny) / (0.0032 * 0.0032));
    m.alb *= 1.0 - 0.55 * nos;
    // eyes: dark pupil in a narrow golden iris
    let ec = vec3f(EYE_S, sign(in.rest.y) * EYE_Y, EYE_Z);
    let de = length(in.rest.xyz - ec);
    eye = 1.0 - smoothstep(0.0095, 0.0108, de);
    let pupil = 1.0 - smoothstep(0.0058, 0.0068, de);
    m.alb = mix(m.alb, mix(vec3f(0.32, 0.25, 0.12), vec3f(0.006), pupil), eye);
    m.metal = mix(m.metal, 0.0, eye);
    m.rough = mix(m.rough, 0.08, eye);
    m.spec = mix(m.spec, 0.25, eye);
  } else {
    let rayAA = select(length(fwFin) * 4.5, length(fwFin) * 9.0, part == 4u);
    m = finMat(variety, part, in.aux.x, in.aux.y, rayAA);
    if (n.z < 0.0) { n = -n; }   // thin fins are seen from above: light the upper side
    if (part == 4u) {
      // The tail fin does not start at a line: the flesh of the peduncle runs on into its
      // base (furthest along the middle), carrying the body's colour, and thins out into
      // the clear membrane between the rays.
      flesh = 1.0 - smoothstep(0.13, 0.46, in.aux.x + 0.12 * in.aux.y * in.aux.y);
      let root = bodyMat(variety, seed, vec2f(0.772, in.rest.y), 0.772, 0.9, 0.05);
      m.alb = mix(m.alb, root.alb, flesh);
      m.alpha = mix(m.alpha, 1.0, flesh * flesh);
      m.metal = mix(m.metal, root.metal, flesh);
      m.rough = mix(m.rough, root.rough, flesh);
    }
  }

  // ---- light arriving at the fish: same sun, canopy, caustics and water as the stones below
  let depth = max(-P.z, 0.0);
  let L = -S.sunRefr.xyz;
  let fP = fieldsAt(P.xy);
  let turb = fP.g;
  let sigma = S.sigma.xyz * mix(0.82, 1.32, turb);
  let scatterCol = mix(WATER_SCATTER, WATER_OLIVE, turb);
  let canopy = fieldsAt(P.xy + L.xy * (depth / L.z)).b;
  let sunI = S.sunDir.w * canopy;
  let skyOpen = skyUnder(canopy);
  let attIn = exp(-sigma * depth / L.z);
  // caustics: the light bundle passing through the fish is the one that lands on the bed further
  // along the sun ray; nearer the surface it is less focused, so its contrast is lower
  let D = S.sunRefr.xyz;
  let bedZ = textureSampleLevel(geoTex, samp, worldUV(P.xy), 0.0).w;
  let onBed = P.xy + D.xy * ((P.z - bedZ) / -D.z);
  let cBed = textureSampleLevel(causticTex, samp, worldUV(onBed), 0.0).rgb;
  let focus = clamp(depth / max(-bedZ, 0.1), 0.0, 1.0);
  let caus = softCaustic(mix(vec3f(1.0), cBed, 0.5 + 0.35 * focus));
  // a leaf floating between the fish and the sun shades it as it shades the stones
  let lilyMap = textureSampleLevel(lilyShadowTex, samp, waterUV(P.xy + L.xy * (depth / L.z)), 0.0).rgb;
  let lilyShadow = LILY_SHADOW * lilyShade(lilyMap, LILY_PEN_BASE + LILY_PEN_SPREAD * depth / L.z);
  let sun = SUN_COLOR * sunI * caus * attIn * (1.0 - lilyShadow);

  // every scale lies at its own small angle, so the light breaks up across the back
  let tilt = vec2f(cos(scaleRand * TAU), sin(scaleRand * TAU)) * scaleTilt;
  n = normalize(n + vec3f(tilt * 0.07, 0.0));
  let NdL = dot(n, L);
  // flesh scatters light under the skin: the shading wraps softly round the flanks
  var diff = clamp((NdL + 0.3) / 1.3, 0.0, 1.0);
  var ao = 1.0;
  if (part == 0u) {
    // the rounded flanks turn away from the sky and the belly side sees little of it
    ao = 0.4 + 0.6 * smoothstep(-0.6, 0.85, in.aux.y);
  } else {
    diff = mix(abs(NdL) * 0.7 + 0.3, diff, flesh);          // light also passes through the fin
  }
  let ambient = SKY_AMBIENT * 0.8 * skyOpen * exp(-sigma * depth * 1.2) * (0.55 + 0.45 * n.z)
              + scatterCol * sunI * 0.035 * exp(-sigma * depth) * (0.75 - 0.25 * n.z);

  // specular: wet skin barely reflects in water, but the guanine layer of metallic koi does,
  // and each scale is tilted a little differently, which makes Ogon koi sparkle
  let Vw = vec3f(0.0, 0.0, 1.0);
  let nS = normalize(n + vec3f(tilt * 0.22 * m.metal, 0.0));
  let Hh = normalize(L + Vw);
  let nh = max(dot(nS, Hh), 0.0);
  let F0 = mix(vec3f(m.spec), m.alb, m.metal);
  let specSun = sun * ggx(nh, m.rough) * 0.25 * max(NdL, 0.0);
  let env = envUnder(reflect(-Vw, nS), depth, sigma, scatterCol, sunI);

  var col = m.alb * (sun * diff + ambient) * ao * (1.0 - 0.6 * m.metal)
          + F0 * specSun * ao + F0 * env * m.metal * 0.6 * ao;

  // ---- the water between the fish and the surface
  let vp = viewPath(depth * 1.03, depth, sigma, scatterCol, sunI, skyOpen, 1.0, L);
  col = col * vp.trans + vp.inscatter;

  var o: FOut;
  o.color = vec4f(col * m.alpha, m.alpha);
  o.depth = vec4f(depth * m.alpha, 0.0, 0.0, m.alpha);
  return o;
}
