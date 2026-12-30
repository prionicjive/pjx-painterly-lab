// Which sites get painted. Chrome runs the extension only on these, and nowhere else.

/** For each site turned on, by the host in the address bar: the match patterns of its page and of the frames in it. */
export type Sites = Record<string, string[]>;

/** What the popup was turning on when Chrome asked for access. */
export interface Pending {
  host: string;
  patterns: string[];
  tab: number;
}

export async function sites(): Promise<Sites> {
  return ((await chrome.storage.local.get('sites')).sites as Sites | undefined) ?? {};
}

/** Chrome's pattern for all pages of an address, or null for one it cannot run on. It ignores the port. */
export function pattern(url: string): string | null {
  try {
    const { protocol, hostname } = new URL(url);
    return /^https?:$/.test(protocol) ? `${protocol}//${hostname}/*` : null;
  } catch {
    return null;
  }
}

/** Tell Chrome where to run. The two scripts must be there before the page's own. */
export async function register(): Promise<void> {
  const wanted = [...new Set(Object.values(await sites()).flat())],
    matches: string[] = [];
  for (const p of wanted) if (await chrome.permissions.contains({ origins: [p] })) matches.push(p);
  const old = await chrome.scripting.getRegisteredContentScripts();
  if (old.length) await chrome.scripting.unregisterContentScripts({ ids: old.map((s) => s.id) });
  if (!matches.length) return;
  const shared = { matches, runAt: 'document_start', allFrames: true, matchOriginAsFallback: true, persistAcrossSessions: true } as const;
  await chrome.scripting.registerContentScripts([
    { ...shared, id: 'bridge', js: ['bridge.js'] },
    { ...shared, id: 'hook', js: ['hook.js'], world: 'MAIN' },
  ]);
}

export async function turnOn(host: string, patterns: string[]): Promise<void> {
  await chrome.storage.local.set({ sites: { ...(await sites()), [host]: patterns } });
  await register();
}

export async function turnOff(host: string): Promise<void> {
  const { [host]: gone = [], ...rest } = await sites();
  await chrome.storage.local.set({ sites: rest });
  await register();
  const kept = Object.values(rest).flat(),
    origins = gone.filter((p) => !kept.includes(p));
  // Chrome refuses if it was allowed in another way, and then keeps it.
  if (origins.length) await chrome.permissions.remove({ origins }).catch(() => false);
}
