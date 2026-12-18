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
  });

  it('accepts a base64 data key', () => {
    expect(
      loadConfig({ ...base, DATA_KEY: Buffer.alloc(32, 7).toString('base64') }).dataKey[0],
    ).toBe(7);
  });

  it('rejects missing or malformed settings with a clear message', () => {
    expect(() => loadConfig({ ...base, CONTRACT_ID: '' })).toThrow(/CONTRACT_ID is not set/);
    expect(() => loadConfig({ ...base, CONTRACT_ID: 'GABC' })).toThrow(/not a contract address/);
    expect(() => loadConfig({ ...base, SESSION_SECRET: 'short' })).toThrow(/at least 32/);
    expect(() => loadConfig({ ...base, DATA_KEY: 'abcd' })).toThrow(/32 bytes/);
    expect(() => loadConfig({ ...base, NETWORK: 'mainnet' })).toThrow(ConfigError);
    expect(() => loadConfig({ ...base, STORAGE: 's3' })).toThrow(/local or netlify/);
    expect(() => loadConfig({ ...base, PORT: 'abc' })).toThrow(/PORT/);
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
});
