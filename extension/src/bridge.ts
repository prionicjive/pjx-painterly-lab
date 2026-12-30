// Stands between the page and the extension. `hook.ts` runs among the page's own scripts, where it can reach three.js but
// nothing of Chrome's, so this passes on what it needs. A page could call it too, and would get no more than its own settings.
import { IN, OUT, type FromPage } from './messages.js';

const key = `look:${location.host}`,
  tell = (settings: unknown) => document.dispatchEvent(new CustomEvent(IN, { detail: JSON.stringify({ settings }) }));

document.addEventListener(OUT, (e) => {
  const { painter, save } = JSON.parse((e as CustomEvent<string>).detail) as FromPage;
  if (typeof painter === 'number')
    void chrome.storage.local.get(key).then((all) => {
      tell(all[key] ?? null);
      return chrome.runtime.sendMessage({ painter });
    });
  if (save) void chrome.storage.local.set({ [key]: save });
});
