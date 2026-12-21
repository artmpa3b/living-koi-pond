/** Physical and artistic parameters of the pond. Lengths in metres, angles in degrees. */
export const POND = {
  camera: {
    height: 3.0,          // above the water surface, looking straight down
    viewHalfShort: 0.9,   // half of the water visible across the screen's shorter side
  },
  bedMargin: 0.04,        // safety band beyond the refracted view
  waterMargin: 0.45,      // extra water surface so oblique sunlight still has caustic sources at the edges
  depth: {
    base: 0.5,            // mean water depth
    variation: 0.26,      // +- around the mean, from low-frequency terrain
    stoneMax: 0.09,       // tallest stone above the local bed
  },
  ior: 1.333,
  sun: { azimuth: 38, elevation: 70, intensity: 4.0 },
  // Beer-Lambert extinction (1/m): red and blue die quickly, green survives -> green pond water.
  extinction: [1.05, 0.42, 1.9] as const,
  scattering: 1.0,
  exposure: 1.06,
  // The look of a photograph taken under trees (applied after the filmic curve, pond.wgsl):
  // darker mid-tones with the highlights kept, fuller colour, shadows leaning to emerald.
  grade: {
    gamma: 1.3,           // above 1: mid-tones and shadows go down, sunlit stones stay bright
    saturation: 1.13,
    shadowTint: [0.74, 1.0, 0.84] as const,   // what the darkest tones are multiplied by
    vignette: 0.36,       // how much darker the corners of the frame are
  },
  waves: {
    count: 26,
    seed: 20251221,
    windAngle: 25,        // dominant direction the ripples travel
    spread: 75,           // angular spread around it
    minWavelength: 0.08,
    maxWavelength: 1.1,
    steepness: 0.042,     // a*k of the longest component; shorter ones are gentler
    timeScale: 0.5,       // slows the whole spectrum: a sheltered pond breathes rather than chops
    resolution: 1024,     // surface texels across the water rect
  },
  // A touch on the water (a click or a tap): rings spread from it, and the koi take it for food.
  touch: {
    speed: 0.3,           // how fast the rings travel outwards (m/s)
    wavelength: 0.09,     // from one ring to the next (m)
    height: 0.007,        // of the first ring at its highest (m)
    fade: 2.2,            // the rings lose their height over this many seconds (and by spreading)
    life: 5.5,            // after this long a touch is forgotten (s)
  },
  caustics: {
    blurTexels: 2.6,      // forward-scattering softness (~7 mm)
  },
  fish: {
    count: 3,             // 0: the pond without koi
    seed: 59,             // chosen for a calm opening: the koi start well apart and stay so for the first minute
    // variety and total length (snout to tail tip, metres); the frame's short side is 1.8 m,
    // so these are big, mature koi
    koi: [['kohaku', 0.74], ['yamabuki', 0.78], ['showa', 0.71]],
    // other varieties the shader knows: sanke, orenji, kiutsuri, cream, platinum
    shadow: {
      texel: 0.006,         // shadow map resolution, metres per texel
      // Light reaching the bed is not a single sharp beam: the sun disc, forward scattering and
      // above all the moving waves bend it by a few degrees, so a shadow's edge widens with the
      // distance from the fish to the stones: sigma = base + spread x distance
      base: 0.004,
      spread: 0.09,
      strength: 0.97,       // share of the direct sunlight (and its caustics) a koi body blocks
      sky: 0.75,            // share of the sky light it hides from the stones right below
    },
  },
  lilies: {
    on: true,             // false: the pond without plants (?lilies=0)
    shadow: 0.9,          // share of the direct sunlight (and its caustics) in a leaf's shade that is lost
    sky: 0.45,            // share of the sky light a group of leaves hides from what lies below it
    texel: 0.006,         // their shadow map, metres per texel
  },
  maxPixelRatio: 1.5,
  maxPixels: 2.0e6,       // canvas pixel budget; adaptive quality may go below it, never above
} as const;

export type PondConfig = typeof POND;

// Inspection aids, read from the page address (not needed for normal use):
//   ?fish=0     the pond without koi        ?zoom=0.4   camera closer (half of the short side, m)
//   ?lilies=0   the pond without water lilies
//   ?freeze=6   stop the clock after 6 s, so a frame can be studied
//   ?depth=0.3  hold every koi at this depth (m below the surface), e.g. to compare shadows
//   ?px=2.6e6   a different canvas pixel budget     ?gputime    GPU time per pass, in the console
//   ?adapt=0    keep the resolution fixed           ?limit=0    draw on every screen refresh
//   ?stats      overlay: frame rate, frame time, spikes, GPU and CPU time per frame
const params = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
const editable = POND as unknown as { camera: { viewHalfShort: number }; fish: { count: number } };
if (params.has('zoom')) editable.camera.viewHalfShort = Number(params.get('zoom'));
if (params.has('px')) (POND as unknown as { maxPixels: number }).maxPixels = Number(params.get('px'));
if (params.has('fish')) editable.fish.count = Number(params.get('fish'));
if (params.get('lilies') === '0') (POND as unknown as { lilies: { on: boolean } }).lilies.on = false;
export const DEBUG = {
  freezeAt: params.has('freeze') ? Number(params.get('freeze')) : Infinity,
  depth: params.has('depth') ? Number(params.get('depth')) : NaN,
  adaptive: params.get('adapt') !== '0',   // ?adapt=0 keeps the resolution fixed
  limit: params.get('limit') !== '0',      // ?limit=0 draws on every screen refresh
};
