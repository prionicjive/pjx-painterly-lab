// Real GPU time for each part of a frame, from EXT_disjoint_timer_query_webgl2.
// Desktop Chrome and Edge have it. Firefox and Safari do not, and then `create` returns null.

/** What the painter calls as it works through a frame. */
export interface PassTimer {
  /** Everything from here until the next mark counts towards `name`. */
  mark(name: string): void;
  /** The frame is finished. */
  stop(): void;
}

interface TimerExtension {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

export class GpuTimer implements PassTimer {
  private readonly totals = new Map<string, number>();
  private pending: { name: string; query: WebGLQuery }[] = [];
  private open = false;
  private frames = 0;

  static create(gl: WebGL2RenderingContext): GpuTimer | null {
    const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as TimerExtension | null;
    return ext && new GpuTimer(gl, ext);
  }
  private constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly ext: TimerExtension,
  ) {}

  mark(name: string): void {
    this.close();
    const query = this.gl.createQuery();
    if (!query) return;
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, query);
    this.pending.push({ name, query });
    this.open = true;
  }
  stop(): void {
    this.close();
    this.frames++;
  }
  private close(): void {
    if (this.open) this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.open = false;
  }

  reset(): void {
    this.close();
    for (const p of this.pending) this.gl.deleteQuery(p.query);
    this.pending = [];
    this.totals.clear();
    this.frames = 0;
    this.gl.getParameter(this.ext.GPU_DISJOINT_EXT); // reading it clears any earlier interruption
  }

  /**
   * Average milliseconds a frame by pass, or null while results are still arriving. Call it from a later task than
   * the frames themselves. Throws if the GPU was interrupted, because the numbers are then meaningless.
   */
  read(): Record<string, number> | null {
    const gl = this.gl;
    while (this.pending.length && gl.getQueryParameter(this.pending[0].query, gl.QUERY_RESULT_AVAILABLE)) {
      const { name, query } = this.pending.shift()!;
      this.totals.set(name, (this.totals.get(name) ?? 0) + (gl.getQueryParameter(query, gl.QUERY_RESULT) as number));
      gl.deleteQuery(query);
    }
    if (gl.getParameter(this.ext.GPU_DISJOINT_EXT)) throw new Error('The GPU was interrupted. Please try again.');
    if (this.pending.length) return null;
    return Object.fromEntries([...this.totals].map(([name, ns]) => [name, ns / 1e6 / Math.max(1, this.frames)]));
  }
}
