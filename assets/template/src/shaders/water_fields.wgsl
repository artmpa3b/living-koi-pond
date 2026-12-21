// Slowly varying fields over the water, evaluated once per frame at low resolution instead of
// for every screen pixel:
//   r: wind patches (where the breeze roughens the surface)
//   g: turbidity (clouds of suspended algae: murkier, more olive water)
//   b: canopy light (dappled shade from foliage over the pond; 1 = full sun)

@group(1) @binding(0) var fieldsOut: texture_storage_2d<rgba8unorm, write>;

fn turbidity(p: vec2f, t: f32) -> f32 {
  let n = gnoised(p * 0.38 + vec2f(7.0 + t * 0.004, 3.0), 151u).x
        + 0.45 * gnoised(p * 1.2 + vec2f(1.0, t * 0.006), 153u).x;
  return smoothstep(-0.45, 0.55, n);
}

fn canopyLight(p: vec2f, t: f32) -> f32 {
  let sway = vec2f(sin(t * 0.21), cos(t * 0.17)) * 0.025;
  let big = fbm(p * 0.75 + vec2f(t * 0.006, -t * 0.004) + sway, 141u, 4);
  let leafy = fbm(p * 5.0 + sway * 6.0, 143u, 3);
  // (deep shade with a ragged, leafy edge: the sun comes down in patches)
  let shade = smoothstep(0.44, 0.64, big + (leafy - 0.5) * 0.26);
  return mix(1.0, 0.2, shade);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let size = textureDimensions(fieldsOut);
  if (gid.x >= size.x || gid.y >= size.y) { return; }
  let p = S.water.xy + (vec2f(gid.xy) + 0.5) / vec2f(size) * S.water.zw;
  let t = S.timing.y;
  textureStore(fieldsOut, gid.xy, vec4f(windPatch(p, t), turbidity(p, t), canopyLight(p, t), 1.0));
}
