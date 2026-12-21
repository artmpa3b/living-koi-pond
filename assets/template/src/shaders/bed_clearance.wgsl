// Highest point of the bed in each cell of a coarse grid, read back by the CPU once per resize
// so the koi never swim through the tops of the stones.

override GX: u32 = 96u;
override GY: u32 = 54u;

@group(0) @binding(0) var geoTex: texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> tops: array<f32>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= GX || gid.y >= GY) { return; }
  let size = textureDimensions(geoTex);
  let x0 = gid.x * size.x / GX;
  let x1 = (gid.x + 1u) * size.x / GX;
  let y0 = gid.y * size.y / GY;
  let y1 = (gid.y + 1u) * size.y / GY;
  let sx = max(1u, (x1 - x0) / 16u);
  let sy = max(1u, (y1 - y0) / 16u);
  var top = -10.0;
  for (var y = y0; y < y1; y += sy) {
    for (var x = x0; x < x1; x += sx) {
      top = max(top, textureLoad(geoTex, vec2u(x, y), 0).w);
    }
  }
  tops[gid.y * GX + gid.x] = top;
}
