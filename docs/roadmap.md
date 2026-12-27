# Roadmap

Started 27 December 2026. Reasons marked "expected" have not been measured.

## First: quick wins, in order

1. **Measure properly. Done.** GPU time per pass on the lab page, and `tools/capture.mjs` for repeatable pictures and numbers.
2. **Stop running out of strokes. Done.** The pool now fits the picture and brush.
3. **Put detail where it matters.** Add a finer layer for small shapes, and use broader strokes on large, quiet or distant areas. Choose using only what the renderer already reads: size on screen, depth, curvature and contrast. This targets mushy faces and the even, all-over texture.
4. **Turn strokes with their surface.** The slide score shows paint already stays put on surfaces as the camera moves. But direction is stored on screen and eases towards the new flow over about 0.3 s. Storing it along the surface should steady turning figures (expected).
5. **Cut wasted work.** On an M5 laptop, Dabs runs at 80 fps but Swirl at 47 and small brushes at 53.
   - Paint fewer broad strokes where finer ones will cover them. Each pixel now gets about 18 layers of paint in Dabs, and about twice that in Swirl.
   - Shrink the surface data further: 32 bytes a pixel now. Position can come from depth.
   - Do less work per stroke: every stroke bends 18 points along the flow, even the smallest.
   - Dropping 4x MSAA on the scene pass saves about 1 ms on an M5 laptop. Check edges before doing it.

## Next: larger work

- **Paint like a painter.** Lost and found edges, colour mixing between neighbouring strokes, deliberate light and shadow colour, and accents placed last. This is what would make the look distinctive.
- **Harder test scenes.** Real characters, foliage, textured rooms, transparency and photographs. The current scenes are all smooth primitives, so they flatter the effect.
- **Fast motion.** Shorter strokes or stretched births on fast limbs, and motion tracking for morph targets.
- **Quality levels.** Adjust stroke count and resolution to hold a frame time on laptops and phones.
- **Drop-in package.** `dispose()`, a small public API and a minimal example.
- **WebGPU port.** Compute shaders suit the stroke update, but the shaders would need rewriting. Decide after step 1 shows where the time goes: if drawing strokes dominates, compute alone will not help much.
