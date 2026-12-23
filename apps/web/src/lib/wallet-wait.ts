/**
 * Waiting for a wallet to answer. Wallets do not report a closed popup, so a request can
 * stay open forever. Every request therefore goes through `waitForWallet`, which the
 * person can cancel and which gives up after a time limit.
 *
 * An answer that arrives after that is dropped. The wallet only signs; this app sends the
 * transaction, so a dropped signature means nothing reaches the ledger.
 */

/** As long as a built transaction stays valid, so a later signature would be useless anyway. */
export const WALLET_TIMEOUT_MS = 5 * 60 * 1000;

interface Pending {
  cancel: () => void;
}

let pending: Pending | undefined;
const listeners = new Set<() => void>();

function setPending(next: Pending | undefined) {
  pending = next;
  listeners.forEach((listener) => listener());
}

/** For useSyncExternalStore: the request the wallet has not answered yet, if any. */
export const walletRequest = {
  get: () => pending,
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

export function waitForWallet<T>(request: Promise<T>, timeoutMs = WALLET_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const finish = (settle: () => void) => {
      clearTimeout(timer);
      if (pending === mine) setPending(undefined);
      settle();
    };
    const mine: Pending = {
      cancel: () =>
        finish(() => reject(new Error('Cancelled. Nothing was sent. You can try again.'))),
    };
    const timer = setTimeout(
      () =>
        finish(() =>
          reject(
            new Error('The wallet did not answer in time. Nothing was sent. Please try again.'),
          ),
        ),
      timeoutMs,
    );
    setPending(mine);
    request.then(
      (value) => finish(() => resolve(value)),
      (error: unknown) => finish(() => reject(error)),
    );
  });
}
