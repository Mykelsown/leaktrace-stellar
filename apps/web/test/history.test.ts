import { nativeToScVal, xdr } from '@leaktrace/contract-client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { config } from '../src/config';
import type { ActivityItem } from '../src/lib/events';
import { callToEvent, pastActivity, withPast } from '../src/lib/history';

const OWNER = 'GCVVAJSONU3WSYXVHJKXLB3MDAF2N5F6O2KIIBP77BLS6AAKDNEUOIBX';
const PARTNER = 'GCTBHTEFKLKXXIIVZ5DGJAILS6MVMIOUSYTRZI373ND6WFB5JED6HIBZ';
const OTHER_CONTRACT = 'CBYXSXSBHFP7PG7Z2LLBC525BHCXYWIFVTAPKRU3SPTQFQZSB3TY7A3I';
const seconds = (iso: string) => BigInt(Date.parse(iso) / 1000);

const address = (a: string) => nativeToScVal(a, { type: 'address' });
const u32 = (n: number) => nativeToScVal(n, { type: 'u32' });
const text = (s: string) => nativeToScVal(s, { type: 'string' });
const bytes = xdr.ScVal.scvBytes(Buffer.alloc(32, 7));

/** An operation as Horizon lists it. `at` also makes its id, so later ones sort first. */
function call(at: string, name: string, args: xdr.ScVal[], contract = config.contractId) {
  const id = String(seconds(at) * 1000n + 1n);
  return {
    id,
    paging_token: id,
    type: 'invoke_host_function',
    created_at: at,
    transaction_hash: `tx-${at}`,
    parameters: [address(contract), xdr.ScVal.scvSymbol(name), ...args].map((v) => ({
      value: v.toXDR('base64'),
    })),
  };
}

const REGISTERED = '2026-09-01T10:00:00Z';
const records = {
  datasets: [
    { id: 1, name: 'Members', owner: OWNER, created_at: seconds(REGISTERED) },
    { id: 2, name: 'Orders', owner: OWNER, created_at: seconds('2026-10-01T10:00:00Z') },
  ],
  licenses: [{ id: 4, label: 'Mail House', partner: PARTNER, dataset_id: 2 }],
  reports: [{ id: 3, license_id: 4 }],
};
const reads = {
  counts: async () => ({ datasets: 2, licenses: 1, reports: 1 }),
  dataset: async (id: number) => records.datasets[id - 1],
  license: async () => records.licenses[0],
  report: async () => records.reports[0],
};

/** Serves each account's operations in pages, as Horizon does. */
function serve(byAccount: Record<string, ReturnType<typeof call>[]>) {
  const fetched = vi.fn(async (input: string) => {
    const url = new URL(input);
    const operations = byAccount[url.pathname.split('/')[2]!];
    if (!operations) return new Response('{}', { status: 404 });
    const cursor = url.searchParams.get('cursor');
    const from = cursor ? operations.findIndex((o) => o.paging_token === cursor) + 1 : 0;
    const page = operations.slice(from, from + Number(url.searchParams.get('limit')));
    return Response.json({ _embedded: { records: page } });
  });
  vi.stubGlobal('fetch', fetched);
  return fetched;
}
afterEach(() => vi.unstubAllGlobals());

describe('callToEvent', () => {
  it('reads every kind of write as the event it emitted', () => {
    const at = '2026-10-01T10:00:00Z';
    const event = (name: string, args: xdr.ScVal[]) => {
      const item = callToEvent(call(at, name, args), records)!;
      expect(item).toMatchObject({ at, txHash: `tx-${at}` });
      return [item.kind, item.fields];
    };
    expect(event('register_dataset', [address(OWNER), text('Members'), u32(40), bytes])).toEqual([
      'dataset_registered',
      { dataset_id: 2, owner: OWNER },
    ]);
    expect(
      event('issue_license', [
        ...[address(OWNER), u32(2), address(PARTNER), text('Mail House')],
        ...[bytes, bytes, u32(5)],
      ]),
    ).toEqual(['license_issued', { license_id: 4, dataset_id: 2, partner: PARTNER }]);
    expect(event('claim_copy', [address(PARTNER), u32(4), bytes])).toEqual([
      'copy_claimed',
      { license_id: 4, partner: PARTNER },
    ]);
    expect(event('file_report', [address(OWNER), u32(4), bytes])).toEqual([
      'report_filed',
      { report_id: 3, license_id: 4 },
    ]);
    expect(event('add_sighting', [address(OWNER), u32(3), bytes, text('')])).toEqual([
      'sighting_added',
      { report_id: 3 },
    ]);
    expect(event('respond', [address(PARTNER), u32(3), text('Hello')])).toEqual([
      'response_posted',
      { report_id: 3, partner: PARTNER },
    ]);
    expect(event('revoke_license', [address(OWNER), u32(4)])).toEqual([
      'license_revoked',
      { license_id: 4 },
    ]);
  });

  it('skips everything that is not a write to this contract', () => {
    const revoke = [address(OWNER), u32(4)];
    const at = '2026-10-02T10:00:00Z';
    expect(callToEvent(call(at, 'revoke_license', revoke, OTHER_CONTRACT), records)).toBe(
      undefined,
    );
    expect(callToEvent(call(at, 'get_license', [u32(4)]), records)).toBe(undefined);
    const payment = { ...call(at, 'x', []), type: 'payment', parameters: null };
    expect(callToEvent(payment, records)).toBe(undefined);
  });
});

describe('pastActivity', () => {
  it('lists the writes of every owner and partner, newest first', async () => {
    serve({
      [OWNER]: [
        call('2026-12-01T10:00:00Z', 'revoke_license', [address(OWNER), u32(4)]),
        call(REGISTERED, 'register_dataset', [address(OWNER), text('Members'), u32(40), bytes]),
      ],
      [PARTNER]: [call('2026-10-03T10:00:00Z', 'claim_copy', [address(PARTNER), u32(4), bytes])],
    });
    const items = await pastActivity(reads);
    expect(items.map((i) => i.kind)).toEqual([
      'license_revoked',
      'copy_claimed',
      'dataset_registered',
    ]);
  });

  it('reads as many pages as an account needs, and no further than the first dataset', async () => {
    const busy = Array.from({ length: 450 }, (_, i) =>
      call(new Date(Date.parse('2026-12-01T00:00:00Z') - i * 60_000).toISOString(), 'other', []),
    );
    const first = call(REGISTERED, 'register_dataset', [address(OWNER), text('M'), u32(9), bytes]);
    const before = Array.from({ length: 500 }, (_, i) =>
      call(new Date(Date.parse('2026-08-01T00:00:00Z') - i * 60_000).toISOString(), 'other', []),
    );
    const fetched = serve({ [OWNER]: [...busy, first, ...before], [PARTNER]: [] });
    expect(await pastActivity(reads)).toHaveLength(1);
    expect(fetched.mock.calls.filter(([url]) => url.includes(OWNER))).toHaveLength(3);
  });

  it('takes a partner whose account was never funded as having no history', async () => {
    serve({ [OWNER]: [] });
    expect(await pastActivity(reads)).toEqual([]);
  });

  it('fails rather than showing a list with gaps', async () => {
    vi.stubGlobal('fetch', async () => new Response('busy', { status: 503 }));
    await expect(pastActivity(reads)).rejects.toThrow('503');
  });

  it('asks for nothing when the contract has no records', async () => {
    const fetched = serve({});
    const none = async () => ({ datasets: 0, licenses: 0, reports: 0 });
    expect(await pastActivity({ ...reads, counts: none })).toEqual([]);
    expect(fetched).not.toHaveBeenCalled();
  });
});

describe('withPast', () => {
  const item = (id: string, txHash: string): ActivityItem => ({
    id,
    txHash,
    kind: 'license_revoked',
    fields: {},
    at: '',
  });

  it('lists a record both services know once, in order', () => {
    const recent = [
      item('0000000000000000300-0000000000', 'c'),
      item('0000000000000000200-0', 'b'),
    ];
    const past = [item('0000000000000000201', 'b'), item('0000000000000000101', 'a')];
    expect(withPast(recent, past).map((i) => i.id)).toEqual([
      '0000000000000000300-0000000000',
      '0000000000000000200-0',
      '0000000000000000101',
    ]);
  });
});
