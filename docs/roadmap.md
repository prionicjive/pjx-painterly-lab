# Roadmap

Started 27 December 2026. Reasons marked "expected" have not been measured.

## First: quick wins, in order

1. **Measure properly. Done.** GPU time per pass on the lab page, and `tools/capture.mjs` for repeatable pictures and numbers.
2. **Stop running out of strokes. Done.** The pool now fits the picture and brush.
3. **Put detail where it matters. Done.** A finest brush goes on small shapes, and quiet areas get broader strokes. It is chosen from edges in colour, normals and depth, not from distance: a far-off crowd of small shapes still gets fine strokes.
4. **Turn strokes with their surface. Done.** Strokes slip less than half as far in angle on the dancers and no longer swap ends, but the paint pattern holds only about as well as before. See the technique notes.
5. **Draw strokes more cheaply. Goal met.** On an M5 laptop, Swirl went from 51 to about 81 fps and small brushes from 54 to about 74, against a goal of 60. What is left to try:
   - With small brushes, much of the cost is per stroke. **Started:** less data per stroke corner, fewer corners, and no repeated lookups where nothing moves took them from 62 to 72 fps, where later additions had slowed them again. See "Cheaper small brushes" in the technique notes. Later work slowed them to 58 fps, and "Small brushes, second round" brought them back to 69. The calmer backgrounds and accents took them to 60 again, and working out each stroke's look only once (`mLook`) brought them to 64. Empty slots and fully buried strokes are still worked out.
   - Dropping 4x MSAA on the scene pass saves about 1 ms on an M5 laptop. Check edges before doing it.

## Next: larger work

- **Paint like a painter. Started.** Four styles now try lost edges, broken colour, deliberate light and shade, stepped values and drawn outlines. All styles now also quiet the background and give the subject weight, with accents placed last. See "Weight on the subject" in the technique notes. On an M5 laptop every scene and style still passes 60 fps, with Swirl at 65.
- **Real brush marks. Built.** Strokes are cut from scans of real ones instead of noise. See "Real brush marks" in the technique notes. Next: time it on real GPUs, and perhaps a sheet of thick oil paint, whose ridges are higher.
- **New looks. Done.** The painter can follow a given painting, and a painting can paint itself, on the lab page and in the `Painterly` package. Wet paint was tried and left out. See "Like a painting, and painting itself" in the technique notes. Whole looks run at 70-75 fps on the M5 laptop.
- **Harder test scenes. Started.** Six ready-made models are on the lab page: a scanned face, a walking knight, flowers in glass, a chess set, a street and a lantern at night. Four built scenes add thin things, glass, smoke and strong light. Still missing: a realistic face with open eyes.
- **Scenes it was not made for. Started.** three.js's own example pages now paint with 0.25% bare canvas on average, against 3.2%. See "Unfamiliar scenes" in the technique notes. Next: time it on real GPUs, and try Firefox and Safari. Pages that draw in several steps, such as with an `EffectComposer`, now work too, with `Painterly.paint`.
- **Fast motion.** On the dancers, about one stroke in seven is replaced every 1/6 s, because figures move across a counting grid that is fixed on the screen and crowded cells drop strokes. Shorter strokes or stretched births on fast limbs, and motion tracking for morph targets.
- **Paint a real three.js game. Started.** Jungle Trail paints with only its `render` wrapped, at `/jungle.html`. See "A real game" in the technique notes. On its high setting the game runs at 65 fps alone, 39 painted and 47 painted at the lowest quality. Since then, plants out of view are left out of both drawings, which saved only about 1 ms (40 fps painted); see "Only the copies in view". On the M5 laptop no part of painting stands out: it adds about as much as in the lab's own scenes, and the game alone leaves under 1 ms to spare at 60 fps. So a painted game needs lighter game settings or a lower painting quality: with the game on "low" it reaches 59 fps painted, and 71 at the lowest painting quality. Next: make falling water carry its strokes, and try a third-person game.
- **Paint any game.** It works from the screen alone. Paint now holds on plain areas while the camera turns, and less well while it walks. See "Steadier paint from a finished picture" in the technique notes. Next: time it on real GPUs, then try a plug-in for one engine, which can supply motion vectors and paint before the score bar and menus are drawn.
- **Quality levels. Done on laptops.** Five levels, chosen from the frame rate. The lowest takes 65% less time on an M5 laptop. See "Quality that follows the device" in the technique notes. It holds level 5 on a Pixel 10a. Next: time phones.
- **Drop-in package. Done for scenes.** `Painterly` replaces one `renderer.render` call, or wraps all that a page draws, and installs from GitHub. See "Using it in another project" in the README. Not included yet: painting a bare picture or video. The LICENSE file reserves all rights, so nobody else may use it until that changes.
- **WebGPU port.** Not for speed: updating strokes, the part compute shaders suit, is only about 0.1 ms on an RTX 4080. Revisit it to fit projects that use `WebGPURenderer`. The shaders would need rewriting.
