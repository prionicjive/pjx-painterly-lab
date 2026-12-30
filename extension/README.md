# Painterly for Chrome

Paints games, 3D scenes and whole pages of other people's, with controls on top of the page. It is not in the Chrome Web Store: you load it from a folder.

## Load it

1. Get the folder, in one of two ways:
   - Unzip `painterly-extension.zip`, which gives you a folder called `painterly-extension`. Keep it somewhere it can stay, because Chrome runs it from there.
   - Or build it: `npm ci && npm run build:extension`. The folder is then `extension/dist`.
2. In Chrome, open `chrome://extensions` and turn on **Developer mode**, at the top right.
3. Click **Load unpacked** and choose the folder.
4. Click the puzzle piece in the toolbar and pin **Painterly**.

After a new build, press the round arrow on its card at `chrome://extensions`, then reload the page you are painting.

## Use it

1. Open a page with a game or 3D scene, and start the game if it has a start button. On sites such as itch.io the game only loads then, in a frame from another address, and the next step has to find it.
2. Click the Painterly button and **Paint games on this site**. Chrome asks for access to that site. The page then reloads and is painted, also next time.
3. Change style, brush size and quality on the page. **More** has the finer sliders. Each site keeps its own settings.

For an ordinary page, such as a newspaper, click **Paint this whole page** instead. Chrome asks to share the tab: choose this same one. Links and scrolling go on working under the paint. It lasts until you leave the page, press **Stop painting this page**, or stop sharing. It asks for no lasting access.

| Key | |
|---|---|
| Alt+P (⌥P on a Mac) | Hide or show the controls |
| Alt+O (⌥O on a Mac) | Switch between the painting and the original |

## What it can paint

- **Best:** pages that draw with three.js 0.128 or newer and its `WebGLRenderer`. Paint holds on to the things in the scene.
- **Anything else that draws on a canvas**, such as games made with Babylon.js, PlayCanvas, Phaser or Unity (Unity has not been tried). Only the finished picture is known, so paint is less steady when you walk, and slower. The canvas has to be at least about 200 x 150 pixels, and the largest one is painted.
- **WebGPU** should work the same way, but has not been tried on a real graphics card. If Chrome hands over only empty pictures, the original comes back and the button says so.
- Not: a canvas with pictures from another site on it, which Chrome lets nobody read, and videos. **Paint this whole page** takes those too, apart from protected films.
- Text and buttons that the game draws into its own 3D picture get painted too. Those that are ordinary parts of the page stay sharp.

## How it works

| File | Runs | Does |
|---|---|---|
| `src/hook.ts` | in the page, before its own scripts | Listens for three.js announcing itself to developer tools, and paints after the page in each frame |
| `src/canvases.ts` | with it | Finds other canvases, and tells when one has a new picture |
| `src/picture.ts` | in the page | Paints such a canvas, and lies exactly over it |
| `src/page.ts` | beside the page | Films the whole page and paints it |
| `src/panel.ts` | with it | The controls |
| `src/bridge.ts` | beside the page | Keeps the settings, and asks for the painter |
| `src/background.ts` | in the background | Gives the page the painter for its version of three.js |
| `src/painter.ts`, `src/older.ts` | in the page | `Painterly`, made to accept another copy of three.js, and older ones |
| `src/popup.ts`, `src/sites.ts` | the toolbar button | Turns sites on and off. The extension runs nowhere else |

- **Three painters.** `tools/build-extension.mjs` builds the painter with three.js 0.170, 0.180 and 0.188, because the painter and the page have to agree on much of what three.js does inside. When a newer three.js comes out, add it there.
- **Last in each frame.** `hook.ts` wraps `requestAnimationFrame` so that its own turn always comes after the page's. It then calls `finish` and `follow` of `Painterly`.
- `node tools/extension-check.mjs` tries the built extension in Chromium. It needs Playwright; its header says how to try it on another page.
