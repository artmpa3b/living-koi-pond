# A living koi pond

A real-time, fully procedural koi pond seen straight from above, made to lie behind the first
screen of a site: three large koi (Kohaku, Yamabuki Ogon, Showa) swim among water-lily leaves
and three pink lotus flowers, and come to a click on the water. The pond is WebGPU + WGSL; a
page laid over it is plain HTML and CSS; TypeScript ties them together. Built with Vite.
No images, videos or textures from disk: everything is generated on the GPU.

```
npm install
npm run dev      # http://127.0.0.1:5199
npm run build    # static build in dist/
```

Needs a browser with WebGPU (recent Chrome, Edge, Safari).

## Frame pipeline

| Pass | When | File |
| --- | --- | --- |
| Bed generation: stones, sand, colour (compute) | on resize | `shaders/bed_generate.wgsl` |
| Bed lighting: normals, AO, sun shadow (compute) | on resize | `shaders/bed_light.wgsl` |
| Water fields: wind patches, turbidity, canopy light (compute, low-res) | every frame | `shaders/water_fields.wgsl` |
| Water surface: domain-warped wave spectrum + gradient-noise ripples + the rings of touches, then slopes (compute) | every frame | `shaders/water_surface.wgsl` |
| Caustics: where each ray of the grid lands (compute), then per-vertex ray-bundle compression in one draw | every frame | `shaders/caustics.wgsl` |
| Caustic softening: separable Gaussian (forward scattering) | every frame | `shaders/caustics_blur.wgsl` |
| Bed clearance: highest stone per cell, read back once for the koi's depth control (compute) | on resize | `shaders/bed_clearance.wgsl` |
| Lily shadow map: every leaf and flower on the water rect, already softened to three widths (no blur pass) | every frame | `shaders/lily_shadow.wgsl` |
| Lilies: one instanced quad per leaf, flower shade and flower, shaded analytically | every frame | `shaders/lily.wgsl` |
| Koi shadow map: each fish projected along the refracted sun ray onto the water rect, with its depth | every frame | `shaders/koi_shadow.wgsl` |
| Koi shadow softening: the map blurred to three softness levels, only inside a rectangle around each fish | every frame | `shaders/koi_shadow_blur.wgsl` |
| Koi: bent instanced mesh, seen through flat water (Snell), lit like the bed, 4x MSAA | every frame | `shaders/koi.wgsl` |
| Pond: refraction, bed march, koi and lily shadows, absorption, scattering, koi composite, Fresnel, glints, lily composite, tonemap | every frame | `shaders/pond.wgsl` |

## Layout

```
src/
  config.ts              all physical/artistic parameters (depth, sun, extinction, waves)
  main.ts                boot, debounced resize, frame loop
  ui/hero.ts             a page over the pond: which part of the view its words leave to the koi, the menu, the pond alone
  ui/hero.css            that page's look (type, buttons, the shade and foliage over the canvas, both layouts)
  pond-scene.ts          owns the systems and their order: the place to add input and more
  core/gpu.ts            device, canvas, shader compile with readable errors
  core/scene-uniforms.ts camera/world layout and the shared Scene uniform
  pond/pond-bed.ts       procedural pond floor
  water/water-surface.ts wave spectrum and surface compute
  water/caustics.ts      caustic rendering and softening
  water/water-fields.ts  low-frequency fields shared by the surface and the shading
  render/pond-renderer.ts final full-screen pass
  fish/koi-mesh.ts       one procedural koi mesh (body, paired fins, dorsal, forked tail)
  fish/school.ts         swimming: planned paths of wide turns, giving way, speed modes, depth, the stiff spine, tail and fin motion
  fish/koi-renderer.ts   koi passes: shadow map, its blur, colour
  fish/bed-clearance.ts  how high the stones reach, so the koi never swim into them
  plants/lily-field.ts   where the lilies float, how they stir, and the water the koi leave them (no GPU)
  plants/lily-renderer.ts lily passes: shadow map, colour layer
  core/profiler.ts       optional GPU timing and audit counters (?gputime, ?stats)
  core/stats-overlay.ts  optional on-screen frame statistics (?stats), loaded only on request
  core/pacing.ts         steady frame rate and adaptive resolution
  shaders/*.wgsl         common.wgsl is prepended to every shader
```

`index.html` holds the canvas and nothing else: the pond alone. `page-layer.html` is the markup
of a page to lay over it, without words (see "A page over the pond").

Units are metres; x right, y up, z up; water surface at z = 0.

## A page over the pond

The template shows the pond alone. To put a page on it, paste the markup of `page-layer.html`
into `index.html` after the canvas and write your words where its comments are: a bar (brand,
links, a button), a headline, a lead, two actions and a row of features. Any block can be
deleted. Its styles (`ui/hero.css`) and its logic (`ui/hero.ts`) are already loaded.

- **Two layouts.** In a wide window (16:10 or wider, at least 1000 px) the words stand in a
  column on the left; anywhere else they stack at the top left over the
  whole pond, the navigation folds into a "Menu" button below 900 px, and the features line hides
  if it would lie on the lilies.
- **The stage.** The koi and the plants live in a *stage*: the part of the view the words leave
  free. `ui/hero.ts` measures the text column (the widest child of `.hero`) and hands the share it takes to
  `Layout.setInsets` (`core/scene-uniforms.ts`); the school and the lily field work in stage
  coordinates and never learn where the stage is, so their rules (room for each fish, water kept
  clear of leaves) hold unchanged. The stage never gets narrower than 1.12 times its height. In
  the stacked layout the stage is the whole view.
- **Legibility** comes from a fixed shade over the canvas (`.shade`): a dark band behind the
  bar, darkness on the side of the text, a vignette. Three blurred sprigs (`.foliage`, inline
  SVG) stand for foliage close to the lens.
- **A click on the water** makes rings and calls the koi (see "A touch on the water").
- **The pond alone.** The `.film` button fades the picture out, removes the page, gives the koi
  the whole pond and fades back in. Escape or the `.film-exit` button returns.
- **Arrival.** The bar and the text come in once, after the pond has drawn its first frames (or
  after 4 s, or at once if WebGPU is missing, so the words never depend on the pond).
- Type is set in fonts already on the reader's machine (Avenir Next / Avenir, with Baskerville
  for the italic word on Apple systems; the stacks in `hero.css` name the fallbacks). No font
  files are loaded.

## Colour and depth

The pond is graded like a photograph taken under trees (`POND.grade` in `config.ts`, applied
at the end of `pond.wgsl` after the filmic curve):

- `gamma` 1.3 pulls the mid-tones and shadows down while the sunlit stones keep their
  brightness (the exposure went from 0.74 to 1.06 to hold them), so the picture gains contrast;
- `saturation` 1.13; the darkest tones are multiplied by `shadowTint` (towards emerald) and
  the brightest lean to the warm yellow-green of sun through leaves;
- `vignette` 0.36 darkens the corners.

The light itself is more dappled too: the canopy (`water_fields.wgsl`) now lets only 20 % of
the sun through in its shade (it was 42 %), with a more ragged edge, and hides part of the sky
there as well (`skyUnder` in `water_optics.wgsl`), for the stones and the koi alike. The
water's own haze from sky light is a fifth lower, which deepens the bed.

## Koi

- **Shape:** one mesh in "spine space" (0 = snout, 1 = tail tip), bent every frame along a
  32-joint spine. Seen from above a koi is a stiff, muscular fish, not an eel, and the spine is
  built that way: head and shoulders (the first 29%) are one straight piece; behind them the
  spine takes up the turning of the head's trail, the trunk only in part and the tail in
  full, and the whole curve is scaled down as it nears the most a koi bends into a turn (33
  degrees from head to tail tip). The body is then laid between the head and the place on
  the trail where the tail tip belongs, so it cuts the corner like a bowstring: its middle
  moves along its own length (no skidding), the head swings into the turn and the tail out
  of it. The tail beat comes on top as one travelling wave, longer than the fish (never a
  whole S), next to nothing at the head (about 2 mm) and with two thirds of its bending in
  the rear third; it shrinks while the body is already curved, so the two never pile up.
  Its amplitude and frequency follow effort; the pectoral fins spread, scull and feather.
- **Behaviour:** each koi's head swims along a smooth curve (a cubic B-spline) whose control
  points it keeps choosing a stretch ahead: open water inside the view, away from where the
  others are and are going, an easy bend from the last one. Such a curve has no corners and
  never leaves its control points' hull, so turns are gradual and the fish stay in view without
  any steering at the edges. No planned turn is tighter than about 0.4 m, a little over half a body
  length: every point is checked for the curvature it gives the path, and is only taken if
  the koi could swim on from it for good in turns that wide (within three steps it reaches a
  place where a full circle fits in view), so a koi is never cornered into a sharp one. The
  points ahead also drift clear of the other koi, but only as fast as leaves the path under
  the head nearly still: the fish is never carried sideways. Koi whose paths would cross
  settle it ahead of time: the one that would run into the other's flank eases off a little
  (never to a stop, and never for one that is itself waiting) and bears away to pass behind
  it, while the other swims on briskly; two that meet head on each bear to the same side, koi
  close alongside drift apart sideways, and where they still pass close one goes over and the
  other under. Every koi has its own speed mode (cruise, dawdle, short burst) with
  beat-and-glide, tail-beat tempo, depth goal, and pectoral fins that scull independently;
  none ever hangs still. After the window changes shape, a koi left outside the view swims
  briskly back in.
- **Room for the lilies:** the corners the lily groups float in are cut off the koi's swimming
  room as triangles, which leaves it convex, so the same curves stay out of them with no extra
  steering. The island of leaves in open water is a disc no path may cross: every candidate
  point is tested for the stretch of curve it would give, and the check for open water ahead
  knows the disc too. So a koi swims round the leaves; at most a fin or the tail tip passes
  under the rim of one.
- **Seen through the water:** each vertex is projected through the flat surface with an exact
  Snell solve; the pond pass then adds the same wobble the waves give the bed, so fish and stones
  move together. The fish are lit with the same sun, caustics and canopy as the bed and fade with
  the same absorption and in-scattering.
- **Shadows:** the fish are drawn into a shadow map keyed by where each sun ray entered the water,
  together with their depth. The map is blurred to three softness levels; for each point of the
  bed the pond shader works out how far below the fish it lies and picks the matching softness,
  so a koi close to the stones casts a crisp, dark shadow and one near the surface a wide, faint
  one. The shadow takes away the direct sun and its caustics, part of the sky light, and the
  light scattered in the shaded water column, so what remains is the green of the water.
  Settings: `POND.fish.shadow` in `config.ts`.

## Water lilies

- **What floats:** three groups anchored to corners of the view (bottom left: six leaves and
  two flowers; top right: four leaves and one flower; bottom right, in wide windows only: three
  small leaves), and an island of three or four leaves, no flowers, in open water a little
  right of the middle, which ties the corners together. Seventeen leaves at most, 8 to 24 cm
  across. A narrow or upright window shows much less water, so there everything is up to a
  quarter smaller and sits closer in, and the koi keep their room.
- **Leaves:** each is one quad; the outline, veins and colour are computed per pixel
  (`lily_common.wgsl`, `lily.wgsl`). No two are alike: the outline is a circle pulled about by
  a few low harmonics, with a V notch of its own width and asymmetry and here and there a bite
  out of the rim; eight to eleven veins fan out from the notch's apex and fork twice; the
  green depends on the leaf's age (fresh yellow-green, deep green, an old one yellowing from
  the rim with brown spots). A shallow dish with a waving, slightly raised rim gives the
  shading; the thin edge is paler, a dark line marks where the water meets the leaf, and the
  shade on the side away from the sun shows its thickness. The waxy skin has a soft sheen.
- **Flowers:** five rings of pointed petals (36 in all) round two rings of stamens with
  orange anthers and a pale yellow disc. Every petal has its own length, width, direction
  and bow, every other one lies on top of its neighbours, and the whole flower is squashed a
  little along a random axis, so none is a perfect star. Petals are pale at the foot and pink
  towards the tip, cupped, shaded by the rings above them and lit a little from behind.
  A flower stands 5 cm above the water and casts a soft shade on the leaves beside it.
- **Shadows:** leaves and flowers are drawn into their own shadow map on the water rect, each
  already softened analytically to three widths, so no blur pass is needed. The pond shader
  picks the width by how deep the bed lies under the leaf, the koi shader by how deep the fish
  swims, and the light shafts in the water lose what the leaves take.
- **Movement:** barely there. A group drifts together by a few millimetres on slow sums of
  sines, each leaf a little more by itself and turning a degree or two; a leaf gives way a
  few millimetres, on a damped spring, when a koi passes close under the surface; and every
  leaf rides the waves, tilted and shifted by the mean slope of the water it lies on, which
  the surface pass computes anyway. Nothing is simulated leaf by leaf.
- **Cost:** two draw calls of at most 23 quads each; about 1 ms of GPU time and under 0.1 ms
  of CPU time per frame. Settings: `POND.lilies` in `config.ts`; the layout itself is at
  the top of `plants/lily-field.ts`.

## Inspection aids (page address)

| Parameter | Effect |
| --- | --- |
| `?fish=0` | the pond without koi |
| `?lilies=0` | the pond without water lilies (the koi then use the whole view) |
| `?ui=0` | the pond without the page (no text, shade or foliage; the koi use the whole view) |
| `?zoom=0.45` | camera closer (half of the short side, metres) |
| `?freeze=6` | stop the clock after 6 s |
| `?depth=0.3` | hold every koi at this depth, e.g. to compare shadows near the surface and near the stones |
| `?px=2.6e6` | a different canvas pixel budget (default 2 Mpx; higher is sharper but slower) |
| `?stats` | on-screen overlay: frame rate, average and 95th-percentile frame time, spikes in the last 10 s, GPU time per frame (where the browser has timestamp queries), CPU time per frame; `pondKoi()` and `pondLilies()` in the console return where the koi and the lilies are |
| `?gputime` | GPU time per pass in the console; `gpuTimes`, `cpuTimes`, `pacing` and `gpuAudit` (draw calls, triangles, texture memory) on `window` |
| `?adapt=0` | keep the resolution fixed (no adaptive quality) |
| `?limit=0` | draw on every screen refresh instead of one steady rate |
| `?ablate=caustics,surface,koi,lilies` | leave passes out, to measure what they cost |

## Performance

Measured at 1886 x 1061 on a 120 Hz screen (`?gputime`): the GPU works about 8 ms on a frame.
The per-pixel water optics in `pond.wgsl` are the largest part, then the surface simulation.

- **Steady rate.** A frame slightly longer than the screen's refresh interval is shown for two
  intervals and the next for one, which reads as stutter. `core/pacing.ts` therefore draws at
  one rate the hardware holds: every refresh at 60 Hz, every second one at 120 or 144 Hz. The
  water and the koi are simulated once per drawn frame.
- **Adaptive resolution.** If frames still come late, the canvas is drawn with fewer pixels, a
  step at a time (down to 55 % per side), and goes back up when there is headroom. Only the
  canvas and the koi layer change size; the bed, the waves and the caustics are untouched.
- **Nothing static is recomputed.** The bed (stones, normals, baked light) is one set of
  textures generated on the GPU when the window changes shape; there are no per-stone meshes
  or draw calls, so there is nothing to instance. The koi share one instanced mesh.
- **No garbage while it runs.** Spines, trails, pass descriptors and texture views are reused,
  so the animation loop allocates nothing that the garbage collector would have to pause for.
- **Measuring costs nothing unless asked for.** Without `?stats` or `?gputime` no clock is read
  and no query is made in the frame loop, and the overlay's code is not even downloaded.

## A touch on the water

Click or tap the water (anywhere the page has no link or button): rings spread from the place,
and the koi come over as they would for food.

- **Rings.** `PondScene.touch` hands the place to `WaterSurface.touch`. The height pass of
  `water_surface.wgsl` adds, for each of the last eight touches, a packet of a few crests that
  leaves the middle, travels outwards at `POND.touch.speed`, widens as it goes and dies away
  with time and distance. Because it is part of the height, the slope pass has it too, and so
  have refraction, the caustics on the stones (rings of light), the glints and the lily leaves
  riding the water. With no touch alive the loop runs zero times: it costs nothing then.
  `POND.touch` in `config.ts` holds speed, wavelength, height, fade and life.
- **The koi** (`KoiSchool.lure`, `Koi.attract` in `fish/school.ts`). The place is first moved
  to the nearest open water of their part of the view (out of the lilies, off the island).
  Each koi gets a spot of its own 26 cm beside it, a third of a turn apart, so three large fish
  do not make for one point. A koi notices after a moment (the nearest first), then:
  the two sides of its path ahead swing round towards its spot as far as a wide turn allows,
  the planner weighs nearness to the spot above open water and minds the others less, it swims
  briskly and comes up towards the surface. Once there it brakes, noses about for 3 to 6 s and
  loses interest; from then on it peels away from the others as it always does.
- **What does not change:** every rule of the planner still holds on the way. Turns stay wider
  than 0.41 m, the body bends no more than before, the koi keep inside the view and out of the
  leaves. That is why a koi heading away comes round in a wide arc rather than spinning on the
  spot, and why one that is very near with the place abeam counts as having arrived.
- `pondTouch(u, v)` in the console (with `?stats`) touches the water at that share of the
  view's width and height.

## Why the water does not look like a grid

- Caustic brightness is computed per vertex from the four neighbouring rays and interpolated,
  so the caustic mesh never shows flat-shaded triangles or polygonal edges.
- Wave crests are bent by a slow domain warp, short ripples come from rotated gradient noise
  (no lattice), and their strength varies in wind patches, so the pattern never repeats.
- Caustics are blurred by about 7 mm (sun disc + forward scattering), blended with the sharp
  version only in shallow water, and rolled off softly so they never burn to white.
