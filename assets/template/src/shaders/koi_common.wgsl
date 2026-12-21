// Shared by the koi colour and shadow passes: per-fish animation state written by the CPU
// every frame, and the mapping of the spine-space mesh onto each fish's bent spine.

const JOINTS = 32;

struct Koi {
  info: vec4f,   // total length (m), variety, pattern seed, tail-beat phase
  pecL: vec4f,   // left pectoral: spread angle, droop, feather, trailing bend (rad)
  pecR: vec4f,   // right pectoral
  misc: vec4f,   // pelvic spread; tail fin: wave number along it, lag amplitude, phase at its root
  joints: array<vec4f, 96>,   // per joint: position, left axis, up axis (world)
};
@group(1) @binding(0) var<storage, read> fish: array<Koi>;

struct Frame { p: vec3f, f: vec3f, y: vec3f, u: vec3f };

// Smooth spine: Catmull-Rom through the joints, with an orthonormal frame at any s in [0, 1].
fn spineFrame(k: u32, s: f32) -> Frame {
  let x = clamp(s, 0.0, 1.0) * f32(JOINTS - 1);
  let i = min(i32(floor(x)), JOINTS - 2);
  let t = x - f32(i);
  let p0 = fish[k].joints[max(i - 1, 0) * 3].xyz;
  let p1 = fish[k].joints[i * 3].xyz;
  let p2 = fish[k].joints[(i + 1) * 3].xyz;
  let p3 = fish[k].joints[min(i + 2, JOINTS - 1) * 3].xyz;
  let t2 = t * t;
  let a = 2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3;
  let b = -p0 + 3.0 * p1 - 3.0 * p2 + p3;
  let p = 0.5 * (2.0 * p1 + (p2 - p0) * t + a * t2 + b * t2 * t);
  let dp = 0.5 * ((p2 - p0) + 2.0 * a * t + 3.0 * b * t2);
  let f = -normalize(dp);                                  // towards the head
  let yl = mix(fish[k].joints[i * 3 + 1].xyz, fish[k].joints[(i + 1) * 3 + 1].xyz, t);
  let y = normalize(yl - f * dot(yl, f));
  return Frame(p, f, y, cross(f, y));
}

struct Deformed { pos: vec3f, nrm: vec3f };

fn deformKoi(a0: vec4f, a1: vec4f, a2: vec4f, k: u32) -> Deformed {
  let len = fish[k].info.x;
  let part = u32(a0.w + 0.5);

  if (part == 1u || part == 2u) {
    // paired fins pivot at their root; the soft outer rays trail behind the motion
    let side = a1.w;
    let fr = spineFrame(k, a0.x);
    let root = fr.p + (fr.y * a0.y + fr.u * a0.z) * len;
    var prm: vec4f;
    var finLen: f32;
    var finWide: f32;
    if (part == 1u) {
      prm = select(fish[k].pecR, fish[k].pecL, side > 0.0);
      finLen = 0.17; finWide = 0.046;
    } else {
      prm = vec4f(fish[k].misc.x, 0.5, 0.0, 0.15);
      finLen = 0.075; finWide = 0.02;
    }
    let u = a2.x;
    let v = a2.y;
    let spread = prm.x - prm.w * u * u;
    let droop = prm.y + 0.2 * u * u;
    // fin-local axes in (forward, outward, up)
    let dir = vec3f(-cos(spread) * cos(droop), sin(spread) * cos(droop), -sin(droop));
    let w0 = vec3f(sin(spread), cos(spread), 0.0);
    let w = w0 * cos(prm.z) + cross(dir, w0) * sin(prm.z);
    let halfW = finWide * (0.38 + 0.62 * sin(1.5708 * u)) * sqrt(max(0.0, 1.0 - pow(u, 5.0)));
    let o = dir * (finLen * u) + w * (halfW * v);
    let toWorld = mat3x3f(fr.f, fr.y * side, fr.u);
    return Deformed(root + toWorld * o * len, normalize(toWorld * cross(dir, w)));
  }

  // body, dorsal and tail fin bend with the spine
  var y = a0.y;
  if (part == 4u) {
    // the thin trailing edge of the tail lags the beat a little more than the spine does:
    // a quarter of a beat behind the spine's own wave, carried on into the fin
    let a = a2.x;
    y += fish[k].misc.z * a * a * sin(fish[k].info.w - fish[k].misc.w - fish[k].misc.y * a);
  }
  let fr = spineFrame(k, a0.x);
  let pos = fr.p + (fr.y * y + fr.u * a0.z) * len;
  let nrm = normalize(-fr.f * a1.x + fr.y * a1.y + fr.u * a1.z);
  return Deformed(pos, nrm);
}
