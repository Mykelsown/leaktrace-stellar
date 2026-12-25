/**
 * Contract events for the Activity panel. The contract emits one event per write
 * (contracts/leaktrace/src/events.rs): the first topic is the event's name, the rest are
 * its #[topic] fields in order, and the data holds the remaining fields.
 */
import { rpc, scValToNative, type xdr } from '@leaktrace/contract-client';
import { config } from '../config';
import { withRetry } from './retry';
import { shortAddress } from './format';

export interface ActivityItem {
  id: string;
  kind: string;
  fields: Fields;
  txHash: string;
  at: string;
}

type Fields = Record<string, unknown>;

const num = (v: unknown) => (typeof v === 'bigint' ? Number(v) : Number(v));
const str = (v: unknown) => String(v);

/** Topic field names after the event name, per event, as declared in events.rs. */
const TOPICS: Record<string, string[]> = {
  dataset_registered: ['dataset_id', 'owner'],
  license_issued: ['license_id', 'dataset_id', 'partner'],
  copy_claimed: ['license_id', 'partner'],
  report_filed: ['report_id', 'license_id'],
  sighting_added: ['report_id', 'license_id'],
  response_posted: ['report_id', 'partner'],
  license_revoked: ['license_id'],
};

/** Names behind the numbers in events, read from the ledger. */
export interface Names {
  datasets: Map<number, string>;
  licenses: Map<number, { label: string; datasetId: number }>;
  /** Report id to the license it is against. */
  reports: Map<number, number>;
}

export const noNames = (): Names => ({
  datasets: new Map(),
  licenses: new Map(),
  reports: new Map(),
});

export interface Description {
  /** One line a person can read. Uses numbers only where a name is not known yet. */
  text: string;
  /** In-app link, for reports. */
  link?: string;
  /** The record's number on the ledger, shown small beside the text. */
  ref?: string;
}

export function describeEvent(kind: string, f: Fields, names = noNames()): Description {
  const dataset = (id: number | undefined) =>
    id === undefined ? 'a dataset' : (names.datasets.get(id) ?? `Dataset #${id}`);
  const reportId = num(f.report_id);
  const licenseId = f.license_id === undefined ? names.reports.get(reportId) : num(f.license_id);
  const license = licenseId === undefined ? undefined : names.licenses.get(licenseId);
  const partner =
    license?.label ?? (f.partner === undefined ? undefined : shortAddress(str(f.partner)));
  const onReport = { link: `/reports/${reportId}`, ref: `report #${reportId}` };
  switch (kind) {
    case 'dataset_registered': {
      const id = num(f.dataset_id);
      return {
        text: `${dataset(id)} registered by ${shortAddress(str(f.owner))}`,
        ref: `dataset #${id}`,
      };
    }
    case 'license_issued':
      return {
        text: `${dataset(num(f.dataset_id))} licensed to ${partner}`,
        ref: `license #${licenseId}`,
      };
    case 'copy_claimed':
      return {
        text: license
          ? `${partner} signed for its copy of ${dataset(license.datasetId)}`
          : `${partner} signed for its copy`,
        ref: `license #${licenseId}`,
      };
    case 'report_filed':
      return {
        text: license
          ? `Leak of ${dataset(license.datasetId)} reported, traced to ${partner}`
          : 'Leak reported',
        ...onReport,
      };
    case 'sighting_added':
      return {
        text: license
          ? `Another copy of the ${dataset(license.datasetId)} leak found`
          : 'Another copy of a reported leak found',
        ...onReport,
      };
    case 'response_posted':
      return {
        text: license
          ? `${partner} responded to the report on ${dataset(license.datasetId)}`
          : `${partner} responded to a leak report`,
        ...onReport,
      };
    case 'license_revoked':
      return {
        text: license
          ? `${partner}'s license for ${dataset(license.datasetId)} revoked`
          : 'License revoked',
        ref: `license #${licenseId}`,
      };
    default:
      return { text: `Contract event: ${kind}` };
  }
}

/** What `namesFor` reads; `reads` in chain.ts provides it. */
export interface NameReads {
  dataset(id: number): Promise<{ name: string } | undefined>;
  license(id: number): Promise<{ label: string; dataset_id: number } | undefined>;
  report(id: number): Promise<{ license_id: number } | undefined>;
}

/**
 * Looks up the names behind a list of events, each record once. A record that cannot be
 * read is left out, and its events keep their number.
 */
export async function namesFor(
  items: readonly Pick<ActivityItem, 'fields'>[],
  reads: NameReads,
): Promise<Names> {
  const names = noNames();
  const ids = (field: string) =>
    items.flatMap(({ fields }) => (fields[field] === undefined ? [] : [num(fields[field])]));
  const each = (list: Iterable<number>, look: (id: number) => Promise<void>) =>
    Promise.allSettled([...new Set(list)].map(look));

  for (const { fields } of items) {
    if (fields.report_id !== undefined && fields.license_id !== undefined)
      names.reports.set(num(fields.report_id), num(fields.license_id));
  }
  const lookUpDatasets = (list: number[]) =>
    each(
      list.filter((id) => !names.datasets.has(id)),
      async (id) => {
        const dataset = await reads.dataset(id);
        if (dataset) names.datasets.set(id, dataset.name);
      },
    );
  const lookUpLicenses = async () => {
    // A response names only its report, whose own event may be too old to be listed.
    await each(
      ids('report_id').filter((id) => !names.reports.has(id)),
      async (id) => {
        const report = await reads.report(id);
        if (report) names.reports.set(id, report.license_id);
      },
    );
    await each([...ids('license_id'), ...names.reports.values()], async (id) => {
      const license = await reads.license(id);
      if (license) names.licenses.set(id, { label: license.label, datasetId: license.dataset_id });
    });
  };
  await Promise.all([lookUpDatasets(ids('dataset_id')), lookUpLicenses()]);
  // Datasets registered too long ago to have an event in the list.
  await lookUpDatasets([...names.licenses.values()].map((l) => l.datasetId));
  return names;
}

/** Decodes one event's topics and data into named fields. */
export function decodeEvent(
  topic: xdr.ScVal[],
  value: xdr.ScVal,
): { kind: string; fields: Fields } {
  const [name, ...rest] = topic.map((t) => scValToNative(t) as unknown);
  const kind = String(name);
  const fields: Fields = {};
  (TOPICS[kind] ?? []).forEach((field, i) => (fields[field] = rest[i]));
  const data = scValToNative(value) as unknown;
  if (data && typeof data === 'object' && !Array.isArray(data)) Object.assign(fields, data);
  return { kind, fields };
}

/** The RPC scans at most this many ledgers per getEvents request. */
const SCAN_LEDGERS = 10_000;
/** Pages per slice before giving up on it; a slice rarely holds even one full page. */
const MAX_PAGES = 5;

/** [start, end) ledger slices covering [oldest, latest], newest first. */
export function ledgerSlices(oldest: number, latest: number): [number, number][] {
  const slices: [number, number][] = [];
  for (let end = latest + 1; end > oldest; end -= SCAN_LEDGERS) {
    slices.push([Math.max(oldest, end - SCAN_LEDGERS), end]);
  }
  return slices;
}

/**
 * Recent events, newest first. Testnet RPC keeps only a recent window of ledgers (about
 * a week), so older activity is read on the explorer instead. The RPC scans a limited
 * range per request, so the window is read as slices in parallel. Pass `since` to read only
 * the ledgers from that one on.
 */
export async function recentActivity(
  since = 0,
  limit = 100,
): Promise<{ items: ActivityItem[]; latestLedger: number }> {
  const server = new rpc.Server(config.rpcUrl);
  const health = await withRetry(() => server.getHealth());
  const oldestLedger = Math.max(health.oldestLedger + 1, since);
  const filters = [{ type: 'contract' as const, contractIds: [config.contractId] }];

  const readSlice = async ([startLedger, endLedger]: [number, number]) => {
    const events: rpc.Api.EventResponse[] = [];
    let page = await withRetry(() => server.getEvents({ startLedger, endLedger, filters, limit }));
    for (let i = 0; i < MAX_PAGES; i++) {
      events.push(...page.events);
      if (page.events.length < limit) break;
      const { cursor } = page;
      page = await withRetry(() => server.getEvents({ cursor, filters, limit }));
    }
    return events.filter((e) => e.ledger < endLedger);
  };

  const slices = await Promise.all(ledgerSlices(oldestLedger, health.latestLedger).map(readSlice));
  const items = slices
    .flatMap((events) => [...events].reverse())
    .slice(0, limit)
    .map((event): ActivityItem => {
      const { kind, fields } = decodeEvent(event.topic, event.value);
      return { id: event.id, kind, fields, txHash: event.txHash, at: event.ledgerClosedAt };
    });
  return { items, latestLedger: health.latestLedger };
}

/** Adds newly read events to those already listed, newest first, each once. */
export function withNewer(listed: ActivityItem[], newer: ActivityItem[]): ActivityItem[] {
  const known = new Set(listed.map((item) => item.id));
  const added = newer.filter((item) => !known.has(item.id));
  return added.length === 0 ? listed : [...added, ...listed];
}
