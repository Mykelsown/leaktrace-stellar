/**
 * The adapter against an in-memory stand-in with Netlify Blobs' semantics (null for a
 * missing key, `modified: false` when onlyIfNew finds the key). The real service is
 * exercised when the app is deployed.
 */
import { describe, expect, it } from 'vitest';
import { NetlifyStore, type BlobsClient } from '../src/data/netlify-store.js';

class FakeBlobs implements BlobsClient {
  readonly data = new Map<string, ArrayBuffer>();
  async get(key: string) {
    return this.data.get(key) ?? null;
  }
  async set(key: string, data: ArrayBuffer, options?: { onlyIfNew?: boolean }) {
    if (options?.onlyIfNew && this.data.has(key)) return { modified: false };
    this.data.set(key, data);
    return { modified: true };
  }
  async list({ prefix }: { prefix: string }) {
    return {
      blobs: [...this.data.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })),
    };
  }
}

const bytes = (s: string) => new TextEncoder().encode(s);

describe('NetlifyStore', () => {
  it('stores exactly the bytes given, even from a view into a larger buffer', async () => {
    const fake = new FakeBlobs();
    const store = new NetlifyStore(fake);
    const big = bytes('xxhelloxx');
    await store.set('a/1', big.subarray(2, 7));
    expect(new TextDecoder().decode(await store.get('a/1'))).toBe('hello');
    expect(await store.get('a/missing')).toBeUndefined();
  });

  it('creates only once and lists by prefix', async () => {
    const store = new NetlifyStore(new FakeBlobs());
    expect(await store.setIfAbsent('claims/1', bytes('x'))).toBe(true);
    expect(await store.setIfAbsent('claims/1', bytes('y'))).toBe(false);
    await store.set('claims/2', bytes('z'));
    await store.set('other/1', bytes('z'));
    expect(await store.list('claims/')).toEqual(['claims/1', 'claims/2']);
  });

  it('rejects unsafe keys before calling Netlify', async () => {
    const store = new NetlifyStore(new FakeBlobs());
    await expect(store.get('../x')).rejects.toThrow(/invalid storage key/);
  });
});
