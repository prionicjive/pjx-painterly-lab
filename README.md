# pjx-painterly

Any three.js scene, painted live with brushstrokes that stick to its surfaces.

```
npm install
npm run dev      # local server with hot reload
npm run build    # type-check, then build to dist/
npm run check    # what to run before pushing
```

## Layout

- `src/painter.ts`: the renderer. It reads only colour, world position, normal and surface motion, so scenes need no setup.
- `src/frame-reader.ts`: paints from a finished picture instead of a scene, by finding its motion.
- `src/outside.ts`: shared windows, videos and pictures from outside three.js, for both pages.
- `src/frames.ts`, `frames.html`: the page that paints a game window, a video or a picture.
- `src/quality.ts`: quality levels, and an automatic choice between them that keeps painting smooth.
- `src/scenes.ts`: ordinary test scenes with no paint-specific code.
- `src/hard-scenes.ts`: scenes that are hard to paint: fine detail, glass, smoke and strong light.
- `src/models.ts`: ready-made models, and any `.glb` you open. The files are in `public/models`, with their [credits and licences](public/models/CREDITS.md).
- `src/gpu-timer.ts`, `src/speed-test.ts`, `src/speed-report.ts`: GPU time for each part of a frame, and the results shown and copied.
- `tools/capture.mjs`: pictures and measurements for before-and-after comparisons.
- `tools/quality.mjs`: tries the automatic quality on made-up devices.
- `src/main.ts`, `src/style.css`, `index.html`: the lab page and its controls.
- `docs/`: [how the renderer works](docs/architecture.md), [technique notes](docs/technique-notes.md) and the [roadmap](docs/roadmap.md).

## Using the painter in another project

```ts
import { Painter, STYLES } from './painter';

const painter = new Painter(renderer); // a THREE.WebGLRenderer
painter.setSize(width, height);
Object.assign(painter.p, STYLES.Swirl);

// each frame, instead of renderer.render(scene, camera)
painter.render(scene, camera, deltaSeconds, 'strokes');
```

To keep it smooth on slower devices, let `AutoQuality` choose how much work goes into each frame:

```ts
import { AutoQuality, LEVELS } from './quality';

const auto = new AutoQuality();

// each frame, before painter.render, with the milliseconds since the last frame
painter.setQuality(LEVELS[auto.step(milliseconds, painter.settling)]);
```

## Known limits

- Motion from morph targets and custom vertex shaders is not tracked, so strokes there are replaced instead of carried.
- Paint on a see-through thing sits on what is behind it, so it moves with that.
- Draco-compressed GLBs do not open.
- It needs `WebGLRenderer`, not `WebGPURenderer`.
