/**
 * The Neon adapter against PGlite, a real Postgres running in-process, so the exact SQL
 * the hosted app sends (create-if-absent, prefix listing, bytea round trips) is tested
 * without a network or a database account.
 */
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EncryptedStore } from '../src/data/encrypted-store.js';
import { NeonStore, type Query } from '../src/data/neon-store.js';

let db: PGlite;
let statements = 0;
const query: Query = async (text, params) => {
  statements++;
  return (await db.query<Record<string, unknown>>(text, params)).rows;
};

beforeAll(async () => {
  db = new PGlite();
  await db.waitReady;
  // Starting Postgres takes well over the default ten seconds on a busy machine.
}, 60_000);
afterAll(async () => {
  await db.close();
});

const bytes = (s: string) => new TextEncoder().encode(s);

describe('NeonStore', () => {
  it('creates its table once and round-trips exact bytes', async () => {
    const store = new NeonStore(query);
    expect(await store.get('a/missing')).toBeUndefined();
    const big = bytes('xxhelloxx');
    await store.set('a/1', big.subarray(2, 7));
    expect(new TextDecoder().decode(await store.get('a/1'))).toBe('hello');

    // Every byte value survives, including zero bytes.
    const all = Uint8Array.from({ length: 256 }, (_, i) => i);
    await store.set('a/2', all);
    expect(await store.get('a/2')).toEqual(all);

    await store.set('a/1', bytes('replaced'));
    expect(new TextDecoder().decode(await store.get('a/1'))).toBe('replaced');
  });

  it('creates a key only once, even under simultaneous requests', async () => {
    const store = new NeonStore(query);
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => store.setIfAbsent('claims/1', bytes(`v${i}`))),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await store.setIfAbsent('claims/1', bytes('late'))).toBe(false);
    const winner = new TextDecoder().decode(await store.get('claims/1'));
    expect(winner).toBe(`v${results.indexOf(true)}`);
  });

  it('lists by literal prefix, sorted by bytes', async () => {
    const store = new NeonStore(query);
    await store.set('list_x/b', bytes('1'));
    await store.set('list_x/B', bytes('1'));
    await store.set('list_x/a', bytes('1'));
    // "_" is a LIKE wildcard: a LIKE-based prefix would also match this key.
    await store.set('listYx/a', bytes('1'));
    expect(await store.list('list_x/')).toEqual(['list_x/B', 'list_x/a', 'list_x/b']);
    expect(await store.list('nothing/')).toEqual([]);
  });

  it('rejects unsafe keys before touching the database', async () => {
    const store = new NeonStore(query);
    const before = statements;
    await expect(store.get('../x')).rejects.toThrow(/invalid storage key/);
    await expect(store.set("a'; DROP TABLE x;--", bytes('x'))).rejects.toThrow(
      /invalid storage key/,
    );
    await expect(store.list('a//')).rejects.toThrow(/invalid storage key/);
    expect(statements).toBe(before);
  });

  it('keeps only ciphertext in the database when used under EncryptedStore', async () => {
    const store = new EncryptedStore(new NeonStore(query), new Uint8Array(32).fill(3));
    await store.setJson('licenses/9.json', { canary: 'Adaeze Okafor' });
    const raw = await db.query<{ value: Uint8Array }>(
      'SELECT value FROM leaktrace_blobs WHERE key = $1',
      ['licenses/9.json'],
    );
    expect(Buffer.from(raw.rows[0]!.value).toString('latin1')).not.toContain('Adaeze');
    expect(await store.getJson('licenses/9.json')).toEqual({ canary: 'Adaeze Okafor' });
  });

  it('retries table creation after a failed first attempt', async () => {
    let fail = true;
    const store = new NeonStore(async (text, params) => {
      if (fail) {
        fail = false;
        throw new Error('connection reset');
      }
      return query(text, params);
    });
    await expect(store.get('a/1')).rejects.toThrow(/connection reset/);
    expect(new TextDecoder().decode(await store.get('a/1'))).toBe('replaced');
  });
});
