// Blurs the koi silhouettes to three softness levels at once (separable Gaussian, run once
// along x and once along y). The pond shader picks between the levels per point of the bed,
// by how far that point lies below the fish: the further the light travels past a fish, the
// wider and fainter its shadow.
//   in  (first pass):  r = coverage, g = coverage x depth of the fish
//   out: r, g, b = coverage blurred with SIG0, SIG1, SIG2; a = coverage x depth blurred with SIG2
//
// Drawn as a full-screen triangle with a scissor rectangle around each fish, so only the small
// part of the map that can hold a shadow is ever blurred; the rest is simply cleared.

override DIR_X: f32 = 1.0;
override DIR_Y: f32 = 0.0;
override FIRST: bool = true;
override SIG0: f32 = 1.0;   // texels
override SIG1: f32 = 3.0;
override SIG2: f32 = 8.0;
override RADIUS: i32 = 20;

@group(0) @binding(0) var src: texture_2d<f32>;

@vertex
fn vsBlur(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  let p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0))[vi];
  return vec4f(p, 0.0, 1.0);
}

@fragment
fn fsBlur(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let size = vec2i(textureDimensions(src));
  let c = vec2i(pos.xy);
  let dir = vec2i(i32(DIR_X), i32(DIR_Y));
  let k = -0.5 / vec3f(SIG0 * SIG0, SIG1 * SIG1, SIG2 * SIG2);
  var acc = vec4f(0.0);
  var wsum = vec3f(0.0);
  for (var i = -RADIUS; i <= RADIUS; i++) {
    let w = exp(f32(i * i) * k);
    let v = textureLoad(src, clamp(c + dir * i, vec2i(0), size - 1), 0);
    // the first pass spreads the raw coverage into all three levels
    let s = select(v, vec4f(v.r, v.r, v.r, v.g), FIRST);
    acc += s * vec4f(w, w.z);
    wsum += w;
  }
  return acc / vec4f(wsum, wsum.z);
}
