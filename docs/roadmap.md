# Roadmap

Started 27 December 2026. Reasons marked "expected" have not been measured.

## First: quick wins, in order

1. **Measure properly. Done.** GPU time per pass on the lab page, and `tools/capture.mjs` for repeatable pictures and numbers.
2. **Stop running out of strokes. Done.** The pool now fits the picture and brush.
3. **Put detail where it matters. Done.** A finest brush goes on small shapes, and quiet areas get broader strokes. It is chosen from edges in colour, normals and depth, not from distance: a far-off crowd of small shapes still gets fine strokes.
4. **Turn strokes with their surface. Done.** Strokes slip less than half as far in angle on the dancers and no longer swap ends, but the paint pattern holds only about as well as before. See the technique notes.
5. **Draw strokes more cheaply.** Drawing them is more than half of a Dabs frame, and more in Swirl. On an M5 laptop, Dabs runs at 84 fps but Swirl at 52 and small brushes at 58. The goal is 60 for all of them.
   - Paint fewer broad strokes where finer ones will cover them. Each pixel now gets about 18 layers of paint in Dabs, and about twice that in Swirl.
   - Do less work per stroke: broad and medium strokes bend 18 points along the flow, fine and finest 10.
   - Shrink the surface data further: 32 bytes a pixel now. Every painted pixel reads it once per stroke. Position can come from depth.
   - Dropping 4x MSAA on the scene pass saves about 1 ms on an M5 laptop. Check edges before doing it.

## Next: larger work

- **Paint like a painter.** Lost and found edges, colour mixing between neighbouring strokes, deliberate light and shadow colour, and accents placed last. This is what would make the look distinctive.
- **Harder test scenes. Started.** Six ready-made models are on the lab page: a scanned face, a walking knight, flowers in glass, a chess set, a street and a lantern at night. Still missing: a realistic face with open eyes, a textured room, and dense foliage.
- **Fast motion.** On the dancers, about one stroke in seven is replaced every 1/6 s, because figures move across a counting grid that is fixed on the screen and crowded cells drop strokes. Shorter strokes or stretched births on fast limbs, and motion tracking for morph targets.
- **Paint any game.** It works from the screen alone, but paint slips on plain areas. See "Painting from a finished picture" in the technique notes. Next: time it on real GPUs, then try a plug-in for one engine, which can supply motion vectors and paint before the score bar and menus are drawn.
- **Quality levels.** Adjust stroke count and resolution to hold a frame time on laptops and phones.
- **Drop-in package.** `dispose()`, a small public API and a minimal example.
- **WebGPU port.** Not for speed: updating strokes, the part compute shaders suit, is only about 0.1 ms on an RTX 4080. Revisit it to fit projects that use `WebGPURenderer`. The shaders would need rewriting.
