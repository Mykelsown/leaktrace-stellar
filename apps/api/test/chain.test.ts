import { describe, expect, it } from 'vitest';
import {
  ChainError,
  ContractChain,
  contractChain,
  contractErrorName,
  NetworkError,
} from '../src/chain.js';
import { testConfig } from './helpers.js';

const ok = <T>(value: T) => ({ isOk: () => true, unwrap: () => value });
const tx = (result: unknown) => Promise.resolve({ result }) as never;
/** A failed read the way the SDK returns it: an Err plus the raw simulation error. */
const failed = (code: number) =>
  Promise.resolve({
    result: {
      isOk: () => false,
      unwrap: () => {
        throw new Error('err');
      },
    },
    simulation: { error: `HostError: Error(Contract, #${code})` },
  }) as never;

const license = {
  id: 3,
  dataset_id: 1,
  partner: 'GPARTNER',
  label: 'Courier Co',
  commitment: new Uint8Array(32).fill(1),
  copy_hash: new Uint8Array(32).fill(2),
  canary_count: 5,
  status: { tag: 'Active', values: undefined },
  issued_at: 10n,
  claimed_at: 1766000100n,
};

describe('contractErrorName', () => {
  it('names contract errors by their code', () => {
    expect(contractErrorName({ error: 'HostError: Error(Contract, #2)' })).toBe('LicenseNotFound');
    expect(contractErrorName({ error: 'Error(Contract, #13)' })).toBe('DuplicateEvidence');
    expect(contractErrorName({ error: 'Error(Contract, #999)' })).toBeUndefined();
    expect(contractErrorName({ error: 'something else' })).toBeUndefined();
    expect(contractErrorName(undefined)).toBeUndefined();
  });
});

describe('ContractChain', () => {
  it('converts contract records, with bytes as the SDK returns them (plain Uint8Arrays)', async () => {
    const chain = new ContractChain({
      get_dataset: () =>
        tx(
          ok({
            id: 1,
            owner: 'GOWNER',
            name: 'Customers',
            row_count: 500,
            file_hash: new Uint8Array(32).fill(9),
            created_at: 1n,
          }),
        ),
      get_license: () => tx(ok(license)),
      find_license: () => tx(3),
      find_report: () => tx(undefined),
      report_for_license: () => tx(7),
    });
    expect(await chain.getDataset(1)).toEqual({
      id: 1,
      owner: 'GOWNER',
      name: 'Customers',
      rowCount: 500,
      fileHash: '09'.repeat(32),
    });
    expect(await chain.getLicense(3)).toEqual({
      id: 3,
      datasetId: 1,
      partner: 'GPARTNER',
      label: 'Courier Co',
      commitment: '01'.repeat(32),
      copyHash: '02'.repeat(32),
      canaryCount: 5,
      status: 'Active',
      claimedAt: 1766000100,
    });
    expect(await chain.findLicense(1, 'GPARTNER')).toBe(3);
    expect(await chain.findReport(3, 'ab'.repeat(32))).toBeUndefined();
    expect(await chain.reportForLicense(3)).toBe(7);
  });

  it('treats not-found as undefined and other contract errors as failures', async () => {
    const chain = new ContractChain({
      get_dataset: () => failed(1),
      get_license: () => failed(4),
      find_license: () => tx(undefined),
      find_report: () => tx(undefined),
      report_for_license: () => tx(undefined),
    });
    expect(await chain.getDataset(9)).toBeUndefined();
    await expect(chain.getLicense(9)).rejects.toThrow(ChainError);
    await expect(chain.getLicense(9)).rejects.toThrow(/NotDatasetOwner/);
  });

  it('retries network failures, then gives up with a clear error', async () => {
    let calls = 0;
    const flaky = new ContractChain({
      get_dataset: () => {
        calls++;
        return calls < 5 ? Promise.reject(new Error('fetch failed')) : failed(1);
      },
      get_license: () => Promise.reject(new Error('fetch failed')),
      find_license: () => Promise.reject(new Error('bad argument')),
      find_report: () => tx(undefined),
      report_for_license: () => tx(undefined),
    });
    expect(await flaky.getDataset(1)).toBeUndefined();
    expect(calls).toBe(5);
    const gaveUp = flaky.getLicense(1);
    await expect(gaveUp).rejects.toThrow(/could not read license/);
    await expect(gaveUp).rejects.toBeInstanceOf(NetworkError);
    const refused = flaky.findLicense(1, 'G');
    await expect(refused).rejects.toThrow(/could not read license lookup/);
    await expect(refused).rejects.not.toBeInstanceOf(NetworkError);
  }, 20_000);
});

// Reads the dev contract on testnet. Opt-in, since it needs the network:
//   LEAKTRACE_LIVE=1 npm test -w @leaktrace/api
describe.runIf(process.env.LEAKTRACE_LIVE === '1')('dev contract on testnet', () => {
  it('reads the smoke-test records', async () => {
    const { setDefaultResultOrder } = await import('node:dns');
    setDefaultResultOrder('ipv4first');
    const chain = contractChain(testConfig());
    const dataset = await chain.getDataset(1);
    expect(dataset?.name).toBe('Smoke test customers');
    const lic = await chain.getLicense(1);
    expect(lic).toMatchObject({ id: 1, datasetId: 1, canaryCount: 5, status: 'Revoked' });
    expect(lic?.claimedAt).toBeGreaterThan(0);
    expect(await chain.findLicense(1, lic!.partner)).toBe(1);
    expect(await chain.getDataset(99999)).toBeUndefined();
  }, 60_000);
});
