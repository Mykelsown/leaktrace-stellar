import { randomBytes } from 'node:crypto';
import { loadConfig, type Config } from '../src/config.js';

export const TEST_CONTRACT = 'CDDX6HACG5GD6A4UXFJ4UT26JEUQHNM2JM6WDEBXI3S2S5STGINPFW34';

/** A config with fresh random secrets, for tests only. */
export function testConfig(overrides: Record<string, string> = {}): Config {
  return loadConfig({
    CONTRACT_ID: TEST_CONTRACT,
    SESSION_SECRET: randomBytes(32).toString('hex'),
    DATA_KEY: randomBytes(32).toString('hex'),
    ...overrides,
  });
}
