/**
 * A small path router on the History API. The app has a handful of pages, so a routing
 * library would add more than it saves.
 */
import { useSyncExternalStore } from 'react';

export type Route =
  | { page: 'home' }
  | { page: 'check' }
  | { page: 'owner' }
  | { page: 'dataset'; datasetId: number }
  | { page: 'partner' }
  | { page: 'report'; reportId: number }
  | { page: 'activity' }
  | { page: 'not-found' };

const id = (value: string | undefined) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 && n <= 0xffffffff ? n : undefined;
};

export function parseRoute(pathname: string): Route {
  const parts = pathname.replace(/\/+$/, '').split('/').filter(Boolean);
  const [first, second, third] = parts;
  if (parts.length === 0) return { page: 'home' };
  if (first === 'check' && parts.length === 1) return { page: 'check' };
  if (first === 'owner' && parts.length === 1) return { page: 'owner' };
  if (first === 'owner' && second === 'datasets' && parts.length === 3) {
    const datasetId = id(third);
    if (datasetId) return { page: 'dataset', datasetId };
  }
  if (first === 'partner' && parts.length === 1) return { page: 'partner' };
  if (first === 'reports' && parts.length === 2) {
    const reportId = id(second);
    if (reportId) return { page: 'report', reportId };
  }
  if (first === 'activity' && parts.length === 1) return { page: 'activity' };
  return { page: 'not-found' };
}

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('popstate', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('popstate', listener);
  };
}

export function navigate(path: string): void {
  if (path === window.location.pathname) return;
  window.history.pushState(null, '', path);
  window.scrollTo(0, 0);
  for (const listener of listeners) listener();
}

/** The current path, re-rendering on navigation. */
export function usePath(): string {
  return useSyncExternalStore(subscribe, () => window.location.pathname);
}
