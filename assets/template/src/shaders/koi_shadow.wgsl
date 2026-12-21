// Koi shadows. Every point of a fish is projected along the refracted sun ray up to the spot
// where that ray entered the water; the pond shader looks up the same spot for each point of the
// bed. Bodies block the light, the translucent fins only dim it, so the tail and fins leave
// lighter, softer shapes. Alongside the coverage goes the depth of the fish at that spot, so
// the pond can tell how far below the fish each stone lies and soften the shadow to match.

struct SOut {
  @builtin(position) clip: vec4f,
  @location(0) cover: f32,
  @location(1) depth: f32,
};

@vertex
fn vsShadow(@location(0) a0: vec4f, @location(1) a1: vec4f, @location(2) a2: vec4f,
            @builtin(instance_index) k: u32) -> SOut {
  let d = deformKoi(a0, a1, a2, k);
  let D = S.sunRefr.xyz;
  let entry = d.pos.xy - D.xy * (d.pos.z / D.z);
  let uv = waterUV(entry);
  let part = u32(a0.w + 0.5);
  var o: SOut;
  o.clip = vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.5, 1.0);
  o.cover = select(0.55, 1.0, part == 0u);
  o.depth = -d.pos.z;
  return o;
}

@fragment
fn fsShadow(in: SOut) -> @location(0) vec4f {
  return vec4f(in.cover, in.cover * in.depth, 0.0, 1.0);
}
