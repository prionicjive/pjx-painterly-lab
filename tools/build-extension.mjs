// Builds the Chrome extension into extension/dist, ready for "Load unpacked" on chrome://extensions.
//
//   npm run build:extension
//   npm run build:extension -- --zip painterly.zip    also packs it (needs Python)
//
// The painter is built once for each version of three.js in PAINTERS, because it has to match the page's. To add one, install it
// as `three-<version>` and run tools/extension-check.mjs.
import { copyFileSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { build } from 'vite';

const { values: arg } = parseArgs({ options: { zip: { type: 'string' }, quick: { type: 'boolean', default: false } } });
const root = join(dirname(fileURLToPath(import.meta.url)), '..'),
  from = join(root, 'extension'),
  out = join(from, 'dist');

/** `from`: the first version of a page's three.js to use it for. See "Other people's pages" in docs/technique-notes.md for what was tried. */
const PAINTERS = [
  { three: 170, from: 0, name: 'three-170' },
  { three: 180, from: 172, name: 'three' },
  { three: 188, from: 182, name: 'three-188' },
];

const bundle = (entry, name, more = {}) =>
  build({
    root,
    configFile: false,
    logLevel: 'warn',
    publicDir: false,
    define: { PAINTERS: JSON.stringify(PAINTERS.map(({ three, from }) => ({ three, from }))) },
    resolve: more.three ? { alias: [{ find: /^three$/, replacement: join(root, 'node_modules', more.three, 'build/three.module.js') }] } : {},
    build: {
      target: 'chrome119',
      outDir: out,
      emptyOutDir: false,
      minify: !arg.quick,
      lib: { entry: join(from, 'src', entry), formats: [more.format ?? 'iife'], name: 'painterly', fileName: () => name },
      // three.js complains if it finds another copy on the page, and takes its place in developer tools.
      rollupOptions: more.three
        ? {
            output: {
              intro: 'const theirs=[window.__THREE__,window.__THREE_DEVTOOLS__];delete window.__THREE__;delete window.__THREE_DEVTOOLS__;',
              outro: '[window.__THREE__,window.__THREE_DEVTOOLS__]=theirs;',
            },
          }
        : {},
    },
  });

rmSync(out, { recursive: true, force: true });
await Promise.all([
  bundle('background.ts', 'background.js'),
  bundle('bridge.ts', 'bridge.js'),
  bundle('hook.ts', 'hook.js'),
  bundle('popup.ts', 'popup.js', { format: 'es' }),
  bundle('picture.ts', 'painter-picture.js', { three: 'three' }),
  bundle('page.ts', 'painter-page.js', { three: 'three' }),
  ...PAINTERS.map((p) => bundle('painter.ts', `painter-${p.three}.js`, { three: p.name })),
]);
for (const f of ['manifest.json', 'popup.html']) copyFileSync(join(from, f), join(out, f));
cpSync(join(from, 'icons'), join(out, 'icons'), { recursive: true });
writeFileSync(
  join(out, 'CREDITS.txt'),
  `three.js\n\n${readFileSync(join(root, 'node_modules/three/LICENSE'), 'utf8')}\n\n${readFileSync(join(root, 'public/brushes/CREDITS.md'), 'utf8')}`,
);
if (arg.zip) {
  const zip = resolve(arg.zip),
    pack = mkdtempSync(join(tmpdir(), 'painterly-'));
  // In a folder with a clear name, because that is what gets unpacked.
  cpSync(out, join(pack, 'painterly-extension'), { recursive: true });
  rmSync(zip, { force: true });
  execFileSync('python3', ['-c', 'import sys, shutil; shutil.make_archive(sys.argv[1], "zip", sys.argv[2], "painterly-extension")', zip.replace(/\.zip$/, ''), pack]);
  rmSync(pack, { recursive: true });
}
