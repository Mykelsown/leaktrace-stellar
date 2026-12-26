/**
 * Contract activity older than the RPC keeps. The RPC drops events after about a week, but
 * Horizon, Stellar's history service, keeps every transaction. Every write is signed by a
 * dataset's owner or a license's partner, so this reads those accounts' calls to the contract
 * and lists each one as the event it emitted.
 */
import { scValToNative, xdr } from '@leaktrace/contract-client';
import { config } from '../config';
import type { ActivityItem } from './events';
import type { DatasetRecord, LicenseRecord, RecordReader, ReportRecord } from './records';
import { withRetry } from './retry';

interface Records {
  datasets: DatasetRecord[];
  licenses: LicenseRecord[];
  reports: ReportRecord[];
}

/** The parts of a Horizon invoke_host_function operation used here. */
export interface HorizonOperation {
  paging_token: string;
  type: string;
  created_at: string;
  transaction_hash: string;
  parameters?: { value: string }[] | null;
}

/** Horizon's largest page. */
const PAGE_SIZE = 200;
/** Pages read per account before stopping: 2,000 operations. */
const MAX_PAGES = 10;

async function allRecords(reads: RecordReader): Promise<Records> {
  const counts = await reads.counts();
  // The contract numbers records from 1 with no gaps.
  const all = async <T>(count: number, read: (id: number) => Promise<T | undefined>) =>
    (await Promise.all(Array.from({ length: count }, (_, i) => read(i + 1)))).filter(
      (record) => record !== undefined,
    );
  const [datasets, licenses, reports] = await Promise.all([
    all(counts.datasets, reads.dataset),
    all(counts.licenses, reads.license),
    all(counts.reports, reads.report),
  ]);
  return { datasets, licenses, reports };
}

/** One account's operations back to `since`, newest first. */
async function operationsOf(account: string, since: string): Promise<HorizonOperation[]> {
  const found: HorizonOperation[] = [];
  let cursor = '';
  for (let i = 0; i < MAX_PAGES; i++) {
    const query = `order=desc&limit=${PAGE_SIZE}${cursor && `&cursor=${cursor}`}`;
    const response = await withRetry(() =>
      fetch(`${config.horizonUrl}/accounts/${account}/operations?${query}`),
    );
    // A partner's account that has never been funded has no history.
    if (response.status === 404) break;
    if (!response.ok) throw new Error(`Horizon answered ${response.status}`);
    const page = (await response.json()) as { _embedded: { records: HorizonOperation[] } };
    const { records } = page._embedded;
    found.push(...records);
    const last = records[records.length - 1];
    if (!last || records.length < PAGE_SIZE || last.created_at < since) break;
    cursor = last.paging_token;
  }
  return found;
}

/**
 * The event a call emitted, or undefined when it is not a write to the contract. A call holds
 * its arguments but not the number of the record it made, which is looked up in `records`.
 */
export function callToEvent(
  operation: HorizonOperation,
  records: Records,
): ActivityItem | undefined {
  if (operation.type !== 'invoke_host_function') return undefined;
  const [contract, name, ...args] = (operation.parameters ?? []).map(
    ({ value }) => scValToNative(xdr.ScVal.fromXDR(value, 'base64')) as unknown,
  );
  if (contract !== config.contractId) return undefined;

  const event = (() => {
    switch (name) {
      case 'register_dataset': {
        const owner = args[0] as string;
        const at = BigInt(Date.parse(operation.created_at) / 1000);
        const id = records.datasets.find((d) => d.owner === owner && d.created_at === at)?.id;
        return id && { kind: 'dataset_registered', fields: { dataset_id: id, owner } };
      }
      case 'issue_license': {
        const [, dataset_id, partner] = args;
        const id = records.licenses.find(
          (l) => l.dataset_id === dataset_id && l.partner === partner,
        )?.id;
        return id && { kind: 'license_issued', fields: { license_id: id, dataset_id, partner } };
      }
      case 'claim_copy':
        return { kind: 'copy_claimed', fields: { partner: args[0], license_id: args[1] } };
      case 'file_report': {
        const license_id = args[1];
        const id = records.reports.find((r) => r.license_id === license_id)?.id;
        return id && { kind: 'report_filed', fields: { report_id: id, license_id } };
      }
      case 'add_sighting':
        return { kind: 'sighting_added', fields: { report_id: args[1] } };
      case 'respond':
        return { kind: 'response_posted', fields: { partner: args[0], report_id: args[1] } };
      case 'revoke_license':
        return { kind: 'license_revoked', fields: { license_id: args[1] } };
      default:
        return undefined;
    }
  })();
  if (!event) return undefined;
  return {
    ...event,
    // Horizon and the RPC number operations alike, so padded ids sort together.
    id: operation.paging_token.padStart(19, '0'),
    txHash: operation.transaction_hash,
    at: operation.created_at,
  };
}

/** Every write to the contract since its first dataset, newest first. */
export async function pastActivity(reads: RecordReader): Promise<ActivityItem[]> {
  const records = await allRecords(reads);
  const [first] = records.datasets;
  if (!first) return [];
  const since = new Date(Number(first.created_at) * 1000).toISOString();
  const accounts = new Set([
    ...records.datasets.map((d) => d.owner),
    ...records.licenses.map((l) => l.partner),
  ]);
  const operations = await Promise.all(
    [...accounts].filter((a) => a.startsWith('G')).map((a) => operationsOf(a, since)),
  );
  return operations
    .flat()
    .map((operation) => callToEvent(operation, records))
    .filter((item) => item !== undefined)
    .sort(newestFirst);
}

const newestFirst = (a: ActivityItem, b: ActivityItem) => (a.id < b.id ? 1 : -1);

/** Recent events with the older ones after them, each transaction once, newest first. */
export function withPast(recent: ActivityItem[], past: ActivityItem[]): ActivityItem[] {
  const listed = new Set(recent.map((item) => item.txHash));
  return [...recent, ...past.filter((item) => !listed.has(item.txHash))].sort(newestFirst);
}
