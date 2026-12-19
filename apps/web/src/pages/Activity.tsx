import { useEffect, useState } from 'react';
import { Link, Notice, Spinner, TxLink } from '../components/ui';
import { explorerLink } from '../config';
import { describeChainError } from '../lib/chain';
import { recentActivity, type ActivityItem } from '../lib/events';

export function Activity() {
  const [items, setItems] = useState<ActivityItem[]>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    recentActivity()
      .then((r) => setItems(r.items))
      .catch((e: unknown) => setError(describeChainError(e)));
  }, []);

  return (
    <div className="stack">
      <div className="page-head">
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
                {items.map((item) => (
                  <tr key={item.id}>
                    <td className="faint">{item.at.replace('T', ' ').replace('Z', '')}</td>
                    <td>{item.link ? <Link to={item.link}>{item.text}</Link> : item.text}</td>
                    <td>
                      <TxLink hash={item.txHash} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
