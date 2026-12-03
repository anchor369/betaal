import { useEffect, useState } from 'react';

/**
 * A Betaal phone or a dashboard stays open for hours, so after a deploy it keeps running the old
 * code (that is how a "teach" request was missed on a phone). This compares the hashed entry
 * script of the page we are running with the one the server now serves, every 5 minutes and
 * whenever the tab comes back to the front. True when a newer version is live.
 */
export function useNewVersion(): boolean {
  const [newer, setNewer] = useState(false);
  useEffect(() => {
    const current = entryScript(document);
    if (!current) return; // dev server: no hashed bundle
    let stop = false;
    const check = async () => {
      try {
        const res = await fetch(`/?v=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) return;
        const html = await res.text();
        const live = entryScript(new DOMParser().parseFromString(html, 'text/html'));
        if (!stop && live && live !== current) setNewer(true);
      } catch {
        /* offline: try again later */
      }
    };
    const id = window.setInterval(() => void check(), 5 * 60_000);
    const onVis = () => document.visibilityState === 'visible' && void check();
    document.addEventListener('visibilitychange', onVis);
    void check();
    return () => {
      stop = true;
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);
  return newer;
}

function entryScript(doc: Document): string | null {
  const s = doc.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/"]');
  if (!s) return null;
  try {
    return new URL(s.getAttribute('src') ?? '', window.location.origin).pathname;
  } catch {
    return null;
  }
}
