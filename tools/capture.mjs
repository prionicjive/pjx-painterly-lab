// Paints scenes in a headless browser with fixed steps, saves pictures and prints measurements, so two versions of
// the renderer can be compared like for like. It needs Playwright, which is not a dependency of this project:
//   npm install --no-save playwright && npx playwright install chromium
//
//   node tools/capture.mjs --out shots/after
//   node tools/capture.mjs --root ../other-checkout --out shots/before
//   node tools/capture.mjs --scenes portrait,knight,flowers,chess,tokyo,lantern --out shots/models
//   node tools/capture.mjs --set variety=0 --out shots/alike
//   node tools/capture.mjs --scenes dancers --size 0.6 --style Knife --width 1280 --height 720
//   node tools/capture.mjs --like wheat --out shots/wheat    (a painting in public/paintings)
//   node tools/capture.mjs --given picture --out shots/picture
//   node tools/capture.mjs --quality 1 --out shots/low        (5 = full, the default, 1 = lowest)
//
// `--given` hides the scene from the painter: `picture` leaves only the finished picture, `depth` adds its depth, and
// `motion` adds both depth and motion. `scene`, the default, hides nothing.
//
// `--effects` draws the scene in several steps, with glow and blur by distance, as a page with an `EffectComposer` would, and
// paints over the result the way `Painterly.paint` does.
//
// Printed for each scene, while the scene and camera move:
//   slots     share of the stroke pool in use, by layer (broad / medium / fine / finest)
//   strokes   how many are alive
//   layers    how many strokes lie on each pixel, on average
//   bare      share of the picture where strokes cover less than half, in the last frame and the worst of eight
//   slide     0 = paint texture moves with the surface, 1 = it stays put on the screen
//   follows   how closely the paint on a surface matches itself four frames earlier, 1 = unchanged
//   turning   slide and follows again, while the camera turns on the spot instead of swinging round the scene
//   motion    with `--given picture` or `depth`: how far the motion found is from the truth, in pixels
//   slip      how far strokes on moving, rigid parts point from where the surface carried them, in degrees after 1/6 s:
//             the median, the worst tenth, and the share that swapped ends. The camera is still. Ballroom shows it best.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const { values: arg } = parseArgs({
  options: {
    root: { type: 'string', default: '.' },
    out: { type: 'string', default: 'shots' },
    scenes: { type: 'string', default: 'tabletop,valley,dancers' },
    style: { type: 'string', default: 'Dabs' },
    size: { type: 'string' },
    like: { type: 'string', default: '' },
    set: { type: 'string', default: '' },
    view: { type: 'string', default: 'strokes' },
    given: { type: 'string', default: 'scene' },
    effects: { type: 'boolean', default: false },
    quality: { type: 'string', default: '5' },
    width: { type: 'string', default: '640' },
    height: { type: 'string', default: '360' },
  },
});
const root = resolve(arg.root),
  require = createRequire(import.meta.url),
  { chromium } = require('playwright'),
  { createServer } = await import(pathToFileURL(createRequire(root + '/package.json').resolve('vite')).href);
mkdirSync(arg.out, { recursive: true });

const server = await createServer({ root, logLevel: 'error', server: { port: 0, host: 'localhost' } });
await server.listen();
async function capture(scene) {
  // A browser of its own, because all pages of one share a single thread for WebGL.
  const browser = await chromium.launch({
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 500 } });
    page.setDefaultTimeout(600_000);
    page.on('pageerror', (e) => console.error(scene, e.message));
    page.on('console', (m) => m.type() === 'error' && /shader|WebGL/i.test(m.text()) && console.error(scene, m.text()));
    await page.goto(`http://localhost:${server.httpServer.address().port}/`);
    await page.waitForFunction(() => window.lab);
    return await page.evaluate(measure, {
      scene,
      style: arg.style,
      like: arg.like,
      set: Object.fromEntries(arg.set.split(',').filter(Boolean).map((x) => [x.split('=')[0], +x.split('=')[1]])),
      size: arg.size ? +arg.size : null,
      view: arg.view,
      given: arg.given,
      effects: arg.effects,
      quality: +arg.quality,
      width: +arg.width,
      height: +arg.height,
    });
  } finally {
    await browser.close();
  }
}

async function captureAndSave(scene) {
  const { shots, ...numbers } = await capture(scene);
  for (const [name, url] of Object.entries(shots))
    writeFileSync(`${arg.out}/${scene}-${name}.png`, Buffer.from(url.split(',')[1], 'base64'));
  console.log(JSON.stringify({ scene, ...numbers })); // as each finishes, since software rendering is slow
}

// Runs in the page.
async function measure({ scene, style, like, size, set, view, given, effects, quality, width, height }) {
  const { lab } = window,
    { renderer, painter, camera, ctl, st, THREE } = lab,
    ids = painter.surfaces?.ids ?? painter.ids; // an older checkout keeps them in the painter itself
  lab.hold(true);
  await painter.ready; // an older checkout has no scans of brush marks to wait for
  await new Promise((r) => setTimeout(r, 200)); // let the page's own resize settle first
  st.view = view;
  lab.setLevel?.(5 - quality); // the page may have lowered it by itself, and an older checkout has none
  document.getElementById('style-' + style).click();
  // An older checkout has no ready-made models.
  if (lab.pickModel && document.getElementById('model-' + scene)) await lab.pickModel(scene);
  else lab.pickScene(scene);
  if (like) await lab.pickPainting(like);
  if (size) painter.p.size = size;
  Object.assign(painter.p, set);
  renderer.setSize(width, height, false);
  painter.setSize(width, height);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();

  if (effects) {
    const { Effects } = await import('/src/effects.ts'),
      page = new Effects(renderer, painter, lab.cur.scene, camera, camera.position.distanceTo(ctl.target));
    painter.render = (scene, camera, dt) =>
      page.render(dt, true, () => {
        if (painter.wanted) painter.plain = renderer.domElement.toDataURL('image/png'); // before it is painted
      });
  }

  let blinkers = null;
  if (given !== 'scene') {
    const { Blinkers, FrameReader } = await import('/src/frame-reader.ts');
    blinkers = new Blinkers(renderer, new FrameReader(renderer));
    blinkers.given = given;
    painter.filter = blinkers.filter;
  }

  const shot = () => renderer.domElement.toDataURL('image/png');
  const read = (target, texture = 0) => {
    const { width: w, height: h } = target,
      gl = renderer.getContext(),
      px = new Float32Array(w * h * 4);
    renderer.setRenderTarget(target); // three.js itself refuses to read targets with one channel
    gl.readBuffer(gl.COLOR_ATTACHMENT0 + texture);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.FLOAT, px);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    renderer.setRenderTarget(null);
    return px;
  };
  const out = { shots: {} };

  // Fill the canvas, then watch it while everything moves.
  st.play = st.drift = true;
  lab.run(60, 1 / 24);
  if (view === 'strokes') {
    // Redraw the finished strokes with nothing underneath, so what is left over is bare canvas.
    const under = painter.m.mUnder,
      stroke = painter.mStroke,
      normal = [under.fragmentShader, stroke.fragmentShader];
    const paint = (u, s) => {
      under.fragmentShader = u;
      stroke.fragmentShader = s;
      under.needsUpdate = stroke.needsUpdate = true;
    };
    const cover = normal[0].replace(/o0=vec4\([^;]*;/, 'o0=vec4(1.);'),
      black = normal[1].replace('o0=vec4(c*a,a);', 'o0=vec4(vec3(0.),a);');
    const bare = () => {
      const px = read(painter.paint);
      let n = 0;
      for (let i = 0; i < px.length; i += 4) if (px[i] > 0.5) n++;
      return n / (px.length / 4);
    };
    paint(cover, black);
    const seen = [];
    for (let i = 0; i < 8; i++) {
      lab.tick(1 / 24);
      seen.push(bare());
    }
    out.bare = (seen.at(-1) * 100).toFixed(1) + '% worst ' + (Math.max(...seen) * 100).toFixed(1) + '%';

    paint(
      normal[0].replace(/o0=vec4\([^;]*;/, 'o0=vec4(0.);'),
      normal[1].replace('o0=vec4(c*a,a);', 'o0=vec4(.01,0.,0.,0.);'),
    );
    const { skipHidden } = painter;
    painter.skipHidden = 0; // count hidden paint too
    lab.tick(0);
    const px = read(painter.paint);
    let sum = 0;
    for (let i = 0; i < px.length; i += 4) sum += px[i];
    out.layers = +((sum / (px.length / 4)) * 100).toFixed(1);
    painter.skipHidden = skipHidden;
    paint(...normal);

    const pool = read(painter.state[0]),
      rows = painter.rows ?? [0, 16, 80, 256],
      live = rows.slice(1).map(() => 0);
    for (let i = 0; i < pool.length / 4; i++)
      if (pool[i * 4 + 3] !== 0) live[rows.findLastIndex((r) => i / 256 >= r)]++;
    out.slots = live.map((n, i) => Math.round((n / (rows[i + 1] - rows[i]) / 256) * 100)).join(' / ') + '%';
    out.strokes = live.reduce((a, b) => a + b, 0);
  }
  if (given === 'picture' || given === 'depth') {
    lab.tick(1 / 24);
    const found = blinkers.reader.found,
      a = read(found),
      truth = read(blinkers.target, 1),
      off = [],
      moved = [];
    for (let y = 0; y < found.height; y++)
      for (let x = 0; x < found.width; x++) {
        const at = (n, m, k) => Math.floor(((n + 0.5) * m) / k),
          j = (at(y, painter.h, found.height) * painter.w + at(x, painter.w, found.width)) * 4,
          i = (y * found.width + x) * 4;
        off.push(Math.hypot(a[i] - truth[j], a[i + 1] - truth[j + 1]));
        moved.push(Math.hypot(truth[j], truth[j + 1]));
      }
    const pick = (v, q) => +v.sort((p, q) => p - q)[Math.floor(v.length * q)].toFixed(2);
    out.motion = {
      typical: pick(off, 0.5),
      worstTenth: pick(off, 0.9),
      trueTypical: pick(moved, 0.5),
      trueTenth: pick(moved, 0.9),
    };
  }
  for (let i = 0; i < 4; i++) {
    painter.wanted = i === 0;
    lab.tick(1 / 24);
    if (painter.plain && !i) out.shots['plain-a'] = painter.plain;
    if (i % 3 === 0) out.shots['moving-' + (i ? 'b' : 'a')] = shot();
  }

  // Slide: freeze the scene, swing the camera, and see whether the paint relief followed the surface.
  st.play = st.drift = false;
  const snapshot = () => {
    const target = view === 'post' ? painter.postRT : painter.paint,
      { width: w, height: h } = target,
      relief = read(target, 1),
      detail = new Float32Array(w * h),
      R = 4;
    for (let y = R; y < h - R; y++)
      for (let x = R; x < w - R; x++) {
        let mean = 0;
        for (let j = -R; j <= R; j += 2) for (let i = -R; i <= R; i += 2) mean += relief[((y + j) * w + x + i) * 4];
        detail[y * w + x] = relief[(y * w + x) * 4] - mean / 25;
      }
    const view3 = camera.projectionMatrix.clone();
    view3.elements[0] /= 1.07;
    view3.elements[5] /= 1.07;
    return { w, h, detail, pos: read(painter.gRT), VP: view3.multiply(camera.matrixWorldInverse) };
  };
  const swing = (move) => {
    lab.tick(1 / 24);
    const a = snapshot();
    for (let i = 0; i < 4; i++) {
      move();
      lab.tick(1 / 24);
    }
    const b = snapshot(),
      v = new THREE.Vector3(),
      corr = [0, 0, 0, 0]; // with surface: ab, aa; fixed on screen: ab, aa
    let bb = 0;
    for (let y = 0; y < b.h; y++)
      for (let x = 0; x < b.w; x++) {
        const i = y * b.w + x;
        if (b.pos[i * 4 + 3] < 0.5) continue;
        v.fromArray(b.pos, i * 4);
        const near = v.distanceTo(camera.position) * 0.01;
        const s = v.clone().applyMatrix4(a.VP),
          ax = Math.floor((s.x * 0.5 + 0.5) * a.w),
          ay = Math.floor((s.y * 0.5 + 0.5) * a.h),
          j = ay * a.w + ax;
        if (ax < 0 || ay < 0 || ax >= a.w || ay >= a.h || Math.hypot(ax - x, ay - y) < 4) continue;
        if (v.distanceTo(new THREE.Vector3().fromArray(a.pos, j * 4)) > near) continue; // was hidden before
        const d = b.detail[i];
        corr[0] += d * a.detail[j];
        corr[1] += a.detail[j] ** 2;
        corr[2] += d * a.detail[i];
        corr[3] += a.detail[i] ** 2;
        bb += d * d;
      }
    const surface = Math.max(0, corr[0] / Math.sqrt(corr[1] * bb)),
      screen = Math.max(0, corr[2] / Math.sqrt(corr[3] * bb));
    return { slide: +(screen / (screen + surface)).toFixed(2), follows: +surface.toFixed(2) };
  };
  Object.assign(
    out,
    swing(() => camera.position.sub(ctl.target).applyAxisAngle(camera.up, 0.015).add(ctl.target)),
  );

  // Slip: let the scene move under a still camera, and see whether each stroke turned as its surface did.
  if (view === 'strokes') {
    st.play = true;
    lab.run(5, 1 / 30);
    const VP = snapshot().VP,
      { w, h } = painter,
      vec = (a, i) => new THREE.Vector3(a[i], a[i + 1], a[i + 2]);
    const OWN = camera.projectionMatrix.clone();
    OWN.elements[0] /= 1.07;
    OWN.elements[5] /= 1.07;
    const look = () => {
      const poses = new Map();
      lab.cur.scene.traverse((o) => {
        if (o.isMesh && !o.isInstancedMesh && !o.isSkinnedMesh) poses.set(ids.get(o), o.matrixWorld.clone());
      });
      const [life, seed, dir] = [0, 1, 2].map((k) => read(painter.state[0], k));
      const pos = read(painter.gRT),
        own = life.slice();
      // With `--given`, strokes live in the camera's own space. Put each at the true point it covers.
      if (blinkers)
        for (let i = 0; i < life.length; i += 4) {
          const q = vec(own, i).applyMatrix4(OWN),
            x = Math.floor((q.x * 0.5 + 0.5) * w),
            y = Math.floor((q.y * 0.5 + 0.5) * h);
          if (x >= 0 && y >= 0 && x < w && y < h) life.set(pos.subarray((y * w + x) * 4, (y * w + x) * 4 + 3), i);
        }
      return { poses, life, own, seed, dir, pos, nor: read(painter.gRT, 1) };
    };
    // The surface seen where P is drawn, if P lies on it.
    const under = (seen, P) => {
      const q = P.clone().applyMatrix4(VP),
        x = Math.floor((q.x * 0.5 + 0.5) * w),
        y = Math.floor((q.y * 0.5 + 0.5) * h),
        i = (y * w + x) * 4;
      if (x < 0 || y < 0 || x >= w || y >= h || vec(seen.pos, i).distanceTo(P) > P.distanceTo(camera.position) * 0.005)
        return null;
      return { id: seen.pos[i + 3], N: vec(seen.nor, i) };
    };
    const onScreen = (P, T, M = VP) => {
      const p = new THREE.Vector4(...P, 1).applyMatrix4(M),
        t = new THREE.Vector4(...T, 0).applyMatrix4(M);
      return Math.atan2((t.y - (p.y / p.w) * t.w) * h, (t.x - (p.x / p.w) * t.w) * w);
    };
    // Versions before strokes turned with their surface keep a doubled screen angle instead of a world direction.
    const world = !blinkers && painter.m.mUpdate.fragmentShader.includes('vec3 along('),
      angle = (s, i) =>
        blinkers ? onScreen(vec(s.own, i), vec(s.dir, i), OWN) : Math.atan2(s.dir[i + 1], s.dir[i]) / 2,
      right = new THREE.Vector3(),
      up = new THREE.Vector3();
    camera.matrixWorld.extractBasis(right, up, new THREE.Vector3());
    const heading = (s, i, P, N) => {
      if (world) return vec(s.dir, i);
      const t = right
          .clone()
          .multiplyScalar(Math.cos(angle(s, i)))
          .addScaledVector(up, Math.sin(angle(s, i))),
        eye = camera.position.clone().sub(P).normalize();
      return t.addScaledVector(eye, -t.dot(N) / Math.max(eye.dot(N), 0.05));
    };
    const from = look();
    lab.run(5, 1 / 30);
    const to = look(),
      off = [];
    let swapped = 0;
    for (let i = 0; i < from.life.length; i += 4) {
      if (from.life[i + 3] < 1 || to.life[i + 3] <= 0 || from.seed[i + 3] !== to.seed[i + 3]) continue;
      const P = vec(from.life, i),
        was = under(from, P);
      if (!was || !from.poses.has(was.id)) continue;
      const moved = to.poses.get(was.id).clone().multiply(from.poses.get(was.id).clone().invert());
      if (!moved.elements.some((x, k) => Math.abs(x - (k % 5 ? 0 : 1)) > 1e-4)) continue;
      const Q = P.clone().applyMatrix4(moved);
      if (under(to, Q)?.id !== was.id) continue;
      const R = vec(to.life, i),
        want = onScreen(Q, heading(from, i, P, was.N).transformDirection(moved)),
        got = world ? onScreen(R, vec(to.dir, i)) : angle(to, i),
        d = Math.abs(Math.atan2(Math.sin(got - want), Math.cos(got - want)));
      if (d > Math.PI / 2) swapped++;
      off.push((Math.min(d, Math.PI - d) * 180) / Math.PI);
    }
    off.sort((x, y) => x - y);
    if (off.length)
      out.slip = `${off[off.length >> 1].toFixed(1)} worst tenth ${off[Math.floor(off.length * 0.9)].toFixed(1)} swapped ${((swapped / off.length) * 100).toFixed(1)}%`;
  }

  // The same while the camera turns on the spot, as in a first-person game.
  st.play = false;
  out.turning = swing(() => ctl.target.sub(camera.position).applyAxisAngle(camera.up, 0.02).add(camera.position));
  return out;
}

try {
  await Promise.all(arg.scenes.split(',').map(captureAndSave));
} finally {
  await server.close();
}
