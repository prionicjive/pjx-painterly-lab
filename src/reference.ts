// Studies a picture of a painting, so that a scene can be painted like it: its colors, its contrast and how its brush moved.
// It measures the whole picture once and copies no brushstroke. The result is an ordinary `BrushStyle` and a `Palette`.
import type { BrushStyle } from './painter.js';

/** The colors of a painting, in OKLab. */
export interface Palette {
  /** Its main colors as [lightness, a, b, share of the picture], largest share first. Always `COLORS` of them. */
  colors: [number, number, number, number][];
  /** The average color. */
  mean: [number, number, number];
  /** How far colors spread: the variance of lightness, of a and of b, and how a and b vary together. */
  spread: [number, number, number, number];
  /** Its darkest and lightest, leaving out the last hundredth. */
  range: [number, number];
  /** How much neighboring marks differ in color, 0 to 1. Dots of pure color are near 1. */
  mottled: number;
}
export const COLORS = 12;

/** What was measured, before it is turned into a style. Lengths are in 800ths of the picture's height. */
export interface Marks {
  /** Width and length of a usual mark. */
  width: number;
  length: number;
  /** How far marks turn over their own length and a bit, in radians. */
  bend: number;
  /** How clearly marks have a direction, 0 to 1. */
  directed: number;
  /** Contrast between neighboring marks, in lightness. */
  busy: number;
  /** The same in the quietest quarter of the picture. Flat color has none. */
  quiet: number;
  /** Share of the picture that is flat color. */
  flat: number;
  /** Share of the picture that is a thin dark line. */
  lines: number;
}
export interface Study {
  marks: Marks;
  palette: Palette;
  style: BrushStyle;
}
/** Pixels as in `ImageData`. */
export interface Pixels {
  data: ArrayLike<number>;
  width: number;
  height: number;
}

const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
/** Display color to OKLab. The painter's shader has the same sums. */
export function lab(r: number, g: number, b: number): [number, number, number] {
  r = linear(r);
  g = linear(g);
  b = linear(b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b),
    m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b),
    s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ];
}
function display([L, a, b]: readonly number[]): number {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3,
    m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3,
    s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3,
    byte = (v: number) => {
      v = Math.min(1, Math.max(0, v));
      return Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
    };
  return (
    (byte(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s) << 16) |
    (byte(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s) << 8) |
    byte(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s)
  );
}
const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v)),
  ramp = (lo: number, hi: number, v: number) => {
    const t = clamp((v - lo) / (hi - lo));
    return t * t * (3 - 2 * t);
  };

function blur(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  // Three box blurs come close to a bell curve.
  let from = src;
  for (let pass = 0; pass < 3; pass++)
    for (const [n, m, step, next] of [
      [h, w, 1, w],
      [w, h, w, 1],
    ]) {
      const to = new Float32Array(from.length);
      for (let i = 0; i < n; i++) {
        const at = (k: number) => i * next + clamp(k, 0, m - 1) * step;
        let sum = 0;
        for (let k = -radius; k <= radius; k++) sum += from[at(k)];
        for (let k = 0; k < m; k++) {
          to[at(k)] = sum / (2 * radius + 1);
          sum += from[at(k + radius + 1)] - from[at(k - radius)];
        }
      }
      from = to;
    }
  return from;
}

/** Group colors around `COLORS` centers. Vivid colors that cover little still get one, since they carry much of a painting. */
function palette(labs: Float32Array): Palette {
  const n = labs.length / 3,
    mean: [number, number, number] = [0, 0, 0],
    spread: [number, number, number, number] = [0, 0, 0, 0];
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) mean[k] += labs[i * 3 + k] / n;
  for (let i = 0; i < n; i++) {
    const [L, a, b] = [0, 1, 2].map((k) => labs[i * 3 + k] - mean[k]);
    spread[0] += (L * L) / n;
    spread[1] += (a * a) / n;
    spread[2] += (b * b) / n;
    spread[3] += (a * b) / n;
  }
  const far = (i: number, c: readonly number[]) =>
    0.5 * (labs[i * 3] - c[0]) ** 2 + 4 * ((labs[i * 3 + 1] - c[1]) ** 2 + (labs[i * 3 + 2] - c[2]) ** 2);
  // Start from colors that are far apart, then settle.
  const centers: number[][] = [[...mean]],
    nearest = new Float32Array(n).fill(Infinity);
  const skip = Math.max(1, Math.floor(n / 6000));
  while (centers.length < COLORS) {
    let sum = 0;
    for (let i = 0; i < n; i += skip) sum += nearest[i] = Math.min(nearest[i], far(i, centers[centers.length - 1]));
    let left = sum * ((centers.length * 0.618) % 1),
      pick = 0;
    for (let i = 0; i < n && left >= 0; i += skip) left -= nearest[(pick = i)];
    centers.push([labs[pick * 3], labs[pick * 3 + 1], labs[pick * 3 + 2]]);
  }
  let share: number[] = [];
  for (let round = 0; round < 14; round++) {
    const sums = centers.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < n; i += skip) {
      let best = 0,
        d = Infinity;
      centers.forEach((c, k) => {
        const e = far(i, c);
        if (e < d) [d, best] = [e, k];
      });
      for (let k = 0; k < 3; k++) sums[best][k] += labs[i * 3 + k];
      sums[best][3]++;
    }
    share = sums.map((s) => s[3] / Math.ceil(n / skip));
    sums.forEach((s, k) => s[3] && (centers[k] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]]));
  }
  const colors = centers
    .map((c, k) => [c[0], c[1], c[2], share[k]] as [number, number, number, number])
    .sort((a, b) => b[3] - a[3]);
  return { colors, mean, spread, range: [0, 1], mottled: 0 };
}

function measure(light: Float32Array, w: number, h: number): Marks {
  const unit = h / 800,
    r = (n: number) => Math.max(1, Math.round(n * unit)),
    around = blur(light, w, h, r(7)),
    detail = light.map((v, i) => v - around[i]),
    [xx, yy, xy] = [0, 1, 2].map(() => new Float32Array(w * h));
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x,
        gx = light[i + 1] - light[i - 1],
        gy = light[i + w] - light[i - w];
      xx[i] = gx * gx;
      yy[i] = gy * gy;
      xy[i] = gx * gy;
    }
  const [A, B, C] = [xx, yy, xy].map((t) => blur(t, w, h, r(4)));
  const energy = blur(
    detail.map((v) => v * v),
    w,
    h,
    r(8),
  );
  const at = (f: Float32Array, x: number, y: number) => f[clamp(Math.round(y), 0, h - 1) * w + clamp(Math.round(x), 0, w - 1)],
    way = (x: number, y: number) => {
      const a = at(A, x, y),
        b = at(B, x, y),
        c = at(C, x, y);
      return 0.5 * Math.atan2(2 * c, a - b) + Math.PI / 2; // along the marks
    };
  // How alike the picture is to itself a few pixels across the marks, and along them.
  const REACH = 60,
    across = new Float64Array(REACH),
    along = new Float64Array(REACH);
  let directed = 0,
    bend = 0,
    weight = 0,
    flat = 0,
    n = 0,
    lines = 0;
  const all: number[] = [];
  const gap = Math.max(2, Math.round(w / 220)),
    m = Math.ceil(REACH * unit) + 2;
  for (let y = m; y < h - m; y += gap)
    for (let x = m; x < w - m; x += gap) {
      const i = y * w + x,
        a = A[i],
        b = B[i],
        c = C[i],
        sure = Math.hypot(a - b, 2 * c) / (a + b + 1e-7),
        e = Math.sqrt(energy[i]);
      n++;
      if (e < 0.012) flat++;
      // Not the outlines of things: marks have modest contrast.
      all.push(e);
      const wt = (1 - ramp(0.035, 0.09, e)) * ramp(0.004, 0.015, e) * sure;
      const t = way(x, y),
        dx = Math.cos(t),
        dy = Math.sin(t);
      // A dark line: both sides are lighter.
      for (const k of [2, 3.5]) {
        const v = light[i],
          p = at(light, x - dy * k * unit, y + dx * k * unit),
          q = at(light, x + dy * k * unit, y - dx * k * unit);
        if (sure > 0.5 && v < 0.5 && Math.min(p, q) - v > 0.12) {
          lines++;
          break;
        }
      }
      directed += sure * Math.min(1, e / 0.02);
      if (!wt) continue;
      const v = detail[i];
      for (let k = 0; k < REACH; k++) across[k] += wt * v * at(detail, x - dy * k * unit, y + dx * k * unit);
      // Follow the marks for the way along them.
      let [px, py, ux, uy] = [x, y, dx, dy],
        turned = 0;
      for (let k = 0; k < REACH; k++) {
        along[k] += wt * v * at(detail, px, py);
        const s = way(px, py);
        let [vx, vy] = [Math.cos(s), Math.sin(s)];
        if (vx * ux + vy * uy < 0) [vx, vy] = [-vx, -vy];
        if (k < 40) turned += Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
        [ux, uy] = [vx, vy];
        px += ux * unit;
        py += uy * unit;
      }
      bend += wt * Math.abs(turned);
      weight += wt;
    }
  const falls = (f: Float64Array, to: number) => {
    for (let k = 1; k < REACH; k++)
      if (f[k] < to * f[0]) return k - (to * f[0] - f[k]) / Math.max(1e-12, f[k - 1] - f[k]);
    return REACH;
  };
  all.sort((a, b) => a - b);
  const share = (q: number) => all[Math.floor(all.length * q)];
  return {
    quiet: share(0.25),
    width: 2 * falls(across, 0.3),
    length: 2 * falls(along, 0.3),
    bend: bend / Math.max(weight, 1e-9),
    directed: directed / n,
    busy: share(0.5),
    flat: flat / n,
    lines: lines / n,
  };
}

/** A painting darker than this on average would hide most of a scene, so the scene is painted no darker. Its darks stay as deep. */
const DARKEST = 0.36;

/** Turn what was measured into the painter's own settings. The numbers were set by eye on eleven paintings. */
function brush(k: Marks, p: Palette): BrushStyle {
  const drawn = ramp(3.5, 5.5, k.busy / Math.max(k.quiet, 1e-4)), // busy lines around flat color, as in a print
    seen = (1 - drawn) * ramp(0.01, 0.04, k.quiet), // how plainly the marks show
    ratio = k.length / k.width,
    dim = ramp(0.52, 0.36, p.mean[0]),
    byLight = p.colors.filter((c) => c[3] > 0.01).sort((a, b) => a[0] - b[0]);
  return {
    size: clamp(0.7 + 0.07 * k.width, 0.8, 1.35),
    length: clamp(0.25 + 0.42 * (ratio - 2.4) + 1.4 * (k.directed - 0.2), 0.55, 1.9),
    curl: clamp(k.bend, 0.3, 1),
    swirl: 0.1 + 1.1 * seen * ramp(0.3, 0.4, k.directed) * ramp(0.4, 0.8, k.bend),
    relief: (1 - drawn) * (0.45 + 0.55 * seen),
    vary: (1 - drawn) * (0.15 + 0.5 * seen),
    dry: 0.15 + 0.2 * seen,
    square: 3.5,
    sat: 1,
    // The canvas shows through as a middle tone, a little darker than the average.
    ground: display([p.mean[0] * (0.85 + 0.2 * drawn), p.mean[1] * 1.3, p.mean[2] * 1.3]),
    loose: 3 + 3 * seen,
    coverage: 1,
    real: 1,
    sparse: 0,
    variety: 0.5 * (1 - drawn),
    mass: 0.75 * drawn,
    lift: 0,
    tint: 0,
    lights: 0xffffff,
    shades: 0,
    broken: 0,
    mute: 0,
    lost: dim,
    line: drawn,
    ink: display(byLight[0]),
    body: 0.7 * dim,
    bare: 0.75,
    detail: 1,
    hold: drawn > 0.5 ? 1 : 0,
    calm: 1 - 0.4 * seen,
    streak: (1 - drawn) * (0.1 + 0.35 * seen),
    impasto: (1 - drawn) * (0.35 + 0.4 * seen),
    accent: 0.5 * (1 - drawn),
    wash: 0,
    margin: 0,
  };
}

/**
 * Where the painting itself is, as [left, top, right, bottom]: a photograph may show plain paper or a wall around it, and a frame.
 * A frame shows as a straight edge along nearly the whole of at least three sides, clearly more than lines further in.
 */
export function inside(pixels: Pixels): [number, number, number, number] {
  const { width: w, height: h } = pixels,
    labs = allLab(pixels);
  // In a small copy, brushwork is averaged away and a frame is not.
  const k = Math.max(1, Math.round(Math.min(w, h) / 230)),
    W = Math.floor(w / k),
    H = Math.floor(h / k),
    small = new Float32Array(W * H * 3);
  for (let y = 0; y < H * k; y++)
    for (let x = 0; x < W * k; x++)
      for (let c = 0; c < 3; c++) small[(Math.floor(y / k) * W + Math.floor(x / k)) * 3 + c] += labs[(y * w + x) * 3 + c] / (k * k);
  const cuts = [0, 1, 2, 3].map((side) => {
    const [deep, wide] = side % 2 ? [H, W] : [W, H],
      most = Math.floor(deep * 0.24);
    /** The pixel `far` in from this side, and `on` along it. */
    const at = (far: number, on: number) => (side === 0 ? on * W + far : side === 1 ? far * W + on : side === 2 ? on * W + W - 1 - far : (H - 1 - far) * W + on) * 3,
      apart = (i: number, j: number) => Math.hypot(small[i] - small[j], small[i + 1] - small[j + 1], small[i + 2] - small[j + 2]),
      /** The share of a line along this side, between two parts of its length, where `is` holds. */
      share = (from: number, to: number, is: (on: number) => boolean) => {
        let hit = 0,
          n = 0;
        for (let on = Math.floor(wide * from); on < wide * to; on++, n++) if (is(on)) hit++;
        return hit / n;
      };
    let plain = 0;
    const corner = at(0, wide >> 1);
    while (plain < most && share(0.1, 0.9, (on) => apart(at(plain, on), corner) > 0.05) < 0.03) plain++;
    // A photograph is rarely quite straight, so the edge may lie a pixel to either side.
    const edge = (d: number) => share(0.27, 0.73, (on) => [-1, 0, 1].some((t) => apart(at(d + t - 1, on), at(d + t + 1, on)) > 0.08)),
      usual = Array.from({ length: 25 }, (_, i) => edge(Math.floor(deep * (0.32 + i * 0.015)))).sort((a, b) => a - b)[18];
    let frame = 0;
    for (let d = 2; d < most; d++) if (edge(d) > Math.max(0.85, usual + 0.25)) frame = d + 2;
    return { plain, frame };
  });
  // Open sky along one side is no margin.
  const framed = cuts.filter((c) => c.frame > c.plain).length > 2,
    margins = cuts.filter((c) => c.plain).length > 1,
    // Where a dark frame meets a dark painting, go by the other sides.
    usual = 0.9 * cuts.map((c) => c.frame).sort((a, b) => b - a)[1],
    [left, top, right, bottom] = cuts.map(({ plain, frame }) =>
      Math.round(k * Math.max(plain && margins ? plain + 1 : 0, framed ? Math.max(frame, usual) : 0)),
    );
  return [left, top, w - right, h - bottom];
}

/** Every pixel in OKLab, one after another. */
function allLab({ data, width, height }: Pixels): Float32Array {
  const labs = new Float32Array(width * height * 3);
  for (let i = 0; i < width * height; i++) labs.set(lab(data[i * 4] / 255, data[i * 4 + 1] / 255, data[i * 4 + 2] / 255), i * 3);
  return labs;
}

/** Study a painting, without its frame. About 700 pixels high is enough; a larger picture only takes longer. */
export function study(pixels: Pixels): Study {
  const { width: w, height: h } = pixels,
    labs = allLab(pixels),
    light = new Float32Array(w * h).map((_, i) => labs[i * 3]);
  const marks = measure(light, w, h),
    colors = palette(labs);
  const sorted = light.slice().sort();
  colors.range = [sorted[Math.floor(sorted.length * 0.01)], sorted[Math.floor(sorted.length * 0.99)]];
  // The usual difference in color from what lies around, leaving out the edges of things.
  const r = Math.max(1, Math.round((6 * h) / 800)),
    [a, b] = [1, 2].map((k) => {
      const t = new Float32Array(w * h).map((_, i) => labs[i * 3 + k]),
        around = blur(t, w, h, r);
      return t.map((v, i) => v - around[i]);
    }),
    off = a.map((v, i) => Math.hypot(v, b[i])).sort();
  colors.mottled = ramp(0.004, 0.022, off[off.length >> 1]);
  const style = brush(marks, colors);
  colors.mean[0] = Math.max(DARKEST, colors.mean[0]);
  return { marks, palette: colors, style };
}
