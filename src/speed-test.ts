// Times a fixed set of paintings on the GPU and lays the results out as a table.
import type { GpuTimer } from './gpu-timer';

export interface SpeedCase {
  name: string;
  /** Sets up the scene and brush, from a blank canvas. */
  setup(): void;
}

const STEP = 1 / 60,
  PER_REFRESH = 3, // several frames per screen refresh, so the GPU does not idle down
  WARM_UP = 180, // three seconds of painting fills the canvas
  MEASURED = 120;
const refresh = () => new Promise((done) => requestAnimationFrame(done));

export async function speedTest(
  cases: SpeedCase[],
  timer: GpuTimer,
  frame: (dt: number, timed: boolean) => void,
  progress: (text: string) => void,
): Promise<string> {
  const rows: [string, Record<string, number>][] = [];
  for (const c of cases) {
    progress(`Measuring ${c.name} (${rows.length + 1} of ${cases.length})…`);
    c.setup();
    timer.reset();
    for (let i = 0; i < WARM_UP + MEASURED; i++) {
      if (i % PER_REFRESH === 0) await refresh();
      frame(STEP, i >= WARM_UP);
    }
    let result = timer.read();
    for (const end = performance.now() + 5000; !result; result = timer.read()) {
      if (performance.now() > end) throw new Error('The GPU did not return its timings.');
      await refresh();
    }
    rows.push([c.name, result]);
  }
  const passes = Object.keys(rows[0][1]),
    line = (cells: string[]) => `| ${cells.join(' | ')} |`;
  return [
    line(['GPU ms a frame', 'Total', ...passes]),
    line(['---', '---', ...passes.map(() => '---')]),
    ...rows.map(([name, r]) =>
      line([name, ...[Object.values(r).reduce((a, b) => a + b, 0), ...passes.map((p) => r[p] ?? 0)].map((v) => v.toFixed(2))]),
    ),
  ].join('\n');
}
