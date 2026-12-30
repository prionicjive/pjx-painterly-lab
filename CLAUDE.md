# pjx-painterly-lab

A real-time painterly renderer for three.js. It should work on any 3D scene or picture with no per-scene setup.

@docs/technique-notes.md

Read these when the work touches them:

- `docs/architecture.md`: how a frame is made, what each pass reads and writes, and the constants that depend on each other. Read before editing `src/painter.ts`.
- `docs/roadmap.md`: what to work on next, and why.

## Commands

- `npm ci`, then `npm run dev` for the lab page.
- `npm run check` before calling work done (strict type check, production build and the package in `lib/`). There are no unit tests or linter.
- `node tools/capture.mjs --out shots/after` saves pictures and prints coverage and slide. Add `--root` with a checkout of `main` for the "before". It needs Playwright; the file's header says how.
- `node tools/examples.mjs --three ../three` after changing `src/surfaces.ts`, `src/crowds.ts`, `src/steps.ts` or how a frame is drawn. It paints three.js's own example pages from a checkout; the file's header says how. The default pages take about 10 minutes without a GPU.
- `node tools/quality.mjs` after changing `src/quality.ts`. It tries the automatic quality on made-up devices.
- `node tools/package-check.mjs` after changing what other projects import. It installs the package in an outside project and tries it, in about two minutes. It needs Playwright too.
- `npm run build:extension && node tools/extension-check.mjs` after changing `extension/`, `src/steps.ts` or `src/painterly.ts`. It tries the Chrome extension on small pages, in about a minute. It needs Playwright too.
- For frame time, use "Test the speed on this machine" on the lab page, on a real GPU. Its split by pass needs desktop Chrome or Edge, and is not reliable on Macs.
- Vercel deploys `main` to https://pjx-painterly-lab.vercel.app.

## Rules

- The renderer stays scene-agnostic: no per-scene tuning, tags or special materials. `src/painter.ts` must not import from `src/scenes.ts`, `src/models.ts` or `src/main.ts`.
- Only add models whose licence allows it to a public site, and list them in `public/models/CREDITS.md` and `CREDITS` in `src/models.ts`.
- The same goes for pictures of paintings: list them in `public/paintings/CREDITS.md`. Scans of brush marks go in `public/brushes/CREDITS.md`.
- TypeScript strict, three.js `WebGLRenderer`, GLSL ES 3.00 in template strings.
- Judge visual changes in motion as well as in stills, and show before-and-after images.
- Report frame time when a change could affect speed.
- Update `docs/technique-notes.md` when a finding changes or a new technique is tried.

## Checking a change

On `localhost`, `window.lab` steps the page without waiting for real time:

```js
lab.hold(true);            // stop the live loop
lab.setLevel(0);           // full quality; the page may have lowered it by itself
lab.st.drift = false;      // hold the camera still
lab.pickScene('dancers');  // or 'tabletop', 'valley'; for a ready-made model, await lab.pickModel('portrait')
lab.run(90);               // 90 steps of 1/60 s; the canvas needs about 2 s to fill
```

- Capture the canvas in the same task as the last step, because the drawing buffer is not preserved.
- Use the same scene, size, step length and step count on both sides of a comparison.
- A headless browser without a GPU draws correctly but takes about 2 s a frame at 1084 x 860. Its timings say nothing about real hardware.
- The page's frame counter is limited by the display's refresh rate and cannot show less than 10 fps, because it adds up clamped steps. Do not report it as frame time.
