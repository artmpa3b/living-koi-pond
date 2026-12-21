// Physical caustics. A dense grid over the water surface refracts the sunlight; every vertex
// is moved to where its ray lands on the bed. Brightness is how much the bundle of rays around
// a vertex is squeezed on the way down: flat-water footprint / refracted footprint, measured
// from the four neighbouring rays. Being per vertex (not per triangle) it varies smoothly
// across each triangle, so there are no flat-shaded facets or polygonal edges.
//
// Two steps: `landMain` (compute) finds once where each grid ray lands, then `vs` only reads
// those landings. (Each landing is needed by five vertices, so this is five times less work
// than refracting in the vertex shader.) One draw serves all colours: over half a metre of
// water the dispersion between red and blue is about a quarter of a pixel, too small to see.

struct Grid { dims: vec4u };
@group(1) @binding(0) var surfaceTex: texture_2d<f32>;
@group(1) @binding(1) var geoTex: texture_2d<f32>;
@group(1) @binding(2) var samp: sampler;
@group(1) @binding(3) var<uniform> grid: Grid;
@group(1) @binding(4) var landOut: texture_storage_2d<rgba32float, write>;
@group(1) @binding(5) var landTex: texture_2d<f32>;   // xy: landing under the waves, zw: under calm water

@compute @workgroup_size(8, 8)
fn landMain(@builtin(global_invocation_id) gid: vec3u) {
  let g = vec2i(grid.dims.xy);
  let c = vec2i(gid.xy);
  if (c.x >= g.x || c.y >= g.y) { return; }
  let uv = vec2f(c) / vec2f(g - 1);
  let p = S.water.xy + uv * S.water.zw;
  let w = textureSampleLevel(surfaceTex, samp, uv, 0.0);
  let n = normalize(vec3f(-w.y, -w.z, 1.0));
  let inc = -S.sunDir.xyz;
  let r = refract(inc, n, 1.0 / S.pond.w);
  let rf = S.sunRefr.xyz;
  let guess = p + rf.xy * (S.pond.x / -rf.z);
  let d = -textureSampleLevel(geoTex, samp, worldUV(guess), 0.0).w + w.x;
  textureStore(landOut, c, vec4f(p + r.xy * (d / -r.z), p + rf.xy * (d / -rf.z)));
}

fn land(x: i32, y: i32) -> vec4f {
  return textureLoad(landTex, clamp(vec2i(x, y), vec2i(0), vec2i(grid.dims.xy) - 1), 0);
}

fn cross2(a: vec2f, b: vec2f) -> f32 { return a.x * b.y - a.y * b.x; }

struct VOut {
  @builtin(position) clip: vec4f,
  @location(0) energy: f32,
};

@vertex
fn vs(@builtin(vertex_index) vi: u32) -> VOut {
  let gx = i32(grid.dims.x);
  let x = i32(vi) % gx;
  let y = i32(vi) / gx;
  let c = land(x, y);
  let l = land(x - 1, y);
  let r = land(x + 1, y);
  let b = land(x, y - 1);
  let t = land(x, y + 1);
  let calmArea = abs(cross2(r.zw - l.zw, t.zw - b.zw));
  let wavyArea = abs(cross2(r.xy - l.xy, t.xy - b.xy));
  let e = calmArea / max(wavyArea, calmArea * 0.04);       // at most 25x focusing
  let u = worldUV(c.xy);
  var o: VOut;
  o.clip = vec4f(u.x * 2.0 - 1.0, 1.0 - u.y * 2.0, 0.0, 1.0);   // texture row 0 = world y0
  o.energy = e;
  return o;
}

@fragment
fn fs(i: VOut) -> @location(0) vec4f {
  return vec4f(i.energy, i.energy, i.energy, 1.0);
}
