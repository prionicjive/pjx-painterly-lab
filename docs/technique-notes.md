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
- Both take about 3-4 ms a frame at 1084 x 860 on an RTX 4080, before the pool was enlarged. Slower hardware is untested.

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

- The old pool was already slightly short at size 1. Filling it adds about 30% more paint there, and three times as much at 0.6. GPU cost of that is not measured yet.
- A 15-inch MacBook Air (M5) needs far more than the 16.7 ms that 60 fps allows at 1718 x 1222. The first test gave 38-44 ms for Dabs and 87 ms for Swirl, but it added up GPU timer queries that are not reliable on Apple GPUs. Treat those as rough until the reworked test is run there.
- Swirl shades each pixel about twice as often as Dabs, because its strokes are longer.

## Ideas, not yet tried

- Finer strokes for faces and small shapes.
- Fuller layering. Three brush sizes are already drawn broad to fine; choosing where each belongs is still crude.
- Port to WebGPU, using compute shaders to update strokes.

## References

- Meier 1996, strokes attached to 3D surfaces: https://www.cs.princeton.edu/courses/archive/fall00/cs597b/papers/meier96.pdf
- Lu et al. 2010, strokes carried by image motion: https://gfx.cs.princeton.edu/pubs/Lu_2010_IPS/lu_2010_ips.pdf
- Anisotropic Kuwahara filter, 2009: https://diglib.eg.org/handle/10.2312/CGF.v28i7pp1955-1963

