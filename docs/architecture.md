# How the renderer works

Most of it is in `src/painter.ts`, and pass 3 in `src/surfaces.ts`. `Painter.render()` replaces `renderer.render()`. It draws the scene normally, works out where surfaces are and how they moved, then paints the picture again with brushstrokes.

## One frame

| # | Pass | Size | What it produces |
|---|---|---|---|
| 1 | Scene | full, half-float, 4x MSAA | The ordinary lit picture |
| 2 | `mResolve` | full, 8-bit, mipmapped | Tone-mapped colour (`ldr`). `view: 'scene'` stops here |
| 3 | `Surfaces` | full, RGBA, 32-bit float position and 16-bit normal and motion | World position + object id, normal + form of see-through things, world motion + spin. Draws the scene's geometry a second time. See "See-through things" |
| 4 | `mTensor`, `mBlur` x 2 | half | Edges found in colour, normals and depth, smoothed |
| 5 | `mFlow` | half | Stroke direction (`xy`, doubled angle), how directional (`z`, or how quiet if `calm` is on), which brush belongs here (`w`, 0 to 3) |
| 5b | `mFocus` | 1 x 1 | How far away the subject is, for `calm`. Runs just before `mFlow` |
| 6 | `mNear` | full, 2 x 32-bit float | Distance and object id: all a stroke needs to know per pixel, in a quarter of the space |
| 7 | `mCount` | 2048 x 512 | How many live strokes sit in each screen cell, for each layer |
| 8 | `mUpdate` | the pool, 3 targets | Moves, ages, removes and creates strokes |
| 8b | `mLook` | the pool, 2 targets of whole numbers | Each stroke's size, direction, thickness and colors for this frame, so that its corners need not work them out |
| 9 | `mUnder` | full, 2 targets | Toned canvas under the paint, with alpha 0 |
| 10 | `mCore` | the same, depth only | How high the solid paint reaches in each pixel. See below |
| 11 | `mStroke` | the same | Every stroke as a bent ribbon, blended into colour and paint height. Alpha ends up as how much of the pixel is painted |
| 12 | `mFinish`, or `mPaper` with `wash` | screen | Relief lighting, canvas weave, saturation, warmth. For watercolor: pigment on paper |

`view: 'post'` swaps 6-11 for `mKuw` (anisotropic Kuwahara) and `mPost` (bristle texture). `'compare'` runs both routes, so it costs more than either.

"Full" is 1.07 times the visible size on each side (`OVER`), so strokes can enter from outside the frame.

`w` and `h` are the size of the painting, which is smaller than the visible picture when the quality is lowered. `mFinish` always runs at full size.

### Skipping buried paint

About 17 strokes lie on each pixel in Dabs and 32 in Swirl, but only the last few show. A stroke's place in the pool sets its depth, later ones nearer. `mCore` draws the two broader brushes topmost first and writes depth only where the paint is fully solid. `mStroke` then paints in the usual order, and the depth test throws away everything below that before its shader runs. The picture is the same as without it, to within rounding.

`mCore` and `mStroke` share their shader text and uniforms, and `CORE` marks what differs. Both must place a stroke's edges and decide its alpha in the same way. Everything that is the same for a whole stroke belongs in `mLook`, which runs once per stroke; the ribbons run for every corner. What a stroke hands to its pixels is packed into 13 numbers (10 for `mCore`), because laptop and phone GPUs store it in memory for every corner. Add to it sparingly. `painter.skipHidden` sets how many brushes take part (2), and 0 turns it off.

### Finding surfaces in any scene

`src/surfaces.ts` lends every object in view another material for one draw, and gives its own back afterwards. It uses the same test for "in view" as three.js, because an object that is drawn without being prepared would draw its colors into the surface data. An object or shader that was out of view in the last frame has no past (`stale`), so it counts as still in its first frame back.

- **Crowds** (`src/crowds.ts`): three.js draws all copies of an `InstancedMesh` or none. `pick` collects the matrices and colors of the copies in view in one buffer for the whole scene, and `put` lends the mesh that part of it for one draw. `Painter.spare` does the same for the page's own drawing of the scene, and for a mirror's, but not for shadows, which copies out of view still cast. It takes the meshes that the surface pass found fit in the last frame, and the surface pass then uses the same buffer again. The picture stays the same, bit for bit. three.js draws from the buffer only once it has registered it, which `meet` makes sure of. Left alone: copies of under 100 corners, meshes whose matrices changed in this frame, whose geometry has instanced attributes, whose shader reads `gl_InstanceID`, or with `frustumCulled` off, and those with a shader of their own whose copies all sit in one place, since that shader must be spreading them. A shader that moves corners gets half a radius of extra room. If it carries copies further than that from their matrices, the page has to turn `frustumCulled` off.
- **Ordinary meshes** get `plain`. It knows all the ways that three.js itself moves a vertex: skinning, shape keys, instances, batches, and vertex positions changed from JavaScript. For motion it needs those numbers as they were in the last frame. It keeps a copy of instances, batches and vertices only after they have changed once.
- **Things with shaders of their own** (`ShaderMaterial`, displacement maps, an `onBeforeCompile` that moves vertices, sprites, points) are drawn with those shaders, from the program that three.js has already built. `borrow` renames their `main`, runs it, works back from `gl_Position` to the world, and replaces the output. Lighting is cut off. So a wave, a bent rod or a cut-out lands where it really is. To learn how far the shader moved it, `rewind` lets the vertex shader run a second time with last frame's values: every uniform gets a copy, `paint_was_...`, and so do the object's place, its instances and its vertices. A texture that the page renders, such as the places of a flock, is not copied: pages swap two of them, so the other one still holds the last frame. The second run happens only in frames where one of these has changed. If the longer shader does not compile, the shorter one is used, and then only the object's own movement is known. A borrowed surface adds 4 to its spin, which tells `mUpdate` to lay strokes back onto it after each step (`bends`). The rule in `mUpdate` that keeps a stroke in place when the known motion does not fit is for scenes only: on the flat sheet of a finished picture it would always hold.
- **Points** count from 3 pixels wide. Lines, wireframes, `ShadowMaterial` and anything that writes no color leave no surface.
- **Skies** (`backdrop`): a mesh around the camera that is unlit and centered on it, or is seen from inside and leaves no depth, counts as sky, so its corners do not show in the strokes.
- Depth, stencil, clipping planes, polygon offset, and reversed or logarithmic depth follow the scene's own materials.

If a borrowed shader does not compile, the object is drawn with `plain` from then on.

**Colors.** With `followTone`, the scene is drawn into a target marked `isXRRenderTarget`, because three.js then gives it exactly what the canvas would get. In an ordinary target it leaves colors linear, and shaders that write display colors come out too bright.

**No perspective.** `parallel` stands an extremely long lens in for an `OrthographicCamera`, 10,000 picture heights away, so that all later passes work unchanged. `back` is taken off distances before they are compared, or no edge would show. Every pixel looks the same way, so the sky's strokes stay on the screen instead (`VP0` in `mUpdate`).

**A see-through canvas.** Without a `scene.background` and with a clear alpha below 1, `mFlow` writes -1 for the brush where nothing is drawn, so no strokes start there, and `mFinish` keeps the scene's alpha.

### See-through things

A pixel's paint belongs to the surface that is mostly seen there. `solidity` reads how solid a material is from its opacity, color picture, alpha map, vertex alpha and transmission. In the surface pass:

- Where a surface is at least half solid, it carries strokes, like a leaf on a cut-out card.
- Where it is less solid, it leaves no position, so the strokes sit on what is behind it.
- Materials that only add, subtract or multiply (flames, light beams) never carry strokes.
- Glass and water, which are see-through without a picture, are drawn once more by `clear`. It adds a trace of their form to the normal's `w`, strongest at the rim. `mTensor` reads it, so strokes follow a bottle, and Contour's lines run along it. `mNear` passes it on as the fraction of the object id, so that strokes stop at the rim. In styles without lines, `rim` in `mUpdate` also paints the rim lighter or darker than what is behind it, where the picture hardly shows it. This needs `EXT_float_blend`; without it, only the trace is missing.

The layers and materials of these meshes are changed during the pass and put back after it.

### Thin things

`thin` finds a line or a dot: its color differs from the picture on both sides, where an edge differs on one only. `mFlow` asks for the finest brush there. Because small shapes compete for the same strokes, empty finest slots in `mUpdate` also look for a thin thing that last frame's paint does not show, move onto its brightest or darkest pixel with `onto`, and start a stroke that is marked by its shape number (1). Marked strokes may be twice as crowded, and go at once when the thing has left.

Marked strokes are lines, not dabs. `runs` finds the way the line goes from the picture, because the flow is too coarse, and they keep that direction as they turn with the surface. They do not bend. The surface pass has no smoothing, so a line thinner than a pixel is missing from some of its pixels: `front` finds the nearest surface around a new stroke, a living one looks one pixel around when it loses its surface, and its pixels are not tested against the surface at all, only against its color.

All finest strokes also stop where the picture's color differs from the color at their center, so that they do not cover a wire beside them.

## A stroke

The pool is a texture 256 slots wide, ping-ponged each frame. `fitPool` gives each brush size enough rows for the picture, brush size and coverage, and `resizePool` carries living strokes over when that changes. At 16:9 it holds about 115,000 slots at size 1 and 261,000 at size 0.6. If a brush would need more than `maxStrokes` (262,144), the painter uses a slightly larger brush instead of leaving gaps.

| Target | xyz | w |
|---|---|---|
| `s0` | World position | Life: 0 empty, 0 to 1 growing or full, below 0 lifting off |
| `s1` | Colour seen, or ink where an outline runs | Random seed, plus 1 for an outline |
| `s2` | Direction along the surface, in the world | Shape and size, as (shape + size) / 4 |

Rows set the brush size, and slots are drawn in row order, so broad strokes always go under fine ones:

| Layer | Rows | Width | Where |
|---|---|---|---|
| Broad | first | 45 px | Everywhere |
| Medium | second | 18 px | One fifth in quiet areas, full by `flow.w` = 1 |
| Fine | third | 9 px | From `flow.w` = 1, full at 2: edges and folds |
| Finest | last | 4.5 px | From `flow.w` = 2, full at 3: small shapes |

Widths are before the size setting and `unit` (visible height / 800). They are pixels on screen, so a shape gets finer strokes when it looks small, whatever its real size.

`mFlow` chooses the brush. The strength of nearby edges in colour, normals and depth gives 0 to 2. The last step, to 3, needs a small shape: edges running in several directions within a window about 64 px wide. That is the smaller eigenvalue of the smoothed tensor, which is near zero along a single straight edge or fold. The window scales with the brush size.

Each step, a stroke:

1. Finds its surface again using the motion target, and moves with it. The motion is that of what is seen at its old place now. A small or fast shape may have left that place, so a stroke that finds nothing looks at 24 places around it (`reach`). What it finds counts only if it was where the stroke was. This is for scenes only, not for a finished picture.
2. Dries off if the surface is hidden or lost, or if its cell is overcrowded. A stroke on the sky stays while there is sky within its reach, since it still shows between leaves or birds.
3. Turns with its surface: its direction is laid flat on the new normal, then turned by the spin, which is how far the surface rotated about its normal since the last frame. The surface pass gets the spin from how motion varies across each triangle, so it works for rigid and skinned meshes with no extra memory.
4. Eases its colour towards what is now under it, and its direction slowly (over about 1 s) towards the flow.

An empty slot tries four random places and starts a stroke at the one that is thinnest. `mCount` leaves out strokes that something has just passed in front of. It reads `mNear` first, because every stroke goes through it and most are not covered. It also tries twelve for canvas left bare in the last frame, read from the alpha of `paint`, because the count misses strips narrower than a cell. Those strokes start half laid.

A new stroke also gets a shape (round, flat, dragged or smeared: the four rows of the brush texture, whose cells are twice as long as wide, like most strokes) and a size, from `make` in `mUpdate`, and keeps both for life. `variety` sets how far they differ. Both even out as `flow.w` goes from 0.9 to 2.2, so shapes with detail are painted as before.

**The brush texture** has four marks of each shape. Red is the bristles, green how high the paint stands, blue where the second color goes and alpha where there is paint. It is drawn once, and again when `dry`, `square` or `real` changes. With `real` at 1, `mMarks` cuts it from scans of real strokes (`src/marks.webp`: bristles in the upper half, cover in the lower). With `real` at 0, and in the moment before the scans are decoded, `mBrush` makes the marks up from noise. `painter.ready` settles when the scans are there. `tools/brush-marks.mjs` finds the strokes on a scanned sheet, straightens them and writes `src/marks.webp`; `PICK` in it chooses which ones.

## What a style decides

A `BrushStyle` sets the brush, and also what a painter would choose rather than copy. Everything works from the picture and distances alone.

- **Colour** (`mass`, `lift`, `tint`, `broken`, `mute`) is worked out per stroke, by `mixed` in `mLook`. The pool keeps the colour as seen, so these settings are live.
- **Outlines** (`line`, `ink`): `outline` in `mUpdate` finds places just inside a drop in distance, and fine strokes there take the ink colour. On a flat surface 1/distance changes evenly, so floors get no lines. An edge that the picture does not show, as in smoke or haze, gets none either. It also looks further out and in, to leave out cracks and very thin shapes such as blades of grass (`broad`). These strokes are painted last, by two more ribbons (`lines`) that skip all other strokes, as the ordinary ones skip these. Empty fine slots look for outline that has no ink yet. A bare picture has no distances, so there the darker side of a strong colour edge is used.
- **Held edges** (`hold`, only in Contour): strokes of the three broader brushes stop at a sharp change of color on their own surface, such as a shadow's edge. `mLook` looks along and across each stroke for a jump. If there is one, the stroke takes the color at its center, not the blurred one from the pool, and its pixels keep to that color (`own`, as for the finest brush). `place` marks it with 128. `mCore` has to make the same test, so `HOLD` is defined in both shaders while `hold` is on. Other styles do not pay for it.
- **Lost edges** (`lost`): a stroke may run past an edge when its colour is close to the blurred picture around it.
- **Paint and canvas**: `body` makes lights thick and darks thin, `bare` sets how much of the toned canvas's own colour shows, and `detail` below 1 leaves out fine strokes.

- **Weight on the subject** (`calm`, `streak`, `impasto`, `accent`): `mFlow` works out how quiet each place is, from its distance behind `mFocus` and how plain it is, and writes that to `z`. `want` asks for fewer strokes there, and `mLook` makes them broader and flatter. The post filter needs the old `z`, so `mFlow` runs again for it. A streak is a second colour (`vB.z`), mixed in by the blue channel of the brush texture. Accents are fine strokes that go into the first of the two outline ribbons, so they are drawn last. Which strokes are accents is worked out live, and at the threshold an accent looks like an ordinary stroke, so it does not pop. `impasto` is partly in the stroke (`thick`) and partly in `mFinish` (cast shadows).

- **Watercolor** (`wash`, `margin`): the strokes stay as they are, and what they are made of changes in three places.
  - `mWash` draws the brush texture: washes with soft or dark edges, and blooms. Green is how much pigment settles there, with 0.5 as mixed, and `mStroke` writes that to the height target.
  - `WASH` in `mStroke` makes all but the broadest brush see-through. That one stays solid, so `mCore` still works, but with one brush. In quiet places the medium brush nearly vanishes, which leaves large plain washes.
  - `mPaper` replaces `mFinish`. It turns each color into a density of pigment, changes how much there is (from the strokes, at the edge of a dark wash, in the hollows of the paper), and lays it on `ground`, which is the paper here. Lights thin out to nothing. `margin` ends the washes short of the picture's edge. `KEEP` is the end that both finishes share.

## Like a painting, and painting itself

- **`painter.palette`**: `mTones` (3 x 1) keeps the average and spread of the picture's colors, and `followed` in `mLook` moves each stroke's color to the painting's. Ink is left alone, as it already comes from the painting, and so is `warm`.
- **`study`** in `src/reference.ts` makes the palette and a `BrushStyle` from pixels, and `inside` finds the painting within a photograph. They need no browser. `studyPainting` in `src/paintings.ts` is the browser's side: it loads the picture, scales it and crops it.
- **`painter.progress`**: `order` in `mUpdate` says when each place gets painted by each brush. A stroke that is not due yet lifts off, and none starts. `mUnder` draws the sketch. With a finished picture, places are those of the picture, not of the world.

## Constants that depend on each other

- **Layer rows** are `this.rows`, passed to every shader that uses the GLSL `LAYER` snippet. Set them only through `resizePool`, which also sets the instance counts.
- **Layer sizes** are `SIZES`, which the `LAYER` snippet passes to the shaders. `SPACING` has to match them.
- **`SHARE`** is how much of the picture each layer has slots for. If a picture wants more, that layer thins out evenly over the one below it. Raising it costs time for every slot.
- **Four ribbons** draw the strokes, one per layer, and two more draw outlines with the two finer brushes. `bend` gives each 8, 4, 2 or 1 segments by its usual length: over 45 px, over 24, over 12, or less, before `unit`. One instance is a whole row of the pool (256 strokes), because GPUs are slow with instances of a few corners. So `position.z` holds the brush, 4 more for outlines, and 8 times the place in the row.
- **Count grid**: `CELL` gives the layers 256, 256, 512 and 1024 columns of a 2048 x 512 target.
- **Pool size**: full coverage wants about four strokes per cell, and a cell is `(2 * spacing)^2` pixels. `SPARE` adds room because `mUpdate` lets a cell hold 1.6 times its share, and new strokes start only in empty slots. Change them together. `sparse` scales the wanted number and the slots alike, by `THIN_OUT`.
- **Object ids** are per mesh. All copies in an `InstancedMesh` share one.

## Quality

`Painter.setQuality` takes a share of the pixels, a limit on smoothing, and multipliers for brush size and coverage. It never changes `p`, so styles and sliders mean the same at any level.

- Sizes in `p` are in 800ths of the visible height, so a new resolution moves no stroke and the pool still fits. `setSize` copies the last paint into the new textures with `mKeep`, because `mUpdate` looks there for bare canvas.
- Brush size and coverage ease to their new values over `SETTLE` (1 s). If fewer strokes are wanted, `keep` tells `mUpdate` which rows are about to go: strokes there dry off and none start. Then `fitPool` drops those rows. `painter.settling` is true until then, since frame times do not show the saving before that.

`src/quality.ts` holds the five `LEVELS` and `AutoQuality`, which picks one from the time between frames. It knows nothing about the pages or scenes. Call its `reset` when what is painted changes.

## Using it elsewhere

- `Painterly` (`src/painterly.ts`) is what other projects use, and `src/index.ts` is all they can import. It wraps `Painter`, and `FrameReader` where `paint` finds no scene, with the size, the time between frames, `AutoQuality` and the renderer's own tone mapping. The lab pages use `Painter` directly, for its views and tests.
- `npm run build:lib` makes `lib/`: one module with three.js left out, and types. `prepare` runs it, so it also works when npm installs the repository from git. Imports inside the package end in `.js`, so that the types resolve in any project.
- `tools/package-check.mjs` packs it, installs it with `examples/minimal` in an outside folder and tries it. Run it after changing `Painterly`, what `Painter` creates or restores, or the packaging.
- `scale` 0 is judged from the first frame after `repaint`: the median distance of what the camera sees. In ten lab scenes that was 0.8 to 1.9 times the value set by hand.
- After a lost WebGL context, three.js makes the textures again but empty, so the painter starts from a blank canvas.
- It needs `EXT_color_buffer_float`.
- `Painter` has its own tone mapping, which the lab pages use. `followTone` takes the canvas's colors instead; see "Finding surfaces in any scene".
- A see-through material with its own shader counts as an effect if it leaves no depth. Otherwise the alpha it writes decides.
- `dispose()` must free anything new that `Painter` makes: targets in `rts`, materials returned by `makeMaterials`, and geometries. The surface pass keeps copies of bones, instances, vertices and borrowed shaders, which go when what they came from is disposed of.
- `Blinkers` and `OutsidePainter` have no `dispose()` yet, and are not part of the package.

## Painting a finished picture

`Painter.render()` turns a scene into a `Frame` (picture, position, normal, motion) and calls `paintFrame()`. `FrameReader` (`src/frame-reader.ts`) makes a `Frame` from a picture alone, so the painter can work on a game window or a video:

1. **Motion.** Each picture is compared with the last, coarse to fine, at up to 170 pixels high. `MATCH` finds each pixel's move and how firmly the picture fixes it. `SPREAD` lets neighbours of similar colour settle on one, so an edge's missing direction is filled in by other edges. Plain places show no motion, so they lean on the move of the whole view, `WHOLE`: eight numbers in a tiny texture. `KEPT`, `SHIFT` and `PICK` start it from the last frame's while that still fits, or else from a shift of the whole picture, `ADD_UP` and `SOLVE` fit it to the matches of the three finest levels, and `CHOOSE` uses it wherever it explains the picture as well as the local match. A supplied motion texture skips all of this.
2. **Place.** `LIFT` puts the picture on a flat sheet one unit from the camera, or at its true distance if depth is supplied. Positions are in the camera's own space, so camera movement is just more motion. The spin comes from how supplied motion varies between neighbouring pixels, and is zero when the motion was guessed.
3. **Edges.** There are no object ids, so `byColour` makes strokes stop where the picture's colour changes.

There is no sky: everything has id 1. The slow flow in quiet areas is fixed to the screen here, not the world.

`Blinkers` cuts a real scene down to picture, depth or motion as a `painter.filter`, for comparisons. `src/outside.ts` gets a shared window, video or picture and paints it. The lab page uses it for "Paint a window or screen", and `frames.html` (`src/frames.ts`) also takes videos and compares what each input adds.

## Painting a page that draws in several steps

With effects, the finished picture is no longer what one `renderer.render` call gives. `Painterly.paint(draw)` lets the page draw as usual, and then:

1. **Finds the scene.** `Steps` (`src/steps.ts`) swaps `renderer.render` while `draw` runs, and notes each call. It leaves out calls from within a draw (mirrors), filters (one or two triangles without perspective), cameras that do not have the shape of the canvas, and draws into a part of it. Of the same scene and camera it takes the fullest drawing without an override material, and the last of several alike. The camera of the sharpest drawing wins, one with perspective first, and all scenes drawn with it count. Of several about as sharp, it is the one that sees the most. Number of triangles alone is no guide: the reflection in a pool can show more of them than the picture does.
2. **Reads its surfaces** with `Painter.look`, right after the page drew the scene. Later the page may have moved things on already. Which call that is comes from the last frame, so in the first one, or after a change, it reads them once `draw` is done.
3. **Copies the canvas** and paints over it with `Painter.paintOver`. The page's picture has no margin, so the edges are mirrored to fill it, as for a finished picture. The surfaces do have one.

If no scene is left, or it went into a texture that was then shown smaller than the canvas, `FrameReader` paints from the picture alone. The two ways keep strokes in different spaces, so a change between them starts from a blank canvas. To avoid flicker it goes back only after 10 frames with a scene.

`paint` needs a function to wrap. `follow` and `finish` do the same with everything drawn between them, for the browser extension. `Steps.start` then stays in place from one `finish` to the next, and mistakes of the painter are kept for `finish`, because they must not stop the page's own drawing. If a page draws nothing new, `again` looks at the last scene once more and paints over the kept copy of the canvas.

## The Chrome extension

`extension/README.md` says which file does what. Two things to know before changing the renderer:

- **The page has its own copy of three.js.** `extension/src/painter.ts` makes `instanceof` go by three.js's `is...` flags. A class that is newly used with `instanceof` in `src/` has to be added to its list.
- **The renderer may be older than the painter.** `extension/src/older.ts` makes up for that: how a target with several textures is marked, the order of arguments, shader parts that did not exist yet, and before 0.138 the making of such targets and the copying of the canvas. Ordinary materials of such pages count as shaders of their own, because their text differs a little from ours (`usualPlacing`), so they are borrowed instead of drawn with `plain`.

## Leaving things unpainted

`Painterly.sharp` picks objects to leave as the page drew them. `Surfaces` adds `SHARP` (131071) to their ids; all others stay below it, and the sum still leaves room for the fraction that `mNear` adds. `mFlow` asks for no strokes there, and `mFinish` shows the picture where the id says so, blended over the nearest four pixels because the surface pass has no smoothing. `Painterly.paint` takes that from the page's own canvas at full size, so text stays crisp at any quality; `render` takes it from `ldr`. Only things that leave a surface can stay sharp, so not glass, lines or glows.

## Measuring

- `painter.timer` accepts a `GpuTimer` (`src/gpu-timer.ts`) and marks the parts of each frame. The speed test (`src/speed-test.ts`) is behind "Test the speed on this machine" on the lab page. Its frame times come from waiting for the GPU after each batch of frames, and it repeats one scene with single changes to show what costs the most. `src/speed-report.ts` shows the results in the panel and copies them as Markdown.
- `tools/examples.mjs` paints three.js's own example pages, untouched, from a checkout of three.js. Use it after changing `src/surfaces.ts` or the way a frame is drawn. It wraps pages that draw in several steps in `Painterly.paint`. `--as page` does so for all, and `--as picture` hides the scene.
- `tools/quality.mjs` runs the automatic quality against made-up devices, in a second and without painting. Use it after changing `src/quality.ts`. `COST` in it fits an M5 laptop. Phones have not been timed.
- `tools/capture.mjs` paints fixed scenes in a headless browser, saves pictures, and prints coverage, stroke counts and the slide score. It counts `layers` with `skipHidden` at 0. It rewrites shader text to measure bare canvas, so it can break when the last lines of `mUnder` or `mStroke` change.

## The lab page

`src/scenes.ts` has three ordinary scenes: Tabletop (still, small shapes), Valley (depth, instancing) and Ballroom (`dancers`: fast motion, skinning). `src/hard-scenes.ts` has four hard ones: Garden (thin things), Glass, Campfire (smoke, flames, sparks) and Studio (strong light, patterned surfaces). `src/models.ts` loads the ready-made models in `public/models`, each with its own light and camera, and any `.glb` a visitor opens. `src/main.ts` has the controls, file opening and the `window.lab` test handle. A new scene or model needs a small picture for the menu, `public/thumbs/<name>.jpg`: a 256 x 160 crop of what `tools/capture.mjs` saves.
