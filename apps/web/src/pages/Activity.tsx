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
import { pastActivity, withPast } from '../lib/history';
import { recordReader } from '../lib/records';
import { useRefresh } from '../lib/use-refresh';

/** Ledgers read again on each refresh, because the network's servers can be a little apart. */
const OVERLAP_LEDGERS = 10;
/** How long to wait before asking for the older records again when they could not be read. */
const RETRY_PAST_MS = 60_000;

export function Activity() {
  const [recent, setRecent] = useState<ActivityItem[]>();
  const [past, setPast] = useState<ActivityItem[]>();
  const [pastFailed, setPastFailed] = useState(false);
  const [names, setNames] = useState<Names>();
  const [error, setError] = useState<string>();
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

  const items = recent || past ? withPast(recent ?? [], past ?? []) : undefined;
  const waiting = (!recent && !error) || (!past && !pastFailed);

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
        {error && <Notice tone="bad">{error}</Notice>}
        {pastFailed && (
          <Notice tone="warn">
            Records older than a week could not be read just now. This page tries again every
            minute.
          </Notice>
        )}
        {past && items?.length === 0 && <p className="muted">No records yet.</p>}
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
                        {item.at.replace('T', ' ').replace('Z', '')}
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
