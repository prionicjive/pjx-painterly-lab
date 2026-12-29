// Checks the renderer as another project would get it: packs it, installs it with the example in a folder outside this
// repository, builds the example, and tries it in a headless browser. It needs Playwright, like tools/capture.mjs.
//
//   node tools/package-check.mjs                              with the three.js version of the example
//   node tools/package-check.mjs --three 0.180.0,latest       with these versions
//   node tools/package-check.mjs --out shots/package          also saves pictures
//
// It fails if the example does not build, painting changes the renderer or the scene, colors stray from what
// `renderer.render` gives, the canvas stays blank after a lost context, or `dispose` leaves anything on the GPU.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const { values: arg } = parseArgs({ options: { three: { type: 'string' }, out: { type: 'string' } } });
const root = resolve(fileURLToPath(import.meta.url), '../..'),
  { chromium } = createRequire(import.meta.url)('playwright'),
  npm = (cwd, ...args) => execFileSync('npm', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

// Runs in the page, after `window.THREE` and `window.Painterly` are there.
async function check() {
  const { THREE, Painterly, studyPainting, Composer, RenderPass, ShaderPass, OutputPass } = window,
    problems = [],
    expect = (ok, what) => ok || problems.push(what);

  // Count what is on the GPU.
  const live = {},
    proto = WebGL2RenderingContext.prototype;
  for (const kind of ['Texture', 'Framebuffer', 'Renderbuffer', 'Buffer', 'Program', 'Shader', 'VertexArray']) {
    const made = new Set(),
      create = proto['create' + kind],
      remove = proto['delete' + kind];
    proto['create' + kind] = function (...a) {
      const it = create.apply(this, a);
      made.add(it);
      return it;
    };
    proto['delete' + kind] = function (it) {
      made.delete(it);
      return remove.call(this, it);
    };
    live[kind] = made;
  }
  const count = () => Object.fromEntries(Object.entries(live).map(([k, s]) => [k, s.size]));

  const renderer = new THREE.WebGLRenderer({ preserveDrawingBuffer: true }),
    gl = renderer.getContext();
  document.body.append(renderer.domElement);
  renderer.setPixelRatio(2);
  renderer.setSize(160, 90);
  renderer.shadowMap.enabled = true;
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.3;
  renderer.setClearColor(0x123456, 0.5);

  // Meshes of every kind, among them a bending one and a transparent one.
  const scene = new THREE.Scene(),
    camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
  scene.background = null;
  camera.position.set(0, 2, 6);
  camera.lookAt(0, 0.8, 0);
  const sun = new THREE.DirectionalLight(0xffffff, 3);
  sun.position.set(3, 5, 2);
  sun.castShadow = true;
  scene.add(sun, new THREE.HemisphereLight(0xbfd8ff, 0x80603c, 1));
  const material = (color, more) => new THREE.MeshStandardMaterial({ color, ...more });
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(40, 0.1, 40), material(0x7d8f4e)));
  const wall = new THREE.Mesh(new THREE.BoxGeometry(40, 20, 0.1).translate(0, 0, -8), material(0x9db8c9));
  scene.add(wall);
  const glass = new THREE.Mesh(new THREE.SphereGeometry(0.6), material(0xffffff, { transparent: true, opacity: 0.2 }));
  glass.position.set(-1.5, 0.7, 1);
  const many = new THREE.InstancedMesh(new THREE.BoxGeometry(0.4, 0.4, 0.4), material(0x3f6fa0), 8);
  for (let i = 0; i < 8; i++) many.setMatrixAt(i, new THREE.Matrix4().makeTranslation(1.5 + (i % 2), 0.3 + (i >> 1) * 0.5, 0));
  const tube = new THREE.CylinderGeometry(0.4, 0.4, 2, 16, 8).translate(0, 1, 0),
    y = tube.attributes.position;
  tube.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(Array.from({ length: y.count }, () => [0, 1, 0, 0]).flat(), 4));
  tube.setAttribute(
    'skinWeight',
    new THREE.Float32BufferAttribute(Array.from({ length: y.count }, (_, i) => [1 - y.getY(i) / 2, y.getY(i) / 2, 0, 0]).flat(), 4),
  );
  const arm = new THREE.SkinnedMesh(tube, material(0xc2452d)),
    bones = [new THREE.Bone(), new THREE.Bone()];
  bones[0].add(bones[1]);
  bones[1].position.y = 1;
  arm.add(bones[0]);
  arm.bind(new THREE.Skeleton(bones));
  scene.add(glass, many, arm, new THREE.Points(new THREE.SphereGeometry(2), new THREE.PointsMaterial({ size: 0.02 })));

  // Things that the surface pass draws with their own shaders.
  const waves = material(0x7d8f4e, { side: THREE.DoubleSide });
  waves.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', '$&\n transformed.z += sin(position.x * 6.0) * 0.2;');
  };
  const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1, 40, 1), waves),
    glow = new THREE.Mesh(
      new THREE.SphereGeometry(0.4),
      new THREE.ShaderMaterial({
        uniforms: { grow: { value: 1.2 } },
        vertexShader: 'uniform float grow; void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position * grow, 1.0); }',
        fragmentShader: 'void main() { gl_FragColor = vec4(0.8, 0.3, 0.1, 1.0); }',
      }),
    ),
    sprite = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0x3f6fa0 }));
  flag.position.set(-1.6, 2, -0.5);
  glow.position.set(0, 2.6, 0);
  sprite.position.set(1.8, 2.2, 0);
  scene.add(flag, glow, sprite);
  const average = () => {
    const { width: w, height: h } = renderer.domElement,
      px = new Uint8Array(w * h * 4),
      sum = [0, 0, 0];
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    for (let i = 0; i < px.length; i++) if (i % 4 < 3) sum[i % 4] += px[i];
    return sum.map((n) => n / (w * h));
  };
  const state = () =>
    JSON.stringify([
      renderer.autoClear,
      renderer.toneMapping,
      renderer.shadowMap.autoUpdate,
      renderer.getClearColor(new THREE.Color()).getHex(),
      renderer.getClearAlpha(),
      renderer.getScissorTest(),
      renderer.getRenderTarget()?.uuid,
      camera.projectionMatrix.elements,
      camera.projectionMatrixInverse.elements,
      camera.layers.mask,
      scene.background,
      scene.overrideMaterial?.uuid,
      scene.children.map((o) => [o.visible, o.layers.mask, o.material?.uuid, Object.hasOwn(o, 'onBeforeRender')]),
    ]);
  const paint = (painterly, frames, from = camera) => {
    for (let i = 0; i < frames; i++) {
      bones[1].rotation.z = Math.sin(i / 5) / 2;
      painterly.render(scene, from, 0.1);
    }
  };

  renderer.render(scene, camera);
  const original = renderer.domElement.toDataURL('image/png'),
    color = average();
  const before = state();
  const numbers = {},
    shots = { original };
  // With the grading and texture off, the painting should have the colors of the scene.
  let painterly = new Painterly(renderer, { quality: 'full' });
  Object.assign(painterly.settings, { warm: 0, canvas: 0, relief: 0, sat: 1, vary: 0 });
  paint(painterly, 15);
  const painted = average();
  numbers.color = { original: color.map(Math.round), painted: painted.map(Math.round) };
  expect(painted.every((v, i) => Math.abs(v - color[i]) < 8), 'colors differ from renderer.render');
  painterly.setStyle('Dabs');
  Object.assign(painterly.settings, { warm: 0.5, canvas: 0.5 });
  paint(painterly, 10);
  shots.painted = renderer.domElement.toDataURL('image/png');
  expect(shots.painted !== original, 'nothing was painted');
  expect(state() === before, 'the renderer, camera or scene was changed');
  // How far the painting is from the scene, on average, with everything painted and with every object left as it is.
  const away = (sharp) => {
    painterly.sharp = sharp;
    paint(painterly, 1);
    const read = () => {
        const px = new Uint8Array(renderer.domElement.width * renderer.domElement.height * 4);
        gl.readPixels(0, 0, renderer.domElement.width, renderer.domElement.height, gl.RGBA, gl.UNSIGNED_BYTE, px);
        return px;
      },
      a = read();
    renderer.render(scene, camera);
    const b = read();
    return a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / a.length;
  };
  numbers.sharp = { painted: away(null), left: away(() => true) };
  painterly.sharp = null;
  expect(numbers.sharp.left < numbers.sharp.painted / 3, 'objects that should stay sharp were painted');

  // Without perspective, and with nothing behind the scene.
  const tall = 2.6,
    flat = new THREE.OrthographicCamera((-tall * 16) / 9, (tall * 16) / 9, tall, -tall, 0.1, 100);
  flat.position.copy(camera.position);
  flat.quaternion.copy(camera.quaternion);
  renderer.render(scene, flat);
  const flatColor = average();
  painterly.repaint();
  Object.assign(painterly.settings, { warm: 0, canvas: 0, relief: 0, sat: 1, vary: 0 });
  paint(painterly, 15, flat);
  const flatPainted = average();
  numbers.orthographic = { original: flatColor.map(Math.round), painted: flatPainted.map(Math.round) };
  expect(flatPainted.every((v, i) => Math.abs(v - flatColor[i]) < 8), 'colors differ with an orthographic camera');
  wall.visible = false;
  renderer.setClearAlpha(0);
  paint(painterly, 2);
  const corner = new Uint8Array(4);
  gl.readPixels(2, renderer.domElement.height - 3, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, corner);
  expect(corner[3] === 0, 'the page behind an empty canvas does not show');
  renderer.setClearAlpha(0.5);
  wall.visible = true;
  painterly.setStyle('Dabs');
  Object.assign(painterly.settings, { warm: 0.5, canvas: 0.5 });

  // Into a render target, with an override material, which must both still be set afterwards.
  const target = new THREE.WebGLRenderTarget(200, 100);
  renderer.setRenderTarget(target);
  scene.overrideMaterial = new THREE.MeshNormalMaterial();
  const held = state();
  paint(painterly, 2);
  expect(state() === held, 'the render target or override material was changed');
  const px = new Uint8Array(4);
  renderer.readRenderTargetPixels(target, 100, 50, 1, 1, px);
  expect(px[3] === 255, 'nothing was painted into the render target');
  scene.overrideMaterial.dispose();
  scene.overrideMaterial = null;
  renderer.setRenderTarget(null);
  target.dispose();
  expect(gl.getError() === 0, 'WebGL reported an error');

  // Drawn in several steps, with effects: the scene behind them must be found, and the colors must be those after them.
  const composer = new Composer(renderer),
    dim = new ShaderPass({
      uniforms: { tDiffuse: { value: null } },
      vertexShader: 'varying vec2 at; void main() { at = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader:
        'uniform sampler2D tDiffuse; varying vec2 at; void main() { gl_FragColor = vec4(texture2D(tDiffuse, at).rgb * vec3(0.4, 0.4, 1.0), 1.0); }',
    });
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(dim);
  composer.addPass(new OutputPass());
  composer.render();
  const stepped = average(),
    kept0 = state();
  painterly.repaint();
  Object.assign(painterly.settings, { warm: 0, canvas: 0, relief: 0, sat: 1, vary: 0 });
  for (let i = 0; i < 15; i++) painterly.paint(() => composer.render(), 0.1);
  const steppedPainted = average();
  numbers.steps = { original: stepped.map(Math.round), painted: steppedPainted.map(Math.round) };
  expect(steppedPainted.every((v, i) => Math.abs(v - stepped[i]) < 8), 'colors differ from what several steps gave');
  expect(!painterly.blind, 'the scene behind several steps was not found');
  expect(state() === kept0, 'painting several steps changed the renderer, camera or scene');
  composer.dispose();
  dim.dispose();
  // Two views side by side have no one camera, so only the picture is left to paint from.
  const views = () => {
    renderer.setScissorTest(true);
    for (const x of [0, 80]) {
      renderer.setViewport(x, 0, 80, 90);
      renderer.setScissor(x, 0, 80, 90);
      renderer.render(scene, camera);
    }
  };
  views();
  const split = average(),
    kept1 = state();
  for (let i = 0; i < 15; i++) painterly.paint(views, 0.1);
  const splitPainted = average();
  numbers.views = { original: split.map(Math.round), painted: splitPainted.map(Math.round) };
  expect(splitPainted.every((v, i) => Math.abs(v - split[i]) < 8), 'colors differ from two views side by side');
  expect(painterly.blind, 'two views were taken for one');
  expect(state() === kept1 && renderer.getViewport(new THREE.Vector4()).x === 80, 'the viewport was changed');
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, 160, 90);
  painterly.setStyle('Dabs');
  Object.assign(painterly.settings, { warm: 0.5, canvas: 0.5 });
  paint(painterly, 1);
  expect(!painterly.blind && gl.getError() === 0, 'going back to one scene failed');

  // Like a painting: here a made-up one, in reds with a wooden frame around it. Strokes must take its colors, not the frame's.
  const red = document.createElement('canvas'),
    pen = red.getContext('2d');
  [red.width, red.height] = [600, 420];
  pen.fillStyle = '#17120c';
  pen.fillRect(0, 0, 600, 420);
  pen.fillStyle = 'hsl(8 75% 45%)';
  pen.fillRect(60, 60, 480, 300);
  for (let i = 0; i < 4000; i++) {
    pen.fillStyle = `hsl(${(i * 7) % 20} 75% ${30 + ((i * 13) % 45)}%)`;
    pen.fillRect(60 + ((i * 97) % 460), 60 + ((i * 61) % 295), 20, 5);
  }
  const file = URL.createObjectURL(await new Promise((done) => red.toBlob(done))),
    like = JSON.parse(JSON.stringify(await studyPainting(file))); // as if it had been kept in a file
  URL.revokeObjectURL(file);
  expect(like.palette.range[0] > 0.3, 'the frame of a painting was taken for a part of it');
  painterly.setStyle(like);
  painterly.repaint();
  paint(painterly, 15);
  shots.like = renderer.domElement.toDataURL('image/png');
  const reds = average();
  numbers.like = reds.map(Math.round);
  expect(reds[0] > reds[1] * 1.5 && reds[0] > reds[2] * 1.5, 'the scene was not painted in the colors of the painting');
  painterly.setStyle('Dabs');
  painterly.repaint();
  paint(painterly, 15);
  const plain = average();
  expect(plain[2] > reds[2] * 1.2, 'the colors of a painting stayed after a change of style');

  // Painting itself: a bare canvas, then paint, and back again.
  const { ground } = painterly.settings,
    canvasLeft = () => {
      const { width: w, height: h } = renderer.domElement,
        px = new Uint8Array(w * h * 4),
        c = [ground >> 16, (ground >> 8) & 255, ground & 255];
      let n = 0;
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      for (let i = 0; i < px.length; i += 4) if (c.every((v, k) => Math.abs(px[i + k] - v) < 32)) n++;
      return n / (w * h);
    };
  painterly.progress = 0;
  painterly.repaint();
  paint(painterly, 10);
  shots.sketch = renderer.domElement.toDataURL('image/png');
  numbers.canvas = [canvasLeft()];
  for (let i = 0; i <= 25; i++) {
    painterly.progress = i / 20;
    paint(painterly, 1);
  }
  numbers.canvas.push(canvasLeft());
  expect(painterly.progress === 1, 'progress went past the end');
  painterly.progress = 0;
  paint(painterly, 20);
  numbers.canvas.push(canvasLeft());
  expect(numbers.canvas[0] > 0.7 && numbers.canvas[1] < 0.3 && numbers.canvas[2] > 0.7, 'the scene did not paint itself and come undone');
  painterly.progress = 1;
  expect(state() === before && gl.getError() === 0, 'the new looks changed the renderer, camera or scene');

  // Crowds all around the camera: leaving out the copies out of view must change neither the page's picture nor the painting.
  const crowd = new THREE.Scene(),
    eye = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100),
    knot = new THREE.TorusKnotGeometry(0.4, 0.15, 48, 6),
    swaying = material(0xc2452d);
  swaying.onBeforeCompile = waves.onBeforeCompile;
  crowd.add(new THREE.HemisphereLight(0xbfd8ff, 0x80603c, 3));
  // Every copy casts a shadow, which once made three.js skip the buffer that holds the copies in view.
  const lamp = new THREE.DirectionalLight(0xffffff, 2),
    shadows = renderer.shadowMap.enabled;
  lamp.position.set(3, 8, 2);
  lamp.castShadow = renderer.shadowMap.enabled = true;
  Object.assign(lamp.shadow.camera, { left: -10, right: 10, top: 10, bottom: -10 });
  crowd.add(lamp);
  const rings = [material(0x7d8f4e), swaying].map((m, k) => {
    const ring = new THREE.InstancedMesh(knot, m, 60);
    for (let i = 0; i < 60; i++) {
      const a = (i / 60) * 2 * Math.PI;
      ring.setMatrixAt(i, new THREE.Matrix4().makeRotationY(i).setPosition((4 + k * 3) * Math.sin(a), Math.sin(i * 2), (4 + k * 3) * Math.cos(a)));
      if (!k) ring.setColorAt(i, new THREE.Color().setHSL(i / 60, 0.7, 0.5));
    }
    ring.castShadow = true;
    crowd.add(ring);
    return ring;
  });
  const { width: cw, height: ch } = renderer.domElement,
    pixels = () => {
      const px = new Uint8Array(cw * ch * 4);
      gl.readPixels(0, 0, cw, ch, gl.RGBA, gl.UNSIGNED_BYTE, px);
      return px;
    },
    alike = (a, b) => a.every((v, i) => v === b[i]),
    round = (culled) => {
      for (const r of rings) r.frustumCulled = culled;
      const p = new Painterly(renderer, { quality: 'full' }),
        got = { triangles: 0, pages: [], paintings: [] };
      for (let i = 0; i < 6; i++) {
        eye.rotation.y = i * 0.4;
        p.paint(() => {
          renderer.render(crowd, eye);
          got.triangles = renderer.info.render.triangles;
          got.pages.push(pixels());
        }, 0.1);
        got.paintings.push(pixels());
      }
      p.render(crowd, eye, 0.1);
      got.paintings.push(pixels());
      p.dispose();
      return got;
    },
    sparing = round(true),
    whole = round(false);
  numbers.crowd = { triangles: whole.triangles, drawn: sparing.triangles };
  expect(sparing.triangles < whole.triangles / 2, 'copies out of view were drawn');
  expect(sparing.pages.every((p, i) => alike(p, whole.pages[i])), 'leaving out copies changed the picture of the page');
  expect(sparing.paintings.every((p, i) => alike(p, whole.paintings[i])), 'leaving out copies changed the painting');
  expect(rings.every((r) => r.count === 60 && r.instanceMatrix.isInstancedBufferAttribute && !Object.hasOwn(r, 'onBeforeRender')), 'a crowd was changed');
  for (const r of rings) r.frustumCulled = true;
  lamp.dispose();
  renderer.shadowMap.enabled = shadows;
  expect(gl.getError() === 0, 'drawing a crowd made WebGL report an error');

  // A lost context comes back empty.
  paint(painterly, 15);
  const kept = average();
  const lose = gl.getExtension('WEBGL_lose_context'),
    next = (name) => new Promise((done) => renderer.domElement.addEventListener(name, done, { once: true }));
  const lost = next('webglcontextlost');
  lose.loseContext();
  await lost;
  await new Promise((done) => setTimeout(done));
  const back = next('webglcontextrestored');
  lose.restoreContext();
  await back;
  paint(painterly, 15);
  const again = average();
  numbers.restored = { before: kept.map(Math.round), after: again.map(Math.round) };
  expect(again.every((v, i) => Math.abs(v - kept[i]) < 4), 'the painting did not come back after a lost context');
  painterly.dispose();

  // On a renderer that has only drawn the scene, everything must be gone again. Twice, in case it adds up.
  for (const made of Object.values(live)) made.clear();
  const other = new THREE.WebGLRenderer();
  other.shadowMap.enabled = true;
  other.setSize(240, 135);
  other.render(scene, camera);
  other.render(crowd, eye);
  // Drawing into a target makes three.js keep a second version of the scene's own programs, until its materials go.
  const once = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType });
  other.setRenderTarget(once);
  other.toneMapping = THREE.NoToneMapping;
  other.render(scene, camera);
  other.render(crowd, eye);
  other.setRenderTarget(null);
  once.dispose();
  numbers.gpu = [count()];
  for (const quality of ['full', 'low']) {
    painterly = new Painterly(other, { quality, style: like });
    painterly.progress = 0.5;
    paint(painterly, 3);
    painterly.progress = 1;
    painterly.settings.size = 0.6;
    other.setSize(220, 150);
    paint(painterly, 3);
    painterly.paint(() => other.render(scene, camera), 0.1);
    painterly.paint(() => {
      for (const x of [0, 110]) {
        other.setViewport(x, 0, 110, 150);
        other.render(scene, camera);
      }
    }, 0.1);
    other.setViewport(0, 0, 220, 150);
    expect(painterly.blind, 'two views were taken for one');
    for (let i = 0; i < 4; i++) painterly.render(crowd, eye, 0.1);
    paint(painterly, 1);
    if (quality === 'full') numbers.gpu.push(count());
    painterly.dispose();
    numbers.gpu.push(count());
    // The scene's own things stay, and drawing it makes them again if they went.
    other.setSize(240, 135);
    other.render(scene, camera);
    other.render(crowd, eye);
  }
  const [first, , , end] = numbers.gpu;
  expect(JSON.stringify(first) === JSON.stringify(end), 'dispose left something on the GPU');
  return { problems, numbers, shots };
}

let failed = false;
const versions = arg.three?.split(',') ?? [''],
  temp = mkdtempSync(join(tmpdir(), 'painterly-'));
const folder = (version) => join(temp, 'app-' + (version || 'example'));
async function tryOut(version) {
  const app = folder(version);
  const { createServer } = await import(pathToFileURL(createRequire(join(app, 'package.json')).resolve('vite')).href),
    server = await createServer({ root: app, logLevel: 'error', server: { port: 0, host: 'localhost' } });
  await server.listen();
  // A browser of its own, because all pages of one share a single thread for WebGL.
  const browser = await chromium.launch({
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 640, height: 360 } }),
      said = [];
    page.setDefaultTimeout(600_000);
    page.on('pageerror', (e) => said.push(e.message));
    page.on('console', (m) => ['error', 'warning'].includes(m.type()) && said.push(m.text()));
    const at = `http://localhost:${server.httpServer.address().port}/`;
    await page.goto(at + 'check.html');
    await page.waitForFunction(() => window.Painterly);
    const { problems, numbers, shots } = await page.evaluate(check);
    // Then the example itself, as it is.
    await page.goto(at);
    await page.waitForTimeout(5_000);
    if (arg.out) {
      mkdirSync(arg.out, { recursive: true });
      const name = version || 'example';
      for (const [k, url] of Object.entries(shots))
        writeFileSync(join(arg.out, `${name}-${k}.png`), Buffer.from(url.split(',')[1], 'base64'));
      await page.screenshot({ path: join(arg.out, `${name}-page.png`) });
    }
    const three = JSON.parse(readFileSync(join(app, 'node_modules/three/package.json'), 'utf8')).version;
    console.log(JSON.stringify({ three, problems, ...numbers, said: [...new Set(said)] }));
    failed ||= problems.length > 0;
  } finally {
    await browser.close();
    await server.close();
  }
}

try {
  const filename = npm(root, 'pack', '--silent', '--pack-destination', temp).trim().split('\n').pop(); // builds lib/ first
  for (const version of versions) {
    const app = folder(version);
    cpSync(join(root, 'examples/minimal'), app, { recursive: true, filter: (f) => !/node_modules|dist$/.test(f) });
    const pack = JSON.parse(readFileSync(join(app, 'package.json'), 'utf8'));
    pack.dependencies['pjx-painterly'] = 'file:../' + filename;
    if (version) pack.dependencies.three = pack.devDependencies['@types/three'] = version;
    writeFileSync(join(app, 'package.json'), JSON.stringify(pack));
    npm(app, 'install', '--no-audit', '--no-fund', '--silent');
    npm(app, 'run', 'build', '--silent');
    writeFileSync(join(app, 'check.html'), '<!doctype html><script type="module" src="./check.js"></script>');
    writeFileSync(
      join(app, 'check.js'),
      `import * as THREE from 'three'; import { Painterly, studyPainting } from 'pjx-painterly';
import { EffectComposer as Composer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
Object.assign(window, { THREE, Painterly, studyPainting, Composer, RenderPass, ShaderPass, OutputPass });`,
    );
  }
  await Promise.all(versions.map(tryOut));
} finally {
  rmSync(temp, { recursive: true, force: true });
}
if (failed) process.exitCode = 1;
