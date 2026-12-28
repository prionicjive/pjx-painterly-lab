// Shows the results of a speed test in the side panel, and copies them as Markdown that also lines up as plain text.
import type { SpeedResult } from './speed-test';

export interface SpeedReport extends SpeedResult {
  /** What was timed and at what size. */
  title: string;
  /** Anything to bear in mind when reading the numbers. */
  notes?: string[];
}
interface Table {
  title: string;
  head: string[];
  rows: string[][];
}

/** The graphics card, without the driver details that browsers wrap around its name. */
function gpuName(gl: WebGLRenderingContext | WebGL2RenderingContext): string {
  const ext = gl.getExtension('WEBGL_debug_renderer_info'),
    full = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER)),
    inner = /^ANGLE \([^,]*, (?:ANGLE Metal Renderer: )?(.+?)(?: \(0x| Direct3D|, |\)$)/.exec(full);
  return inner ? inner[1] : full;
}
function browserName(): string {
  const ua = navigator.userAgent;
  for (const [name, find] of [
    ['Edge', /Edg\/(\d+)/],
    ['Firefox', /Firefox\/(\d+)/],
    ['Chrome', /Chrome\/(\d+)/],
    ['Safari', /Version\/(\d+).*Safari/],
  ] as const) {
    const found = find.exec(ua);
    if (found) return `${name} ${found[1]}`;
  }
  return 'Unknown browser';
}

function frameTables(r: SpeedReport): Table[] {
  const groups = new Map<string, string[][]>();
  for (const { group, label, ms } of r.frames) {
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push([label, ms.toFixed(1), (1000 / ms).toFixed(0)]);
  }
  return [...groups].map(([title, rows]) => ({ title, head: ['Whole frame', 'ms', 'fps'], rows }));
}
function passTable(r: SpeedReport): Table | null {
  if (!r.splits.length) return null;
  const passes = [...new Set(r.splits.flatMap((s) => Object.keys(s.passes)))]; // they can differ between cases
  return {
    title: 'GPU ms by pass',
    head: ['Painting', ...passes],
    rows: r.splits.map((s) => [s.name, ...passes.map((p) => s.passes[p]?.toFixed(2) ?? '-')]),
  };
}

function markdown({ title, head, rows }: Table, widths: number[]): string {
  const line = (cells: string[]) =>
      `| ${cells.map((c, i) => (i ? c.padStart(widths[i]) : c.padEnd(widths[i]))).join(' | ')} |`,
    rule = `| ${widths.map((w, i) => (i ? '-'.repeat(w - 1) + ':' : '-'.repeat(w))).join(' | ')} |`;
  return (title && `**${title}**\n\n`) + [line(head), rule, ...rows.map(line)].join('\n');
}
/** Column widths that suit all of these tables, so they line up with each other. */
const widthsOf = (tables: Table[]) =>
  tables[0].head.map((_, i) => Math.max(3, ...tables.flatMap((t) => [t.head, ...t.rows].map((row) => row[i].length))));

function element(tag: string, text = '', className = ''): HTMLElement {
  const e = document.createElement(tag);
  e.textContent = text;
  e.className = className;
  return e;
}
function row(cells: string[], tag: 'th' | 'td'): HTMLElement {
  const tr = element('tr');
  cells.forEach((text, i) => {
    const cell = element(i ? tag : 'th', text);
    cell.setAttribute('scope', tag === 'th' ? 'col' : 'row');
    if (i && tag === 'td') cell.removeAttribute('scope');
    tr.append(cell);
  });
  return tr;
}
function frameTable({ title, head, rows }: Table): HTMLElement {
  const table = element('table');
  if (title) table.append(element('caption', title));
  table.append(row(['', ...head.slice(1)], 'th'), ...rows.map((r) => row(r, 'td')));
  return table;
}
/** The passes need the panel's whole width, so each name goes on a line of its own above its numbers. */
function splitTable({ head, rows }: Table): HTMLElement {
  const table = element('table', '', 'passes'),
    top = element('tr');
  for (const pass of head.slice(1)) {
    const cell = element('th', pass);
    cell.setAttribute('scope', 'col');
    top.append(cell);
  }
  table.append(top);
  for (const [name, ...times] of rows) {
    const label = element('tr'),
      cell = element('th', name),
      numbers = element('tr');
    cell.setAttribute('colspan', String(times.length));
    label.append(cell);
    numbers.append(...times.map((t) => element('td', t)));
    table.append(label, numbers);
  }
  return table;
}

function copyButton(text: string): HTMLElement[] {
  const button = element('button', 'Copy results'),
    said = element('p', '', 'note');
  said.setAttribute('role', 'status');
  button.setAttribute('aria-live', 'polite');
  let timer = 0;
  button.onclick = async () => {
    clearTimeout(timer);
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = 'Copied';
      said.textContent = '';
      timer = window.setTimeout(() => (button.textContent = 'Copy results'), 2000);
    } catch {
      button.textContent = 'Copy results';
      // The browser refused, so leave the text selected for the keyboard.
      const box = document.createElement('textarea');
      box.readOnly = true;
      box.value = text;
      box.setAttribute('aria-label', 'Speed results');
      said.replaceChildren('The browser blocked copying. Press Ctrl+C or ⌘C instead.', box);
      box.select();
    }
  };
  return [button, said];
}

/** Replaces what is in `out` with the results and a button that copies them. */
export function showReport(out: HTMLElement, r: SpeedReport, gl: WebGLRenderingContext | WebGL2RenderingContext): void {
  const gpu = gpuName(gl),
    when = new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }),
    machine = `${gpu}, ${browserName()}, ${when}`,
    frames = frameTables(r),
    passes = passTable(r),
    notes = [
      ...(passes && /Apple/.test(gpu) ? ['The split by pass is not reliable on Apple GPUs.'] : []),
      ...(r.note ? [r.note] : []),
      ...(r.notes ?? []),
    ],
    widths = widthsOf(frames),
    text = [
      `**Speed test: ${r.title}**`,
      machine,
      ...frames.map((t) => markdown(t, widths)),
      ...(passes ? [markdown(passes, widthsOf([passes]))] : []),
      ...notes,
    ].join('\n\n');

  out.replaceChildren(
    ...copyButton(text),
    element('p', r.title, 'title'),
    element('p', machine),
    ...frames.map(frameTable),
  );
  if (passes) {
    const more = element('details');
    more.append(element('summary', passes.title), splitTable(passes));
    out.append(more);
  }
  out.append(...notes.map((n) => element('p', n)));
}
