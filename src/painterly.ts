// The easy way in: paints a three.js scene in place of `renderer.render(scene, camera)`.
//
//   const painterly = new Painterly(renderer, { style: 'Swirl' });
//   renderer.setAnimationLoop(() => painterly.render(scene, camera));
//
// It looks after what every project would otherwise have to: the size of the picture, the time between frames, and how
// much work the device can manage. `Painter` does the painting.
import * as THREE from 'three';
import { Painter, STYLES, type BrushStyle, type PaintSettings, type StyleName } from './painter.js';
import { AutoQuality, FIXED, firstLevel, LEVELS, type QualityName } from './quality.js';

export interface PainterlyOptions {
  /** One of the ready-made styles, `Dabs` unless given, or your own. */
  style?: StyleName | BrushStyle;
  /** `auto`, the default, follows the frame rate. The others stay at one level. */
  quality?: QualityName;
  /** The most pixels to paint at full quality, 2.1 million unless given. A larger canvas gets a slightly softer painting. */
  maxPixels?: number;
}

export class Painterly {
  /** `auto` follows the frame rate, so choose another if you do not draw all the time. */
  quality: QualityName;
  private readonly painter: Painter;
  private readonly auto = new AutoQuality(firstLevel());
  private readonly size = new THREE.Vector2();
  private last = 0;
  private disposed = false;

  /** Throws if the device cannot render to float textures. Then go on using `renderer.render`. */
  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    { style = 'Dabs', quality = 'auto', maxPixels = 2.1e6 }: PainterlyOptions = {},
  ) {
    this.painter = new Painter(renderer);
    this.painter.followTone = true;
    this.painter.maxPixels = maxPixels;
    this.quality = quality;
    this.setStyle(style);
    document.addEventListener('visibilitychange', this.shown);
  }

  /** Brush, color and canvas settings. Change them at any time. */
  get settings(): PaintSettings {
    return this.painter.p;
  }

  /** Change to another style. The strokes already there take it on, so call `repaint` for a clean start. */
  setStyle(style: StyleName | BrushStyle): void {
    Object.assign(this.painter.p, typeof style === 'string' ? STYLES[style] : style);
    this.auto.reset();
  }

  /** Start again from a blank canvas, for example after switching to another scene. */
  repaint(): void {
    this.painter.repaint();
    this.auto.reset();
  }

  /**
   * Paint one frame, where `renderer.render` would have drawn it: on the canvas, or in the current render target, which
   * then receives display colors. `seconds` is the time since the last frame. Give it only to step at a fixed rate.
   */
  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera | THREE.OrthographicCamera, seconds?: number): void {
    if (this.disposed) throw new Error('This Painterly was disposed of.');
    if (!(camera instanceof THREE.PerspectiveCamera || camera instanceof THREE.OrthographicCamera))
      throw new Error('Painterly needs a PerspectiveCamera or an OrthographicCamera.');
    const { painter, renderer, size } = this,
      target = renderer.getRenderTarget(),
      now = performance.now(),
      ms = this.last ? now - this.last : 16;
    this.last = now;
    if (target) size.set(target.width, target.height);
    else renderer.getDrawingBufferSize(size);
    if (!size.x || !size.y) return; // a hidden canvas
    painter.setSize(size.x, size.y);
    painter.setQuality(LEVELS[this.quality === 'auto' ? this.auto.step(ms, painter.settling) : FIXED[this.quality]]);
    painter.render(scene, camera, seconds ?? ms / 1000, 'strokes', 0.5, target);
    renderer.setRenderTarget(target);
  }

  /** Free everything it keeps on the GPU, when you no longer need it. Your renderer and scenes are not touched. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    document.removeEventListener('visibilitychange', this.shown);
    this.painter.dispose();
  }

  /** Frames that were held back while the page was hidden say nothing about the device. */
  private readonly shown = (): void => this.auto.reset();
}
