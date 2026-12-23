import { nativeToScVal, xdr } from '@leaktrace/contract-client';
import { describe, expect, it, vi } from 'vitest';
import { decodeEvent, describeEvent, ledgerSlices, namesFor } from '../src/lib/events';

const sym = (s: string) => xdr.ScVal.scvSymbol(s);
const u32 = (n: number) => nativeToScVal(n, { type: 'u32' });
const PARTNER = 'GCTBHTEFKLKXXIIVZ5DGJAILS6MVMIOUSYTRZI373ND6WFB5JED6HIBZ';

describe('contract events', () => {
  it('decodes topics by the names declared in events.rs', () => {
    const { kind, fields } = decodeEvent(
      [sym('sighting_added'), u32(4), u32(9)],
      nativeToScVal({ evidence_hash: Buffer.alloc(32, 1) }),
    );
    expect(kind).toBe('sighting_added');
    expect(fields.report_id).toBe(4);
    expect(fields.license_id).toBe(9);
    expect(describeEvent(kind, fields)).toEqual({
      text: 'Another copy of a reported leak found',
      link: '/reports/4',
      ref: 'report #4',
    });
  });

  const EVENTS: [string, Record<string, unknown>][] = [
    ['dataset_registered', { dataset_id: 1, owner: PARTNER }],
    ['license_issued', { license_id: 2, dataset_id: 1, partner: PARTNER }],
    ['copy_claimed', { license_id: 2, partner: PARTNER }],
    ['report_filed', { report_id: 3, license_id: 2 }],
    ['sighting_added', { report_id: 3, license_id: 2 }],
    ['response_posted', { report_id: 3, partner: PARTNER }],
    ['license_revoked', { license_id: 2 }],
  ];
  const reads = {
    dataset: vi.fn(async () => ({ name: 'Loan Applicants 2026' })),
    license: vi.fn(async () => ({ label: 'Collections Agency', dataset_id: 1 })),
    report: vi.fn(async () => ({ license_id: 2 })),
  };
  const items = EVENTS.map(([, fields]) => ({ fields }));

  it('names the dataset and the partner in every event', async () => {
    const names = await namesFor(items, reads);
    const lines = EVENTS.map(([kind, fields]) => describeEvent(kind, fields, names));
    expect(lines.map((l) => l.text.replace(/G\w+\.\.\.\w+/, 'G...'))).toEqual([
      'Loan Applicants 2026 registered by G...',
      'Loan Applicants 2026 licensed to Collections Agency',
      'Collections Agency signed for its copy of Loan Applicants 2026',
      'Leak of Loan Applicants 2026 reported, traced to Collections Agency',
      'Another copy of the Loan Applicants 2026 leak found',
      'Collections Agency responded to the report on Loan Applicants 2026',
      "Collections Agency's license for Loan Applicants 2026 revoked",
    ]);
    expect(lines.map((l) => l.ref)).toEqual([
      'dataset #1',
      ...['license #2', 'license #2'],
      ...['report #3', 'report #3', 'report #3'],
      'license #2',
    ]);
    // Each record is read once, however many events mention it.
    expect(reads.dataset).toHaveBeenCalledTimes(1);
    expect(reads.license).toHaveBeenCalledTimes(1);
    expect(reads.report).not.toHaveBeenCalled();
  });

  it('finds the names for a response whose report event is too old to be listed', async () => {
    const [kind, fields] = EVENTS[5]!;
    const names = await namesFor([{ fields }], reads);
    expect(describeEvent(kind, fields, names).text).toMatch(/^Collections Agency responded/);
  });

  it('still reads sensibly when names cannot be loaded', async () => {
    const fail = async () => Promise.reject(new Error('fetch failed'));
    const names = await namesFor(items, { dataset: fail, license: fail, report: fail });
    for (const [kind, fields] of EVENTS) {
      expect(describeEvent(kind, fields, names).text).not.toMatch(/undefined|NaN/);
    }
    expect(describeEvent(...EVENTS[1]!, names).text).toMatch(/^Dataset #1 licensed to G/);
    expect(describeEvent('mystery', {}).text).toBe('Contract event: mystery');
  });
});

describe('ledgerSlices', () => {
  it('covers the whole window in scan-sized slices, newest first', () => {
    expect(ledgerSlices(100, 25_000)).toEqual([
      [15_001, 25_001],
      [5_001, 15_001],
      [100, 5_001],
    ]);
    expect(ledgerSlices(10, 20)).toEqual([[10, 21]]);
  });
});
