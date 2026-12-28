// Paints three.js's own examples, which know nothing of the painter, to find scenes that it cannot handle. Each page runs
// untouched: only its `three` import is swapped for one whose renderer paints where the page draws to the canvas.
// It needs Playwright (see capture.mjs) and a checkout of three.js with the examples:
//   git clone --depth 1 --branch r180 https://github.com/mrdoob/three.js ../three
//
//   npm run build:lib && node tools/examples.mjs --three ../three --out shots/wild
//   node tools/examples.mjs --three ../three --lib ../other-checkout/lib --pages webgl_shadowmap,webgl_lights_hemisphere
//
// The clock is stepped, so two versions paint the same moments. For each page it saves `<page>.jpg`: the plain picture, the
// painting at that moment, and the plain picture and painting 1/4 s later. Printed for each page:
//   way       how it was painted. scene = in place of the page's one `render`; page = everything the page draws, with
//             `Painterly.paint`; picture = the same, but no scene was found, so from the finished picture alone
//   frames    how many the painter painted. 0 = nothing was drawn on the canvas
//   bare      share of the picture where strokes cover less than half
//   off       how far the painting's colors are from the page's own, averaged over 16 x 16 pixels, in levels of 255
//   stay      share of strokes that live on for 1/6 s. Low = they lose their surface, or do not follow it
//   problems  what the page or the painter complained about
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extname, join, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';

const { values: arg } = parseArgs({
  options: {
    three: { type: 'string', default: '../three' },
    lib: { type: 'string', default: 'lib' },
    out: { type: 'string', default: 'shots/examples' },
    pages: {
      type: 'string',
      default:
        'webgl_animation_keyframes,webgl_animation_skinning_morph,webgl_batch_lod_bvh,webgl_buffergeometry,' +
        'webgl_camera,webgl_clipping,webgl_geometry_terrain,webgl_instancing_dynamic,webgl_lights_hemisphere,' +
        'webgl_materials_displacementmap,webgl_morphtargets_horse,webgl_points_waves,webgl_shaders_ocean,' +
        'webgl_shadowmap,webgl_sprites,webgl_water,webgl_buffergeometry_instancing,webgl_gpgpu_birds_gltf,' +
        // These draw in several steps.
        'webgl_postprocessing,webgl_postprocessing_unreal_bloom_selective,webgl_postprocessing_dof,' +
        'webgl_postprocessing_outline,webgl_postprocessing_gtao,webgl_postprocessing_masking,webgl_multiple_views',
    },
    as: { type: 'string', default: 'auto' }, // the way to paint: scene, page, picture, or auto = page if it draws in several steps
    style: { type: 'string', default: 'Dabs' },
    width: { type: 'string', default: '480' },
    height: { type: 'string', default: '270' },
    seconds: { type: 'string', default: '2.8' },
    film: { type: 'string', default: '0' }, // also save this many painted frames, 30 a second, as <page>/0000.jpg and so on
    at: { type: 'string', default: '4' }, // how many pages at once
  },
});
const three = resolve(arg.three),
  lib = resolve(arg.lib),
  { chromium } = createRequire(import.meta.url)('playwright');
mkdirSync(arg.out, { recursive: true });

const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.mp4': 'video/mp4',
};
const SHIM = `export * from '/build/three.module.js';
import * as T from '/build/three.module.js';
export class WebGLRenderer extends T.WebGLRenderer {
  constructor(o) { super(o); const plain = this.render.bind(this); this.render = (s, c) => window.wild.render(this, plain, s, c); }
}`;
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  try {
    let body;
    if (path === '/shim.js') body = SHIM;
    else {
      const [root, rest] = path.startsWith('/painterly/') ? [lib, path.slice(10)] : [three, path],
        file = join(root, rest);
      if (!file.startsWith(root + sep)) throw new Error('outside');
      body = readFileSync(file);
      if (path.endsWith('.html')) body = String(body).replace(/"three": *"[^"]*"/, '"three": "/shim.js"');
    }
    res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, 'localhost', r));

// Runs in the page before anything else.
function setUp({ style, width, height, as }) {
  let now = 1000,
    queue = new Map(),
    next = 1;
  performance.now = () => now;
  Date.now = () => 1.7e12 + now;
  window.requestAnimationFrame = (f) => (queue.set(next, f), next++);
  window.cancelAnimationFrame = (i) => queue.delete(i);
  Object.defineProperty(window, 'devicePixelRatio', { value: 1 });
  let seed = 1; // the same scene every time
  Math.random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const wild = (window.wild = {
    paint: false,
    frames: 0,
    painterly: null,
    busy: false,
    renderer: null,
    camera: null,
    shots: null,
    dt: 0,
    whole: as === 'page' || as === 'picture', // paint all the page draws, not one `render`
    calls: 0, // of `render` in this step, by the page itself
    deep: 0,
    onDemand: false, // some pages draw only when something changes
    step(ms) {
      now += ms;
      wild.dt = ms / 1000;
      const run = [...queue.values()];
      queue = new Map();
      wild.calls = 0;
      const draw = () => {
        for (const f of run)
          try {
            f(now);
          } catch (e) {
            console.error(String(e)); // some pages draw before they have loaded
          }
        if (wild.onDemand) dispatchEvent(new Event('resize'));
      };
      if (wild.paint && wild.whole && wild.renderer) wild.page(draw);
      else draw();
      if (as === 'auto' && wild.calls > 1) wild.whole = true;
    },
    make(renderer) {
      wild.painterly ??= new wild.Painterly(renderer, { style, quality: 'full' });
      return wild.painterly;
    },
    page(draw) {
      const { renderer, shots } = wild,
        canvas = renderer.domElement,
        painterly = wild.make(renderer);
      if (as === 'picture') painterly.steps ??= { watch: (f) => (f(), { drawn: true, found: false }) };
      painterly.paint(() => {
        draw();
        if (!shots) return;
        renderer.setRenderTarget(null);
        shots.push(canvas.toDataURL('image/png'));
        wild.plain = wild.pixels(renderer);
      }, wild.dt);
      if (shots) {
        shots.push(canvas.toDataURL('image/png'));
        wild.painted = wild.pixels(renderer);
      }
      if (wild.calls) wild.frames++;
    },
    pixels(renderer) {
      const gl = renderer.getContext(),
        { width: w, height: h } = renderer.domElement,
        px = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      return { w, h, px };
    },
    render(renderer, plain, scene, camera) {
      if (!wild.busy && !wild.deep) {
        wild.calls++;
        wild.renderer = renderer;
      }
      if (wild.whole) {
        wild.deep++; // a mirror draws from within a draw
        try {
          return plain(scene, camera);
        } finally {
          wild.deep--;
        }
      }
      const own = !wild.busy && !renderer.getRenderTarget() && (camera.isPerspectiveCamera || (camera.isOrthographicCamera && scene.isScene && !scene.children[0]?.material?.uniforms?.tDiffuse)) && !renderer.getScissorTest();
      if (!own || !wild.paint || (wild.camera && wild.camera !== camera)) {
        wild.deep++;
        try {
          return plain(scene, camera);
        } finally {
          wild.deep--;
        }
      }
      wild.busy = true;
      try {
        wild.camera = camera; // not what a page draws on top, such as buttons
        wild.make(renderer);
        const canvas = renderer.domElement;
        if (wild.shots) {
          plain(scene, camera);
          wild.shots.push(canvas.toDataURL('image/png'));
          wild.plain = wild.pixels(renderer);
        }
        wild.painterly.render(scene, camera, wild.dt);
        if (wild.shots) {
          wild.shots.push(canvas.toDataURL('image/png'));
          wild.painted = wild.pixels(renderer);
        }
        wild.shots = null;
        wild.frames++;
      } finally {
        wild.busy = false;
      }
    },
  });
}

// Runs in the page, once it has loaded.
async function measure({ seconds, film }) {
  const { wild } = window,
    kept = [],
    grab = () => {
      wild.shots = kept;
      wild.step(1000 / 30);
      wild.shots = null;
    };
  wild.Painterly = (await import('/painterly/index.js')).Painterly;
  wild.paint = true;
  const pause = () => new Promise((r) => setTimeout(r));
  for (let i = 0; i < seconds * 15; i++) {
    wild.step(1000 / 15); // coarse, because software rendering is slow
    if (i % 5 === 0) await pause();
    if (i === 1 && !wild.frames) wild.onDemand = true;
    if (i === 8 && !wild.frames) return { frames: 0, shots: [] };
  }
  const { painter } = wild.painterly,
    { renderer } = wild,
    gl = renderer.getContext(),
    read = (target, texture = 0) => {
      const { width: w, height: h } = target,
        px = new Float32Array(w * h * 4),
        was = renderer.getRenderTarget();
      renderer.setRenderTarget(target);
      gl.readBuffer(gl.COLOR_ATTACHMENT0 + texture);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.FLOAT, px);
      gl.readBuffer(gl.COLOR_ATTACHMENT0);
      renderer.setRenderTarget(was);
      return px;
    };
  grab();
  const paint = read(painter.paint),
    { width: w, height: h } = painter.paint,
    px8 = new Uint8Array(w * h * 4);
  renderer.setRenderTarget(painter.ldr);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px8);
  renderer.setRenderTarget(null);
  let bare = 0,
    full = 0,
    off = 0,
    cells = 0;
  for (let i = 3; i < paint.length; i += 4) {
    if (!wild.painterly.blind && px8[i] < 128) continue; // a transparent canvas, where only the page behind it shows
    full++;
    if (paint[i] <= 0.5) bare++;
  }
  const { plain, painted } = wild;
  for (let y = 0; y + 16 <= plain.h; y += 16)
    for (let x = 0; x + 16 <= plain.w; x += 16, cells++)
      for (let k = 0; k < 3; k++) {
        let d = 0;
        for (let j = 0; j < 256; j++) {
          const i = ((y + (j >> 4)) * plain.w + x + (j & 15)) * 4 + k;
          d += painted.px[i] - plain.px[i];
        }
        off += Math.abs(d) / 256 / 3;
      }
  const a = [0, 1].map((k) => read(painter.state[0], k));
  for (let i = 0; i < 5; i++) wild.step(1000 / 30);
  const b = [0, 1].map((k) => read(painter.state[0], k));
  let all = 0,
    stay = 0;
  if (a[0].length === b[0].length)
    for (let i = 3; i < a[0].length; i += 4) {
      if (a[0][i] < 1) continue;
      all++;
      if (b[0][i] > 0 && Math.abs((a[1][i] % 1) - (b[1][i] % 1)) < 1e-6) stay++;
    }
  wild.step(1000 / 30);
  grab();
  const frames = [];
  for (let i = 0; i < film; i++) {
    wild.step(1000 / 30);
    frames.push(renderer.domElement.toDataURL('image/jpeg', 0.92));
    if (i % 5 === 0) await pause();
  }
  return {
    way: !wild.whole ? 'scene' : wild.painterly.blind ? 'picture' : 'page',
    film: frames,
    frames: wild.frames,
    bare: +((bare / full) * 100).toFixed(1),
    off: +(off / cells).toFixed(1),
    stay: +((stay / Math.max(all, 1)) * 100).toFixed(0),
    shots: kept,
  };
}

async function sheet(browser, shots, file) {
  const page = await browser.newPage();
  await page.setContent(
    `<body style="margin:0"><div style="display:grid;grid-template-columns:1fr 1fr;gap:4px;width:max-content">${shots.map((s) => `<img src="${s}">`).join('')}</div>`,
  );
  await page.locator('div').screenshot({ path: file, type: 'jpeg', quality: 88 });
  await page.close();
}

async function paint(name) {
  const browser = await chromium.launch({
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
    }),
    problems = new Set();
  const heard = (text) =>
    /favicon|swiftshader|GPU stall|404/i.test(text) || problems.add(text.slice(0, 300));
  try {
    const page = await browser.newPage({ viewport: { width: +arg.width, height: +arg.height } });
    page.setDefaultTimeout(400_000);
    page.on('pageerror', (e) => heard(e.message));
    page.on('console', (m) => ['error', 'warning'].includes(m.type()) && heard(m.text()));
    await page.addInitScript(setUp, { style: arg.style, width: +arg.width, height: +arg.height, as: arg.as });
    await page.goto(`http://localhost:${server.address().port}/examples/${name}.html`);
    await page.waitForLoadState('networkidle', { timeout: 60_000 }).catch(() => heard('still loading'));
    await page.evaluate(async () => {
      document.querySelector('#startButton')?.click();
      for (let i = 0; i < 6; i++) {
        window.wild.step(1);
        await new Promise((r) => setTimeout(r, 150)); // decoding goes on after the network is quiet
      }
    });
    await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => {});
    const { shots, film = [], ...numbers } = await Promise.race([
      page.evaluate(measure, { seconds: +arg.seconds, film: +arg.film }),
      new Promise((_, no) => setTimeout(() => no(new Error('took over 6 minutes')), 360_000).unref()),
    ]);
    if (shots.length) await sheet(browser, shots, `${arg.out}/${name}.jpg`);
    if (film.length) mkdirSync(`${arg.out}/${name}`, { recursive: true });
    film.forEach((url, i) =>
      writeFileSync(`${arg.out}/${name}/${String(i).padStart(4, '0')}.jpg`, Buffer.from(url.split(',')[1], 'base64')),
    );
    return { page: name, ...numbers, problems: [...problems] };
  } catch (e) {
    return { page: name, failed: e.message.slice(0, 300), problems: [...problems] };
  } finally {
    await browser.close();
  }
}

const pages = arg.pages.split(','),
  results = [];
await Promise.all(
  Array.from({ length: +arg.at }, async () => {
    for (let name; (name = pages.shift()); ) {
      results.push(await paint(name));
      console.log(JSON.stringify(results.at(-1))); // as each finishes, since software rendering is slow
    }
  }),
);
writeFileSync(`${arg.out}/results.json`, JSON.stringify(results, null, 1));
server.close();
