// The controls, on top of the page.
import type { Painterly, PaintSettings } from '../../src/index.js';
import type { Settings } from './messages.js';

type Key = keyof PaintSettings;
const FIRST: [Key, string, number, number][] = [['size', 'Brush size', 0.6, 2.5]],
  // As on the lab page.
  MORE: [Key, string, number, number][] = [
    ['length', 'Stroke length', 0.4, 2.6],
    ['swirl', 'Swirl', 0, 1.5],
    ['relief', 'Thickness', 0, 2],
    ['coverage', 'Coverage', 0.15, 1.3],
    ['loose', 'Loose edges', 0, 24],
    ['vary', 'Color variety', 0, 1.5],
    ['variety', 'Stroke variety', 0, 1],
    ['sat', 'Color strength', 0, 2],
    ['mass', 'Flat values', 0, 1],
    ['tint', 'Light and shade tint', 0, 1],
    ['broken', 'Broken color', 0, 2],
    ['line', 'Outlines', 0, 1],
    ['lost', 'Lost edges', 0, 1],
    ['margin', 'Paper edge (watercolor)', 0, 60],
    ['calm', 'Calm background', 0, 1],
    ['streak', 'Streaked color', 0, 1],
    ['impasto', 'Heavy lights', 0, 1],
    ['accent', 'Accents', 0, 1],
    ['canvas', 'Canvas texture', 0, 1],
    ['repaint', 'Restlessness', 0, 2],
  ],
  QUALITY = { auto: 'Auto', full: 'Full', medium: 'Medium', low: 'Low' };

const CSS = `
:host { all: initial; }
[hidden] { display: none !important; }
.box { position: fixed; top: 12px; right: 12px; width: 232px; max-height: calc(100vh - 24px); overflow-y: auto; box-sizing: border-box; padding: 10px 12px 12px;
  border-radius: 12px; background: #17130fee; color: #f3ece2; font: 13px/1.4 system-ui, sans-serif; box-shadow: 0 6px 24px #0008; color-scheme: dark; user-select: none; }
.top { display: flex; align-items: center; gap: 8px; margin: -10px -12px 4px; padding: 10px 12px 6px; cursor: move; touch-action: none; }
.top b { flex: 1; font-size: 14px; }
.row { display: block; margin-top: 9px; }
.row span { display: flex; justify-content: space-between; }
.row i { opacity: .7; font-style: normal; }
input[type=range] { width: 100%; margin: 3px 0 0; accent-color: #e08a4a; }
button, select { font: inherit; color: inherit; background: #ffffff14; border: 1px solid #ffffff2b; border-radius: 7px; padding: 5px 8px; cursor: pointer; }
select { width: 100%; margin-top: 3px; }
select option { background: #17130f; }
button:hover { background: #ffffff26; }
:focus-visible { outline: 2px solid #e08a4a; outline-offset: 1px; }
.pair { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-top: 6px; }
.wide { width: 100%; margin-top: 6px; }
.pair button[aria-pressed=true] { background: #b5482e; border-color: #b5482e; }
summary { margin-top: 11px; cursor: pointer; }
small { display: block; margin-top: 9px; opacity: .7; font-size: 12px; }
`;

function make<K extends keyof HTMLElementTagNameMap>(tag: K, set: Record<string, string> = {}, ...inside: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  Object.assign(e, set);
  e.append(...inside);
  return e;
}

export class Panel {
  private readonly host = document.createElement('div');
  private readonly box = make('div', { className: 'box' });
  private readonly now = make('small');
  /** Bring one control up to date. */
  private readonly updates: (() => void)[] = [];
  private frames = 0;
  private time = 0;

  constructor(
    private readonly settings: Settings,
    private readonly styles: Record<string, Partial<PaintSettings>>,
    private readonly act: { change(what: Partial<Settings>): void; blank(): void; stop?(): void },
  ) {
    const root = this.host.attachShadow({ mode: 'open' }),
      sheet = new CSSStyleSheet();
    // Not a <style>, which strict pages forbid.
    sheet.replaceSync(CSS);
    root.adoptedStyleSheets = [sheet];
    root.append(this.box);
    this.build();
    // What happens on the controls is not for the game.
    for (const type of ['pointerdown', 'pointerup', 'pointermove', 'mousedown', 'mouseup', 'mousemove', 'click', 'dblclick', 'contextmenu', 'wheel', 'touchstart', 'touchmove', 'touchend', 'keydown', 'keyup', 'keypress'])
      this.host.addEventListener(type, (e) => e.stopPropagation());
    document.addEventListener('fullscreenchange', this.lift);
  }

  remove(): void {
    document.removeEventListener('fullscreenchange', this.lift);
    this.host.remove();
  }

  private build(): void {
    const { box, settings, act } = this,
      close = make('button', { textContent: 'Hide', title: 'Alt+P brings it back' }),
      top = make('div', { className: 'top' }, make('b', { textContent: 'Painterly' }), close),
      side = (name: string, on: boolean) => {
        const b = make('button', { textContent: name });
        b.onclick = () => this.set({ painted: on });
        this.updates.push(() => b.setAttribute('aria-pressed', String(settings.painted === on)));
        return b;
      };
    close.onclick = () => {
      this.set({ panel: false });
      this.show(false);
    };
    this.drag(top);
    const blank = make('button', { textContent: 'Paint it again' }),
      reset = make('button', { textContent: 'Reset sliders' });
    const stop = make('button', { textContent: 'Stop painting this page', className: 'wide' });
    stop.onclick = () => act.stop?.();
    blank.onclick = () => act.blank();
    reset.onclick = () => this.set({ tweaks: {} });
    box.append(
      top,
      make('div', { className: 'pair' }, side('Painted', true), side('Original', false)),
      this.pick('Style', Object.fromEntries(Object.keys(this.styles).map((k) => [k, k])), 'style'),
      ...FIRST.map((s) => this.slider(...s)),
      this.pick('Quality', QUALITY, 'quality'),
      make('details', {}, make('summary', { textContent: 'More' }), ...MORE.map((s) => this.slider(...s))),
      make('div', { className: 'pair' }, blank, reset),
      ...(act.stop ? [stop] : []),
      this.now,
      make('small', { textContent: /Mac/.test(navigator.platform) ? '⌥P hides this. ⌥O shows the original.' : 'Alt+P hides this. Alt+O shows the original.' }),
    );
    this.refresh();
  }

  private set(what: Partial<Settings>): void {
    this.act.change(what);
    this.refresh();
  }
  refresh(): void {
    for (const f of this.updates) f();
  }

  private pick(name: string, from: Record<string, string>, key: 'style' | 'quality'): HTMLElement {
    const s = make('select', {}, ...Object.entries(from).map(([value, textContent]) => make('option', { value, textContent })));
    s.onchange = () => {
      // Another style starts from its own values.
      this.set(key === 'style' ? { style: s.value, tweaks: {} } : { quality: s.value });
      s.blur(); // so that the keys go to the game again
    };
    this.updates.push(() => (s.value = this.settings[key]));
    return make('label', { className: 'row' }, make('span', { textContent: name }), s);
  }

  private slider(key: Key, name: string, min: number, max: number): HTMLElement {
    const i = make('input', { type: 'range', min: String(min), max: String(max), step: max > 5 ? '0.1' : '0.01' }),
      out = make('i');
    i.oninput = () => this.set({ tweaks: { ...this.settings.tweaks, [key]: +i.value } });
    i.onchange = () => i.blur();
    this.updates.push(() => {
      const v = this.settings.tweaks[key] ?? this.styles[this.settings.style]?.[key] ?? OTHER[key] ?? 0;
      i.value = String(v);
      out.textContent = (+v).toFixed(2);
    });
    return make('label', { className: 'row' }, make('span', {}, name, out), i);
  }

  private drag(by: HTMLElement): void {
    const { box } = this;
    by.onpointerdown = (e) => {
      if (e.target instanceof HTMLButtonElement) return;
      const { left, top } = box.getBoundingClientRect(),
        [x, y] = [e.clientX - left, e.clientY - top];
      by.setPointerCapture(e.pointerId);
      by.onpointermove = (m) => {
        const to = (v: number, most: number) => `${Math.max(0, Math.min(most, v))}px`;
        box.style.left = to(m.clientX - x, innerWidth - box.offsetWidth);
        box.style.top = to(m.clientY - y, innerHeight - 40);
        box.style.right = 'auto';
      };
      by.onpointerup = () => (by.onpointermove = null);
    };
  }

  show(on: boolean): void {
    if (!this.host.isConnected) document.documentElement.append(this.host);
    this.host.hidden = !on;
    this.box.hidden = !on;
    if (on) this.lift();
  }
  /** On top of everything, also of a game that fills the screen. */
  private readonly lift = (): void => {
    const { host } = this;
    if (host.hidden || !host.isConnected) return;
    host.popover = 'manual';
    if (host.matches(':popover-open')) host.hidePopover();
    host.showPopover();
  };

  /** Once per frame. `drew`: the page drew a new picture. */
  tick(ms: number, drew: boolean, painterly: Painterly): void {
    this.time += ms;
    if (drew) this.frames++;
    if (this.time < 1000) return;
    const fps = Math.round((this.frames * 1000) / this.time);
    this.now.textContent = this.frames ? `${fps} frames a second, quality ${painterly.level} of 5` : 'The page is standing still.';
    this.time = this.frames = 0;
  }
}

/**
 * Alt+P hides or shows the controls, and Alt+O switches between the painting and the original. By place, not by letter, because on
 * a Mac Alt turns them into other letters. Returns a function that ends it.
 */
export function shortcuts(settings: Settings, panel: () => Panel | null, change: (what: Partial<Settings>) => void, toggle: (on: boolean) => void): () => void {
  const pressed = (e: KeyboardEvent) => {
    if (!panel() || !e.altKey || e.ctrlKey || e.metaKey || e.repeat || (e.code !== 'KeyP' && e.code !== 'KeyO')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.code === 'KeyO') change({ painted: !settings.painted });
    else toggle(!settings.panel);
    panel()!.refresh();
  };
  window.addEventListener('keydown', pressed, true);
  return () => window.removeEventListener('keydown', pressed, true);
}

/** Settings that no style sets. */
export const OTHER: Partial<Record<Key, number>> = { canvas: 0.5, repaint: 0 };
