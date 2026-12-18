/** A write that fails halfway must never leave a record stuck: a retry finishes the job. */
import { Keypair } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import {
  customersCsv,
  failNextWrite,
  issueLicense,
  registerDataset,
  testApp,
  type LicenseDraft,
} from './helpers.js';

describe('recovery from partial writes', () => {
  it('confirms a dataset on retry after the save failed', async () => {
    const t = testApp();
    const owner = await t.signIn();
    const draft = (await (
      await owner.upload('/api/datasets', {
        name: 'Customers',
        file: new File([customersCsv()], 'c.csv'),
      })
    ).json()) as { draftId: string; fileHash: string; rowCount: number };
    t.chain.datasets.set(1, {
      id: 1,
      owner: owner.address,
      name: 'Customers',
      rowCount: draft.rowCount,
      fileHash: draft.fileHash,
    });

    failNextWrite(t.blobs, /^datasets\/drafts\//);
    const confirm = () =>
      owner.post(`/api/datasets/drafts/${draft.draftId}/confirm`, { datasetId: 1 });
    expect((await confirm()).status).toBe(500);
    const retry = await confirm();
    expect(retry.status).toBe(200);
    expect(((await retry.json()) as { datasetId: number }).datasetId).toBe(1);
  });

  it('confirms a license and lists it for the partner on retry', async () => {
    const t = testApp();
    const owner = await t.signIn();
    const partnerKey = Keypair.random();
    const datasetId = await registerDataset(t, owner);
    const draft = (await (
      await owner.post(`/api/datasets/${datasetId}/licenses`, {
        partner: partnerKey.publicKey(),
        label: 'Courier Co',
      })
    ).json()) as LicenseDraft;
    t.chain.licenses.set(5, {
      id: 5,
      datasetId,
      partner: partnerKey.publicKey(),
      label: 'Courier Co',
      commitment: draft.commitment,
      copyHash: draft.copyHash,
      canaryCount: 5,
      status: 'Active',
    });
    const confirm = () =>
      owner.post(`/api/licenses/drafts/${draft.draftId}/confirm`, { licenseId: 5 });
    const partner = await t.signIn(partnerKey);

    failNextWrite(t.blobs, /^licenses\/drafts\//);
    expect((await confirm()).status).toBe(500);
    failNextWrite(t.blobs, /^licenses\/by-partner\//);
    expect((await confirm()).status).toBe(500);
    expect(await (await partner.get('/api/partner/licenses')).json()).toEqual([]);

    expect((await confirm()).status).toBe(200);
    const list = (await (await partner.get('/api/partner/licenses')).json()) as {
      licenseId: number;
    }[];
    expect(list.map((l) => l.licenseId)).toEqual([5]);
  });

  it('keeps the one download when serving fails before handing it over', async () => {
    const t = testApp();
    const owner = await t.signIn();
    const partnerKey = Keypair.random();
    const datasetId = await registerDataset(t, owner);
    await issueLicense(t, owner, datasetId, partnerKey.publicKey(), 3);
    t.chain.licenses.set(3, { ...t.chain.licenses.get(3)!, claimedAt: t.now() });
    const partner = await t.signIn(partnerKey);

    const original = t.blobs.get.bind(t.blobs);
    let fail = true;
    t.blobs.get = async (key) => {
      if (fail && key.startsWith('datasets/chain/')) {
        fail = false;
        throw new Error('simulated read failure');
      }
      return original(key);
    };
    expect((await partner.get('/api/partner/licenses/3/copy')).status).toBe(500);
    expect((await partner.get('/api/partner/licenses/3/copy')).status).toBe(200);
  });
});
