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

async function setup() {
  const t = testApp();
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
  const check = async (csv: string) => {
    const form = new FormData();
    form.append('file', new File([csv], 'found.csv'));
    return t.app.request('/api/leak-check', { method: 'POST', body: form });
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

    // Stores nothing.
    expect([...t.blobs.data.keys()]).toEqual(before);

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
