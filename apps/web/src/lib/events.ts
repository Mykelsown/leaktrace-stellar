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
  /** One line a person can read. */
  text: string;
  /** In-app link, for reports. */
  link?: string;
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

export function describeEvent(kind: string, f: Fields): { text: string; link?: string } {
  switch (kind) {
    case 'dataset_registered':
      return { text: `Dataset #${num(f.dataset_id)} registered by ${shortAddress(str(f.owner))}` };
    case 'license_issued':
      return {
        text: `License #${num(f.license_id)} issued on dataset #${num(f.dataset_id)} to ${shortAddress(str(f.partner))}`,
      };
    case 'copy_claimed':
      return {
        text: `License #${num(f.license_id)}: partner ${shortAddress(str(f.partner))} signed for their copy`,
      };
    case 'report_filed':
      return {
        text: `Leak report #${num(f.report_id)} filed against license #${num(f.license_id)}`,
        link: `/reports/${num(f.report_id)}`,
      };
    case 'sighting_added':
      return {
        text: `New sighting added to report #${num(f.report_id)} (license #${num(f.license_id)})`,
        link: `/reports/${num(f.report_id)}`,
      };
    case 'response_posted':
      return {
        text: `Partner ${shortAddress(str(f.partner))} responded to report #${num(f.report_id)}`,
        link: `/reports/${num(f.report_id)}`,
      };
    case 'license_revoked':
      return { text: `License #${num(f.license_id)} revoked` };
    default:
      return { text: `Contract event: ${kind}` };
  }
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
 * range per request, so the window is read as slices in parallel.
 */
export async function recentActivity(
  limit = 100,
): Promise<{ items: ActivityItem[]; oldestLedger: number }> {
  const server = new rpc.Server(config.rpcUrl);
  const health = await withRetry(() => server.getHealth());
  const oldestLedger = health.oldestLedger + 1;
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
      const { text, link } = describeEvent(kind, fields);
      return {
        id: event.id,
        kind,
        text,
        ...(link ? { link } : {}),
        txHash: event.txHash,
        at: event.ledgerClosedAt,
      };
    });
  return { items, oldestLedger };
}
