import type { Config } from '../config.js';
import type { BlobStore } from './blob-store.js';
import { EncryptedStore } from './encrypted-store.js';
import { LocalStore } from './local-store.js';
import { neonStore } from './neon-store.js';

/** The encrypted private store for the configured backend. */
export function createStore(config: Config, blobs?: BlobStore): EncryptedStore {
  const backend =
    blobs ??
    (config.storage === 'neon' && config.databaseUrl
      ? neonStore(config.databaseUrl)
      : new LocalStore(config.dataDir));
  return new EncryptedStore(backend, config.dataKey);
}

export { EncryptedStore } from './encrypted-store.js';
export type { BlobStore } from './blob-store.js';
