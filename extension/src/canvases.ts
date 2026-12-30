// Finds every canvas that the page draws on, whatever it draws with, and tells when one has a new picture.

type Methods = Record<string, (...a: unknown[]) => unknown>;
interface Seen {
  /** What the page asked for, such as `webgl2`, or `worker` if a worker draws on it. */
  kind: string;
  context: object | null;
  drew: boolean;
  watched: boolean;
}

/** What changes the canvas, for each kind. The common ones are enough, because every frame has at least one of them. */
const GL = ['clear', 'drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements', 'blitFramebuffer', 'clearBufferfv'],
  DRAWS: Record<string, string[]> = {
    '2d': ['drawImage', 'putImageData', 'clearRect', 'fillRect', 'strokeRect', 'fill', 'stroke', 'fillText', 'strokeText'],
    webgpu: ['getCurrentTexture'],
    bitmaprenderer: ['transferFromImageBitmap'],
  };

export class Canvases {
  private readonly seen = new WeakMap<HTMLCanvasElement, Seen>();
  private all: WeakRef<HTMLCanvasElement>[] = [];

  /** `found` runs for each new canvas, unless `ours` says that it is not the page's. */
  constructor(
    private readonly found: () => void,
    private readonly ours: () => boolean,
  ) {
    const add = (c: HTMLCanvasElement, kind: string, context: object | null) => this.add(c, kind, context),
      { getContext, transferControlToOffscreen } = HTMLCanvasElement.prototype;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...a: Parameters<typeof getContext>) {
      const context = getContext.apply(this, a);
      if (context) add(this, String(a[0]), context);
      return context;
    } as typeof getContext;
    HTMLCanvasElement.prototype.transferControlToOffscreen = function (this: HTMLCanvasElement) {
      const there = transferControlToOffscreen.call(this);
      add(this, 'worker', null);
      return there;
    };
  }

  private add(c: HTMLCanvasElement, kind: string, context: object | null): void {
    if (this.seen.has(c) || this.ours()) return;
    this.seen.set(c, { kind, context, drew: false, watched: false });
    this.all.push(new WeakRef(c));
    this.found();
  }

  /** Those in the page now. */
  shown(): HTMLCanvasElement[] {
    this.all = this.all.filter((r) => r.deref());
    return this.all.map((r) => r.deref()!).filter((c) => c.isConnected);
  }

  kind(c: HTMLCanvasElement): string {
    return this.seen.get(c)?.kind ?? '';
  }

  /** Whether the page has drawn on it since the last call. The first call says yes for a canvas that keeps its picture. */
  drew(c: HTMLCanvasElement): boolean {
    const s = this.seen.get(c);
    if (!s) return false;
    if (!s.context) return true; // what a worker does cannot be seen
    if (!s.watched) this.watch(s);
    const { drew } = s;
    s.drew = false;
    return drew;
  }

  /** Only for the canvas to paint, so that nothing else gets slower. */
  private watch(s: Seen): void {
    const on = s.context as Methods,
      gl = s.kind.includes('webgl') ? (s.context as WebGL2RenderingContext) : null;
    s.watched = true;
    s.drew = !gl && s.kind !== 'webgpu';
    // A game may draw into textures only, and then there is nothing new on its canvas.
    let away = !!gl?.getParameter(gl.FRAMEBUFFER_BINDING);
    if (gl) {
      const bind = gl.bindFramebuffer;
      gl.bindFramebuffer = (target, buffer) => {
        if (target !== gl.READ_FRAMEBUFFER) away = !!buffer;
        bind.call(gl, target, buffer);
      };
    }
    for (const name of gl ? GL : (DRAWS[s.kind] ?? [])) {
      const draw = on[name];
      if (!draw) continue;
      on[name] = (...a) => {
        if (!away) s.drew = true;
        return draw.apply(on, a);
      };
    }
  }
}
