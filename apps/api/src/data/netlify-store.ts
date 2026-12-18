/**
 * BlobStore on Netlify Blobs, for the hosted app. Reads use strong consistency so a
 * value written by one request (a confirmed license, a delivered copy) is seen by the
 * next. Create-if-absent maps to Netlify's `onlyIfNew` conditional write.
 */
import { getStore } from '@netlify/blobs';
import { checkKey, type BlobStore } from './blob-store.js';

/** The part of a Netlify Blobs store this adapter uses. */
export interface BlobsClient {
  get(key: string, options: { type: 'arrayBuffer' }): Promise<ArrayBuffer | null>;
  set(
    key: string,
    data: ArrayBuffer,
    options?: { onlyIfNew?: boolean },
  ): Promise<{ modified: boolean }>;
  list(options: { prefix: string }): Promise<{ blobs: { key: string }[] }>;
}

function toArrayBuffer(value: Uint8Array): ArrayBuffer {
  return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) as ArrayBuffer;
}

export class NetlifyStore implements BlobStore {
  constructor(private readonly client: BlobsClient) {}

  async get(key: string): Promise<Uint8Array | undefined> {
    checkKey(key);
    const value = await this.client.get(key, { type: 'arrayBuffer' });
    return value === null || value === undefined ? undefined : new Uint8Array(value);
  }

  async set(key: string, value: Uint8Array): Promise<void> {
    checkKey(key);
    await this.client.set(key, toArrayBuffer(value));
  }

  async setIfAbsent(key: string, value: Uint8Array): Promise<boolean> {
    checkKey(key);
    const result = await this.client.set(key, toArrayBuffer(value), { onlyIfNew: true });
    return result.modified;
  }

  async list(prefix: string): Promise<string[]> {
    const { blobs } = await this.client.list({ prefix });
    return blobs.map((b) => b.key).sort();
  }
}

/** The site's store. Only works inside Netlify (functions or `netlify dev`). */
export function netlifyStore(name = 'leaktrace'): NetlifyStore {
  return new NetlifyStore(getStore({ name, consistency: 'strong' }) as unknown as BlobsClient);
}
