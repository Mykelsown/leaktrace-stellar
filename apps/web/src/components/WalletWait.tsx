import { useSyncExternalStore } from 'react';
import { walletRequest } from '../lib/wallet-wait';

/** Shown while a wallet has a request open, with a way out if its popup was closed. */
export function WalletWait() {
  const request = useSyncExternalStore(walletRequest.subscribe, walletRequest.get);
  if (!request) return null;
  return (
    <div className="wallet-wait" role="status">
      <span>
        <strong>Approve the request in your wallet.</strong> No popup? Click the wallet's icon in
        your browser toolbar, or cancel and try again.
      </span>
      <button type="button" className="secondary" onClick={request.cancel}>
        Cancel
      </button>
    </div>
  );
}
