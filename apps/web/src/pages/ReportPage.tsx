import { Address, Hash, Notice, Spinner } from '../components/ui';
import { explorerLink } from '../config';
import { bytesHex, reads } from '../lib/chain';
import { formatTime, percent, plural } from '../lib/format';
import { useLoad } from '../lib/use-load';

/**
 * A filed leak report, read straight from the ledger. Public: no wallet needed. The report
 * shows as soon as it arrives; the license, dataset and response fill in after it.
 */
export function ReportPage({ reportId }: { reportId: number }) {
  const key = String(reportId);
  const { data: report, error } = useLoad(async () => (await reads.report(reportId)) ?? null, key);
  const response = useLoad(async () => (await reads.response(reportId)) ?? null, key);

  if (error) return <Notice tone="bad">{error}</Notice>;
  if (report === undefined) return <Spinner />;
  if (report === null) return <Notice tone="warn">Report #{reportId} is not on the ledger.</Notice>;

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
          <Accused licenseId={report.license_id} />
        </div>
      </div>

      <div className="card">
        <h2>Partner's response</h2>
        {response.error ? (
          <Notice tone="bad">{response.error}</Notice>
        ) : response.data === undefined ? (
          <Spinner />
        ) : response.data ? (
          <>
            <p>
              <em>{response.data.text}</em>
            </p>
            <p className="faint">Posted {formatTime(response.data.responded_at)}.</p>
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

/** The license the report names, and the dataset it is on. */
function Accused({ licenseId }: { licenseId: number }) {
  const { data: license, error } = useLoad(
    async () => (await reads.license(licenseId)) ?? null,
    String(licenseId),
  );
  if (error) return <Notice tone="bad">{error}</Notice>;
  if (license === undefined) return <Spinner />;
  if (license === null) return <p className="muted">License #{licenseId}</p>;
  return (
    <>
      <p>
        <strong>{license.label}</strong>, license #{license.id} on dataset{' '}
        <DatasetName datasetId={license.dataset_id} />.
      </p>
      <p className="faint">
        Partner wallet <Address value={license.partner} />. Licensed {formatTime(license.issued_at)}
        {license.claimed_at !== undefined && license.claimed_at !== null
          ? `, and the partner signed for this exact copy on ${formatTime(license.claimed_at)}`
          : ', copy not claimed'}
        . License status: {license.status.tag}.
      </p>
    </>
  );
}

function DatasetName({ datasetId }: { datasetId: number }) {
  const { data: dataset } = useLoad(
    async () => (await reads.dataset(datasetId)) ?? null,
    String(datasetId),
  );
  return dataset ? (
    <>
      <strong>{dataset.name}</strong> (#{datasetId})
    </>
  ) : (
    <>#{datasetId}</>
  );
}
