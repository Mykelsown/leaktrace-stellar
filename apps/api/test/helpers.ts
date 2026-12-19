import { randomBytes } from 'node:crypto';
import { loadConfig, type Config } from '../src/config.js';
import { Keypair } from '@stellar/stellar-sdk';
import { pick, randomInt, seededRandom, writeCsv } from '@leaktrace/core';
import type { Chain, ChainDataset, ChainLicense } from '../src/chain.js';
import type { BlobStore } from '../src/data/blob-store.js';
import { EncryptedStore } from '../src/data/encrypted-store.js';
import { createApp } from '../src/app.js';

export const TEST_CONTRACT = 'CBYXSXSBHFP7PG7Z2LLBC525BHCXYWIFVTAPKRU3SPTQFQZSB3TY7A3I';

/** A config with fresh random secrets, for tests only. */
export function testConfig(overrides: Record<string, string> = {}): Config {
  return loadConfig({
    CONTRACT_ID: TEST_CONTRACT,
    SESSION_SECRET: randomBytes(32).toString('hex'),
    DATA_KEY: randomBytes(32).toString('hex'),
    ...overrides,
  });
}

// ------------------------------------------------------------------ test doubles

/** BlobStore in memory, with the same create-once rule as the real adapters. */
export class MemoryBlobs implements BlobStore {
  readonly data = new Map<string, Uint8Array>();
  async get(key: string) {
    return this.data.get(key);
  }
  async set(key: string, value: Uint8Array) {
    this.data.set(key, value);
  }
  async setIfAbsent(key: string, value: Uint8Array) {
    if (this.data.has(key)) return false;
    this.data.set(key, value);
    return true;
  }
  async list(prefix: string) {
    return [...this.data.keys()].filter((k) => k.startsWith(prefix)).sort();
  }
}

/** The ledger as a test sets it up; tests write records the way a wallet transaction would. */
export class FakeChain implements Chain {
  readonly datasets = new Map<number, ChainDataset>();
  readonly licenses = new Map<number, ChainLicense>();
  /** `${licenseId}:${evidenceHash}` to report id, for the report and each sighting. */
  readonly reports = new Map<string, number>();
  /** License id to its one report. */
  readonly licenseReports = new Map<number, number>();
  async getDataset(id: number) {
    return this.datasets.get(id);
  }
  async getLicense(id: number) {
    return this.licenses.get(id);
  }
  async findLicense(datasetId: number, partner: string) {
    for (const l of this.licenses.values())
      if (l.datasetId === datasetId && l.partner === partner) return l.id;
    return undefined;
  }
  async findReport(licenseId: number, evidenceHash: string) {
    return this.reports.get(`${licenseId}:${evidenceHash}`);
  }
  async reportForLicense(licenseId: number) {
    return this.licenseReports.get(licenseId);
  }
}

// Large enough pools that unrelated test files do not share people by chance.
const FIRST = [
  'Adaeze',
  'Tunde',
  'Chioma',
  'Ibrahim',
  'Ngozi',
  'Emeka',
  'Funke',
  'Musa',
  'Kemi',
  'Obinna',
  'Zainab',
  'Segun',
  'Amaka',
  'Yusuf',
  'Bisi',
  'Chidi',
  'Halima',
  'Femi',
  'Ifeoma',
  'Sani',
  'Uche',
  'Aisha',
  'Kunle',
  'Nkechi',
  'Bola',
  'Tobi',
  'Hauwa',
  'Dayo',
  'Ebere',
  'Lanre',
];
const LAST = [
  'Okafor',
  'Bakare',
  'Eze',
  'Bello',
  'Obi',
  'Adeyemi',
  'Balogun',
  'Nwosu',
  'Okeke',
  'Lawal',
  'Afolabi',
  'Ibekwe',
  'Danjuma',
  'Ogunleye',
  'Umeh',
  'Abubakar',
  'Oyelaran',
  'Chukwu',
  'Ajayi',
  'Garba',
  'Onyeka',
  'Salami',
  'Ekwueme',
  'Idowu',
  'Mohammed',
  'Anyanwu',
  'Olatunji',
  'Okoro',
  'Yakubu',
  'Fashola',
];
const CITIES = ['Lagos', 'Abuja', 'Ibadan', 'Kano', 'Enugu', 'Port Harcourt'];

/**
 * A synthetic customer CSV (no real people), seeded so tests are repeatable. Ids are
 * dense and sequential (PREFIX-10000, PREFIX-10001...), as in many real exports.
 */
export function customersCsv(rows = 60, seed = 7, idPrefix = 'CUS'): string {
  const rng = seededRandom(seed);
  const out = [['Customer ID', 'Full Name', 'Email', 'Phone', 'City', 'Balance']];
  for (let i = 0; i < rows; i++) {
    const first = pick(rng, FIRST);
    const last = pick(rng, LAST);
    out.push([
      `${idPrefix}-${String(10000 + i)}`,
      `${first} ${last}`,
      `${first}.${last}${i}@example.com`.toLowerCase(),
      `080${String(randomInt(rng, 10000000, 99999999))}`,
      pick(rng, CITIES),
      `${randomInt(rng, 100, 99999)}.${String(randomInt(rng, 0, 99)).padStart(2, '0')}`,
    ]);
  }
  return writeCsv(out);
}

/** An app over in-memory storage and a fake chain, plus helpers to act as a wallet. */
export function testApp(overrides: Record<string, string> = {}) {
  const config = testConfig(overrides);
  const blobs = new MemoryBlobs();
  const chain = new FakeChain();
  let clock = 1_766_000_000;
  const app = createApp({
    config,
    store: new EncryptedStore(blobs, config.dataKey),
    chain,
    now: () => clock,
    log: () => {},
  });

  async function signIn(kp = Keypair.random()) {
    const post = (path: string, body: unknown) =>
      app.request(path, {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'Content-Type': 'application/json' },
      });
    const { challenge, message } = (await (
      await post('/api/auth/challenge', { address: kp.publicKey() })
    ).json()) as {
      challenge: string;
      message: string;
    };
    const signature = Buffer.from(kp.signMessage(message)).toString('base64');
    const { token } = (await (await post('/api/auth/verify', { challenge, signature })).json()) as {
      token: string;
    };
    const auth = { Authorization: `Bearer ${token}` };
    return {
      address: kp.publicKey(),
      get: (path: string) => app.request(path, { headers: auth }),
      post: (path: string, body: unknown) =>
        app.request(path, {
          method: 'POST',
          body: JSON.stringify(body),
          headers: { ...auth, 'Content-Type': 'application/json' },
        }),
      upload: (path: string, fields: Record<string, string | Blob>) => {
        const form = new FormData();
        for (const [k, v] of Object.entries(fields)) form.append(k, v);
        return app.request(path, { method: 'POST', body: form, headers: auth });
      },
    };
  }

  return { app, config, blobs, chain, signIn, tick: (s: number) => (clock += s), now: () => clock };
}

export type Wallet = Awaited<ReturnType<ReturnType<typeof testApp>['signIn']>>;

type TestApp = ReturnType<typeof testApp>;

/** Uploads a dataset, puts it on the fake ledger and confirms it. Returns its chain id. */
export async function registerDataset(
  t: TestApp,
  owner: Wallet,
  datasetId = 1,
  csv = customersCsv(),
) {
  const form = { name: 'Customers 2026', file: new File([csv], 'customers.csv') };
  const draft = (await (await owner.upload('/api/datasets', form)).json()) as {
    draftId: string;
    name: string;
    rowCount: number;
    fileHash: string;
  };
  t.chain.datasets.set(datasetId, {
    id: datasetId,
    owner: owner.address,
    name: draft.name,
    rowCount: draft.rowCount,
    fileHash: draft.fileHash,
  });
  const res = await owner.post(`/api/datasets/drafts/${draft.draftId}/confirm`, { datasetId });
  if (res.status !== 200) throw new Error(`confirm failed: ${await res.text()}`);
  return datasetId;
}

export interface LicenseDraft {
  draftId: string;
  licenseId?: number;
  datasetId: number;
  partner: string;
  label: string;
  commitment: string;
  copyHash: string;
  canaryCount: number;
}

/** Prepares a license, mirrors issue_license on the fake ledger and confirms it. */
export async function issueLicense(
  t: TestApp,
  owner: Wallet,
  datasetId: number,
  partner: string,
  licenseId: number,
  label = 'Courier Co',
) {
  const res = await owner.post(`/api/datasets/${datasetId}/licenses`, { partner, label });
  if (res.status !== 201) throw new Error(`license draft failed: ${await res.text()}`);
  const draft = (await res.json()) as LicenseDraft;
  t.chain.licenses.set(licenseId, {
    id: licenseId,
    datasetId,
    partner,
    label: draft.label,
    commitment: draft.commitment,
    copyHash: draft.copyHash,
    canaryCount: draft.canaryCount,
    status: 'Active',
  });
  const confirm = await owner.post(`/api/licenses/drafts/${draft.draftId}/confirm`, { licenseId });
  if (confirm.status !== 200) throw new Error(`license confirm failed: ${await confirm.text()}`);
  return draft;
}

/** Makes the next write to a key matching `pattern` fail once, as a storage outage would. */
export function failNextWrite(blobs: MemoryBlobs, pattern: RegExp): void {
  const original = blobs.set.bind(blobs);
  let failed = false;
  blobs.set = async (key, value) => {
    if (!failed && pattern.test(key)) {
      failed = true;
      throw new Error(`simulated storage failure on ${key}`);
    }
    return original(key, value);
  };
}
