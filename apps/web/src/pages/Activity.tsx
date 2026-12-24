import { useEffect, useState } from 'react';
import { Art } from '../components/Art';
import { Link, Notice, Spinner, TxLink } from '../components/ui';
import { explorerLink } from '../config';
import { describeChainError, reads } from '../lib/chain';
import {
  describeEvent,
  namesFor,
  recentActivity,
  type ActivityItem,
  type Names,
} from '../lib/events';

export function Activity() {
  const [items, setItems] = useState<ActivityItem[]>();
  const [names, setNames] = useState<Names>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    recentActivity()
      .then(async (r) => {
        // The events first; the names behind their numbers fill in as they arrive.
        setItems(r.items);
        setNames(await namesFor(r.items, reads));
      })
      .catch((e: unknown) => setError(describeChainError(e)));
  }, []);

  return (
    <div className="stack">
      <div className="page-head">
        <Art name="activity" size={230} />
        <h1>Activity</h1>
        <p>
          Every write to the LeakTrace contract emits an event. These are the recent ones, read
          straight from the Stellar network, each linked to its transaction. The network keeps about
          a week of events; the full history is on{' '}
          <a href={explorerLink.contract()} target="_blank" rel="noreferrer">
            stellar.expert
          </a>
          .
        </p>
      </div>
      <div className="card">
        {error && <Notice tone="bad">{error}</Notice>}
        {!items && !error && <Spinner />}
        {items?.length === 0 && <p className="muted">No activity in the recent window.</p>}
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
                    <tr key={item.id}>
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
      </div>
    </div>
  );
}
