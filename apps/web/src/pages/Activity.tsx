import { useEffect, useRef, useState } from 'react';
import { Art } from '../components/Art';
import { Link, Notice, Spinner, TxLink } from '../components/ui';
import { explorerLink } from '../config';
import { describeChainError } from '../lib/chain';
import {
  describeEvent,
  namesFor,
  recentActivity,
  withNewer,
  type ActivityItem,
  type Names,
} from '../lib/events';
import { plural } from '../lib/format';
import { pastActivity, withPast } from '../lib/history';
import { recordReader } from '../lib/records';
import { RANGES, rangeFrom, startOf, type RangeKey } from '../lib/time-range';
import { useRefresh } from '../lib/use-refresh';

/** Ledgers read again on each refresh, because the network's servers can be a little apart. */
const OVERLAP_LEDGERS = 10;
/** How long to wait before asking for the older records again when they could not be read. */
const RETRY_PAST_MS = 60_000;

const utc = (at: string) => at.replace('T', ' ').replace('Z', '');

export function Activity() {
  const [recent, setRecent] = useState<ActivityItem[]>();
  const [past, setPast] = useState<ActivityItem[]>();
  const [pastFailed, setPastFailed] = useState(false);
  const [names, setNames] = useState<Names>();
  const [error, setError] = useState<string>();
  const [range, setRange] = useState(() => rangeFrom(window.location.search));
  const [now, setNow] = useState(() => Date.now());
  const [records] = useState(recordReader);

  // The network's recent window once, then only what is new, so new records appear by themselves.
  const shown = useRef<{ items: ActivityItem[]; latestLedger: number }>(undefined);
  useRefresh(async () => {
    try {
      const before = shown.current;
      const read = await recentActivity(before && before.latestLedger - OVERLAP_LEDGERS);
      const items = withNewer(before?.items ?? [], read.items);
      shown.current = { items, latestLedger: read.latestLedger };
      setError(undefined);
      setNow(Date.now());
      setRecent(items);
    } catch (e) {
      // A failed refresh keeps the list; only a failed first read has nothing to show.
      if (!shown.current) setError(describeChainError(e));
    }
  });

  // Everything older, once.
  const pastRead = useRef(false);
  useRefresh(async () => {
    if (pastRead.current) return;
    try {
      setPast(await pastActivity(records));
      pastRead.current = true;
      setPastFailed(false);
    } catch {
      setPastFailed(true);
    }
  }, RETRY_PAST_MS);

  // The events first; the names behind their numbers fill in as they arrive.
  useEffect(() => {
    let current = true;
    void namesFor([...(recent ?? []), ...(past ?? [])], records).then((found) => {
      if (current) setNames(found);
    });
    return () => {
      current = false;
    };
  }, [recent, past, records]);

  const choose = (key: RangeKey) => {
    setRange(key);
    // Kept in the address, so coming back from a report finds the same list.
    window.history.replaceState(null, '', key === 'all' ? '/activity' : `/activity?past=${key}`);
  };

  const all = recent || past ? withPast(recent ?? [], past ?? []) : undefined;
  const start = startOf(range, now);
  const items = all?.filter((item) => Date.parse(item.at) >= start);
  const newest = all?.[0];
  // The network's own window covers a day or a week, unless there is nothing in it.
  const needsPast = (range !== 'day' && range !== 'week') || !newest;
  const waiting = (!recent && !error) || (needsPast && !past && !pastFailed);

  return (
    <div className="stack">
      <div className="page-head">
        <Art name="activity" size={230} />
        <h1>Activity</h1>
        <p>
          Every write to the LeakTrace contract, read straight from the Stellar network and linked
          to its transaction. New ones appear here by themselves. You can check them all on{' '}
          <a href={explorerLink.contract()} target="_blank" rel="noreferrer">
            stellar.expert
          </a>
          .
        </p>
      </div>
      <div className="card">
        <div className="row filters" role="group" aria-label="How far back to show records">
          {RANGES.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              className={key === range ? undefined : 'secondary'}
              aria-pressed={key === range}
              onClick={() => choose(key)}
            >
              {label}
            </button>
          ))}
        </div>
        {error && <Notice tone="bad">{error}</Notice>}
        {needsPast && pastFailed && (
          <Notice tone="warn">
            Records older than a week could not be read just now. This page tries again every
            minute.
          </Notice>
        )}
        {items && (newest || past) && (
          <p className="muted" role="status">
            {items.length > 0
              ? plural(items.length, 'record')
              : newest
                ? `No records in the ${RANGES.find((r) => r.key === range)!.words}. The latest one is from ${utc(newest.at)} UTC.`
                : 'No records yet.'}
          </p>
        )}
        {items && items.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>When (UTC)</th>
                  <th>What happened</th>
                  <th>Transaction</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => {
                  const { text, link, ref } = describeEvent(item.kind, item.fields, names);
                  return (
                    <tr key={item.txHash + item.id}>
                      <td className="faint" data-label="When (UTC)">
                        {utc(item.at)}
                      </td>
                      <td className="lead">
                        {link ? <Link to={link}>{text}</Link> : text}
                        {ref && (
                          <>
                            {' '}
                            <span className="faint">{ref}</span>
                          </>
                        )}
                      </td>
                      <td data-label="Transaction">
                        <TxLink hash={item.txHash} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {waiting && <Spinner label="Reading records" />}
      </div>
    </div>
  );
}
