# Painterly for Chrome

Paints three.js games and scenes on other people's pages, with controls on top of the page. It is not in the Chrome Web Store: you load it from a folder.

## Load it

1. Get the folder, in one of two ways:
   - Unzip `painterly-extension.zip`, which gives you a folder called `painterly-extension`. Keep it somewhere it can stay, because Chrome runs it from there.
   - Or build it: `npm ci && npm run build:extension`. The folder is then `extension/dist`.
2. In Chrome, open `chrome://extensions` and turn on **Developer mode**, at the top right.
3. Click **Load unpacked** and choose the folder.
4. Click the puzzle piece in the toolbar and pin **Painterly**.

After a new build, press the round arrow on its card at `chrome://extensions`, then reload the page you are painting.

## Use it

1. Open a page with a three.js game or scene, and start the game if it has a start button. On sites such as itch.io the game only loads then, in a frame from another address, and the next step has to find it.
2. Click the Painterly button and **Paint this site**. Chrome asks for access to that site. The page then reloads and is painted, also next time.
3. Change style, brush size and quality on the page. **More** has the finer sliders. Each site keeps its own settings.

| Key | |
|---|---|
| Alt+P (⌥P on a Mac) | Hide or show the controls |
| Alt+O (⌥O on a Mac) | Switch between the painting and the original |

## What it can paint

- Pages that draw with three.js 0.128 or newer and its `WebGLRenderer`.
- Not yet: pages that draw with `WebGPURenderer` (the button says so), or from a worker, or with another engine.
- Text and buttons that the game draws into its own 3D picture get painted too. Those that are ordinary parts of the page stay sharp.

## How it works

| File | Runs | Does |
|---|---|---|
| `src/hook.ts` | in the page, before its own scripts | Listens for three.js announcing itself to developer tools, and paints after the page in each frame |
| `src/panel.ts` | with it | The controls |
| `src/bridge.ts` | beside the page | Keeps the settings, and asks for the painter |
| `src/background.ts` | in the background | Gives the page the painter for its version of three.js |
| `src/painter.ts`, `src/older.ts` | in the page | `Painterly`, made to accept another copy of three.js, and older ones |
| `src/popup.ts`, `src/sites.ts` | the toolbar button | Turns sites on and off. The extension runs nowhere else |

- **Three painters.** `tools/build-extension.mjs` builds the painter with three.js 0.170, 0.180 and 0.188, because the painter and the page have to agree on much of what three.js does inside. When a newer three.js comes out, add it there.
- **Last in each frame.** `hook.ts` wraps `requestAnimationFrame` so that its own turn always comes after the page's. It then calls `finish` and `follow` of `Painterly`.
- `node tools/extension-check.mjs` tries the built extension in Chromium. It needs Playwright; its header says how to try it on another page.
