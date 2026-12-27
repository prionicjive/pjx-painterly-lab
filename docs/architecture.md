# How the renderer works

Everything is in `src/painter.ts`. `Painter.render()` replaces `renderer.render()`. It draws the scene normally, works out where surfaces are and how they moved, then paints the picture again with brushstrokes.

## One frame

| # | Pass | Size | What it produces |
|---|---|---|---|
| 1 | Scene | full, half-float, 4x MSAA | The ordinary lit picture |
| 2 | `mResolve` | full, 8-bit, mipmapped | Tone-mapped colour (`ldr`). `view: 'scene'` stops here |
| 3 | `gmat` | full, 3 x 32-bit float RGBA | World position + object id, normal, world motion. Draws the scene's geometry a second time |
| 4 | `mTensor`, `mBlur` x 2 | half | Edges found in colour, normals and depth, smoothed |
| 5 | `mFlow` | half | Stroke direction (`xy`, doubled angle), how directional (`z`), amount of detail (`w`) |
| 6 | `mCount` | 1024 x 512 | How many live strokes sit in each screen cell, for each layer |
| 7 | `mUpdate` | 256 x 256, 3 targets | Moves, ages, removes and creates strokes |
| 8 | `mUnder` | full, 2 targets | Toned canvas under the paint |
| 9 | `mStroke` | full, 2 targets | Every stroke as a bent ribbon, blended into colour and paint height |
| 10 | `mFinish` | screen | Relief lighting, canvas weave, saturation, warmth |

`view: 'post'` swaps 6-9 for `mKuw` (anisotropic Kuwahara) and `mPost` (bristle texture). `'compare'` runs both routes, so it costs more than either.

"Full" is 1.07 times the visible size on each side (`OVER`), so strokes can enter from outside the frame.

## A stroke

The pool is a 256 x 256 texture: 65,536 slots, ping-ponged each frame.

| Target | xyz | w |
|---|---|---|
| `s0` | World position | Life: 0 empty, 0 to 1 growing or full, below 0 lifting off |
| `s1` | Colour | Random seed |
| `s2` | `xy` direction (screen space, doubled angle), `z` random | Random; below 0.5 flips the stroke |

Rows set the brush size, and slots are drawn in row order, so broad strokes always go under fine ones:

| Layer | Rows | Slots | Width | Where |
|---|---|---|---|---|
| Broad | 0-15 | 4,096 | 36 px | Everywhere |
| Medium | 16-79 | 16,384 | 18 px | Everywhere, slightly denser in detail |
| Fine | 80-255 | 45,056 | 9 px | Only where `flow.w` shows detail |

Widths are before the size setting and `unit` (visible height / 800). They are pixels on screen, so near and far objects get the same brush.

Each step, a stroke:

1. Finds its surface again using the motion target, and moves with it.
2. Dries off if the surface is hidden or lost, or if its cell is overcrowded.
3. Eases its colour and direction towards what is now under it.

An empty slot tries four random places and starts a stroke at the one that is thinnest.

## Constants that depend on each other

- **Layer rows** appear in `ROWS`, the GLSL `LAYER` snippet, `N` and the instance count.
- **Layer sizes** (1, 0.5, 0.25) appear in both `mUpdate` and `mStroke`. `spacing` in `strokes()` has to match them.
- **Count grid**: `CELL` gives layers 256, 256 and 512 columns of a 1024 x 512 target. A fourth layer needs new offsets.
- **Pool size**: full coverage wants about four strokes per cell, and a cell is `(2 * spacing)^2` pixels. Smaller brushes and wider pictures need more slots, but the pool is fixed.
- **Object ids** are per mesh. All copies in an `InstancedMesh` share one.

## Using it elsewhere

- Set `brushDirty = true` after changing `dry` or `square`. The other settings are live.
- It needs a `PerspectiveCamera` and `EXT_color_buffer_float`.
- It does its own tone mapping and ignores the renderer's.
- Lines, points and sprites leave no surface data, so whatever is behind them carries the strokes.
- For a mesh with several materials, only the first one's side and alpha cut-out are used.
- There is no `dispose()` yet.

## The lab page

`src/scenes.ts` has three ordinary scenes: Tabletop (still, small shapes), Valley (depth, instancing) and Ballroom (`dancers`: fast motion, skinning). `src/main.ts` has the controls, file opening and the `window.lab` test handle.
