import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Only one tab per phone may be the Betaal: two tabs would hear every sound twice and fight over
 * the microphone. Uses the Web Locks API (one lock per browser profile); `takeOver()` steals it
 * from the other tab, which then shows "running in another tab".
 */
export function useSingleTab(name = 'betaal-sensor'): { state: 'mine' | 'other' | 'unknown'; takeOver: () => void } {
  const [state, setState] = useState<'mine' | 'other' | 'unknown'>('unknown');
  const release = useRef<(() => void) | null>(null);
  const locks = (navigator as Navigator & { locks?: LockManager }).locks;

  const hold = useCallback(
    (steal: boolean) => {
      if (!locks) {
        setState('mine'); // old browser: no way to tell, assume this tab
        return;
      }
      const opts: LockOptions = steal ? { steal: true } : { ifAvailable: true };
      void locks
        .request(name, opts, (lock) => {
          if (!lock) {
            setState('other');
            return undefined;
          }
          setState('mine');
          // Hold the lock until this tab closes or it is stolen.
          return new Promise<void>((resolve) => {
            release.current = resolve;
          });
        })
        .catch(() => setState('other')); // stolen by another tab
    },
    [locks, name],
  );

  useEffect(() => {
    hold(false);
    return () => release.current?.();
  }, [hold]);

  return { state, takeOver: () => hold(true) };
}
