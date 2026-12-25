import { useEffect, useRef } from 'react';

/** How often a page looks for new records on the ledger. A Stellar ledger closes in about 5 s. */
export const REFRESH_MS = 10_000;

/**
 * Runs `load` now, then again every `ms` while the page is on screen, and as soon as someone
 * comes back to it. A run that is still going is never doubled. `load` handles its own errors.
 */
export function useRefresh(load: () => Promise<void>, ms = REFRESH_MS): void {
  const latest = useRef(load);
  useEffect(() => {
    latest.current = load;
  });

  useEffect(() => {
    let running = false;
    const run = () => {
      if (running) return;
      running = true;
      void latest.current().finally(() => {
        running = false;
      });
    };
    const runIfVisible = () => {
      if (document.visibilityState === 'visible') run();
    };
    run();
    const timer = setInterval(runIfVisible, ms);
    document.addEventListener('visibilitychange', runIfVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', runIfVisible);
    };
  }, [ms]);
}
