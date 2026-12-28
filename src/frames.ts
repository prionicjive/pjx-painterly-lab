// The "Paint any window" page. It paints a shared window, a video or a picture from pixels alone. Its test scene can also
// hand the painter depth, motion or everything, to show what each one adds.
import * as THREE from 'three';
import { Blinkers, FrameReader, type Given } from './frame-reader';
import { GpuTimer } from './gpu-timer';
import { MOST_PIXELS, Outside, OutsidePainter } from './outside';
import { Painter, STYLE_NAMES, STYLES, type StyleName, type View } from './painter';
import { AutoQuality, FIXED, firstLevel, LEVELS, QUALITY_NAMES, type QualityName } from './quality';
import { dancers } from './scenes';
import { showReport } from './speed-report';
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
    outside = new OutsidePainter(renderer, painter, reader),
    blinkers = new Blinkers(renderer, reader),
    camera = new THREE.PerspectiveCamera(42, 1, 0.05, 250),
    test = dancers();
  painter.filter = blinkers.filter;
  painter.scale = test.scale;
  const auto = new AutoQuality(firstLevel());
  let source: Outside | null = null,
    view: View = 'strokes',
    style: StyleName = 'Dabs',
    quality: QualityName = 'auto',
    time = 0,
    manual = false,
    search = true, // off only in the speed test
    compare = false; // the speed test paints the test scene, though a picture is shared

  function size(): void {
    const box = $('stage').getBoundingClientRect(),
      dpr = Math.min(devicePixelRatio, 2);
    let w = box.width * dpr,
      h = box.height * dpr;
    if (source) {
      const a = source.width / source.height;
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
    if (source && !compare) {
      if (!manual && source.reshaped()) size();
      outside.paint(source, dt, view, 0.5, manual ? search : undefined); // the speed test looks for motion in every frame, new or not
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

  // Sources
  function use(next: Outside | null): void {
    source?.close();
    source = next;
    $('givenBox').hidden = !!next;
    auto.reset();
    $('test').setAttribute('aria-pressed', String(!next));
    reader.reset();
    painter.repaint();
    size();
    say('');
  }
  $('share').onclick = async () => {
    try {
      const next = await Outside.share((it) => {
        if (source === it) use(null);
      });
      if (next) use(next);
    } catch (e) {
      say('Could not share that window. ' + (e as Error).message);
    }
  };
  const file = $<HTMLInputElement>('file');
  file.onchange = async () => {
    const f = file.files?.[0];
    file.value = '';
    if (!f) return;
    try {
      use(await Outside.open(f));
    } catch (e) {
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
    painter.repaint();
    auto.reset();
  };
  pick('given', GIVEN, blinkers.given, setGiven);
  pick<View>('view', { strokes: 'Painted', scene: 'Original' }, 'strokes', (v) => (view = v));
  pick<StyleName>('style', STYLE_NAMES, style, setStyle);
  pick<QualityName>('quality', QUALITY_NAMES, quality, (k) => {
    quality = k;
    auto.reset();
  });
  document.addEventListener('visibilitychange', () => auto.reset());
  $<HTMLInputElement>('size').value = String(painter.p.size);
  $<HTMLInputElement>('size').oninput = (e) => (painter.p.size = +(e.target as HTMLInputElement).value);
  $('full').onclick = () => void $('stage').requestFullscreen();

  const gpu = GpuTimer.create(renderer.getContext() as WebGL2RenderingContext);
  $('measure').onclick = async () => {
    const button = $<HTMLButtonElement>('measure'),
      out = $('timings'),
      report = $('report'),
      gl = renderer.getContext(),
      shared = source, // time this if there is one, with the brush as it is; otherwise the test scene
      kept = { view, style, given: blinkers.given, size: painter.p.size };
    button.disabled = manual = true;
    painter.setQuality(LEVELS[0]);
    report.replaceChildren();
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
      const show = (name: string, split = false, change = () => {}): SpeedCase => ({
        name,
        split,
        setup() {
          view = 'strokes';
          search = true;
          compare = false;
          change();
          reader.reset();
          painter.repaint();
        },
      });
      const result = await speedTest(
        shared
          ? [
              show('Painted', true),
              show('Without looking for motion', false, () => (search = false)),
              show('Test scene instead, same size and brush', false, () => {
                compare = true;
                blinkers.given = 'scene';
                time = 0;
              }),
            ]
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
        ? `Your picture (${shared.width} × ${shared.height}), ${style}, size ${kept.size}`
        : 'Ballroom, Dabs';
      out.textContent = '';
      showReport(
        report,
        {
          ...result,
          title: `${what}, painted at ${canvas.width} × ${canvas.height}`,
          notes: shared
            ? [
                'This is painting alone. The game drawing itself and the browser capturing it are extra.',
                'A game that is running shares the GPU, which slows all three. The test scene shows by how much.',
              ]
            : [],
        },
        gl,
      );
    } catch (e) {
      out.textContent = (e as Error).message;
    }
    painter.timer = reader.timer = null;
    view = kept.view;
    search = true;
    compare = false;
    blinkers.given = kept.given;
    if (shared) {
      reader.reset();
      painter.repaint();
    }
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
    painted = 0,
    arrived = 0; // the source's count when the live counter last changed
  renderer.setAnimationLoop((t) => {
    const ms = t - last,
      dt = Math.min(0.1, ms / 1000 || 0.016);
    last = t;
    if (manual) {
      since = t;
      painted = 0;
      arrived = source?.arrived ?? 0;
      return;
    }
    // The picture without paint is cheap, so it stays sharp and says nothing about the painting's speed.
    const level = view === 'scene' ? 0 : quality === 'auto' ? auto.step(ms, painter.settling) : FIXED[quality];
    painter.setQuality(LEVELS[level]);
    tick(dt);
    painted++;
    if (t - since < 1000) return;
    const rate = (n: number) => Math.round((n * 1000) / (t - since));
    $('rate').textContent =
      (source?.video ? `${rate(Math.max(0, source.arrived - arrived))} new pictures a second arriving. ` : '') +
      `Painting ${rate(painted)} times a second, at quality level ${LEVELS.length - level} of ${LEVELS.length}.`;
    since = t;
    painted = 0;
    arrived = source?.arrived ?? 0;
  });
  // Handle for stepping frames in tests. Only on a local server.
  if (location.hostname === 'localhost')
    Object.assign(window, {
      frames: { THREE, renderer, painter, reader, blinkers, camera, tick, hold: (v: boolean) => (manual = v) },
    });
}
start();
