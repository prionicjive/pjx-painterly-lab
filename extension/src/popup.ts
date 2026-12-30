// The button in Chrome's toolbar: turns painting on or off for the site in this tab.
import type { Status } from './messages.js';
import { pattern, sites, turnOff, type Pending } from './sites.js';

const $ = (id: string) => document.getElementById(id) as HTMLButtonElement,
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true }),
  own = pattern(tab?.url ?? ''),
  say = (text: string) => ($('say').textContent = text);

/** Run a function in every frame of the page that Chrome lets us into. Chrome answers only once all frames have, and one that
 *  never finishes loading, as ads can do, would leave the popup without its buttons. Then the page itself has to do. */
async function ask<T>(func: () => T): Promise<NonNullable<T>[]> {
  const run = (allFrames: boolean) => chrome.scripting.executeScript({ target: { tabId: tab.id!, allFrames }, world: 'MAIN', injectImmediately: true, func }).catch(() => []),
    late = new Promise<null>((done) => setTimeout(done, 700, null)),
    found = (await Promise.race([run(true), late])) ?? (await Promise.race([run(false), new Promise<null>((done) => setTimeout(done, 700, null))])) ?? [];
  return found.map((f) => f.result as T).filter((x): x is NonNullable<T> => x != null);
}

if (!own || !tab?.id) say('Open a web page first.');
else {
  const host = new URL(tab.url!).host,
    on = host in (await sites()),
    main = $('main');
  $('host').textContent = host;
  // First, because it needs to know nothing about the page.
  const page = $('page');
  page.hidden = false;
  page.onclick = async () => {
    await chrome.scripting.executeScript({ target: { tabId: tab.id! }, injectImmediately: true, files: ['painter-page.js'] }).then(close, (e: Error) => say(e.message));
  };
  void chrome.scripting
    .executeScript({ target: { tabId: tab.id }, injectImmediately: true, func: () => 'pjxPage' in globalThis })
    .then(([whole]) => whole?.result && (page.textContent = 'Stop painting the whole page'), () => {});
  main.hidden = false;
  main.textContent = on ? 'Stop painting games on this site' : 'Paint games on this site';
  if (on) {
    const all = await ask(() => (globalThis as unknown as { pjxPainterly?: { status(): Status } }).pjxPainterly?.status() ?? null),
      rank: Status['state'][] = ['painting', 'original', 'failed', 'loading', 'waiting'],
      best = all.sort((a, b) => rank.indexOf(a.state) - rank.indexOf(b.state))[0],
      three = best?.three ? ` It uses three.js 0.${best.three}.` : '',
      flat = best?.flat ? ' There is no three.js scene to hold on to, so the paint is less steady when you walk.' : '';
    say(
      !best
        ? 'Reload the page to start painting.'
        : {
            painting: 'Painting.' + three + flat,
            original: 'Showing the original.' + three,
            failed: 'This page could not be painted. ' + best.why + three,
            loading: 'Getting the brushes ready.',
            waiting: 'No game or 3D picture found yet. If the game has not started, start it. If it runs in a frame from another site, turn this off and on again once it is running.',
          }[best.state],
    );
    $('panel').hidden = !(best && ['painting', 'original'].includes(best.state));
  } else {
    // Allowed for this tab alone, by the click that opened this.
    const [three] = await ask(() => (window as unknown as { __THREE__?: string }).__THREE__ ?? null);
    say(three ? `This page uses three.js 0.${parseInt(three)}.` : 'No three.js seen here so far. Other games that draw on a canvas can be painted too, but less steadily.');
  }
  // Games often sit in a frame from another address, as on itch.io. Chrome has to allow those too.
  const frames = (await ask(() => [...document.querySelectorAll('iframe')].map((f) => f.src))).flat(),
    patterns = [...new Set([own, ...frames.map(pattern).filter((p) => p !== null)])];
  main.onclick = async () => {
    if (on) {
      await turnOff(host);
      await chrome.tabs.reload(tab.id!);
      return close();
    }
    // Nothing may come before the request, or Chrome no longer counts it as part of the click.
    void chrome.storage.session.set({ pending: { host, patterns, tab: tab.id! } satisfies Pending });
    if (!(await chrome.permissions.request({ origins: patterns }))) return say('Chrome needs your permission for this site to paint it.');
    await chrome.runtime.sendMessage({ allowed: true });
    close();
  };
  $('panel').onclick = async () => {
    await ask(() => (globalThis as unknown as { pjxPainterly?: { show(): void } }).pjxPainterly?.show());
    close();
  };
}
