// Runs in the page before its own scripts. It waits for three.js to announce a renderer, as it does for its developer tools,
// then asks for the painter and paints over each frame that the page has drawn. Anything else that draws on a canvas is painted
// from its finished picture.
import type * as THREE from 'three';
import type { Painterly, PaintSettings, QualityName, STYLES, StyleName } from '../../src/index.js';
import { Canvases } from './canvases.js';
import { IN, OUT, PICTURE, type FromPage, type Settings, type Status } from './messages.js';
import { OTHER, Panel } from './panel.js';
import type { Cover } from './picture.js';

type Renderer = THREE.WebGLRenderer;
/** What a build of `painter.ts` brings. */
export interface Kit {
  Painterly: typeof Painterly;
  STYLES: typeof STYLES;
  adapt(r: Renderer, revision: number): void;
}
/** What `picture.ts` brings, for canvases without a three.js scene. */
export interface PictureKit {
  Cover: typeof Cover;
  STYLES: typeof STYLES;
}
export interface Page {
  load(kit: Kit): void;
  loadPicture(kit: PictureKit): void;
  status(): Status;
  /** Bring back the controls. */
  show(): void;
}

/** A page that has stopped drawing gets this many more milliseconds of painting, to fill the canvas. */
const FILL = 3000,
  /** The oldest three.js that was tried and works, as in 128 for 0.128. */
  OLDEST = 128,
  /** After this many errors in a row, leave the page alone. */
  ENOUGH = 3,
  /** A canvas without a three.js scene has to be this large, in pixels of the page, or it is probably decoration. */
  LARGE = 200 * 150,
  /** Give up on a WebGPU canvas after looking this many times, once a second, at empty pictures. */
  EMPTY = 8;

interface Seen {
  /** How often it drew on its canvas, and what it drew last. */
  drew: number;
  last: Parameters<Renderer['render']> | null;
}
const renderers = new Map<Renderer, Seen>(),
  settings: Settings = { painted: true, panel: true, style: 'Dabs', quality: 'auto', tweaks: {} };
type Target = Renderer | HTMLCanvasElement;
let kit: Kit | null = null,
  pictureKit: PictureKit | null = null,
  busy = false, // painting, so what is drawn now is not the page's
  painterly: Painterly | null = null,
  painted: Target | null = null, // what `painterly` is for
  cover: Cover | null = null, // if that is a canvas
  largest: HTMLCanvasElement | null = null,
  searched = -Infinity,
  probed = 0, // when the picture was last looked at
  empty = 0,
  errors = 0,
  why = '',
  idle = 0, // milliseconds since the page last drew
  last = 0,
  panel: Panel | null = null;
const asked = new Set<number>(),
  /** What could not be painted. */
  failed = new Set<Target>();

const revision = (): number => parseInt((window as unknown as { __THREE__?: string }).__THREE__ ?? '') || 0,
  send = (message: FromPage) => document.dispatchEvent(new CustomEvent(OUT, { detail: JSON.stringify(message) })),
  isCanvas = (t: Target | null): t is HTMLCanvasElement => t instanceof HTMLCanvasElement;
/** Get a painter, once. */
function want(painter: number): void {
  if (asked.has(painter)) return;
  asked.add(painter);
  send({ painter });
}
/** Take a turn in each frame from now on. */
function start(): void {
  if (mine) return;
  last = performance.now();
  mine = raf.call(window, end);
}

const canvases = new Canvases(
  () => start(),
  () => busy,
);

// ---- Finding three.js

interface Observed {
  isWebGPURenderer?: boolean;
  domElement?: HTMLCanvasElement;
}
const tools = ((window as unknown as { __THREE_DEVTOOLS__?: EventTarget }).__THREE_DEVTOOLS__ ??= new EventTarget());
tools.addEventListener('observe', (e) => {
  const it = (e as CustomEvent<Observed & Partial<Renderer>>).detail;
  if (!it?.domElement || !it.render || !it.getContext || !it.properties || it.isWebGPURenderer || revision() < OLDEST) return;
  const r = it as Renderer,
    seen: Seen = { drew: 0, last: null },
    render = r.render;
  renderers.set(r, seen);
  r.render = function (this: Renderer, ...a) {
    if (!busy && !r.getRenderTarget()) {
      seen.drew++;
      seen.last = a;
    }
    return render.apply(r, a);
  };
  want(revision());
  start();
});

// ---- Running after the page in each frame

// The browser runs what waits for a frame in the order in which it was asked for. So each time the page asks, we ask again, and
// are always last. Asking within a frame is for the next one, and `end` asks for that after all of them.
const raf = window.requestAnimationFrame,
  stop = window.cancelAnimationFrame;
let mine = 0,
  within = false;
window.requestAnimationFrame = function requestAnimationFrame(f) {
  const id = raf.call(window, (now) => {
    within = mine > 0;
    f(now);
  });
  if (mine && !within) {
    stop.call(window, mine);
    mine = raf.call(window, end);
  }
  return id;
};

function end(now: number): void {
  within = false;
  mine = raf.call(window, end);
  const ms = now - last;
  last = now;
  busy = true;
  try {
    frame(ms);
    errors = 0;
  } catch (e) {
    const { name, message } = e as Error;
    if (++errors >= ENOUGH || name === 'SecurityError') {
      console.warn('Painterly stopped painting this page:', e);
      give(name === 'SecurityError' ? 'It draws with pictures from another site, which Chrome lets nobody read.' : String(message ?? e).slice(0, 200));
    }
  } finally {
    busy = false;
  }
}

/** Leave what is painted now alone from here on. A three.js scene gets another chance, as a bare picture. */
function give(reason: string): void {
  if (painted) failed.add(painted);
  why = isCanvas(painted) ? reason : '';
  errors = 0;
  searched = -Infinity;
  leave();
}

function frame(ms: number): void {
  const t = choose();
  if (t !== painted) {
    leave();
    if (!t) return;
    if (isCanvas(t) ? !pictureKit : !kit) return want(isCanvas(t) ? PICTURE : revision());
    painted = t;
    begin(t);
  }
  if (!t || !painterly) return;
  if (isCanvas(t)) {
    if (cover!.show(settings.painted)) panel?.show(settings.panel);
    if (!settings.painted) return;
    if (canvases.drew(t)) {
      idle = 0;
      probe(t);
      if (!painted) return;
    }
    else if ((idle += Math.min(100, ms)) >= FILL) return panel?.tick(ms, false, painterly);
    cover!.frame(idle === 0);
  } else {
    if (!settings.painted || t.xr?.isPresenting) return painterly.follow(false);
    // In the first frame there is nothing to finish yet.
    if (painterly.finish()) idle = 0;
    else if ((idle += Math.min(100, ms)) < FILL) painterly.again();
    painterly.follow();
  }
  panel?.tick(ms, idle === 0, painterly);
}

/**
 * Stop, and show the original, if Chrome does not hand over the picture. three.js only complains to the console then. A canvas with
 * a picture from another site on it may not be read, which can happen at any time. And not every GPU hands over what WebGPU has
 * drawn. A WebGL canvas has neither problem.
 */
function probe(c: HTMLCanvasElement): void {
  const kind = canvases.kind(c),
    now = performance.now();
  if (kind.includes('webgl') || now - probed < 1000) return;
  probed = now;
  small.clearRect(0, 0, 8, 8);
  small.drawImage(c, 0, 0, 8, 8);
  const { data } = small.getImageData(0, 0, 8, 8); // throws if it may not be read
  if (kind !== 'webgpu' || empty < 0) return;
  if (data.some((v) => v)) empty = -1;
  else if (++empty >= EMPTY) give('It draws with WebGPU, and Chrome hands over only empty pictures of it.');
}
let small = new OffscreenCanvas(8, 8).getContext('2d', { willReadFrequently: true })!;

/** What to paint: of all that draws on a canvas in the page, the largest. A three.js scene goes before a bare picture. */
function choose(): Target | null {
  let best: Target | null = null,
    most = 64 * 64; // smaller ones are icons and the like
  const theirs = new Set<HTMLCanvasElement>(),
    area = (c: HTMLCanvasElement) => c.clientWidth * c.clientHeight;
  for (const [r, seen] of renderers) {
    const c = r.domElement;
    if (failed.has(r)) continue;
    theirs.add(c);
    if (!seen.drew || !c.isConnected) continue;
    const size = area(c) * (r === painted ? 1.2 : 1);
    if (size > most) [best, most] = [r, size];
  }
  const now = performance.now();
  if (now - searched > 500 || (largest && !largest.isConnected)) {
    searched = now;
    largest = null;
    let size = LARGE;
    for (const c of canvases.shown()) {
      // Of several on top of each other, the lowest, because the painting would hide those below.
      if (theirs.has(c) || failed.has(c) || area(c) * (c === painted ? 1.2 : 1) <= size * 1.02) continue;
      [largest, size] = [c, area(c)];
    }
  }
  return largest && !theirs.has(largest) && area(largest) > (best ? most * 1.5 : 0) ? largest : best;
}

const adapted = new WeakSet<Renderer>();
function begin(t: Target): void {
  if (isCanvas(t)) {
    cover = new pictureKit!.Cover(t);
    ({ painterly } = cover);
    probed = empty = 0;
    small = new OffscreenCanvas(8, 8).getContext('2d', { willReadFrequently: true })!; // reading may be forbidden for good on the old one
  } else {
    if (!adapted.has(t)) kit!.adapt(t, revision());
    adapted.add(t);
    painterly = new kit!.Painterly(t);
  }
  why = '';
  apply(true);
  idle = 0;
  nudge();
  panel ??= new Panel(settings, styles()!, { change, blank: () => painterly?.repaint() });
  panel.show(settings.panel);
}
/** Get a new picture from a page that draws only when something changes. */
function nudge(): void {
  if (isCanvas(painted)) return void setTimeout(() => dispatchEvent(new Event('resize')), 250);
  const seen = painted && renderers.get(painted),
    r = painted,
    drew = seen?.drew;
  setTimeout(() => {
    if (!seen || seen.drew !== drew) return;
    dispatchEvent(new Event('resize')); // most of them listen for this
    if (seen.drew === drew && seen.last && r === painted) r!.render(...seen.last);
  }, 250);
}
function leave(): void {
  try {
    if (cover) cover.dispose();
    else {
      painterly?.follow(false);
      painterly?.dispose();
    }
  } catch {
    // The page may have thrown its renderer away.
  }
  painterly = painted = cover = null;
}

// ---- What the person chose

const styles = () => (kit ?? pictureKit)?.STYLES;
function apply(style: boolean): void {
  const all = styles();
  if (!painterly || !all) return;
  if (style) painterly.setStyle((settings.style in all ? settings.style : 'Dabs') as StyleName);
  Object.assign(painterly.settings, OTHER, settings.tweaks satisfies Partial<PaintSettings>);
  painterly.quality = settings.quality as QualityName;
}
function change(what: Partial<Settings>): void {
  Object.assign(settings, what);
  apply('style' in what || 'tweaks' in what);
  idle = 0;
  // A page that draws only when something changes would go on showing the painting.
  if (what.painted !== undefined) nudge();
  send({ save: settings });
}
document.addEventListener(IN, (e) => {
  const saved = (JSON.parse((e as CustomEvent<string>).detail) as { settings: Partial<Settings> | null }).settings;
  if (saved) Object.assign(settings, saved);
});

// Alt+P hides or shows the controls, and Alt+O switches between the painting and the original. By place, not by letter, because
// on a Mac Alt turns them into other letters.
window.addEventListener(
  'keydown',
  (e) => {
    if (!panel || !e.altKey || e.ctrlKey || e.metaKey || e.repeat || (e.code !== 'KeyP' && e.code !== 'KeyO')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.code === 'KeyO') change({ painted: !settings.painted });
    else toggle(!settings.panel);
    panel.refresh();
  },
  true,
);
function toggle(on: boolean): void {
  if (on) document.exitPointerLock(); // or there is no mouse to use them with
  change({ panel: on });
  panel?.show(on);
}

const page: Page = {
  load(k) {
    kit = k;
  },
  loadPicture(k) {
    pictureKit = k;
  },
  status: () => ({
    state: painterly ? (settings.painted ? 'painting' : 'original') : why ? 'failed' : largest || renderers.size ? 'loading' : 'waiting',
    flat: !!cover,
    three: revision(),
    why,
  }),
  show: () => toggle(true),
};
Object.defineProperty(globalThis, 'pjxPainterly', { value: page });
