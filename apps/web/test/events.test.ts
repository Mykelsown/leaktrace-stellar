import { nativeToScVal, xdr } from '@leaktrace/contract-client';
import { describe, expect, it } from 'vitest';
import { decodeEvent, describeEvent, ledgerSlices } from '../src/lib/events';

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
      text: 'New sighting added to report #4 (license #9)',
      link: '/reports/4',
    });
  });

  it('describes every event the contract emits', () => {
    expect(describeEvent('dataset_registered', { dataset_id: 1, owner: PARTNER }).text).toMatch(
      /Dataset #1 registered/,
    );
    expect(
      describeEvent('license_issued', { license_id: 2, dataset_id: 1, partner: PARTNER }).text,
    ).toMatch(/License #2 issued on dataset #1/);
    expect(describeEvent('copy_claimed', { license_id: 2, partner: PARTNER }).text).toMatch(
      /signed for their copy/,
    );
    expect(describeEvent('report_filed', { report_id: 3, license_id: 2 })).toEqual({
      text: 'Leak report #3 filed against license #2',
      link: '/reports/3',
    });
    expect(describeEvent('response_posted', { report_id: 3, partner: PARTNER }).link).toBe(
      '/reports/3',
    );
    expect(describeEvent('license_revoked', { license_id: 2 }).text).toBe('License #2 revoked');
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
