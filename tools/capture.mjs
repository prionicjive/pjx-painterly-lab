// Paints scenes in a headless browser with fixed steps, saves pictures and prints measurements, so two versions of
// the renderer can be compared like for like. It needs Playwright, which is not a dependency of this project:
//   npm install --no-save playwright && npx playwright install chromium
//
//   node tools/capture.mjs --out shots/after
//   node tools/capture.mjs --root ../other-checkout --out shots/before
//   node tools/capture.mjs --scenes dancers --size 0.6 --style Knife --width 1280 --height 720
//   node tools/capture.mjs --given picture --out shots/picture
//
// `--given` hides the scene from the painter: `picture` leaves only the finished picture, `depth` adds its depth, and
// `motion` adds both depth and motion. `scene`, the default, hides nothing.
//
// Printed for each scene, while the scene and camera move:
//   slots     share of the stroke pool in use, by layer (broad / medium / fine / finest)
//   strokes   how many are alive
//   layers    how many strokes lie on each pixel, on average
//   bare      share of the picture where strokes cover less than half, in the last frame and the worst of eight
//   slide     0 = paint texture moves with the surface, 1 = it stays put on the screen
//   follows   how closely the paint on a surface matches itself four frames earlier, 1 = unchanged
//   motion    with `--given picture` or `depth`: how far the motion found is from the truth, in pixels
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
    view: { type: 'string', default: 'strokes' },
    given: { type: 'string', default: 'scene' },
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
const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});

async function capture(scene) {
  const page = await browser.newPage({ viewport: { width: 900, height: 500 } });
  page.setDefaultTimeout(600_000);
  page.on('pageerror', (e) => console.error(scene, e.message));
  page.on('console', (m) => m.type() === 'error' && /shader|WebGL/i.test(m.text()) && console.error(scene, m.text()));
  await page.goto(`http://localhost:${server.httpServer.address().port}/`);
  await page.waitForFunction(() => window.lab);
  const result = await page.evaluate(measure, {
    scene,
    style: arg.style,
    size: arg.size ? +arg.size : null,
    view: arg.view,
    given: arg.given,
    width: +arg.width,
    height: +arg.height,
  });
  await page.close();
  const { shots, ...numbers } = result;
  for (const [name, url] of Object.entries(shots))
    writeFileSync(`${arg.out}/${scene}-${name}.png`, Buffer.from(url.split(',')[1], 'base64'));
  console.log(JSON.stringify({ scene, ...numbers })); // as each finishes, since software rendering is slow
}

// Runs in the page.
async function measure({ scene, style, size, view, given, width, height }) {
  const { lab } = window,
    { renderer, painter, camera, ctl, st, THREE } = lab;
  lab.hold(true);
  await new Promise((r) => setTimeout(r, 200)); // let the page's own resize settle first
  st.view = view;
  document.getElementById('style-' + style).click();
  lab.pickScene(scene);
  if (size) painter.p.size = size;
  renderer.setSize(width, height, false);
  painter.setSize(width, height);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();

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
      half = target.textures[texture].type === THREE.HalfFloatType,
      raw = half ? new Uint16Array(w * h * 4) : new Float32Array(w * h * 4);
    renderer.readRenderTargetPixels(target, 0, 0, w, h, raw, undefined, texture);
    return half ? Float32Array.from(raw, THREE.DataUtils.fromHalfFloat) : raw;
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
    lab.tick(0);
    const px = read(painter.paint);
    let sum = 0;
    for (let i = 0; i < px.length; i += 4) sum += px[i];
    out.layers = +((sum / (px.length / 4)) * 100).toFixed(1);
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
    lab.tick(1 / 24);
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
  lab.tick(1 / 24);
  const a = snapshot();
  for (let i = 0; i < 4; i++) {
    camera.position.sub(ctl.target).applyAxisAngle(camera.up, 0.015).add(ctl.target);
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
  out.slide = +(screen / (screen + surface)).toFixed(2);
  out.follows = +surface.toFixed(2);
  return out;
}

try {
  await Promise.all(arg.scenes.split(',').map(capture));
} finally {
  await browser.close();
  await server.close();
}
