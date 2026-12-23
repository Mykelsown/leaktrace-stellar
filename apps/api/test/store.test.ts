import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { checkKey } from '../src/data/blob-store.js';
import { DecryptError, EncryptedStore, open, seal } from '../src/data/encrypted-store.js';
import { LocalStore } from '../src/data/local-store.js';

const bytes = (s: string) => new TextEncoder().encode(s);

describe('checkKey', () => {
  it('accepts simple paths and rejects anything that could escape', () => {
    expect(() => checkKey('licenses/12.json')).not.toThrow();
    for (const bad of ['../x', 'a/../b', '/abs', 'a//b', 'a b', '', 'a\\b', '.hidden']) {
      expect(() => checkKey(bad)).toThrow(/invalid storage key/);
    }
  });
});

describe('LocalStore', () => {
  let dir: string;
  let store: LocalStore;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'leaktrace-store-'));
    store = new LocalStore(dir);
  });

  it('stores, overwrites and lists values', async () => {
    expect(await store.get('a/1')).toBeUndefined();
    await store.set('a/1', bytes('one'));
    await store.set('a/1', bytes('uno'));
    await store.set('a/2', bytes('two'));
    await store.set('b/1', bytes('other'));
    expect(new TextDecoder().decode(await store.get('a/1'))).toBe('uno');
    expect(await store.list('a/')).toEqual(['a/1', 'a/2']);
    // Nested keys make folders on disk; those are not values and are not listed.
    await store.set('c/day/0000.json', bytes('{}'));
    expect(await store.list('c/')).toEqual(['c/day/0000.json']);
    expect(await new LocalStore(join(dir, 'missing')).list('')).toEqual([]);
  });

  it('creates a key only once, even under concurrent attempts', async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) => store.setIfAbsent('claims/7', bytes(`attempt ${i}`))),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await store.setIfAbsent('claims/7', bytes('late'))).toBe(false);
  });
});

describe('encryption at rest', () => {
  const key = randomBytes(32);

  it('round-trips and detects tampering, wrong keys and moved values', () => {
    const sealed = seal(key, 'copies/1.csv', bytes('secret'));
    expect(new TextDecoder().decode(open(key, 'copies/1.csv', sealed))).toBe('secret');
    expect(() => open(randomBytes(32), 'copies/1.csv', sealed)).toThrow(DecryptError);
    expect(() => open(key, 'copies/2.csv', sealed)).toThrow(DecryptError);
    const tampered = Uint8Array.from(sealed);
    tampered[tampered.length - 1]! ^= 1;
    expect(() => open(key, 'copies/1.csv', tampered)).toThrow(DecryptError);
    expect(() => open(key, 'copies/1.csv', new Uint8Array(5))).toThrow(DecryptError);
  });

  it('never writes plaintext to disk', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'leaktrace-enc-'));
    const store = new EncryptedStore(new LocalStore(dir), key);
    await store.setJson('licenses/1.json', { canary: 'Adaeze Okafor', salt: 'abc' });
    expect(await store.getJson('licenses/1.json')).toEqual({
      canary: 'Adaeze Okafor',
      salt: 'abc',
    });
    const files = await readdir(join(dir, 'licenses'));
    const raw = await readFile(join(dir, 'licenses', files[0]!));
    expect(raw.toString('latin1')).not.toContain('Adaeze');
    expect(await store.createJson('licenses/1.json', {})).toBe(false);
    expect(await store.createJson('licenses/2.json', { n: 2 })).toBe(true);
    expect(await store.getJson('licenses/2.json')).toEqual({ n: 2 });
    expect(await store.list('licenses/')).toEqual(['licenses/1.json', 'licenses/2.json']);
  });
});
