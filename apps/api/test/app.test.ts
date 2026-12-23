import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { ConfigError, loadConfig } from '../src/config.js';
import { TEST_CONTRACT, testConfig } from './helpers.js';

describe('config', () => {
  const base = {
    CONTRACT_ID: TEST_CONTRACT,
    SESSION_SECRET: 'x'.repeat(32),
    DATA_KEY: 'ab'.repeat(32),
  };

  it('applies defaults', () => {
    const config = loadConfig(base);
    expect(config).toMatchObject({
      port: 8787,
      network: 'testnet',
      storage: 'local',
      dataDir: './data',
    });
    expect(config.dataKey).toHaveLength(32);
    expect(config.corsOrigins).toEqual(['http://localhost:5173']);
    expect(config.appOrigin).toBe('http://localhost:5173');
    expect(config).toMatchObject({ leakChecksPerHour: 20, publicChecksPerDatasetPerDay: 10 });
    expect(config.clientIpHeader).toBeUndefined();
    expect(
      loadConfig({ ...base, CLIENT_IP_HEADER: 'X-NF-Client-Connection-IP' }).clientIpHeader,
    ).toBe('x-nf-client-connection-ip');
    expect(loadConfig({ ...base, APP_ORIGIN: 'https://leaktrace.vercel.app' }).appOrigin).toBe(
      'https://leaktrace.vercel.app',
    );
  });

  it('accepts a base64 data key', () => {
    expect(
      loadConfig({ ...base, DATA_KEY: Buffer.alloc(32, 7).toString('base64') }).dataKey[0],
    ).toBe(7);
  });

  it('reads the Neon connection only when STORAGE is neon', () => {
    const url = 'postgresql://app:secret@ep-example.neon.tech/leaktrace?sslmode=require';
    expect(loadConfig({ ...base, DATABASE_URL: url }).databaseUrl).toBeUndefined();
    const config = loadConfig({ ...base, STORAGE: 'neon', DATABASE_URL: url });
    expect(config.storage).toBe('neon');
    expect(config.databaseUrl).toBe(url);
  });

  it('rejects missing or malformed settings with a clear message', () => {
    expect(() => loadConfig({ ...base, CONTRACT_ID: '' })).toThrow(/CONTRACT_ID is not set/);
    expect(() => loadConfig({ ...base, CONTRACT_ID: 'GABC' })).toThrow(/not a contract address/);
    expect(() => loadConfig({ ...base, SESSION_SECRET: 'short' })).toThrow(/at least 32/);
    expect(() => loadConfig({ ...base, DATA_KEY: 'abcd' })).toThrow(/32 bytes/);
    expect(() => loadConfig({ ...base, NETWORK: 'mainnet' })).toThrow(ConfigError);
    expect(() => loadConfig({ ...base, STORAGE: 's3' })).toThrow(/local or neon/);
    expect(() => loadConfig({ ...base, STORAGE: 'neon' })).toThrow(/DATABASE_URL is not set/);
    // The error never echoes the connection string, which holds the database password.
    const bad = 'mysql://user:hunter2@db.example/x';
    expect(() => loadConfig({ ...base, STORAGE: 'neon', DATABASE_URL: bad })).toThrow(
      /postgres:\/\//,
    );
    try {
      loadConfig({ ...base, STORAGE: 'neon', DATABASE_URL: bad });
    } catch (error) {
      expect(String(error)).not.toContain('hunter2');
    }
    expect(() => loadConfig({ ...base, PORT: 'abc' })).toThrow(/PORT/);
    expect(() => loadConfig({ ...base, PROXY_SECRET: 'short' })).toThrow(/PROXY_SECRET/);
    expect(() => loadConfig({ ...base, APP_ORIGIN: 'leaktrace.app/path' })).toThrow(/APP_ORIGIN/);
    expect(() => loadConfig({ ...base, LEAK_CHECKS_PER_HOUR: '0' })).toThrow(
      /LEAK_CHECKS_PER_HOUR/,
    );
    expect(() => loadConfig({ ...base, PUBLIC_CHECKS_PER_DATASET_PER_DAY: 'x' })).toThrow(
      /PUBLIC_CHECKS_PER_DATASET_PER_DAY/,
    );
  });
});

describe('app', () => {
  const app = createApp({ config: testConfig(), log: () => {} });

  it('reports health', async () => {
    const res = await app.request('/api/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, network: 'testnet', contractId: TEST_CONTRACT });
  });

  it('answers unknown routes with a JSON 404', async () => {
    const res = await app.request('/api/nope');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      error: { code: 'not_found', message: 'No such endpoint.' },
    });
  });

  it('sends hardening headers', async () => {
    const res = await app.request('/api/health');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('X-Frame-Options')).toBe('SAMEORIGIN');
    expect(res.headers.get('Strict-Transport-Security')).toMatch(/max-age=/);
  });

  it('refuses oversized requests before reading them', async () => {
    const small = createApp({
      config: testConfig({ MAX_UPLOAD_BYTES: String(1024 * 1024) }),
      log: () => {},
    });
    const res = await small.request('/api/leak-check', {
      method: 'POST',
      body: new Uint8Array(1024 * 1024 + 70 * 1024),
      headers: { 'Content-Type': 'text/csv' },
    });
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({
      error: { code: 'file_too_large', message: 'Files up to 1 MB are accepted.' },
    });
  });
});
