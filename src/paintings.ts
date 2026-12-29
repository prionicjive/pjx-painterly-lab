// Fetches a picture of a painting and studies it. `reference.ts` does the measuring, and needs no browser.
import { inside, study, type Study } from './reference.js';

/**
 * Study a painting, so that a scene can be painted like it. Give a picture's address, a file, or a loaded picture. A frame or a
 * plain margin around the painting is left out. Of a photograph with glare on it, or taken from an angle, crop a good part first.
 *
 * It takes up to about a second, so do it while loading. Or do it once and keep the result, which is plain data, as JSON.
 */
export async function studyPainting(from: string | Blob | ImageBitmap | HTMLImageElement | HTMLCanvasElement | OffscreenCanvas): Promise<Study> {
  if (typeof from === 'string') {
    const r = await fetch(from);
    if (!r.ok) throw new Error(`Could not load the painting (${r.status}).`);
    from = await r.blob();
  }
  const picture = await createImageBitmap(from);
  /** A part of the picture, as [left, top, right, bottom], scaled down to this height if it is higher. */
  const pixels = ([left, top, right, bottom]: readonly number[], high: number) => {
    const [w, h] = [right - left, bottom - top],
      k = Math.min(1, high / h, (2 * high) / w),
      width = Math.max(1, Math.round(w * k)),
      height = Math.max(1, Math.round(h * k)),
      g = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(picture, left, top, w, h, 0, 0, width, height);
    return g.getImageData(0, 0, width, height);
  };
  try {
    const { width, height } = picture;
    if (Math.min(width, height) < 100) throw new Error('The picture is too small to study.');
    const small = pixels([0, 0, width, height], 300),
      box = inside(small);
    return study(pixels(box.map((v, i) => (v * (i % 2 ? height / small.height : width / small.width))), 700));
  } finally {
    picture.close();
  }
}
