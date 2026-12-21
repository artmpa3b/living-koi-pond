// Shade of the water lilies, kept like the koi's: a map over the water, read at the spot where
// the sun ray reaching a stone (or a fish) entered the water. A leaf lies on the surface, so
// its place in the map is simply where it floats; a flower stands a little above it.
//
// The light below a leaf spreads as it goes down (the waves bend it), so the shade is wanted at
// several softnesses. The outline of a leaf is a formula, so no blur is needed: each channel
// holds the shade with its edge already softened by LILY_SIG.x, .y, .z, and a leaf much
// smaller than the softening shades correspondingly less.

struct SOut {
  @builtin(position) clip: vec4f,
  @location(0) q: vec2f,
  @location(1) @interpolate(flat) k: u32,
};

@vertex
fn vsShadow(@builtin(vertex_index) vi: u32, @builtin(instance_index) k: u32) -> SOut {
  let leaf = leaves[k];
  let f = afloat(k);
  let q = corner(vi) * (1.0 + 2.2 * LILY_SIG.z / leaf.pos.z);   // room for the widest soft edge
  let c = cos(leaf.pos.w);
  let s = sin(leaf.pos.w);
  var w = f.centre + vec2f(c * q.x - s * q.y, s * q.x + c * q.y) * leaf.pos.z;
  if (leaf.look.y > 1.5) { w -= S.sunDir.xy * (leaf.look.w / S.sunDir.z); }   // down the sun ray to the water
  let uv = waterUV(w);
  var o: SOut;
  o.clip = vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0);
  // (the shade a flower throws on the leaves beside it belongs to the colour pass only)
  if (leaf.look.y > 0.5 && leaf.look.y < 1.5) { o.clip = vec4f(-2.0, -2.0, 0.0, 1.0); }
  o.q = q;
  o.k = k;
  return o;
}

@fragment
fn fsShadow(in: SOut) -> @location(0) vec4f {
  let leaf = leaves[in.k];
  let R = leaf.pos.z;
  var sd = 0.0;
  var solid = 0.94;     // a leaf lets hardly any light through
  var size = 0.9 * R;
  if (leaf.look.y < 0.5) {
    sd = padSd(in.q, leaf.look.x, leaf.look.w, leaf.look.z) * R;
  } else {
    sd = flowerSd(in.q, leaf.look.x, leaf.look.z) * R;
    solid = 0.8;
    size = 0.7 * R;
  }
  let peak = 1.0 - exp(-size * size / (2.0 * LILY_SIG * LILY_SIG));
  let shade = solid * peak * (1.0 - smoothstep(-1.8 * LILY_SIG, 1.8 * LILY_SIG, vec3f(sd)));
  return vec4f(shade, 1.0);
}
