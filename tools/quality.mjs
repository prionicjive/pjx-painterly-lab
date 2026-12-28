// Runs the automatic quality (src/quality.ts) against made-up devices, without painting anything, to see where it
// settles, how fast, and how often it changes its mind. Needs Node 22.18 or later, which reads TypeScript.
//
//   node tools/quality.mjs
import { registerHooks } from 'node:module';

// Only the numbers in painter.ts matter here, and it needs a browser to load.
registerHooks({
  resolve: (name, context, next) =>
    name === './painter.js'
      ? { url: 'data:text/javascript,export const FULL_QUALITY={pixels:1,samples:4,broader:1,coverage:1}', shortCircuit: true }
      : next(name, context),
});
const { AutoQuality, LEVELS } = await import('../src/quality.ts');

// Share of a full-quality frame that each level costs. Within 3 points of an M5 laptop's timings: about a tenth of a frame is
// the scene itself, 55% goes with the pixels and the rest with the number of strokes.
const COST = LEVELS.map((q) => 0.1 + 0.55 * q.pixels + (0.35 * q.coverage) / q.broader ** 2);
console.log('assumed cost by level:', COST.map((c) => c.toFixed(2)).join(' '));

const random = (() => {
  let s = 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
})();
/** `full`: ms of work at full quality, or a function of the time. `hz`: the display. `fixed`: ms that quality cannot save. */
function run(name, { full, hz = 60, fixed = 0, start = 0, seconds = 300, limit = 0 }) {
  const auto = new AutoQuality(start),
    slot = 1000 / hz,
    changes = [];
  let t = 0,
    settle = 0,
    late = 0,
    frames = 0;
  while (t < seconds * 1000) {
    const work = typeof full === 'function' ? full(t / 1000) : full,
      need = (fixed + work * COST[auto.level]) * (0.95 + 0.1 * random()) + (random() < 0.01 ? 25 : 0),
      // Frames wait for the display. When the work does not fit, some take one refresh more than others.
      slots = Math.max(1, Math.floor(need / slot) + (random() < (need / slot) % 1 && need > slot ? 1 : 0)),
      ms = Math.max(limit, slots * slot);
    t += ms;
    settle -= ms;
    frames++;
    if (ms > 25) late++;
    const was = auto.level;
    auto.step(ms, settle > 0);
    if (auto.level !== was) {
      changes.push(`${(t / 1000).toFixed(1)}s:${LEVELS.length - auto.level}`);
      if (LEVELS[was].broader !== LEVELS[auto.level].broader) settle = 1000;
    }
  }
  console.log(`${name.padEnd(46)} ends at ${LEVELS.length - auto.level}, ${((late / frames) * 100).toFixed(0)}% late, ${changes.length} changes: ${changes.slice(0, 14).join(' ')}`);
}
console.log('level 5 is full quality, 1 the lowest\n');
run('fast desktop', { full: 3 });
run('M5 laptop', { full: 10.5 });
run('older laptop', { full: 21 });
run('slow laptop', { full: 28 });
run('good phone, starting in the middle', { full: 14, start: 2 });
run('ordinary phone, starting in the middle', { full: 30, start: 2 });
run('slow phone, starting in the middle', { full: 60, start: 2 });
run('slow laptop with a 120 Hz display', { full: 24, hz: 120 });
run('fast phone with a 120 Hz display', { full: 12, hz: 120, start: 2 });
run('battery saver at 30 Hz', { full: 8, limit: 33.4 });
run('50 Hz display', { full: 8, hz: 50 });
run('scene that is slow by itself', { full: 6, fixed: 30 });
run('heavy for the first 60 s, light after', { full: (t) => (t < 60 ? 28 : 8) });
run('gets hot after 60 s', { full: (t) => (t < 60 ? 15 : 24) });
run('software rendering', { full: 900 });
