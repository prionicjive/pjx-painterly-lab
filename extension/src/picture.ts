// Paints what any canvas shows, with a three.js and a canvas of its own, laid exactly over the page's. The page's canvas goes on
// underneath, and still gets the mouse and the keys.
import * as THREE from 'three';
import { Painterly, STYLES } from '../../src/index.js';
import type { Page } from './hook.js';

/** What follows the page's canvas, so that the painting has the same shape and place. */
const SAME = ['zIndex', 'opacity', 'transform', 'transformOrigin', 'translate', 'rotate', 'scale', 'borderRadius', 'visibility', 'padding', 'borderWidth'] as const;

export class Cover {
  readonly painterly: Painterly;
  private readonly host = document.createElement('pjx-painting');
  private readonly canvas = document.createElement('canvas');
  private readonly renderer: THREE.WebGLRenderer;
  private readonly picture: THREE.CanvasTexture;
  private readonly style: CSSStyleDeclaration;
  private readonly under = new THREE.Vector3(1, 1, 1);
  private readonly fix = { x: 0, y: 0 };
  private painted = false;
  private looked = -Infinity;
  private size = '';

  constructor(private readonly of: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, powerPreference: 'high-performance' });
    this.painterly = new Painterly(this.renderer);
    const t = (this.picture = new THREE.CanvasTexture(of));
    t.generateMipmaps = false;
    t.minFilter = THREE.LinearFilter;
    t.premultiplyAlpha = true;
    this.style = getComputedStyle(of);
    this.host.attachShadow({ mode: 'closed' }).append(this.canvas); // so that the page does not find a second canvas
    this.canvas.style.cssText = 'display:block;width:100%;height:100%';
    this.host.style.cssText = 'all:initial;box-sizing:border-box;margin:0;border:0 solid transparent;pointer-events:none;display:none;overflow:hidden';
  }

  /** `fresh`: there is a new picture on the page's canvas. */
  frame(fresh: boolean): void {
    const { of, style: s, renderer, picture } = this,
      now = performance.now();
    if (!fresh && !this.painted) return;
    const box = [of.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight), of.clientHeight - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom)],
      size = [of.width, of.height].join();
    if (!of.width || !of.height || box[0] < 1 || box[1] < 1) return;
    let [w, h] = box;
    // The page may keep the shape of its picture, with bands beside it.
    if (s.objectFit !== 'fill') {
      const k = (s.objectFit === 'cover' ? Math.max : Math.min)(w / of.width, h / of.height);
      [w, h] = [of.width * k, of.height * k];
    }
    this.canvas.style.objectFit = s.objectFit;
    this.canvas.style.objectPosition = s.objectPosition;
    [w, h] = [Math.round(w * devicePixelRatio), Math.round(h * devicePixelRatio)];
    if (this.canvas.width !== w || this.canvas.height !== h) renderer.setSize(w, h, false);
    if (now - this.looked > 500) {
      this.looked = now;
      this.behind();
    }
    if (fresh) {
      if (size !== this.size) picture.dispose();
      this.size = size;
      picture.needsUpdate = true;
    }
    this.painterly.paintPicture(picture, { fresh, under: this.under });
    this.painted = true;
  }

  /** What shows through the canvas, if it is see-through. */
  private behind(): void {
    for (let e: Element | null = this.of; e; e = (e as Element).parentElement) {
      const [r, g, b, a = 1] = (getComputedStyle(e).backgroundColor.match(/[\d.]+/g) ?? []).map(Number);
      if (b === undefined || a < 0.5) continue;
      this.under.set(r, g, b).divideScalar(255);
      return;
    }
    this.under.set(1, 1, 1);
  }

  /** Lay it over the page's canvas, or take it away. Returns true if it has just gone on top of everything, the controls too. */
  show(on: boolean): boolean {
    const { of, host, style: s, fix } = this,
      to = host.style,
      set = (name: string, value: string) => to.getPropertyValue(name) !== value && to.setProperty(name, value);
    if (!on || !this.painted || !of.offsetWidth) {
      set('display', 'none');
      return false;
    }
    if (host.parentNode !== of.parentNode) of.after(host);
    set('display', 'block');
    for (const k of SAME) if (to[k] !== s[k]) to[k] = s[k];
    // A canvas that fills the screen by itself leaves everything else behind, unless that too is lifted to the top.
    const alone = document.fullscreenElement === of,
      lifted = alone && !host.hasAttribute('popover');
    if (alone !== host.hasAttribute('popover')) {
      if (alone) {
        host.popover = 'manual';
        host.showPopover();
      } else host.removeAttribute('popover');
    }
    const fixed = alone || s.position === 'fixed',
      { left, top, width } = of.getBoundingClientRect(),
      scale = width / of.offsetWidth || 1;
    set('position', fixed ? 'fixed' : 'absolute');
    set('width', `${of.offsetWidth}px`);
    set('height', `${of.offsetHeight}px`);
    set('left', `${of.offsetLeft + fix.x}px`);
    set('top', `${of.offsetTop + fix.y}px`);
    // Where that is counted from depends on the page, so look where it went.
    const at = host.getBoundingClientRect(),
      [x, y] = [(left - at.left) / scale, (top - at.top) / scale];
    if (Math.abs(x) + Math.abs(y) < 0.1) return lifted;
    fix.x += x;
    fix.y += y;
    set('left', `${of.offsetLeft + fix.x}px`);
    set('top', `${of.offsetTop + fix.y}px`);
    return lifted;
  }

  dispose(): void {
    this.host.remove();
    this.painterly.dispose();
    this.picture.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss(); // a page may have only so many
  }
}

(globalThis as unknown as { pjxPainterly?: Page }).pjxPainterly?.loadPicture({ Cover, STYLES });
