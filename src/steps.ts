// Finds the scene behind a picture that a page draws in several steps, such as with effects, outlines or layers.
//
// While the page draws, every `renderer.render` is noted. Most are only steps: filters over the whole picture, shadows,
// mirrors, the scene once more as depths or masks. What is left is the scene as it is seen, and the camera that sees it.
import * as THREE from 'three';

export type Camera = THREE.PerspectiveCamera | THREE.OrthographicCamera;
/** One call of `renderer.render` that could be the scene as it is seen. */
interface Step {
  scene: THREE.Scene;
  camera: Camera;
  /** The how-manieth time this scene was drawn with this camera in this frame. */
  turn: number;
  /** How much was drawn: triangles, lines and points. */
  size: number;
  /** Pixels it was drawn at. */
  area: number;
  /** All of it was drawn in one stand-in material, as for a picture of the depths. */
  masked: boolean;
  /** Drawn straight on the canvas. */
  direct: boolean;
}

const same = (a: Step, b: Step): boolean => a.scene === b.scene && a.camera === b.camera && a.turn === b.turn;

export class Steps {
  /** The steps that show the scene, in the order they are drawn. All share one camera. */
  private plan: Step[] = [];

  /** `spare` runs one drawing of the scene, through any camera, and may leave out what cannot be seen. It returns how many triangles it left out. */
  constructor(
    private readonly r: THREE.WebGLRenderer,
    private readonly spare: (scene: THREE.Scene, camera: Camera, draw: () => void) => number = (_s, _c, draw) => (draw(), 0),
  ) {}

  /**
   * Runs `draw`, and calls `look` for each scene that makes up the picture; `first` is true for the first of them. As a rule
   * that is right after the page drew it, while everything is still in its place. Returns whether anything was drawn on the canvas
   * (`drawn`), and whether there was a scene to look at (`found`).
   */
  watch(
    draw: () => void,
    look: (scene: THREE.Scene, camera: Camera, first: boolean) => void,
  ): { drawn: boolean; found: boolean } {
    const { r, plan } = this,
      own = Object.prototype.hasOwnProperty.call(r, 'render'),
      render = r.render,
      steps: Step[] = [];
    let inside = 0, // mirrors and the like draw from within a draw
      drawn = false,
      next = 0, // of the plan
      filled = 0; // how many steps there were when something was last drawn at the size of the canvas
    r.render = (scene: THREE.Object3D, camera: THREE.Camera) => {
      const { info } = r,
        count = () => info.render.triangles + info.render.lines + info.render.points,
        before = info.autoReset ? 0 : count();
      // Also as a mirror sees it.
      const known = !inside && plan.some((s) => s.scene === scene),
        go = () => render.call(r, scene, camera);
      let spared = 0;
      inside++;
      try {
        if (known) spared = this.spare(scene as THREE.Scene, camera as Camera, go);
        else go();
      } finally {
        inside--;
      }
      if (inside) return;
      const target = r.getRenderTarget(),
        spans = this.spans(target),
        step = spans && this.uncut(target) ? this.judge(scene, camera, count() - before + spared) : null;
      drawn ||= !target;
      if (!target && spans) filled = steps.length + (step ? 1 : 0);
      if (!step) return;
      step.turn = steps.filter((s) => s.scene === step.scene && s.camera === step.camera).length;
      steps.push(step);
      if (!plan[next] || !same(plan[next], step)) return;
      const face = r.getActiveCubeFace(),
        level = r.getActiveMipmapLevel();
      inside++;
      try {
        look(step.scene, step.camera, next++ === 0);
      } finally {
        inside--;
        r.setRenderTarget(target, face, level);
      }
    };
    try {
      draw();
    } finally {
      if (own) r.render = render;
      else delete (r as Partial<THREE.WebGLRenderer>).render;
    }
    this.plan = this.choose(steps);
    // If the scene went into a texture that was then shown smaller than the canvas, its places are not those in the picture.
    if (this.plan.some((s) => !s.direct && steps.indexOf(s) >= filled)) this.plan = [];
    // The first frame, or the page has changed what it draws.
    if (this.plan.length && (!plan.length || next < plan.length))
      this.plan.forEach((s, i) => look(s.scene, s.camera, i === 0));
    return { drawn, found: this.plan.length > 0 };
  }

  /** Whether what is drawn now is laid out over all of the canvas or target. */
  private spans(target: THREE.WebGLRenderTarget | null): boolean {
    return this.whole(this.r.getCurrentViewport(new THREE.Vector4()), target);
  }
  /** Whether none of it is cut off, as for one half of a comparison. */
  private uncut(target: THREE.WebGLRenderTarget | null): boolean {
    const { r } = this;
    if (target) return !target.scissorTest || this.whole(target.scissor, target);
    return !r.getScissorTest() || this.whole(r.getScissor(new THREE.Vector4()).multiplyScalar(r.getPixelRatio()), null);
  }
  private whole(v: THREE.Vector4, target: THREE.WebGLRenderTarget | null): boolean {
    const size = new THREE.Vector2();
    if (target) size.set(target.width, target.height);
    else this.r.getDrawingBufferSize(size);
    return v.x < 2 && v.y < 2 && v.x + v.z > size.x - 2 && v.y + v.w > size.y - 2;
  }

  /** Null if this cannot be the scene as it is seen. */
  private judge(scene: THREE.Object3D, camera: THREE.Camera, size: number): Step | null {
    const flat = camera instanceof THREE.OrthographicCamera;
    if (!(scene instanceof THREE.Scene) || !(flat || camera instanceof THREE.PerspectiveCamera)) return null;
    if (camera instanceof THREE.ArrayCamera || (flat && size <= 2)) return null; // a filter is one or two triangles
    // It must have the shape of the canvas.
    const canvas = this.r.getDrawingBufferSize(new THREE.Vector2()),
      P = camera.projectionMatrix.elements;
    if (Math.abs((Math.abs(P[5] / P[0]) * canvas.y) / canvas.x - 1) > 0.03) return null;
    const target = this.r.getRenderTarget(),
      area = target ? target.width * target.height : canvas.x * canvas.y;
    return { scene, camera, turn: 0, size, area, masked: !!scene.overrideMaterial, direct: !target };
  }

  private choose(steps: Step[]): Step[] {
    // Each scene once: the fullest drawing of it, and the last of several alike, because earlier ones may be masks.
    const best = new Map<Camera, Map<THREE.Scene, Step>>();
    for (const s of steps) {
      let scenes = best.get(s.camera);
      if (!scenes) best.set(s.camera, (scenes = new Map()));
      const b = scenes.get(s.scene);
      if (!b || (b.masked && !s.masked) || (b.masked === s.masked && s.size >= b.size)) scenes.set(s.scene, s);
    }
    // Then the camera of the sharpest drawing: a mirror in the water has a texture of its own, as a rule a smaller one, and may
    // show more of the scene than the picture does. Of several alike, the one that sees the most. One without perspective often
    // only draws labels or a backdrop.
    let most: { deep: boolean; area: number; sum: number } | null = null,
      plan: Step[] = [];
    for (const [camera, scenes] of best) {
      const list = steps.filter((s) => scenes.get(s.scene) === s),
        it = {
          deep: camera instanceof THREE.PerspectiveCamera,
          area: Math.max(...list.map((s) => s.area)),
          sum: list.reduce((a, s) => a + s.size, 0),
        };
      if (most) {
        const sharper = it.area / most.area;
        if (it.deep !== most.deep ? most.deep : sharper < 0.9 || (sharper < 1.1 && it.sum <= most.sum)) continue;
      }
      [most, plan] = [it, list];
    }
    return plan;
  }
}
