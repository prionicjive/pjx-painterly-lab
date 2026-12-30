// Lets the painter use a page's renderer from an older three.js than it was written for.
import * as THREE from 'three';

type Target = THREE.WebGLRenderTarget & { isWebGLMultipleRenderTargets?: boolean };

/** What older renderers look for on things that newer versions of three.js no longer have it on. `revision`: the page's. */
export function prepare(revision: number): void {
  Object.assign(THREE.Material.prototype, { onBuild() {} });
  Object.assign(THREE.Texture.prototype, { encoding: 3000 }); // LinearEncoding: leave the colors as they are
  Object.assign(THREE.InstancedBufferGeometry.prototype, { _maxInstanceCount: Infinity }); // or they draw none without attributes of their own
  // A copy asks to be sent to the GPU, also when it belongs to a render target and has nothing to send. Newer versions know that.
  if (revision < 138) {
    const { clone } = THREE.Texture.prototype;
    THREE.Texture.prototype.clone = function (this: THREE.Texture) {
      const t = clone.call(this);
      t.version = 0;
      return t;
    } as typeof clone;
  }
  // Ready-made parts of shaders that the page's version may not have yet, such as those for batches, come from ours.
  if (revision < 170)
    THREE.ShaderMaterial.prototype.onBeforeCompile = (shader) => {
      shader.vertexShader = included(shader.vertexShader);
      shader.fragmentShader = included(shader.fragmentShader);
    };
}
const included = (glsl: string): string =>
  glsl.replace(/^[ \t]*#include +<([\w./]+)>/gm, (_, name: keyof typeof THREE.ShaderChunk) => included(THREE.ShaderChunk[name] ?? ''));

/** `revision` is the page's, as in 170 for three.js 0.170. */
export function adapt(r: THREE.WebGLRenderer, revision: number): void {
  if (revision < 138) byHand(r);
  else if (revision < 162) {
    // Drawing into several textures at once had a class of its own, whose `texture` was a list.
    const set = r.setRenderTarget,
      read = r.readRenderTargetPixels;
    let reading = false;
    r.setRenderTarget = (target, ...rest) => {
      const t = target as Target | null;
      if (t && t.textures?.length > 1 && !t.isWebGLMultipleRenderTargets) {
        const { textures } = t;
        Object.defineProperty(t, 'texture', { get: () => (reading ? textures[0] : textures) });
        t.isWebGLMultipleRenderTargets = true;
      }
      set.call(r, target, ...rest);
    };
    r.readRenderTargetPixels = (...a) => {
      reading = true;
      try {
        read.apply(r, a);
      } finally {
        reading = false;
      }
    };
  }
  if (revision >= 138 && revision < 165) {
    // The place came first.
    const copy = r.copyFramebufferToTexture as (...a: unknown[]) => void;
    r.copyFramebufferToTexture = (...a: unknown[]) =>
      (a[0] as THREE.Texture | null)?.isTexture ? copy.call(r, a[1] ?? { x: 0, y: 0 }, a[0], a[2] ?? 0) : copy.apply(r, a);
  }
}

/** What these numbers of three.js mean to the GPU: the format of a texture in memory, by its format and the type of its numbers. */
const STORED: Record<string, string> = {
  '1023/1009': 'RGBA8',
  '1023/1015': 'RGBA32F',
  '1023/1016': 'RGBA16F',
  '1028/1016': 'R16F',
  '1030/1015': 'RG32F',
  '1033/1014': 'RGBA32UI',
};
const LINEAR = 1006;

/**
 * Before 0.138, some versions could draw into one texture only, and copying the canvas worked in another way in each. So both are done
 * here without three.js, which then finds the textures as if it had made them.
 */
function byHand(r: THREE.WebGLRenderer): void {
  const gl = r.getContext() as WebGL2RenderingContext,
    set = r.setRenderTarget,
    done = new WeakSet<THREE.WebGLRenderTarget>(),
    /** Makes three.js take a texture for ready. `fill` gives it its size, and perhaps its picture. */
    own = (t: THREE.Texture, fill: () => void): WebGLTexture => {
      const known = r.properties.get(t) as { __webglTexture?: WebGLTexture; __webglInit?: boolean; __version?: number };
      if (!known.__webglTexture) {
        const made = (known.__webglTexture = gl.createTexture()!);
        t.addEventListener('dispose', () => {
          gl.deleteTexture(made);
          (r.properties as unknown as { remove(t: object): void }).remove(t);
        });
      }
      known.__webglInit = true;
      known.__version = t.version;
      r.state.bindTexture(gl.TEXTURE_2D, known.__webglTexture);
      fill();
      const filter = t.magFilter === LINEAR ? gl.LINEAR : gl.NEAREST;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      r.state.unbindTexture();
      return known.__webglTexture;
    };

  r.setRenderTarget = (target, ...rest) => {
    // Only the painter's targets have this list.
    const all = target?.textures as THREE.Texture[] | undefined;
    if (!target || !all || done.has(target as THREE.WebGLRenderTarget)) return set.call(r, target as THREE.WebGLRenderTarget, ...rest);
    done.add(target as THREE.WebGLRenderTarget);
    const stored = all.map((t) => STORED[`${t.format}/${t.type}`]);
    all.forEach((t, i) => (t.internalFormat = (stored[i] ?? null) as typeof t.internalFormat));
    set.call(r, target as THREE.WebGLRenderTarget, ...rest); // makes the first
    if (all.length < 2) return;
    all.forEach((t, i) => {
      if (!i) return;
      const format = (gl as unknown as Record<string, number>)[stored[i]],
        made = own(t, () => gl.texStorage2D(gl.TEXTURE_2D, 1, format, target.width, target.height));
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, made, 0);
    });
    gl.drawBuffers(all.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
    target.addEventListener('dispose', () => all.slice(1).forEach((t) => t.dispose()));
  };

  const copy = r.copyFramebufferToTexture as (...a: unknown[]) => void;
  r.copyFramebufferToTexture = (...a: unknown[]) => {
    const t = a[0] as THREE.Texture | null;
    if (!t?.isTexture) return copy.apply(r, a);
    const { width, height } = t.image as { width: number; height: number },
      alpha = r.getContextAttributes()?.alpha;
    own(t, () => gl.copyTexImage2D(gl.TEXTURE_2D, 0, alpha ? gl.RGBA8 : gl.RGB8, 0, 0, width, height, 0));
  };
}
