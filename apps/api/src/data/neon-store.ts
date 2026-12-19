/**
 * BlobStore on Postgres (Neon), for the app hosted on Vercel. One table holds every key;
 * values are the encrypted bytes from EncryptedStore, so the database only ever sees
 * ciphertext. Create-if-absent is a single `INSERT ... ON CONFLICT DO NOTHING`, which
 * Postgres makes atomic, so two requests can never both create the same key.
 *
 * Bytes travel as base64 text and are stored as bytea, so the adapter does not depend on
 * how a driver encodes binary parameters.
 */
import { neon } from '@neondatabase/serverless';
import { checkKey, type BlobStore } from './blob-store.js';

/** Runs one parameterised statement and returns its rows. */
export type Query = (text: string, params: unknown[]) => Promise<Record<string, unknown>[]>;

export const TABLE = 'leaktrace_blobs';

const toBase64 = (value: Uint8Array) =>
  Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('base64');

export class NeonStore implements BlobStore {
  private ready: Promise<void> | undefined;

  constructor(private readonly query: Query) {}

  /** Creates the table on first use. Safe to run from many instances at once. */
  private init(): Promise<void> {
    this.ready ??= this.query(
      `CREATE TABLE IF NOT EXISTS ${TABLE} (
         key text PRIMARY KEY,
         value bytea NOT NULL,
         updated_at timestamptz NOT NULL DEFAULT now()
       )`,
      [],
    ).then(
      () => undefined,
      (error: unknown) => {
        this.ready = undefined;
        throw error;
      },
    );
    return this.ready;
  }

  async get(key: string): Promise<Uint8Array | undefined> {
    checkKey(key);
    await this.init();
    const rows = await this.query(
      `SELECT encode(value, 'base64') AS value FROM ${TABLE} WHERE key = $1`,
      [key],
    );
    const value = rows[0]?.value;
    return typeof value === 'string' ? new Uint8Array(Buffer.from(value, 'base64')) : undefined;
  }

  async set(key: string, value: Uint8Array): Promise<void> {
    checkKey(key);
    await this.init();
    await this.query(
      `INSERT INTO ${TABLE} (key, value) VALUES ($1, decode($2, 'base64'))
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [key, toBase64(value)],
    );
  }

  async setIfAbsent(key: string, value: Uint8Array): Promise<boolean> {
    checkKey(key);
    await this.init();
    const rows = await this.query(
      `INSERT INTO ${TABLE} (key, value) VALUES ($1, decode($2, 'base64'))
       ON CONFLICT (key) DO NOTHING RETURNING key`,
      [key, toBase64(value)],
    );
    return rows.length === 1;
  }

  async list(prefix: string): Promise<string[]> {
    if (prefix !== '') checkKey(prefix);
    await this.init();
    // starts_with, not LIKE: "_" is a LIKE wildcard and is allowed in keys.
    const rows = await this.query(
      `SELECT key FROM ${TABLE} WHERE starts_with(key, $1) ORDER BY key COLLATE "C"`,
      [prefix],
    );
    return rows.map((row) => String(row.key));
  }
}

/** The hosted store, connected with the DATABASE_URL Neon gives the Vercel project. */
export function neonStore(databaseUrl: string): NeonStore {
  const sql = neon(databaseUrl);
  return new NeonStore((text, params) => sql.query(text, params));
}
