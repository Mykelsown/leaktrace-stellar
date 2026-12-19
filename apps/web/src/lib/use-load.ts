import { useEffect, useState } from 'react';
import { ApiError } from './api';
import { describeChainError } from './contract-errors';

export interface Loaded<T> {
  /** undefined while the first load runs. */
  data?: T;
  error?: string;
  /** Loads again, keeping the current data on screen meanwhile. */
  reload: () => void;
}

/** A message for any error from the API or the network. */
export function errorText(e: unknown): string {
  return e instanceof ApiError ? e.message : describeChainError(e);
}

/**
 * Runs `load` when `key` changes or `reload` is called. Results from a superseded run
 * are dropped, so a slow earlier answer never overwrites a newer one.
 */
export function useLoad<T>(load: () => Promise<T>, key: string): Loaded<T> {
  const [state, setState] = useState<{ key: string; data?: T; error?: string }>({ key });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let current = true;
    load().then(
      (data) => current && setState({ key, data }),
      (e: unknown) => current && setState((s) => ({ ...s, key, error: errorText(e) })),
    );
    return () => {
      current = false;
    };
    // `load` is recreated every render; `key` and `version` say when to run it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, version]);

  const fresh = state.key === key;
  return {
    ...(fresh && state.data !== undefined ? { data: state.data } : {}),
    ...(fresh && state.error ? { error: state.error } : {}),
    reload: () => setVersion((v) => v + 1),
  };
}
