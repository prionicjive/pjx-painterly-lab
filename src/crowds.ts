// Copies of an `InstancedMesh` that lie outside the view, left out of a draw.
//
// three.js draws all copies of a mesh or none. In a large world that is most of the work: in a forest whose plants come in
// tiles, more than half of the leaves belong to plants beside or behind the camera. Here the copies in view are put
// together in one buffer for the whole scene, filled once a frame, and stand in for all copies while the mesh is drawn. Their
// order stays the same, so the picture does too.
import * as THREE from 'three';

/** Numbers for each copy in the buffer: its matrix and its color. */
const EACH = 19;
/** With fewer corners than this, a copy is cheaper to draw than to look at. */
const WORTH = 100;

/** How much larger to take a copy whose corners are moved by a shader, such as leaves in the wind. */
const BENT = 1.5;

/** The buffer in the form that three.js wants for interleaved attributes, but on the GPU already. */
interface Shared {
  isInterleavedBuffer: true;
  isInstancedInterleavedBuffer: true;
  isGLBufferAttribute: true;
  buffer: WebGLBuffer;
  /** Newer versions of three.js ask it for the kind of its numbers. */
  array: Float32Array;
  type: number;
  elementSize: number;
  stride: number;
  meshPerAttribute: number;
  count: number;
  version: number;
}
/** What to draw a mesh with in this view. */
export interface Part {
  matrix: THREE.InstancedBufferAttribute;
  color: THREE.InstancedBufferAttribute | null;
  count: number;
}
interface Known {
  /** Middle and radius of each copy, before the mesh's own matrix. Null until its places stay the same for a frame. */
  balls: Float32Array | null;
  /** The shape's own middle and radius that they were worked out from. */
  ball: THREE.Sphere;
  /** All are in one place, so a shader has to spread them out, and nothing here says where. */
  heap: boolean;
  version: number;
  geometry: THREE.BufferGeometry;
  /** The view that `part` is for. */
  view: number;
  part: Part | null;
}

/** How many triangles, lines or points three.js counts for one copy. */
function size(g: THREE.BufferGeometry, group: { start: number; count: number } | null): number {
  const all = (g.index ?? g.attributes.position)?.count ?? 0,
    from = Math.max(0, g.drawRange.start, group?.start ?? 0),
    to = Math.min(all, g.drawRange.start + g.drawRange.count, group ? group.start + group.count : Infinity);
  return Math.max(0, to - from) / 3;
}

/** By how much a matrix stretches a ball at most, as three.js reckons it. */
const stretch = (m: ArrayLike<number>, i: number): number =>
  Math.max(Math.hypot(m[i], m[i + 1], m[i + 2]), Math.hypot(m[i + 4], m[i + 5], m[i + 6]), Math.hypot(m[i + 8], m[i + 9], m[i + 10]));

export class Crowds {
  /** False draws all copies, to compare the speed. */
  on = true;
  /** Triangles left out since this was last set to 0. */
  spared = 0;
  private readonly gl: WebGL2RenderingContext;
  private readonly info: THREE.WebGLInfo;
  private readonly canvas: EventTarget;
  private shared: Shared | null = null;
  /** three.js has seen the buffer in this context, so it can be put in place in the middle of a draw. */
  private seen = false;
  /** The surface pass has put a part of the buffer in place. */
  private placed = false;
  private data = new Float32Array(EACH * 1024);
  /** Numbers in `data`, and how many of them are on the GPU. */
  private top = 0;
  private sent = 0;
  private room = 0;
  private view = 0;
  private fresh = false;
  private readonly aimed = new THREE.Matrix4();
  private readonly planes = [0, 1, 2, 3].map(() => new THREE.Vector4());
  private readonly known = new WeakMap<THREE.InstancedMesh, Known>();
  /** Meshes that the surface pass found fit for this in the last frame, by scene, and the materials they had. */
  private readonly fit = new WeakMap<THREE.Object3D, Map<THREE.InstancedMesh, THREE.Material | THREE.Material[]>>();

  constructor(r: THREE.WebGLRenderer) {
    this.gl = r.getContext() as WebGL2RenderingContext;
    this.info = r.info;
    this.canvas = r.domElement;
    this.canvas.addEventListener('webglcontextlost', this.lost);
  }
  private readonly lost = (): void => {
    this.shared = null;
    this.seen = this.placed = false;
    this.room = this.sent = 0;
    this.view++;
  };
  dispose(): void {
    this.canvas.removeEventListener('webglcontextlost', this.lost);
    if (this.shared) this.gl.deleteBuffer(this.shared.buffer);
    this.lost();
  }

  /** The surface pass is about to `pick` what it draws. */
  begin(scene: THREE.Object3D, camera: THREE.Camera): void {
    this.fit.set(scene, new Map());
    this.aim(camera);
  }
  /** Look through this camera from now on. What was found out for the same view just before still holds. */
  private aim(camera: THREE.Camera): void {
    const m = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (this.fresh && m.equals(this.aimed)) {
      this.fresh = false;
      return;
    }
    this.fresh = false;
    this.aimed.copy(m);
    this.view++;
    this.top = this.sent = 0;
    // Only the four sides, which are the same for every kind of depth. What is behind the camera is outside of them too.
    const e = m.elements;
    this.planes.forEach((p, i) => {
      const row = i >> 1,
        s = i & 1 ? -1 : 1;
      p.set(e[3] + s * e[row], e[7] + s * e[row + 4], e[11] + s * e[row + 8], e[15] + s * e[row + 12]);
      p.divideScalar(Math.hypot(p.x, p.y, p.z) || 1);
    });
  }

  /**
   * The copies of this mesh that are in view, or null to draw it as it is. `bent`: its shader moves corners in its own way, so
   * leave room for that. `material`: what the page draws it with. Call `send` before drawing.
   */
  pick(scene: THREE.Object3D, o: THREE.InstancedMesh, bent: boolean, material: THREE.Material | THREE.Material[]): Part | null {
    const k = this.known.get(o),
      part = this.sort(o, bent);
    if (k?.balls) this.fit.get(scene)?.set(o, material);
    return part;
  }
  private sort(o: THREE.InstancedMesh, bent: boolean): Part | null {
    if (!this.on) return null;
    const g = o.geometry,
      at = o.instanceMatrix,
      tint = o.instanceColor,
      n = o.count;
    // A page that turns culling off says that the matrices do not tell where the copies are.
    if (!o.frustumCulled || n < 2 || o.morphTexture || size(g, null) * 3 < WORTH) return null;
    if (!at.isInstancedBufferAttribute || at.meshPerAttribute !== 1 || at.array.length < n * 16) return null;
    if (tint && (!tint.isInstancedBufferAttribute || tint.meshPerAttribute !== 1 || tint.array.length < n * 3)) return null;
    let k = this.known.get(o);
    if (!k || k.version !== at.version || k.geometry !== g) {
      // Copies that move all the time are not worth it.
      this.known.set(o, { balls: null, ball: new THREE.Sphere(), heap: false, version: at.version, geometry: g, view: this.view, part: null });
      return null;
    }
    if (k.view === this.view) return k.part;
    k.view = this.view;
    k.part = null;
    if (!g.boundingSphere) g.computeBoundingSphere();
    if (!k.balls || k.balls.length < n * 4 || !k.ball.equals(g.boundingSphere!)) {
      for (const name in g.attributes) {
        const a = g.attributes[name] as THREE.InstancedBufferAttribute & { data?: { isInstancedInterleavedBuffer?: boolean } };
        if (a.isInstancedBufferAttribute || a.data?.isInstancedInterleavedBuffer) return null; // these would need sorting out too
      }
      const { center: c, radius } = k.ball.copy(g.boundingSphere!),
        m = at.array;
      k.balls = new Float32Array(n * 4);
      k.heap = true;
      for (let i = 0; i < n; i++) {
        const j = i * 16;
        k.balls[i * 4] = m[j] * c.x + m[j + 4] * c.y + m[j + 8] * c.z + m[j + 12];
        k.balls[i * 4 + 1] = m[j + 1] * c.x + m[j + 5] * c.y + m[j + 9] * c.z + m[j + 13];
        k.balls[i * 4 + 2] = m[j + 2] * c.x + m[j + 6] * c.y + m[j + 10] * c.z + m[j + 14];
        k.heap &&= m[j + 12] === m[12] && m[j + 13] === m[13] && m[j + 14] === m[14];
        k.balls[i * 4 + 3] = radius * stretch(m, j);
      }
    }
    if (bent && k.heap) return null;
    // The planes as the mesh sees them.
    const e = o.matrixWorld.elements,
      wide = stretch(e, 0) * (bent ? BENT : 1),
      p: number[] = [];
    for (const q of this.planes)
      for (let c = 0; c < 16; c += 4) p.push(q.x * e[c] + q.y * e[c + 1] + q.z * e[c + 2] + q.w * e[c + 3]);
    const { balls } = k,
      start = this.top;
    if (this.data.length < start + n * EACH) {
      const more = new Float32Array(Math.max(this.data.length * 2, start + n * EACH));
      more.set(this.data.subarray(0, start));
      this.data = more;
    }
    const { data } = this,
      from = at.array,
      dye = tint?.array;
    let to = start;
    for (let i = 0; i < n; i++) {
      const x = balls[i * 4],
        y = balls[i * 4 + 1],
        z = balls[i * 4 + 2],
        r = -wide * balls[i * 4 + 3];
      if (
        p[0] * x + p[1] * y + p[2] * z + p[3] < r ||
        p[4] * x + p[5] * y + p[6] * z + p[7] < r ||
        p[8] * x + p[9] * y + p[10] * z + p[11] < r ||
        p[12] * x + p[13] * y + p[14] * z + p[15] < r
      )
        continue;
      for (let j = 0, s = i * 16; j < 16; j++) data[to + j] = from[s + j];
      if (dye) for (let j = 0; j < 3; j++) data[to + 16 + j] = dye[i * 3 + j];
      to += EACH;
    }
    const count = (to - start) / EACH;
    if (count === n) return null;
    this.top = to;
    // three.js notices a new place in the buffer only by a new attribute.
    const shared = this.buffer(),
      view = (width: number, offset: number) =>
        new THREE.InterleavedBufferAttribute(shared as unknown as THREE.InterleavedBuffer, width, start + offset) as unknown as THREE.InstancedBufferAttribute;
    return (k.part = { matrix: view(16, 0), color: tint && view(3, 16), count });
  }

  private buffer(): Shared {
    return (this.shared ??= {
      isInterleavedBuffer: true,
      isInstancedInterleavedBuffer: true,
      isGLBufferAttribute: true,
      buffer: this.gl.createBuffer()!,
      array: new Float32Array(0),
      type: this.gl.FLOAT,
      elementSize: 4,
      stride: EACH,
      meshPerAttribute: 1,
      count: 0,
      version: 0,
    });
  }

  /**
   * The surface pass is about to draw what it has `put` in place. three.js skips an attribute that it has not seen before, and then
   * draws every copy flat at the origin. It looks at a mesh only once in each of its own frames, and the page's shadows may have used
   * that up, so the first time a new one is begun.
   */
  meet(): void {
    if (this.seen || !this.placed) return;
    this.info.render.frame++;
    this.seen = true;
  }
  /** Bring what `pick` has collected to the GPU. */
  send(): void {
    const { gl, data, top, sent } = this;
    if (top === sent) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer().buffer);
    if (!sent || top > this.room) {
      // A new store each frame, so that the GPU need not finish the last one first.
      this.room = data.length;
      gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.STREAM_DRAW);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, top);
    } else gl.bufferSubData(gl.ARRAY_BUFFER, sent * 4, data, sent, top - sent);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    this.sent = top;
  }

  /** Draw only this part of a mesh until the function that comes back is called. */
  put(o: THREE.InstancedMesh, part: Part, surfaces = false): () => void {
    const { instanceMatrix, instanceColor, count } = o;
    o.instanceMatrix = part.matrix;
    o.instanceColor = part.color;
    o.count = part.count;
    this.placed ||= surfaces;
    return () => {
      o.instanceMatrix = instanceMatrix;
      o.instanceColor = instanceColor;
      o.count = count;
    };
  }

  /**
   * Runs `draw`, which draws `scene` as the page wants it, and leaves the same copies out there. Only the picture is spared, not
   * its shadows, because what is out of view can still cast one into it. `widen` gives the camera the view of the surface pass for a
   * moment. If that pass comes next, it can use the same buffer.
   */
  during(scene: THREE.Scene, camera: THREE.Camera, widen: () => () => void, draw: () => void): void {
    const last = this.fit.get(scene);
    this.fresh = false;
    if (!this.seen || !last?.size || scene.overrideMaterial) return draw();
    const undo: (() => void)[] = [],
      own = (o: THREE.Object3D, key: 'onBeforeRender' | 'onAfterRender') => {
        const f = Object.prototype.hasOwnProperty.call(o, key) ? o[key] : null;
        undo.push(() => {
          if (f) o[key] = f as never;
          else delete (o as Partial<THREE.Object3D>)[key];
        });
        return o[key] as (...a: unknown[]) => void;
      },
      begin = own(scene, 'onBeforeRender');
    let begun = false;
    scene.onBeforeRender = (...a: unknown[]) => {
      begin.apply(scene, a);
      if (begun || a[2] !== camera) return;
      begun = true;
      // Now everything is in its place for this frame.
      const narrow = widen();
      this.aim(camera);
      narrow();
      for (const [o, material] of last) {
        const part = o.material === material && this.sort(o, true);
        if (!part) continue;
        const before = own(o, 'onBeforeRender'),
          after = own(o, 'onAfterRender');
        let back: (() => void) | null = null;
        o.onBeforeRender = (...b: unknown[]) => {
          before.apply(o, b);
          if (b[2] !== camera) return; // a mirror's
          this.spared += size(o.geometry, b[5] as never) * (o.count - part.count);
          back = this.put(o, part);
        };
        o.onAfterRender = (...b: unknown[]) => {
          back?.();
          back = null;
          after.apply(o, b);
        };
      }
      this.send();
      this.fresh = true;
    };
    try {
      draw();
    } finally {
      for (const f of undo.reverse()) f();
    }
  }
}
