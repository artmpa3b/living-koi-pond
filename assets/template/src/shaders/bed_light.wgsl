// Pass 2 of the bed: normals, ambient occlusion between stones and soft sun shadows.
// The sun is fixed, so all of it is baked once per resize.

@group(1) @binding(0) var heightIn: texture_2d<f32>;
@group(1) @binding(1) var geoOut: texture_storage_2d<rgba16float, write>;
@group(1) @binding(2) var lightOut: texture_storage_2d<rgba8unorm, write>;

fn H(c: vec2i) -> f32 {
  let s = vec2i(textureDimensions(heightIn));
  return textureLoad(heightIn, clamp(c, vec2i(0), s - 1), 0).x;
}
fn Hf(p: vec2f) -> f32 {           // bilinear, p in texels
  let b = p - 0.5;
  let i = vec2i(floor(b));
  let f = fract(b);
  return mix(mix(H(i), H(i + vec2i(1, 0)), f.x), mix(H(i + vec2i(0, 1)), H(i + vec2i(1, 1)), f.x), f.y);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let size = textureDimensions(heightIn);
  if (gid.x >= size.x || gid.y >= size.y) { return; }
  let c = vec2i(gid.xy);
  let pc = vec2f(c) + 0.5;
  let ts = S.world.zw / vec2f(size);                       // metres per texel
  let h0 = H(c);
  let hx = (H(c + vec2i(1, 0)) - H(c - vec2i(1, 0))) / (2.0 * ts.x);
  let hy = (H(c + vec2i(0, 1)) - H(c - vec2i(0, 1))) / (2.0 * ts.y);
  let n = normalize(vec3f(-hx, -hy, 1.0));

  // horizon-based ambient occlusion
  var occ = 0.0;
  let jitter = rand(c, 77u) * TAU;
  for (var k = 0; k < 8; k++) {
    let a = f32(k) * PI * 0.25 + jitter;
    let dir = vec2f(cos(a), sin(a));
    var maxSlope = 0.0;
    for (var s = 1; s <= 7; s++) {
      let dist = 0.0012 * pow(1.75, f32(s));
      let hh = Hf(pc + dir * dist / ts);
      maxSlope = max(maxSlope, (hh - h0) / dist);
    }
    occ += maxSlope / sqrt(1.0 + maxSlope * maxSlope);
  }
  let ao = clamp(1.0 - occ / 8.0 * 1.15, 0.0, 1.0);

  // soft shadow towards the refracted sun
  let L = -S.sunRefr.xyz;
  var vis = 1.0;
  for (var s = 1; s <= 28; s++) {
    let t = 0.0015 + 0.12 * pow(f32(s) / 28.0, 1.7);
    let rayZ = h0 + L.z * t + 0.0006;
    let hh = Hf(pc + L.xy * t / ts);
    vis = min(vis, clamp((rayZ - hh) / (t * 0.22) + 0.5, 0.0, 1.0));
  }

  textureStore(geoOut, gid.xy, vec4f(n, h0));
  textureStore(lightOut, gid.xy, vec4f(ao, vis, 0.0, 1.0));
}
