# pjx-painterly-lab

Any three.js scene, painted live with brushstrokes that stick to its surfaces.

```
npm install
npm run dev      # local server with hot reload
npm run build    # type-check, then build to dist/
npm run build:lib  # the renderer alone, for other projects, to lib/
npm run check    # what to run before pushing
```

## Layout

- `src/surfaces.ts`: finds the surfaces of any scene and how they moved.
- `src/painter.ts`: the renderer. It reads only colour, world position, normal and surface motion, so scenes need no setup.
- `src/steps.ts`: finds the scene behind a picture that a page draws in several steps.
- `src/painterly.ts`, `src/index.ts`: what other projects import. It wraps the painter and looks after size, timing and quality.
- `src/frame-reader.ts`: paints from a finished picture instead of a scene, by finding its motion.
- `src/outside.ts`: shared windows, videos and pictures from outside three.js, for both pages.
- `src/frames.ts`, `frames.html`: the page that paints a game window, a video or a picture.
- `src/quality.ts`: quality levels, and an automatic choice between them that keeps painting smooth.
- `src/scenes.ts`: ordinary test scenes with no paint-specific code.
- `src/hard-scenes.ts`: scenes that are hard to paint: fine detail, glass, smoke and strong light.
- `src/models.ts`: ready-made models, and any `.glb` you open. The files are in `public/models`, with their [credits and licences](public/models/CREDITS.md).
- `src/gpu-timer.ts`, `src/speed-test.ts`, `src/speed-report.ts`: GPU time for each part of a frame, and the results shown and copied.
- `tools/capture.mjs`: pictures and measurements for before-and-after comparisons.
- `tools/examples.mjs`: paints three.js's own example pages, to find scenes it cannot handle.
- `tools/quality.mjs`: tries the automatic quality on made-up devices.
- `public/jungle.html`: Jungle Trail, a three.js game by someone else, painted. The game's code is fetched from its author's repository. It needs `npm run build && npm run preview`, not `npm run dev`.
- `examples/minimal`: the smallest project that uses it. `tools/package-check.mjs` installs and tries it.
- `src/main.ts`, `src/style.css`, `index.html`: the lab page and its controls.
- `docs/`: [how the renderer works](docs/architecture.md), [technique notes](docs/technique-notes.md) and the [roadmap](docs/roadmap.md).

## Using it in another project

It is not on npm. Install it from GitHub, next to three.js 0.170 or newer (tried with 0.170, 0.180, 0.184 and 0.188):

```
npm install three github:prionicjive/pjx-painterly-lab
```

Then call it where you called `renderer.render`:

```ts
import { Painterly } from 'pjx-painterly';

const painterly = new Painterly(renderer, { style: 'Swirl' }); // your THREE.WebGLRenderer

renderer.setAnimationLoop(() => {
  painterly.render(scene, camera); // instead of renderer.render(scene, camera)
});
```

If your page draws in several steps, such as effects from an `EffectComposer`, outlines, or several scenes, wrap all of them instead:

```ts
painterly.paint(() => composer.render());
```

That is all it needs. It follows the canvas size, pixel ratio, tone mapping and exposure of your renderer, and lowers its quality on slower devices. [examples/minimal](examples/minimal) is a whole project to copy.

| | |
|---|---|
| `new Painterly(renderer, options)` | `style`: a name or your own `BrushStyle` (`Dabs`). `quality`: `auto`, `full`, `medium` or `low` (`auto`). `maxPixels`: the most to paint at full quality (2.1 million). `sharp`: see below. Throws if the device cannot do it |
| `render(scene, camera, seconds?)` | Paints one frame, on the canvas or into the current render target. Give `seconds` only to step at a fixed rate |
| `paint(draw, seconds?)` | Runs `draw`, which draws one frame on the canvas in as many steps as it likes, and paints over the result. It finds the scene behind it by itself |
| `setStyle(style)` | Dabs, Swirl, Knife, Dry, Sunlit, Blocks, Contour, Lamplit, or your own. `STYLES` has their settings, to start from |
| `settings` | Every brush, color and canvas setting, live: `painterly.settings.size = 0.6` |
| `quality` | Can be changed at any time |
| `sharp` | A test for things to leave unpainted, such as `(o) => o.name === 'hands'`. It gets every object, and all that is in one it picks stays sharp too. `null` paints everything |
| `repaint()` | Starts from a blank canvas. Use it after switching scenes |
| `dispose()` | Frees everything it holds on the GPU. Your renderer and scene stay as they are |

Things to know:

- Call it on every frame, even when nothing moves, because the canvas takes about 2 seconds to fill.
- To stop painting for a while, just call `renderer.render` again.
- With `paint`, everything drawn inside becomes paint. Draw labels and buttons after it to keep them sharp, and use `sharp` for things inside the scene.
- `paint` works on the canvas only, not in a render target, and not for pages that count on what the canvas held before.
- Each painter remembers one view. For two views at once, make two.
- Into a render target it writes finished display colors, so any later effects should not tone map or convert them again.
- With a see-through canvas and no `scene.background`, the page behind it shows around what is painted.

## Known limits

- Strokes follow what a custom vertex shader moves, if it moves with its uniforms, such as a clock, or with textures the page renders, as flocks do. If it reads a texture that is overwritten in place, or attributes other than `position`, strokes stay on the surface but do not follow it sideways.
- Lines, wireframes and points smaller than 3 pixels have no surface of their own, so their paint belongs to what is behind them.
- `paint` follows the surfaces of one camera. Views side by side have several, so they are painted from the finished picture alone: stills look much the same, but paint can slip on plain areas as things move.
- Paint on a see-through thing sits on what is behind it, so it moves with that.
- Draco-compressed GLBs do not open.
- It needs `WebGLRenderer`, not `WebGPURenderer`, and a `PerspectiveCamera` or `OrthographicCamera`.
