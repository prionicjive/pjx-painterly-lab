// The easy way in: paints a three.js scene in place of `renderer.render(scene, camera)`.
//
//   const painterly = new Painterly(renderer, { style: 'Swirl' });
//   renderer.setAnimationLoop(() => painterly.render(scene, camera));
//
// If the page draws in several steps, such as with an `EffectComposer`, wrap all of them instead:
//
//   renderer.setAnimationLoop(() => painterly.paint(() => composer.render()));
//
// It looks after what every project would otherwise have to: the size of the picture, the time between frames, and how
// much work the device can manage. `Painter` does the painting.
import * as THREE from 'three';
import { FrameReader } from './frame-reader.js';
import { Painter, STYLES, type BrushStyle, type Frame, type PaintSettings, type StyleName } from './painter.js';
import { AutoQuality, FIXED, firstLevel, LEVELS, type QualityName } from './quality.js';
import type { Study } from './reference.js';
import { Steps } from './steps.js';

/** After painting from the picture alone, wait for this many frames with a scene before starting over with it. */
const SURE = 10;

export interface PainterlyOptions {
  /** One of the ready-made styles, `Dabs` unless given, your own, or what `studyPainting` found, to paint like that painting. */
  style?: StyleName | BrushStyle | Study;
  /** `auto`, the default, follows the frame rate. The others stay at one level. */
  quality?: QualityName;
  /** The most pixels to paint at full quality, 2.1 million unless given. A larger canvas gets a slightly softer painting. */
  maxPixels?: number;
  /** Return true for objects to leave as your scene shows them, such as a player's hands or things to pick up. All that is in them
   *  is left too. It is asked about every visible object in every frame, so keep it quick. */
  sharp?: (object: THREE.Object3D) => boolean;
}

export class Painterly {
  /** `auto` follows the frame rate, so choose another if you do not draw all the time. */
  quality: QualityName;
  private readonly painter: Painter;
  private readonly auto = new AutoQuality(firstLevel());
  private readonly size = new THREE.Vector2();
  private last = 0;
  // Only for `paint`:
  private steps: Steps | null = null;
  private reader: FrameReader | null = null;
  /** A copy of the canvas as the page drew it. */
  private canvas: THREE.FramebufferTexture | null = null;
  /** No scene was found behind the picture, so it is painted from the picture alone. */
  private blind = false;
  private sure = 0;
  private disposed = false;

  /** Throws if the device cannot render to float textures. Then go on using `renderer.render`. */
  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    { style = 'Dabs', quality = 'auto', maxPixels = 2.1e6, sharp }: PainterlyOptions = {},
  ) {
    this.painter = new Painter(renderer);
    this.painter.followTone = true;
    this.painter.maxPixels = maxPixels;
    this.painter.sharp = sharp ?? null;
    this.quality = quality;
    this.setStyle(style);
    document.addEventListener('visibilitychange', this.shown);
  }

  /** Brush, color and canvas settings. Change them at any time. */
  get settings(): PaintSettings {
    return this.painter.p;
  }

  /** Which objects to leave unpainted, or null to paint all. Change it at any time. */
  get sharp(): ((object: THREE.Object3D) => boolean) | null {
    return this.painter.sharp;
  }
  set sharp(test: ((object: THREE.Object3D) => boolean) | null) {
    this.painter.sharp = test;
  }

  /** Change to another style. The strokes already there take it on, so call `repaint` for a clean start. */
  setStyle(style: StyleName | BrushStyle | Study): void {
    const like = typeof style === 'object' && 'palette' in style ? style : null;
    Object.assign(this.painter.p, like ? like.style : typeof style === 'string' ? STYLES[style] : style);
    this.painter.palette = like && like.palette;
    this.auto.reset();
  }

  /**
   * How far the painting has come, 1 unless set. 0 is a charcoal sketch on bare canvas. In between, broad brushes come before fine
   * ones, patch by patch. Raise it a little on every frame, and the scene paints itself; lower it, and it comes undone.
   */
  get progress(): number {
    return this.painter.progress;
  }
  set progress(to: number) {
    this.painter.progress = Math.min(1, Math.max(0, to));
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
    if (!(camera instanceof THREE.PerspectiveCamera || camera instanceof THREE.OrthographicCamera))
      throw new Error('Painterly needs a PerspectiveCamera or an OrthographicCamera.');
    const { painter, renderer } = this,
      target = renderer.getRenderTarget(),
      ms = this.begin(target);
    if (!ms) return;
    if (this.blind) this.start(false);
    painter.render(scene, camera, seconds ?? ms / 1000, 'strokes', 0.5, target);
    renderer.setRenderTarget(target);
  }

  /**
   * Paint whatever `draw` puts on the canvas, in as many steps as it likes: effects, outlines, several scenes. It is drawn as
   * usual, then painted over, so the painting has the colors of the finished picture. The scene behind it is found by watching
   * what is drawn. If there is none, as with several views side by side, the picture alone is painted, less steadily. Draw
   * anything that should not be painted, such as buttons, after this. `seconds` is as for `render`.
   */
  paint(draw: () => void, seconds?: number): void {
    const { painter, renderer, size } = this;
    if (renderer.getRenderTarget()) throw new Error('Painterly.paint works only on the canvas, not in a render target.');
    const ms = this.begin(null);
    if (!ms) return draw();
    const steps = (this.steps ??= new Steps(renderer, painter.spare)),
      was = size.clone();
    let known: Omit<Frame, 'picture'> | null = null;
    const { drawn, found } = steps.watch(draw, (scene, camera, first) => {
      known = painter.look(scene, camera, first);
    });
    renderer.setRenderTarget(null);
    if (!drawn || !renderer.getDrawingBufferSize(size).equals(was)) return; // nothing new, or resized on the way
    this.sure = found ? this.sure + 1 : 0;
    if (!found !== this.blind && (!found || this.sure >= SURE || !painter.frame)) this.start(!found);
    const picture = this.copy(),
      dt = seconds ?? ms / 1000,
      // The page may draw in a part of its canvas, but the painting fills it.
      view = renderer.getViewport(new THREE.Vector4()),
      cut = renderer.getScissorTest(),
      whole = renderer.getSize(new THREE.Vector2());
    renderer.setViewport(0, 0, whole.x, whole.y);
    renderer.setScissorTest(false);
    if (known && !this.blind) painter.paintOver(picture, known, dt);
    else {
      this.reader ??= new FrameReader(renderer);
      painter.paintFrame(this.reader.read({ picture }, painter.w, painter.h), dt);
    }
    renderer.setRenderTarget(null);
    renderer.setViewport(view);
    renderer.setScissorTest(cut);
  }

  /** Fits the painter to what it will paint. Returns the milliseconds since the last frame, or 0 if there is nothing to paint on. */
  private begin(target: THREE.WebGLRenderTarget | null): number {
    if (this.disposed) throw new Error('This Painterly was disposed of.');
    const { painter, renderer, size } = this,
      now = performance.now(),
      ms = this.last ? Math.max(now - this.last, 0.01) : 16;
    this.last = now;
    if (target) size.set(target.width, target.height);
    else renderer.getDrawingBufferSize(size);
    if (!size.x || !size.y) return 0; // a hidden canvas
    painter.setSize(size.x, size.y);
    painter.setQuality(LEVELS[this.quality === 'auto' ? this.auto.step(ms, painter.settling) : FIXED[this.quality]]);
    return ms;
  }

  /** Change between painting a scene and painting a bare picture. Strokes of one mean nothing in the other. */
  private start(blind: boolean): void {
    this.blind = blind;
    this.reader?.reset();
    this.painter.repaint();
  }

  /** What is on the canvas now. */
  private copy(): THREE.Texture {
    const { renderer, size } = this,
      { width, height } = (this.canvas?.image ?? {}) as { width?: number; height?: number };
    if (width !== size.x || height !== size.y) {
      this.canvas?.dispose();
      const t = (this.canvas = new THREE.FramebufferTexture(size.x, size.y));
      t.minFilter = t.magFilter = THREE.LinearFilter;
      if (!renderer.getContextAttributes().alpha) {
        t.format = THREE.RGBFormat; // a copy may not have more channels than the canvas
        t.internalFormat = 'RGB8';
      }
    }
    renderer.copyFramebufferToTexture(this.canvas!);
    return this.canvas!;
  }

  /** Free everything it keeps on the GPU, when you no longer need it. Your renderer and scenes are not touched. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    document.removeEventListener('visibilitychange', this.shown);
    this.painter.dispose();
    this.reader?.dispose();
    this.canvas?.dispose();
  }

  /** Frames that were held back while the page was hidden say nothing about the device. */
  private readonly shown = (): void => this.auto.reset();
}
