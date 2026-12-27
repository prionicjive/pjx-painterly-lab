# Technique notes (December 2026)

## Origin

Inspired by Taylor's painterly renderer in a 2004 Full Sail student game. It attached strokes to surfaces and angled them along the form. Its weaknesses: strokes re-scattered twice a second, popped as characters turned, and had no layering or paint thickness.

## Current approach

- Reads colour, position, surface direction and motion from each frame.
- Up to 65,000 strokes remember a spot in the world and ride with that surface. New ones appear only where coverage thins.
- Paint thickness, canvas texture and colour grading are post-processing.
- Styles: Dabs, Swirl, Knife, Dry.

## Prototype findings

- Pure post-processing (anisotropic Kuwahara) looks good in stills, but its texture slides over surfaces in motion.
- Slide score, 0 = moves with the surface, 1 = ignores it: post-processing 0.90-0.97, brushstrokes 0.37-0.53.
- Both take about 3-4 ms a frame at 1084 x 860 on an RTX 4080. Slower hardware is untested.

## Known weak spots

- Small faces turn to mush at the default brush size.
- Fast-moving limbs get ragged.
- Small brushes run out of strokes. At 16:9 and size 0.6, the pool is 97-99% full and bare canvas shows around the dancers.
- Every part of the picture gets the same brush size, near or far, so nothing stands out.

## Stroke measurements

27 December 2026, headless browser, camera still, after 40 steps of 1/15 s. "Shaded" is how many times strokes shade each pixel, on average. "Replaced" is new strokes per second as a share of all living ones.

| Scene, style, size | Shape | Broad / medium / fine slots used | Shaded | Replaced |
|---|---|---|---|---|
| Tabletop, Dabs, 1.0 | 16:9 | 97 / 81 / 64% | 18.0 | 2% |
| Valley, Dabs, 1.0 | 16:9 | 97 / 82 / 70% | 18.5 | 1% |
| Ballroom, Dabs, 1.0 | 16:9 | 95 / 88 / 80% | 19.4 | 45% |
| Ballroom, Dabs, 1.0 | 1.26:1 | 85 / 78 / 74% | 24.5 | not measured |
| Ballroom, Swirl, 0.9 | 16:9 | 98 / 95 / 87% | 38.7 | not measured |
| Ballroom, Dabs, 0.6 | 16:9 | 99 / 98 / 97% | 7.7 | not measured |

The low 7.7 is missing paint, not a saving.

## Ideas, not yet tried

- Finer strokes for faces and small shapes.
- Fuller layering. Three brush sizes are already drawn broad to fine; choosing where each belongs is still crude.
- Port to WebGPU, using compute shaders to update strokes.

## References

- Meier 1996, strokes attached to 3D surfaces: https://www.cs.princeton.edu/courses/archive/fall00/cs597b/papers/meier96.pdf
- Lu et al. 2010, strokes carried by image motion: https://gfx.cs.princeton.edu/pubs/Lu_2010_IPS/lu_2010_ips.pdf
- Anisotropic Kuwahara filter, 2009: https://diglib.eg.org/handle/10.2312/CGF.v28i7pp1955-1963

