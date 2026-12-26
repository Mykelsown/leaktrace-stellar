/**
 * Many records in few requests. The public RPC slows down when a page asks for dozens of
 * records one by one, so this reads them straight from the contract's storage, which takes
 * up to 200 at a time. The keys are those of `DataKey` in contracts/leaktrace/src/storage.rs.
 */
import {
  Address,
  rpc,
  scValToNative,
  xdr,
  type Counts,
  type Dataset,
  type License,
  type Report,
} from '@leaktrace/contract-client';
import { config } from '../config';
import { withRetry } from './retry';

export type DatasetRecord = Pick<Dataset, 'id' | 'owner' | 'name' | 'created_at'>;
export type LicenseRecord = Pick<License, 'id' | 'dataset_id' | 'partner' | 'label'>;
export type ReportRecord = Pick<Report, 'id' | 'license_id'>;

export interface RecordReader {
  counts(): Promise<Counts>;
  dataset(id: number): Promise<DatasetRecord | undefined>;
  license(id: number): Promise<LicenseRecord | undefined>;
  report(id: number): Promise<ReportRecord | undefined>;
}

/** The most keys the RPC takes in one request. */
const MAX_KEYS = 200;

const storageKey = (name: string, id?: number) =>
  xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol(name),
    ...(id === undefined ? [] : [xdr.ScVal.scvU32(id)]),
  ]);

/** The values stored under the keys that exist, by the key's base64 XDR. */
async function readStorage(keys: xdr.ScVal[]): Promise<Map<string, unknown>> {
  const server = new rpc.Server(config.rpcUrl);
  const contract = new Address(config.contractId).toScAddress();
  const ledgerKeys = keys.map((key) =>
    xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract,
        key,
        durability: xdr.ContractDataDurability.persistent,
      }),
    ),
  );
  const pages = [];
  for (let i = 0; i < ledgerKeys.length; i += MAX_KEYS) {
    const page = ledgerKeys.slice(i, i + MAX_KEYS);
    pages.push(withRetry(() => server.getLedgerEntries(...page)));
  }
  const found = (await Promise.all(pages)).flatMap((page) => page.entries);
  return new Map(
    found.flatMap(({ val }) =>
      val.type === 'contractData'
        ? [[val.contractData.key.toXDR('base64'), scValToNative(val.contractData.val) as unknown]]
        : [],
    ),
  );
}

/**
 * Reads asked for at the same moment travel together. The fields read here never change once
 * a record exists, so each record is kept; one that failed or is missing is asked for again.
 */
export function recordReader(): RecordReader {
  let open: { keys: Map<string, xdr.ScVal>; values: Promise<Map<string, unknown>> } | undefined;
  const ask = async (key: xdr.ScVal): Promise<unknown> => {
    if (!open) {
      const keys = new Map<string, xdr.ScVal>();
      const values = Promise.resolve().then(() => {
        open = undefined;
        return readStorage([...keys.values()]);
      });
      open = { keys, values };
    }
    const id = key.toXDR('base64');
    open.keys.set(id, key);
    return (await open.values).get(id);
  };

  const kept = <T>(name: string) => {
    const known = new Map<number, Promise<T | undefined>>();
    return (id: number): Promise<T | undefined> => {
      const before = known.get(id);
      if (before) return before;
      const record = ask(storageKey(name, id)).then(
        (value) => {
          if (value === undefined) known.delete(id);
          return value as T | undefined;
        },
        (error: unknown) => {
          known.delete(id);
          throw error;
        },
      );
      known.set(id, record);
      return record;
    };
  };

  return {
    counts: async () =>
      ((await ask(storageKey('Counts'))) as Counts | undefined) ?? {
        datasets: 0,
        licenses: 0,
        reports: 0,
      },
    dataset: kept<DatasetRecord>('Dataset'),
    license: kept<LicenseRecord>('License'),
    report: kept<ReportRecord>('Report'),
  };
}
