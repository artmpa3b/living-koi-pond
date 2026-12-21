// Separable Gaussian blur of the caustic texture. Real caustics are never razor sharp: the sun
// is half a degree wide and suspended algae scatter light forward, both smearing the pattern
// by roughly a centimetre at pond depths. The shading mixes this soft version with the sharp one.
//
// Neighbouring taps are fetched in pairs with one bilinear sample placed between them (exact
// for a Gaussian), so the 17-texel kernel costs 9 samples.

override DIR_X: f32 = 1.0;
override DIR_Y: f32 = 0.0;
override SIGMA: f32 = 3.5;   // texels
const PAIRS = 4;

@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var dst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(2) var samp: sampler;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let size = vec2i(textureDimensions(dst));
  let c = vec2i(gid.xy);
  if (c.x >= size.x || c.y >= size.y) { return; }
  let texel = vec2f(DIR_X, DIR_Y) / vec2f(size);
  let uv = (vec2f(c) + 0.5) / vec2f(size);
  let k = -0.5 / (SIGMA * SIGMA);
  var acc = textureSampleLevel(src, samp, uv, 0.0);
  var wsum = 1.0;
  for (var j = 0; j < PAIRS; j++) {
    let a = f32(2 * j + 1);
    let b = a + 1.0;
    let wa = exp(a * a * k);
    let wb = exp(b * b * k);
    let w = wa + wb;
    let off = texel * ((a * wa + b * wb) / w);
    acc += (textureSampleLevel(src, samp, uv + off, 0.0) + textureSampleLevel(src, samp, uv - off, 0.0)) * w;
    wsum += 2.0 * w;
  }
  textureStore(dst, c, acc / wsum);
}
