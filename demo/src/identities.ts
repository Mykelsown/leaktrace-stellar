/**
 * The demo's throwaway testnet accounts. Their keys live in the Stellar CLI's own keystore:
 * this code asks the CLI to sign and never reads, prints or stores a key.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { withRetry } from './retry.js';

export interface Identity {
  address: string;
  /** Base64 SEP-53 signature. */
  signMessage(message: string): Promise<string>;
  /** Signs a transaction envelope (base64 XDR) and returns it signed. */
  signTransaction(xdr: string): Promise<string>;
}

const run = promisify(execFile);
const stellar = async (...args: string[]) => (await run('stellar', args)).stdout.trim();

async function addressOf(name: string): Promise<string | undefined> {
  try {
    return await stellar('keys', 'address', name);
  } catch {
    return undefined;
  }
}

/** Only names this demo owns, so it can never pick up someone's real identity. */
export const PREFIX = 'lt-demo-';

/** The identity called `lt-demo-<role>`, created and funded with test XLM if needed. */
export async function demoIdentity(role: string): Promise<Identity> {
  const name = PREFIX + role;
  let address = await addressOf(name);
  if (!address) {
    await stellar('keys', 'generate', name);
    address = await addressOf(name);
    if (!address) throw new Error(`could not create the identity ${name}`);
  }
  const account = await withRetry(() =>
    fetch(`https://horizon-testnet.stellar.org/accounts/${address}`),
  );
  if (account.status === 404) {
    await withRetry(async () => {
      const res = await fetch(`https://friendbot.stellar.org/?addr=${address}`);
      // 400 means an earlier try, whose answer was lost, already funded it.
      if (!res.ok && res.status !== 400) throw new Error(`network: friendbot said ${res.status}`);
    });
  }
  return {
    address,
    signMessage: (message) => stellar('message', 'sign', '--sign-with-key', name, '--', message),
    signTransaction: (xdr) =>
      stellar('tx', 'sign', '--sign-with-key', name, '--network', 'testnet', '--', xdr),
  };
}
