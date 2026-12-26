/**
 * Build-time settings. Each has a default that works for a local run against the dev
 * contract; override with VITE_* variables (see .env.example).
 */
import dev from '../../../deployments/testnet-dev.json';

const env = import.meta.env;

export const config = {
  /** Where the API lives. Empty means the same origin (the Vite proxy in development). */
  apiUrl: (env.VITE_API_URL ?? '').replace(/\/$/, ''),
  contractId: env.VITE_CONTRACT_ID || dev.contractId,
  rpcUrl: env.VITE_RPC_URL || 'https://soroban-testnet.stellar.org',
  /** Stellar's history service, for records older than the RPC keeps. */
  horizonUrl: env.VITE_HORIZON_URL || 'https://horizon-testnet.stellar.org',
  networkPassphrase: 'Test SDF Network ; September 2015',
  network: 'testnet' as const,
  explorer: 'https://stellar.expert/explorer/testnet',
};

export const explorerLink = {
  contract: (id: string = config.contractId) => `${config.explorer}/contract/${id}`,
  tx: (hash: string) => `${config.explorer}/tx/${hash}`,
  account: (address: string) => `${config.explorer}/account/${address}`,
};
