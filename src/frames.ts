// The "Paint any window" page. It paints a shared window, a video or a picture from pixels alone. Its test scene can also
// hand the painter depth, motion or everything, to show what each one adds.
import * as THREE from 'three';
import { Blinkers, FrameReader, type Given } from './frame-reader';
import { GpuTimer } from './gpu-timer';
import { Painter, STYLES, type StyleName, type View } from './painter';
import { dancers } from './scenes';
import { speedTest, type SpeedCase } from './speed-test';
import './style.css';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const say = (t: string) => {
  $('msg').hidden = !t;
  $('msg').textContent = t;
};
const GIVEN: Record<Given, string> = {
  picture: 'Picture only',
  depth: 'Plus depth',
  motion: 'Plus motion',
  scene: 'Full scene',
};
const MOST_PIXELS = 2.1e6;

/** Pixels from outside: a video or shared window (which has a `video`), or a still picture. */
interface Source {
  texture: THREE.Texture;
  width(): number;
  height(): number;
  video?: HTMLVideoElement;
  /** True once for each new picture. */
  fresh: boolean;
}

function start(): void {
  const canvas = $<HTMLCanvasElement>('c');
  let renderer: THREE.WebGLRenderer, painter: Painter;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    painter = new Painter(renderer);
  } catch (e) {
    say('This needs WebGL 2 with float textures. ' + (e as Error).message);
    return;
  }
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const reader = new FrameReader(renderer),
    blinkers = new Blinkers(renderer, reader),
    camera = new THREE.PerspectiveCamera(42, 1, 0.05, 250),
    test = dancers();
  painter.filter = blinkers.filter;
  painter.scale = test.scale;
  let source: Source | null = null,
    view: View = 'strokes',
    style: StyleName = 'Dabs',
    time = 0,
    arrived = 0, // new pictures from the video since the live counter last changed
    manual = false;

  function size(): void {
    const box = $('stage').getBoundingClientRect(),
      dpr = Math.min(devicePixelRatio, 2);
    let w = box.width * dpr,
      h = box.height * dpr;
    if (source) {
      const a = source.width() / source.height();
      if (!(a > 0)) return;
      if (w / h > a) w = h * a;
      else h = w / a;
    }
    const k = Math.min(1, Math.sqrt(MOST_PIXELS / (w * h || 1)));
    w = Math.round(w * k);
    h = Math.round(h * k);
    if (w < 16 || h < 16 || (w === canvas.width && h === canvas.height)) return;
    renderer.setSize(w, h, false);
    painter.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  function tick(dt: number): void {
    if (source) {
      const fresh = source.fresh || manual; // the speed test looks for motion in every frame, new or not
      source.fresh = false;
      if (view === 'scene') blit(source.texture);
      else painter.paintFrame(reader.read({ picture: source.texture, fresh }, painter.w, painter.h), dt, view);
      return;
    }
    time += dt;
    test.tick(time);
    // Swing the camera gently from side to side.
    const at = new THREE.Vector3(...test.at),
      eye = new THREE.Vector3(...test.eye).sub(at).applyAxisAngle(camera.up, Math.sin(time * 0.25) * test.swing);
    camera.position.copy(at).add(eye);
    camera.lookAt(at);
    camera.updateMatrixWorld();
    painter.render(test.scene, camera, dt, view);
  }

  const plain = new THREE.Scene(),
    flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1),
    sheet = new THREE.MeshBasicMaterial({ toneMapped: false });
  plain.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), sheet));
  function blit(t: THREE.Texture): void {
    const kept = renderer.outputColorSpace;
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // the picture is already in display colours
    sheet.map = t;
    renderer.setRenderTarget(null);
    renderer.render(plain, flat);
    renderer.outputColorSpace = kept;
  }

  // Sources
  function use(next: Source | null): void {
    const old = source?.video;
    if (old) {
      (old.srcObject as MediaStream | null)?.getTracks().forEach((t) => t.stop());
      old.pause();
      if (old.src) URL.revokeObjectURL(old.src);
    }
    source?.texture.dispose();
    source = next;
    $('givenBox').hidden = !!next;
    $('test').setAttribute('aria-pressed', String(!next));
    reader.reset();
    painter.repaint();
    size();
    say('');
  }
  async function useVideo(fill: (v: HTMLVideoElement) => void): Promise<void> {
    const video = document.createElement('video');
    video.muted = video.loop = video.playsInline = true;
    fill(video);
    await video.play();
    const s: Source = {
      texture: new THREE.VideoTexture(video),
      width: () => video.videoWidth,
      height: () => video.videoHeight,
      video,
      fresh: true,
    };
    if ('requestVideoFrameCallback' in video) {
      let seen = 0;
      const next: VideoFrameRequestCallback = (_, { presentedFrames }) => {
        s.fresh = true;
        if (seen) arrived += presentedFrames - seen; // counts pictures this page was too busy to take, too
        seen = presentedFrames;
        if (!manual) size(); // a shared window can change shape
        if (source === s) video.requestVideoFrameCallback(next);
      };
      use(s);
      video.requestVideoFrameCallback(next);
    } else use(s);
  }
  $('share').onclick = async () => {
    if (!navigator.mediaDevices?.getDisplayMedia)
      return say('This browser cannot share a window. Try desktop Chrome or Edge.');
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 60 }, audio: false });
      stream.getVideoTracks()[0].onended = () => {
        if (source?.video?.srcObject === stream) use(null);
      };
      await useVideo((v) => (v.srcObject = stream));
    } catch (e) {
      if ((e as Error).name !== 'NotAllowedError') say('Could not share that window. (' + (e as Error).message + ')');
    }
  };
  const file = $<HTMLInputElement>('file');
  file.onchange = async () => {
    const f = file.files?.[0];
    file.value = '';
    if (!f) return;
    const url = URL.createObjectURL(f);
    try {
      if (f.type.startsWith('video/')) return await useVideo((v) => (v.src = url));
      const texture = await new THREE.TextureLoader().loadAsync(url),
        image = texture.image as HTMLImageElement;
      URL.revokeObjectURL(url);
      use({ texture, width: () => image.width, height: () => image.height, fresh: true });
    } catch (e) {
      URL.revokeObjectURL(url);
      say('Could not open that file. (' + ((e as Error).message || 'unknown format') + ')');
    }
  };
  $('test').onclick = () => use(null);

  // Controls
  function pick<K extends string>(id: string, names: Partial<Record<K, string>>, first: K, set: (k: K) => void): void {
    const all = (Object.entries(names) as [K, string][]).map(([k, name]) => {
      const b = document.createElement('button');
      b.textContent = name;
      b.id = id + '-' + k;
      b.setAttribute('aria-pressed', String(k === first));
      b.onclick = () => {
        for (const o of all) o.setAttribute('aria-pressed', String(o === b));
        set(k);
      };
      return b;
    });
    $(id).replaceChildren(...all);
  }
  const setGiven = (g: Given) => {
    blinkers.given = g;
    reader.reset();
    painter.repaint(); // strokes are kept in another space
  };
  const setStyle = (k: StyleName) => {
    style = k;
    Object.assign(painter.p, STYLES[k]);
    $<HTMLInputElement>('size').value = String(painter.p.size);
    painter.brushDirty = true;
    painter.repaint();
  };
  pick('given', GIVEN, blinkers.given, setGiven);
  pick<View>('view', { strokes: 'Painted', scene: 'Original' }, 'strokes', (v) => (view = v));
  pick<StyleName>('style', { Dabs: 'Dabs', Swirl: 'Swirl', Knife: 'Knife', Dry: 'Dry' }, style, setStyle);
  $<HTMLInputElement>('size').value = String(painter.p.size);
  $<HTMLInputElement>('size').oninput = (e) => (painter.p.size = +(e.target as HTMLInputElement).value);
  $('full').onclick = () => void $('stage').requestFullscreen();

  const gpu = GpuTimer.create(renderer.getContext() as WebGL2RenderingContext);
  $('measure').onclick = async () => {
    const button = $<HTMLButtonElement>('measure'),
      out = $('timings'),
      gl = renderer.getContext(),
      shared = source, // time this if there is one, with the brush as it is; otherwise the test scene
      kept = { view, style, given: blinkers.given, size: painter.p.size };
    button.disabled = manual = true;
    const one = (name: string, change: () => void): SpeedCase => ({
      name,
      split: true,
      setup() {
        view = 'strokes';
        setStyle('Dabs');
        change();
        time = 0;
      },
    });
    try {
      const show = (name: string): SpeedCase => ({
        name,
        split: true,
        setup() {
          view = 'strokes';
          reader.reset();
          painter.repaint();
        },
      });
      const tables = await speedTest(
        shared
          ? [show('Painted')]
          : [
              ...(Object.keys(GIVEN) as Given[]).map((g) => one(GIVEN[g], () => setGiven(g))),
              one('Not painted', () => (view = 'scene')),
            ],
        {
          frame(dt, timed) {
            if (source !== shared) throw new Error('The picture was closed during the test. Please try again.');
            painter.timer = reader.timer = timed ? gpu : null;
            tick(dt);
          },
          finish() {
            renderer.setRenderTarget(null);
            gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
          },
          timer: gpu,
          progress: (t) => (out.textContent = t),
        },
      );
      const what = shared
        ? `Your picture (${shared.width()} × ${shared.height()}), ${style}, size ${kept.size}`
        : 'Ballroom, Dabs';
      out.textContent = `${what}, painted at ${canvas.width} × ${canvas.height}\n\n${tables}`;
      if (shared)
        out.textContent +=
          '\n\nThis is painting alone. The game drawing itself and the browser capturing it are extra.';
    } catch (e) {
      out.textContent = (e as Error).message;
    }
    painter.timer = reader.timer = null;
    view = kept.view;
    if (!shared) {
      setStyle(kept.style);
      painter.p.size = kept.size;
      $<HTMLInputElement>('size').value = String(kept.size);
      setGiven(kept.given);
    }
    button.disabled = manual = false;
    size();
  };

  new ResizeObserver(() => {
    if (!manual) size();
  }).observe($('stage'));
  use(null);
  let last = 0,
    since = 0,
    painted = 0;
  renderer.setAnimationLoop((t) => {
    const dt = Math.min(0.1, (t - last) / 1000 || 0.016);
    last = t;
    if (manual) {
      since = t;
      painted = arrived = 0;
      return;
    }
    tick(dt);
    painted++;
    if (t - since < 1000) return;
    const rate = (n: number) => Math.round((n * 1000) / (t - since));
    $('rate').textContent =
      (source?.video ? `${rate(arrived)} new pictures a second arriving. ` : '') +
      `Painting ${rate(painted)} times a second.`;
    since = t;
    painted = arrived = 0;
  });
  // Handle for stepping frames in tests. Only on a local server.
  if (location.hostname === 'localhost')
    Object.assign(window, {
      frames: { THREE, renderer, painter, reader, blinkers, camera, tick, hold: (v: boolean) => (manual = v) },
    });
}
start();
