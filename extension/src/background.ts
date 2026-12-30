// Gives a page the painter that fits its version of three.js, and finishes turning a site on.
import { PICTURE } from './messages.js';
import { register, turnOn, type Pending } from './sites.js';

/** Set by tools/build-extension.mjs: the versions of three.js that the painter was built with, as in 180 for 0.180, and from
 *  which version of the page's three.js on to use each. */
declare const PAINTERS: { three: number; from: number }[];
const fitting = (page: number): number => (PAINTERS.filter((p) => p.from <= page).pop() ?? PAINTERS[0]).three;

chrome.runtime.onMessage.addListener((message: { painter?: number; allowed?: boolean }, { tab, frameId }) => {
  if (message?.allowed) void finish();
  if (typeof message?.painter !== 'number' || !tab?.id) return;
  // From here, because the page's own security rules do not hold for it.
  void chrome.scripting.executeScript({
    target: { tabId: tab.id, frameIds: [frameId ?? 0] },
    world: 'MAIN',
    files: [message.painter === PICTURE ? 'painter-picture.js' : `painter-${fitting(message.painter)}.js`],
  });
});

// Chrome may close the popup when it asks for access, so the popup leaves a note of what it was doing.
let busy: Promise<void> = Promise.resolve();
const finish = (): Promise<void> =>
  (busy = busy.then(async () => {
    const { pending } = (await chrome.storage.session.get('pending')) as { pending?: Pending };
    if (!pending || !(await chrome.permissions.contains({ origins: pending.patterns }))) return;
    await chrome.storage.session.remove('pending');
    await turnOn(pending.host, pending.patterns);
    await chrome.tabs.reload(pending.tab);
  }));
chrome.permissions.onAdded.addListener(() => void finish());
// Access can also be taken away in Chrome's own settings.
chrome.permissions.onRemoved.addListener(() => void register());
chrome.runtime.onInstalled.addListener(() => void register());
