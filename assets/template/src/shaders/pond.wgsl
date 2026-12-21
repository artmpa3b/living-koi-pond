// Final image. For every pixel: camera ray -> wavy water surface -> refracted ray marched
// into the bed heightfield -> bed lit by sun (caustics, shadow) and sky -> absorbed and
// scattered by the green water on the way back -> Fresnel sky reflection and sun glints.
// The koi are rendered in their own pass (as seen through flat water) and composited here, after
// the water in front of the bed and before the surface reflections. The water lilies float on
// top: their layer goes over the finished water, and their shade falls on everything below.

@group(1) @binding(0) var surfaceTex: texture_2d<f32>;
@group(1) @binding(1) var geoTex: texture_2d<f32>;
@group(1) @binding(2) var albedoTex: texture_2d<f32>;
@group(1) @binding(3) var lightTex: texture_2d<f32>;
@group(1) @binding(4) var causticTex: texture_2d<f32>;
@group(1) @binding(5) var samp: sampler;
@group(1) @binding(6) var causticSharpTex: texture_2d<f32>;
@group(1) @binding(7) var fieldsTex: texture_2d<f32>;   // wind, turbidity, canopy light
@group(1) @binding(8) var koiTex: texture_2d<f32>;      // premultiplied koi colour
@group(1) @binding(9) var koiDepthTex: texture_2d<f32>; // koi depth x coverage
@group(1) @binding(10) var koiShadowTex: texture_2d<f32>; // koi silhouettes, keyed by sun entry point
@group(1) @binding(11) var lilyTex: texture_2d<f32>;       // water lilies as the camera sees them, premultiplied
@group(1) @binding(12) var lilyShadowTex: texture_2d<f32>; // their shade at three softnesses, keyed by sun entry point

// koi shadows (values from POND.fish.shadow and the shadow map's softness levels)
override KOI_SHADOW: f32 = 0.88;        // share of direct sunlight a koi body blocks from the bed
override KOI_PEN_BASE: f32 = 0.004;     // shadow edge softness (sigma, m) right under a fish ...
override KOI_PEN_SPREAD: f32 = 0.075;   // ... growing with the distance the light travels past it
override KOI_SIG0: f32 = 1.0;           // softness levels of the shadow map, texels
override KOI_SIG1: f32 = 3.0;
override KOI_SIG2: f32 = 8.0;
override KOI_SKY: f32 = 0.3;            // share of the sky light a koi hides from the bed below it
override LILY_SHADOW: f32 = 0.9;        // share of direct sunlight lost in a floating leaf's shade
override LILY_SKY: f32 = 0.45;          // share of the sky light a group of leaves hides from below
override GRADE_GAMMA: f32 = 1.3;        // the grade (POND.grade in config.ts)
override GRADE_SATURATION: f32 = 1.22;
override VIGNETTE: f32 = 0.36;
override SHADOW_R: f32 = 0.74;
override SHADOW_G: f32 = 1.0;
override SHADOW_B: f32 = 0.84;

// How much a koi shades a point under water (on the bed or in the water column). The map holds
// the silhouettes at three softness levels plus the depth of the fish; from that depth and the
// point's own, the distance the light travels past the fish sets how soft the edge is here,
// picked between the levels. Points above a fish are not shaded by it.
fn koiShadowAt(F: vec3f, sunD: vec3f) -> f32 {
  let ks = textureSampleLevel(koiShadowTex, samp, waterUV(F.xy - sunD.xy * (F.z / sunD.z)), 0.0);
  if (ks.b < 1e-3) { return 0.0; }
  let fishDepth = ks.a / ks.b;
  let past = (F.z + fishDepth) / sunD.z;             // along the ray, from the fish to this point
  let dist = max(0.0, past);
  let texel = S.water.z / f32(textureDimensions(koiShadowTex).x);
  let l = log2(max((KOI_PEN_BASE + KOI_PEN_SPREAD * dist) / texel, KOI_SIG0));
  let l0 = log2(KOI_SIG0);
  let l1 = log2(KOI_SIG1);
  let l2 = log2(KOI_SIG2);
  var s = mix(ks.g, ks.b, clamp((l - l1) / (l2 - l1), 0.0, 1.0));
  if (l < l1) { s = mix(ks.r, ks.g, clamp((l - l0) / (l1 - l0), 0.0, 1.0)); }
  // light scattered in from around the fish also fills a distant shadow in a little
  return s * (1.0 - 0.15 * smoothstep(0.1, 0.5, dist)) * smoothstep(-0.01, 0.04, past);
}

fn fieldsAt(p: vec2f) -> vec4f { return textureSampleLevel(fieldsTex, samp, waterUV(p), 0.0); }

@vertex
fn vsFull(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  let p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0))[vi];
  return vec4f(p, 0.0, 1.0);
}

fn floorAt(p: vec2f) -> f32 { return textureSampleLevel(geoTex, samp, worldUV(p), 0.0).w; }

// capillary ripples finer than the simulated surface: rotated, drifting gradient noise with
// analytic slopes, strongest where the breeze touches the water (same patches as the surface)
fn detailGrad(p: vec2f, t: f32, wind: f32) -> vec2f {
  let r1 = mat2x2f(0.8, 0.6, -0.6, 0.8);
  let r2 = mat2x2f(0.28, -0.96, 0.96, 0.28);
  let a = gnoised(r1 * p * 60.0 + vec2f(t * 0.9, t * 0.35), 81u);
  let b = gnoised(r2 * p * 115.0 - vec2f(t * 0.5, t * 1.2), 83u);
  // chain rule: d/dp n(R p s) = s * transpose(R) * grad n
  let g = transpose(r1) * a.yz * (60.0 * 0.00032) + transpose(r2) * b.yz * (115.0 * 0.00009);
  return g * mix(0.35, 1.0, wind);
}

fn sky(r: vec3f) -> vec3f {
  let z = clamp(r.z, 0.0, 1.0);
  var c = mix(vec3f(1.05, 1.08, 1.05), vec3f(0.55, 0.72, 0.98), z);
  // soft canopy of leaves around the pond, seen in the reflection near the edges
  let edge = smoothstep(0.995, 0.93, z);
  if (edge > 0.0) {                       // only near the screen edges; skip the noise elsewhere
    let proj = r.xy / max(r.z, 0.2);
    let leaves = smoothstep(0.45, 0.7, fbm(proj * 2.2 + vec2f(4.0, 1.0), 61u, 4));
    c = mix(c, vec3f(0.05, 0.09, 0.03), leaves * edge * 0.85);
  }
  return c * 1.3;
}

fn aces(x: vec3f) -> vec3f {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));
}
fn toSRGB(c: vec3f) -> vec3f {
  return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308));
}

@fragment
fn fs(@builtin(position) frag: vec4f) -> @location(0) vec4f {
  let t = S.timing.y;
  let uv = frag.xy * S.viewport.zw;
  let ndc = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  let tanY = S.camera.w;
  let V = normalize(vec3f(ndc.x * tanY * S.timing.x, ndc.y * tanY, -1.0));
  let cam = vec3f(S.camera.xy, S.camera.z);
  let sp = cam + V * (cam.z / -V.z);                         // point on the water surface

  let w = textureSampleLevel(surfaceTex, samp, waterUV(sp.xy), 0.0);
  let fSurf = fieldsAt(sp.xy);
  let gDetail = detailGrad(sp.xy, t, fSurf.r);
  let N = normalize(vec3f(-(w.yz + gDetail * 0.3), 1.0));   // shading normal (refraction)
  let Ng = normalize(vec3f(-(w.yz + gDetail * 0.55), 1.0)); // glint normal
  // normals vary faster than pixels at the ripple scale: widen the glint lobe by that variation
  // (Toksvig-style), so sparkles stay crisp but never alias. Must run before the march loop.
  let fw = fwidth(Ng.xy);
  let glintA = sqrt(0.02 * 0.02 + 0.7 * dot(fw, fw));
  let sheenA = sqrt(0.2 * 0.2 + 1.5 * dot(fw, fw));

  // ---- refraction into the water
  let ior = S.pond.w;
  let T = refract(V, N, 1.0 / ior);
  // clarity is not uniform: drifting clouds of suspended algae make some areas murkier and
  // more olive, others clearer
  let turb = fSurf.g;
  let sigma = S.sigma.xyz * mix(0.82, 1.32, turb);
  let scatterCol = mix(WATER_SCATTER, WATER_OLIVE, turb);
  let L = -S.sunRefr.xyz;

  // ---- koi, drawn as seen through flat water. The waves bend this ray away from the flat one
  // by an amount that grows with depth, so shift the lookup by that much at the fish's depth.
  let T0 = refract(V, vec3f(0.0, 0.0, 1.0), 1.0 / ior);
  let bend = T.xy / -T.z - T0.xy / -T0.z;
  let toUV = vec2f(0.5 / (tanY * S.timing.x), -0.5 / tanY);
  let k0 = textureSampleLevel(koiTex, samp, uv, 0.0);
  let d0 = select(0.12, textureSampleLevel(koiDepthTex, samp, uv, 0.0).r / max(k0.a, 1e-3), k0.a > 0.02);
  let kuv = uv + bend * d0 / (cam.z + d0 / ior) * toUV;
  var koi = textureSampleLevel(koiTex, samp, kuv, 0.0);
  let lily = textureSampleLevel(lilyTex, samp, uv, 0.0);     // above the water: not bent by it
  let koiDepth = select(1.0, textureSampleLevel(koiDepthTex, samp, kuv, 0.0).r / max(koi.a, 1e-3), koi.a > 0.02);
  // suspended particles scatter the light on its way up, so the deeper a koi swims the softer
  // and lower in contrast it looks: a small blur that grows with its depth
  if (koi.a > 0.003) {
    let r = S.viewport.zw * (0.5 + 9.0 * clamp(koiDepth - 0.08, 0.0, 0.3));
    let soft = (textureSampleLevel(koiTex, samp, kuv + r * vec2f(0.92, 0.38), 0.0)
              + textureSampleLevel(koiTex, samp, kuv + r * vec2f(-0.38, 0.92), 0.0)
              + textureSampleLevel(koiTex, samp, kuv + r * vec2f(-0.92, -0.38), 0.0)
              + textureSampleLevel(koiTex, samp, kuv + r * vec2f(0.38, -0.92), 0.0)) * 0.25;
    koi = mix(koi, soft, 0.65);
  }

  var col = vec3f(0.0);
  if (koi.a < 0.996 && lily.a < 0.996) {   // behind an opaque fish or leaf the bed is hidden: skip the march there
  // ---- march the bed heightfield
  let zTop = -(S.pond.x - S.pond.y) + S.pond.z + 0.01;
  let zBot = -(S.pond.x + S.pond.y) - 0.01;
  let t0 = zTop / T.z;
  let t1 = zBot / T.z;
  var ta = t0;
  var tb = t1;
  let steps = 14;
  for (var i = 1; i <= steps; i++) {
    let tt = mix(t0, t1, f32(i) / f32(steps));
    let P = sp + T * tt;
    if (P.z <= floorAt(P.xy)) { tb = tt; break; }
    ta = tt;
  }
  for (var i = 0; i < 6; i++) {
    let tm = 0.5 * (ta + tb);
    let P = sp + T * tm;
    if (P.z <= floorAt(P.xy)) { tb = tm; } else { ta = tm; }
  }
  let F = sp + T * tb;
  let fuv = worldUV(F.xy);

  // ---- light the bed
  let geo = textureSampleLevel(geoTex, samp, fuv, 0.0);
  let n = normalize(geo.xyz);
  let alb = pow(textureSampleLevel(albedoTex, samp, fuv, 0.0).rgb, vec3f(2.0));
  let lt = textureSampleLevel(lightTex, samp, fuv, 0.0);
  let ao = lt.x * lt.x;
  let shadow = lt.y;
  // koi shadows: look up where the sun ray reaching this point entered the water
  let sunD = S.sunRefr.xyz;
  let koiShadow = koiShadowAt(F, sunD);
  let depthF = -F.z;
  let cSoft = textureSampleLevel(causticTex, samp, fuv, 0.0).rgb;
  let cSharp = textureSampleLevel(causticSharpTex, samp, fuv, 0.0).rgb;
  // shallow stones get crisper light, deep ones only the softened pattern
  var caus = mix(cSoft, cSharp, clamp(0.6 - depthF * 0.6, 0.12, 0.45));
  // forward scattering turns part of the focused light into even, diffuse light
  caus = mix(caus, vec3f(1.0), clamp(0.04 + depthF * 0.14 + turb * 0.06, 0.0, 0.25));
  caus = softCaustic(caus);
  let entry = F.xy + L.xy * (depthF / L.z);                  // where this light entered the water
  let canopy = fieldsAt(entry).b;                            // 1 in full sun, less under the trees
  let sunI = S.sunDir.w * canopy;
  let skyOpen = skyUnder(canopy);                            // the trees hide part of the sky as well
  let attIn = exp(-sigma * depthF / L.z);
  // floating leaves: the same spot of the surface, read from their own map; the shade has
  // spread as far as the light has travelled since
  let lilyMap = textureSampleLevel(lilyShadowTex, samp, waterUV(entry), 0.0).rgb;
  let lilyShadow = LILY_SHADOW * lilyShade(lilyMap, KOI_PEN_BASE + KOI_PEN_SPREAD * depthF / L.z);
  let direct = SUN_COLOR * sunI * caus * attIn * shadow * (1.0 - KOI_SHADOW * koiShadow) * (1.0 - lilyShadow) * max(dot(n, L), 0.0);
  // a koi overhead also hides part of Snell's window, so its shadow is not lit by the full sky
  let ambient = SKY_AMBIENT * 0.8 * skyOpen * exp(-sigma * depthF * 1.2) * ao * (0.55 + 0.45 * n.z) * (1.0 - KOI_SKY * koiShadow) * (1.0 - LILY_SKY * lilyMap.b);
  let bounce = scatterCol * sunI * 0.035 * exp(-sigma * depthF) * ao;       // light scattered back down
  col = alb * (direct + ambient + bounce);

  // ---- the way back up: absorption and in-scattering with faint light shafts
  let pathLen = length(F - sp);
  let attV = exp(-sigma * pathLen);
  var shaft = 0.0;
  var koiVol = 0.0;
  for (var k = 1; k <= 3; k++) {
    let P = sp + T * (tb * f32(k) / 4.0);
    // follow the sun ray through this point down to the bed: is that bundle focused?
    let D = S.sunRefr.xyz;
    let hit = P.xy + D.xy * ((P.z + depthF) / -D.z);
    shaft += textureSampleLevel(causticTex, samp, worldUV(hit), 0.0).g;
    // and is this bit of water in the shade of a koi? (the shadow is a column, not just a patch)
    koiVol += koiShadowAt(P, D);
  }
  // (under the leaves the water column is in shade too: half way down stands for all of it)
  let lilyVol = lilyShade(textureSampleLevel(lilyShadowTex, samp, waterUV(sp.xy + T.xy * (tb * 0.5) + L.xy * (depthF * 0.5 / L.z)), 0.0).rgb,
                          KOI_PEN_BASE + KOI_PEN_SPREAD * depthF * 0.5 / L.z);
  shaft = mix(1.0, shaft / 3.0, 0.45) * (1.0 - KOI_SHADOW * koiVol / 3.0) * (1.0 - LILY_SHADOW * lilyVol);
  let midAtt = exp(-sigma * depthF * 0.5 / L.z);
  let inscatter = scatterCol * S.sigma.w * (SUN_COLOR * sunI * 0.12 * shaft * midAtt + SKY_AMBIENT * 0.26 * skyOpen) * (1.0 - attV);
  col = col * attV + inscatter;
  }
  // the koi already carry the water between them and the surface
  col = koi.rgb + (1.0 - koi.a) * col;

  // ---- suspended particles drifting at three depths, lit by the caustics
  for (var layer = 0; layer < 3; layer++) {
    let z = -0.08 - f32(layer) * 0.13;
    if (koi.a > 0.5 && -z > koiDepth) { continue; }   // hidden behind a fish
    let P = sp + T * (z / T.z);
    let cellSize = 0.022 + f32(layer) * 0.006;
    let drift = vec2f(t * 0.004, sin(t * 0.13 + f32(layer)) * 0.003);
    let q = (P.xy + drift) / cellSize;
    let c = vec2i(floor(q));
    let seed = 700u + u32(layer) * 13u;
    if (rand(c, seed) < 0.16) {
      let ctr = vec2f(c) + vec2f(rand(c, seed + 1u), rand(c, seed + 2u));
      let r = length(q - ctr) * cellSize;
      let size = 0.0006 + 0.0006 * rand(c, seed + 3u);
      let glow = exp(-r * r / (size * size));
      let lit = textureSampleLevel(causticTex, samp, worldUV(P.xy), 0.0).g;
      col += glow * vec3f(0.75, 0.85, 0.55) * (0.04 + 0.12 * lit) * exp(-sigma.y * -z * 2.0);
    }
  }

  // ---- the surface itself: Fresnel reflection of the sky and sun glints
  let cosI = clamp(dot(-V, N), 0.0, 1.0);
  let fres = 0.02 + 0.98 * pow(1.0 - cosI, 5.0);
  let R = reflect(V, N);
  col = col * (1.0 - fres) + sky(R) * fres;
  let Ls = S.sunDir.xyz;
  let Hs = normalize(Ls - V);
  let nh = max(dot(Ng, Hs), 0.0);
  let nhSoft = max(dot(N, Hs), 0.0);
  let fresS = 0.02 + 0.98 * pow(1.0 - max(dot(Ls, Hs), 0.0), 5.0);
  // the sun is tiny and very bright: sharp sparkles on ripple crests plus a broad soft sheen
  let spark = ggx(nh, glintA) * 0.032;
  let sheen = ggx(nhSoft, sheenA) * 0.012;
  col += vec3f(1.0, 0.96, 0.84) * S.sunDir.w * fSurf.b * fresS * min(spark + sheen, 40.0);

  // ---- what floats on the water covers it
  col = lily.rgb + (1.0 - lily.a) * col;

  // ---- camera: exposure, vignette, filmic curve; then the grade of a photograph taken under
  // trees: mid-tones and shadows down with the highlights kept, fuller colour, and the
  // darkest tones leaning to emerald
  col *= S.timing.w;
  let vig = 1.0 - VIGNETTE * pow(length(ndc * vec2f(0.85, 1.0)) / 1.3, 2.4);
  col = aces(col * vig);
  col = pow(col, vec3f(GRADE_GAMMA));
  let luma = dot(col, vec3f(0.2126, 0.7152, 0.0722));
  col = max(mix(vec3f(luma), col, GRADE_SATURATION), vec3f(0.0));
  col *= mix(vec3f(SHADOW_R, SHADOW_G, SHADOW_B), vec3f(1.0), smoothstep(0.0, 0.4, luma));
  col *= mix(vec3f(1.0), vec3f(1.07, 1.02, 0.84), smoothstep(0.3, 0.85, luma));   // and the sunlit ones to the warm yellow-green of sun through leaves
  var outc = toSRGB(col);
  outc += (rand(vec2i(frag.xy), u32(t * 60.0)) - 0.5) / 255.0;
  return vec4f(outc, 1.0);
}
