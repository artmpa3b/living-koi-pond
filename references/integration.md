# Mounting the pond in an existing site or app

The pond does not depend on any framework. It needs one `<canvas>` and a few calls; the
template's `src/main.ts` is the complete, working example (80 lines) and is the thing to copy
from.

## The calls

```ts
import { initGpu } from './core/gpu';
import { PondScene } from './pond-scene';

const gpu = await initGpu(canvas);            // throws with a readable message without WebGPU
const scene = new PondScene(gpu);

canvas.width = w; canvas.height = h;          // in device pixels, within your pixel budget
scene.resize(w, h, fullHeight, insets);       // also on every window resize (debounced: the bed is regenerated)
scene.frame(timeSeconds, deltaSeconds);       // once per animation frame
scene.touch(u, v);                            // a click: shares of the view's width and height from its top left
scene.setStage(insets);                       // the text moved without the window changing
scene.setRenderSize(w, h);                    // only the resolution changed (adaptive quality)
```

`insets` is `[left, right, top, bottom]`, each a share of the view (0 to 0.6) to keep clear of
koi and plants. `main.ts` also shows the pixel budget, the frame pacer (`core/pacing.ts`) and
the debounced resize; keep those.

## Things to know

- **Browser only.** Import the pond where there is a `window`: in Next, Nuxt, Astro and the
  like, load it with a dynamic `import()` inside an effect or a client-only component.
  `pond-scene.ts` reads `location` when it is first loaded.
- **Shaders are imported as text** with Vite's `?raw` suffix
  (`import src from './shaders/pond.wgsl?raw'`). With webpack 5 add a rule
  `{ resourceQuery: /raw/, type: 'asset/source' }`; with another bundler, whatever loads a
  file as a string. Outside Vite also declare the module type:
  `declare module '*.wgsl?raw' { const text: string; export default text; }`.
- **Types** come from `@webgpu/types` (see the template's `tsconfig.json`).
- **The canvas** is meant to fill the window (`position: fixed; inset: 0`) with the page above
  it. Elements over it that are not links or buttons should have `pointer-events: none`, or
  clicks will not reach the water. For a pond in a box rather than the whole window, size the
  canvas from that box instead of `window.innerWidth/innerHeight` in the resize code and in
  the click handler.
- **One pond per page.** It takes about 10 ms of GPU time a frame; two would not hold 60 fps
  on most laptops.
- **Teardown.** The template runs for the life of the page and has no `destroy()`. In an app
  that mounts and unmounts it: keep the id of `requestAnimationFrame` and cancel it, remove the
  resize and pointer listeners you added, and call `gpu.device.destroy()`. All GPU resources
  belong to that device and go with it.
- **Reduced motion.** The page's own animations respect `prefers-reduced-motion` (see the end
  of `hero.css`). The pond keeps moving; if the user wants it to honour the setting too, the
  simplest honest way is to stop calling `scene.frame` after the first few frames, which
  leaves a still picture.
- **Content that scrolls.** Sections below the first screen can scroll over the fixed canvas;
  give them an opaque background. The pond keeps drawing behind them, so if the page is long,
  stop the frame loop while the first screen is out of view (an `IntersectionObserver` on a
  sentinel element is enough).
