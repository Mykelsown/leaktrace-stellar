import { describe, expect, it } from 'vitest';
import { NetworkError } from '../src/chain.js';
import { customersCsv, testApp, type Wallet } from './helpers.js';

const csvFile = (text: string, name = 'customers.csv') =>
  new File([text], name, { type: 'text/csv' });

interface Summary {
  draftId: string;
  datasetId?: number;
  name: string;
  rowCount: number;
  fileHash: string;
  columns: { header: string; kind: string }[];
}

async function upload(owner: Wallet, name = 'Customers 2026', csv = customersCsv()) {
  const res = await owner.upload('/api/datasets', { name, file: csvFile(csv) });
  return {
    res,
    body: (await res.json()) as Summary & { error?: { code: string; message: string } },
  };
}

describe('dataset registration', () => {
  it('profiles an upload and returns the facts to register on-chain', async () => {
    const t = testApp();
    const owner = await t.signIn();
    const { res, body } = await upload(owner);
    expect(res.status).toBe(201);
    expect(body).toMatchObject({ name: 'Customers 2026', rowCount: 60 });
    expect(body.fileHash).toMatch(/^[0-9a-f]{64}$/);
    expect(body.datasetId).toBeUndefined();
    expect(body.columns.map((c) => c.kind)).toEqual([
      'id',
      'name',
      'email',
      'phone',
      'category',
      'amount',
    ]);
  });

  it('stores the master file encrypted', async () => {
    const t = testApp();
    const owner = await t.signIn();
    await upload(owner);
    const stored = [...t.blobs.data.values()]
      .map((v) => Buffer.from(v).toString('latin1'))
      .join('');
    expect(stored).not.toContain('@example.com');
    expect(stored).not.toContain('Customer ID');
  });

  it('links the draft once the ledger shows the same dataset', async () => {
    const t = testApp();
    const owner = await t.signIn();
    const { body } = await upload(owner);
    const confirm = () =>
      owner.post(`/api/datasets/drafts/${body.draftId}/confirm`, { datasetId: 4 });

    expect((await confirm()).status).toBe(404);
    // An upload whose confirm failed is still listed, so the owner can finish it.
    const pending = (await (await owner.get('/api/datasets/mine')).json()) as Summary[];
    expect(pending.map((d) => [d.draftId, d.datasetId])).toEqual([[body.draftId, undefined]]);
    t.chain.datasets.set(4, {
      id: 4,
      owner: owner.address,
      name: body.name,
      rowCount: 60,
      fileHash: body.fileHash,
    });
    const res = await confirm();
    expect(res.status).toBe(200);
    expect(((await res.json()) as Summary).datasetId).toBe(4);
    expect((await confirm()).status).toBe(200);

    const mine = (await (await owner.get('/api/datasets/mine')).json()) as Summary[];
    expect(mine.map((d) => d.datasetId)).toEqual([4]);
    const other = await t.signIn();
    expect(await (await other.get('/api/datasets/mine')).json()).toEqual([]);
  });

  it('says plainly when the Stellar network cannot be reached', async () => {
    const t = testApp();
    const owner = await t.signIn();
    const { body } = await upload(owner);
    t.chain.getDataset = () => Promise.reject(new NetworkError('could not read dataset'));
    const res = await owner.post(`/api/datasets/drafts/${body.draftId}/confirm`, {
      datasetId: 1,
    });
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
      'network_unavailable',
    );
  });

  it('refuses to link a dataset whose on-chain record differs', async () => {
    const t = testApp();
    const owner = await t.signIn();
    const { body } = await upload(owner);
    const base = {
      id: 1,
      owner: owner.address,
      name: body.name,
      rowCount: 60,
      fileHash: body.fileHash,
    };
    const cases: [Partial<typeof base>, RegExp][] = [
      [{ owner: (await t.signIn()).address }, /different owner/],
      [{ fileHash: '00'.repeat(32) }, /different file hash/],
      [{ name: 'Other' }, /different name/],
      [{ rowCount: 59 }, /different row count/],
    ];
    for (const [change, message] of cases) {
      t.chain.datasets.set(1, { ...base, ...change });
      const res = await owner.post(`/api/datasets/drafts/${body.draftId}/confirm`, {
        datasetId: 1,
      });
      expect(res.status).toBe(409);
      expect(((await res.json()) as { error: { message: string } }).error.message).toMatch(message);
    }
  });

  it('lets only the owner confirm, and links each chain id to one draft', async () => {
    const t = testApp();
    const owner = await t.signIn();
    const first = (await upload(owner)).body;
    const second = (await upload(owner)).body;
    t.chain.datasets.set(1, {
      id: 1,
      owner: owner.address,
      name: first.name,
      rowCount: 60,
      fileHash: first.fileHash,
    });

    const intruder = await t.signIn();
    expect(
      (await intruder.post(`/api/datasets/drafts/${first.draftId}/confirm`, { datasetId: 1 }))
        .status,
    ).toBe(403);
    expect(
      (await owner.post(`/api/datasets/drafts/${first.draftId}/confirm`, { datasetId: 1 })).status,
    ).toBe(200);
    const again = await owner.post(`/api/datasets/drafts/${second.draftId}/confirm`, {
      datasetId: 1,
    });
    expect(again.status).toBe(409);
    expect(
      (await owner.post(`/api/datasets/drafts/${first.draftId}/confirm`, { datasetId: 2 })).status,
    ).toBe(409);
  });

  it('rejects bad uploads with plain messages', async () => {
    const t = testApp();
    const owner = await t.signIn();
    const code = async (fields: Record<string, string | Blob>) => {
      const res = await owner.upload('/api/datasets', fields);
      return [res.status, ((await res.json()) as { error: { code: string } }).error.code];
    };
    expect(await code({ name: 'x' })).toEqual([400, 'missing_file']);
    expect(await code({ file: csvFile(customersCsv()) })).toEqual([400, 'invalid_name']);
    expect(await code({ name: '   ', file: csvFile(customersCsv()) })).toEqual([
      400,
      'invalid_name',
    ]);
    expect(await code({ name: 'n'.repeat(65), file: csvFile(customersCsv()) })).toEqual([
      400,
      'invalid_name',
    ]);
    expect(await code({ name: 'x', file: csvFile('') })).toEqual([400, 'empty_file']);
    expect(await code({ name: 'x', file: csvFile(customersCsv(5)) })).toEqual([
      400,
      'too_few_rows',
    ]);
    expect(
      await code({ name: 'x', file: new File([new Uint8Array([0xff, 0xfe, 0x00])], 'a.csv') }),
    ).toEqual([400, 'invalid_csv']);
    const big = testApp();
    const bigOwner = await big.signIn();
    const huge = new File([new Uint8Array(big.config.maxUploadBytes + 1)], 'big.csv');
    expect((await bigOwner.upload('/api/datasets', { name: 'x', file: huge })).status).toBe(413);
  });

  it('requires a signed-in wallet and valid ids', async () => {
    const t = testApp();
    expect((await t.app.request('/api/datasets/mine')).status).toBe(401);
    const owner = await t.signIn();
    expect((await owner.post('/api/datasets/drafts/nothex/confirm', { datasetId: 1 })).status).toBe(
      400,
    );
    const { body } = await upload(owner);
    for (const datasetId of [0, -1, 1.5, 'abc', null]) {
      expect(
        (await owner.post(`/api/datasets/drafts/${body.draftId}/confirm`, { datasetId })).status,
      ).toBe(400);
    }
  });
});
