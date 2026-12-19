import { useEffect, useState } from 'react';
import { Address, Hash, Notice, Spinner } from '../components/ui';
import { explorerLink } from '../config';
import {
  describeChainError,
  reads,
  type Dataset,
  type License,
  type Report,
  type Response,
  bytesHex,
} from '../lib/chain';
import { formatTime, percent, plural } from '../lib/format';

interface Loaded {
  report: Report;
  license?: License;
  dataset?: Dataset;
  response?: Response;
}

/** A filed leak report, read straight from the ledger. Public: no wallet needed. */
export function ReportPage({ reportId }: { reportId: number }) {
  const [data, setData] = useState<Loaded | null>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const report = await reads.report(reportId);
      if (!report) return null;
      const [license, response] = await Promise.all([
        reads.license(report.license_id),
        reads.response(reportId),
      ]);
      const dataset = license ? await reads.dataset(license.dataset_id) : undefined;
      return {
        report,
        ...(license ? { license } : {}),
        ...(dataset ? { dataset } : {}),
        ...(response ? { response } : {}),
      };
    })()
      .then((loaded) => !cancelled && setData(loaded))
      .catch((e: unknown) => !cancelled && setError(describeChainError(e)));
    return () => {
      cancelled = true;
    };
  }, [reportId]);

  if (error) return <Notice tone="bad">{error}</Notice>;
  if (data === undefined) return <Spinner />;
  if (data === null) return <Notice tone="warn">Report #{reportId} is not on the ledger.</Notice>;

  const { report, license, dataset, response } = data;
  const matched = report.matched_indices.length;
  return (
    <div className="stack">
      <div className="page-head">
        <h1>Leak report #{report.id}</h1>
        <p>
          Filed {formatTime(report.filed_at)} by the data owner. This record is permanent and
          public; the contract accepted it only because the revealed canary digests reproduce the
          commitment the partner's license carried before the copy was released.
        </p>
      </div>

      <div className="grid two">
        <div className="card">
          <h2>What was found</h2>
          <div className="stat">
            {matched} of {report.total}
          </div>
          <p className="muted">
            canaries found (positions {report.matched_indices.map((i) => i + 1).join(', ')}),
            confidence {percent(report.confidence_bps)}.
          </p>
          <p className="faint">
            Leaked file hash <Hash value={bytesHex(report.evidence_hash)} />
          </p>
          {report.source && (
            <p>
              Found at: <span className="mono">{report.source}</span>
            </p>
          )}
          {report.note && <p>Note: {report.note}</p>}
        </div>
        <div className="card">
          <h2>Whose copy</h2>
          {license ? (
            <>
              <p>
                <strong>{license.label}</strong>, license #{license.id}
                {dataset && (
                  <>
                    {' '}
                    on dataset <strong>{dataset.name}</strong> (#{dataset.id})
                  </>
                )}
                .
              </p>
              <p className="faint">
                Partner wallet <Address value={license.partner} />. Licensed{' '}
                {formatTime(license.issued_at)}
                {license.claimed_at !== undefined && license.claimed_at !== null
                  ? `, and the partner signed for this exact copy on ${formatTime(license.claimed_at)}`
                  : ', copy not claimed'}
                . License status: {license.status.tag}.
              </p>
            </>
          ) : (
            <p className="muted">License #{report.license_id}</p>
          )}
        </div>
      </div>

      <div className="card">
        <h2>Partner's response</h2>
        {response ? (
          <>
            <p>
              <em>{response.text}</em>
            </p>
            <p className="faint">Posted {formatTime(response.responded_at)}.</p>
          </>
        ) : (
          <p className="muted">
            No response yet. The accused partner, and only that partner, can post one.
          </p>
        )}
      </div>

      <div className="card">
        <h2>Later sightings</h2>
        {report.sightings.length === 0 ? (
          <p className="muted">
            None. If copies of this leak turn up elsewhere, the owner adds them here instead of
            filing new reports.
          </p>
        ) : (
          <>
            <p className="muted">
              {plural(report.sightings.length, 'more copy', 'more copies')} of this leak found after
              the report.
            </p>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Added</th>
                    <th>File hash</th>
                    <th>Where</th>
                  </tr>
                </thead>
                <tbody>
                  {report.sightings.map((s) => (
                    <tr key={bytesHex(s.evidence_hash)}>
                      <td>{formatTime(s.added_at)}</td>
                      <td>
                        <Hash value={bytesHex(s.evidence_hash)} />
                      </td>
                      <td className="mono">{s.source || 'Not given'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      <div className="card">
        <h2>Check it yourself</h2>
        <p className="muted">
          The report transaction reveals this license's salt and canary digests (a digest is the
          SHA-256 of the salt followed by one canary row in canonical form). Anyone holding the
          leaked file can hash its rows the same way and find the matching digests. Only this
          license's canaries become known: every other license has its own salt.
        </p>
        <p>
          <a href={explorerLink.contract()} target="_blank" rel="noreferrer">
            Open the contract on stellar.expert
          </a>{' '}
          to see this report's transaction and the license it points to.
        </p>
      </div>
    </div>
  );
}
