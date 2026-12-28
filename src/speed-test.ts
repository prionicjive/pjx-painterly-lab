// Times a fixed set of paintings. `src/speed-report.ts` lays the results out.
//
// The frame times come from drawing batches of frames and waiting for the GPU to finish each batch, so they hold on
// any machine. The split by pass comes from GPU timer queries. Do not trust it on Apple's GPUs: an M5 reported 11 ms
// for the scene pass with one brush and 21 ms with another, though that pass is the same for both.
import type { GpuTimer } from './gpu-timer';

export interface SpeedCase {
  /** Its full name, which makes sense alone. */
  name: string;
  /** The table it belongs in, and its name there. */
  group?: string;
  label?: string;
  /** Sets up the scene and brush, from a blank canvas. */
  setup(): void;
  /** Also split this one by pass, where the browser can. */
  split?: boolean;
}
export interface SpeedResult {
  frames: { group: string; label: string; ms: number }[];
  splits: { name: string; passes: Record<string, number> }[];
  /** Why the split by pass is missing or cut short, if it is. */
  note: string;
}
export interface SpeedRig {
  frame(dt: number, timed: boolean): void;
  /** Blocks until the GPU has finished everything asked of it. */
  finish(): void;
  timer: GpuTimer | null;
  progress(text: string): void;
}

const STEP = 1 / 30,
  WARM_UP = 90, // three seconds of painting fills the canvas
  PER_REFRESH = 3,
  BATCHES = 9,
  PER_BATCH = 8,
  SPLIT_FRAMES = 60;
const refresh = () => new Promise((done) => requestAnimationFrame(done));

/** The usual (median) frame time over several batches, in milliseconds. */
async function frameTime({ frame, finish }: SpeedRig): Promise<number> {
  const times: number[] = [];
  for (let b = 0; b < BATCHES; b++) {
    await refresh();
    finish();
    const start = performance.now();
    for (let i = 0; i < PER_BATCH; i++) frame(STEP, false);
    finish();
    times.push((performance.now() - start) / PER_BATCH);
  }
  return times.sort((a, b) => a - b)[BATCHES >> 1];
}

async function passTimes({ frame }: SpeedRig, timer: GpuTimer): Promise<Record<string, number>> {
  timer.reset();
  for (let i = 0; i < SPLIT_FRAMES; i++) {
    if (i % PER_REFRESH === 0) await refresh();
    frame(STEP, true);
  }
  for (const end = performance.now() + 5000; performance.now() < end; ) {
    await refresh();
    const result = timer.read();
    if (result) return result;
  }
  throw new Error('The GPU did not return its timings.');
}

export async function speedTest(cases: SpeedCase[], rig: SpeedRig): Promise<SpeedResult> {
  const frames: SpeedResult['frames'] = [],
    splits: SpeedResult['splits'] = [];
  let note = rig.timer ? '' : 'This browser cannot split the time by pass.';
  for (const [i, c] of cases.entries()) {
    rig.progress(`Measuring ${c.name} (${i + 1} of ${cases.length})…`);
    c.setup();
    for (let k = 0; k < WARM_UP; k++) {
      if (k % PER_REFRESH === 0) await refresh();
      rig.frame(STEP, false);
    }
    const ms = await frameTime(rig);
    frames.push({ group: c.group ?? '', label: c.label ?? c.name, ms });
    if (c.split && rig.timer && !note) {
      try {
        splits.push({ name: c.name, passes: await passTimes(rig, rig.timer) });
      } catch (e) {
        note = (e as Error).message; // the frame times still stand
      }
    }
  }
  return { frames, splits, note };
}
