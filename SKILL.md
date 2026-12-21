---
name: living-koi-pond
description: Put a living, real-time koi pond behind a web page - a procedural WebGPU scene seen from above (rippling water with caustics, three koi that swim on planned paths, water lilies and lotus flowers, rings that spread from a click and call the fish over) with room for the page's own HTML on top. Use this skill whenever the user wants a koi pond, fish swimming behind a hero section or landing page, an animated water, pond or zen-garden background, a "living" or interactive nature backdrop, or fish that react to clicks, even if they never say WebGPU or shader. Also use it to restyle, retune or extend a page that was built from this template (colour and depth of the water, number and variety of koi, lilies, how the fish react to clicks, performance).
---

# Living koi pond

A ready pond for the first screen of a site. Everything in it is generated on the GPU: no images,
videos or textures are loaded. It ships as a small Vite + TypeScript project in
`assets/template/` (about 5,600 lines, most of them tuned WGSL shaders and the code that makes
the koi swim believably).

What the template gives you:

- water seen straight from above: a wave spectrum, refraction, caustics on a bed of stones,
  absorption and scattering that turn deep water green, sun glints, dappled shade from trees;
- three large koi (Kohaku, Yamabuki Ogon, Showa) that plan wide, calm paths, give way to each
  other, pass one over the other, cast soft shadows, and never leave the view;
- water lilies and three lotus flowers, which the koi swim around;
- a click or tap on the water: rings spread from the place and the koi come over as for food;
- everything for a page on top, except its words: markup (`page-layer.html`), styles and logic
  for a bar, a headline, buttons and a row of features in two layouts, a shade that keeps text
  readable, and a button that hides the page to show the pond alone. The template itself shows
  only the pond: there is no placeholder text in it to clean up;
- a steady 60 fps with adaptive resolution, and inspection aids in the page address.

## Start from the template, do not rewrite it

Copy `assets/template/` into the place the user wants the page, then change that copy. The
look of the water and the manners of the fish come from many small decisions that were each
checked against a failure (a grid pattern in the waves, fish bending like ribbons, fish
freezing while they wait for each other, lilies dropped on top of a koi). Code written afresh
from a description will meet the same failures again.

```
cp -R <this skill>/assets/template <project>/pond     # or the project root, for a new site
cd <project>/pond
npm install
npm run dev        # http://127.0.0.1:5199
npm run build      # type-check, then a static build in dist/
```

It needs a browser with WebGPU (recent Chrome, Edge, Safari). Without it the text still
appears and a small notice says what is missing; if the user needs more than that, add a
still image behind the canvas as a fallback and say so.

`assets/template/README.md` is the full description of how the pond works (frame pipeline,
file layout, the koi, the lilies, the touch, performance). Read the section you need before
changing that part.

## The work, in order

1. **Copy and run** the template as above. Open it and look at the browser console: shader
   errors are printed there with line numbers.
2. **Lay the user's page over it.** `index.html` holds the canvas and nothing else. Paste the
   markup of `page-layer.html` (in the template) after the canvas and write the user's own
   words where its comments are; delete the blocks they do not need. Use what the user gave
   you. If they gave no text, ask for it, or write copy about their real subject and say that
   you did. Do not ship invented brand names or "lorem ipsum": a page that goes out with
   someone else's words on it is worse than a pond with none. The page's look is in
   `src/ui/hero.css`. Keep the class names that `src/ui/hero.ts` reads (`.hero`,
   `.features`, `.film`, `.film-exit`, `.menu-toggle`, `.menu`) or change both together. If
   the user wants the pond alone, skip this step and the next.
3. **Make sure the pond knows where the text is** (next section). With the markup of
   `page-layer.html` this happens by itself. With markup of your own it does not, and the
   result is a koi swimming through the headline.
4. **Tune the look** in `src/config.ts`. `references/tuning.md` lists what each setting does
   and has recipes (darker and deeper, brighter and clearer, other koi, fewer plants).
5. **Check it** as described under "Checking the result".
6. **Tell the user** what they have: how to run it, what reacts to clicks, what needs WebGPU,
   and any text you wrote yourself or links that lead nowhere yet.

For a page inside an existing app (React, Next, Vue, a static site with its own bundler) read
`references/integration.md`: the pond is framework-free and mounts on one canvas.

## The stage: how the text and the koi share the view

The canvas fills the window and the page lies over it. The koi and the plants live in a
*stage*: the rectangle of the view that the text leaves free. The school and the lily field
work in stage coordinates and never learn where the stage is, so all their rules hold
unchanged wherever it lies.

- With no page (no `.hero` in the document) the stage is the whole view.
- `insets()` in `src/ui/hero.ts` returns the shares of the view to keep clear, from the left,
  right, top and bottom edge. `main.ts` passes them to `scene.resize(...)`, and
  `scene.setStage(...)` moves the stage later without rebuilding anything.
- In a wide window it measures the text column (the widest child of `.hero`) and insets the
  stage from the left.
  Elsewhere the text stacks at the top left over the whole pond, behind a stronger shade.
- The stage is never made narrower than 1.12 times its height (`MIN_STAGE_ASPECT`): three
  fish of 75 cm need that much water. If the text needs more room than that leaves, the fish
  pass under the end of the text rather than crowd; shorten the lines or let it be.
- For a different arrangement (text on the right, a centred card, a band at the bottom),
  change what `insets()` measures and returns. Nothing else needs to know.

The price of a narrower stage is that the koi meet more often. In the whole 16:9 view two of
them overlap, seen from above, about 11 % of the time; in a stage of 1.3:1 about 16 %; in an
upright one 20 to 30 %. They pass one over the other, so it reads as natural, but do not
promise the user fish that never cross.

## What is easy to break

These are the places where a quick change makes the pond look artificial. Each has a reason.

- **How tightly a koi turns.** `R_MIN`, `MAX_TURN`, `BEND_MAX` and `STIFF` at the top of
  `src/fish/school.ts` keep every turn wide and the front third of the body straight. Loosen
  them and the fish bend like snakes or ribbons, which is the first thing people notice. To
  make the koi livelier, raise their speed (`cruise`, the speed modes in `step`), not their
  agility. This is also why a koi called by a click comes round in a wide arc.
- **Waiting.** A koi only ever eases off briefly for another, never stops (`GIVE`,
  `SLOWEST`, `pushOn`). Fish that stand still for each other look frozen.
- **Where the plants are.** `src/plants/lily-field.ts` exports the water the koi must leave
  to the lilies (`keepOut`, `isle`); `school.ts` plans around exactly that. If you move, add
  or enlarge plants, keep the two in step and run the `lily` simulation.
- **The number of fish.** `POND.fish.koi` in `config.ts` is a list of variety and length.
  Three large koi fit the view; more fish or longer ones need a closer look at overlap (the
  `multi` simulation), and smaller fish are the honest way to have more of them.
- **The shape of the window.** Layout and fish must be looked at in an upright window, in
  one near 4:3 and in a wide one. A page that is right at 16:9 is often wrong at the others.
- **Text over water.** Legibility comes from `.shade` in `hero.css`, a fixed gradient over
  the canvas. Darken the shade before you think of dimming the pond itself.
- **Work in the frame loop.** `scene.frame` runs sixty times a second. Measure the page on
  resize (as `insets()` does), not per frame, and keep new per-pixel work out of `pond.wgsl`
  unless `?stats` shows there is room for it.

## Checking the result

- `npm run build` passes (it type-checks first), and the browser console is clean.
- Look at it in three window shapes: upright (about 0.9:1), about 4:3, and wide. The text is
  readable, no leaf lies under a button, the koi keep to their part.
- `?stats` in the page address shows frame rate and GPU time. Expect 60 fps and roughly
  9-10 ms of GPU time per frame on a recent laptop at the default 2 megapixel budget. A tab
  that is hidden or in the background is throttled by the browser to about one frame a
  second, so only trust these numbers from a visible tab.
- If you changed anything in `src/fish/school.ts` or the plants' layout, run the simulations.
  The swimming code has no GPU in it, so hours of it run in seconds:

  ```
  node <this skill>/scripts/sim/run.mjs <project> multi 1.78   # overlap between koi
  node <this skill>/scripts/sim/run.mjs <project> bend         # how far bodies bend
  node <this skill>/scripts/sim/run.mjs <project> edge         # staying in view
  node <this skill>/scripts/sim/run.mjs <project> lily         # staying out of the leaves
  node <this skill>/scripts/sim/run.mjs <project> stall        # never hanging still
  node <this skill>/scripts/sim/run.mjs <project> lure         # coming to a touch
  ```

  The second argument after the test's name is the aspect of the stage (default 16:9); try
  1.3 and 0.9 as well. Each test's header says which numbers are healthy. The ones that
  matter most: `bentOver45` 0.00 %, `spineOutside` 0.00 %, `headUnderLeaf` at most 0.01 %.

## Inspection aids

Add these to the page address while working; none is needed in normal use.

| Parameter | Effect |
| --- | --- |
| `?ui=0` | the pond without the page |
| `?fish=0`, `?lilies=0` | the pond without koi, without plants |
| `?stats` | overlay with frame rate, frame time, GPU and CPU time; `pondKoi()`, `pondLilies()`, `pondTouch(u, v)` in the console |
| `?freeze=6` | stop the clock after 6 s, to study one frame |
| `?zoom=0.45` | camera closer (half of the view's short side, in metres) |
| `?px=2.6e6` | another canvas pixel budget |
| `?adapt=0`, `?limit=0` | fixed resolution; draw on every screen refresh |
| `?gputime` | GPU time per pass in the console |

Do not leave a shared preview on one of these addresses: the user would see a frozen or
zoomed pond and think it broken.

## Honest limits to pass on

- WebGPU only. No WebGL fallback is included.
- The koi come to a click in their own time: the nearest in two or three seconds, one that
  was heading away in six to twelve, because they do not turn on the spot.
- The page's type uses fonts already on the reader's machine (Avenir Next and Baskerville on
  Apple systems, fallbacks elsewhere). For the same look everywhere, add web fonts.
- The template has no teardown: for an app that mounts and unmounts the pond, see
  `references/integration.md`.
