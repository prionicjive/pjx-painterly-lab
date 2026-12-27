\# Technique notes (December 2026)



\## Origin

Inspired by Taylor's painterly renderer in a 2004 Full Sail student game. It attached strokes to surfaces and angled them along the form. Its weaknesses: strokes re-scattered twice a second, popped as characters turned, and had no layering or paint thickness.



\## Current approach

\- Reads colour, position, surface direction and motion from each frame.

\- Up to 65,000 strokes remember a spot in the world and ride with that surface. New ones appear only where coverage thins.

\- Paint thickness, canvas texture and colour grading are post-processing.

\- Styles: Dabs, Swirl, Knife, Dry.



\## Prototype findings

\- Pure post-processing (anisotropic Kuwahara) looks good in stills, but its texture slides over surfaces in motion.

\- Slide score, 0 = moves with the surface, 1 = ignores it: post-processing 0.90-0.97, brushstrokes 0.37-0.53.

\- Both take about 3-4 ms a frame at 1084 x 860 on an RTX 4080. Slower hardware is untested.



\## Known weak spots

\- Small faces turn to mush at the default brush size.

\- Fast-moving limbs get ragged.



\## Ideas, not yet tried

\- Finer strokes for faces and small shapes.

\- Layered painting: broad strokes first, detail on top.

\- Port to WebGPU, using compute shaders to update strokes.



\## References

\- Meier 1996, strokes attached to 3D surfaces: https://www.cs.princeton.edu/courses/archive/fall00/cs597b/papers/meier96.pdf

\- Lu et al. 2010, strokes carried by image motion: https://gfx.cs.princeton.edu/pubs/Lu\_2010\_IPS/lu\_2010\_ips.pdf

\- Anisotropic Kuwahara filter, 2009: https://diglib.eg.org/handle/10.2312/CGF.v28i7pp1955-1963

