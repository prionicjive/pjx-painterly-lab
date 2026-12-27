# Roadmap

Proposed 27 December 2026, before any renderer changes. Reasons marked "expected" have not been measured.

## First: quick wins, in order

1. **Measure properly.** Add GPU time per pass and a repeatable capture of all three scenes in motion, with the slide score. The earlier 3-4 ms and slide scores have no script in the repo. GPU timer queries work in Chrome and Edge on desktop, not in Firefox or Safari.
2. **Stop running out of strokes.** Size the pool to the picture and brush, and widen spacing evenly when it still falls short. This fixes the holes at small brush sizes and has to come before finer strokes, which need more slots.
3. **Put detail where it matters.** Add a finer layer for small shapes, and use broader strokes on large, quiet or distant areas. Choose using only what the renderer already reads: size on screen, depth, curvature and contrast. This targets mushy faces and the even, all-over texture.
4. **Turn strokes with their surface.** Position is carried in the world, but direction is stored on screen and eases towards the new flow over about 0.3 s. Storing it along the surface should steady turning figures (expected).
5. **Cut wasted work.**
   - Paint fewer broad strokes where finer ones will cover them. Each pixel is shaded about 19 times in Dabs and 39 in Swirl.
   - Shrink the surface data: 48 bytes a pixel now. Position can come from depth, and normals and motion fit smaller formats.
   - Try dropping 4x MSAA on the scene pass, since paint hides the edges it smooths.

## Next: larger work

- **Paint like a painter.** Lost and found edges, colour mixing between neighbouring strokes, deliberate light and shadow colour, and accents placed last. This is what would make the look distinctive.
- **Harder test scenes.** Real characters, foliage, textured rooms, transparency and photographs. The current scenes are all smooth primitives, so they flatter the effect.
- **Fast motion.** Shorter strokes or stretched births on fast limbs, and motion tracking for morph targets.
- **Quality levels.** Adjust stroke count and resolution to hold a frame time on laptops and phones.
- **Drop-in package.** `dispose()`, a small public API and a minimal example.
- **WebGPU port.** Compute shaders suit the stroke update, but the shaders would need rewriting. Decide after step 1 shows where the time goes: if drawing strokes dominates, compute alone will not help much.
