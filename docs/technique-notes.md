# Technique notes (December 2026)

## Origin

Inspired by Taylor's painterly renderer in a 2004 Full Sail student game. It attached strokes to surfaces and angled them along the form. Its weaknesses: strokes re-scattered twice a second, popped as characters turned, and had no layering or paint thickness.

## Current approach

- Reads colour, position, surface direction and motion from each frame.
- Each stroke remembers a spot in the world and rides with that surface. New ones appear only where coverage thins. There are about 60,000-200,000, depending on the picture and brush.
- Paint thickness, canvas texture and colour grading are post-processing.
- Styles: Dabs, Swirl, Knife, Dry.

## Prototype findings

- Pure post-processing (anisotropic Kuwahara) looks good in stills, but its texture slides over surfaces in motion.
- Slide score, 0 = moves with the surface, 1 = stays put on the screen: post-processing 1.00, brushstrokes 0.00-0.02. This is from `tools/capture.mjs`, which tracks paint relief as the camera swings. The first prototype's scores (0.90-0.97 and 0.37-0.53) came from another method and do not compare.

## Known weak spots

- Fast-moving limbs get ragged.
- Brush size follows detail on screen, not distance, so a busy background gets as many fine strokes as the subject.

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

## Painting from a finished picture

27 December 2026, `tools/capture.mjs --given ...`, Dabs, 480 x 270. The painter is told less and less about the same scene. "Follows" is how closely the paint on a surface matches itself four frames earlier as the camera swings (1 = unchanged). "Slide" is as above.

| The painter gets | Ballroom, follows / slide | Tabletop, follows / slide | Valley, follows / slide |
|---|---|---|---|
| Full scene | 0.48 / 0.01 | 0.56 / 0.00 | 0.54 / 0.00 |
| Picture, depth and motion | 0.38 / 0.00 | 0.37 / 0.00 | 0.25 / 0.00 |
| Picture and depth | 0.07 / 0.08 | 0.11 / 0.60 | 0.14 / 0.09 |
| Picture only | 0.10 / 0.00 | 0.13 / 0.42 | 0.22 / 0.00 |

- A still looks nearly the same from the picture alone. Colour edges are enough to steer strokes and choose brushes. The canvas stays covered (0.1-0.3% bare).
- Motion is what is missed. Without it, the painter has to guess motion by comparing pictures, and plain areas (walls, a tabletop, water) give it nothing to compare. The paint there slips.
- The guess was typically 0.2-0.6 pixels a frame off, and 0.9-1.5 in the worst tenth, where the true motion was typically 0.7-1.1. These scenes are nearly untextured, so they are hard cases for it.
- Depth without motion does not help. A game that hands over motion vectors gets most of the way to the full scene.
- With low `follows`, slide says little: it only compares two weak matches.
- A real game works: 190 frames of FreeDoom, painted from its screen alone. The score bar and weapon get painted too, and small text becomes unreadable.
- Nothing here has been timed on a real GPU yet. The "Test the speed" button on `frames.html` does that.

## Frame time

27 December 2026, from the lab page's speed test. The laptop is a 15-inch MacBook Air (M5) at 1718 x 1222. The desktop has an RTX 4080 and ran at 1914 x 1097, the same number of pixels. "After" is with brush size by detail, above. The desktop has not been timed since, so both its tables are from before.

| Whole frame, ms (frames a second) | M5 before | M5 after | RTX 4080 before |
|---|---|---|---|
| Tabletop, Dabs | 11.8 (84) | 11.0 (91) | 2.5 (408) |
| Valley, Dabs | 11.5 (87) | 10.8 (92) | 2.7 (376) |
| Ballroom, Dabs | 12.5 (80) | 11.9 (84) | 2.6 (390) |
| Ballroom, Swirl | 21.1 (47) | 19.4 (52) | 4.4 (229) |
| Ballroom, Dabs, brush size 0.6 | 19.0 (53) | 17.2 (58) | 4.1 (243) |
| Ballroom, not painted | 1.9 (526) | 1.9 (530) | 0.5 (1905) |
| Ballroom, Dabs, no smoothing | 11.4 (88) | 11.3 (89) | 2.5 (404) |
| Ballroom, Dabs, half coverage | 8.6 (116) | 8.0 (125) | 1.9 (537) |
| Ballroom, Dabs, half the pixels | 8.8 (114) | 8.3 (120) | 2.0 (513) |

| RTX 4080 by pass, GPU ms | Scene | Surfaces | Flow | Update strokes | Draw strokes | Finish |
|---|---|---|---|---|---|---|
| Tabletop, Dabs | 0.35 | 0.24 | 0.10 | 0.11 | 1.50 | 0.02 |
| Valley, Dabs | 0.39 | 0.32 | 0.10 | 0.09 | 1.64 | 0.02 |
| Ballroom, Dabs | 0.33 | 0.26 | 0.12 | 0.11 | 1.60 | 0.03 |
| Ballroom, Swirl | 0.36 | 0.27 | 0.11 | 0.13 | 3.32 | 0.02 |

- Drawing strokes is about two thirds of a Dabs frame and four fifths of a Swirl frame. Nothing else is worth optimising first.
- Updating strokes takes about 0.1 ms, so moving that to compute shaders would not make frames noticeably faster.
- The laptop took four to five times as long as the desktop, so it sets the limit. Swirl (52 fps) and small brushes (58) still miss 60 fps (16.7 ms) there.
- Halving the pixels saves less than a third on both, so a good part of the cost is per stroke, not per pixel.

## Ideas, not yet tried

- Broader strokes with distance, so the background gives way to the subject.
- Port to WebGPU. Compute shaders for updating strokes would not help speed much; see the timings above.

## References

- Meier 1996, strokes attached to 3D surfaces: https://www.cs.princeton.edu/courses/archive/fall00/cs597b/papers/meier96.pdf
- Lu et al. 2010, strokes carried by image motion: https://gfx.cs.princeton.edu/pubs/Lu_2010_IPS/lu_2010_ips.pdf
- Anisotropic Kuwahara filter, 2009: https://diglib.eg.org/handle/10.2312/CGF.v28i7pp1955-1963

