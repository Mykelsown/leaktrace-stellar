import { Keypair } from '@stellar/stellar-sdk';
import {
  commitment,
  fileHash,
  fromHex,
  parseCsv,
  toHex,
  verifyReport,
  writeCsv,
} from '@leaktrace/core';
import { describe, expect, it } from 'vitest';
import { EncryptedStore } from '../src/data/encrypted-store.js';
import type { LicenseRecord } from '../src/data/repo.js';
import type { ReportPrep, ReportSchema } from '../src/services/reports.js';
import {
  customersCsv,
  issueLicense,
  registerDataset,
  testApp,
  type LicenseDraft,
} from './helpers.js';

async function setup() {
  const t = testApp();
  const owner = await t.signIn();
  const partnerKey = Keypair.random();
  const datasetId = await registerDataset(t, owner);
  const drafts: LicenseDraft[] = [
    await issueLicense(t, owner, datasetId, partnerKey.publicKey(), 10, 'Courier Co'),
    await issueLicense(t, owner, datasetId, Keypair.random().publicKey(), 11, 'Credit Bureau'),
  ];
  // Both partners have signed for their copies, as every report needs.
  for (const id of [10, 11]) t.chain.licenses.get(id)!.claimedAt = 1_766_000_000;
  const store = new EncryptedStore(t.blobs, t.config.dataKey);
  const copyOf = async (i: number) =>
    new TextDecoder().decode(await store.getBytes(`copies/${drafts[i]!.draftId}.csv`));
  const recordOf = async (i: number) =>
    (await store.getJson<LicenseRecord>(`licenses/drafts/${drafts[i]!.draftId}.json`))!;
  const prep = (
    who: typeof owner,
    licenseId: number,
    csv: string,
    fields: Record<string, string> = {},
  ) =>
    who.upload(`/api/licenses/${licenseId}/report-prep`, {
      file: new File([csv], 'leak.csv'),
      ...fields,
    });
  return { t, owner, partnerKey, drafts, copyOf, recordOf, prep };
}

/** The leak: every second data row of the copy, without the header, always with one canary. */
function leakFrom(copy: string, keep: string[]): string {
  const [, ...body] = parseCsv(copy);
  const kept = keep.join('\u0000');
  return writeCsv(body.filter((row, i) => i % 2 === 0 || row.join('\u0000') === kept));
}

const errorCode = async (res: Response) =>
  ((await res.json()) as { error: { code: string } }).error.code;

describe('the public schema of a reported license', () => {
  const schema = (t: ReturnType<typeof testApp>, id: number | string) =>
    t.app.request(`/api/reported-licenses/${id}/schema`);

  it('lets anyone check the report from the leaked file and the reveal', async () => {
    const { t, copyOf, recordOf } = await setup();
    t.chain.licenseReports.set(10, 4);
    const res = await schema(t, 10);
    expect(res.status).toBe(200);
    const { columns } = (await res.json()) as ReportSchema;
    const record = await recordOf(0);
    const reveal = { salt: fromHex(record.salt), digests: record.digests.map(fromHex) };
    expect(verifyReport({ file: await copyOf(0), columns, ...reveal }).found).toEqual([
      0, 1, 2, 3, 4,
    ]);
    expect(verifyReport({ file: await copyOf(1), columns, ...reveal }).found).toEqual([]);
  });

  it('holds column names, kinds and date reading only', async () => {
    const { t } = await setup();
    t.chain.licenseReports.set(10, 4);
    const body = (await (await schema(t, 10)).json()) as ReportSchema;
    expect(Object.keys(body).sort()).toEqual(['columns', 'licenseId']);
    expect(body.columns.map((c) => c.header)).toEqual(parseCsv(customersCsv())[0]);
    for (const c of body.columns)
      for (const key of Object.keys(c)) expect(['header', 'kind', 'options']).toContain(key);
  });

  it('is not given for a license without a report', async () => {
    const { t } = await setup();
    t.chain.licenseReports.set(10, 4);
    expect(await errorCode(await schema(t, 11))).toBe('no_report');
    expect(await errorCode(await schema(t, 99))).toBe('unknown_license');
    expect((await schema(t, 'x')).status).toBe(400);
  });
});

describe('report preparation', () => {
  it('returns file_report arguments that reopen the on-chain commitment', async () => {
    const { t, owner, copyOf, recordOf, prep } = await setup();
    const record = await recordOf(0);
    const leaked = leakFrom(await copyOf(0), record.canaries[0]!);
    const res = await prep(owner, 10, leaked, {
      source: ' https://paste.example/abc ',
      note: 'Found on a paste site',
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as ReportPrep;

    // What the contract checks (rule 6): the revealed salt and digests rebuild the commitment.
    const onChain = t.chain.licenses.get(10)!;
    expect(toHex(commitment(fromHex(body.salt), body.digests.map(fromHex)))).toBe(
      onChain.commitment,
    );
    expect(body.digests).toHaveLength(onChain.canaryCount);

    // Each matched index is a canary that really is in the file.
    const lines = new Set(parseCsv(leaked).map((r) => r.join('\u0000')));
    const present = record.canaries.map((c, i) => [i, lines.has(c.join('\u0000'))] as const);
    expect(body.matchedIndices).toEqual(present.filter(([, p]) => p).map(([i]) => i));
    expect(body.matched).toBe(body.matchedIndices.length);
    expect(body).toMatchObject({
      licenseId: 10,
      datasetId: 1,
      label: 'Courier Co',
      total: 5,
      revoked: false,
      evidenceHash: toHex(fileHash(new TextEncoder().encode(leaked))),
      source: 'https://paste.example/abc',
      note: 'Found on a paste site',
    });
    expect(body.mode).toBe('report');
    expect(body.existingReportId).toBeUndefined();
    expect(body.alreadyRecorded).toBe(false);
    expect(body.confidenceBps).toBeGreaterThan(0);
    expect(body.confidenceBps).toBeLessThanOrEqual(10_000);

    // Canary rows themselves never leave the service.
    const text = JSON.stringify(body);
    for (const canary of record.canaries) expect(text).not.toContain(canary[1]!);
  });

  it('prepares a sighting when the license already has a report', async () => {
    const { t, owner, copyOf, prep } = await setup();
    t.chain.licenseReports.set(10, 4);
    t.chain.reports.set(`10:${'ab'.repeat(32)}`, 4);
    // A re-saved copy of the leak: a different file, so a different hash.
    const resaved = (await copyOf(0)) + '\n';
    const res = await prep(owner, 10, resaved, { source: 'https://mirror.example/leak' });
    expect(res.status).toBe(200);
    const body = (await res.json()) as ReportPrep;
    expect(body).toMatchObject({
      mode: 'sighting',
      existingReportId: 4,
      alreadyRecorded: false,
      evidenceHash: toHex(fileHash(new TextEncoder().encode(resaved))),
      source: 'https://mirror.example/leak',
    });
    // The sighting is checked like a report: the canaries must really be in the file.
    expect(body.matched).toBeGreaterThan(0);
  });

  it('flags a file already on the license report', async () => {
    const { t, owner, copyOf, prep } = await setup();
    const leaked = await copyOf(0);
    t.chain.licenseReports.set(10, 4);
    t.chain.reports.set(`10:${toHex(fileHash(new TextEncoder().encode(leaked)))}`, 4);
    const body = (await (await prep(owner, 10, leaked)).json()) as ReportPrep;
    expect(body).toMatchObject({ mode: 'sighting', existingReportId: 4, alreadyRecorded: true });
  });

  it('does not offer a sighting for a file without the license canaries', async () => {
    const { t, owner, copyOf, prep } = await setup();
    t.chain.licenseReports.set(10, 4);
    // Another license's copy holds other canaries.
    const res = await prep(owner, 10, await copyOf(1));
    expect(res.status).toBe(422);
  });

  it('still prepares reports on revoked licenses', async () => {
    const { t, owner, copyOf, prep } = await setup();
    t.chain.licenses.set(10, { ...t.chain.licenses.get(10)!, status: 'Revoked' });
    const res = await prep(owner, 10, await copyOf(0));
    expect(res.status).toBe(200);
    expect(((await res.json()) as ReportPrep).revoked).toBe(true);
  });

  it('refuses, in plain words, when the partner never claimed the copy', async () => {
    const { t, owner, copyOf, prep } = await setup();
    const unclaimed = { ...t.chain.licenses.get(10)! };
    delete unclaimed.claimedAt;
    t.chain.licenses.set(10, unclaimed);
    const res = await prep(owner, 10, await copyOf(0));
    expect(res.status).toBe(409);
    const text = await res.text();
    expect(text).toContain('not_claimed');
    expect(text).toContain('Courier Co has not claimed this copy yet');
    expect(text).not.toContain('salt');

    t.chain.licenses.set(10, { ...unclaimed, status: 'Revoked' });
    const revoked = await (await prep(owner, 10, await copyOf(0))).text();
    expect(revoked).toContain('never claimed this copy before the license was revoked');
  });

  it("refuses a file that holds none of the license's canaries", async () => {
    const { owner, copyOf, prep } = await setup();
    const res = await prep(owner, 10, await copyOf(1));
    expect(res.status).toBe(422);
    expect(await errorCode(res)).toBe('no_canaries_found');
    expect(await errorCode(await prep(owner, 10, customersCsv()))).toBe('no_canaries_found');
  });

  it('is for the dataset owner only, with valid input', async () => {
    const { t, owner, partnerKey, copyOf, prep } = await setup();
    const leaked = await copyOf(0);
    const partner = await t.signIn(partnerKey);
    expect(await errorCode(await prep(partner, 10, leaked))).toBe('not_owner');
    expect((await prep(owner, 99, leaked)).status).toBe(404);
    expect(await errorCode(await prep(owner, 10, leaked, { source: 's'.repeat(201) }))).toBe(
      'invalid_source',
    );
    expect(await errorCode(await prep(owner, 10, leaked, { note: 'n'.repeat(281) }))).toBe(
      'invalid_note',
    );
    const bad = await owner.upload('/api/licenses/10/report-prep', {
      file: new File([new Uint8Array([0xff])], 'x'),
    });
    expect(await errorCode(bad)).toBe('invalid_csv');
    expect((await t.app.request('/api/licenses/10/report-prep', { method: 'POST' })).status).toBe(
      401,
    );
  });
});
