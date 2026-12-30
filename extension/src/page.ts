// Paints a whole page: text, pictures and all. Chrome films the tab, and the painting lies on top of everything, where it lets
// the mouse through. Filming is limited to the page's own <html> element. The painting is in the browser's top layer, outside of
// that, so it does not film itself. The popup runs this in the tab, for as long as the page stays open.
import * as THREE from 'three';
import { Painterly, STYLES, type PaintSettings, type QualityName, type StyleName } from '../../src/index.js';
import { FILL, PAGE_LOOK, type Settings } from './messages.js';
import { OTHER, Panel, shortcuts } from './panel.js';

// Newer than TypeScript's own list.
declare const RestrictionTarget: { fromElement(e: Element): Promise<object> } | undefined;
type Track = MediaStreamTrack & { restrictTo(to: object): Promise<void> };
/** Left on the page, to turn it off again or to find that it runs. */
type Global = typeof globalThis & { pjxPage?: { stop(): void } };

const g = globalThis as Global,
  root = document.documentElement;

/** Lay something in the top layer, above whatever the page has. */
function top(e: HTMLElement): void {
  root.append(e);
  e.popover = 'manual';
  e.showPopover();
}

/** A line at the top of the page, with a button if there is something to do. */
function say(text: string, act?: () => void): void {
  const host = document.createElement('div'),
    b = document.createElement(act ? 'button' : 'div');
  host.style.cssText = 'all:initial;position:fixed;inset:16px 0 auto;margin:0 auto;width:fit-content;border:0;padding:0;background:none';
  b.style.cssText = 'all:initial;display:block;box-sizing:border-box;max-width:90vw;padding:12px 20px;border-radius:12px;background:#b5482e;color:#fff;font:15px/1.4 system-ui,sans-serif;box-shadow:0 6px 24px #0008' + (act ? ';cursor:pointer' : '');
  b.textContent = text;
  host.attachShadow({ mode: 'closed' }).append(b);
  top(host);
  const gone = setTimeout(() => host.remove(), act ? 20000 : 7000);
  b.onclick = () => {
    clearTimeout(gone);
    host.remove();
    act?.();
  };
}

async function film(): Promise<MediaStream | null> {
  try {
    return await navigator.mediaDevices.getDisplayMedia({
      video: { cursor: 'never', frameRate: 60, width: { ideal: innerWidth * devicePixelRatio }, height: { ideal: innerHeight * devicePixelRatio } },
      audio: false,
      preferCurrentTab: true,
    } as DisplayMediaStreamOptions);
  } catch (e) {
    const { name, message } = e as Error;
    // Chrome asks for a click on the page itself, and does not always count the one in the popup.
    if (name === 'InvalidStateError') say('Click here to paint this page', () => void start());
    else if (/policy/i.test(message)) say('This site does not let itself be filmed, so it cannot be painted.');
    else if (name !== 'NotAllowedError') say(`This page could not be painted. ${message}`);
    return null;
  }
}

async function start(): Promise<void> {
  if (g.pjxPage) return;
  if (!navigator.mediaDevices || typeof RestrictionTarget === 'undefined') return say('Painting a whole page needs Chrome 132 or newer on a computer, and a page with https.');
  const stream = await film();
  if (!stream) return;
  const track = stream.getVideoTracks()[0] as Track,
    kept = ['isolation', 'background-color'].map((name) => [name, root.style.getPropertyValue(name), root.style.getPropertyPriority(name)] as const),
    bare = !root.hasAttribute('style'),
    see = (e: Element | null) => !e || /, 0\)$|transparent/.test(getComputedStyle(e).backgroundColor);
  root.style.setProperty('isolation', 'isolate', 'important'); // Chrome films only an element that is drawn as one group
  if (see(root) && see(document.body)) root.style.setProperty('background-color', 'Canvas', 'important'); // or it would come out black
  const restore = () => {
    for (const [name, value, priority] of kept) root.style.setProperty(name, value, priority);
    if (bare && !root.style.length) root.removeAttribute('style');
  };
  try {
    if (!track.restrictTo) throw new Error();
    await track.restrictTo(await RestrictionTarget.fromElement(root));
  } catch {
    // Another tab or a window was picked.
    track.stop();
    restore();
    return say('To paint this page, choose this same tab when Chrome asks what to share.');
  }

  const video = document.createElement('video');
  video.muted = true;
  video.srcObject = stream;
  const host = document.createElement('pjx-painting'),
    canvas = document.createElement('canvas');
  host.style.cssText = 'all:initial;position:fixed;inset:0;width:100%;height:100%;margin:0;border:0;padding:0;pointer-events:none;background:none;opacity:0';
  canvas.style.cssText = 'display:block;width:100%;height:100%';
  host.attachShadow({ mode: 'closed' }).append(canvas);
  top(host);

  const saved = ((await chrome.storage.local.get(PAGE_LOOK))[PAGE_LOOK] ?? {}) as Partial<Settings>,
    // Small brushes, or not even headlines can be read.
    settings: Settings = { style: 'Dabs', quality: 'auto', tweaks: { size: 0.6 }, ...saved, painted: true, panel: true },
    renderer = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance' }),
    painterly = new Painterly(renderer),
    picture = new THREE.Texture(video);
  picture.generateMipmaps = false;
  picture.minFilter = THREE.LinearFilter;

  let fresh = false,
    seen = false,
    idle = 0,
    last = performance.now(),
    turn = 0;
  const apply = (style: boolean) => {
      if (style) painterly.setStyle((settings.style in STYLES ? settings.style : 'Dabs') as StyleName);
      Object.assign(painterly.settings, OTHER, settings.tweaks satisfies Partial<PaintSettings>);
      painterly.quality = settings.quality as QualityName;
    },
    change = (what: Partial<Settings>) => {
      Object.assign(settings, what);
      apply('style' in what || 'tweaks' in what);
      idle = 0;
      void chrome.storage.local.set({ [PAGE_LOOK]: settings });
    },
    toggle = (on: boolean) => {
      change({ panel: on });
      panel.show(on);
    },
    panel = new Panel(settings, STYLES, {
      change,
      blank: () => {
        painterly.repaint();
        idle = 0;
      },
      stop: () => stop(),
    }),
    forget = shortcuts(settings, () => panel, change, toggle),
    stop = () => {
      cancelAnimationFrame(turn);
      forget();
      track.stop();
      host.remove();
      panel.remove();
      restore();
      painterly.dispose();
      picture.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      delete g.pjxPage;
    },
    next = () => {
      fresh = seen = true;
      video.requestVideoFrameCallback(next);
    },
    frame = (now: number) => {
      turn = requestAnimationFrame(frame);
      const ms = now - last;
      last = now;
      host.style.opacity = seen && settings.painted ? '1' : '0';
      if (!seen || !settings.painted) return;
      idle = fresh ? 0 : idle + Math.min(100, ms);
      panel.tick(ms, fresh, painterly);
      if (idle >= FILL) return; // nothing moves, and the canvas is full
      const w = Math.round(root.clientWidth * devicePixelRatio),
        h = Math.round(innerHeight * devicePixelRatio);
      if (canvas.width !== w || canvas.height !== h) renderer.setSize(w, h, false);
      if (fresh) {
        const { videoWidth, videoHeight } = video;
        if (video.width !== videoWidth || video.height !== videoHeight) {
          [video.width, video.height] = [videoWidth, videoHeight]; // where three.js looks for the size
          picture.dispose();
        }
        picture.needsUpdate = true;
      }
      painterly.paintPicture(picture, { fresh });
      fresh = false;
    };
  g.pjxPage = { stop };
  track.onended = stop; // from Chrome's own bar
  apply(true);
  video.requestVideoFrameCallback(next);
  void video.play();
  panel.show(true);
  turn = requestAnimationFrame(frame);
}

if (g.pjxPage) g.pjxPage.stop();
else void start();
