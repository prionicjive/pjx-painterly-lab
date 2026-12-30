// Runs in the page before its own scripts. It waits for three.js to announce a renderer, as it does for its developer tools,
// then asks for the painter and paints over each frame that the page has drawn.
import type * as THREE from 'three';
import type { Painterly, PaintSettings, QualityName, STYLES, StyleName } from '../../src/index.js';
import { IN, OUT, type FromPage, type Settings, type Status } from './messages.js';
import { OTHER, Panel } from './panel.js';

type Renderer = THREE.WebGLRenderer;
/** What a build of `painter.ts` brings. */
export interface Kit {
  Painterly: typeof Painterly;
  STYLES: typeof STYLES;
  adapt(r: Renderer, revision: number): void;
}
export interface Page {
  load(kit: Kit): void;
  status(): Status;
  /** Bring back the controls. */
  show(): void;
}

/** A page that has stopped drawing gets this many more milliseconds of painting, to fill the canvas. */
const FILL = 3000,
  /** The oldest three.js that was tried and works, as in 128 for 0.128. */
  OLDEST = 128,
  /** After this many errors in a row, leave the page alone. */
  ENOUGH = 3;

interface Seen {
  /** How often it drew on its canvas, and what it drew last. */
  drew: number;
  last: Parameters<Renderer['render']> | null;
}
const renderers = new Map<Renderer, Seen>(),
  settings: Settings = { painted: true, panel: true, style: 'Dabs', quality: 'auto', tweaks: {} };
let kit: Kit | null = null,
  asked = false,
  gpu = false, // the page has a WebGPU renderer
  busy = false, // painting, so what is drawn now is not the page's
  painterly: Painterly | null = null,
  painted: Renderer | null = null, // the one that `painterly` is for
  errors = 0,
  why = '',
  idle = 0, // milliseconds since the page last drew
  last = 0,
  panel: Panel | null = null;

const revision = (): number => parseInt((window as unknown as { __THREE__?: string }).__THREE__ ?? '') || 0,
  send = (message: FromPage) => document.dispatchEvent(new CustomEvent(OUT, { detail: JSON.stringify(message) }));

// ---- Finding three.js

interface Observed {
  isWebGPURenderer?: boolean;
  isScene?: boolean;
  domElement?: HTMLCanvasElement;
}
const tools = ((window as unknown as { __THREE_DEVTOOLS__?: EventTarget }).__THREE_DEVTOOLS__ ??= new EventTarget());
tools.addEventListener('observe', (e) => {
  const it = (e as CustomEvent<Observed & Partial<Renderer>>).detail;
  if (it?.isWebGPURenderer) gpu = true;
  if (!it?.domElement || !it.render || !it.getContext || !it.properties || it.isWebGPURenderer) return;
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
  if (asked) return;
  asked = true;
  if (revision() && revision() < OLDEST) {
    why = `Painting needs three.js 0.${OLDEST} or newer.`;
    return;
  }
  send({ painter: revision() });
  last = performance.now();
  mine = raf.call(window, end);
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
  if (!kit) return;
  busy = true;
  try {
    frame(ms);
    errors = 0;
  } catch (e) {
    if (++errors >= ENOUGH) {
      why = String((e as Error)?.message ?? e).slice(0, 200);
      console.warn('Painterly stopped painting this page:', e);
      leave();
    }
  } finally {
    busy = false;
  }
}

function frame(ms: number): void {
  if (why) return;
  const r = choose();
  if (r !== painted) {
    leave();
    if (!r) return;
    painted = r;
    begin(r);
  }
  if (!r || !painterly) return;
  if (!settings.painted || r.xr?.isPresenting) return painterly.follow(false);
  // In the first frame there is nothing to finish yet.
  if (painterly.finish()) idle = 0;
  else if ((idle += Math.min(100, ms)) < FILL) painterly.again();
  painterly.follow();
  panel?.tick(ms, idle === 0, painterly);
}

/** The renderer to paint: of those that draw on a canvas in the page, the one with the largest. */
function choose(): Renderer | null {
  let best: Renderer | null = null,
    most = 64 * 64; // smaller ones are icons and the like
  for (const [r, seen] of renderers) {
    const c = r.domElement;
    if (!seen.drew || !c.isConnected) continue;
    const size = c.clientWidth * c.clientHeight * (r === painted ? 1.2 : 1);
    if (size > most) [best, most] = [r, size];
  }
  return best;
}

const adapted = new WeakSet<Renderer>();
function begin(r: Renderer): void {
  if (!adapted.has(r)) kit!.adapt(r, revision());
  adapted.add(r);
  painterly = new kit!.Painterly(r);
  apply(true);
  idle = 0;
  nudge();
  panel ??= new Panel(settings, kit!.STYLES, { change, blank: () => painterly?.repaint() });
  panel.show(settings.panel);
}
/** Get a new picture from a page that draws only when something changes. */
function nudge(): void {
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
    painterly?.follow(false);
    painterly?.dispose();
  } catch {
    // The page may have thrown its renderer away.
  }
  painterly = painted = null;
}

// ---- What the person chose

function apply(style: boolean): void {
  if (!painterly || !kit) return;
  if (style) painterly.setStyle((settings.style in kit.STYLES ? settings.style : 'Dabs') as StyleName);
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
  status: () => ({
    state: why ? 'failed' : painterly ? (settings.painted ? 'painting' : 'original') : gpu && !renderers.size ? 'webgpu' : renderers.size && !kit ? 'loading' : 'waiting',
    three: revision(),
    why,
  }),
  show: () => toggle(true),
};
Object.defineProperty(globalThis, 'pjxPainterly', { value: page });
