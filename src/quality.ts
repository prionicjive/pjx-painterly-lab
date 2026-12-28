// Keeps painting smooth on slower devices, by lowering the quality until frames arrive on time and raising it again when
// there is room.
//
//   const auto = new AutoQuality();
//   each frame:  painter.setQuality(LEVELS[auto.step(milliseconds, painter.settling)]);
//
// It only looks at how far apart frames are. That works in every browser, but it cannot see how much time is left over
// when frames wait for the display. So the only way to know whether a better level fits is to try it for a moment.
import { FULL_QUALITY, type Quality } from './painter.js';

/** From full quality down. Resolution goes first, because paint hides it best. Then strokes get broader and fewer. */
export const LEVELS: readonly Quality[] = [
  FULL_QUALITY,
  { pixels: 0.7, samples: 4, broader: 1, coverage: 1 },
  { pixels: 0.5, samples: 4, broader: 1.15, coverage: 1 },
  { pixels: 0.35, samples: 4, broader: 1.3, coverage: 0.95 },
  { pixels: 0.25, samples: 2, broader: 1.5, coverage: 0.9 },
];

/** What a page can offer: a fixed level, or one that follows the frame rate. */
export const QUALITY_NAMES = { auto: 'Auto', full: 'Full', medium: 'Medium', low: 'Low' };
export type QualityName = keyof typeof QUALITY_NAMES;
export const FIXED: Record<Exclude<QualityName, 'auto'>, number> = { full: 0, medium: 2, low: LEVELS.length - 1 };
/** Phones start in the middle, so that the first seconds are smooth too. They move up from there if they can. */
export const firstLevel = (): number => (matchMedia('(pointer: coarse)').matches ? 2 : 0);

const LATE = 1000 / 52, // slower than this is not smooth
  EARLY = 1000 / 72, // faster than this shows that there is time to spare, on displays that go past 60. After a failed try it is no proof
  HOPELESS = 60, // nothing but a very slow device is this slow, so there the lowest level stays
  WINDOW = 750, // judge this much time at once, in ms
  FIRST_WAIT = 4000, // how long to stay smooth before trying a better level, in ms
  TRIAL = 3000, // how long a better level must hold before the next one is tried
  PROVEN = 60_000, // and before slow frames there are taken for a change in the scene or the device
  LAST_WAIT = 240_000; // the longest that failed tries can stretch that to

export class AutoQuality {
  level: number;
  private times: number[] = [];
  private skip = 0;
  /** How long frames have been smooth at this level, and how long they must be before a better one is tried. */
  private smooth = 0;
  private wait = FIRST_WAIT;
  /** Time since the level was raised. Until it is well past, trouble means that the better level does not fit. */
  private raised = Infinity;
  /** Where the current run of lowering began, and how far apart frames were there. */
  private from: { level: number; ms: number } | null = null;
  /** How far apart frames are when something other than the painting holds them back. */
  private limit = 0;

  constructor(level = 0) {
    this.level = level;
    this.reset();
  }

  /** Start judging afresh, as after another scene or style, or when the page was hidden. The level stays. */
  reset(): void {
    this.forget(1000);
    this.smooth = 0;
    this.wait = FIRST_WAIT;
    this.raised = Infinity;
    this.from = null;
  }

  /** `ms`: time since the last frame, not shortened. `settling`: ignore this frame. Returns the level to paint at. */
  step(ms: number, settling = false): number {
    if (settling || this.skip > 0) {
      this.skip -= ms;
      this.times.length = 0;
      return this.level;
    }
    this.times.push(ms);
    const total = this.times.reduce((a, b) => a + b, 0),
      n = this.times.length;
    if (total < WINDOW || n < 5) return this.level;
    // Leave out the slowest tenth: a stutter now and then is not the painting's fault.
    const kept = this.times.sort((a, b) => a - b).slice(0, n - Math.ceil(n / 10));
    this.times = [];
    this.judge(kept.reduce((a, b) => a + b, 0) / kept.length, total);
    return this.level;
  }

  private judge(ms: number, total: number): void {
    if (ms < this.limit * 0.85) this.limit = 0; // whatever held frames back has gone
    this.raised += total;
    if (ms > Math.max(LATE, this.limit * 1.15)) {
      this.smooth = 0;
      if (this.raised < PROVEN) {
        // The better level did not fit. Wait longer before the next try, so that it does not keep going back and forth.
        this.raised = Infinity;
        this.wait = Math.min(LAST_WAIT, this.wait * 2);
        this.go(this.level + 1);
      } else if (this.level < LEVELS.length - 1) {
        this.from ??= { level: this.level, ms };
        this.go(this.level + (ms > LATE * 2 ? 2 : 1));
      } else if (this.from && ms < HOPELESS && ms > this.from.ms * 0.9) {
        // Even the lowest level is no faster, so the painting is not to blame: a battery saver that halves the frame
        // rate, a 50 Hz display, or a scene that is slow by itself. Go back to the better picture.
        this.limit = Math.max(ms, this.from.ms);
        this.go(this.from.level);
        this.from = null;
      }
      return;
    }
    this.from = null;
    this.smooth += total;
    if (this.level > 0 && this.raised > TRIAL && this.smooth > (ms < EARLY && this.wait === FIRST_WAIT ? 0 : this.wait)) {
      this.raised = 0;
      this.smooth = 0;
      this.go(this.level - 1);
    }
  }
  private go(level: number): void {
    this.level = Math.min(LEVELS.length - 1, Math.max(0, level));
    this.forget(150); // making the new textures takes a frame or two
  }
  private forget(ms: number): void {
    this.skip = ms;
    this.times.length = 0;
  }
}
