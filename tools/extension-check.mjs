// Loads the built extension in Chromium and tries it on small pages that know nothing of it. It needs Playwright (see capture.mjs)
// and takes about a minute:
//
//   npm run build:extension && node tools/extension-check.mjs --out shots/extension
//
// Each page is turned on through the popup, as a person would. Chrome's own question for access cannot be answered from a script,
// so the copy that is tried here has that access from the start. For each page it checks that the picture is painted, that its
// colors stay close to the page's own, that Alt+O brings the original back, and that the page and its console show no errors.
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values: arg } = parseArgs({
    options: {
      out: { type: 'string', default: 'shots/extension' },
      only: { type: 'string', default: '' }, // names of pages, with commas
      // Another page instead, such as a game: its address, or a folder to serve and the page in it.
      url: { type: 'string', default: '' },
      serve: { type: 'string', default: '' },
      path: { type: 'string', default: '' },
      seconds: { type: 'string', default: '12' }, // how long to paint before looking
      width: { type: 'string', default: '640' },
      height: { type: 'string', default: '360' },
      click: { type: 'string', default: '' }, // what to click first, as a CSS selector
      set: { type: 'string', default: '' }, // saved settings, as JSON. A style that changes colors, such as Watercolor, fails the color limit: look at the pictures
      whole: { type: 'boolean', default: false }, // paint the whole page, not its canvas
      webgpu: { type: 'boolean', default: false }, // without a GPU, WebGPU runs but its canvas stays empty
    },
  }),
  root = join(dirname(fileURLToPath(import.meta.url)), '..'),
  { chromium } = createRequire(import.meta.url)('playwright');
mkdirSync(arg.out, { recursive: true });

// ---- The pages

const SCENE = `
const r = new THREE.WebGLRenderer({ antialias: true });
r.setSize(innerWidth, innerHeight);
r.shadowMap.enabled = true;
document.body.append(r.domElement);
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.1, 100);
scene.background = new THREE.Color(0x88aadd);
camera.position.set(4, 3, 6); camera.lookAt(0, 0.6, 0);
const sun = new THREE.DirectionalLight(0xffffff, 3); sun.position.set(3, 6, 2); sun.castShadow = true;
scene.add(sun, new THREE.AmbientLight(0xffffff, 1));
const add = (g, m, x, y, z) => { const o = new THREE.Mesh(g, new THREE.MeshStandardMaterial(m)); o.position.set(x, y, z); o.castShadow = o.receiveShadow = true; scene.add(o); return o; };
add(new THREE.PlaneGeometry(14, 14).rotateX(-Math.PI / 2), { color: 0x55883a }, 0, 0, 0);
const box = add(new THREE.BoxGeometry(1.4, 1.4, 1.4), { color: 0xcc4422 }, 0, 0.9, 0);
for (let i = 0; i < 12; i++) add(new THREE.SphereGeometry(0.35, 20, 14), { color: 0xeecc33 }, Math.cos(i / 1.9) * 3, 0.35, Math.sin(i / 1.9) * 3);
const t = { value: 0 };
const flag = new THREE.Mesh(new THREE.PlaneGeometry(2, 1.4, 20, 10), new THREE.ShaderMaterial({ uniforms: { t }, side: 2,
  vertexShader: 'uniform float t;varying vec2 v;void main(){v=uv;vec3 p=position;p.z+=.2*sin(p.x*5.+t);gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);}',
  fragmentShader: 'varying vec2 v;void main(){gl_FragColor=vec4(v.x>.5?vec3(.9,.9,.95):vec3(.15,.2,.7),1.);}' }));
flag.position.set(-2, 1.6, -1); scene.add(flag);
const step = () => { box.rotation.y += 0.01; t.value += 0.05; };
`;
const LOOP = 'r.setAnimationLoop(() => { step(); r.render(scene, camera); });',
  page = (three, code, head = '') =>
    `<!doctype html><meta charset="utf-8"><title>Test</title>${head}<style>body{margin:0;overflow:hidden}canvas{display:block}</style><body>` +
    (three ? `<script type="module" src="/code.js?three=${three}&code=${encodeURIComponent(code)}"></script>` : code);
// Pages without three.js. Boxes that move over a sky.
const BOXES = `const draw = (g, w, h, t) => {
  g.fillStyle = '#7fb2e5'; g.fillRect(0, 0, w, h); g.fillStyle = '#4c7a35'; g.fillRect(0, h * 0.6, w, h * 0.4);
  ['#c8452a', '#e8c53a', '#5a3b8c', '#f2efe6'].forEach((c, i) => { g.fillStyle = c; g.fillRect(w * (0.08 + i * 0.16) + Math.sin(t + i) * 12, h * 0.4, w * 0.1, h * 0.35); });
};`,
  // Boxes from scissored clears, so it needs no shaders. The canvas is cleared by the browser after each frame, as most games have it.
  GL = `const gl = c.getContext('webgl'); gl.enable(gl.SCISSOR_TEST);
const g = { set fillStyle(s) { const n = parseInt(s.slice(1), 16); gl.clearColor((n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, 1); },
  fillRect(x, y, w, h) { gl.scissor(x, c.height - y - h, w, h); gl.clear(gl.COLOR_BUFFER_BIT); } };`,
  flat = (code, body = '<canvas id="c" width="640" height="360"></canvas>') => page('', `${body}<script>const c = document.getElementById('c');${BOXES}${code}</script>`),
  AGAIN = 'let t = 0; requestAnimationFrame(function go() { requestAnimationFrame(go); draw(g, c.width, c.height, (t += 0.03)); });';
const PAGES = {
  'three-170': page('three-170', LOOP),
  'three-180': page('three', LOOP),
  'three-188': page('three-188', LOOP),
  // Draws once, and again only when the window changes.
  'on-demand': page('three', "const draw = () => r.render(scene, camera); draw(); addEventListener('resize', draw);"),
  effects: page(
    'three',
    `const { EffectComposer } = await import('/npm/three/examples/jsm/postprocessing/EffectComposer.js'), { RenderPass } = await import('/npm/three/examples/jsm/postprocessing/RenderPass.js'),
     { UnrealBloomPass } = await import('/npm/three/examples/jsm/postprocessing/UnrealBloomPass.js'), { OutputPass } = await import('/npm/three/examples/jsm/postprocessing/OutputPass.js');
     const c = new EffectComposer(r); c.addPass(new RenderPass(scene, camera)); c.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), 0.2, 0.3, 0.8)); c.addPass(new OutputPass());
     requestAnimationFrame(function go() { requestAnimationFrame(go); step(); c.render(); });`,
    '<script type="importmap">{"imports":{"three":"/npm/three/build/three.module.js"}}</script>',
  ),
  // Served with security rules that allow nothing but its own files, and no strings where code may hide.
  strict: page('three', LOOP),
  webgl: flat(GL + AGAIN),
  // A small canvas, stretched, bordered and turned, in the middle of a page that has scrolled, with a label on top.
  placed: flat(
    `const g = c.getContext('2d'); ${AGAIN} scrollTo(0, 150);`,
    `<div style="height:200px"></div><div style="position:relative;width:420px;height:260px;margin-left:30px;transform:scale(.9)"><canvas id="c" width="320" height="180" style="width:380px;height:214px;border:5px solid #333;border-radius:20px;transform:rotate(3deg)"></canvas>
     <b id="label" style="position:absolute;left:40px;top:30px;font:30px sans-serif">Score 120</b></div><div style="height:900px"></div>`,
  ),
  // Drawn once, before anything could be painted, and see-through over the page's own color.
  still: flat("const g = c.getContext('2d'); draw(g, 640, 300, 0); g.clearRect(0, 0, 640, 80);").replace('margin:0', 'margin:0;background:#e9d9b0'),
  worker: flat(`const w = new Worker(URL.createObjectURL(new Blob([\`${BOXES}onmessage = (e) => { const c = e.data, g = c.getContext('2d'); let t = 0; (function go() { requestAnimationFrame(go); draw(g, c.width, c.height, (t += 0.03)); })(); }\`])));
   const off = c.transferControlToOffscreen(); w.postMessage(off, [off]);`),
  // With a picture from another site, which nobody may read back.
  tainted: flat(`const g = c.getContext('2d'), i = new Image(); i.onload = () => { ${AGAIN.replace('draw(g', 'g.drawImage(i, 0, 0); draw(g')} }; i.src = 'http://127.0.0.1:' + location.port + '/dot.svg';`),
  // An ordinary page, for "Paint this whole page".
  whole: `<!doctype html><meta charset="utf-8"><title>News</title><style>body{margin:0;font:17px/1.45 Georgia,serif}header{position:fixed;inset:0 0 auto;z-index:9;background:#0a6b52;color:#fff;font:bold 30px sans-serif;padding:10px 24px}
    main{padding:76px 24px;display:grid;grid-template-columns:2fr 1fr 1fr;gap:22px}h1{font-size:46px;line-height:1.05;margin:0 0 10px}h2{font-size:22px;line-height:1.15;margin:8px 0}img{width:100%;height:190px;object-fit:cover}article:first-child{grid-row:span 2}article:first-child img{height:330px}a{color:#0a5b8a}</style>
    <header>The Daily Test</header><main>${['Storm clears as harbor reopens to small boats', 'Bakers count on a warm spring', 'City plants its thousandth tree', 'A quiet win for the night buses', 'What the river gave back', 'Five soups for a cold week', 'The clock tower is right again', 'Old maps, new walks', 'Library stays open late']
      .map((t, i) => `<article><img src="/pictures/${i}"><h${i ? 2 : 1}><a href="#story${i}">${t}</a></h${i ? 2 : 1}><p>Neighbors met on Tuesday to talk it over, and most went home content. The rest stayed for tea, a second vote and a long look at the plans.</p></article>`)
      .join('')}</main>`,
  busy: null, // the same page, with a frame that never finishes loading, as ads can do
  frame: null, // the first page, in a frame from another address
};
PAGES.busy = PAGES.whole + '<iframe src="/never" style="position:absolute;top:2000px"></iframe>';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.glb': 'model/gltf-binary' };
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x'),
    path = decodeURIComponent(url.pathname),
    { port } = server.address(),
    send = (type, body, more = {}) => res.writeHead(200, { 'content-type': type, ...more }).end(body);
  try {
    if (!arg.serve && path === '/code.js')
      return send('text/javascript', `import * as THREE from '/npm/${url.searchParams.get('three')}/build/three.module.js';\n${SCENE}\n${url.searchParams.get('code')}`);
    if (path.startsWith('/pictures/')) {
      const all = readdirSync(join(root, 'public/paintings')).filter((f) => f.endsWith('.jpg'));
      return send('image/jpeg', readFileSync(join(root, 'public/paintings', all[+path.slice(10) % all.length])));
    }
    if (path === '/never') return void res.writeHead(200, { 'content-type': 'text/html' }).write('<p>An ad');
    if (path === '/dot.svg') return send('image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>');
    const name = path.slice(1);
    if (!arg.serve && name === 'frame')
      return send('text/html', page('', `<iframe src="http://127.0.0.1:${port}/three-180" style="border:0;width:100vw;height:100vh"></iframe>`));
    if (!arg.serve && name in PAGES)
      return send('text/html', PAGES[name], name === 'strict' ? { 'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; require-trusted-types-for 'script'; trusted-types 'none'" } : {});
    const base = resolve(arg.serve || join(root, 'node_modules')),
      file = join(base, path.replace(/^\/npm\//, '/').replace(/\/$/, '/index.html'));
    if (!file.startsWith(base + sep)) throw new Error('outside');
    send(TYPES[extname(file)] ?? 'application/octet-stream', readFileSync(file));
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, r));

// ---- The browser

const at = mkdtempSync(join(tmpdir(), 'painterly-')),
  ext = join(at, 'extension');
cpSync(join(root, 'extension/dist'), ext, { recursive: true });
const manifest = JSON.parse(readFileSync(join(ext, 'manifest.json'), 'utf8'));
writeFileSync(join(ext, 'manifest.json'), JSON.stringify({ ...manifest, host_permissions: manifest.optional_host_permissions }));

/** Average color of 16 x 16 parts of a screenshot, and how much neighboring pixels differ. */
async function measure(tab, png) {
  return tab.evaluate(async (src) => {
    const i = new Image();
    i.src = src;
    await i.decode();
    const g = new OffscreenCanvas(i.width, i.height).getContext('2d');
    g.drawImage(i, 0, 0);
    const { data, width: w, height: h } = g.getImageData(0, 0, i.width, i.height),
      cells = [];
    let rough = 0;
    for (let k = 4; k < data.length; k += 4) rough += Math.abs(data[k] - data[k - 4]);
    for (let y = 0; y + 16 <= h; y += 16)
      for (let x = 0; x + 16 <= w - 250; x += 16) // the controls cover the right side
        for (let c = 0; c < 3; c++) {
          let sum = 0;
          for (let j = 0; j < 256; j++) sum += data[((y + (j >> 4)) * w + x + (j & 15)) * 4 + c];
          cells.push(sum / 256);
        }
    return { cells, rough: (rough / data.length) * 4 };
  }, `data:image/png;base64,${png.toString('base64')}`);
}

async function check(name) {
  const context = await chromium.launchPersistentContext(join(at, name.replace(/\W/g, '-')), {
      channel: 'chromium',
      headless: true,
      viewport: { width: +arg.width, height: +arg.height },
      args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--auto-accept-this-tab-capture', ...(arg.webgpu ? ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader'] : [])],
    }),
    problems = new Set(),
    wait = (s) => new Promise((r) => setTimeout(r, s * 1000));
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker')),
      id = new URL(worker.url()).host,
      blank = await context.newPage(),
      tab = await context.newPage(),
      heard = (text) => /favicon|swiftshader|GPU stall|404|AudioContext/i.test(text) || problems.add(text.slice(0, 300));
    tab.on('pageerror', (e) => heard(e.message));
    tab.on('console', (m) => ['error', 'warning'].includes(m.type()) && heard(m.text()));
    worker.on('console', (m) => m.type() === 'error' && heard(m.text()));
    const address = arg.url || `http://localhost:${server.address().port}/${arg.serve ? arg.path : name}`;
    await tab.goto(address, { timeout: 180_000, waitUntil: name === 'busy' ? 'domcontentloaded' : 'load' });
    await wait(1);

    // The popup, opened as a page of its own and told which tab it belongs to.
    const popup = async () => {
      const p = await context.newPage();
      p.on('pageerror', (e) => heard('popup: ' + e.message));
      await p.addInitScript((url) => {
        const all = chrome.tabs.query.bind(chrome.tabs);
        chrome.tabs.query = async () => (await all({})).filter((t) => t.url === url).slice(0, 1);
      }, tab.url());
      await p.goto(`chrome-extension://${id}/popup.html`);
      await p.waitForFunction(() => document.getElementById('say').textContent && document.getElementById('main').onclick);
      return p;
    };
    let p = await popup();
    if (arg.set) await worker.evaluate((set) => chrome.storage.local.set(set), { [['whole', 'busy'].includes(name) || arg.whole ? 'page-look' : `look:${new URL(address).host}`]: JSON.parse(arg.set) });
    if (['whole', 'busy'].includes(name) || arg.whole) return { name, ...(await tryWhole(tab, blank, p, popup, name)), problems: [...problems] };
    const before = await p.textContent('#say');
    await Promise.all([tab.waitForEvent('load', { timeout: 180_000 }), p.click('#main')]);
    await tab.bringToFront();
    if (arg.click) await tab.click(arg.click, { timeout: 180_000 });
    const frames = () => tab.frames(),
      status = async () => {
        for (const f of frames()) {
          const s = await f.evaluate(() => globalThis.pjxPainterly?.status()).catch(() => null);
          if (s && s.state !== 'waiting') return s;
        }
        return null;
      };
    let state = null;
    for (let i = 0; i < 240 && !['painting', 'failed'].includes((state = await status())?.state); i++) await wait(0.5);
    await wait(+arg.seconds);
    state = await status();
    const painted = await tab.screenshot({ path: join(arg.out, `${name}-painted.png`), timeout: 180_000 });
    p = await popup();
    const after = await p.textContent('#say');
    await p.close();
    await tab.bringToFront();
    if (name === 'frame') await tab.frames()[1].locator('canvas').click({ position: { x: 20, y: 300 } });
    await tab.keyboard.press('Alt+KeyO');
    await wait(1.5);
    const plain = await tab.screenshot({ path: join(arg.out, `${name}-original.png`), timeout: 180_000 }),
      [a, b] = [await measure(blank, painted), await measure(blank, plain)],
      off = a.cells.reduce((s, v, i) => s + Math.abs(v - b.cells[i]), 0) / a.cells.length;
    const controls = name === 'three-180' ? await tryControls(tab, popup, () => status().then((s) => s?.state)) : undefined;
    return {
      name,
      controls,
      ok: name === 'tainted' ? state?.state === 'failed' && /another site/.test(state.why) : (controls ?? 'work') === 'work' && state?.state === 'painting' && a.rough > b.rough * (name === 'placed' ? 1.15 : 1.3) && off < 15 && !problems.size,
      ...state,
      off: +off.toFixed(1),
      rough: `${b.rough.toFixed(1)} to ${a.rough.toFixed(1)}`,
      popup: [before, after],
      problems: [...problems],
    };
  } catch (e) {
    return { name, ok: false, failed: e.message.slice(0, 400), problems: [...problems] };
  } finally {
    await context.close();
  }
}

/** A style and a slider change the painting and are still there after a reload, and turning the site off leaves nothing behind. */
async function tryControls(tab, popup, state) {
  const until = async (what) => {
    for (let i = 0; i < 60; i++) {
      if (await what()) return true;
      await new Promise((r) => setTimeout(r, 500));
    }
    return false;
  };
  await tab.keyboard.press('Alt+KeyO');
  await tab.getByLabel('Style').selectOption('Contour');
  await tab.getByLabel('Brush size').fill('1.7');
  await new Promise((r) => setTimeout(r, 500));
  await tab.reload();
  if (!(await until(async () => (await state()) === 'painting'))) return 'no painting after a reload';
  const now = [await tab.getByLabel('Style').inputValue(), await tab.getByLabel('Brush size').inputValue()].join();
  if (Math.abs(parseFloat(now.split(',')[1]) - 1.7) > 0.02 || !now.startsWith('Contour')) return 'not kept: ' + now;
  await new Promise((r) => setTimeout(r, 8000));
  await tab.screenshot({ path: join(arg.out, 'controls.png'), timeout: 60_000 });
  await tab.keyboard.press('Alt+KeyP');
  if (await tab.getByLabel('Style').isVisible()) return 'Alt+P does not hide the controls';
  const p = await popup();
  await p.click('#panel');
  await tab.bringToFront();
  if (!(await until(() => tab.getByLabel('Style').isVisible()))) return 'the popup does not bring the controls back';
  const q = await popup();
  await Promise.all([tab.waitForEvent('load'), q.click('#main')]);
  return (await tab.evaluate(() => 'pjxPainterly' in globalThis)) ? 'still there after turning the site off' : 'work';
}

/** The whole page is painted, follows as it scrolls, lets clicks through, and is left as it was. */
async function tryWhole(tab, blank, p, popup, name) {
  const wait = (s) => new Promise((r) => setTimeout(r, s * 1000)),
    shot = (what) => tab.screenshot({ path: join(arg.out, `${name}-${what}.png`), timeout: 180_000 }),
    off = (a, b) => a.cells.reduce((s, v, i) => s + Math.abs(v - b.cells[i]), 0) / a.cells.length,
    style = () => tab.evaluate(() => document.documentElement.getAttribute('style')),
    before = await measure(blank, await shot('original')),
    was = await style();
  await p.click('#page');
  await tab.bringToFront();
  await wait(1);
  const asks = tab.getByRole('button', { name: 'Click here to paint this page' }),
    asked = await asks.isVisible().catch(() => false);
  if (asked) await asks.click();
  await tab.getByLabel('Style').waitFor({ timeout: 60_000 });
  await wait(+arg.seconds);
  const painted = await measure(blank, await shot('painted'));
  await tab.evaluate(() => scrollTo(0, 500));
  await wait(+arg.seconds);
  const scrolled = await measure(blank, await shot('scrolled'));
  if (!arg.url && !arg.serve) await tab.getByRole('link', { name: 'Five soups' }).click({ timeout: 60_000 });
  const clicked = new URL(tab.url()).hash;
  await tab.evaluate(() => scrollTo(0, 500));
  const q = await popup();
  await q.click('#page');
  await tab.bringToFront();
  await wait(1);
  const plain = await measure(blank, await shot('scrolled-original')),
    left = await tab.evaluate(() => document.querySelectorAll('pjx-painting').length),
    result = { asked, off: [off(before, painted), off(plain, scrolled)].map((v) => +v.toFixed(1)), rough: [before, painted].map((m) => +m.rough.toFixed(1)), clicked, left, style: [was, await style()].map((v) => v ?? '') };
  return { ok: result.off.every((v) => v < 20) && result.off[0] > 1 && clicked === '#story5' && !left && result.style[0] === result.style[1], ...result };
}

const names = arg.url || arg.serve ? ['page'] : arg.only ? arg.only.split(',') : Object.keys(PAGES);
let bad = 0;
await Promise.all(
  [0, 1, 2].map(async () => {
    for (let n; (n = names.shift()); ) {
      const result = await check(n);
      if (!result.ok) bad++;
      console.log(JSON.stringify(result, null, 1));
    }
  }),
);
server.close();
rmSync(at, { recursive: true, force: true });
process.exit(bad ? 1 : 0);
