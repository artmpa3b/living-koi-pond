// Light and water constants shared by everything seen under the water (bed and fish), so the
// fish are lit and tinted exactly like the stones around them.

const SUN_COLOR = vec3f(1.0, 0.95, 0.86);
const SKY_AMBIENT = vec3f(0.16, 0.21, 0.28);
const WATER_SCATTER = vec3f(0.22, 0.40, 0.10);   // albedo of the suspended algae and silt
const WATER_OLIVE = vec3f(0.30, 0.37, 0.09);     // where there is more algae in suspension

fn ggx(nh: f32, a: f32) -> f32 {
  let a2 = a * a;
  let d = nh * nh * (a2 - 1.0) + 1.0;
  return a2 / (PI * d * d);
}

// Trees over the pond hide part of the sky as well as the sun: the share of sky light left
// where the canopy lets `canopy` of the sunlight through (1 = open sky).
fn skyUnder(canopy: f32) -> f32 { return 0.45 + 0.55 * canopy; }

// Soft roll-off for focused light: keeps the energy of bright caustics but never lets them burn
// to white lines.
fn softCaustic(c: vec3f) -> vec3f {
  let excess = max(c - 1.0, vec3f(0.0));
  return min(c, vec3f(1.0)) + excess / (1.0 + excess * 0.28);
}

// Light added by the water itself between a point at `depth` and the surface (looking up),
// and how much of the point's own light survives that path.
struct ViewPath { trans: vec3f, inscatter: vec3f };
fn viewPath(pathLen: f32, depth: f32, sigma: vec3f, scatterCol: vec3f, sunI: f32, skyOpen: f32, shaft: f32, L: vec3f) -> ViewPath {
  let attV = exp(-sigma * pathLen);
  let midAtt = exp(-sigma * depth * 0.5 / L.z);
  let ins = scatterCol * S.sigma.w * (SUN_COLOR * sunI * 0.12 * shaft * midAtt + SKY_AMBIENT * 0.26 * skyOpen) * (1.0 - attV);
  return ViewPath(attV, ins);
}

// Shade of the floating leaves (lily_shadow.wgsl): the map holds it at three softnesses;
// `sigma` is how soft the edge of a shadow has become where it is wanted (m).
const LILY_SIG = vec3f(0.008, 0.025, 0.07);
fn lilyShade(ls: vec3f, sigma: f32) -> f32 {
  let l = log2(max(sigma, LILY_SIG.x));
  let l0 = log2(LILY_SIG.x);
  let l1 = log2(LILY_SIG.y);
  let l2 = log2(LILY_SIG.z);
  if (l < l1) { return mix(ls.r, ls.g, clamp((l - l0) / (l1 - l0), 0.0, 1.0)); }
  return mix(ls.g, ls.b, clamp((l - l1) / (l2 - l1), 0.0, 1.0));
}
