import { Keypair } from '@stellar/stellar-sdk';
import { parseCsv, seededRandom, shuffle, writeCsv } from '@leaktrace/core';
import { describe, expect, it } from 'vitest';
import { EncryptedStore } from '../src/data/encrypted-store.js';
import type { LicenseRecord } from '../src/data/repo.js';
import type { PublicLeakCheck } from '../src/services/leak-check.js';
import {
  customersCsv,
  issueLicense,
  registerDataset,
  testApp,
  type LicenseDraft,
} from './helpers.js';

const PARTNERS = ['Courier Co', 'Credit Bureau', 'AI Vendor'];

async function setup(overrides: Record<string, string> = {}) {
  const t = testApp(overrides);
  const owner = await t.signIn();
  const datasetId = await registerDataset(t, owner);
  const drafts: LicenseDraft[] = [];
  for (const [i, label] of PARTNERS.entries()) {
    drafts.push(
      await issueLicense(t, owner, datasetId, Keypair.random().publicKey(), 10 + i, label),
    );
  }
  const store = new EncryptedStore(t.blobs, t.config.dataKey);
  const copyOf = async (i: number) =>
    new TextDecoder().decode(await store.getBytes(`copies/${drafts[i]!.draftId}.csv`));
  const recordOf = async (i: number) =>
    (await store.getJson<LicenseRecord>(`licenses/drafts/${drafts[i]!.draftId}.json`))!;
  const check = async (csv: string, headers: Record<string, string> = {}) => {
    const form = new FormData();
    form.append('file', new File([csv], 'found.csv'));
    return t.app.request('/api/leak-check', { method: 'POST', body: form, headers });
  };
  return { t, owner, drafts, copyOf, recordOf, check };
}

/**
 * What a leaker might do: drop the header, reorder columns, drop and shuffle rows. Returns
 * the disguised file and how many canaries survived the row drop.
 */
function disguise(csv: string, canaries: string[][]): { leaked: string; survived: number } {
  const [, ...body] = parseCsv(csv);
  const order = [3, 1, 5, 0, 2, 4];
  const kept = shuffle(seededRandom(3), body).slice(0, Math.floor(body.length * 0.8));
  const isCanary = (row: string[]) => canaries.some((c) => c.join('\u0000') === row.join('\u0000'));
  return {
    leaked: writeCsv(
      kept.map((row) => order.map((i) => row[i]!)),
      ';',
    ),
    survived: kept.filter(isCanary).length,
  };
}

describe('public leak check', () => {
  it('traces a disguised leak to the partner whose copy it was, without a wallet', async () => {
    const { t, drafts, copyOf, recordOf, check } = await setup();
    const record = await recordOf(1);
    const { leaked, survived } = disguise(await copyOf(1), record.canaries);
    const before = [...t.blobs.data.keys()];

    const res = await check(leaked);
    expect(res.status).toBe(200);
    const body = (await res.json()) as PublicLeakCheck;
    expect(body.datasetsChecked).toBe(1);
    expect(body.fileHash).toMatch(/^[0-9a-f]{64}$/);
    expect(survived).toBeGreaterThanOrEqual(1);
    expect(body.matches.length).toBeGreaterThanOrEqual(1);
    const [top] = body.matches;
    expect(top).toMatchObject({
      datasetId: 1,
      datasetName: 'Customers 2026',
      licenseId: 11,
      label: 'Credit Bureau',
    });
    expect(top!.partner).toBe(drafts[1]!.partner);
    expect(top!.total).toBe(5);
    // Canary positions are random, so the row drop removes a varying number of them.
    // Every canary still in the file must be found.
    expect(top!.matched).toBe(survived);
    if (survived >= 2) expect(top!.confidenceBps).toBeGreaterThan(9000);
    expect(body.matches.filter((m) => m.licenseId !== 11)).toEqual([]);
    expect(top!.mapping.map((m) => [m.leakedColumn, m.masterHeader])).toContainEqual([
      1,
      'Full Name',
    ]);

    // Never stores the file: only a rate counter and the owner's log entry are added.
    const added = [...t.blobs.data.keys()].filter((k) => !before.includes(k));
    expect(added.map((k) => k.split('/')[0]).sort()).toEqual(['public-checks', 'rate']);

    // Says nothing about which rows matched or what the canaries are.
    const text = JSON.stringify(body);
    for (const key of ['row', 'found', 'matchedIndices', 'canaries', 'canonical', 'salt']) {
      expect(text).not.toContain(`"${key}"`);
    }
    for (const canary of record.canaries) {
      for (const value of canary) expect(text).not.toContain(value);
    }
  });

  it('finds nothing in the clean master file or unrelated data', async () => {
    const { check } = await setup();
    const clean = (await (await check(customersCsv())).json()) as PublicLeakCheck;
    expect(clean.matches).toEqual([]);
    expect(clean.dataRows).toBe(60);
    const unrelated = (await (await check(customersCsv(40, 99, 'ACC'))).json()) as PublicLeakCheck;
    expect(unrelated.matches).toEqual([]);
  });

  it("shows a dataset's columns only when that dataset matched", async () => {
    const { t, copyOf, check } = await setup();
    const other = await t.signIn();
    const otherCsv = writeCsv([
      ['Patient Ref', 'Patient Name', 'Contact Phone', 'Ward'],
      ...parseCsv(customersCsv(30, 5, 'PAT'))
        .slice(1)
        .map((r) => [r[0]!, r[1]!, r[3]!, r[4]!]),
    ]);
    await registerDataset(t, other, 2, otherCsv);
    await issueLicense(t, other, 2, Keypair.random().publicKey(), 20, 'Lab');
    const body = (await (await check(await copyOf(0))).json()) as PublicLeakCheck;
    expect(body.datasetsChecked).toBe(2);
    expect(body.matches.map((m) => m.datasetId)).toEqual([1]);
    expect(JSON.stringify(body)).not.toContain('Patient');
  });

  it('works before anything is registered and rejects unreadable files', async () => {
    const t = testApp();
    const form = (file: File) => {
      const f = new FormData();
      f.append('file', file);
      return t.app.request('/api/leak-check', { method: 'POST', body: f });
    };
    const empty = (await (
      await form(new File([customersCsv(10)], 'a.csv'))
    ).json()) as PublicLeakCheck;
    expect(empty).toMatchObject({ datasetsChecked: 0, dataRows: 11, matches: [] });
    expect((await form(new File([new Uint8Array([0xff, 0xfe])], 'a.csv'))).status).toBe(400);
    expect((await form(new File([], 'a.csv'))).status).toBe(400);
    expect((await t.app.request('/api/leak-check', { method: 'POST' })).status).toBe(400);
  });
});

describe('leak check probing defences', () => {
  /** Data rows of the master file only, and a file holding some of them plus canaries. */
  async function probes(recordOf: (i: number) => Promise<LicenseRecord>) {
    const master = parseCsv(customersCsv());
    const canaries = (await recordOf(0)).canaries;
    return {
      realOnly: writeCsv([master[0]!, ...master.slice(1, 30)]),
      realPlusCanary: writeCsv([master[0]!, ...master.slice(1, 30), canaries[0]!]),
      canaryOnly: writeCsv([master[0]!, canaries[1]!]),
    };
  }

  it('logs every check touching a dataset for its owner; unrelated files are not logged', async () => {
    const { t, owner, copyOf, check } = await setup();
    await check(await copyOf(1));
    await check(customersCsv());
    await check(customersCsv(40, 99, 'ACC'));
    const res = await owner.get('/api/owner/datasets/1/public-checks');
    expect(res.status).toBe(200);
    const log = (await res.json()) as {
      fileHash: string;
      matches: { licenseId: number; label: string }[];
    }[];
    expect(log).toHaveLength(2);
    expect(log.map((l) => l.matches.map((m) => [m.licenseId, m.label])).sort()).toEqual([
      [],
      [[11, 'Credit Bureau']],
    ]);
    const stranger = await t.signIn();
    expect((await stranger.get('/api/owner/datasets/1/public-checks')).status).toBe(403);
    expect((await t.app.request('/api/owner/datasets/1/public-checks')).status).toBe(401);
  });

  it('pauses a dataset after its daily budget, with an answer that reveals nothing', async () => {
    const { t, owner, recordOf, check } = await setup({ PUBLIC_CHECKS_PER_DATASET_PER_DAY: '3' });
    const { realOnly, realPlusCanary, canaryOnly } = await probes(recordOf);
    for (let i = 0; i < 3; i++) await check(realOnly);

    // Whether or not the file holds canaries, a paused dataset answers the same way.
    const answers = [];
    for (const csv of [realOnly, realPlusCanary, canaryOnly]) {
      const body = (await (await check(csv)).json()) as PublicLeakCheck;
      answers.push({ matches: body.matches, paused: body.paused });
    }
    expect(answers[0]).toEqual({
      matches: [],
      paused: [{ datasetId: 1, datasetName: 'Customers 2026' }],
    });
    expect(answers[1]).toEqual(answers[0]);
    expect(answers[2]).toEqual(answers[0]);

    // Files unrelated to the dataset are unaffected and do not count.
    const unrelated = (await (await check(customersCsv(40, 99, 'ACC'))).json()) as PublicLeakCheck;
    expect(unrelated.paused).toEqual([]);

    // The owner saw the three checks that ran; a new day (UTC) brings results back.
    expect(
      ((await (await owner.get('/api/owner/datasets/1/public-checks')).json()) as unknown[]).length,
    ).toBe(3);
    t.tick(86_400);
    const next = (await (await check(realPlusCanary)).json()) as PublicLeakCheck;
    expect(next.paused).toEqual([]);
    expect(next.matches.map((m) => [m.licenseId, m.matched])).toEqual([[10, 1]]);
  });

  it('counts a file of canaries alone against the budget too', async () => {
    const { recordOf, check } = await setup({ PUBLIC_CHECKS_PER_DATASET_PER_DAY: '1' });
    const { canaryOnly } = await probes(recordOf);
    const first = (await (await check(canaryOnly)).json()) as PublicLeakCheck;
    expect(first.matches.map((m) => m.licenseId)).toEqual([10]);
    const second = (await (await check(canaryOnly)).json()) as PublicLeakCheck;
    expect(second).toMatchObject({ matches: [], paused: [{ datasetId: 1 }] });
  });

  it('never pauses a file that is already on the public report, but still pauses edits of it', async () => {
    const { t, owner, recordOf, check } = await setup({ PUBLIC_CHECKS_PER_DATASET_PER_DAY: '1' });
    const { realPlusCanary, canaryOnly } = await probes(recordOf);
    const first = (await (await check(realPlusCanary)).json()) as PublicLeakCheck;
    expect(((await (await check(realPlusCanary)).json()) as PublicLeakCheck).matches).toEqual([]);

    t.chain.reports.set(`10:${first.fileHash}`, 1);
    for (let i = 0; i < 3; i++) {
      const again = (await (await check(realPlusCanary)).json()) as PublicLeakCheck;
      expect(again).toEqual(first);
    }
    const edited = (await (await check(canaryOnly)).json()) as PublicLeakCheck;
    expect(edited).toMatchObject({ matches: [], paused: [{ datasetId: 1 }] });
    const log = await owner.get('/api/owner/datasets/1/public-checks');
    expect((await log.json()) as unknown[]).toHaveLength(1);
  });

  it('applies the budget when the ledger cannot be read', async () => {
    const { t, recordOf, check } = await setup({ PUBLIC_CHECKS_PER_DATASET_PER_DAY: '1' });
    t.chain.findReport = async () => {
      throw new Error('fetch failed');
    };
    const { canaryOnly } = await probes(recordOf);
    expect(((await (await check(canaryOnly)).json()) as PublicLeakCheck).matches).toHaveLength(1);
    expect(((await (await check(canaryOnly)).json()) as PublicLeakCheck).paused).toHaveLength(1);
  });

  it('limits checks per client per hour and stores no raw IP', async () => {
    const { t, check } = await setup({ LEAK_CHECKS_PER_HOUR: '2', CLIENT_IP_HEADER: 'x-test-ip' });
    const a = { 'x-test-ip': '203.0.113.7' };
    const b = { 'x-test-ip': '198.51.100.9, 10.0.0.1' };
    expect((await check(customersCsv(), a)).status).toBe(200);
    expect((await check(customersCsv(), a)).status).toBe(200);
    const limited = await check(customersCsv(), a);
    expect(limited.status).toBe(429);
    expect(((await limited.json()) as { error: { code: string } }).error.code).toBe(
      'too_many_checks',
    );
    expect((await check(customersCsv(), b)).status).toBe(200);
    t.tick(3600);
    expect((await check(customersCsv(), a)).status).toBe(200);
    const keys = [...t.blobs.data.keys()].join(' ');
    expect(keys).not.toContain('203.0.113.7');
    expect(keys).not.toContain('198.51.100.9');
  });

  it('counts visitors apart behind the forwarder, and only believes it with the secret', async () => {
    const secret = 'p'.repeat(64);
    const { check } = await setup({
      LEAK_CHECKS_PER_HOUR: '1',
      CLIENT_IP_HEADER: 'x-test-ip',
      PROXY_SECRET: secret,
    });
    const status = async (visitor: string, proof: string, socket: string) =>
      (
        await check(customersCsv(), {
          'x-test-ip': socket,
          'x-leaktrace-client-ip': visitor,
          'x-leaktrace-proxy-secret': proof,
        })
      ).status;
    // Two visitors through the forwarder, which has one address of its own.
    expect(await status('203.0.113.7', secret, '192.0.2.1')).toBe(200);
    expect(await status('203.0.113.8', secret, '192.0.2.1')).toBe(200);
    expect(await status('203.0.113.7', secret, '192.0.2.1')).toBe(429);
    // Without the secret, changing the header does not buy more checks.
    expect(await status('203.0.113.9', 'guess', '192.0.2.2')).toBe(200);
    expect(await status('203.0.113.10', 'guess', '192.0.2.2')).toBe(429);
  });

  it('ignores forwarder headers when no secret is configured', async () => {
    const { check } = await setup({ LEAK_CHECKS_PER_HOUR: '1', CLIENT_IP_HEADER: 'x-test-ip' });
    const from = (visitor: string) => ({
      'x-test-ip': '192.0.2.3',
      'x-leaktrace-client-ip': visitor,
      'x-leaktrace-proxy-secret': '',
    });
    expect((await check(customersCsv(), from('203.0.113.7'))).status).toBe(200);
    expect((await check(customersCsv(), from('203.0.113.8'))).status).toBe(429);
  });
});
