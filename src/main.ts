import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { Painter, STYLES, type StyleName, type View } from './painter';
import { dancers, tabletop, valley, type LabScene } from './scenes';
import { GpuTimer } from './gpu-timer';
import { speedTest, type SpeedCase } from './speed-test';
import './style.css';

type SceneName = 'tabletop' | 'valley' | 'dancers';
type SliderKey = 'size' | 'length' | 'swirl' | 'relief' | 'vary' | 'loose' | 'coverage' | 'repaint';
type Synced<T extends HTMLElement> = T & { sync(): void };

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const say = (t: string) => {
  $('msg').hidden = !t;
  $('msg').textContent = t;
};
const SCENES: Record<SceneName, () => LabScene> = { tabletop, valley, dancers };
const VIEWS: Record<View, string> = {
  strokes: 'Brushstrokes',
  post: 'Post only',
  compare: 'Compare',
  scene: 'Original',
};
const NAMES: Record<SceneName, string> = { tabletop: 'Tabletop', valley: 'Valley', dancers: 'Ballroom' };
const SLIDERS: [SliderKey, string, number, number][] = [
  ['size', 'Brush size', 0.6, 2.5],
  ['length', 'Stroke length', 0.4, 2.6],
  ['swirl', 'Swirl', 0, 1.5],
  ['relief', 'Thickness', 0, 2],
  ['vary', 'Colour variety', 0, 1.5],
  ['loose', 'Loose edges', 0, 24],
  ['coverage', 'Coverage', 0.15, 1.3],
  ['repaint', 'Restlessness', 0, 2],
];
const st: { view: View; scene: SceneName | ''; style: StyleName; split: number; drift: boolean; play: boolean } = {
  view: 'strokes',
  scene: 'tabletop',
  style: 'Dabs',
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
  let cur: LabScene,
    room: THREE.Texture | undefined,
    time = 0,
    spin = 1,
    az0 = 0;

  function show(d: LabScene) {
    cur = d;
    time = 0;
    camera.position.set(...d.eye);
    ctl.target.set(...d.at);
    ctl.minDistance = d.scale * 0.15;
    ctl.maxDistance = d.scale * 2.2;
    ctl.update();
    az0 = ctl.getAzimuthalAngle();
    painter.scale = d.scale;
    d.tick(0);
    painter.repaint();
    say('');
  }
  function pickScene(k: SceneName) {
    st.scene = k;
    show(SCENES[k]());
    sync();
  }
  function wrap(root: THREE.Object3D, clips: THREE.AnimationClip[]): LabScene {
    // put any object in a plain lit room, scaled to a known size
    const s = new THREE.Scene();
    s.background = new THREE.Color(0x9fb2bd);
    room ||= new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
    s.environment = room;
    s.environmentIntensity = 0.55;
    root.updateMatrixWorld(true);
    let b = new THREE.Box3().setFromObject(root, true);
    const z = b.getSize(new THREE.Vector3()),
      k = 4 / Math.max(z.x, z.y, z.z),
      g = new THREE.Group();
    g.add(root);
    g.scale.setScalar(k);
    g.updateMatrixWorld(true);
    b = new THREE.Box3().setFromObject(g, true);
    const c = b.getCenter(new THREE.Vector3());
    g.position.set(-c.x, -b.min.y, -c.z);
    s.add(g);
    const h = b.max.y - b.min.y;
    root.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.castShadow = o.receiveShadow = true;
        if (o instanceof THREE.SkinnedMesh) o.frustumCulled = false;
      }
    });
    s.add(new THREE.HemisphereLight(0xcfe2f5, 0x7a6048, 0.9));
    const l = new THREE.DirectionalLight(0xffe6bf, 3.4);
    l.position.set(-4, 7, 5);
    l.castShadow = true;
    l.shadow.mapSize.set(2048, 2048);
    Object.assign(l.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, far: 25 });
    l.shadow.normalBias = 0.03;
    s.add(l);
    const f = new THREE.Mesh(
      new THREE.CircleGeometry(30, 64).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0xa98a68, roughness: 0.95 }),
    );
    f.position.y = -0.01;
    f.receiveShadow = true;
    s.add(f);
    const mix = clips.length ? new THREE.AnimationMixer(root) : null;
    if (mix) mix.clipAction(clips[Math.min(1, clips.length - 1)]).play();
    return {
      scene: s,
      eye: [2.6, h * 0.75 + 1.1, 5.4],
      at: [0, h * 0.48, 0],
      swing: 0,
      scale: 6,
      tick(t) {
        mix?.setTime(t);
      },
    };
  }
  const glb = (buf: ArrayBuffer) =>
    new Promise<LabScene>((ok, no) => {
      const L = new GLTFLoader();
      L.setMeshoptDecoder(MeshoptDecoder);
      L.register((p) => {
        p.textureLoader = new THREE.TextureLoader(p.options.manager);
        return { name: 'img-textures' };
      });
      /* <img> loading: some hosts block fetch() on blobs */ L.parse(
        buf,
        '',
        (g) => ok(wrap(g.scene, g.animations)),
        no,
      );
    });
  async function open(file?: File) {
    if (!file) return;
    say('Opening ' + file.name + '…');
    try {
      if (/^image\//.test(file.type)) {
        const u = URL.createObjectURL(file),
          t = await new THREE.TextureLoader().loadAsync(u);
        URL.revokeObjectURL(u);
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
      } else show(await glb(await file.arrayBuffer()));
      st.scene = '';
      sync();
    } catch (e) {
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
  buttons('scene', NAMES, () => st.scene, pickScene);
  const applyStyle = (k: StyleName) => {
    st.style = k;
    Object.assign(painter.p, STYLES[k], { coverage: 1, repaint: 0 });
    painter.brushDirty = true;
  };
  buttons(
    'style',
    { Dabs: 'Dabs', Swirl: 'Swirl', Knife: 'Knife', Dry: 'Dry' },
    () => st.style,
    (k) => {
      applyStyle(k);
      painter.repaint();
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
  const bar = $('bar'),
    setSplit = (x: number) => {
      st.split = Math.min(0.97, Math.max(0.03, x));
      bar.style.left = st.split * 100 + '%';
    };
  bar.onpointerdown = (e) => bar.setPointerCapture(e.pointerId);
  bar.onpointermove = (e) => {
    if (bar.hasPointerCapture(e.pointerId)) {
      const r = $('stage').getBoundingClientRect();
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
    const c = st.view === 'compare';
    bar.hidden = $('tagL').hidden = $('tagR').hidden = !c;
  }

  applyStyle(st.style);
  setSplit(st.split);
  pickScene('tabletop');
  function size() {
    const r = $('stage').getBoundingClientRect(),
      k = Math.min(devicePixelRatio, 2, Math.sqrt(2.1e6 / (r.width * r.height || 1))),
      w = Math.round(r.width * k),
      h = Math.round(r.height * k);
    if (w < 16 || h < 16) return;
    renderer.setPixelRatio(1);
    renderer.setSize(w, h, false);
    painter.setSize(w, h);
    camera.aspect = w / h;
    camera.fov = camera.aspect < 1 ? 58 : 42;
    camera.updateProjectionMatrix();
  }
  let manual = false; // true while a test drives the frames
  const ro = new ResizeObserver(() => {
    if (!manual) size();
  });
  ro.observe($('stage'));
  size();
  function tick(dt: number) {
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
    painter.render(cur.scene, camera, dt, st.view, st.split);
  }
  const gpu = GpuTimer.create(renderer.getContext() as WebGL2RenderingContext);
  async function measure() {
    const kept = { ...st },
      keptScene = cur,
      settings = { ...painter.p },
      samples = painter.samples,
      { width, height } = canvas,
      button = $<HTMLButtonElement>('measure'),
      out = $('timings'),
      gl = renderer.getContext(),
      pixel = new Uint8Array(4);
    const one = (scene: SceneName, style: StyleName, name = '', change = () => {}): SpeedCase => ({
      name: `${NAMES[scene]}, ${style}${name && ', ' + name}`,
      split: !name,
      setup() {
        st.view = 'strokes';
        painter.samples = samples;
        painter.setSize(width, height);
        applyStyle(style);
        change();
        pickScene(scene);
      },
    });
    button.disabled = manual = true;
    st.play = st.drift = true;
    try {
      const tables = await speedTest(
        [
          one('tabletop', 'Dabs'),
          one('valley', 'Dabs'),
          one('dancers', 'Dabs'),
          one('dancers', 'Swirl'),
          one('dancers', 'Dabs', 'brush size 0.6', () => (painter.p.size = 0.6)),
          // The same scene with one thing changed at a time, to show what costs the most.
          one('dancers', 'Dabs', 'not painted', () => (st.view = 'scene')),
          one('dancers', 'Dabs', 'no smoothing', () => {
            painter.samples = 0;
            painter.setSize(width, height);
          }),
          one('dancers', 'Dabs', 'half coverage', () => (painter.p.coverage = 0.5)),
          one('dancers', 'Dabs', 'half the pixels', () =>
            painter.setSize(width * Math.SQRT1_2, height * Math.SQRT1_2),
          ),
          one('dancers', 'Dabs', 'again, to check for heat'),
        ],
        {
          frame(dt, timed) {
            painter.timer = timed ? gpu : null;
            tick(dt);
          },
          finish() {
            renderer.setRenderTarget(null);
            gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
          },
          timer: gpu,
          progress: (text) => (out.textContent = text),
        },
      );
      out.textContent = `${width} × ${height}\n\n${tables}`;
    } catch (e) {
      out.textContent = (e as Error).message;
    }
    painter.timer = null;
    painter.samples = samples;
    painter.setSize(width, height);
    show(keptScene);
    Object.assign(st, kept);
    Object.assign(painter.p, settings);
    painter.brushDirty = true;
    button.disabled = manual = false;
    size(); // in case the window changed meanwhile
    sync();
  }
  $('measure').onclick = () => void measure();
  let last = 0,
    n = 0,
    acc = 0;
  renderer.setAnimationLoop((t) => {
    if (manual) return;
    const dt = Math.min(0.1, (t - last) / 1000 || 0.016);
    last = t;
    tick(dt);
    acc += dt;
    if (++n === 40) {
      $('fps').textContent =
        Math.round(n / acc) + ' frames a second at ' + renderer.domElement.width + ' × ' + renderer.domElement.height;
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
        pickScene,
        sync,
        glb,
        show,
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
