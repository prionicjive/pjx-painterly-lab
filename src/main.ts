import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Painter, STYLE_NAMES, STYLES, type StyleName, type View } from './painter';
import { dancers, tabletop, valley, type LabScene } from './scenes';
import { campfire, garden, glass, studio } from './hard-scenes';
import { CREDITS, MODEL_NAMES, Models, type ModelName } from './models';
import { GpuTimer } from './gpu-timer';
import { FrameReader } from './frame-reader';
import { AutoQuality, FIXED, firstLevel, LEVELS, QUALITY_NAMES, type QualityName } from './quality';
import { MOST_PIXELS, Outside, OutsidePainter } from './outside';
import { Effects } from './effects';
import { showReport } from './speed-report';
import { speedTest, type SpeedCase } from './speed-test';
import { studyPainting } from './paintings';
import type { Study } from './reference';
import './style.css';

type SceneName = 'tabletop' | 'valley' | 'dancers' | 'garden' | 'glass' | 'campfire' | 'studio';
type SliderKey =
  | ('size' | 'length' | 'swirl' | 'relief' | 'vary' | 'variety' | 'loose' | 'coverage' | 'repaint')
  | ('mass' | 'tint' | 'broken' | 'line' | 'lost' | 'margin')
  | ('calm' | 'streak' | 'impasto' | 'accent');
type Synced<T extends HTMLElement> = T & { sync(): void };

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const say = (t: string) => {
  $('msg').hidden = !t;
  $('msg').textContent = t;
};
const SCENES: Record<SceneName, () => LabScene> = { tabletop, valley, dancers, garden, glass, campfire, studio };
const VIEWS: Record<View, string> = {
  strokes: 'Brushstrokes',
  post: 'Post only',
  compare: 'Compare',
  scene: 'Original',
};
const NAMES: Record<SceneName, string> = {
  tabletop: 'Tabletop',
  valley: 'Valley',
  dancers: 'Ballroom',
  garden: 'Garden',
  glass: 'Glass',
  campfire: 'Campfire',
  studio: 'Studio',
};
/** Paintings to paint like, in public/paintings. */
const PAINTINGS = {
  wheat: 'Van Gogh, Wheat Field',
  wave: 'Hokusai, Great Wave',
  rembrandt: 'Rembrandt, Self-Portrait',
  circus: 'Seurat, Circus Sideshow',
};
type PaintingName = keyof typeof PAINTINGS;
/** Small pictures for the menu, in public/thumbs. */
const thumb = (k: string) => `/thumbs/${k}.jpg`;
/** What strokes are cut from. */
const MARKS = { real: 'Real marks', drawn: 'Made-up marks' };
const SLIDERS: [SliderKey, string, number, number][] = [
  ['size', 'Brush size', 0.6, 2.5],
  ['length', 'Stroke length', 0.4, 2.6],
  ['swirl', 'Swirl', 0, 1.5],
  ['relief', 'Thickness', 0, 2],
  ['vary', 'Color variety', 0, 1.5],
  ['variety', 'Stroke variety', 0, 1],
  ['loose', 'Loose edges', 0, 24],
  ['coverage', 'Coverage', 0.15, 1.3],
  ['repaint', 'Restlessness', 0, 2],
  ['mass', 'Flat values', 0, 1],
  ['tint', 'Light and shade tint', 0, 1],
  ['broken', 'Broken color', 0, 2],
  ['line', 'Outlines', 0, 1],
  ['lost', 'Lost edges', 0, 1],
  ['margin', 'Paper edge (watercolor)', 0, 60],
  ['calm', 'Calm background', 0, 1],
  ['streak', 'Streaked color', 0, 1],
  ['impasto', 'Heavy lights', 0, 1],
  ['accent', 'Accents', 0, 1],
];
const st: {
  view: View;
  scene: SceneName | ModelName | '';
  style: StyleName;
  /** The painting being followed, or '' for an ordinary style. */
  like: string;
  quality: QualityName;
  marks: keyof typeof MARKS;
  split: number;
  drift: boolean;
  play: boolean;
} = {
  view: 'strokes',
  scene: 'tabletop',
  style: 'Dabs',
  like: '',
  quality: 'auto',
  marks: 'real',
  split: 0.5,
  drift: !matchMedia('(prefers-reduced-motion:reduce)').matches,
  play: true,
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
  const camera = new THREE.PerspectiveCamera(42, 1, 0.05, 250),
    ctl = new OrbitControls(camera, canvas);
  ctl.enableDamping = true;
  ctl.maxPolarAngle = 1.62;
  const outside = new OutsidePainter(renderer, painter, new FrameReader(renderer));
  const auto = new AutoQuality(firstLevel());
  let level = 0; // the one in use
  /** Paint at one of `LEVELS`. */
  function setLevel(n: number) {
    level = n;
    painter.setQuality(LEVELS[n]);
  }
  let cur: LabScene,
    shared: Outside | null = null, // a window being painted instead of `cur`
    manual = false, // true while a test drives the frames
    ownName = '', // the file being shown, when it is not one of the scenes or models
    asked = 0, // counts requests, so that a slow download cannot replace a later choice
    time = 0,
    spin = 1,
    az0 = 0;

  function show(d: LabScene) {
    setShared(null);
    cur = d;
    time = 0;
    camera.position.set(...d.eye);
    ctl.target.set(...d.at);
    ctl.minDistance = d.scale * 0.15;
    ctl.maxDistance = d.scale * 2.2;
    ctl.update();
    az0 = ctl.getAzimuthalAngle();
    painter.scale = d.scale;
    auto.reset();
    d.tick(0);
    painter.repaint();
    say('');
  }
  /** Paint this window, or go back to the scene. */
  function setShared(next: Outside | null) {
    if (next === shared) return;
    shared?.close();
    shared = next;
    ctl.enabled = !next;
    auto.reset();
    outside.reader.reset();
    painter.repaint();
    size();
    say('');
  }
  async function share() {
    if (shared) {
      setShared(null);
      return sync();
    }
    const mine = ++asked;
    try {
      const next = await Outside.share((it) => {
        if (shared !== it) return;
        setShared(null);
        sync();
      });
      if (mine !== asked) next?.close();
      else if (next) {
        setShared(next);
        openMenu(false);
      }
    } catch (e) {
      if (mine === asked) say('Could not share that window. ' + (e as Error).message);
    }
    sync();
  }
  $('share').onclick = () => void share();
  const models = new Models(renderer);
  async function pickModel(k: ModelName) {
    const mine = ++asked;
    say('Loading ' + MODEL_NAMES[k] + '…');
    try {
      const d = await models.load(k);
      if (mine !== asked) return;
      st.scene = k;
      show(d);
      sync();
    } catch (e) {
      if (mine === asked) say(`Could not load ${MODEL_NAMES[k]}. (${(e as Error).message})`);
    }
  }
  function pickScene(k: SceneName) {
    asked++;
    st.scene = k;
    show(SCENES[k]());
    sync();
  }
  async function open(file?: File) {
    if (!file) return;
    const mine = ++asked;
    say('Opening ' + file.name + '…');
    try {
      if (/^image\//.test(file.type)) {
        const u = URL.createObjectURL(file),
          t = await new THREE.TextureLoader().loadAsync(u);
        URL.revokeObjectURL(u);
        if (mine !== asked) return;
        t.colorSpace = THREE.SRGBColorSpace;
        const a = (t.image as HTMLImageElement).width / (t.image as HTMLImageElement).height,
          s = new THREE.Scene();
        s.background = new THREE.Color(0x222222);
        s.add(new THREE.Mesh(new THREE.PlaneGeometry(4 * a, 4), new THREE.MeshBasicMaterial({ map: t })));
        show({
          scene: s,
          eye: [0, 0, 4.6 * Math.min(1, a / camera.aspect)],
          at: [0, 0, 0],
          swing: 0.04,
          scale: 6,
          tick() {},
        });
      } else {
        const d = await models.open(await file.arrayBuffer());
        if (mine !== asked) return;
        show(d);
      }
      st.scene = '';
      ownName = file.name;
      openMenu(false);
      sync();
    } catch (e) {
      if (mine !== asked) return;
      say(
        'Could not open that file. Use a self-contained .glb without Draco compression, or a picture. (' +
          (e as Error).message +
          ')',
      );
    }
  }
  const file = $<HTMLInputElement>('file');
  file.onchange = () => {
    void open(file.files?.[0]);
    file.value = '';
  };
  addEventListener('dragover', (e) => e.preventDefault());
  addEventListener('drop', (e) => {
    e.preventDefault();
    void open(e.dataTransfer?.files[0]);
  });

  const synced: { sync(): void }[] = [];
  function buttons<K extends string>(id: string, names: Record<K, string>, get: () => string, set: (k: K) => void) {
    $(id).replaceChildren(
      ...(Object.entries(names) as [K, string][]).map(([k, n]) => {
        const b = document.createElement('button') as Synced<HTMLButtonElement>;
        b.textContent = n;
        b.id = id + '-' + k;
        b.onclick = () => {
          set(k);
          sync();
        };
        b.sync = () => b.setAttribute('aria-pressed', String(get() === k));
        synced.push(b);
        return b;
      }),
    );
  }
  buttons(
    'view',
    VIEWS,
    () => st.view,
    (k) => {
      st.view = k;
    },
  );
  const onShow = () => (shared ? '' : st.scene);
  buttons('scene', NAMES, onShow, pickScene);
  buttons('model', MODEL_NAMES, onShow, (k) => void pickModel(k));
  for (const b of document.querySelectorAll('.thumbs button'))
    b.prepend(Object.assign(new Image(), { loading: 'lazy', alt: '', src: thumb(b.id.split('-')[1]) }));

  const menu = $('menu'),
    now = $('now');
  /** `refocus` returns the keyboard to the button that opened the menu. */
  function openMenu(open: boolean, refocus = false) {
    if (menu.hidden === !open) return;
    menu.hidden = !open;
    now.setAttribute('aria-expanded', String(open));
    if (open) (menu.querySelector<HTMLElement>('.thumbs [aria-pressed=true]') ?? $('scene-tabletop')).focus();
    else if (refocus) now.focus();
  }
  now.onclick = () => openMenu(menu.hidden === true);
  $('done').onclick = () => openMenu(false, true);
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape') openMenu(false, menu.contains(document.activeElement));
  });
  // On a wide page the menu lies over the painting, so reaching for the painting closes it. On a phone it does not.
  canvas.addEventListener('pointerdown', () => {
    if (!matchMedia('(max-width: 700px)').matches) openMenu(false);
  });
  // Phone browsers cannot share a window.
  $('share').hidden = $('shareNote').hidden = !navigator.mediaDevices?.getDisplayMedia;
  const applyStyle = (k: StyleName) => {
    st.style = k;
    st.like = '';
    painter.palette = null;
    Object.assign(painter.p, STYLES[k], { repaint: 0, real: +(st.marks === 'real') });
  };
  const known = new Map<PaintingName, Promise<Study>>();
  function painting(k: PaintingName): Promise<Study> {
    let found = known.get(k);
    if (!found) {
      found = studyPainting(`/paintings/${k}.jpg`);
      found.catch(() => known.delete(k));
      known.set(k, found);
    }
    return found;
  }
  function paintLike({ style, palette }: Study, like: string) {
    st.like = like;
    Object.assign(painter.p, style, { repaint: 0, real: +(st.marks === 'real') });
    painter.palette = palette;
    painter.repaint();
    auto.reset();
    sync();
  }
  let wanted = 0; // counts requests, as `asked` does
  async function pickPainting(from: PaintingName | File) {
    const mine = ++wanted;
    $('likeNote').textContent = 'Studying the painting…';
    try {
      const it = await (typeof from === 'string' ? painting(from) : studyPainting(from));
      if (mine !== wanted) return;
      paintLike(it, typeof from === 'string' ? from : from.name);
      $('likeNote').textContent = typeof from === 'string' ? '' : 'Painting like ' + from.name + '.';
    } catch (e) {
      if (mine === wanted) $('likeNote').textContent = 'Could not read that picture. (' + (e as Error).message + ')';
    }
  }
  buttons(
    'like',
    PAINTINGS,
    () => st.like,
    (k) => void pickPainting(k),
  );
  const likeFile = $<HTMLInputElement>('likeFile');
  likeFile.onchange = () => {
    if (likeFile.files?.[0]) void pickPainting(likeFile.files[0]);
    likeFile.value = '';
  };
  buttons(
    'style',
    STYLE_NAMES,
    () => (st.like ? '' : st.style),
    (k) => {
      wanted++;
      $('likeNote').textContent = '';
      applyStyle(k);
      painter.repaint();
      auto.reset();
    },
  );
  buttons(
    'quality',
    QUALITY_NAMES,
    () => st.quality,
    (k) => {
      st.quality = k;
      auto.reset();
    },
  );
  document.addEventListener('visibilitychange', () => auto.reset());
  buttons(
    'marks',
    MARKS,
    () => st.marks,
    (k) => {
      st.marks = k;
      painter.p.real = +(k === 'real');
    },
  );
  $('sliders').replaceChildren(
    ...SLIDERS.map(([k, n, lo, hi]) => {
      const l = document.createElement('label');
      l.className = 's';
      l.textContent = n;
      const i = Object.assign(document.createElement('input'), {
        type: 'range',
        id: 'p-' + k,
        min: String(lo),
        max: String(hi),
        step: '.01',
      }) as Synced<HTMLInputElement>;
      i.oninput = () => {
        painter.p[k] = +i.value;
      };
      i.sync = () => {
        i.value = String(painter.p[k]);
      };
      synced.push(i);
      l.append(i);
      return l;
    }),
  );
  $('drift').onclick = () => {
    st.drift = !st.drift;
    sync();
  };
  $('play').onclick = () => {
    st.play = !st.play;
    sync();
  };
  $('again').onclick = () => painter.repaint();
  // A painting that paints itself: bare canvas, a sketch, broad blocks, then detail.
  const progress = $<HTMLInputElement>('progress');
  let going = 0; // how far the painting comes each second, while it paints itself
  const setProgress = (x: number) => {
    painter.progress = Math.min(1, Math.max(0, x));
    progress.value = String(painter.progress);
  };
  progress.oninput = () => {
    going = 0;
    setProgress(+progress.value);
  };
  $('itself').onclick = () => {
    setProgress(0);
    painter.repaint();
    going = 1 / 14;
  };
  $('undo').onclick = () => (going = -1 / 5);
  const bar = $('bar'),
    setSplit = (x: number) => {
      st.split = Math.min(0.97, Math.max(0.03, x));
      // A shared window rarely fills the stage, so the divider follows the picture.
      const s = $('stage').getBoundingClientRect(),
        c = canvas.getBoundingClientRect();
      bar.style.left = c.left - s.left + st.split * c.width + 'px';
    };
  bar.onpointerdown = (e) => bar.setPointerCapture(e.pointerId);
  bar.onpointermove = (e) => {
    if (bar.hasPointerCapture(e.pointerId)) {
      const r = canvas.getBoundingClientRect();
      setSplit((e.clientX - r.left) / r.width);
    }
  };
  bar.onkeydown = (e) => {
    const d = e.key === 'ArrowLeft' ? -0.03 : e.key === 'ArrowRight' ? 0.03 : 0;
    if (d) {
      e.preventDefault();
      setSplit(st.split + d);
    }
  };
  function sync() {
    synced.forEach((x) => x.sync());
    $('drift').setAttribute('aria-pressed', String(st.drift));
    $('play').setAttribute('aria-pressed', String(st.play));
    const k = onShow(),
      name = shared ? 'Shared window' : (NAMES[k as SceneName] ?? MODEL_NAMES[k as ModelName] ?? ownName);
    $('nowName').textContent = name;
    $('nowKind').textContent = k in NAMES ? 'Scene' : k in MODEL_NAMES ? 'Model' : shared ? 'Live' : 'Your file';
    $('now').setAttribute('aria-label', 'Choose a scene or model. Showing: ' + name);
    const pic = $<HTMLImageElement>('nowThumb');
    pic.hidden = !k;
    if (k) pic.src = thumb(k);
    $('credit').textContent = CREDITS[k as ModelName] ?? '';
    $('share').textContent = shared ? 'Stop painting the window' : 'Paint a window';
    $('share').setAttribute('aria-pressed', String(!!shared));
    $<HTMLButtonElement>('drift').disabled = $<HTMLButtonElement>('play').disabled = !!shared;
    const c = st.view === 'compare';
    bar.hidden = $('tagL').hidden = $('tagR').hidden = !c;
  }

  applyStyle(st.style);
  setSplit(st.split);
  pickScene('tabletop');
  function size() {
    const r = $('stage').getBoundingClientRect();
    let { width, height } = r;
    const a = shared ? shared.width / shared.height : 0;
    if (a > 0) {
      width = Math.min(width, height * a);
      height = width / a;
    }
    canvas.style.width = width + 'px';
    canvas.style.height = height + 'px';
    const k = Math.min(devicePixelRatio, 2, Math.sqrt(MOST_PIXELS / (width * height || 1))),
      w = Math.round(width * k),
      h = Math.round(height * k);
    if (w < 16 || h < 16) return;
    renderer.setPixelRatio(1);
    renderer.setSize(w, h, false);
    painter.setSize(w, h);
    camera.aspect = w / h;
    camera.fov = camera.aspect < 1 ? 58 : 42;
    camera.updateProjectionMatrix();
    setSplit(st.split);
  }
  const ro = new ResizeObserver(() => {
    if (!manual) size();
  });
  ro.observe($('stage'));
  size();
  /** Choose the level for the next frame. `ms`: how long the last one took to come round. */
  function choose(ms: number) {
    // The picture without paint is cheap, so it stays sharp and says nothing about the painting's speed.
    if (st.view === 'scene') setLevel(0);
    else setLevel(st.quality === 'auto' ? auto.step(ms, painter.settling) : FIXED[st.quality]);
  }
  /** Set only by the speed test, to draw as a page with effects would. */
  let effects: { page: Effects; paint: boolean } | null = null;
  let search = true; // off only in the speed test
  function tick(dt: number) {
    if (going) {
      setProgress(painter.progress + going * dt);
      if (painter.progress === (going > 0 ? 1 : 0)) going = 0;
    }
    if (shared) {
      if (!manual && shared.reshaped()) size();
      outside.paint(shared, dt, st.view, st.split, manual ? search : undefined);
      return;
    }
    if (st.play) time += dt;
    cur.tick(time);
    if (st.drift) {
      const a = ctl.getAzimuthalAngle() - az0,
        w = Math.atan2(Math.sin(a), Math.cos(a));
      if (cur.swing && Math.abs(w) > cur.swing) spin = -Math.sign(w);
      const v = camera.position
        .clone()
        .sub(ctl.target)
        .applyAxisAngle(camera.up, spin * dt * 0.11);
      camera.position.copy(ctl.target).add(v);
    }
    ctl.update();
    if (effects) effects.page.render(dt, effects.paint);
    else painter.render(cur.scene, camera, dt, st.view, st.split);
  }
  const finish = () => {
    const gl = renderer.getContext();
    renderer.setRenderTarget(null);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  };
  /** Time painting the shared window, with the brush as it is. */
  async function measureShared(it: Outside) {
    const button = $<HTMLButtonElement>('measure'),
      out = $('timings'),
      report = $('report'),
      view = st.view,
      setup = (look: boolean) => () => {
        st.view = 'strokes';
        search = look;
        painter.repaint();
      };
    button.disabled = manual = true;
    setLevel(0);
    report.replaceChildren();
    try {
      const result = await speedTest(
        [
          { name: `Your window, ${st.style}`, split: true, setup: setup(true) },
          { name: 'Without looking for motion', setup: setup(false) },
        ],
        {
          frame(dt, timed) {
            if (shared !== it) throw new Error('The window was closed during the test. Please try again.');
            painter.timer = outside.reader.timer = timed ? gpu : null;
            tick(dt);
          },
          finish,
          timer: gpu,
          progress: (text) => (out.textContent = text),
        },
      );
      out.textContent = '';
      showReport(
        report,
        {
          ...result,
          title: `Your window at ${canvas.width} × ${canvas.height}, brush size ${painter.p.size}`,
          notes: ['This is painting alone. The window drawing itself and the browser capturing it are extra.'],
        },
        renderer.getContext(),
      );
    } catch (e) {
      out.textContent = (e as Error).message;
    }
    painter.timer = outside.reader.timer = null;
    search = true;
    if (st.view === 'strokes') st.view = view;
    button.disabled = manual = false;
    size();
    sync();
  }
  const gpu = GpuTimer.create(renderer.getContext() as WebGL2RenderingContext);
  async function measure() {
    if (shared) return measureShared(shared);
    const kept = { ...st },
      keptScene = cur,
      settings = { ...painter.p },
      { samples, skipHidden, palette } = painter,
      { width, height } = canvas,
      button = $<HTMLButtonElement>('measure'),
      out = $('timings'),
      report = $('report');
    const modelTitles = Object.values(MODEL_NAMES);
    const timed = (title: string, start: () => void, style: StyleName, name = '', change = () => {}): SpeedCase => ({
      name: `${title}, ${style}${name && ', ' + name}`,
      ...(name
        ? { group: 'Ballroom, one thing changed', label: `${style}, ${name}` }
        : style === 'Dabs'
          ? { group: modelTitles.includes(title) ? 'Models, in Dabs' : 'Scenes, in Dabs', label: title }
          : { group: 'Styles, in Ballroom', label: style }),
      split: !name,
      setup() {
        plain();
        st.view = 'strokes';
        painter.samples = samples;
        setProgress(1);
        painter.skipHidden = skipHidden;
        painter.setSize(width, height);
        setLevel(0);
        applyStyle(style);
        start();
        change();
      },
    });
    const plain = () => {
      effects?.page.dispose();
      effects = null;
    };
    // A page that draws in several steps. The two take the same steps, so their difference is what painting costs.
    const withEffects = (paint: boolean) => () => {
      const focus = camera.position.distanceTo(ctl.target);
      effects = { page: new Effects(renderer, painter, cur.scene, camera, focus), paint };
    };
    /** As painted before these four came in. */
    const without = () => Object.assign(painter.p, { calm: 0, streak: 0, impasto: 0, accent: 0 });
    const like = (it: Study) => () => {
      Object.assign(painter.p, it.style);
      painter.palette = it.palette;
    };
    const one = (scene: SceneName, style: StyleName, name?: string, change?: () => void) =>
      timed(NAMES[scene], () => pickScene(scene), style, name, change);
    button.disabled = $<HTMLButtonElement>('share').disabled = manual = true;
    report.replaceChildren();
    st.play = st.drift = true;
    asked++; // a model still downloading must not appear halfway through
    try {
      // Fetch every model first, so that the network is not part of any timing.
      out.textContent = 'Loading the models…';
      const ready = await Promise.all(
        (Object.keys(MODEL_NAMES) as ModelName[]).map(async (k) => ({ k, scene: await models.load(k) })),
      );
      const [wheat, wave] = await Promise.all([painting('wheat'), painting('wave')]);
      going = 0;
      const result = await speedTest(
        [
          one('tabletop', 'Dabs'),
          one('valley', 'Dabs'),
          one('dancers', 'Dabs'),
          one('dancers', 'Swirl'),
          one('dancers', 'Sunlit'),
          one('dancers', 'Blocks'),
          one('dancers', 'Contour'),
          one('dancers', 'Lamplit'),
          one('dancers', 'Watercolor'),
          // What brush marks cut from scans cost, against made-up ones.
          one('dancers', 'Dabs', 'made-up brush marks', () => (painter.p.real = 0)),
          one('dancers', 'Swirl', 'made-up brush marks', () => (painter.p.real = 0)),
          one('garden', 'Dabs'),
          one('glass', 'Dabs'),
          one('campfire', 'Dabs'),
          one('studio', 'Dabs'),
          one('dancers', 'Dabs', 'brush size 0.6', () => (painter.p.size = 0.6)),
          // How much skipping buried paint saves.
          one('dancers', 'Swirl', 'buried paint drawn too', () => (painter.skipHidden = 0)),
          // What laying fewer broad and fine strokes saves in Swirl.
          one('dancers', 'Swirl', 'no strokes left out', () => (painter.p.sparse = 0)),
          one('dancers', 'Dabs', 'brush size 0.6, buried paint drawn too', () => {
            painter.p.size = 0.6;
            painter.skipHidden = 0;
          }),
          // How much of the cost of small brushes is in the strokes themselves, rather than in filling pixels.
          one('dancers', 'Dabs', 'brush size 0.6, half the pixels', () => {
            painter.p.size = 0.6;
            painter.setSize(width * Math.SQRT1_2, height * Math.SQRT1_2);
          }),
          // The same scene with one thing changed at a time, to show what costs the most.
          one('dancers', 'Dabs', 'not painted', () => (st.view = 'scene')),
          one('dancers', 'Dabs', 'with effects', withEffects(true)),
          one('dancers', 'Dabs', 'with effects, not painted', withEffects(false)),
          one('dancers', 'Dabs', 'no smoothing', () => {
            painter.samples = 0;
            painter.setSize(width, height);
          }),
          one('dancers', 'Dabs', 'in the colors of a painting', () => (painter.palette = wheat.palette)),
          one('dancers', 'Dabs', 'as a whole like Van Gogh', like(wheat)),
          one('dancers', 'Dabs', 'as a whole like Hokusai', like(wave)),
          one('dancers', 'Dabs', 'half painted', () => setProgress(0.5)),
          one('dancers', 'Dabs', 'no stroke variety', () => (painter.p.variety = 0)),
          one('dancers', 'Dabs', 'no calm, streaks, heavy lights or accents', without),
          one('dancers', 'Swirl', 'no calm, streaks, heavy lights or accents', without),
          one('dancers', 'Dabs', 'half coverage', () => (painter.p.coverage = 0.5)),
          one('dancers', 'Dabs', 'half the pixels', () => painter.setSize(width * Math.SQRT1_2, height * Math.SQRT1_2)),
          ...LEVELS.slice(1).map((_, i) => one('dancers', 'Dabs', `quality level ${LEVELS.length - 1 - i}`, () => setLevel(i + 1))),
          ...ready.map(({ k, scene }) =>
            timed(
              MODEL_NAMES[k],
              () => {
                st.scene = k;
                show(scene);
              },
              'Dabs',
            ),
          ),
          one('dancers', 'Dabs', 'again, to check for heat'),
        ],
        {
          frame(dt, timed) {
            painter.timer = timed ? gpu : null;
            tick(dt);
          },
          finish,
          timer: gpu,
          progress: (text) => (out.textContent = text),
        },
      );
      out.textContent = '';
      showReport(report, { ...result, title: `Scene lab at ${width} × ${height}` }, renderer.getContext());
    } catch (e) {
      out.textContent = (e as Error).message;
    }
    plain();
    painter.timer = null;
    painter.samples = samples;
    painter.skipHidden = skipHidden;
    painter.setSize(width, height);
    show(keptScene);
    Object.assign(st, kept);
    Object.assign(painter.p, settings);
    painter.palette = palette;
    button.disabled = $<HTMLButtonElement>('share').disabled = manual = false;
    size(); // in case the window changed meanwhile
    sync();
  }
  $('measure').onclick = () => void measure();
  let last = 0,
    n = 0,
    acc = 0,
    arrived = 0; // the shared window's count when the counter last changed
  renderer.setAnimationLoop((t) => {
    if (manual) return;
    const ms = t - last,
      dt = Math.min(0.1, ms / 1000 || 0.016);
    last = t;
    choose(ms);
    tick(dt);
    acc += ms / 1000;
    // Slow devices would take long to reach 40 frames.
    if (++n === 40 || acc > 2) {
      const { pixels } = LEVELS[level],
        across = (n: number) => Math.round(n * Math.sqrt(pixels));
      $('fps').textContent = `${Math.round(n / acc)} frames a second at ${canvas.width} × ${canvas.height}.`;
      if (st.view !== 'scene')
        $('fps').textContent +=
          ` Quality level ${LEVELS.length - level} of ${LEVELS.length}` +
          (level ? `, painted at ${across(canvas.width)} × ${across(canvas.height)}` : '') +
          '.';
      if (shared) {
        $('fps').textContent +=
          ` ${Math.round(Math.max(0, shared.arrived - arrived) / acc)} new pictures a second arriving from the window.`;
        arrived = shared.arrived;
      } else arrived = 0;
      n = acc = 0;
    }
  });
  // Handle for debugging and for stepping frames in tests. Only on a local server.
  if (location.hostname === 'localhost')
    Object.assign(window, {
      lab: {
        st,
        painter,
        renderer,
        camera,
        ctl,
        THREE,
        size,
        tick,
        auto,
        choose,
        setLevel,
        pickScene,
        pickModel,
        pickPainting,
        sync,
        models,
        show,
        get shared() {
          return shared;
        },
        hold: (v: boolean) => {
          manual = v;
        },
        get cur() {
          return cur;
        },
        run(k: number, dt = 1 / 60) {
          manual = true;
          for (let i = 0; i < k; i++) tick(dt);
        },
      },
    });
}
start();
