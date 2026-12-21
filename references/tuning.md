# Tuning the pond

Almost everything worth changing is in `src/config.ts` (`POND`). Lengths are metres, angles
degrees. The short side of the view always spans 1.8 m of water, on any screen.

## Contents

- What each setting does
- Recipes: darker and deeper, brighter and clearer, other koi, plants, the touch
- Things outside `config.ts`

## What each setting does

| Setting | Meaning | Notes |
| --- | --- | --- |
| `camera.viewHalfShort` | half of the water seen across the screen's shorter side (0.9) | smaller is a closer camera; the koi then fill more of the view and meet more often |
| `depth.base`, `depth.variation`, `depth.stoneMax` | mean depth, its variation, tallest stone | deeper water is greener and darker; the koi always stay above the stones |
| `sun.azimuth`, `sun.elevation`, `sun.intensity` | where the sun stands | lower elevation gives longer koi shadows and fewer glints |
| `extinction` | how fast red, green, blue light dies in the water (per metre) | green survives: that is the pond's colour. More blue in, bluer water |
| `scattering` | how hazy the water is | lower is clearer |
| `exposure` | brightness before the filmic curve | change together with `grade.gamma` |
| `grade.gamma` | above 1 pulls mid-tones and shadows down, keeps highlights | the main contrast control |
| `grade.saturation`, `grade.shadowTint`, `grade.vignette` | fullness of colour, tint of the darkest tones, darker corners | |
| `waves.*` | the wave spectrum: count, wind direction and spread, wavelengths, `steepness`, `timeScale` | `steepness` is how rough the surface is; `timeScale` how fast it moves |
| `touch.*` | the rings of a click: `speed`, `wavelength`, `height`, `fade`, `life` | `height` is how strong they look |
| `caustics.blurTexels` | softness of the light pattern on the bed | |
| `fish.koi` | the koi: `[variety, length]` each | varieties: kohaku, showa, sanke, yamabuki, orenji, cream, kiutsuri, platinum |
| `fish.seed` | which opening the koi start from | 59 was picked for a calm first minute |
| `fish.shadow.*` | koi shadows: softness, how dark | do not switch shadows off to save time: without them the fish float |
| `lilies.on`, `lilies.shadow`, `lilies.sky` | plants on or off, how dark their shade is | |
| `maxPixelRatio`, `maxPixels` | sharpness cap and pixel budget of the canvas (2 Mpx) | adaptive quality goes below the budget when needed, never above |

## Recipes

**Darker, deeper, more dramatic** (a shaded forest pond): `grade.gamma` 1.4-1.5, `exposure`
up a little to keep the sunlit stones (about 1.15), `grade.vignette` 0.45. In
`shaders/water_fields.wgsl`, `canopyLight` decides how much of the pond lies in the shade of
trees: lower the two numbers in its `smoothstep` for more shade.

**Brighter, clearer, open sky**: `grade.gamma` 1.0-1.1, `exposure` about 0.8,
`grade.saturation` 1.0, `scattering` 0.7, and in `canopyLight` return a value nearer 1 in the
shade (it is 0.2).

**Bluer water**: lower the third number of `extinction` and raise the first, for example
`[1.4, 0.5, 0.9]`; shift `WATER_SCATTER` in `shaders/water_optics.wgsl` towards blue-green.

**Other koi**: edit `fish.koi`. Lengths of 0.55 to 0.8 m look right at the default camera. For
four or five fish make them smaller (0.5-0.6 m), then run the `multi` simulation and look at
`overlapFromAbove`.

**No plants, or fewer**: `lilies.on: false` removes them and gives the koi the whole stage. To
change them, edit `GROUPS` and `ISLAND` at the top of `src/plants/lily-field.ts` (positions are
measured from the corner the group sits in). The triangle each group keeps for itself (`keep`)
must cover its leaves, and the koi plan around it, so run the `lily` simulation afterwards.

**A stronger or gentler touch**: `touch.height` (0.007 m) is the height of the first ring;
`touch.fade` how long the rings last. How eagerly the koi come is `LURE` and `SLOT` at the top
of `src/fish/school.ts`, and the speeds in `Koi.step` under "a touch on the water". The rings
alone, without calling the koi: remove the `this.koi.lure(x, y)` line in `PondScene.touch`.

**Calmer or livelier fish**: `cruise` (set where the koi are created in `KoiSchool`) and the
speed modes in `Koi.step`. Leave the turning limits alone (see SKILL.md).

## Things outside `config.ts`

- The look of a page over the pond, both layouts and the shade over the canvas: `src/ui/hero.css`. Colours and
  fonts are custom properties at its top.
- How much of the view the text keeps: `insets()` in `src/ui/hero.ts`.
- The stones of the bed: `shaders/bed_generate.wgsl`.
- The petals and leaves: `shaders/lily.wgsl`. Koi patterns: `shaders/koi.wgsl`.
