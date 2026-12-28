// Draws a scene the way many pages do, in several steps with blur by distance and glow, and paints over the result as
// `Painterly.paint` does. Only for the speed test and `tools/capture.mjs --effects`: the lab itself draws in one step.
import * as THREE from 'three';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import type { Frame, Painter } from './painter';
import { Steps } from './steps';

export class Effects {
  private readonly composer: EffectComposer;
  private readonly steps: Steps;
  private readonly page: THREE.FramebufferTexture;

  /** `focus`: how far away things are sharp. */
  constructor(
    private readonly r: THREE.WebGLRenderer,
    private readonly painter: Painter,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    focus: number,
  ) {
    const size = r.getDrawingBufferSize(new THREE.Vector2());
    this.composer = new EffectComposer(r);
    this.composer.setPixelRatio(1);
    this.composer.setSize(size.x, size.y);
    for (const pass of [
      new RenderPass(scene, camera),
      new BokehPass(scene, camera, { focus, aperture: 0.002, maxblur: 0.01 }),
      new UnrealBloomPass(size, 0.4, 0.5, 0.85),
      new OutputPass(),
    ])
      this.composer.addPass(pass);
    this.steps = new Steps(r);
    this.page = new THREE.FramebufferTexture(size.x, size.y);
    this.page.minFilter = this.page.magFilter = THREE.LinearFilter;
  }

  /** `drawn` runs when the page's own picture is on the canvas. */
  render(dt: number, paint = true, drawn = () => {}): void {
    const { r, painter, page } = this,
      tone = r.toneMapping;
    let known: Omit<Frame, 'picture'> | null = null;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    if (paint) this.steps.watch(() => this.composer.render(dt), (...a) => (known = painter.look(...a)));
    else this.composer.render(dt);
    r.toneMapping = tone;
    r.setRenderTarget(null);
    drawn();
    if (!known) return;
    r.copyFramebufferToTexture(page);
    painter.paintOver(page, known, dt);
  }

  dispose(): void {
    for (const pass of this.composer.passes) pass.dispose();
    this.composer.dispose();
    this.page.dispose();
  }
}
