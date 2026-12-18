import { Keypair } from '@stellar/stellar-sdk';
import {
  commitment,
  fileHash,
  fromHex,
  identifyingKeys,
  parseCsv,
  profileDataset,
  toHex,
} from '@leaktrace/core';
import { describe, expect, it } from 'vitest';
import { EncryptedStore } from '../src/data/encrypted-store.js';
import type { LicenseRecord } from '../src/data/repo.js';
import {
  customersCsv,
  issueLicense,
  registerDataset,
  testApp,
  type LicenseDraft,
} from './helpers.js';

const partnerAddress = () => Keypair.random().publicKey();

async function draftFor(t: ReturnType<typeof testApp>, draftId: string) {
  const store = new EncryptedStore(t.blobs, t.config.dataKey);
  const record = (await store.getJson<LicenseRecord>(`licenses/drafts/${draftId}.json`))!;
  const copy = new TextDecoder().decode(await store.getBytes(`copies/${draftId}.csv`));
  return { record, copy };
}

describe('license issuing', () => {
  it('builds a partner copy with hidden canaries and returns only what goes on-chain', async () => {
    const t = testApp();
    const owner = await t.signIn();
    const datasetId = await registerDataset(t, owner);
    const partner = partnerAddress();
    const res = await owner.post(`/api/datasets/${datasetId}/licenses`, {
      partner,
      label: ' Courier Co ',
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as LicenseDraft;
    expect(Object.keys(body).sort()).toEqual(
      [
        'canaryCount',
        'commitment',
        'copyHash',
        'createdAt',
        'datasetId',
        'draftId',
        'label',
        'partner',
      ].sort(),
    );
    expect(body).toMatchObject({ datasetId, partner, label: 'Courier Co', canaryCount: 5 });

    const { record, copy } = await draftFor(t, body.draftId);
    // The copy hash on-chain is the hash of exactly the bytes the partner will download.
    expect(toHex(fileHash(new TextEncoder().encode(copy)))).toBe(body.copyHash);
    // The commitment opens with the stored salt and digests.
    expect(toHex(commitment(fromHex(record.salt), record.digests.map(fromHex)))).toBe(
      body.commitment,
    );

    // The copy is the master file plus the canaries at the recorded positions.
    const master = parseCsv(customersCsv());
    const rows = parseCsv(copy);
    expect(rows[0]).toEqual(master[0]);
    expect(rows.length - 1).toBe(60 + 5);
    record.positions.forEach((pos, i) => expect(rows[pos + 1]).toEqual(record.canaries[i]));
    const masterLines = new Set(master.slice(1).map((r) => r.join(',')));
    expect(rows.slice(1).filter((r) => !masterLines.has(r.join(',')))).toHaveLength(5);
  });

  it('never reuses a canary row or identifying value across licenses', async () => {
    const t = testApp();
    const owner = await t.signIn();
    const datasetId = await registerDataset(t, owner);
    const profile = profileDataset(parseCsv(customersCsv()));
    const seen = new Set<string>();
    for (let i = 0; i < 4; i++) {
      const draft = (await (
        await owner.post(`/api/datasets/${datasetId}/licenses`, {
          partner: partnerAddress(),
          label: `P${i}`,
        })
      ).json()) as LicenseDraft;
      const { record } = await draftFor(t, draft.draftId);
      for (const row of record.canaries) {
        for (const key of identifyingKeys(profile, row)) {
          expect(seen.has(key)).toBe(false);
          seen.add(key);
        }
      }
    }
    expect(seen.size).toBeGreaterThanOrEqual(4 * 5);
  });

  it('confirms only a license whose on-chain record matches the draft', async () => {
    const t = testApp();
    const owner = await t.signIn();
    const datasetId = await registerDataset(t, owner);
    const partner = partnerAddress();
    const draft = (await (
      await owner.post(`/api/datasets/${datasetId}/licenses`, { partner, label: 'Courier Co' })
    ).json()) as LicenseDraft;
    const confirm = (licenseId = 7) =>
      owner.post(`/api/licenses/drafts/${draft.draftId}/confirm`, { licenseId });

    expect((await confirm()).status).toBe(404);
    const good = {
      id: 7,
      datasetId,
      partner,
      label: 'Courier Co',
      commitment: draft.commitment,
      copyHash: draft.copyHash,
      canaryCount: 5,
      status: 'Active' as const,
    };
    const cases: [Partial<typeof good>, RegExp][] = [
      [{ datasetId: 2 }, /different dataset/],
      [{ partner: partnerAddress() }, /different partner/],
      [{ label: 'Other' }, /different label/],
      [{ commitment: '00'.repeat(32) }, /different commitment/],
      [{ copyHash: '00'.repeat(32) }, /different copy hash/],
      [{ canaryCount: 4 }, /different canary count/],
    ];
    for (const [change, message] of cases) {
      t.chain.licenses.set(7, { ...good, ...change });
      const res = await confirm();
      expect(res.status).toBe(409);
      expect(((await res.json()) as { error: { message: string } }).error.message).toMatch(message);
    }

    t.chain.licenses.set(7, good);
    const ok = await confirm();
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as LicenseDraft).licenseId).toBe(7);
    expect((await confirm()).status).toBe(200);
    expect((await confirm(8)).status).toBe(409);

    const intruder = await t.signIn();
    expect(
      (await intruder.post(`/api/licenses/drafts/${draft.draftId}/confirm`, { licenseId: 7 }))
        .status,
    ).toBe(403);
  });

  it('lists the dataset licenses with live status from the ledger', async () => {
    const t = testApp();
    const owner = await t.signIn();
    const datasetId = await registerDataset(t, owner);
    const a = partnerAddress();
    await issueLicense(t, owner, datasetId, a, 1, 'Courier Co');
    t.tick(10);
    await owner.post(`/api/datasets/${datasetId}/licenses`, {
      partner: partnerAddress(),
      label: 'Pending',
    });
    t.chain.licenses.set(1, {
      ...t.chain.licenses.get(1)!,
      status: 'Revoked',
      claimedAt: 1_766_000_500,
    });

    const list = (await (
      await owner.get(`/api/datasets/${datasetId}/licenses`)
    ).json()) as (LicenseDraft & {
      status?: string;
      claimedAt?: number;
    })[];
    expect(list.map((l) => [l.label, l.licenseId, l.status, l.claimedAt])).toEqual([
      ['Courier Co', 1, 'Revoked', 1_766_000_500],
      ['Pending', undefined, undefined, undefined],
    ]);
    const other = await t.signIn();
    expect((await other.get(`/api/datasets/${datasetId}/licenses`)).status).toBe(403);
  });

  it('enforces the license rules before generating anything', async () => {
    const t = testApp();
    const owner = await t.signIn();
    const datasetId = await registerDataset(t, owner);
    const partner = partnerAddress();
    await issueLicense(t, owner, datasetId, partner, 1);
    const attempt = async (who: typeof owner, body: unknown, id: number | string = datasetId) => {
      const res = await who.post(`/api/datasets/${id}/licenses`, body);
      return [res.status, ((await res.json()) as { error: { code: string } }).error.code];
    };
    expect(await attempt(owner, { partner, label: 'Again' })).toEqual([
      409,
      'partner_already_licensed',
    ]);
    expect(await attempt(owner, { partner: owner.address, label: 'Me' })).toEqual([
      400,
      'self_license',
    ]);
    expect(await attempt(owner, { partner: 'GBAD', label: 'x' })).toEqual([400, 'invalid_partner']);
    expect(await attempt(owner, { partner: partnerAddress(), label: ' ' })).toEqual([
      400,
      'invalid_label',
    ]);
    expect(await attempt(owner, { partner: partnerAddress(), label: 'x'.repeat(49) })).toEqual([
      400,
      'invalid_label',
    ]);
    expect(await attempt(owner, { partner: partnerAddress() })).toEqual([400, 'invalid_label']);
    expect(await attempt(owner, { partner: partnerAddress(), label: 'x' }, 99)).toEqual([
      404,
      'dataset_not_found',
    ]);
    expect(await attempt(owner, { partner: partnerAddress(), label: 'x' }, 'abc')).toEqual([
      400,
      'invalid_id',
    ]);
    const other = await t.signIn();
    expect(await attempt(other, { partner: partnerAddress(), label: 'x' })).toEqual([
      403,
      'not_owner',
    ]);
  });

  it('keeps sign-in scoped to its own routes', async () => {
    const t = testApp();
    expect((await t.app.request('/api/datasets/1/licenses')).status).toBe(401);
    expect((await t.app.request('/api/licenses/drafts/x/confirm', { method: 'POST' })).status).toBe(
      401,
    );
    expect((await t.app.request('/api/health')).status).toBe(200);
    expect((await t.app.request('/api/nope')).status).toBe(404);
  });
});
