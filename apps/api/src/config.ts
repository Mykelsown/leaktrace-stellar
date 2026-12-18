/**
 * Configuration, read from environment variables only. See .env.example for each one.
 * Secrets are validated for shape here and never logged.
 */

export type StorageKind = 'local' | 'netlify';

export interface Config {
  port: number;
  network: 'testnet';
  networkPassphrase: string;
  rpcUrl: string;
  contractId: string;
  /** Signs session tokens and sign-in challenges. */
  sessionSecret: string;
  /** 32-byte AES-256-GCM key for data at rest. */
  dataKey: Uint8Array;
  storage: StorageKind;
  dataDir: string;
  maxUploadBytes: number;
  corsOrigins: string[];
  /** The web app's address, named in every sign-in message so it cannot be reused elsewhere. */
  appOrigin: string;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';

function required(env: Record<string, string | undefined>, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new ConfigError(`${name} is not set (see .env.example)`);
  return value;
}

function decodeKey(value: string): Uint8Array {
  const bytes = /^[0-9a-fA-F]{64}$/.test(value)
    ? Uint8Array.from(Buffer.from(value, 'hex'))
    : Uint8Array.from(Buffer.from(value, 'base64'));
  if (bytes.length !== 32) {
    throw new ConfigError('DATA_KEY must be 32 bytes, as 64 hex characters or base64');
  }
  return bytes;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const network = env.NETWORK?.trim() || 'testnet';
  if (network !== 'testnet') throw new ConfigError('NETWORK must be testnet');

  const contractId = required(env, 'CONTRACT_ID');
  if (!/^C[A-Z2-7]{55}$/.test(contractId))
    throw new ConfigError('CONTRACT_ID is not a contract address');

  const sessionSecret = required(env, 'SESSION_SECRET');
  if (sessionSecret.length < 32)
    throw new ConfigError('SESSION_SECRET must be at least 32 characters');

  const storage = (env.STORAGE?.trim() || 'local') as StorageKind;
  if (storage !== 'local' && storage !== 'netlify') {
    throw new ConfigError('STORAGE must be local or netlify');
  }

  const port = Number(env.PORT?.trim() || 8787);
  const maxUploadBytes = Number(env.MAX_UPLOAD_BYTES?.trim() || 5 * 1024 * 1024);
  if (!Number.isInteger(port) || port <= 0)
    throw new ConfigError('PORT must be a positive integer');
  if (!Number.isInteger(maxUploadBytes) || maxUploadBytes <= 0) {
    throw new ConfigError('MAX_UPLOAD_BYTES must be a positive integer');
  }

  const corsOrigins = (env.CORS_ORIGINS?.trim() || 'http://localhost:5173')
    .split(',')
    .map((o) => o.trim())
    .filter((o) => o !== '');
  const appOrigin = env.APP_ORIGIN?.trim() || corsOrigins[0]!;
  if (!/^https?:\/\/[^/\s]+$/.test(appOrigin)) {
    throw new ConfigError('APP_ORIGIN must be an origin such as https://example.org');
  }

  return {
    port,
    network,
    networkPassphrase: TESTNET_PASSPHRASE,
    rpcUrl: env.RPC_URL?.trim() || 'https://soroban-testnet.stellar.org',
    contractId,
    sessionSecret,
    dataKey: decodeKey(required(env, 'DATA_KEY')),
    storage,
    dataDir: env.DATA_DIR?.trim() || './data',
    maxUploadBytes,
    corsOrigins,
    appOrigin,
  };
}
