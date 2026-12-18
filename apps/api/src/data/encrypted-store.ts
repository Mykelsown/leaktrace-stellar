/**
 * Encryption at rest. Every value is sealed with AES-256-GCM under DATA_KEY before it
 * reaches a BlobStore. The storage key is bound in as associated data, so a sealed value
 * cannot be moved to another key (say, one partner's copy served as another's).
 *
 * Layout: version (1 byte) | IV (12 bytes) | auth tag (16 bytes) | ciphertext.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { BlobStore } from './blob-store.js';

const VERSION = 1;

export class DecryptError extends Error {
  constructor(key: string) {
    super(`stored value for ${key} could not be decrypted (wrong DATA_KEY or tampered data)`);
    this.name = 'DecryptError';
  }
}

export function seal(dataKey: Uint8Array, key: string, plaintext: Uint8Array): Uint8Array {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', dataKey, iv);
  cipher.setAAD(Buffer.from(key, 'utf8'));
  const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return new Uint8Array(Buffer.concat([Buffer.from([VERSION]), iv, cipher.getAuthTag(), body]));
}

export function open(dataKey: Uint8Array, key: string, sealed: Uint8Array): Uint8Array {
  const data = Buffer.from(sealed);
  if (data.length < 29 || data[0] !== VERSION) throw new DecryptError(key);
  try {
    const decipher = createDecipheriv('aes-256-gcm', dataKey, data.subarray(1, 13));
    decipher.setAAD(Buffer.from(key, 'utf8'));
    decipher.setAuthTag(data.subarray(13, 29));
    return new Uint8Array(Buffer.concat([decipher.update(data.subarray(29)), decipher.final()]));
  } catch {
    throw new DecryptError(key);
  }
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Typed, encrypted access on top of any BlobStore. */
export class EncryptedStore {
  constructor(
    private readonly blobs: BlobStore,
    private readonly dataKey: Uint8Array,
  ) {}

  async getBytes(key: string): Promise<Uint8Array | undefined> {
    const sealed = await this.blobs.get(key);
    return sealed === undefined ? undefined : open(this.dataKey, key, sealed);
  }

  async setBytes(key: string, value: Uint8Array): Promise<void> {
    await this.blobs.set(key, seal(this.dataKey, key, value));
  }

  async getJson<T>(key: string): Promise<T | undefined> {
    const bytes = await this.getBytes(key);
    return bytes === undefined ? undefined : (JSON.parse(decoder.decode(bytes)) as T);
  }

  async setJson(key: string, value: unknown): Promise<void> {
    await this.setBytes(key, encoder.encode(JSON.stringify(value)));
  }

  /** Atomic create; false if the key already exists. */
  async createJson(key: string, value: unknown): Promise<boolean> {
    return this.blobs.setIfAbsent(
      key,
      seal(this.dataKey, key, encoder.encode(JSON.stringify(value))),
    );
  }

  list(prefix: string): Promise<string[]> {
    return this.blobs.list(prefix);
  }
}
