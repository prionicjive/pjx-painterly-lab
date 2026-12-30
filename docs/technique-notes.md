# Technique notes (December 2026)

## Origin

Inspired by Taylor's painterly renderer in a 2004 Full Sail student game. It attached strokes to surfaces and angled them along the form. Its weaknesses: strokes re-scattered twice a second, popped as characters turned, and had no layering or paint thickness.

## Current approach

- Reads colour, position, surface direction and motion from each frame.
- Each stroke remembers a spot in the world and rides and turns with that surface. New ones appear only where coverage thins. There are about 60,000-200,000, depending on the picture and brush.
- Paint thickness, canvas texture and colour grading are post-processing.
- Styles: Dabs, Swirl, Knife and Dry paint the colours they see, apart from streaks and accents. Sunlit, Blocks, Contour and Lamplit also change them; see "Painting styles". Watercolor paints on paper; see "Watercolor".

## Prototype findings

- Pure post-processing (anisotropic Kuwahara) looks good in stills, but its texture slides over surfaces in motion.
- Slide score, 0 = moves with the surface, 1 = stays put on the screen: post-processing 1.00, brushstrokes 0.00-0.02. This is from `tools/capture.mjs`, which tracks paint relief as the camera swings. The first prototype's scores (0.90-0.97 and 0.37-0.53) came from another method and do not compare.

## Known weak spots

- Fast-moving limbs get ragged. The rim of bare canvas behind them is about a third of what it was.
- Lines about a pixel wide are thinner than in the picture and still have gaps, mostly over busy backgrounds. See "Spokes, clear glass and grass".
- Swarms of shapes only a few pixels wide still show some bare canvas between them. See "Swarms and flocks".
- A busy background still gets many fine strokes. Only its plain parts calm down. See "Weight on the subject".

## Stroke measurements

27 December 2026, `tools/capture.mjs`, Dabs, 480 x 270, scene and camera moving. "Before" is the fixed pool of 65,536. "Layers" is how many strokes lie on each pixel, on average.

| Scene, size | Bare canvas, before / after | Strokes, before / after | Layers, before / after |
|---|---|---|---|
| Tabletop, 0.6 | 9.1 / 0.5% | 65,000 / 181,000 | 6.3 / 18.7 |
| Valley, 0.6 | 7.6 / 0.4% | 65,000 / 204,000 | 6.1 / 19.4 |
| Ballroom, 0.6 | 9.4 / 1.0% | 64,000 / 197,000 | 5.9 / 18.3 |
| Tabletop, 1.0 | 1.2 / 0.2% | 57,000 / 70,000 | 14.5 / 18.5 |
| Valley, 1.0 | 0.9 / 0.2% | 62,000 / 80,000 | 14.7 / 19.1 |
| Ballroom, 1.0 | 1.5 / 0.4% | 59,000 / 77,000 | 14.0 / 18.4 |

- The old pool was already slightly short at size 1. Filling it adds about 30% more paint there, and three times as much at 0.6.
- Swirl shades each pixel about twice as often as Dabs, because its strokes are longer.

## Brush size by detail

27 December 2026, same tool and settings, brush size 1. "Before" is three brushes with fine strokes on every edge; "after" adds a finest brush for small shapes and thins the medium one in quiet areas.

| Scene | Bare canvas, before / after | Strokes, before / after | Layers, before / after |
|---|---|---|---|
| Tabletop | 0.3 / 0.2% | 70,000 / 92,000 | 18.5 / 18.3 |
| Valley | 0.2 / 0.2% | 80,000 / 105,000 | 19.1 / 19.2 |
| Ballroom | 0.4 / 0.4% | 77,000 / 99,000 | 18.4 / 18.0 |

- Heads, hands, flower stems and the teapot handle now keep their shape, still and moving. Slide stays at 0.00-0.01.
- What separates a small shape from an edge is edges in several directions close together. Edge strength alone cannot: it marks every long silhouette and fold too.
- There are about 30% more strokes, but no more paint on each pixel. Fine strokes now use 10 points instead of 18, so there are fewer points to work out in total. On the M5 laptop, frames got 5-9% faster; see below.
- A flat picture works too, from colour edges alone, but fewer places count as small shapes (5% of the picture, against 20% for the same view in 3D).

## Turning with the surface

27 December 2026. Ballroom, Dabs, camera still, 480 x 270, `slip` from `tools/capture.mjs`: how far strokes on the dancers point from where the surface carried them, after 1/6 s. "Before" keeps a direction on the screen.

| | Before | After |
|---|---|---|
| Usual slip | 3.9° | 1.8° |
| Worst tenth | 14.4° or more | 8.8° or more |
| Strokes that swapped ends | 5.9% | 0% |

- Swapped ends came from storing the direction as a doubled screen angle, which wraps at vertical.
- Stills look the same, and coverage, layers and slide did not change (within 0.1%, 0.1 and 0.01).
- Directions still ease towards the flow, over about 1 s instead of 0.3 s. With no easing the slip is smaller still (0.8° against 1.5° in a close-up test), but strokes then follow the form less well (10.6° off the flow against 7.5°; before, 8.3°).
- The paint pattern on the dancers is not measurably steadier: in the same close-up, relief carried along with the surface matched 0.18 after 1/6 s, against 0.16 before. Turning off easing, bending, fading or clipping did not change that much either. Fine bristles are 2-3 pixels wide there, so this score is strict.
- About 14% of the strokes on the dancers are replaced every 1/6 s. Almost all of it comes from the crowding rule: with that off, almost none are.
- On the walking knight's rigid parts, usual slip went from 2.1° to 0.6°.
- Frame time, run back to back with the version before: no change on the RTX 4080 (within 2%, both ways). On the M5 laptop, on battery, painted frames took about 1% longer on average; most were within 2%, and the largest rise was Tokyo, 13.0 to 13.6 ms. Ballroom in Dabs went from 11.8 to 12.0 ms and in Swirl from 19.4 to 19.5.

## Painting from a finished picture

27 December 2026, `tools/capture.mjs --given ...`, Dabs, 480 x 270. The painter is told less and less about the same scene. "Follows" is how closely the paint on a surface matches itself four frames earlier as the camera swings (1 = unchanged). "Slide" and "slip" are as above.

| The painter gets | Ballroom, follows / slide | Tabletop, follows / slide | Valley, follows / slide | Ballroom, usual slip / worst tenth |
|---|---|---|---|---|
| Full scene | 0.50 / 0.01 | 0.56 / 0.01 | 0.55 / 0.00 | 1.8° / 8.8° |
| Picture, depth and motion | 0.39 / 0.00 | 0.37 / 0.00 | 0.25 / 0.00 | 2.7° / 10.6° |
| Picture and depth | 0.06 / 0.11 | 0.11 / 0.58 | 0.13 / 0.07 | 4.9° / 15.6° |
| Picture only | 0.10 / 0.07 | 0.11 / 0.44 | 0.23 / 0.00 | 6.0° / 18.3° |

- A still looks nearly the same from the picture alone. Colour edges are enough to steer strokes and choose brushes. The canvas stays covered (0.1-0.3% bare).
- (Improved since: see "Steadier paint from a finished picture".) Motion is what is missed. Without it, the painter has to guess motion by comparing pictures, and plain areas (walls, a tabletop, water) give it nothing to compare. The paint there slips.
- The guess was typically 0.2-0.5 pixels a frame off, and 0.8-1.5 in the worst tenth, where the true motion was typically 0.7-1.1. These scenes are nearly untextured, so they are hard cases for it.
- Depth without motion does not help. A game that hands over motion vectors gets most of the way to the full scene.
- Strokes turn with their surface only when motion is supplied. Reading the turn from guessed motion made slip worse (7.5° against 6.0°).
- With low `follows`, slide says little: it only compares two weak matches.
- A real game works: 190 frames of FreeDoom, painted from its screen alone. The score bar and weapon get painted too, and small text becomes unreadable.
- Frame time on the RTX 4080, Taylor's own game window (2416 x 1440, painted at 1794 x 1069), Dabs: 2.0 ms. By pass: read picture 0.42 (finding the motion), flow 0.09, update strokes 0.11, draw strokes 1.26, finish 0.02. So it costs about the same as painting a scene, whose surface pass (0.1-0.35 ms) is replaced by reading the picture. The search stops early on pictures that hardly change, so fast motion may cost slightly more.
- That is painting alone. Capturing a window through the browser adds a delay and a frame-rate limit, which have not been measured.

## Steadier paint from a finished picture

28 December 2026. "Painting from a finished picture" found that paint slips on plain walls and floors, because they show no motion. The painter now also works out how the view moves as a whole, and uses that where a spot shows nothing better.

- **How.** Eight numbers describe how any flat surface moves as the camera turns and travels, and how everything moves when it only turns. They are fitted to the firm matches of the coarse-to-fine search, three times over as it gets finer. Matches that disagree, such as people walking, count for little.
- **Fast turns.** The last frame's answer is the starting point. If shifting the whole picture by one of 561 steps fits clearly better, that is used instead.
- **Score bars.** Anything fixed to the screen votes for "no move" and used to spoil the fit. It is now left out, unless most of the picture is still.
- **Choosing.** At the end, each spot takes the whole view's move if that explains the picture as well as its own match does.

How far the motion found is from the truth, in pixels a frame, at 800 x 450. "Plain" is only the places with almost nothing to see in a 13-pixel window. "Moves" is the usual true motion. The scenes are Tabletop, Valley, Ballroom, Garden and Studio. FreeDoom's true motion comes from its own depth and camera position, so it is less exact.

| | Moves | All, before / after | Plain, before / after |
|---|---|---|---|
| Camera turns on the spot, five scenes | 13.3 | 0.61 / 0.13 | 1.78 / 0.09 |
| Camera swings round the scene, five scenes | 1.9 | 0.67 / 0.49 | 1.15 / 0.81 |
| Camera walks forward, five scenes | 4.5 | 1.14 / 0.74 | 3.39 / 1.19 |
| FreeDoom, fast turn | 20.5 | 1.10 / 0.47 | 9.88 / 0.57 |
| FreeDoom, walking | 6.5 | 0.82 / 0.68 | 2.93 / 1.22 |
| FreeDoom, side-stepping by a wall | 1.8 | 0.53 / 0.47 | 0.78 / 0.64 |
| FreeDoom, all at once | 8.4 | 1.41 / 1.35 | 6.81 / 4.73 |

The painted result, from the picture alone, Dabs, 480 x 270, `tools/capture.mjs --given picture`. "Follows" is as above: 1 = the paint on a surface is unchanged four frames later. "Turning" is new: the camera turns on the spot, as in a first-person game.

| Scene | Turning, follows before / after | Swinging, follows before / after | Bare canvas, before / after | Layers, before / after |
|---|---|---|---|---|
| Tabletop | 0.16 / 0.51 | 0.14 / 0.22 | 0.0 / 0.2% | 16.3 / 16.8 |
| Valley | 0.32 / 0.56 | 0.24 / 0.21 | 0.2 / 0.2% | 18.6 / 18.6 |
| Ballroom | 0.23 / 0.49 | 0.10 / 0.13 | 0.3 / 0.4% | 18.1 / 17.9 |
| Garden | 0.14 / 0.48 | 0.04 / 0.15 | 0.0 / 0.0% | 17.7 / 17.7 |
| Studio | 0.32 / 0.50 | 0.27 / 0.28 | 0.0 / 0.0% | 18.3 / 18.3 |

- With depth and true motion supplied, "turning" scored 0.40 in Tabletop, 0.34 in Valley and 0.44 in Ballroom. So when the camera only turns, guessed motion is now as good for the paint as motion handed over by a game.
- In longer clips at 800 x 450 (75 frames), follows went from 0.13 to 0.31 when panning across Ballroom, and from 0.11 to 0.14 when walking and turning through FreeDoom.
- **What is left is walking and circling.** Near things then move differently from far ones, and one set of numbers cannot describe both. Valley got slightly worse when swinging round it.
- Tried and dropped: a second set of numbers fitted to whatever the first does not explain, such as a floor beside a wall. Each spot picked between them from its neighbors. It was no better on any clip.
- Tried and dropped: pulling every match towards the whole view's move. When the first fit was poor, it kept confirming itself.
- The search gained 15 very small passes and one at its finest size (170 pixels high). Painting a scene does not use any of this.

**Frame time.** M5 laptop, a shared screen of 3420 x 2210, painted at 1803 x 1165, Dabs, size 1, one run each. The second run has the first round of trimming, below. Not timed on the RTX 4080 since the search changed.

| Whole frame, ms (frames a second) | First run | After the first round |
|---|---|---|
| Painted | 24.0 (42) | 22.5 (44) |
| Without looking for motion | not measured | 14.5 (69) |
| Test scene in the window's place | not measured | 19.4 (52) |

- So looking for motion took about 8 ms of the 22.5.
- The shared window slows the GPU as well. Ballroom takes about 11.3 ms with as many pixels when nothing is shared, against 19.4 for the test scene here. The scenes and runs differ, so this is rough.

The search was trimmed in two rounds:

1. Matching small patches at the finest level was about half of its work. That level now tries fewer moves, sharpens once instead of three times and passes over flat places. The 561 shifts are skipped while the last answer still fits.
2. The finest level is now always 170 pixels high. Before, it was a halving of the picture that came nearest to 300: 291 for the window above.

On a CPU renderer, which only counts the arithmetic, the first round took about a quarter off the search and the second about half of what was left. The second has not been timed on a real GPU.

| | Before trimming | First round | Second round |
|---|---|---|---|
| Motion error, 15 scene clips, typical / worst tenth | 0.46 / 1.78 px | 0.46 / 1.78 px | 0.44 / 1.76 px |
| Motion error, 4 FreeDoom clips, typical / worst tenth | 0.74 / 5.95 px | 0.79 / 6.27 px | 0.80 / 5.33 px |
| Turning, follows: Tabletop / Valley / Ballroom | 0.51 / 0.56 / 0.49 | 0.54 / 0.55 / 0.49 | 0.53 / 0.57 / 0.48 |
| Swinging, follows: Tabletop / Valley / Ballroom | 0.22 / 0.21 / 0.13 | 0.22 / 0.19 / 0.11 | 0.26 / 0.19 / 0.12 |

- The clips are 482 pixels high with the margin, where the finest level went from 241 to 170. How well it holds on a full-size window was not measured.
- With the renderer as of 28 December, evening, run together at 480 x 270, where the finest level went from 289 to 170: turning, follows went from 0.58 to 0.56 in Valley and from 0.51 to 0.49 in Ballroom; swinging, from 0.19 to 0.20 and from 0.09 to 0.11. The motion error in Ballroom rose from 0.38 to 0.44 px.
- A lower level still is worse: at 145 the FreeDoom errors are 0.90 / 6.77, and at 120 they are 1.09 / 10.89.
- Tried and dropped: making the same cuts one level coarser too. The worst tenth on plain places got about 17% worse.

## Frame time

27 December 2026, from the lab page's speed test. The laptop is a 15-inch MacBook Air (M5) at 1718 x 1222. The desktop has an RTX 4080 and ran at 1914 x 1097, the same number of pixels. "After" is with brush size by detail, above. The split by pass is from the "after" run.

| Whole frame, ms (frames a second) | M5 before | M5 after | RTX 4080 before | RTX 4080 after |
|---|---|---|---|---|
| Tabletop, Dabs | 11.8 (84) | 11.0 (91) | 2.5 (408) | 2.3 (442) |
| Valley, Dabs | 11.5 (87) | 10.8 (92) | 2.7 (376) | 2.5 (396) |
| Ballroom, Dabs | 12.5 (80) | 11.9 (84) | 2.6 (390) | 2.5 (406) |
| Ballroom, Swirl | 21.1 (47) | 19.4 (52) | 4.4 (229) | 3.9 (260) |
| Ballroom, Dabs, brush size 0.6 | 19.0 (53) | 17.2 (58) | 4.1 (243) | 3.2 (309) |
| Ballroom, not painted | 1.9 (526) | 1.9 (530) | 0.5 (1905) | 0.5 (1905) |
| Ballroom, Dabs, no smoothing | 11.4 (88) | 11.3 (89) | 2.5 (404) | 2.3 (435) |
| Ballroom, Dabs, half coverage | 8.6 (116) | 8.0 (125) | 1.9 (537) | 1.7 (580) |
| Ballroom, Dabs, half the pixels | 8.8 (114) | 8.3 (120) | 2.0 (513) | 1.8 (563) |

| RTX 4080 by pass, GPU ms | Scene | Surfaces | Flow | Update strokes | Draw strokes | Finish |
|---|---|---|---|---|---|---|
| Tabletop, Dabs | 0.37 | 0.25 | 0.12 | 0.10 | 1.30 | 0.02 |
| Valley, Dabs | 0.40 | 0.35 | 0.11 | 0.13 | 1.43 | 0.02 |
| Ballroom, Dabs | 0.35 | 0.26 | 0.12 | 0.12 | 1.43 | 0.02 |
| Ballroom, Swirl | 0.36 | 0.25 | 0.11 | 0.18 | 2.83 | 0.02 |
| Portrait, Dabs | 0.26 | 0.11 | 0.10 | 0.10 | 1.18 | 0.02 |
| Knight, Dabs | 0.27 | 0.17 | 0.09 | 0.09 | 1.24 | 0.02 |
| Flowers, Dabs | 0.46 | 0.16 | 0.11 | 0.10 | 1.23 | 0.02 |
| Chess, Dabs | 0.67 | 0.21 | 0.10 | 0.13 | 1.49 | 0.02 |
| Tokyo, Dabs | 0.40 | 0.32 | 0.09 | 0.12 | 1.43 | 0.02 |
| Lantern, Dabs | 0.29 | 0.09 | 0.10 | 0.12 | 1.16 | 0.02 |

- Drawing strokes is more than half of a Dabs frame and about three quarters of a Swirl frame. Nothing else is worth optimising first.
- Updating strokes takes about 0.1 ms, so moving that to compute shaders would not make frames noticeably faster.
- Brush size by detail made the desktop faster too: 4-8% in Dabs, 12% in Swirl and 21% with small brushes.
- The laptop took four to five and a half times as long as the desktop, so it sets the limit. Swirl (51-52 fps) and small brushes (57-58) still miss 60 fps (16.7 ms) there.
- Halving the pixels saves less than a third on both, so a good part of the cost is per stroke, not per pixel.

## Ready-made models

27 December 2026, `tools/capture.mjs`, Dabs, 480 x 270, brush size 1, scene and camera moving. The models are in `public/models`, with nothing tuned in the painter for them. Frame times are at the sizes given above.

| Model, what it tests | Bare canvas | Strokes | Layers | Slide | M5, ms (fps) | RTX 4080, ms (fps) |
|---|---|---|---|---|---|---|
| Portrait: a scanned face, one strong side light | 0.2% | 69,000 | 17.2 | 0.00 | 9.0 (111) | 1.8 (541) |
| Knight: a cartoon face, walking | 0.5% | 78,000 | 16.6 | 0.00 | 9.6 (104) | 2.1 (479) |
| Flowers: thin stems, cut-out leaves, glass, light from behind | 0.1% | 85,000 | 17.0 | 0.00 | 10.8 (92) | 2.1 (471) |
| Chess: many small shiny shapes, low sun | 0.0% | 100,000 | 18.6 | 0.00 | 14.5 (69) | 2.7 (369) |
| Tokyo: dense street, lettering, wires | 0.1% | 95,000 | 17.2 | 0.03 | 12.9 (78) | 2.5 (394) |
| Lantern: night, one lamp | 0.2% | 65,000 | 16.4 | 0.02 | 8.5 (118) | 1.8 (548) |

- All six pass 60 fps in Dabs on both machines. Chess is the slowest. On the desktop its extra time is mostly in drawing the ordinary scene (0.67 ms, against 0.35 for Ballroom), not in painting. Its glass pawns are a likely cause, because three.js draws the solid objects a second time for see-through materials.
- Holds up: the face stays recognisable, with eyelids, nose, lips and the shadow edge intact. The knight's eyes, the chess pieces and the night scene read clearly too. The scanned face has closed eyes, so a realistic open eye is still untested.
- Breaks: wires turn into dashes, small lettering is lost, and stems behind glass break up, because glass is painted as a solid surface with the picture on it.
- Breaks in motion: the walking knight's legs and sword get ragged, and a rim of bare toned canvas shows where something has just moved away from the background.

## More varied strokes

27 December 2026, Dabs, 480 x 270, same tool and settings as above. "Before" uses four near-identical round-ended shapes, with widths within a quarter of each other in one layer. "After" is `variety` at 0.5, the default: some strokes are flat, dry-dragged or smeared thick, and sizes spread further. Lights get more of the thick paint, darks more of the dragged.

| Scene | Bare canvas, before / after | Layers, before / after | Slide, before / after | Usual slip, before / after |
|---|---|---|---|---|
| Tabletop | 0.2 / 0.3% | 18.2 / 17.4 | 0.00 / 0.00 | not measured |
| Valley | 0.2 / 0.2% | 19.1 / 18.4 | 0.00 / 0.00 | 2.5 / 2.5° |
| Ballroom | 0.4 / 0.5% | 18.0 / 17.3 | 0.01 / 0.01 | 1.8 / 1.8° |
| Valley, from the finished picture alone | 0.2 / 0.1% | 19.1 / 18.3 | 0.00 / 0.02 | 1.8 / 1.8° |

- The gain is moderate and clearest on broad plain surfaces, which look less like an even weave.
- Without holding back where there is detail, a first version at full strength made the scanned face chunkier and the checked floor messier. Square-ended flat strokes read as stamps, so theirs are now rounder and more ragged.
- A stroke keeps its shape and size for life, so nothing pops from one to another.
- Bigger strokes must not reach further off their surface than ordinary ones. When they did, pale flecks of the cloth landed on the table.
- The stroke count is the same.
- Frame time, first version, M5 laptop, one run each: painted frames took 3-4% longer on average than on `main` (-3% to +8%; Ballroom 12.9 against 12.3 ms, Chess 15.5 against 14.8). In the same run Ballroom took 12.8 ms with `variety` at 0, so the setting itself costs almost nothing. Afterwards, finding a stroke's place on the brush texture moved from every pixel to every stroke, and the colour-edge check for finished pictures is left out when painting scenes. The picture is identical, pixel for pixel. Run again back to back with `main`, frames then took the same time (1% less on average, -3% to +5%; Ballroom 12.5 against 12.4 ms, Swirl 19.6 against 20.1, Chess 15.1 against 14.9).

## Skipping buried paint

27 December 2026, Ballroom, 480 x 270, scene and camera moving. "Shaded" is how many times the stroke shader runs for each pixel, on average, including where a stroke turns out to be clear. A first pass finds the topmost solid paint in each pixel, and everything below it is skipped.

| | Shaded before | After, two brushes hide paint (the default) | After, three |
|---|---|---|---|
| Swirl | 58.9 | 21.0 | 10.8 |
| Dabs, brush size 0.6 | 23.2 | 11.6 | 7.9 |

- "After" adds up both passes. The first pass is estimated from what is left above the solid paint, and assumes that the GPU rejects hidden pixels early even though the shader can discard.
- The price is that strokes in the first pass are worked out twice. To pay for that, short strokes bend in fewer pieces: medium ones in Dabs in 4 instead of 8, finest ones in 2 instead of 4, and fine ones in 2 with small brushes.
- Turning the skipping on or off changes the picture by less than 0.01 levels of 255 on average, and no pixel by more than 9. Against the version before, Swirl is the same but for 0.04% of pixels, and Dabs at 0.6 but for 0.6% (more than 8 levels), which comes from the fewer pieces.
- Bare canvas, layers, stroke counts, slide and slip are the same as before. `follows` is within 0.01.

Frame time on the M5 laptop at 1718 x 1222, back to back, one run each. The new version ran with three brushes hiding paint, except where noted.

| Whole frame, ms (frames a second) | Before | After |
|---|---|---|
| Tabletop, Dabs | 11.5 (87) | 9.0 (112) |
| Valley, Dabs | 11.5 (87) | 8.8 (114) |
| Ballroom, Dabs | 12.5 (80) | 9.8 (103) |
| Ballroom, Swirl, three brushes | 19.5 (51) | 12.1 (82) |
| Ballroom, Swirl, two brushes | | 12.4 (81) |
| Ballroom, Swirl, no skipping | | 18.2 (55) |
| Ballroom, Dabs, size 0.6, three brushes | 18.6 (54) | 15.2 (66) |
| Ballroom, Dabs, size 0.6, two brushes | | 13.5 (74) |
| Ballroom, Dabs, size 0.6, no skipping | | 14.8 (68) |
| Portrait | 9.1 (109) | 7.3 (136) |
| Knight | 10.4 (96) | 8.2 (122) |
| Flowers | 11.3 (88) | 9.1 (110) |
| Chess | 15.4 (65) | 12.0 (83) |
| Tokyo | 14.0 (72) | 10.8 (93) |
| Lantern | 8.6 (116) | 7.0 (143) |

- Two brushes became the default after this run: 1.7 ms faster with small brushes and 0.3 ms slower in Swirl. Dabs at size 1 has not been timed with two, nor anything on the RTX 4080.
- Skipping saves a third of a Swirl frame but only about a tenth with small brushes. There, most of the gain came from fewer pieces and less data per pixel.
- Fewer shaded pixels is not the whole story: a third brush shades fewer still, but working out its many strokes twice costs more than that saves when they are small.

## Painting styles

27 December 2026, 480 x 270, `tools/capture.mjs`. Four looks built from the same strokes. Nothing is tuned for a scene.

| Style | What it does |
|---|---|
| Sunlit | Short touches that differ in hue but not lightness, violet darks, no black |
| Blocks | Large flat strokes, about five values, red canvas showing through |
| Contour | Dark blue outlines around flat, strong colour, long curving strokes |
| Lamplit | Earth colours, thick lights over thin darks, edges lost where both sides are dark |

| Style, scene | Bare canvas | Strokes | Layers | Follows | Slide | Usual slip |
|---|---|---|---|---|---|---|
| Dabs, Ballroom | 0.5% | 99,000 | 17.3 | 0.48 | 0.02 | 1.8° |
| Sunlit, Ballroom | 0.7% | 92,000 | 11.9 | 0.49 | 0.01 | 1.9° |
| Sunlit, Valley | 0.4% | 97,000 | 12.9 | 0.54 | 0.00 | 2.6° |
| Blocks, Ballroom | 0.5% | 25,000 | 11.7 | 0.55 | 0.00 | 1.9° |
| Blocks, Valley | 0.5% | 27,000 | 12.4 | 0.59 | 0.00 | 2.3° |
| Contour, Ballroom | 0.0% | 82,000 | 33.4 | 0.42 | 0.01 | 1.9° |
| Contour, Valley | 0.0% | 87,000 | 34.6 | 0.50 | 0.00 | 2.3° |
| Lamplit, Ballroom | 0.1% | 66,000 | 22.9 | 0.59 | 0.11 | 1.8° |
| Lamplit, Valley | 0.1% | 70,000 | 24.8 | 0.60 | 0.01 | 2.4° |

- Adding them left Dabs and Swirl identical, pixel for pixel.
- Broken colour at full strength reads as confetti and hides the form. A bit under half is enough.
- Stepped values need little randomness between strokes. With more, dark areas turned into a chequer of black and grey.
- Outlines swallowed flower stems and petals until they were made finer on small shapes and left off where both sides fall away.
- Lamplit's higher slide score is probably the canvas texture under its thin darks, which is fixed to the screen. This was not isolated.
- The bare rim behind fast figures shows more where the canvas colour is strong, as in Blocks.
- They also work from a finished picture alone, with coverage as good. Contour then gets fewer and thinner lines, only where the colour changes strongly.
- All four pass 60 fps on the M5 laptop. Ballroom at 1718 x 1222, one run, with the fix below: Blocks 7.3 ms (137 fps), Sunlit 9.5 (105), Dabs 10.0 (100), Lamplit 10.6 (95), Contour 11.9 (84), Swirl 13.3 (75). Not timed on the RTX 4080.

## Filling what a moving shape uncovers

28 December 2026, Ballroom, 640 x 360, camera still, 30 steps a second. Share of bare canvas where the object seen changed within the last 0.2 s.

| | Before | After |
|---|---|---|
| Dabs | 2.3% | 0.7% |
| Blocks | 2.6% | 0.9% |
| Contour | 0.5% | 0.2% |

- The rim behind a moving figure came from counting strokes by screen cell: the figure's own strokes fill the cell, so the strip beside it looked full. Empty slots now also try 12 random places for canvas left bare in the last frame, and those strokes start half laid.
- Layers, stroke counts, slide, follows and slip did not change (Dabs in Ballroom and Valley, Blocks and Contour in Ballroom).
- Outlines on moving figures are fuller, because strokes now take the ink colour about three times faster and lines on small shapes are slightly thicker. They still break in places.
- Frame time on the M5 laptop, one run, against the run in "Skipping buried paint" about an hour and a half earlier: Dabs at size 1 took 2% longer in the three scenes (Ballroom 10.0 against 9.8 ms), Swirl 7% (13.3 against 12.4) and Dabs at size 0.6 11% (15.0 against 13.5). The runs were not back to back, so how much of this is the change is not known. A likely cause with small brushes is the extra places that each empty slot tries. Everything still passes 60 fps.

## Outlines that hold in motion

28 December 2026, Contour, 800 x 450, camera still, 30 steps a second. Share of the true outline, 3 pixels wide, that carries ink.

| | Before | After |
|---|---|---|
| Dancers | 59% | 78% |
| Walking knight | 66% | 96% |
| Still things in Ballroom | 81% | 94% |

- Most gaps came from other fine strokes landing on top of the ink. Outline strokes are now painted last.
- The rest were at edges where a turning shape brings new surface into view. Empty fine slots now also look for outline that has no ink yet.
- Dark figures score lower because ink is not added where the paint is already about as dark. Those gaps hardly show.
- With nothing on top, lines came out too thick and filled the dancers' arms. They are now about two thirds as wide.
- Ink that loses its surface now goes at once. When it faded like other paint, the knight's swinging sword left dark specks on the sky.
- Lines are left off hairline cracks, such as the gaps between floor tiles, and where a shape is only a few strokes thick. The tiny daisies in Tabletop still fill mostly with ink.
- Layers, stroke counts, slide, follows and slip did not change. Dabs and Blocks are identical, pixel for pixel.
- Frame time on the M5 laptop, Ballroom at 1718 x 1222, one run each: Contour went from 11.9 ms (84 fps) to 12.9 (78), about 8%, because it works out its fine strokes twice and searches more. The other styles in Ballroom stayed within about 1%. Not timed on the RTX 4080.

## Harder scenes

28 December 2026. Four new scenes, in all eight styles: Garden (grass, cut-out leaves, a wire fence, a bicycle), Glass, Campfire (smoke, flames, sparks, stars) and Studio (hard sun and light beams in a patterned room). What broke, and what changed:

- **See-through things hid what was behind them**, because every mesh counted as solid. A fish in a bowl vanished, and smoke cards wiped out the tripod they drifted past. Paint now goes on the first surface that is at least half solid. Flames and light beams, which only add, never carry paint. This also cleared up the flower stems in Flowers.
- **Glass then lost its shape**, as strokes ran across its rim. The surface pass now leaves a trace of its form, and strokes stop there. Contour's lines on glass are clean. In the other styles clear, colorless glass is still faint, because the picture itself barely shows it.
- **Lines and dots broke up.** They now ask for the finest brush, get strokes placed exactly on them, and are not covered by their neighbors.
- **Contour drew through smoke and around light beams.** Edges that the picture hardly shows now get no line. Where smoke is thin, a few lines still show.

Share of thin lines and dots that the painting shows, Dabs, 640 x 360. A pixel counts as thin when the picture differs from it on both sides, and as shown when the paint is at least 30% of the way from its surroundings to its color. Grass counts as thin too, which hides part of the gain in Garden.

| | Before | After |
|---|---|---|
| Garden | 80% | 86% |
| Campfire | 86% | 90% |
| Studio | 75% | 90% |

Same tool and settings as above, 480 x 270, Dabs unless noted.

| Scene | Bare canvas, before / after | Strokes, before / after | Layers, before / after | Follows, before / after |
|---|---|---|---|---|
| Garden | 1.1 / 1.1% | 95,000 / 95,000 | 13.2 / 13.3 | 0.43 / 0.45 |
| Glass | 0.1 / 0.1% | 84,000 / 91,000 | 16.7 / 16.5 | 0.56 / 0.53 |
| Glass, Blocks | 0.2 / 0.3% | 20,000 / 23,000 | 11.0 / 10.8 | 0.55 / 0.54 |
| Campfire | 0.2 / 0.1% | 96,000 / 98,000 | 17.2 / 17.2 | 0.52 / 0.52 |
| Studio | 0.1 / 0.0% | 103,000 / 105,000 | 18.7 / 18.8 | 0.55 / 0.54 |
| Flowers | 0.2 / 0.1% | 85,000 / 87,000 | 16.3 / 16.0 | 0.56 / 0.56 |
| Tabletop | 0.4 / 0.4% | 92,000 / 95,000 | 17.4 / 17.4 | 0.55 / 0.55 |
| Valley | 0.2 / 0.2% | 105,000 / 105,000 | 18.3 / 18.3 | 0.53 / 0.54 |
| Ballroom | 0.4 / 0.4% | 99,000 / 100,000 | 17.3 / 17.3 | 0.49 / 0.50 |

- Still weak: spokes on a turning wheel stay patchy, and long grass in Contour turns mostly to ink. Blocks and Lamplit lose dark patterns, such as shaded bricks, by design: they simplify darks.
- Slide stays at 0.00-0.02 everywhere, and slip in Valley and Ballroom is unchanged. In Ballroom, Contour lays the same amount of ink.
- From a finished picture alone, Garden's fence also comes out fuller. This was only looked at, not measured.
- Things drawn as sprites or points had no surface of their own here. Most now do; see "Unfamiliar scenes".
- The extra work is a search for thin things (up to 12 more picture reads for each pixel of the half-size flow pass), more reads for each empty finest slot, and one more read for each pixel of the finest strokes. Scenes with glass also draw those meshes again. Which of these costs the most has not been measured.

Frame time on the M5 laptop at 1718 x 1222, one run. "Before" comes from the earlier runs in "Painting styles", "Filling what a moving shape uncovers" and "Outlines that hold in motion", so it is not back to back. Not timed on the RTX 4080.

| Ballroom, ms (frames a second) | Before | After |
|---|---|---|
| Dabs | 10.0 (100) | 10.9 (91) |
| Swirl | 13.3 (75) | 14.7 (68) |
| Sunlit | 9.5 (105) | 10.5 (95) |
| Blocks | 7.3 (137) | 8.0 (125) |
| Contour | 12.9 (78) | 14.3 (70) |
| Lamplit | 10.6 (95) | 11.7 (86) |
| Dabs, size 0.6 | 15.0 (67) | 15.9 (63) |

- That is about 1 ms, or 6-11%, in every case. The unpainted scene still takes 1.9 ms.
- New scenes in Dabs: Garden 13.0 ms (77 fps), Glass 11.9 (84), Campfire 10.9 (92), Studio 10.2 (98). The slowest ready-made model is Chess, 13.0 (77).
- Everything timed passes 60 fps. Dabs at size 0.6 has the least to spare.

## Cheaper small brushes

28 December 2026. Dabs at size 0.6 keeps about 230,000 strokes, and took 15.9 ms on the M5 laptop against 10.9 at size 1. The changes aim at the cost per stroke:

- **Less data per corner.** A stroke handed 23 numbers to its pixels for each of its corners, and the last to be added were followed by a slower frame in every style. Colors, sizes and places are now packed into 12, and 10 in the pass that finds solid paint. Laptop GPUs write these to memory and read them back, so this was expected to matter most there.
- **Fewer corners.** Strokes shorter than 12 px (in 800ths of the height) are now one straight piece: the fine and finest brushes at size 0.6, and the finest at size 1. With small brushes that is about 16% fewer corners.
- **No repeated lookups where nothing moves.** A stroke looked up its surface four times a step to follow motion. It now stops as soon as the answer settles, which is at once on still things.

Tried and dropped: following the flow in two steps instead of four on short strokes. It visibly moved strokes in 1-3% of pixels at low resolution, for a small saving.

| Dabs, size 0.6, 480 x 270 | Bare canvas, before / after | Strokes, before / after | Layers, before / after | Follows, before / after | Slide, before / after | Usual slip, before / after |
|---|---|---|---|---|---|---|
| Ballroom | 0.8 / 0.8% | 234,000 / 234,000 | 16.8 / 16.8 | 0.46 / 0.46 | 0.01 / 0.01 | 1.9 / 1.9° |
| Campfire | 0.3 / 0.3% | 229,000 / 229,000 | 17.1 / 17.1 | 0.46 / 0.47 | 0.00 / 0.00 | not measured |

- 0.4% of the pixels in Portrait at size 0.6 differ visibly (more than 8 levels of 255), nearly all from the straight strokes. Side by side, the face looks the same.

Frame time on the M5 laptop at 1718 x 1222, back to back, one run each. Ballroom and Dabs unless noted.

| Whole frame, ms (frames a second) | Before | After |
|---|---|---|
| Size 0.6 | 16.2 (62) | 14.0 (72) |
| Size 0.6, buried paint drawn too | 18.0 (55) | 15.6 (64) |
| Size 0.6, half the pixels | not measured | 10.6 (94) |
| Size 1 | 11.0 (91) | 10.2 (98) |
| Swirl | 14.8 (68) | 13.5 (74) |
| Sunlit | 11.2 (89) | 9.6 (104) |
| Blocks | 8.0 (125) | 7.7 (130) |
| Contour | 14.6 (69) | 13.5 (74) |
| Lamplit | 11.8 (84) | 10.9 (92) |
| Tabletop | 10.2 (98) | 9.5 (105) |
| Valley | 10.4 (96) | 9.1 (110) |
| Garden | 12.1 (83) | 10.7 (93) |
| Glass | 12.2 (82) | 10.9 (92) |
| Campfire | 10.7 (93) | 9.9 (101) |
| Studio | 10.3 (97) | 9.7 (104) |
| Portrait | 8.6 (116) | 8.1 (123) |
| Knight | 9.5 (105) | 8.9 (113) |
| Flowers | 10.3 (97) | 9.5 (106) |
| Chess | 13.3 (75) | 12.1 (83) |
| Tokyo | 11.9 (84) | 11.0 (91) |
| Lantern | 8.1 (123) | 7.6 (131) |

- Small brushes take 14% less time, and every scene and style at its usual size 4-14% less, 8% on average. How much each of the three changes gives was not measured. Not timed on the RTX 4080.
- Halving the pixels takes 3.4 ms off a frame with small brushes. If that scales evenly, about half of the frame is per pixel, 1.9 ms is the scene itself, and the other third is mostly per stroke.

## Spokes, clear glass and grass

28 December 2026. The three weak spots left by "Harder scenes".

- **Spokes on a turning wheel.** A spoke is about a pixel wide. The picture smooths it, but the surface data has it in some pixels and not in others, so strokes on it lost their surface and were cut off. Over grass they also took the grass's direction. A stroke laid on a line now takes its direction from the line itself, stays straight, turns only with its surface, looks one pixel around when it loses it, and is held in place by color instead of by surface. It is also longer.
- **Clear glass.** Strokes just inside its rim are now painted lighter than what is behind, or darker where that is light. The less the rim shows in the picture, the stronger this is. It is an addition: the picture itself hardly shows these edges. Contour keeps its drawn lines instead.
- **Grass in Contour.** Each blade got a line on both sides, which filled it. The old check for thin shapes looked for a big drop in distance further in, and missed blades with others close behind. Now any drop further in that a flat or rounded surface would not have means no line.

Garden and Glass, 800 x 450. "Shown" is the share of spoke pixels where the paint is at least 30% of the way from what is behind the spoke to its color, over three moments as the wheels turn.

| | Before | After |
|---|---|---|
| Spokes shown, Dabs | 47% | 80% |
| Spokes shown, Contour | 39% | 76% |
| Ink in a patch of long grass, Contour, one still | 33% | 10% |
| Ink in the whole picture, Contour: Ballroom / Knight / Tabletop | 9.9 / 4.1 / 27.5% | 9.4 / 3.9 / 26.9% |

Same tool as above, 480 x 270, Dabs, scene and camera moving.

| Scene | Bare canvas, before / after | Layers, before / after | Follows, before / after | Slide, before / after | Usual slip, before / after |
|---|---|---|---|---|---|
| Ballroom | 0.4 / 0.3% | 17.3 / 17.4 | 0.50 / 0.50 | 0.02 / 0.01 | 1.8 / 1.6° |
| Valley | 0.2 / 0.2% | 18.4 / 18.5 | 0.54 / 0.53 | 0.01 / 0.01 | 2.3 / 2.1° |
| Garden | 1.1 / 0.9% | 13.3 / 13.4 | 0.44 / 0.43 | 0.01 / 0.02 | 0.7 / 0.7° |
| Glass | 0.1 / 0.1% | 16.5 / 16.5 | 0.52 / 0.52 | 0.02 / 0.02 | 2.8 / 3.1° |

- A first version of the grass check compared distances without allowing for slope. It removed the horizon line behind the knight, where the ground is seen at a flat angle.
- The daisies in Tabletop now show some of their yellow in Contour, for the same reason as the grass.
- Glass was looked at in all styles but Contour. Its rims are weakest in Blocks, whose strokes are large, and over the checked cloth.
- A bare picture has no glass or distances to read, so only the spokes part applies there.
- The added work is mostly for strokes on thin lines, for strokes on glass, and one more surface read for each possible outline.

Frame time on the M5 laptop at 1718 x 1222, one run. "Before" is the run in "Cheaper small brushes", so it is not back to back. Ballroom and Dabs unless noted. Not timed on the RTX 4080.

| Whole frame, ms (frames a second) | Before | After |
|---|---|---|
| Size 0.6 | 14.0 (72) | 14.4 (70) |
| Size 1 | 10.2 (98) | 10.4 (96) |
| Swirl | 13.5 (74) | 13.9 (72) |
| Sunlit | 9.6 (104) | 10.0 (100) |
| Blocks | 7.7 (130) | 7.9 (126) |
| Contour | 13.5 (74) | 13.6 (73) |
| Lamplit | 10.9 (92) | 11.3 (89) |
| Tabletop | 9.5 (105) | 9.6 (104) |
| Valley | 9.1 (110) | 9.6 (104) |
| Garden | 10.7 (93) | 11.1 (90) |
| Glass | 10.9 (92) | 11.3 (88) |
| Campfire | 9.9 (101) | 9.9 (101) |
| Studio | 9.7 (104) | 9.9 (101) |
| Portrait | 8.1 (123) | 8.2 (122) |
| Knight | 8.9 (113) | 9.0 (112) |
| Flowers | 9.5 (106) | 9.8 (102) |
| Chess | 12.1 (83) | 12.3 (81) |
| Tokyo | 11.0 (91) | 11.2 (89) |
| Lantern | 7.6 (131) | 7.7 (130) |

- Frames took 2% longer on average, and at most 5% (Valley). With runs at different times, part of that may be chance. Everything timed at its usual settings passes 60 fps.

## Quality that follows the device

28 December 2026. Five levels, and an automatic setting that moves between them to stay near 60 fps. Full quality (level 5) is identical to the version before, pixel for pixel (Dabs in Ballroom, Contour in Glass, Lamplit in Garden at size 0.6).

| Level | Pixels painted | Brush | Coverage | Edge smoothing |
|---|---|---|---|---|
| 5 | 100% | x 1 | x 1 | 4x |
| 4 | 70% | x 1 | x 1 | 4x |
| 3 | 50% | x 1.15 | x 1 | 4x |
| 2 | 35% | x 1.3 | x 0.95 | 4x |
| 1 | 25% | x 1.5 | x 0.9 | 2x |

- **Resolution goes first**, because paint hides it best. Paint relief and canvas texture are still worked out at full size, so the picture keeps its grain.
- **Fewer strokes come next.** Part of the cost is per stroke, so resolution alone cannot halve a frame.
- **The strokes stay when the level changes.** They live in the world, so a new resolution leaves them where they are. Size and number ease over 1 s. Surplus strokes dry off first, and only then does the pool shrink, because empty slots cost time too.
- **Seen from the page, only frame spacing is known.** It works in every browser, but on a 60 Hz display it cannot show time to spare. So a better level is tried after 4 s of smooth frames, and each failed try doubles that wait, up to 4 minutes.
- **If the lowest level is no faster, painting is not to blame** (a battery saver at 30 fps, a 50 Hz display, a scene that is slow by itself), and the better picture comes back.

Ballroom and Valley in Dabs, 480 x 270, `tools/capture.mjs`, scene and camera moving.

| Scene | Bare canvas, level 5 / 1 | Strokes, level 5 / 1 | Layers, level 5 / 1 | Follows, level 5 / 1 | Slide, level 5 / 1 | Usual slip, level 5 / 1 |
|---|---|---|---|---|---|---|
| Ballroom | 0.3 / 0.4% | 100,000 / 43,000 | 17.4 / 16.7 | 0.50 / 0.47 | 0.01 / 0.01 | 1.6 / 1.8° |
| Valley | 0.2 / 0.2% | 105,000 / 45,000 | 18.5 / 17.3 | 0.53 / 0.39 | 0.01 / 0.00 | 2.1 / 1.0° |

- Changing level with everything still, at 480 x 270, left no canvas bare (0.0%). The first frame after a change differs by 4.5-4.8 levels of 255 on average, mostly in sharpness, and later ones by 2 or less.
- What the lowest level loses: outlines of objects get jagged, a wire fence in Garden mostly disappears, and the rim behind fast figures is wider. Faces hold up.
- `tools/quality.mjs` runs the automatic setting against made-up devices, with costs guessed from the M5 timings above: 17% less time at level 4, 36% at 3, 51% at 2 and 62% at 1. The timings below bear the guess out, within 3 points.
- In those made-up runs it settles within 2-10 s in most cases. Where a device sits between two levels, it tries the better one about six times in five minutes, for 1-3 s each.

Frame time on the M5 laptop, Ballroom in Dabs at 1718 x 1222, one run, with all of the overnight work of 28 December merged. "Less time" is against the average of the two runs at full quality, 11.3 ms.

| Level | ms (frames a second) | Less time |
|---|---|---|
| 5, at the start and end of the run | 11.0 (91), 11.5 (87) | |
| 4 | 9.5 (105) | 16% |
| 3 | 7.0 (142) | 38% |
| 2 | 5.3 (190) | 53% |
| 1 | 3.9 (257) | 65% |

- On a Pixel 10a the live site feels good and stays at level 5 of 5 (Taylor, 28 December). Its frame times have not been measured.
- In the same run, Dabs at size 0.6 took 17.2 ms (58 fps), just short of 60. Auto only steps in below about 52 fps, so it leaves that alone.

## In other projects

28 December 2026. `Painterly` puts the painter in any three.js project with one call. Checked by `tools/package-check.mjs` with three.js 0.180, 0.184 and 0.188, installed outside this repository:

- **Colors.** With canvas, relief and grading off, the painting's average color is within 2 levels of 255 of what `renderer.render` gives, with AgX tone mapping and exposure 1.3.
- **Nothing left behind.** After `dispose`, the GPU holds as many textures, buffers and programs as before, also with a skinned mesh, glass and changes of size and quality.
- **Nothing changed.** The renderer, camera and scene have the same state after a frame, also with a render target and an override material.
- **A lost WebGL context** comes back with the same average color (within 1 level).
- The lab page paints the same as before, pixel for pixel (Dabs in Tabletop, Contour in Ballroom, Swirl in Glass).
- Frame time was not measured. Per frame it adds only a few comparisons, and one small read from the GPU on the first frame.

## Unfamiliar scenes

28 December 2026. three.js r180's own example pages, painted untouched with default settings by `tools/examples.mjs` (Dabs, 480 x 270). What broke, and what changed. All of it is in the renderer, with nothing tuned for a page:

- **A reversed depth buffer hid nearly every stroke**, and a logarithmic one most of them. Strokes now compare depth the way the scene does.
- **Skies drawn as big balls or boxes stayed bare.** They sat near the camera's far limit, where the painter took them for neither sky nor surface. A backdrop around the camera now counts as sky.
- **Many colors came out too bright.** three.js leaves colors linear when it draws into a texture, but some shaders write display colors themselves. The scene is now drawn exactly as it would be on the canvas.
- **Shapes moved by a scene's own shader** were painted where the shader had not put them. The surface pass now borrows the material's finished shader, without its lighting. If the result does not compile, it uses the plain one, as before.
- **Stencil cut-outs, clipping planes and polygon offset** were ignored, so hidden shapes got painted. They now apply.
- **Instances, batches, shape keys and vertices changed by the page** now carry their strokes as they move.
- **Solid sprites, and points at least 3 pixels wide,** now have a surface.
- **Orthographic cameras and transparent canvases** now work. Neither did before.

66 pages were run with the new version, and 65 were painted. 61 could be compared with the version before. "Color" is how far the painting is from the unpainted page, averaged over 16 x 16 pixels, in levels of 255. "Stay" is the share of strokes that live on for 1/6 s.

| | Before | After |
|---|---|---|
| Bare canvas, average | 3.2% | 0.25% |
| Color, average | 9.9 | 4.6 |
| Pages with color more than 12 off | 18 | 1 |
| Stay, average | 93.6% | 93.4% |

| Page | Bare canvas, before / after | Color, before / after |
|---|---|---|
| shadowmap (reversed depth) | 90.8 / 0.2% | 16.8 / 4.9 |
| camera_logarithmicdepthbuffer | 76 / 0.2% | 24.8 / 4.3 |
| lights_hemisphere (sky ball) | 19 / 0.1% | 15.7 / 4.4 |
| clipping_stencil | 0 / 0% | 75.6 / 4.3 |
| buffergeometry_instancing | 0 / 11.1% | 54.8 / 6.5 |

The lab scenes did not change beyond chance. `tools/capture.mjs`, Dabs, 640 x 360, both versions run together:

| Scene | Bare canvas, before / after | Layers, before / after | Follows, before / after | Usual slip, before / after |
|---|---|---|---|---|
| Ballroom | 0.3 / 0.3% | 16.4 / 16.4 | 0.51 / 0.51 | 1.7 / 1.8° |
| Garden | 0.6 / 0.6% | 13.0 / 12.9 | 0.43 / 0.42 | 0.5 / 0.5° |

What stays unfixed:

- (Improved since, like the next one: see "Swarms and flocks".) **Thousands of tiny shapes spun by a shader** (buffergeometry_instancing) went from no bare canvas to 11%. The colors are far closer, but strokes cannot follow a motion that three.js does not know.
- **Large birds flown by a shader** (gpgpu_birds_gltf) leave a patch of bare canvas behind them, 1.0% of the picture against none. Before, that place was covered by smeared paint.
- **Strokes on sprites are replaced more often** (stay went from 96 to 87%), because they now ride the sprites instead of the background.
- **Pages that draw in several steps**, such as with effects or outlines, were not painted properly. They now are; see "Pages that draw in several steps".
- **Lines and wireframes** have no surface. They are painted on what is behind them.
- **Not tried:** WebGPU scenes, Firefox and Safari (borrowing depends on reading shaders back from the browser), scenes with thousands of separate meshes, and pages whose files come from hosts this machine could not reach.
- **Frame time has not been measured.** Scenes with ordinary materials do slightly more work on the processor for each object. Borrowed shaders and transparent canvases add work on the GPU.

`tools/package-check.mjs` passes with three.js 0.180 and 0.188, now also with an orthographic camera, a transparent canvas and custom shaders. Colors there match the unpainted scene within 1 level. 0.184 was not run again.

## Unfamiliar scenes and shared windows together

28 December 2026. Found when "Unfamiliar scenes" and "Steadier paint from a finished picture" were first run together. One of the new rules for scenes keeps a stroke in place when the surface under it has moved in a way that three.js does not know. A finished picture is a flat sheet, where every place counts as right, so strokes that should have gone stuck to the screen. Canvas showed through in patches on plain walls and ceilings. The rule now applies to 3D scenes only.

FreeDoom, walking, 30 pictures from the screen alone, Dabs, 640 x 360. "Color" is how far the painting is from the picture, in levels of 255, and "far off" is the share of the picture more than 30 levels away. Both are measured at 160 x 90.

| | Color | Far off |
|---|---|---|
| Steadier paint alone | 6.19 | 0.45% |
| Unfamiliar scenes alone | 6.32 | 0.60% |
| Both, before the fix | 6.39 | 0.54% |
| Both, after the fix | 6.19 | 0.45% |

- After the fix the numbers equal those of steadier paint alone, frame by frame. 3D scenes are identical with and without it, pixel for pixel (Dabs in Ballroom, Contour in Garden).
- The lowest quality level does as well on the same footage: 6.24 and 0.49%. Changing level every 8 pictures gives 6.28 and 0.47%.

## Pages that draw in several steps

28 December 2026. Glow, blur by distance, outlines and the like come from drawing the scene into a texture and filtering that. `Painterly.render` replaces one `render` call, so it had two bad choices: paint the scene and lose the effects, or not paint at all.

`Painterly.paint(() => composer.render())` lets the page draw as usual, finds out on the way which of its steps was the scene, and paints the finished picture with that scene's surfaces. Nothing about the page has to be given. "How the renderer works" says how the scene is found.

39 of three.js r180's example pages, untouched, with `tools/examples.mjs` (Dabs, 480 x 270). Numbers are averages; "color" and "stay" are as in "Unfamiliar scenes".

| Painted from | Pages | Bare canvas | Color | Stay |
|---|---|---|---|---|
| The finished picture and its scene | 33 | 0.1% | 4.1 | 94% |
| The finished picture alone | 5 | 0.0% | 3.5 | 95% |
| One `render` call, as before | 1 | 0% | 4.4 | 98% |

- The 26 effect pages among them (`webgl_postprocessing*`) all work, with bloom on chosen objects only, blur by distance, outlines, ambient occlusion, reflections, pixelation and halftone dots.
- Views side by side, such as webgl_multiple_views, have no one camera and are painted from the picture alone.

Does the paint still hold to its surfaces? Ballroom and Valley with blur by distance and glow, `tools/capture.mjs --effects`, Dabs, 480 x 270:

| | Bare canvas | Layers | Follows | Slide | Usual slip / worst tenth |
|---|---|---|---|---|---|
| Ballroom, no effects | 0.4% | 17.4 | 0.50 | 0.00 | 1.6 / 8.3° |
| Ballroom, effects | 0.4% | 17.5 | 0.48 | 0.01 | 1.7 / 8.2° |
| Ballroom, effects, from the picture alone | 0.1% | 18.1 | 0.08 | 0.00 | 5.5 / 17.2° |
| Valley, no effects | 0.2% | 18.5 | 0.53 | 0.01 | 2.2 / 6.4° |
| Valley, effects | 0.3% | 18.5 | 0.54 | 0.00 | 2.6 / 7.8° |
| Valley, effects, from the picture alone | 0.1% | 18.5 | 0.20 | 0.00 | 2.0 / 7.5° |

- Yes. With effects it holds about as well as without. From the picture alone it follows far less, and on the dancers it slips three times as much.

What stays unfixed:

- **A fade between two scenes** (webgl_postprocessing_transition) follows only one of them, so colors in the other are off (12.9).
- **Pictures that move on a surface**, such as the live texture in webgl_rtt (16.8), are ahead of their paint, because strokes take a moment to change color. This is not new.
- **Several scenes at once** share one depth. If the page puts a second scene on top of a first by clearing the depth between them, paint may follow the hidden one.
- **The margin** round the picture has mirrored colors, so a stroke that enters at an edge can have a slightly wrong color at first.
- **Very small text and dots** drawn by an effect blur, as they do anywhere.
- **Frame time** on the M5 laptop, Ballroom in Dabs: 11.3 ms with effects, 2.2 ms with effects but not painted, 11.0 ms with no effects. The page's own steps cost what they did. Painting adds a copy of the canvas, but skips drawing the scene once more with smoothing.
- Not tried: real GPUs, Firefox, Safari, and effects from other libraries, such as pmndrs/postprocessing.

## Swarms and flocks

28 December 2026. Two of three.js r180's example pages were left weak by "Unfamiliar scenes": 50,000 small triangles spun by a shader (buffergeometry_instancing), and a flock of flamingos whose places are worked out on the GPU (gpgpu_birds_gltf). The reasons, and what changed:

- **The painter did not know how a shader moves things.** Now the shader runs twice, the second time with last frame's values, so it tells its own motion. On four such pages that motion was right, to within 2 pixels, for 83-98% of the pixels sampled. The rest were mostly places that had just come into view, or so it seems; this was not split up further.
- **Strokes lost shapes that move far in one frame.** A stroke reads the motion at its old place. A bird that has moved half its own width is no longer there, and the sky tells nothing. A stroke that finds nothing now looks around for its shape, and takes a find only if it was where the stroke was. On the biggest birds, 90-94% of the strokes now last from one frame to the next, against 16-26% before (480 x 270, 30 steps a second). Known motion alone gave 38-47%.
- **The sky then thinned out between the shapes**, because a stroke went as soon as its middle was covered. The picture got too bright on dark backgrounds. Sky strokes now stay while there is sky within their reach.
- **Covered paint no longer counts** when the painter decides where strokes are missing.

`tools/examples.mjs`, Dabs, untouched pages. "Color" and "stay" are as in "Unfamiliar scenes".

| Page, size | Bare canvas, before / after | Color, before / after | Stay, before / after |
|---|---|---|---|
| Triangles, 480 x 270 | 11.1 / 4.7% | 7.0 / 8.3 | 83 / 96% |
| Triangles, 800 x 450 | 11.4 / 4.3% | 9.5 / 10.0 | 83 / 96% |
| Flamingos, 480 x 270 | 0.9 / 0.2% | 4.5 / 5.1 | 83 / 87% |
| Flamingos, 800 x 450 | 1.1 / 0.2% | 8.4 / 8.9 | 80 / 85% |
| 22 other pages, average | 0.04 / 0.04% | 4.9 / 4.8 | 94 / 94% |

- The gain is plain to see on the flamingos: wings that were bare canvas are now painted. On the triangles it is slight in a still.
- Color is a little further off on both pages, because more paint now sits on the shapes and spreads slightly past them.
- A big bird that enters the view at full speed still shows bare canvas for a few frames, until strokes are laid.

The lab scenes, `tools/capture.mjs`, 480 x 270, Dabs unless noted:

| Scene | Bare canvas, before / after | Layers, before / after | Follows, before / after | Usual slip, before / after |
|---|---|---|---|---|
| Ballroom | 0.4 / 0.2% | 17.4 / 17.3 | 0.50 / 0.50 | 1.6 / 1.6° |
| Ballroom, Contour | 0.0 / 0.0% | 33.3 / 33.3 | 0.41 / 0.42 | 1.5 / 1.6° |
| Knight | 0.4 / 0.3% | 16.0 / 16.5 | 0.58 / 0.60 | 0.5 / 0.5° |
| Garden | 0.9 / 0.7% | 13.5 / 13.8 | 0.44 / 0.44 | 0.7 / 0.8° |
| Campfire | 0.1 / 0.1% | 17.2 / 17.3 | 0.52 / 0.52 | not measured |

- Slide stays at 0.00 in all of them.
- Frame time: see "The overnight work, timed". The example pages themselves have not been timed. The added work is a second run of vertex shaders that a page wrote itself, a search of up to 24 places for a stroke that has lost its surface, up to four reads for a covered sky stroke, and a check of every stroke when strokes are counted.
- Not known: shaders that read a texture overwritten in place, or attributes other than `position` that the page changes. There, strokes stay on the surface as before.
- **Tried and dropped, for a fade between two scenes** (webgl_postprocessing_transition): strokes that also stop where the picture's color changes, as for a finished picture. Color went from 12.7 to 10.8, but bare canvas from 0.4 to 2.3%, and it looked much the same.

## The overnight work, timed

28 December 2026, M5 laptop at 1718 x 1222, one run, with everything from "Quality that follows the device" to "Swarms and flocks" in. "Before" is the run in "Spokes, clear glass and grass", hours earlier. Ballroom and Dabs unless noted. Not timed on the RTX 4080.

| Whole frame, ms (frames a second) | Before | After |
|---|---|---|
| Size 0.6 | 14.4 (70) | 17.2 (58) |
| Size 1 | 10.4 (96) | 11.0 (91) |
| Swirl | 13.9 (72) | 15.5 (64) |
| Sunlit | 10.0 (100) | 11.2 (89) |
| Blocks | 7.9 (126) | 8.4 (119) |
| Contour | 13.6 (73) | 14.6 (68) |
| Lamplit | 11.3 (89) | 12.3 (81) |
| Tabletop | 9.6 (104) | 9.9 (101) |
| Valley | 9.6 (104) | 9.7 (103) |
| Garden | 11.1 (90) | 11.6 (86) |
| Glass | 11.3 (88) | 11.5 (87) |
| Campfire | 9.9 (101) | 9.8 (102) |
| Studio | 9.9 (101) | 10.2 (98) |
| Portrait | 8.2 (122) | 8.4 (120) |
| Knight | 9.0 (112) | 9.3 (108) |
| Flowers | 9.8 (102) | 10.1 (99) |
| Chess | 12.3 (81) | 12.7 (79) |
| Tokyo | 11.2 (89) | 11.1 (90) |
| Lantern | 7.7 (130) | 7.8 (128) |

- Everything at its usual settings passes 60 fps. Swirl has the least to spare. Size 0.6 no longer does.
- Other scenes and models took 2% longer on average, but Ballroom took 6% longer in Dabs, 6-12% in the other styles and 19% at size 0.6. Dabs in Ballroom ran again at the end and took 11.5 ms, so heat explains part of it.
- With effects, Ballroom in Dabs takes 11.3 ms (88 fps), and 2.2 ms with effects but no paint. Painting a page with effects costs about as much as painting a scene (9.1 ms each).
- **What probably got slower**, from reading the code, not from timing: "Swarms and flocks" made every stroke read the surface three times when strokes are counted, which weighs most with small brushes, and made each lost stroke search up to 24 places, which weighs most where things move.
- **What was done.** Counting now needs one small read for most strokes, from the texture that the brush uses anyway. The search now needs one read, not two or three, for each place where nothing moves. The paint is identical: every frame compared was the same, byte for byte (Ballroom at size 0.6, and three frames each of the flamingos and webgl_animation_skinning_morph).
- **What that won back** is below.

The same laptop and size, later that day, two minutes apart, one run each. "Before" is the overnight work as merged, and "After" has the two changes above. The results were not labeled, so which is which comes from the order in which they were pasted. Ballroom and Dabs unless noted.

| Whole frame, ms (frames a second) | Before | After |
|---|---|---|
| Size 0.6 | 17.1 (58) | 15.8 (63) |
| Size 0.6, half the pixels | 13.0 (77) | 12.0 (83) |
| Size 0.6, buried paint drawn too | 19.2 (52) | 17.5 (57) |
| Size 1 | 11.6 (86) | 11.2 (89) |
| Size 1, again at the end | 11.5 (87) | 11.2 (89) |
| Swirl | 15.4 (65) | 15.0 (67) |
| Sunlit | 11.8 (85) | 11.5 (87) |
| Blocks | 8.4 (119) | 8.3 (120) |
| Contour | 14.7 (68) | 14.6 (69) |
| Lamplit | 12.3 (81) | 12.1 (83) |
| With effects | 11.9 (84) | 11.8 (85) |
| Not painted | 2.0 (513) | 1.9 (537) |
| Tabletop | 9.9 (101) | 9.9 (101) |
| Valley | 10.1 (99) | 9.6 (104) |
| Garden | 12.4 (81) | 11.2 (89) |
| Glass | 11.9 (84) | 11.5 (87) |
| Campfire | 10.5 (95) | 10.4 (97) |
| Studio | 10.2 (98) | 10.3 (97) |
| Portrait | 8.3 (120) | 8.4 (119) |
| Knight | 9.7 (103) | 9.7 (103) |
| Flowers | 10.4 (96) | 10.2 (98) |
| Chess | 12.7 (79) | 12.7 (79) |
| Tokyo | 11.7 (85) | 11.1 (90) |
| Lantern | 7.8 (128) | 8.0 (125) |

- Size 0.6 takes 8% less time and passes 60 fps again. That is about half of what it lost overnight (14.4 ms before that work).
- At their usual settings, scenes, styles and models take 2% less on average, from 10% less (Garden) to 3% more (Lantern). That is close to chance for one run each: the unpainted scene, which did not change, took 5% less.
- Swirl still has the least to spare, at 67 fps.
- The quality levels are also slightly faster: 9.3, 6.9, 5.2 and 3.9 ms at levels 4 to 1, against 9.5, 7.2, 5.3 and 4.0.

## Small brushes, second round

28 December 2026. Dabs at size 0.6 took 15.8 ms on the M5 laptop. Halving the pixels only brings that to 12.0, so much of the cost does not depend on resolution. It now takes 14.4. How much each change gives was not measured.

- **Strokes go to the GPU in rows of 256.** Each stroke used to be an instance of its own with 4 to 18 corners, and GPUs are known to handle such small instances poorly. The strokes are also counted this way. The picture is identical, byte for byte.
- **Fewer corners.** The medium brush made up almost half of all corners at size 0.6, because it is drawn twice and in 4 pieces. Strokes up to 24 px long (in 800ths of the height) now bend in 2 pieces, not 4. That is the medium brush at size 0.6 and the fine one at size 1.
- **Tighter strokes.** The outer 6% of the brush texture is clear, but its pixels were still worked out. Strokes now end there.
- **A brush texture shaped like a stroke.** Its cells were square, so the GPU had to read several places along each stroke to stay sharp. They are now twice as long as wide. Alone this made the paint about 4% softer (contrast between neighboring pixels), so it reads slightly sharper to make up for it: now 1% above the old value.
- **One surface read, not three,** to see whether a fine stroke lies on glass. The picture is identical.

Ballroom in Dabs at 800 x 450. "Shaded" is how many strokes run for each pixel in the visible pass, without and with the skipping of buried paint.

| | Before | After |
|---|---|---|
| Corners, size 0.6 | 1,538,000 | 1,239,000 |
| Corners, size 1 | 846,000 | 711,000 |
| Shaded, size 0.6, no skipping | 21.3 | 18.8 |
| Shaded, size 0.6 | 6.8 | 6.0 |

`tools/capture.mjs`, 480 x 270, scene and camera moving:

| Scene | Bare canvas, before / after | Layers, before / after | Follows, before / after | Slide, before / after | Usual slip, before / after |
|---|---|---|---|---|---|
| Ballroom, size 0.6 | 0.7 / 0.7% | 16.7 / 16.0 | 0.46 / 0.44 | 0.00 / 0.02 | 1.7 / 1.7° |
| Valley, size 0.6 | 0.5 / 0.5% | 18.1 / 17.3 | 0.47 / 0.45 | 0.00 / 0.00 | 2.1 / 2.1° |
| Portrait, size 0.6 | 0.3 / 0.3% | 16.0 / 15.3 | 0.48 / 0.49 | 0.00 / 0.01 | not measured |
| Ballroom, size 1 | 0.4 / 0.4% | 17.3 / 16.9 | 0.51 / 0.51 | 0.01 / 0.00 | 1.7 / 1.7° |
| Ballroom, Swirl | 0.0 / 0.0% | 40.2 / 39.4 | 0.43 / 0.42 | 0.02 / 0.02 | 1.6 / 1.6° |

- In a still of Ballroom at size 0.6, 8% of the pixels differ by more than 8 levels of 255 and 0.9% by more than 24. That is individual bristles and stroke edges. The average color is the same, and side by side they look alike.
- Tried and dropped: half as many medium strokes where fine ones cover them. It removed only a tenth of the medium strokes.

Frame time on the M5 laptop at 1718 x 1222, two minutes apart, one run each. The results were not labeled, so which is which comes from the order in which they were pasted. Ballroom and Dabs unless noted. Not timed on the RTX 4080.

| Whole frame, ms (frames a second) | Before | After |
|---|---|---|
| Size 0.6 | 15.9 (63) | 14.4 (69) |
| Size 0.6, half the pixels | 12.2 (82) | 10.6 (95) |
| Size 0.6, buried paint drawn too | 18.0 (55) | 15.8 (63) |
| Size 1 | 11.3 (89) | 10.3 (97) |
| Size 1, again at the end | 11.3 (89) | 10.4 (96) |
| Swirl | 15.1 (66) | 14.2 (70) |
| Sunlit | 11.5 (87) | 10.2 (98) |
| Blocks | 8.3 (120) | 8.1 (123) |
| Contour | 14.5 (69) | 13.4 (75) |
| Lamplit | 12.0 (83) | 11.1 (90) |
| With effects | 11.6 (86) | 10.9 (92) |
| Not painted | 2.0 (500) | 1.9 (526) |
| Tabletop | 10.0 (100) | 9.1 (109) |
| Valley | 9.6 (104) | 8.8 (114) |
| Garden | 11.8 (85) | 10.8 (92) |
| Glass | 12.0 (84) | 10.7 (93) |
| Campfire | 10.5 (95) | 9.4 (106) |
| Studio | 10.2 (98) | 9.3 (108) |
| Portrait | 8.4 (119) | 7.8 (129) |
| Knight | 9.7 (103) | 8.9 (112) |
| Flowers | 10.1 (99) | 9.3 (107) |
| Chess | 12.7 (79) | 11.8 (85) |
| Tokyo | 11.7 (85) | 10.7 (94) |
| Lantern | 8.0 (125) | 7.5 (133) |

- Size 0.6 takes 9% less time. That is back to where it was before the overnight work (14.4 ms).
- At their usual settings, scenes, styles and models take 8% less on average, from 2% less (Blocks) to 11% less (Sunlit, Glass). The unpainted scene took 5% less, or 0.1 ms, which is as fine as these numbers go.
- Swirl still has the least to spare, now at 70 fps. Size 0.6 runs at 69.
- The quality levels are faster too: 8.5, 6.2, 4.7 and 3.6 ms at levels 4 to 1, against 9.3, 7.1, 5.4 and 3.9.

## Weight on the subject

28 December 2026. Every part of a picture used to get equally busy paint. Four settings now change that in every style. Taylor chose the mix of all four from side-by-side pictures. At 0 each leaves the painting as it was.

- **`calm`**: what lies well behind the subject, and plain places, get fewer, broader, flatter strokes with less difference between them. How far away the subject is comes from the distances of what has detail, more so near the middle, and eases over about a second.
- **`streak`**: two colors on one brush. The second is a warmer or cooler mix, and leans towards what lies at the stroke's end.
- **`impasto`**: heavy paint in the lights, thin in the darks, and small shadows cast by the ridges.
- **`accent`**: about one fine stroke in six is laid last, larger and lighter, where the form makes a highlight, or darker in a crease.

What went wrong first:

- Broad strokes broke up the edges of shadows on a quiet wall. A stroke now grows only if the color stays the same as far as it would reach.
- Thinning the broad strokes by more than they grow left specks of bare canvas.
- Accents landed on every pale tile and column. They now need the same object to be darker on both sides and its surface to turn away on both sides. A finished picture has no surfaces, so there a pattern can still get them.
- Near-white grounds got rough, with dark cracks and blue streaks, which only one of three.js's example pages showed. Both effects now fade towards white.
- At full strength together, a lit face got too busy. So only `calm` is at 1. `streak` is 0.6, `impasto` 0.7 and `accent` 0.6, and less in some styles that already do something similar.

`tools/capture.mjs`, 480 x 270, scene and camera moving. "Before" has all four at 0, which measured the same as the version before (Ballroom and Portrait).

| Scene | Bare canvas, before / after | Layers, before / after | Follows, before / after | Slide, before / after | Usual slip, before / after |
|---|---|---|---|---|---|
| Ballroom, Dabs | 0.4 / 0.3% | 16.9 / 18.1 | 0.51 / 0.50 | 0.00 / 0.08 | 1.7 / 1.6° |
| Valley, Dabs | 0.3 / 0.3% | 17.9 / 18.2 | 0.52 / 0.55 | 0.01 / 0.01 | 2.0 / 2.2° |
| Portrait, Dabs | 0.1 / 0.1% | 16.1 / 18.1 | 0.53 / 0.52 | 0.01 / 0.04 | not measured |
| Knight, Dabs | 0.3 / 0.2% | 16.1 / 18.4 | 0.59 / 0.54 | 0.00 / 0.00 | 0.5 / 0.5° |
| Ballroom, Swirl | 0.0 / 0.0% | 39.4 / 40.5 | 0.42 / 0.43 | 0.02 / 0.08 | 1.6 / 1.6° |
| Ballroom, Blocks | 0.3 / 0.3% | 11.7 / 11.8 | 0.55 / 0.54 | 0.02 / 0.05 | 1.7 / 1.6° |
| Ballroom, Dabs, size 0.6 | 0.8 / 0.6% | 16.0 / 17.6 | 0.43 / 0.50 | 0.01 / 0.09 | 1.7 / 1.7° |

- Slide went up a little, as in Lamplit, probably because the canvas texture under thin darks is fixed to the screen. Follows stayed within 0.05 or rose, so the strokes themselves hold about as before. Thicker relief also makes that score easier to raise.
- three.js's example pages: coverage is the same on the four compared (0.0-0.1% bare), and strokes stay as long, within a point. Colors are 0.3-1.8 levels of 255 further off on the three with large pale grounds: 4.3 to 4.7 (webgl_lights_hemisphere), 6.1 to 7.9 (webgl_animation_skinning_morph) and 4.9 to 5.2 (webgl_shadowmap).
- From the finished picture alone, coverage is the same (0.1-0.2% bare) and motion is found as well.
- Still weak: a few specks of bare canvas on far horizons. (Shadows on a wall were looser in Contour; fixed since, see "Shadow edges in Contour".)
- There is up to 14% more paint on each pixel.

Frame time on the M5 laptop at 1718 x 1222, one run each. "Before" is the run in "Small brushes, second round". "First version" was timed hours later, and "Now", with the change below, two hours after that. Ballroom and Dabs unless noted. Not timed on the RTX 4080.

| Whole frame, ms (frames a second) | Before | First version | Now |
|---|---|---|---|
| Size 0.6 | 14.4 (69) | 16.6 (60) | 15.6 (64) |
| Size 1 | 10.3 (97) | 11.5 (87) | 11.0 (91) |
| Swirl | 14.2 (70) | 16.7 (60) | 15.3 (65) |
| Sunlit | 10.2 (98) | 12.0 (83) | 11.2 (89) |
| Blocks | 8.1 (123) | 8.5 (118) | 8.0 (125) |
| Contour | 13.4 (75) | 15.0 (67) | 14.1 (71) |
| Lamplit | 11.1 (90) | 12.5 (80) | 11.6 (86) |
| With effects | 10.9 (92) | 11.9 (84) | 11.4 (88) |
| Tabletop | 9.1 (109) | 10.2 (98) | 9.8 (103) |
| Valley | 8.8 (114) | 10.0 (100) | 9.9 (101) |
| Garden | 10.8 (92) | 12.0 (83) | 11.6 (86) |
| Glass | 10.7 (93) | 11.9 (84) | 11.4 (88) |
| Campfire | 9.4 (106) | 10.7 (93) | 10.1 (99) |
| Studio | 9.3 (108) | 10.4 (96) | 9.8 (102) |
| Portrait | 7.8 (129) | 8.8 (113) | 8.3 (121) |
| Knight | 8.9 (112) | 10.0 (100) | 9.5 (106) |
| Flowers | 9.3 (107) | 10.6 (94) | 10.4 (96) |
| Chess | 11.8 (85) | 13.0 (77) | 12.5 (80) |
| Tokyo | 10.7 (94) | 11.9 (84) | 11.3 (88) |
| Dabs, four at 0 | not measured | 10.0 (100) | 10.6 (94) |
| Swirl, four at 0 | not measured | 14.7 (68) | 15.2 (66) |
| Lantern | 7.5 (133) | 8.3 (120) | 7.7 (130) |

- In the first version the four settings cost 1.5 ms in Dabs and 2.0 in Swirl. That left Swirl and size 0.6 right at 60 fps.
- **What was done.** Everything about a stroke that does not depend on the corner (its size, colors, accents and the look around it) was worked out again at every corner, and twice for strokes that hide others. `mLook` now does it once per stroke, and the corners read two small texels. This is for all strokes, not only what the four settings added.
- The painting is the same but for rounding: at 640 x 360, at most 0.1% of pixels differ by more than 8 levels of 255 (Dabs in Ballroom, Contour in Portrait, Swirl in Glass, and Tabletop with the four at 0). Coverage, layers, slide, follows and slip are unchanged in Ballroom, in Dabs, Swirl and from the picture alone.
- On a CPU renderer at 640 x 360, which only counts the arithmetic, a whole frame takes 12-13% less time (Dabs, Swirl and Dabs at size 0.6).
- On the laptop it took 5% off at the usual settings, on average, from 1% (Valley) to 8% (Swirl), and 6% off size 0.6. The unpainted scene took the same time in both runs. Everything passes 60 fps, apart from the two tests that draw buried paint too. Size 0.6 has the least to spare, at 64, then Swirl, at 65.
- Against the version without the four settings, frames still take 7% longer on average.
- With the four at 0, frames got slower (10.0 to 10.6 ms in Dabs), because there is no longer a shorter shader for that. No ready-made style uses it.

## Shadow edges in Contour

29 December 2026. "Weight on the subject" left shadows on walls loose in Contour. Its strokes are among the longest, and `calm` thins the medium ones that used to tidy up after them. Nothing stops a stroke at a shadow, because the wall is one surface. Strokes in Contour now stop at sharp changes of color too (`hold`).

- **Two causes.** Lit strokes ran into the shadow. And strokes near its edge took a blurred color, half light and half shadow, which left dark smears on the lit side and red ones inside. Stopping the strokes alone cured only the first.
- **Tried and dropped:** stopping only the two broad brushes, and only in quiet places. Some red was left inside the shadow.
- The same rule makes shadows and tiles on the floor crisper.

"Wrong side" is the share of pixels near a clear edge of light or color on one surface that are painted more like the other side. Contour, 640 x 360. Some of it comes from slow changes of light, so it does not reach 0.

| Wrong side | Before | After |
|---|---|---|
| Ballroom, the column's shadow on the wall | 9.0% | 5.8% |
| Ballroom, whole picture, still | 4.3% | 3.4% |
| Ballroom, whole picture, moving, three moments | 3.7% | 3.0% |
| Studio, whole picture, still | 5.0% | 4.6% |

`tools/capture.mjs`, Contour, 480 x 270, scene and camera moving:

| Scene | Bare canvas, before / after | Layers, before / after | Follows, before / after | Slide, before / after | Usual slip, before / after |
|---|---|---|---|---|---|
| Ballroom | 0.0 / 0.0% | 33.9 / 29.6 | 0.38 / 0.39 | 0.02 / 0.02 | 1.6 / 1.6° |
| Portrait | 0.0 / 0.0% | 34.1 / 33.2 | 0.50 / 0.50 | 0.00 / 0.00 | not measured |

- Dabs and Lamplit are identical, pixel for pixel (Ballroom). The other styles have it off too.
- Frame time has not been measured on a real GPU. On a CPU renderer, which only counts the arithmetic, a Contour frame in Ballroom takes about 5% longer. A first version took a third longer, because the strokes that stop did not hide what is under them.

## Like a painting, and painting itself

29 December 2026. Three looks were built as prototypes to compare. Taylor chose two, and Wet paint was taken out again. With the new looks off, the painting is identical to the version before, pixel for pixel (Dabs in Ballroom, Contour in Glass).

**Paint it like this painting.** `study` in `src/reference.ts` measures a picture of a painting once, in about a second, and sets the ordinary style controls plus a palette. It copies no strokes.

- **Colors.** The scene's colors get the painting's average and spread, then each stroke moves towards one of its 12 main colors. The second step makes it look like that painting; the first alone is a tint. Averaging between two main colors gives brown, so strokes have to choose. Where neighboring marks in the painting differ in color, as in Seurat's dots, neighboring strokes choose differently.
- **Marks.** Width and length come from how far the picture resembles itself across and along the marks, leaving out strong edges, which belong to things and not to the brush. "Length" says little on smooth paintings such as Vermeer's.
- **Prints.** Flat color with busy lines around it, as in Hokusai, switches on outlines and flat values. The test is the usual contrast between marks against that of the quietest quarter: 6 for Hokusai, 1.2-2.8 for ten paintings.
- Strokes are drawn larger than in the paintings. Real ones are 2-8 px wide at a height of 800, too fine to be worth painting.
- **Very dark paintings** hid most of a scene, such as Valley like Rembrandt's self-portrait (average lightness 0.24). A scene is now painted no darker than 0.36 on average. Its darks stay as deep as the painting's.
- **Frames and margins** are left out. A frame shows as a straight edge along at least three sides, once brushwork is averaged away in a small copy. On twelve made-up photographs (six paintings, each in a gold frame and in a dark one hung slightly crooked) all sides were found, to within about 2% of the picture. So were the margins on two museum scans. None of the eleven paintings lost any of itself. A frame in a dark painting's own color cannot be seen on that side, so its width comes from the others.
- The numbers that turn marks into settings were set by eye on eleven paintings from one museum. Real photographs of framed paintings, glare and pictures taken from an angle have not been tried.

**Wet paint, tried and dropped.** The other two change the picture more, and it was the slowest style. The code is in commit c5be531. Each bristle started in the color it was set down in and left it behind along the way, mixed as pigments mix. About a quarter of the fine strokes went across edges, on top of the rest.

- **Bristles alone hardly showed**, because strokes follow edges and so rarely cross one. The crossing strokes make the look.
- Crossing strokes that end up under others leave loose flecks, so they go last. The broadest brush brings colors from too far away and has to stay out.
- Mixing takes from the scene's picture, never from the last painting, so it does not turn to mud over time.
- Three bands of light are enough for blue and yellow to give green. spectral.js was not needed.
- The checked floor in Ballroom got messy.

**A painting that paints itself** (`painter.progress`, 0 to 1). A charcoal sketch on toned canvas, broad blocks patch by patch, then finer brushes, and accents last. The order depends on the place in the world, so it holds while the camera and figures move. It also runs backwards.

- It works from a finished picture alone as well, such as a shared window: sketch, blocks and detail come in the same order. So do the looks of Van Gogh and Hokusai. This was looked at in stills of Ballroom, not measured.

`tools/capture.mjs`, Ballroom, 480 x 270, scene and camera moving:

| | Bare canvas | Strokes | Layers | Follows | Slide | Usual slip |
|---|---|---|---|---|---|---|
| Dabs, for comparison | 0.3% | 101,000 | 18.1 | 0.50 | 0.08 | 1.6° |
| Like Van Gogh's Wheat Field | 0.1% | 121,000 | 32.0 | 0.48 | 0.09 | 1.6° |
| Like Hokusai's Great Wave | 0.5% | 121,000 | 16.6 | 0.36 | 0.00 | 1.6° |
| Wet | 0.1% | 69,000 | 34.2 | 0.41 | 0.10 | 1.6° |

- `follows` is measured on paint relief, which the Hokusai look does not have, so its score says little.
- **Frame time**, M5 laptop at 1718 x 1222, one run, Ballroom: Wet 16.8 ms (59 fps), Swirl 15.8 (63), Contour 15.4 (65), Dabs 11.2 (90), and Dabs in the colors of a painting 11.7 (85). So Wet takes 6% longer than Swirl and just misses 60 fps. The colors cost 0.5 ms at most, which may be chance: Dabs took 12.6 ms when it ran again at the end, probably from heat, and the models, which ran just before that, took longer than in earlier runs too.
- **Whole looks, timed.** Same laptop and size, one run, 29 December, with everything up to "A real game" merged. All pass 60 fps, and Swirl stays the slowest style. The guess from a CPU renderer, that "like Van Gogh" takes about as long as Swirl, was a little high.

| Ballroom | ms (frames a second) |
|---|---|
| Dabs, at the start and end of the run | 11.0 (91), 11.2 (89) |
| Like Van Gogh's Wheat Field | 14.3 (70) |
| Like Hokusai's Great Wave | 13.3 (75) |
| Dabs in the colors of a painting | 11.2 (90) |
| Dabs, half painted | 9.9 (101) |
| Swirl | 15.5 (65) |
| Contour | 14.8 (68) |
| Dabs, size 0.6 | 14.9 (67) |

- In that run, the other scenes and styles took from 5% less time (Garden, Campfire) to 4% more (Valley) than the evening before. Models took 10-15% less, probably because the laptop was cooler.
- Not timed on the RTX 4080.

## A real game

29 December 2026. Jungle Trail (StarKnightt/jungle-trail, MIT, commit 89820b2), a first-person walk through 5 million triangles of plants, with wind, shadows, light shafts, water and a chain of effects, on three.js 0.170. It runs unchanged at `/jungle.html`: `game.render` is wrapped in `painterly.paint`, and nothing else is touched.

- **What already worked.** The scene is found behind the effects, and strokes ride on leaves that the game's own shader bends. 0.0-0.5% bare canvas at four places at 640 x 360, walking and looking down (Dabs, 30 steps a second), and 90-95% of strokes live on for 1/6 s while walking or jogging.
- **What broke: gray things.** Stone and falling water came out speckled orange and blue. Each stroke's shift of hue was the same size on any color, and it swamps a muted one. It is now down to 30% of that on gray, and full on strong colors. This is for all scenes: Ballroom looks the same, and pale skin in Portrait slightly calmer. Coverage, layers and slide in both stay within 0.03, and `follows` in Portrait went from 0.52 to 0.50.
- **What was missing.** A game needs its hands, pickups and signs readable. `sharp` leaves chosen objects unpainted.
- three.js 0.170 passes `tools/package-check.mjs`, so the package now accepts it.

What stays weak:

- **Falling water does not carry its strokes.** The water is a still sheet with a moving picture, so paint stays put and changes color, and the strands blur together.
- **Fast legs seen from above** leave thin arcs of bare canvas for a few frames.
- Things that stay sharp get a hard edge where the game blurs what is near.
- **Speed**, below. The surface pass draws the game's plants once more, and their own shaders twice for each corner, because the wind moves them. On a CPU renderer that pass is about a fifth of the time of a painted frame.
- A capture that stops within 2.5 s of a repaint shows bare canvas around near leaves that the live page would have filled.

Frame time from the button on `/jungle.html`, with the game at its "high" quality, one run each, about 25 minutes apart. The first is from before the changes below, the second from after. The first was pasted as 654 x 952, probably with its leading 1 lost. Probably the M5 laptop: the results do not name the machine.

| Whole frame, ms (frames a second) | Before | After | Added by painting, before / after |
|---|---|---|---|
| Game alone | 23.4 (43) | 15.4 (65) | |
| Painted, full quality | 35.9 (28) | 25.3 (39) | 12.5 / 9.9 |
| Painted, lowest quality | 29.4 (34) | 21.2 (47) | 6.0 / 5.8 |

- **The runs do not compare well.** The game alone, which did not change, took a third less time in the second. So most of the gain is not from the painter, and how much is cannot be told.
- The game alone just passes 60 fps, so no painter that adds more than 1 ms can keep it there at that setting.
- The lowest level paints a quarter of the pixels with fewer than half of the strokes, yet still adds about 6 ms. So much of the cost follows neither. See the next point.
- **What was found later.** Most of the preparation was wasted. The jungle holds 14,000 objects, about 340 of them in view, and each frame the surface pass prepared all of them and worked out all their places again. It now does so only for what is in view. On the cloud machine's processor that went from 28 to 6 ms a frame, where the game's own drawing takes 5. On the laptop it hardly moved the lowest quality, so that was not the main cost there. Drawing the 4.6 million corners of the plants again is what is left as a likely cause; on a CPU renderer that is about four fifths of the pass.
- Each corner also turned a normal that was then thrown away. Without that, the pass takes about 7% less time on a CPU renderer.
- The surface data is identical, bit for bit, on the five game frames compared: standing, jogging, two in a fast turn, and at the waterfall.
- The button pauses the game, so its own automatic quality, which steps down when frames are slow, does not act during the test.

## Only the copies in view

29 December 2026. three.js draws all copies of an `InstancedMesh` if any part of it is in view. In Jungle Trail, whose plants come in tiles of 24 to 64 m, 49-72% of the plant triangles belonged to plants wholly beside or behind the camera. The painter now leaves those copies out, both in its surface pass and in the game's own drawing, which it can do because that drawing runs inside `Painterly.paint`. So painting pays back part of its cost.

Jungle Trail, 480 x 270, Dabs, usual frames. "Time" is on a CPU renderer, where corners weigh more than on a GPU, so it only shows the direction.

| Place on the trail | Triangles of copies in a frame, shadows included, before / after | Surface pass, time | The game's own drawing, time |
|---|---|---|---|
| Start | 16 / 10 million | -33 to -45% | -8 to -12% |
| 60% | 14.7 / 10.4 million | -33% | -6 to -7% |
| By the pool | 10-13 / 6.5-7.7 million | -43 to -46% | -8 to -16% |

- **Nothing changes in the picture.** In 20 frames, walking and in fast turns, the game's picture, the surface data and the painting are the same bit for bit. `tools/package-check.mjs` now checks this for a ring of copies too.
- In the first frame at a new place nothing is saved, and in the second only the surface pass.
- What is left of the copies' triangles is mostly the game's shadow map, which needs plants out of view.
- **The pool's reflection was sometimes taken for the scene.** It is drawn with a camera of its own and can hold more triangles than the picture. The painter then read the surfaces from the wrong camera for a frame, or read them late. It now goes by the size of the drawing first.
- **Looked at and dropped:** leaving out plants hidden behind others. That would be 5-16% of what is left, and it needs depths from an earlier frame, so plants would come out late from behind a tree.
- Sorting out the copies takes the processor about 0.3 ms a frame on the cloud machine, and all that comes with it about 5% of a frame's work there.

Frame time from the button on `/jungle.html`, which timed both ways in one run. Game quality "high", one run, pasted as 654 x 952, probably with its leading 1 lost. Probably the M5 laptop: the result does not name the machine.

| Whole frame | ms (frames a second) | Added by painting |
|---|---|---|
| Game alone | 15.8 (63) | |
| Painted, all copies drawn, as before | 26.1 (38) | 10.3 |
| Painted, only copies in view | 25.0 (40) | 9.2 |
| Painted, lowest quality, only copies in view | 20.4 (49) | 4.6 |

- It saves 1.1 ms, or 4% of the frame. With one run, part of that may be chance.
- **So drawing the plants again is not the main cost**, as "A real game" guessed. About 40% fewer triangles of plants in two drawings gave only this much. Where the rest goes is below.
- **A bug, fixed the same day.** Where every crowd in a scene cast a shadow, three.js never registered the buffer with the copies in view, and drew the copies flat at the origin. The page's picture could turn black. three.js updates a mesh once in each of its frames, and the shadow map had used that up. Jungle Trail was spared, because about 100 of its 220 crowds in view cast no shadow (checked at its low and high quality). `tools/package-check.mjs` now has shadows on its copies.

**What each part costs.** The button on `/jungle.html` now draws frames that stop short, each time one part later, and takes the difference, because GPU timer queries are wrong on Apple's GPUs. M5 laptop, one run at each of two game settings, the middle of three rounds. The game's "low" setting draws fewer pixels and smaller shadows.

| Whole frame, ms (frames a second) | Game on "high" | Game on "low" |
|---|---|---|
| Size, painted at | 1654 x 952, 1770 x 1019 | 1240 x 714, 1327 x 764 |
| Game alone | 15.9 (63) | 9.9 (101) |
| Painted | 25.3 (40) | 17.1 (59) |
| Painted, lowest quality | 20.7 (48) | 14.0 (71) |

| Part | Adds on "high", ms | Adds on "low", ms |
|---|---|---|
| Watch the game draw, without plants out of view | -0.6 | -0.9 |
| Read surfaces | 2.4 | 1.8 |
| Copy the game's picture, with its smaller versions | 1.8 | 2.4 |
| Flow | 1.0 | 0.5 |
| Update strokes | 1.8 | 1.3 |
| Draw strokes | 2.7 | 1.9 |
| Finish | 0.2 | 0.1 |

- **On "low", the painted game just misses 60 fps** at full painting quality (17.1 ms against 16.7) and passes it at the lowest. "Auto" steps in only below about 52 fps, so it would stay at full quality there.
- Copying the picture did not get cheaper with 44% fewer pixels. That may be chance, or a cost that does not depend on size. It has not been looked into.
- **No part stands out** on "high". Painting adds 9.4 ms, about what it adds to the lab's own Ballroom (9.1 ms at a similar size). So it is the painter's usual cost, not something this game brings on.
- Leaving out plants pays back 0.6-0.9 ms in the game's own drawing.
- The game alone uses 15.9 of the 16.7 ms that 60 fps allows. Even free painting would only just reach it on "high".
- The page's JavaScript takes 3.0 ms for the game and 5.1 painted (2.9 and 4.9 on "low"). Part of that runs while the GPU is busy, so it does not simply add up.

## Real brush marks

29 December 2026. Strokes were cut from shapes made of noise. They now come from 16 scanned strokes of black paint, painted by hand on paper (400 dpi, MIT license, see `public/brushes/CREDITS.md`). The idea is from RealBrush (Lu et al. 2013). `real` at 0 brings the made-up ones back.

- **How.** `tools/brush-marks.mjs` finds the 39 strokes on two sheets, fits a curve through the middle of each, and straightens it. It keeps where there is paint, and the bristles: how much more light each ridge catches than the paint around it. `dry` and `square` still work on top, so styles keep their character.
- **Not measured height.** A scan shows which ridges glint, not how high they are. Height is that brightness, plus paint gathered along the sides, which is still a rule and not in the scan.
- **What it changes.** Broad strokes gain most: ends are slanted or ragged instead of square, and the ridges run together and apart along the way. Walls, water, tables and curtains look like laid paint, where Knife and Blocks used to look like bricks. On small shapes, strokes are only a few pixels wide and look the same.
- **Tried and dropped:** the ridges as scanned. Most are finer than a painted stroke has pixels, and a few glint far more than the rest, so strokes came out flat. Now the finest grain is evened out and brightness is spread evenly from dark to light.
- **Tried and dropped:** rounding the corners as much as for made-up marks. Dabs then looked like fish scales.

`tools/capture.mjs`, 480 x 270, scene and camera moving. "Before" is `real=0`, run together.

| Scene | Bare canvas, before / after | Layers, before / after | Follows, before / after | Slide, before / after | Usual slip, before / after |
|---|---|---|---|---|---|
| Ballroom, Dabs | 0.3 / 0.2% | 18.1 / 20.3 | 0.50 / 0.49 | 0.08 / 0.09 | 1.6 / 1.7° |
| Valley, Dabs | 0.3 / 0.2% | 18.1 / 20.1 | 0.55 / 0.53 | 0.02 / 0.01 | 2.0 / 2.0° |
| Portrait, Dabs | 0.1 / 0.0% | 18.3 / 20.8 | 0.52 / 0.51 | 0.02 / 0.02 | not measured |
| Ballroom, Dry | 0.1 / 0.1% | 27.0 / 31.0 | 0.41 / 0.41 | 0.03 / 0.03 | 1.6 / 1.6° |
| Ballroom, Blocks | 0.3 / 0.3% | 11.8 / 12.6 | 0.54 / 0.53 | 0.05 / 0.05 | 1.6 / 1.6° |

- The package grows from 57 to 243 KB compressed, nearly all of it the scans.

Frame time on the M5 laptop at 1718 x 1222, 29 December, one run, both kinds of marks in the same run. Not timed on the RTX 4080.

| Ballroom, ms (frames a second) | Made-up marks | Real marks |
|---|---|---|
| Dabs, first and again at the end | 11.0 (91) | 11.4 (88), 11.3 (89) |
| Swirl | 15.4 (65) | 16.4 (61) |

- **Real marks cost a little more:** about 3% in Dabs and 6% in Swirl. With one run, part of that may be chance.
- **The CPU renderer pointed the wrong way.** There, at 640 x 360, frames took 8% less time in Dabs and 18% less in Swirl. A likely reason for the difference is the 7-15% more paint that is blended on each pixel, which weighs more on a real GPU. This was not isolated.
- Everything at its usual settings still passes 60 fps, with real marks: Contour 15.0 ms (67), size 0.6 15.9 (63), "like Van Gogh" 14.8 (67). Swirl has the least to spare, 0.3 ms.
- This run does not compare well with earlier ones. The unpainted scene took 3.8 ms, against 1.9-2.0 before, so the laptop was probably busy with something else for part of it.

## Fewer buried strokes in Swirl

29 December 2026. Swirl's strokes are more than twice as long as those of Dabs, but there were as many of them for each part of the picture. So about 44 lay on each pixel, and nearly all were buried. A new style setting, `sparse`, leaves out 60% of the broadest strokes and 30% of the fine ones. Only Swirl has it on.

Fragments worked out for each pixel in Ballroom, one still at 800 x 450. "Solid paint, at most" is what the pass that finds solid paint covers. The GPU can skip part of it.

| | Before | After |
|---|---|---|
| Visible pass | 11.5 | 9.3 |
| Solid paint, at most | 32.4 | 22.0 |

- **Where the visible work was:** 7.5 of the 11.5 were fine strokes, against 3.2 in Dabs. The two broad brushes together were 1.5, because skipping buried paint already deals with them there.
- **Tried and dropped:** leaving out half of the medium strokes. They close the shadows on walls, and without them red specks showed inside a dark one.

`tools/capture.mjs`, Swirl, 480 x 270, scene and camera moving. "Before" is `sparse=0`, run together.

| Scene | Bare canvas, before / after | Strokes, before / after | Layers, before / after | Follows, before / after | Slide, before / after | Usual slip, before / after |
|---|---|---|---|---|---|---|
| Ballroom | 0.0 / 0.0% | 124,000 / 106,000 | 43.8 / 32.4 | 0.42 / 0.43 | 0.08 / 0.07 | 1.6 / 1.7° |
| Valley | 0.1 / 0.1% | 131,000 / 111,000 | 44.6 / 32.8 | 0.45 / 0.47 | 0.02 / 0.01 | 1.9 / 2.6° |
| Portrait | 0.0 / 0.0% | 86,000 / 74,000 | 44.1 / 30.9 | 0.46 / 0.47 | 0.05 / 0.04 | not measured |

- In the half-speed video of Ballroom, a small red speck showed now and then in the dark shadow on the wall.
- Contour and "like Van Gogh" also have long strokes. They were left as they are.

Frame time on the M5 laptop at 1718 x 1222, 29 December, one run, both ways in the same run. Not timed on the RTX 4080.

| Ballroom, Swirl | ms (frames a second) |
|---|---|
| No strokes left out, as before | 16.4 (61) |
| With `sparse` | 14.8 (68) |
| With `sparse` and made-up marks | 13.9 (72) |

- **Swirl takes 10% less time.** That wins back more than real marks cost it (1.0 ms in the run before). With one run, part of it may be chance, but the old way took the same 16.4 ms as in that run.
- Everything at its usual settings passes 60 fps. Swirl (68), Contour (67), "like Van Gogh" (67) and size 0.6 (65) now have about as much to spare.

## Other people's pages

30 December 2026. A Chrome extension (`extension/`) paints three.js pages that know nothing of it. three.js announces every renderer to its developer tools, so nothing has to be found by guessing.

- **Versions.** Painter and page have to agree on what three.js does inside. With the painter on three.js 0.180, a page on 0.188 fails (`determinantAffine is not a function`). Three painters are enough: 0.170 for pages up to 0.171, 0.180 up to 0.181, and 0.188 from 0.182 on.
- **Older pages.** With a few stand-ins (`extension/src/older.ts`), the painter on 0.170 paints pages from 0.128 on. 0.125 does not work.

A small scene with shadows, copies and a custom shader, 480 x 270, Dabs, 34 frames in a browser without a GPU. The pages before 0.172 also had a texture and glass.

| The page's three.js | Tried | Bare canvas |
|---|---|---|
| 0.128 to 0.148 | 14 of the versions | 0.0-0.8% |
| 0.150 to 0.171 | all | 0.0-0.3% |
| 0.172 to 0.188 | all | 0.0-0.5% |

The extension itself, in Chromium (`tools/extension-check.mjs`), painted these without an error:

- pages on 0.170, 0.180 and 0.188, with effects, in a frame from another address, and with security rules that forbid everything but the page's own files
- a page that draws once and then stands still. It needs `Painterly.again`, or the canvas would stay almost bare
- three.js's own `games_fps` and `webgl_postprocessing_unreal_bloom`, and Jungle Trail, all untouched

What is not known:

- **Frame time on a real GPU.** Nothing was changed in how a frame is painted, so it should cost what `Painterly.paint` costs. Pages before 0.170 borrow every material's shader, which may cost more.
- Live sites, which the cloud machine could not reach, and Chrome's own question for access, which a script cannot answer.
- Pages that draw with WebGPU or in a worker have no scene to paint from; see "Any canvas". The painter also cannot tell a score drawn inside the 3D picture from the scene.

## Any canvas

30 December 2026. The extension now also paints games that three.js did not draw. It copies the page's largest canvas at the end of each frame, paints that picture alone, as for a shared window, and lays the result exactly over the canvas. Labels and buttons on top of the canvas stay sharp.

- **When to copy.** Browsers empty a WebGL canvas once it has been shown, so the copy has to happen in the same frame that the page draws. The page's draw calls tell whether there is anything new.
- **What worked**, in Chromium without a GPU, 640 x 360: small scenes in Babylon.js, PlayCanvas and Phaser, three.js 0.120, which is too old for the scene route, three.js's `WebGPURenderer` where it falls back to WebGL, plain WebGL and 2D canvases, one drawn by a worker, one that is drawn once and never again, one that is bordered, turned and scaled, and one that fills the screen.
- **What cannot work:** a canvas with pictures from another site on it, which Chrome lets nobody read. The original then stays, and the button says why.
- **Of canvases on top of each other** only the lowest is painted.
- **WebGPU is not known.** Chromium without a GPU shows and copies nothing but empty pictures of such a canvas, though the drawing itself is right. After 8 empty looks the original comes back. It has to be tried on a real GPU.
- How steadily it holds was not measured again. Nothing changed in how a picture is painted, so "Steadier paint from a finished picture" should apply: about as good as a scene when the camera turns, weaker when it walks.
- **Frame time has not been measured.** On top of painting it copies the game's picture between two WebGL contexts.

## Whole pages

29 December 2026, evening. The extension can paint any page, such as a newspaper: Chrome films the tab, and the painting covers it while clicks and scrolling go through.

- **It does not film itself.** Chrome's Element Capture films one element and leaves out what is not in it. Here that is the whole `<html>` element, and the painting is a popover, which browsers draw in a layer outside of it. Filming `<body>` works less well: the page's background goes missing, and on pages where the body is only as tall as the window, it goes missing after scrolling.
- **Chrome has to ask.** An extension can film a tab without a question (`tabCapture`), but that kind of film cannot be limited to an element, so it would show the painting.
- **Text.** At brush size 0.6, the default here, headlines can be read and body text cannot.
- **Looked at** in stills in Chromium without a GPU: a made-up news page, before and after scrolling, with a link clicked through the paint, and a dark page with no background of its own. The page is left as it was afterwards.
- **Real sites.** It works on news.google.com (Taylor, 29 December). On huffpost.com the popup came up without working buttons. The likely cause, reproduced on a made-up page: the popup waited for every frame on the page, and one that never finishes loading, as ads can do, held it up. The popup no longer waits. With that, huffpost.com is painted too, in Chromium without a GPU and with its ads and photos blocked.
- **Not known:** how it feels while scrolling, and frame time. The painting is always a little behind the page, because the film has to arrive first. Painting a shared screen took 22.5 ms on the M5 laptop before the search for motion got cheaper.
- A page's own full-screen dialogs open above the painting and stay unpainted. A site can forbid being filmed.

## Watercolor

30 December 2026. A ninth style: see-through washes on white paper. Edge darkening, pigment that settles in the paper and color as a density follow published work for 3D animation (Bousseau et al. 2006, Montesdeoca et al. 2017). There they are mostly filters over the picture. Here most of it is in the strokes, so it moves with the surfaces.

- **Each stroke is a wash.** Some dry with a dark edge, some are wet and soft, some have a bloom. Broad ones are solid, finer ones let 30-40% of what is below through.
- **Color is an amount of pigment.** More of it is deeper and richer, never gray. Lights are bare paper, and no dark is black.
- **Quiet places** are left almost entirely to the broad washes. With medium strokes there, skies and water looked like pebbles.
- **Shadow edges** are held (`hold`, as in Contour), because washes end crisply.
- **The painting that paints itself** suits it: a pencil sketch, then washes over it.

What went wrong first: gaps between washes came out as white holes, and then as gray patches, because mixing paper into a dark color is gray. A thinner wash of the same color hardly shows.

`tools/capture.mjs`, 480 x 270, scene and camera moving:

| Scene | Bare canvas | Strokes | Layers | Follows | Slide | Usual slip |
|---|---|---|---|---|---|---|
| Ballroom | 1.1% | 42,000 | 12.6 | 0.53 | 0.00 | 1.6° |
| Valley | 0.8% | 44,000 | 12.8 | 0.60 | 0.01 | 1.9° |
| Portrait | 0.2% | 31,000 | 14.2 | 0.62 | 0.00 | not measured |
| Garden | 3.5% | 42,000 | 9.8 | 0.36 | 0.02 | 0.7° |
| Garden, lowest quality, 640 x 360 | 5.4% | 17,000 | 8.8 | 0.37 | 0.02 | 1.1° |
| Ballroom, from the picture alone | 0.7% | 43,000 | 12.6 | 0.16 | 0.00 | 5.4° |

- "Bare" does not show as holes, because a thin wash lies there.
- The score follows the strokes only. The grain of the paper, its rough margin and the dark line along strong edges are worked out on the screen. The first two are meant to stay put, like a real sheet.
- Dabs in Ballroom and Glass, and Contour in Ballroom, are identical to the version before, pixel for pixel.
- **Frame time has not been measured on a real GPU.** On a CPU renderer, Ballroom at 640 x 360 takes as long as Dabs (1.02 s) and less than Swirl (1.49) and Contour (1.40). It has fewer strokes, but blends more see-through paint, which can weigh more on a real GPU, as it did with real brush marks. The speed test on the lab page now includes it.
- Still weak: clear glass gets a broken, jagged rim, or vanishes on a pale ground (one of the two in Flowers), and foregrounds without detail look slightly pebbled.

## Ideas, not yet tried

- Port to WebGPU. Compute shaders for updating strokes would not help speed much; see the timings above.

## References

- Meier 1996, strokes attached to 3D surfaces: https://www.cs.princeton.edu/courses/archive/fall00/cs597b/papers/meier96.pdf
- Lu et al. 2010, strokes carried by image motion: https://gfx.cs.princeton.edu/pubs/Lu_2010_IPS/lu_2010_ips.pdf
- Lu et al. 2013, RealBrush, painting with scanned strokes: https://pixl.cs.princeton.edu/pubs/Lu_2013_RPW/Lu_2013_RPW.pdf
- Anisotropic Kuwahara filter, 2009: https://diglib.eg.org/handle/10.2312/CGF.v28i7pp1955-1963
- Bousseau et al. 2006, watercolor for animation: https://artis.inrialpes.fr/Publications/2006/BKTS06
- Montesdeoca et al. 2017, edge- and paper-based watercolor effects: https://diglib.eg.org/handle/10.2312/npar2017a02, and its code: https://github.com/semontesdeoca/MNPR
