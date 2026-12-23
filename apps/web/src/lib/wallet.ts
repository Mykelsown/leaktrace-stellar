/**
 * The wallet, through Stellar Wallets Kit. Only wallets that can sign a plain message are
 * offered, since signing in needs one (SEP-53): Varial (formerly Freighter), xBull,
 * LOBSTR and Hana. The kit is set up on first use, so pages that need no wallet never
 * load its UI.
 */
import { StellarWalletsKit } from '@creit.tech/stellar-wallets-kit/sdk';
import { HanaModule } from '@creit.tech/stellar-wallets-kit/modules/hana';
import { LobstrModule } from '@creit.tech/stellar-wallets-kit/modules/lobstr';
import { VarialModule } from '@creit.tech/stellar-wallets-kit/modules/varial';
import { xBullModule } from '@creit.tech/stellar-wallets-kit/modules/xbull';
import { Networks } from '@creit.tech/stellar-wallets-kit/types';
import { config } from '../config';
import type { Signer } from './chain';
import { waitForWallet } from './wallet-wait';

let ready = false;

function kit(): typeof StellarWalletsKit {
  if (!ready) {
    StellarWalletsKit.init({
      modules: [new VarialModule(), new xBullModule(), new LobstrModule(), new HanaModule()],
      network: Networks.TESTNET,
      authModal: { showInstallLabel: true },
    });
    ready = true;
  }
  return StellarWalletsKit;
}

/** The kit and wallets reject with plain objects ({ code, message }); make them Errors. */
function asError(e: unknown, fallback: string): Error {
  if (e instanceof Error) return e;
  const message = (e as { message?: unknown } | undefined)?.message;
  return new Error(typeof message === 'string' && message ? message : fallback);
}

/** The kit's error when the wallet gave no address: its window was closed, missed or refused. */
const isNotAllowed = (e: unknown) =>
  /^Getting the address from .+ is not allowed/.test(
    String((e as { message?: unknown } | undefined)?.message),
  );

/** Opens the wallet picker and returns the chosen account. */
async function connect(): Promise<string> {
  try {
    const { address } = await kit().authModal();
    return address;
  } catch (e) {
    if (isNotAllowed(e)) {
      throw new Error(
        'Your wallet did not connect. Its window may have been closed before you approved. Please try again and approve the request in your wallet.',
        { cause: e },
      );
    }
    throw asError(e, 'No wallet was connected.');
  }
}

/** Makes sure the kit is connected to `address`, asking again if it lost it (after a reload). */
async function ensure(address: string): Promise<void> {
  try {
    const current = await kit().getAddress();
    if (current.address === address) return;
  } catch {
    // not connected in this page load
  }
  const chosen = await connect();
  if (chosen !== address) {
    throw new Error(
      `The wallet is on ${chosen.slice(0, 4)}...${chosen.slice(-4)}, but you signed in as ${address.slice(0, 4)}...${address.slice(-4)}. Switch accounts in your wallet, or sign out and in again.`,
    );
  }
}

/** Signs the sign-in message; returns the signature as the wallet gives it (base64). */
async function signMessage(message: string, address: string): Promise<string> {
  await ensure(address);
  try {
    const { signedMessage } = await waitForWallet(
      kit().signMessage(message, { address, networkPassphrase: config.networkPassphrase }),
    );
    return signedMessage;
  } catch (e) {
    throw asError(e, 'The wallet did not sign the message.');
  }
}

const signTransaction: Signer = async (xdr, opts) => {
  if (opts?.address) await ensure(opts.address);
  try {
    return await waitForWallet(
      kit().signTransaction(xdr, {
        networkPassphrase: config.networkPassphrase,
        ...(opts?.address ? { address: opts.address } : {}),
      }),
    );
  } catch (e) {
    throw asError(e, 'The wallet did not sign the transaction.');
  }
};

async function disconnect(): Promise<void> {
  if (!ready) return;
  try {
    await StellarWalletsKit.disconnect();
  } catch {
    // nothing to disconnect
  }
}

export const wallet = { connect, signMessage, signTransaction, disconnect };
