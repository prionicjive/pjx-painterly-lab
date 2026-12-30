// The painter with one version of three.js, for a page that has its own copy of that version. `tools/build-extension.mjs` builds
// it once for each version in its list, and the page gets only the one that fits.
import * as THREE from 'three';
import { Painterly, STYLES } from '../../src/index.js';
import { adapt, prepare } from './older.js';
import type { Page } from './hook.js';

// The page's things were made by the page's own copy of three.js, so `instanceof` would say no to all of them. three.js marks
// what matters with a flag, which is the same in every copy.
// Classes are named one by one, so that the rest of three.js can be left out.
const FLAGS: [object | undefined, string][] = [
  [THREE.LOD, 'isLOD'],
  [THREE.ArrayCamera, 'isArrayCamera'],
  [THREE.PerspectiveCamera, 'isPerspectiveCamera'],
  [THREE.OrthographicCamera, 'isOrthographicCamera'],
  [THREE.Scene, 'isScene'],
  [THREE.Mesh, 'isMesh'],
  [THREE.InstancedMesh, 'isInstancedMesh'],
  [THREE.BatchedMesh, 'isBatchedMesh'],
  [THREE.SkinnedMesh, 'isSkinnedMesh'],
  [THREE.Points, 'isPoints'],
  [THREE.Sprite, 'isSprite'],
  [THREE.Line, 'isLine'],
  [THREE.Texture, 'isTexture'],
  [THREE.MeshBasicMaterial, 'isMeshBasicMaterial'],
  [THREE.ShadowMaterial, 'isShadowMaterial'],
  [THREE.ShaderMaterial, 'isShaderMaterial'],
  [THREE.RawShaderMaterial, 'isRawShaderMaterial'],
];
for (const [c, flag] of FLAGS)
  if (c) Object.defineProperty(c, Symbol.hasInstance, { value: (o: Record<string, unknown> | null) => o?.[flag] === true });

const page = (globalThis as unknown as { pjxPainterly?: Page }).pjxPainterly;
if (page) {
  prepare(page.status().three);
  page.load({ Painterly, STYLES, adapt });
}
