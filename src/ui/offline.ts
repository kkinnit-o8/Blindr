// Can this device open the app without internet? Checks that every file the page is running
// from is really in the service worker's cache, not just that a worker is registered.
export type OfflineState = 'ready' | 'pending' | 'unsupported';

export async function offlineState(): Promise<OfflineState> {
  if (!('serviceWorker' in navigator) || typeof caches === 'undefined') return 'unsupported';
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg?.active) return 'pending';
    const files = [...document.querySelectorAll<HTMLScriptElement | HTMLLinkElement>('script[type="module"][src], link[rel="stylesheet"][href]')].map((el) => ('src' in el ? el.src : el.href));
    const hits = await Promise.all(['index.html', ...files].map((f) => caches.match(new URL(f, document.baseURI).href, { ignoreSearch: true })));
    return hits.every(Boolean) ? 'ready' : 'pending';
  } catch {
    return 'unsupported'; // e.g. private browsing with storage blocked
  }
}

/** Calls `show` with the current state, and keeps checking while the files are still being saved and `el` is on the page. */
export function watchOffline(el: HTMLElement, show: (s: OfflineState) => void): void {
  let tries = 0;
  const check = async (): Promise<void> => {
    const s = await offlineState();
    show(s);
    if (s === 'pending' && ++tries < 60 && (el.isConnected || tries < 3)) setTimeout(() => void check(), 2000);
  };
  void check();
}
