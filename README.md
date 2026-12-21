# Living koi pond

A skill for Claude that puts a living koi pond behind a web page: real-time water, three koi
that swim on their own, water lilies, and rings that spread from a click and call the fish
over. Everything is drawn on the GPU (WebGPU + WGSL); no images or videos are loaded.

![The pond: three koi, water lilies, sunlight on the stones](docs/pond.jpg)

![Rings spreading from a click, and the koi coming over](docs/touch.jpg)

## What is in it

- **The pond.** Water seen straight from above: a wave spectrum, refraction, caustics on a bed
  of stones, green depth, sun glints, dappled shade.
- **Three koi** (Kohaku, Yamabuki Ogon, Showa) that plan wide, calm paths, give way to each
  other, pass one over the other, cast soft shadows and never leave the view. Eight varieties
  are built in.
- **Water lilies and lotus flowers**, which the koi swim around.
- **A touch on the water.** Click or tap: rings spread, light rings run over the stones, and
  the koi come over as they would for food.
- **Room for your page.** Markup, styles and logic for a bar, a headline, buttons and a row of
  features in two layouts, with the koi keeping to the part of the view the text leaves free.
  The template itself shows the pond alone: there is no placeholder text in it to clean up.
- **Smooth**: a steady 60 fps with adaptive resolution (about 10 ms of GPU time a frame on a
  recent laptop).

## Install the skill

For Claude Code, clone it into your skills folder (for every project):

```bash
git clone https://github.com/artmpa3b/living-koi-pond ~/.claude/skills/living-koi-pond
```

or into `.claude/skills/living-koi-pond` inside one project. In the Claude apps, download
`living-koi-pond.skill` from the [latest release](https://github.com/artmpa3b/living-koi-pond/releases/latest)
and upload it where you manage your skills.

Then ask for it in your own words, for example:

> Put a koi pond behind the first screen of my landing page. The headline is "…", with two
> buttons, and the fish should stay to the right of the text.

Claude copies the template, lays your page over it, tells the pond where the text is, tunes
the look and checks the result.

## Use the template without Claude

```bash
cp -R assets/template my-pond
cd my-pond
npm install
npm run dev      # http://127.0.0.1:5199
npm run build    # static build in dist/
```

It shows the pond alone. For a page over it, paste `page-layer.html` into `index.html` and
write your words in; its look is in `src/ui/hero.css`, the pond itself in `src/config.ts`.
`assets/template/README.md` explains how it all works.

It needs a browser with WebGPU (recent Chrome, Edge or Safari) and Node 18 or newer.

## What is in the repository

```
SKILL.md                    what Claude reads: the workflow, the stage, what is easy to break
references/tuning.md        every setting, with recipes
references/integration.md   mounting the pond in an existing site or app
assets/template/            the pond, and the markup of a page to lay over it (Vite + TypeScript + WGSL)
scripts/sim/                simulations of the koi, to check their behaviour without a browser
docs/                       the pictures above
```

## Checking the koi

The swimming code has no GPU in it, so hours of it can be simulated in seconds. After changing
how the koi move or where the plants are:

```bash
node scripts/sim/run.mjs <your project> bend    # bodies never bend like ribbons
node scripts/sim/run.mjs <your project> edge    # the koi stay in view
node scripts/sim/run.mjs <your project> lily    # and out of the leaves
node scripts/sim/run.mjs <your project> multi   # how often two of them overlap
node scripts/sim/run.mjs <your project> stall   # none ever hangs still
node scripts/sim/run.mjs <your project> lure    # they come to a touch
```

Each prints one line of numbers; the header of each test says what is healthy.

## Limits

- WebGPU only; there is no WebGL fallback. Without WebGPU a page over the pond still shows its
  text, with a notice.
- The koi come to a click in their own time: the nearest in two or three seconds, one that was
  heading away in six to twelve. They do not turn on the spot, on purpose.
- The page's type uses fonts already on the reader's machine.

## По-русски

Скил для Claude: живой пруд с карпами кои как фон первого экрана сайта. Вода, рыбы, кувшинки
и круги от клика рисуются в реальном времени на WebGPU, без картинок и видео. Установка:
клонируйте репозиторий в `~/.claude/skills/living-koi-pond` (или скачайте файл
`living-koi-pond.skill` из последнего релиза и загрузите его в приложении Claude) и попросите
Claude «сделать пруд с карпами за первым экраном сайта». Шаблон можно использовать и без
Claude: он лежит в `assets/template` и показывает чистый пруд, без текстов-заглушек.

## Licence

MIT. See [LICENSE](LICENSE).
