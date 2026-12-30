// Makes src/marks.webp, the picture of real brush marks that the strokes are cut from, out of scanned or photographed sheets of
// paint strokes. It needs Playwright, like tools/capture.mjs. The sheets are not in this repository; public/brushes/CREDITS.md
// says where they come from.
//
//   node tools/brush-marks.mjs --sheets a.jpg,b.jpg --list shots/marks.png    (every stroke found, straightened and numbered)
//   node tools/brush-marks.mjs --sheets a.jpg,b.jpg                           (writes src/marks.webp from the strokes in PICK)
//
// A sheet should be dark paint on white paper, evenly lit, with a gap between strokes, and at least 200 pixels across a stroke.
// Thin printed lines and small print between the strokes do not matter.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';

// Which strokes to use, by the numbers that `--list` shows. One row for each shape: round, flat, dragged, smeared.
const PICK = [
  [27, 12, 22, 38],
  [20, 29, 37, 2],
  [9, 30, 10, 3],
  [18, 17, 26, 1],
];

const { values: arg } = parseArgs({
  options: {
    sheets: { type: 'string' },
    list: { type: 'string' },
    out: { type: 'string', default: 'src/marks.webp' },
    quality: { type: 'string', default: '0.2' },
  },
});
if (!arg.sheets) throw new Error('Give the sheets, as --sheets a.jpg,b.jpg');
const { chromium } = createRequire(import.meta.url)('playwright'),
  browser = await chromium.launch(),
  page = await browser.newPage();
page.on('console', (m) => console.log(m.text()));
try {
  const sheets = arg.sheets.split(',').map((f) => `data:image/${f.endsWith('.png') ? 'png' : 'jpeg'};base64,` + readFileSync(f, 'base64')),
    url = await page.evaluate(make, { sheets, pick: arg.list ? null : PICK, quality: +arg.quality }),
    to = arg.list ?? arg.out;
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, Buffer.from(url.split(',')[1], 'base64'));
  console.log(to, Math.round(url.length * 0.75 / 1024) + ' KB');
} finally {
  await browser.close();
}

// Runs in the page.
async function make({ sheets, pick, quality }) {
  const CW = 512, // one mark: the size of a cell of the brush texture in src/painter.ts
    CH = 256,
    clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)),
    marks = [];

  for (const url of sheets) {
    const img = await createImageBitmap(await (await fetch(url)).blob()),
      { width: w, height: h } = img,
      g = new OffscreenCanvas(w, h).getContext('2d');
    g.drawImage(img, 0, 0);
    const px = g.getImageData(0, 0, w, h).data,
      lum = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) lum[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
    const sorted = lum.filter((_, i) => i % 97 === 0).sort(),
      paper = sorted[Math.floor(sorted.length * 0.6)],
      paint = sorted[Math.floor(sorted.length * 0.03)],
      // How much of a pixel is painted. Ridges that catch the light are still paint.
      cover = (l) => clamp((paper - 0.1 * (paper - paint) - l) / (0.45 * (paper - paint)));

    // Find the strokes in a small copy, where thin lines and print fade away.
    const S = 8,
      sw = Math.floor(w / S),
      sh = Math.floor(h / S),
      small = new Float32Array(sw * sh);
    for (let y = 0; y < sh * S; y++)
      for (let x = 0; x < sw * S; x++) small[Math.floor(y / S) * sw + Math.floor(x / S)] += cover(lum[y * w + x]) / (S * S);
    const id = new Int32Array(sw * sh).fill(-1),
      found = [];
    for (let s = 0; s < id.length; s++) {
      if (id[s] >= 0 || small[s] < 0.4) continue;
      const todo = [s],
        own = [];
      id[s] = found.length;
      while (todo.length) {
        const c = todo.pop(),
          cx = c % sw,
          cy = (c - cx) / sw;
        own.push(c);
        for (let j = -2; j <= 2; j++)
          for (let i = -2; i <= 2; i++) {
            const n = (cy + j) * sw + cx + i;
            if (cx + i < 0 || cy + j < 0 || cx + i >= sw || cy + j >= sh || id[n] >= 0 || small[n] < 0.3) continue;
            id[n] = found.length;
            todo.push(n);
          }
      }
      found.push(own);
    }
    const big = found.map((own, k) => ({ own, k })).filter(({ own }) => own.length > (0.0035 * sw * sh));
    big.sort((a, b) => Math.round((a.own[0] / sw - b.own[0] / sw) / (sh / 8)) || (a.own[0] % sw) - (b.own[0] % sw));

    for (const { own, k } of big) {
      // Its own pixels, with a little room around them for loose bristles.
      const near = new Uint8Array(sw * sh);
      for (const c of own)
        for (let j = -4; j <= 4; j++)
          for (let i = -4; i <= 4; i++) {
            const n = c + j * sw + i;
            if (n >= 0 && n < near.length && (id[n] === k || small[n] < 0.3)) near[n] = 1;
          }
      const A = (x, y) => {
        x = Math.round(x);
        y = Math.round(y);
        if (x < 0 || y < 0 || x >= w || y >= h || !near[Math.min(sh - 1, y >> 3) * sw + Math.min(sw - 1, x >> 3)]) return null;
        return lum[y * w + x];
      };
      // Its long axis, then the middle of its two sides along that axis, as a smooth curve.
      let n = 0, mx = 0, my = 0, xx = 0, yy = 0, xy = 0;
      const pts = [];
      for (const c of own)
        for (let j = 1; j < S; j += 3)
          for (let i = 1; i < S; i += 3) {
            const x = (c % sw) * S + i,
              y = Math.floor(c / sw) * S + j;
            if (cover(lum[y * w + x]) > 0.5) pts.push([x, y]), n++, (mx += x), (my += y);
          }
      mx /= n;
      my /= n;
      for (const [x, y] of pts) (xx += (x - mx) ** 2), (yy += (y - my) ** 2), (xy += (x - mx) * (y - my));
      const th = 0.5 * Math.atan2(2 * xy, xx - yy),
        c = Math.cos(th),
        s = Math.sin(th),
        on = pts.map(([x, y]) => [(x - mx) * c + (y - my) * s, -(x - mx) * s + (y - my) * c]),
        along = on.map((p) => p[0]).sort((a, b) => a - b),
        from = along[Math.floor(n * 0.002)],
        to = along[Math.floor(n * 0.998)],
        half = (to - from) / 2,
        mid = (to + from) / 2,
        bins = Array.from({ length: 20 }, () => []);
      for (const [a, b] of on) bins[clamp(Math.floor(((a - from) / (to - from)) * 20), 0, 19)].push(b);
      const M = Array.from({ length: 4 }, () => new Float64Array(5)),
        widths = [];
      bins.forEach((b, i) => {
        if (b.length < 20) return;
        b.sort((p, q) => p - q);
        const lo = b[Math.floor(b.length * 0.03)],
          hi = b[Math.floor(b.length * 0.97)],
          t = ((i + 0.5) / 20) * 2 - 1,
          wt = i < 2 || i > 17 ? 0.15 : 1; // slanted ends pull the middle to one side
        widths.push((hi - lo) / 2);
        for (let r = 0; r < 4; r++) {
          for (let q = 0; q < 4; q++) M[r][q] += wt * t ** (r + q);
          M[r][4] += (wt * t ** r * (hi + lo)) / 2;
        }
      });
      for (let r = 0; r < 4; r++) M[r][r] += r > 1 ? 0.05 : 0;
      for (let r = 0; r < 4; r++)
        for (let q = 0; q < 4; q++)
          if (q !== r) {
            const f = M[q][r] / M[r][r];
            for (let e = r; e < 5; e++) M[q][e] -= f * M[r][e];
          }
      const K = M.map((row, r) => row[4] / row[r]),
        bend = (t) => K[0] + K[1] * t + K[2] * t * t + K[3] * t ** 3,
        lean = (t) => (K[1] + 2 * K[2] * t + 3 * K[3] * t * t) / half;
      widths.sort((a, b) => a - b);
      const reach = widths[Math.floor(widths.length * 0.8)] * 1.18;

      // Straighten it. `u` runs along the stroke, `v` across.
      const L = new Float32Array(CW * CH).fill(paper),
        a = new Float32Array(CW * CH);
      for (let y = 0; y < CH; y++)
        for (let x = 0; x < CW; x++) {
          const t = (((x + 0.5) / CW) * 2 - 1) * 1.05,
            v = (((y + 0.5) / CH) * 2 - 1) * reach,
            d = lean(t),
            q = 1 / Math.hypot(1, d),
            p = mid + t * half - v * d * q,
            r = bend(t) + v * q,
            fx = mx + p * c - r * s,
            fy = my + p * s + r * c,
            x0 = Math.floor(fx),
            y0 = Math.floor(fy);
          let l = 0, m = 0;
          for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
            const o = A(x0 + i, y0 + j),
              k = Math.abs(1 - i - (fx - x0)) * Math.abs(1 - j - (fy - y0));
            l += k * (o ?? paper);
            m += k * (o === null ? 0 : cover(o));
          }
          L[y * CW + x] = l;
          a[y * CW + x] = m;
        }
      // The loaded end comes first. Paint runs out towards the other.
      let first = 0, last = 0;
      for (let i = 0; i < a.length; i++) i % CW < CW / 2 ? (first += a[i]) : (last += a[i]);
      const turn = last > first,
        at = (v, i) => v[turn ? v.length - 1 - i : i],
        ll = L.map((_, i) => at(L, i)),
        aa = a.map((_, i) => at(a, i));

      // Bristles: how much more light a ridge catches than the paint around it. Paper grain is evened out along the stroke.
      const blur = (src, wt, rx, ry) => {
        let num = src.map((x, i) => x * wt[i]),
          den = wt.slice();
        for (const [R, step, len] of [[rx, 1, CW], [ry, CW, CH]]) {
          const run = (v) => {
            const o = new Float32Array(v.length);
            for (let i = 0; i < v.length; i++) {
              const p = step === 1 ? i % CW : Math.floor(i / CW);
              for (let j = -R; j <= R; j++) if (p + j >= 0 && p + j < len) o[i] += v[i + j * step] * (1 - Math.abs(j) / (R + 1));
            }
            return o;
          };
          num = run(num);
          den = run(den);
        }
        return num.map((x, i) => x / Math.max(den[i], 1e-3));
      };
      const solid = aa.map((x) => (x > 0.97 ? 1 : 0.002)),
        fine = blur(ll, solid, 22, 2),
        base = blur(ll, solid, 60, 34),
        ridge = fine.map((x, i) => x - base[i]);
      // Spread evenly from dark to light. A few ridges glint far more than the rest, which would leave those flat.
      const order = ridge.filter((_, i) => solid[i] === 1).sort(),
        rank = (x) => {
          let lo = 0, hi = order.length;
          while (lo < hi) {
            const m = (lo + hi) >> 1;
            if (order[m] < x) lo = m + 1;
            else hi = m;
          }
          return lo / order.length;
        },
        spread = order[Math.floor(order.length * 0.84)] - order[Math.floor(order.length * 0.16)];
      marks.push({
        br: ridge.map((x, i) => rank(x) * aa[i] + 0.35 * (1 - aa[i])),
        a: aa,
        info: `cover ${((first + last) / a.length).toFixed(2)}, shape ${(half / reach).toFixed(1)}, ridges ${spread.toFixed(1)}`,
      });
    }
  }

  // The marks side by side: bristles in the upper half, cover in the lower.
  const rows = pick ? pick.length : Math.ceil(marks.length / 4),
    cells = pick ? pick.flat() : marks.map((_, i) => i),
    out = new OffscreenCanvas(CW * 4, CH * rows * (pick ? 2 : 1)),
    g = out.getContext('2d');
  cells.forEach((k, i) => {
    const { br, a, info } = marks[k],
      X = (i % 4) * CW,
      Y = Math.floor(i / 4) * CH,
      put = (v, y) => {
        const d = new ImageData(CW, CH);
        for (let j = 0; j < v.length; j++) (d.data[j * 4] = d.data[j * 4 + 1] = d.data[j * 4 + 2] = v[j] * 255), (d.data[j * 4 + 3] = 255);
        g.putImageData(d, X, y);
      };
    if (pick) put(br, Y), put(a, Y + CH * rows);
    else {
      put(br.map((x, j) => 1 - a[j] + a[j] * x * 0.8), Y);
      g.fillStyle = '#c00';
      g.font = '28px sans-serif';
      g.fillText(`${k}: ${info}`, X + 8, Y + 28);
    }
  });
  const blob = await out.convertToBlob(pick ? { type: 'image/webp', quality } : { type: 'image/png' });
  return new Promise((r) => {
    const f = new FileReader();
    f.onload = () => r(f.result);
    f.readAsDataURL(blob);
  });
}
