import { nativeToScVal, rpc, scValToNative, type xdr } from '@leaktrace/contract-client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { recordReader } from '../src/lib/records';

const OWNER = 'GCVVAJSONU3WSYXVHJKXLB3MDAF2N5F6O2KIIBP77BLS6AAKDNEUOIBX';

/** Serves the contract's storage from a map of keys, written like `Dataset 1`. */
function serve(stored: Record<string, unknown>) {
  return vi
    .spyOn(rpc.Server.prototype, 'getLedgerEntries')
    .mockImplementation(async (...keys: xdr.LedgerKey[]) => {
      const entries = keys.flatMap((ledgerKey) => {
        if (ledgerKey.type !== 'contractData') return [];
        const { key } = ledgerKey.contractData;
        const label = (scValToNative(key) as unknown[]).join(' ');
        if (!(label in stored)) return [];
        const data = { key, val: nativeToScVal(stored[label]) };
        return [{ val: { type: 'contractData', contractData: data } }];
      });
      return { entries, latestLedger: 1 } as unknown as rpc.Api.GetLedgerEntriesResponse;
    });
}
afterEach(() => vi.restoreAllMocks());

describe('recordReader', () => {
  it('reads records asked for together in one request, and keeps them', async () => {
    const request = serve({
      Counts: { datasets: 2, licenses: 1, reports: 0 },
      'Dataset 1': { id: 1, name: 'Members', owner: OWNER, created_at: 1_798_000_000n },
      'License 1': { id: 1, dataset_id: 1, label: 'Mail House' },
    });
    const read = recordReader();
    const [counts, dataset, license] = await Promise.all([
      read.counts(),
      read.dataset(1),
      read.license(1),
    ]);
    expect(Number(counts.datasets)).toBe(2);
    expect(dataset).toMatchObject({ name: 'Members', owner: OWNER, created_at: 1_798_000_000n });
    expect(license).toMatchObject({ label: 'Mail House' });
    expect(request).toHaveBeenCalledTimes(1);
    expect(await read.dataset(1)).toBe(dataset);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('asks again for a record that was missing, and for the counts every time', async () => {
    const stored: Record<string, unknown> = {};
    serve(stored);
    const read = recordReader();
    expect(await read.dataset(1)).toBe(undefined);
    expect(await read.counts()).toEqual({ datasets: 0, licenses: 0, reports: 0 });
    stored['Dataset 1'] = { id: 1, name: 'Members' };
    stored['Counts'] = { datasets: 1, licenses: 0, reports: 0 };
    expect((await read.dataset(1))?.name).toBe('Members');
    expect(Number((await read.counts()).datasets)).toBe(1);
  });

  it('asks again after a failed request', async () => {
    const request = serve({ 'Report 1': { id: 1, license_id: 2 } });
    request.mockRejectedValueOnce(new Error('busy'));
    const read = recordReader();
    await expect(read.report(1)).rejects.toThrow('busy');
    expect(Number((await read.report(1))?.license_id)).toBe(2);
  });

  it('splits what is more than one request can take', async () => {
    const request = serve({ 'Dataset 250': { id: 250, name: 'Last' } });
    const read = recordReader();
    const all = await Promise.all(Array.from({ length: 250 }, (_, i) => read.dataset(i + 1)));
    expect(all[249]?.name).toBe('Last');
    expect(request.mock.calls.map((keys) => keys.length)).toEqual([200, 50]);
  });
});
