// Scans of 16 real brush marks, made by tools/brush-marks.mjs. They are under the MIT
// license, whose notice in public/brushes/CREDITS.md has to stay with them.
import * as THREE from 'three';
import scans from './marks.webp?inline';

let picture: Promise<ImageBitmap> | null = null;

/** The scans as a texture: bristles in the first half, cover in the second. The picture is decoded once for all painters. */
export async function loadMarks(): Promise<THREE.Texture> {
  picture ??= (async () => {
    const text = atob(scans.slice(scans.indexOf(',') + 1)),
      bytes = Uint8Array.from(text, (c) => c.charCodeAt(0));
    return createImageBitmap(new Blob([bytes], { type: 'image/webp' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  })();
  const t = new THREE.Texture(await picture);
  t.flipY = false; // three.js cannot flip a decoded picture
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.needsUpdate = true;
  return t;
}
