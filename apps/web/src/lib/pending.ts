/**
 * On-chain ids waiting to be linked to their API draft. A write's id is saved the moment
 * the transaction lands, before the API is told, so if that second step fails (network,
 * closed tab) the retry links the same id instead of writing to the ledger twice.
 */
const KEY = 'leaktrace.pending';

type Pending = Record<string, number>;

function load(): Pending {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Pending;
  } catch {
    return {};
  }
}

export const pending = {
  get(draftId: string): number | undefined {
    return load()[draftId];
  },
  set(draftId: string, chainId: number): void {
    localStorage.setItem(KEY, JSON.stringify({ ...load(), [draftId]: chainId }));
  },
  clear(draftId: string): void {
    const all = load();
    delete all[draftId];
    localStorage.setItem(KEY, JSON.stringify(all));
  },
};
