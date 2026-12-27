// Pictures from outside three.js: a shared window or screen, a video, or a still. Used by both pages.
import * as THREE from 'three';
import { FrameReader } from './frame-reader';
import type { Painter, View } from './painter';

/** The most pixels to paint, so that a 4K window does not cost four times as much. */
export const MOST_PIXELS = 2.1e6;

export class Outside {
  /** True once for each new picture. */
  fresh = true;
  /** New pictures so far, with those the page was too busy to take. */
  arrived = 0;
  private shape = '';
  private closed = false;

  private constructor(
    readonly texture: THREE.Texture,
    readonly video?: HTMLVideoElement,
  ) {}

  get width(): number {
    return this.video ? this.video.videoWidth : (this.texture.image as HTMLImageElement).width;
  }
  get height(): number {
    return this.video ? this.video.videoHeight : (this.texture.image as HTMLImageElement).height;
  }
  /** True if the picture has a new shape since the last call. A shared window can be resized. */
  reshaped(): boolean {
    const shape = this.width + 'x' + this.height,
      changed = shape !== this.shape;
    this.shape = shape;
    return changed;
  }

  /** Stop sharing or playing, and free the picture. */
  close(): void {
    this.closed = true;
    this.texture.dispose();
    const v = this.video;
    if (!v) return;
    (v.srcObject as MediaStream | null)?.getTracks().forEach((t) => t.stop());
    v.pause();
    if (v.src) URL.revokeObjectURL(v.src);
  }

  private static async play(fill: (v: HTMLVideoElement) => void): Promise<Outside> {
    const video = document.createElement('video');
    video.muted = video.loop = video.playsInline = true;
    fill(video);
    await video.play();
    const it = new Outside(new THREE.VideoTexture(video), video);
    let seen = 0;
    const next: VideoFrameRequestCallback = (_, { presentedFrames }) => {
      it.fresh = true;
      if (seen) it.arrived += presentedFrames - seen;
      seen = presentedFrames;
      if (!it.closed) video.requestVideoFrameCallback(next);
    };
    video.requestVideoFrameCallback(next);
    return it;
  }

  /** Ask for a window, tab or screen. Null if the person changes their mind. `ended` runs if sharing is stopped elsewhere. */
  static async share(ended: (it: Outside) => void): Promise<Outside | null> {
    if (!navigator.mediaDevices?.getDisplayMedia)
      throw new Error('This browser cannot share a window. Try desktop Chrome or Edge.');
    let stream: MediaStream;
    try {
      // This page's own tab is left out, because painting itself would be a hall of mirrors.
      const ask = { video: { frameRate: 60 }, audio: false, selfBrowserSurface: 'exclude' };
      stream = await navigator.mediaDevices.getDisplayMedia(ask as DisplayMediaStreamOptions);
    } catch (e) {
      if ((e as Error).name === 'NotAllowedError') return null;
      throw e;
    }
    const it = await Outside.play((v) => (v.srcObject = stream));
    stream.getVideoTracks()[0].onended = () => ended(it);
    return it;
  }

  /** Open a video or picture file. */
  static async open(file: File): Promise<Outside> {
    const url = URL.createObjectURL(file);
    try {
      if (file.type.startsWith('video/')) return await Outside.play((v) => (v.src = url));
      const it = new Outside(await new THREE.TextureLoader().loadAsync(url));
      URL.revokeObjectURL(url);
      return it;
    } catch (e) {
      URL.revokeObjectURL(url);
      throw e;
    }
  }
}

/** Paints outside pictures, or shows them as they are when the view is 'scene'. */
export class OutsidePainter {
  private readonly plain = new THREE.Scene();
  private readonly flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly sheet = new THREE.MeshBasicMaterial({ toneMapped: false });

  constructor(
    private readonly r: THREE.WebGLRenderer,
    private readonly painter: Painter,
    readonly reader: FrameReader,
  ) {
    this.plain.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.sheet));
  }

  /** `always`: look for motion even if the picture is not new, so a speed test times the whole job. */
  paint(from: Outside, dt: number, view: View, split = 0.5, always = false): void {
    const fresh = from.fresh || always,
      { r, painter: p } = this;
    from.fresh = false;
    if (view !== 'scene') {
      p.paintFrame(this.reader.read({ picture: from.texture, fresh }, p.w, p.h), dt, view, split);
      return;
    }
    const kept = r.outputColorSpace;
    r.outputColorSpace = THREE.LinearSRGBColorSpace; // the picture is already in display colours
    if (this.sheet.map !== from.texture) {
      this.sheet.map = from.texture;
      this.sheet.needsUpdate = true;
    }
    r.setRenderTarget(null);
    r.render(this.plain, this.flat);
    r.outputColorSpace = kept;
  }
}
