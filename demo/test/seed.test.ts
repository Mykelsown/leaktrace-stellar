/** The whole story against the real API code, with only the ledger and storage imitated. */
import { Keypair } from '@leaktrace/contract-client';
import { toHex, fileHash } from '@leaktrace/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.js';
import type { Chain, ChainDataset, ChainLicense } from '../../apps/api/src/chain.js';
import { EncryptedStore } from '../../apps/api/src/data/encrypted-store.js';
import { Repo } from '../../apps/api/src/data/repo.js';
import { MemoryBlobs, TEST_CONTRACT, testConfig } from '../../apps/api/test/helpers.js';
import type { Identity } from '../src/identities.js';
import type { Ledger, ReportArgs } from '../src/ledger.js';
import { restoreDemo } from '../src/local.js';
import {
  AlreadySeeded,
  LEAKED,
  revokeLeaker,
  seed,
  type SeedDeps,
  type SeedFiles,
  type SeedRecord,
} from '../src/seed.js';
import { Site } from '../src/site.js';

/** One ledger seen from both sides: the seed writes to it and the API reads it. */
class FakeLedger implements Ledger {
  datasets: ChainDataset[] = [];
  licenses: ChainLicense[] = [];
  reports: { id: number; args: ReportArgs; sightings: string[]; response?: string }[] = [];
  writes: string[] = [];
  /** Set to make the next write whose name matches lose its answer, before or after landing. */
  drop: { name: string; landed: boolean } | undefined;

  private write(name: string, apply: () => void): string {
    const drop = this.drop?.name === name ? this.drop : undefined;
    if (drop) this.drop = undefined;
    if (!drop || drop.landed) {
      apply();
      this.writes.push(name);
    }
    if (drop) throw new TypeError('fetch failed');
    return `tx-${this.writes.length}`;
  }

  async findDataset(owner: string, hash: string) {
    return this.datasets.find((d) => d.owner === owner && d.fileHash === hash)?.id;
  }
  async findLicense(datasetId: number, partner: string) {
    return this.licenses.find((l) => l.datasetId === datasetId && l.partner === partner)?.id;
  }
  async license(id: number) {
    const l = this.licenses[id - 1];
    return l && { status: l.status, claimed: l.claimedAt !== undefined, commitment: l.commitment };
  }
  async reportForLicense(licenseId: number) {
    return this.reports.find((r) => r.args.licenseId === licenseId)?.id;
  }
  async findReport(licenseId: number, hash: string) {
    return this.reports.find(
      (r) =>
        r.args.licenseId === licenseId &&
        (r.args.evidenceHash === hash || r.sightings.includes(hash)),
    )?.id;
  }
  async response(id: number) {
    return this.reports[id - 1]?.response;
  }

  async registerDataset(by: Identity, name: string, rowCount: number, hash: string) {
    return this.write('register', () => {
      const id = this.datasets.length + 1;
      this.datasets.push({ id, owner: by.address, name, rowCount, fileHash: hash });
    });
  }
  async issueLicense(_by: Identity, d: Parameters<Ledger['issueLicense']>[1]) {
    return this.write('issue', () => {
      const { datasetId, partner, label, commitment, copyHash, canaryCount } = d;
      this.licenses.push({
        id: this.licenses.length + 1,
        datasetId,
        partner,
        label,
        commitment,
        copyHash,
        canaryCount,
        status: 'Active',
      });
    });
  }
  async claimCopy(_by: Identity, id: number) {
    return this.write('claim', () => {
      this.licenses[id - 1]!.claimedAt = 1;
    });
  }
  async fileReport(_by: Identity, args: ReportArgs) {
    // As the contract does: no report on a copy its partner never signed for.
    if (!this.licenses[args.licenseId - 1]?.claimedAt) throw new Error('NotClaimed');
    return this.write('report', () => {
      this.reports.push({ id: this.reports.length + 1, args, sightings: [] });
    });
  }
  async addSighting(_by: Identity, id: number, hash: string) {
    return this.write('sighting', () => this.reports[id - 1]!.sightings.push(hash));
  }
  async respond(_by: Identity, id: number, text: string) {
    return this.write('respond', () => {
      this.reports[id - 1]!.response = text;
    });
  }
  async revokeLicense(_by: Identity, id: number) {
    return this.write('revoke', () => {
      this.licenses[id - 1]!.status = 'Revoked';
    });
  }

  /** The API's read-only view. */
  chain(): Chain {
    return {
      getDataset: async (id) => this.datasets[id - 1],
      getLicense: async (id) => this.licenses[id - 1],
      findLicense: (d, p) => this.findLicense(d, p),
      findReport: (l, h) => this.findReport(l, h),
      reportForLicense: (l) => this.reportForLicense(l),
    };
  }
}

function appOver(
  ledger: FakeLedger,
  blobs = new MemoryBlobs(),
  /** Answers 503 instead, as the API does when it cannot reach Stellar. */
  unavailable: (path: string) => boolean = () => false,
) {
  const config = testConfig();
  const store = new EncryptedStore(blobs, config.dataKey);
  const app = createApp({ config, store, chain: ledger.chain(), log: () => {} });
  const origin = 'http://localhost';
  const site = new Site(origin, async (url, init) => {
    const path = url.slice(origin.length);
    return unavailable(path)
      ? Response.json({ error: { code: 'network_unavailable' } }, { status: 503 })
      : app.request(path, init);
  });
  return { site, repo: new Repo(store) };
}

let ledger: FakeLedger;
let deps: SeedDeps;
let saved: SeedRecord | undefined;
let waited: number;

beforeEach(() => {
  ledger = new FakeLedger();
  saved = undefined;
  waited = 0;
  const people = new Map<string, Identity>();
  deps = {
    site: appOver(ledger).site,
    ledger,
    contractId: TEST_CONTRACT,
    identity: async (role) => {
      if (!people.has(role)) {
        const kp = Keypair.random();
        people.set(role, {
          address: kp.publicKey(),
          signMessage: async (m) => Buffer.from(kp.signMessage(m)).toString('base64'),
          signTransaction: async (xdr) => xdr,
        });
      }
      return people.get(role)!;
    },
    save: async (record) => {
      saved = structuredClone(record);
    },
    log: () => {},
    wait: async (ms) => {
      waited += ms;
    },
  };
});

const STORY = [
  ...['register', 'issue', 'issue', 'issue', 'claim', 'claim', 'claim'],
  ...['register', 'issue', 'claim', 'register', 'issue', 'claim'],
  ...['report', 'sighting', 'respond', 'revoke'],
];

async function runAll() {
  const result = await seed(deps);
  await revokeLeaker(deps, result.record);
  return result;
}

describe('seeding the demo', () => {
  it('plays the whole story once, in order', async () => {
    const { record, files } = await runAll();
    expect(ledger.writes).toEqual(STORY);
    expect(record.datasets.map((d) => d.name)).toEqual([
      'Loan Applicants 2026',
      'Insurance Claims 2026',
      'Online Store Orders 2026',
    ]);
    expect(record.partners.map((p) => [p.label, p.datasetId])).toEqual([
      ['Credit Bureau', 1],
      ['Collections Agency', 1],
      ['Fraud Screening AI', 1],
      ['Claims Assessor', 2],
      ['Delivery Company', 3],
    ]);
    expect(ledger.reports[0]!.args.licenseId).toBe(2);
    expect(ledger.reports[0]!.args.matchedIndices).toHaveLength(4);
    expect(ledger.licenses.map((l) => l.status)).toEqual([
      'Active',
      'Revoked',
      'Active',
      'Active',
      'Active',
    ]);
    expect(Object.keys(saved!.transactions)).toHaveLength(STORY.length);
    // The sample file is the very file on the report, so anyone can match it to the ledger.
    expect(toHex(fileHash(new TextEncoder().encode(files.sampleLeak)))).toBe(
      ledger.reports[0]!.args.evidenceHash,
    );
  });

  it('saves nothing about the partners who did not leak', async () => {
    await runAll();
    const others = ledger.licenses.filter((l) => l.label !== 'Collections Agency');
    expect(others).toHaveLength(4);
    for (const l of others) expect(JSON.stringify(saved)).not.toContain(l.commitment);
    expect(saved!.reveal!.digests).toEqual(ledger.reports[0]!.args.digests);
  });

  it.each(['register', 'issue', 'claim', 'report', 'sighting', 'respond', 'revoke'])(
    'never repeats "%s" when it landed but the answer was lost',
    async (name) => {
      ledger.drop = { name, landed: true };
      await runAll();
      expect(ledger.writes).toEqual(STORY);
    },
  );

  it('sends again only after a lost transaction can no longer land', async () => {
    ledger.drop = { name: 'report', landed: false };
    await runAll();
    expect(ledger.writes).toEqual(STORY);
    expect(waited).toBeGreaterThanOrEqual(60_000);
  });

  it('carries on after being stopped at any step', async () => {
    for (const name of ['issueLicense', 'claimCopy', 'fileReport', 'respond'] as const) {
      const original = ledger[name].bind(ledger) as (...args: never[]) => Promise<string>;
      let stopped = false;
      Object.assign(ledger, {
        [name]: async (...args: never[]) => {
          if (!stopped) {
            stopped = true;
            throw new Error('stopped by the user');
          }
          return original(...args);
        },
      });
      await expect(seed(deps)).rejects.toThrow('stopped by the user');
    }
    await runAll();
    expect(ledger.writes).toEqual(STORY);
  });

  it('repeats a request the site could not answer for a moment', async () => {
    const failed = new Set<string>();
    const app = appOver(ledger, new MemoryBlobs(), (path) => {
      const first = /datasets$|licenses$|report-prep$/.test(path) && !failed.has(path);
      failed.add(path);
      return first;
    });
    deps = { ...deps, site: app.site };
    await runAll();
    expect(failed.size).toBeGreaterThan(4);
    expect(ledger.writes).toEqual(STORY);
  });

  it('refuses a site that uses another contract', async () => {
    await expect(seed({ ...deps, contractId: `C${'A'.repeat(55)}` })).rejects.toThrow(
      'the site uses',
    );
    expect(ledger.writes).toEqual([]);
  });

  it('changes nothing when the deployment is already seeded', async () => {
    await runAll();
    await expect(seed(deps)).rejects.toThrow(AlreadySeeded);
    expect(ledger.writes).toEqual(STORY);
  });
});

/** What the local demo reads from demo/data. */
const local = ({ masters, leakerCopy }: SeedFiles) => ({
  master: masters[LEAKED.file]!,
  leakerCopy,
});

describe('the local demo', () => {
  it('traces the sample leak from the published files alone', async () => {
    const { record, files } = await runAll();
    const app = appOver(ledger);
    expect(await restoreDemo(app.repo, record, local(files))).toBe(true);
    expect(await restoreDemo(app.repo, record, local(files))).toBe(false);
    const { matches } = await app.site.leakCheck(files.sampleLeak);
    expect(matches).toMatchObject([
      { licenseId: 2, label: 'Collections Agency', matched: 4, total: 5 },
    ]);
    const license = (await app.repo.getLicense(2))!;
    expect(license.commitment).toBe(ledger.licenses[1]!.commitment);
    expect(license.copyHash).toBe(ledger.licenses[1]!.copyHash);
  });

  it('refuses files that do not match the canaries revealed on the ledger', async () => {
    const { record, files } = await runAll();
    const { repo } = appOver(ledger);
    const leakerCopy = files.leakerCopy.replaceAll('@example.com', '@example.org');
    await expect(restoreDemo(repo, record, { ...local(files), leakerCopy })).rejects.toThrow(
      'does not match the canaries',
    );
  });
});
