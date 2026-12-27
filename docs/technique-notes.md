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

- Small faces turn to mush at the default brush size.
- Fast-moving limbs get ragged.
- Every part of the picture gets the same brush size, near or far, so nothing stands out.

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

## Frame time

27 December 2026, from the lab page's speed test. The laptop is a 15-inch MacBook Air (M5) at 1718 x 1222. The desktop has an RTX 4080 and ran at 1914 x 1097, the same number of pixels.

| Whole frame, ms (frames a second) | M5 laptop | RTX 4080 |
|---|---|---|
| Tabletop, Dabs | 11.8 (84) | 2.5 (408) |
| Valley, Dabs | 11.5 (87) | 2.7 (376) |
| Ballroom, Dabs | 12.5 (80) | 2.6 (390) |
| Ballroom, Swirl | 21.1 (47) | 4.4 (229) |
| Ballroom, Dabs, brush size 0.6 | 19.0 (53) | 4.1 (243) |
| Ballroom, not painted | 1.9 (526) | 0.5 (1905) |
| Ballroom, Dabs, no smoothing | 11.4 (88) | 2.5 (404) |
| Ballroom, Dabs, half coverage | 8.6 (116) | 1.9 (537) |
| Ballroom, Dabs, half the pixels | 8.8 (114) | 2.0 (513) |

| RTX 4080 by pass, GPU ms | Scene | Surfaces | Flow | Update strokes | Draw strokes | Finish |
|---|---|---|---|---|---|---|
| Tabletop, Dabs | 0.35 | 0.24 | 0.10 | 0.11 | 1.50 | 0.02 |
| Valley, Dabs | 0.39 | 0.32 | 0.10 | 0.09 | 1.64 | 0.02 |
| Ballroom, Dabs | 0.33 | 0.26 | 0.12 | 0.11 | 1.60 | 0.03 |
| Ballroom, Swirl | 0.36 | 0.27 | 0.11 | 0.13 | 3.32 | 0.02 |

- Drawing strokes is about two thirds of a Dabs frame and four fifths of a Swirl frame. Nothing else is worth optimising first.
- Updating strokes takes about 0.1 ms, so moving that to compute shaders would not make frames noticeably faster.
- The laptop takes four to five times as long as the desktop, so it sets the limit. Swirl and small brushes miss 60 fps (16.7 ms) there.
- Halving the pixels saves less than a third on both, so a good part of the cost is per stroke, not per pixel.

## Ideas, not yet tried

- Finer strokes for faces and small shapes.
- Fuller layering. Three brush sizes are already drawn broad to fine; choosing where each belongs is still crude.
- Port to WebGPU. Compute shaders for updating strokes would not help speed much; see the timings above.

## References

- Meier 1996, strokes attached to 3D surfaces: https://www.cs.princeton.edu/courses/archive/fall00/cs597b/papers/meier96.pdf
- Lu et al. 2010, strokes carried by image motion: https://gfx.cs.princeton.edu/pubs/Lu_2010_IPS/lu_2010_ips.pdf
- Anisotropic Kuwahara filter, 2009: https://diglib.eg.org/handle/10.2312/CGF.v28i7pp1955-1963

