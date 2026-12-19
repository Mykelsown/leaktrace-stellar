/**
 * Raw key-value storage. Two adapters implement it: local disk (judges' local runs, tests)
 * and Postgres on Neon (the app hosted on Vercel). Values are opaque bytes; encryption happens above
 * this layer, so adapters only ever see ciphertext.
 */
export interface BlobStore {
  get(key: string): Promise<Uint8Array | undefined>;
  set(key: string, value: Uint8Array): Promise<void>;
  /** Writes only if the key does not exist yet, atomically. False if it already existed. */
  setIfAbsent(key: string, value: Uint8Array): Promise<boolean>;
  /** Keys starting with the prefix, sorted. */
  list(prefix: string): Promise<string[]>;
}

/** Keys are short paths like "licenses/12.json": letters, digits, / _ . - only. */
export function checkKey(key: string): void {
  if (
    !/^[A-Za-z0-9_-][A-Za-z0-9/_.-]{0,199}$/.test(key) ||
    key.includes('..') ||
    key.includes('//')
  ) {
    throw new Error(`invalid storage key: ${key}`);
  }
}
