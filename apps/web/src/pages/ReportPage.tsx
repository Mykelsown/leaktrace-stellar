import { Art } from '../components/Art';
import { Address, Hash, Notice, Num, Spinner } from '../components/ui';
import { VerifyReport } from '../components/VerifyReport';
import { explorerLink } from '../config';
import { bytesHex, reads, type Dataset, type License } from '../lib/chain';
import { formatTime, percent, plural } from '../lib/format';
import { useLoad } from '../lib/use-load';

/**
 * A filed leak report, read straight from the ledger. Public: no wallet needed. The report
 * shows as soon as it arrives; the license, dataset and response fill in after it.
 */
export function ReportPage({ reportId }: { reportId: number }) {
  const key = String(reportId);
  const { data: report, error } = useLoad(async () => (await reads.report(reportId)) ?? null, key);
  const licenseId = report?.license_id;
  const license = useLoad(
    async () => (licenseId === undefined ? undefined : ((await reads.license(licenseId)) ?? null)),
    String(licenseId),
  );
  const datasetId = license.data?.dataset_id;
  const dataset = useLoad(
    async () => (datasetId === undefined ? undefined : ((await reads.dataset(datasetId)) ?? null)),
    String(datasetId),
  );
  const response = useLoad(async () => (await reads.response(reportId)) ?? null, key);

  if (error) return <Notice tone="bad">{error}</Notice>;
  if (report === undefined) return <Spinner />;
  if (report === null) return <Notice tone="warn">Report #{reportId} is not on the ledger.</Notice>;

  const matched = report.matched_indices.length;
  return (
    <div className="stack">
      <div className="page-head">
        <Art name="prove" size={230} />
        <h1>
          Leak report{dataset.data ? `: ${dataset.data.name}` : ''}{' '}
          <Num of="report" id={report.id} />
        </h1>
        <p>
          Filed {formatTime(report.filed_at)} by the data owner. This record is permanent and
          public. The contract accepted it only because the partner had signed for this copy and the
          revealed canary digests reproduce the commitment made before the copy was released.
        </p>
      </div>

      <div className="grid two">
        <div className="card framed verdict">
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
          {license.error ? (
            <Notice tone="bad">{license.error}</Notice>
          ) : license.data === undefined ? (
            <Spinner />
          ) : license.data === null ? (
            <Num of="license" id={report.license_id} />
          ) : (
            <Accused license={license.data} dataset={dataset.data ?? undefined} />
          )}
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
            <blockquote>{response.data.text}</blockquote>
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
                      <td data-label="Added">{formatTime(s.added_at)}</td>
                      <td data-label="File hash">
                        <Hash value={bytesHex(s.evidence_hash)} />
                      </td>
                      <td className="mono" data-label="Where">
                        {s.source || 'Not given'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      <VerifyReport report={report} />

      <p className="muted">
        <a href={explorerLink.contract()} target="_blank" rel="noreferrer">
          Open the contract on stellar.expert
        </a>{' '}
        to see this report's transaction and the license it points to.
      </p>
    </div>
  );
}

/** The partner the report names, and the dataset their copy is of. */
function Accused({ license, dataset }: { license: License; dataset: Dataset | undefined }) {
  return (
    <>
      <p>
        <strong>{license.label}</strong>'s copy of{' '}
        {dataset ? <strong>{dataset.name}</strong> : 'the dataset'}.
      </p>
      <p>
        <Num of="license" id={license.id} /> · <Num of="dataset" id={license.dataset_id} />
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
