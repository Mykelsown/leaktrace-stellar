import { Keypair } from '@stellar/stellar-sdk';
import { fileHash, toHex } from '@leaktrace/core';
import { describe, expect, it } from 'vitest';
import { EncryptedStore } from '../src/data/encrypted-store.js';
import type { LicenseRecord } from '../src/data/repo.js';
import { copyFilename } from '../src/services/copies.js';
import { issueLicense, registerDataset, testApp } from './helpers.js';

async function setup() {
  const t = testApp();
  const owner = await t.signIn();
  const partnerKey = Keypair.random();
  const partner = await t.signIn(partnerKey);
  const datasetId = await registerDataset(t, owner);
  const draft = await issueLicense(t, owner, datasetId, partner.address, 3, 'Courier Co');
  /** What claim_copy does on the ledger. */
  const claim = () => t.chain.licenses.set(3, { ...t.chain.licenses.get(3)!, claimedAt: t.now() });
  return { t, owner, partner, datasetId, draft, claim };
}

const errorCode = async (res: Response) =>
  ((await res.json()) as { error: { code: string } }).error.code;

describe('partner copies', () => {
  it('lists the licenses issued to the signed-in wallet only', async () => {
    const { t, owner, partner, draft } = await setup();
    const list = (await (await partner.get('/api/partner/licenses')).json()) as Record<
      string,
      unknown
    >[];
    expect(list).toEqual([
      {
        licenseId: 3,
        datasetId: 1,
        datasetName: 'Customers 2026',
        label: 'Courier Co',
        owner: owner.address,
        copyHash: draft.copyHash,
        canaryCount: 5,
        status: 'Active',
        downloads: 0,
      },
    ]);
    expect(await (await owner.get('/api/partner/licenses')).json()).toEqual([]);
    const stranger = await t.signIn();
    expect(await errorCode(await stranger.get('/api/partner/licenses/3'))).toBe('not_partner');
  });

  it('never shows the partner the salt or the canaries', async () => {
    const { t, partner, draft, claim } = await setup();
    claim();
    const store = new EncryptedStore(t.blobs, t.config.dataKey);
    const record = (await store.getJson<LicenseRecord>(`licenses/drafts/${draft.draftId}.json`))!;
    const bodies = [
      await (await partner.get('/api/partner/licenses')).text(),
      await (await partner.get('/api/partner/licenses/3')).text(),
    ];
    for (const body of bodies) {
      expect(body).not.toContain(record.salt);
      for (const digest of record.digests) expect(body).not.toContain(digest);
      expect(body).not.toMatch(/"(salt|digests|canaries|canonical)"/);
    }
  });

  it('serves the copy only after the claim, with the claimed hash', async () => {
    const { partner, draft, claim } = await setup();
    const before = await partner.get('/api/partner/licenses/3/copy');
    expect(before.status).toBe(409);
    expect(await errorCode(before)).toBe('not_claimed');

    claim();
    const res = await partner.get('/api/partner/licenses/3/copy');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('text/csv; charset=utf-8');
    expect(res.headers.get('Content-Disposition')).toBe(
      'attachment; filename="customers-2026-license-3.csv"',
    );
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(toHex(fileHash(bytes))).toBe(draft.copyHash);
  });

  it('serves the same stored copy on every download', async () => {
    const { t, partner, draft, claim } = await setup();
    claim();
    const hashes: string[] = [];
    for (let i = 0; i < 3; i++) {
      const res = await partner.get('/api/partner/licenses/3/copy');
      expect(res.status).toBe(200);
      hashes.push(toHex(fileHash(new Uint8Array(await res.arrayBuffer()))));
    }
    expect(hashes).toEqual([draft.copyHash, draft.copyHash, draft.copyHash]);
    const view = (await (await partner.get('/api/partner/licenses/3')).json()) as {
      downloads: number;
      lastDownloadedAt?: number;
    };
    expect(view.downloads).toBe(3);
    expect(view.lastDownloadedAt).toBe(t.now());
  });

  it('serves and logs simultaneous downloads', async () => {
    const { owner, partner, claim } = await setup();
    claim();
    const results = await Promise.all(
      Array.from({ length: 8 }, () => partner.get('/api/partner/licenses/3/copy')),
    );
    expect(results.map((r) => r.status)).toEqual(Array(8).fill(200));
    const log = (await (await owner.get('/api/owner/licenses/3/downloads')).json()) as unknown[];
    expect(log).toHaveLength(8);
  });

  it('shows the owner who downloaded the copy and when', async () => {
    const { t, owner, partner, datasetId, claim } = await setup();
    claim();
    expect(await (await owner.get('/api/owner/licenses/3/downloads')).json()).toEqual([]);
    await partner.get('/api/partner/licenses/3/copy');
    expect(await (await owner.get('/api/owner/licenses/3/downloads')).json()).toEqual([
      { at: t.now(), wallet: partner.address },
    ]);
    const list = (await (await owner.get(`/api/datasets/${datasetId}/licenses`)).json()) as {
      downloads?: number;
    }[];
    expect(list[0]!.downloads).toBe(1);
    // Only the owner sees the log.
    const res = await partner.get('/api/owner/licenses/3/downloads');
    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe('not_owner');
    expect((await owner.get('/api/owner/licenses/99/downloads')).status).toBe(404);
    expect((await t.app.request('/api/owner/licenses/3/downloads')).status).toBe(401);
  });

  it('stops serving the copy once the license is revoked', async () => {
    const { t, partner, claim } = await setup();
    claim();
    expect((await partner.get('/api/partner/licenses/3/copy')).status).toBe(200);
    t.chain.licenses.set(3, { ...t.chain.licenses.get(3)!, status: 'Revoked' });
    const res = await partner.get('/api/partner/licenses/3/copy');
    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe('license_revoked');
  });

  it('refuses revoked licenses and other wallets', async () => {
    const { t, owner, partner, claim } = await setup();
    claim();
    expect((await owner.get('/api/partner/licenses/3/copy')).status).toBe(403);
    t.chain.licenses.set(3, { ...t.chain.licenses.get(3)!, status: 'Revoked' });
    const res = await partner.get('/api/partner/licenses/3/copy');
    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe('license_revoked');
    expect((await partner.get('/api/partner/licenses/99/copy')).status).toBe(404);
    expect((await partner.get('/api/partner/licenses/abc/copy')).status).toBe(400);
    expect((await t.app.request('/api/partner/licenses')).status).toBe(401);
  });

  it('never serves a stored copy that no longer matches its on-chain hash', async () => {
    const { t, partner, draft, claim } = await setup();
    claim();
    const store = new EncryptedStore(t.blobs, t.config.dataKey);
    await store.setBytes(`copies/${draft.draftId}.csv`, new TextEncoder().encode('tampered'));
    const res = await partner.get('/api/partner/licenses/3/copy');
    expect(res.status).toBe(500);
    expect(await errorCode(res)).toBe('internal');
    // A refused attempt is not logged as a download.
    expect(await t.blobs.list('downloads/3/')).toEqual([]);
  });
});

describe('copyFilename', () => {
  it('keeps names safe for a download header', () => {
    expect(copyFilename('Customers 2026', 4)).toBe('customers-2026-license-4.csv');
    expect(copyFilename('Clients "VIP"; rm -rf /', 1)).toBe('clients-vip-rm--rf-license-1.csv');
    expect(copyFilename('Café Lagos', 2)).toBe('cafe-lagos-license-2.csv');
    expect(copyFilename('***', 5)).toBe('dataset-license-5.csv');
  });
});
