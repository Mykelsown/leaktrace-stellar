import { useEffect, useState } from 'react';
import { Art } from '../components/Art';
import { SignInGate } from '../components/SignInGate';
import {
  ActionButton,
  Address,
  FileDrop,
  Hash,
  Link,
  Notice,
  Num,
  Spinner,
  StatusBadge,
  TxLink,
} from '../components/ui';
import {
  api,
  type DownloadLog,
  type LicenseStatusView,
  type PublicCheckLog,
  type ReportPrep,
  type Session,
} from '../lib/api';
import { hexBuffer, reads, write } from '../lib/chain';
import { byteLength, formatTime, percent, plural } from '../lib/format';
import { pending } from '../lib/pending';
import { useSession } from '../lib/session';
import { errorText, useLoad } from '../lib/use-load';

const MAX_LABEL_BYTES = 48;
const MAX_SOURCE_BYTES = 200;
const MAX_NOTE_BYTES = 280;

export function Dataset({ datasetId }: { datasetId: number }) {
  return (
    <div className="stack">
      <p>
        <Link to="/owner">Back to your datasets</Link>
      </p>
      <SignInGate role="owner">
        {(session) => <DatasetView session={session} datasetId={datasetId} />}
      </SignInGate>
    </div>
  );
}

function DatasetView({ session, datasetId }: { session: Session; datasetId: number }) {
  // Loaded apart: license status comes from the ledger, and the page need not wait for it.
  const key = `${session.token}:${datasetId}`;
  const { data: dataset, error } = useLoad(
    async () =>
      (await api.myDatasets(session.token)).find((d) => d.datasetId === datasetId) ?? null,
    key,
  );
  const licenses = useLoad(() => api.datasetLicenses(session.token, datasetId), key);

  if (error) return <Notice tone="bad">{error}</Notice>;
  if (dataset === undefined) return <Spinner />;
  if (dataset === null) return <Notice tone="bad">That dataset is not one of yours.</Notice>;

  return (
    <div className="stack">
      <div className="page-head">
        <Art name="register" size={230} />
        <h1>
          {dataset.name} <Num of="dataset" id={datasetId} />
        </h1>
        <p className="muted">
          {plural(dataset.rowCount, 'row')}, file hash <Hash value={dataset.fileHash} />. Columns:{' '}
          {dataset.columns.map((c) => `${c.header} (${c.kind})`).join(', ')}.
        </p>
      </div>
      <IssueLicense session={session} datasetId={datasetId} onDone={licenses.reload} />
      {licenses.error && <Notice tone="bad">{licenses.error}</Notice>}
      {(licenses.data || !licenses.error) && (
        <Licenses session={session} licenses={licenses.data} onChange={licenses.reload} />
      )}
      <PublicChecks session={session} datasetId={datasetId} />
    </div>
  );
}

/** Signs issue_license for a draft (or finds it already on the ledger), then links it. */
async function issueOnChain(
  session: Session,
  signer: ReturnType<typeof useSession>['signer'],
  draft: LicenseStatusView,
): Promise<{ licenseId: number; hash?: string }> {
  let licenseId = pending.get(draft.draftId);
  let hash: string | undefined;
  if (licenseId === undefined) {
    // If an earlier attempt landed but was never linked, the ledger already has it.
    licenseId = await reads.findLicense(draft.datasetId, draft.partner);
  }
  if (licenseId === undefined) {
    const result = await write<number>(session.address, signer, (c) =>
      c.issue_license({
        owner: session.address,
        dataset_id: draft.datasetId,
        partner: draft.partner,
        label: draft.label,
        commitment: hexBuffer(draft.commitment),
        copy_hash: hexBuffer(draft.copyHash),
        canary_count: draft.canaryCount,
      }),
    );
    licenseId = result.value;
    hash = result.hash;
  }
  pending.set(draft.draftId, licenseId);
  await api.confirmLicense(session.token, draft.draftId, licenseId);
  pending.clear(draft.draftId);
  return hash ? { licenseId, hash } : { licenseId };
}

function IssueLicense({
  session,
  datasetId,
  onDone,
}: {
  session: Session;
  datasetId: number;
  onDone: () => void;
}) {
  const { signer } = useSession();
  const [partner, setPartner] = useState('');
  const [label, setLabel] = useState('');
  const [step, setStep] = useState<'idle' | 'prepare' | 'sign'>('idle');
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<{ label: string; licenseId: number; hash?: string }>();

  const labelBytes = byteLength(label.trim());
  const partnerOk = /^G[A-Z2-7]{55}$/.test(partner.trim());
  const valid = partnerOk && labelBytes > 0 && labelBytes <= MAX_LABEL_BYTES;

  async function submit() {
    setError(undefined);
    setDone(undefined);
    setStep('prepare');
    let draft;
    try {
      draft = await api.prepareLicense(session.token, datasetId, partner.trim(), label.trim());
    } catch (e) {
      setError(errorText(e));
      setStep('idle');
      return;
    }
    setStep('sign');
    try {
      setDone({ label: draft.label, ...(await issueOnChain(session, signer, draft)) });
      setPartner('');
      setLabel('');
    } catch (e) {
      setError(`${errorText(e)} The prepared copy is saved: use "Finish issuing" below to retry.`);
    } finally {
      setStep('idle');
      onDone();
    }
  }

  return (
    <div className="card stack">
      <h2>License a copy to a partner</h2>
      <p className="muted">
        LeakTrace makes the partner's own copy: your data plus a few realistic canary rows that
        exist only in that copy. Only a commitment to those canaries goes on the ledger. You never
        get a download button for partner copies: only the partner's own wallet can fetch it.
      </p>
      <div className="grid two">
        <div className="field">
          <label htmlFor="partner">Partner wallet address</label>
          <input
            id="partner"
            type="text"
            value={partner}
            onChange={(e) => setPartner(e.target.value)}
            placeholder="G..."
            spellCheck={false}
          />
          {partner && !partnerOk && (
            <div className="hint">
              A Stellar account address starts with G and has 56 characters.
            </div>
          )}
        </div>
        <div className="field">
          <label htmlFor="label">Label</label>
          <input
            id="label"
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Collections Agency"
          />
          <div className="hint">
            Public on the ledger. {labelBytes}/{MAX_LABEL_BYTES} bytes.
          </div>
        </div>
      </div>
      <div className="row">
        <ActionButton
          onClick={() => void submit()}
          busy={step !== 'idle'}
          disabled={!valid}
          busyLabel={step === 'prepare' ? 'Making the copy...' : 'Waiting for wallet...'}
        >
          Prepare and issue license
        </ActionButton>
      </div>
      {error && <Notice tone="bad">{error}</Notice>}
      {done && (
        <Notice tone="good">
          Licensed to <strong>{done.label}</strong>. <Num of="license" id={done.licenseId} />{' '}
          {done.hash && (
            <>
              Transaction <TxLink hash={done.hash} />.{' '}
            </>
          )}
          The partner can now sign in on the Partner page and claim their copy.
        </Notice>
      )}
    </div>
  );
}

function Licenses({
  session,
  licenses,
  onChange,
}: {
  session: Session;
  licenses: LicenseStatusView[] | undefined;
  onChange: () => void;
}) {
  return (
    <div className="card stack">
      <h2>Licenses</h2>
      {!licenses && <Spinner />}
      {licenses?.length === 0 && <p className="muted">No licenses yet.</p>}
      {licenses?.map((l) => (
        <LicenseRow key={l.draftId} session={session} license={l} onChange={onChange} />
      ))}
    </div>
  );
}

function LicenseRow({
  session,
  license,
  onChange,
}: {
  session: Session;
  license: LicenseStatusView;
  onChange: () => void;
}) {
  const { signer } = useSession();
  const [panel, setPanel] = useState<'none' | 'report' | 'downloads' | 'revoke'>('none');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [revokeTx, setRevokeTx] = useState<string>();
  const [reportId, setReportId] = useState<number | null>();

  const licenseId = license.licenseId;
  useEffect(() => {
    if (licenseId === undefined) return;
    reads
      .reportForLicense(licenseId)
      .then((id) => setReportId(id ?? null))
      .catch(() => setReportId(null));
  }, [licenseId]);

  function finish() {
    setBusy(true);
    setError(undefined);
    issueOnChain(session, signer, license)
      .then(onChange)
      .catch((e: unknown) => setError(errorText(e)))
      .finally(() => setBusy(false));
  }

  function revoke() {
    if (licenseId === undefined) return;
    setBusy(true);
    setError(undefined);
    write<null>(session.address, signer, (c) =>
      c.revoke_license({ owner: session.address, license_id: licenseId }),
    )
      .then((r) => {
        if (r.hash) setRevokeTx(r.hash);
        setPanel('none');
        onChange();
      })
      .catch((e: unknown) => setError(errorText(e)))
      .finally(() => setBusy(false));
  }

  return (
    <div className="card flat stack">
      <div className="row spread">
        <div>
          <h3>
            {license.label} {licenseId !== undefined && <Num of="license" id={licenseId} />}
          </h3>
          <div className="faint">
            Partner <Address value={license.partner} /> ·{' '}
            {plural(license.canaryCount, 'canary', 'canaries')} · commitment{' '}
            <Hash value={license.commitment} />
          </div>
        </div>
        <div className="row">
          <StatusBadge {...(license.status ? { status: license.status } : {})} />
          {license.claimedAt ? (
            <span className="badge">Claimed {formatTime(license.claimedAt)}</span>
          ) : (
            licenseId !== undefined && <span className="badge warn">Not claimed yet</span>
          )}
          {licenseId !== undefined && (
            <span className="badge">{plural(license.downloads ?? 0, 'download')}</span>
          )}
          {reportId && (
            <Link to={`/reports/${reportId}`} className="badge bad">
              Leak reported
            </Link>
          )}
        </div>
      </div>

      {licenseId === undefined ? (
        <div className="row">
          <ActionButton
            variant="secondary"
            busy={busy}
            onClick={finish}
            busyLabel="Waiting for wallet..."
          >
            Finish issuing
          </ActionButton>
          <span className="faint">Prepared but not on the ledger yet.</span>
        </div>
      ) : (
        <div className="row">
          <button
            type="button"
            className="secondary"
            disabled={!license.claimedAt}
            onClick={() => setPanel(panel === 'report' ? 'none' : 'report')}
          >
            {reportId ? 'Add a sighting' : 'Report a leak'}
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => setPanel(panel === 'downloads' ? 'none' : 'downloads')}
          >
            Download log
          </button>
          {license.status === 'Active' && (
            <button
              type="button"
              className="danger"
              onClick={() => setPanel(panel === 'revoke' ? 'none' : 'revoke')}
            >
              Revoke
            </button>
          )}
          {!license.claimedAt && (
            <span className="faint">
              {license.status === 'Revoked'
                ? `Revoked before ${license.label} claimed the copy, so it cannot be reported against them.`
                : `A leak can be reported once ${license.label} signs for this copy. Until then nothing shows they received it.`}
            </span>
          )}
        </div>
      )}
      {panel === 'revoke' && licenseId !== undefined && license.status === 'Active' && (
        <Notice tone="warn">
          <p>
            Revoke {license.label}'s license? The partner can no longer download the copy. This
            cannot be undone. A report can still be filed against it.
          </p>
          <div className="row">
            <ActionButton
              variant="danger"
              busy={busy}
              onClick={revoke}
              busyLabel="Waiting for wallet..."
            >
              Yes, revoke {license.label}'s license
            </ActionButton>
            <button type="button" className="secondary" onClick={() => setPanel('none')}>
              Cancel
            </button>
          </div>
        </Notice>
      )}
      {error && <Notice tone="bad">{error}</Notice>}
      {revokeTx && (
        <Notice tone="good">
          Revoked. Transaction <TxLink hash={revokeTx} />.
        </Notice>
      )}
      {panel === 'report' && licenseId !== undefined && (
        <ReportLeak
          session={session}
          licenseId={licenseId}
          label={license.label}
          {...(reportId ? { reportId } : {})}
          onDone={(id) => {
            setReportId(id);
            onChange();
          }}
        />
      )}
      {panel === 'downloads' && licenseId !== undefined && (
        <Downloads session={session} licenseId={licenseId} />
      )}
    </div>
  );
}

function Downloads({ session, licenseId }: { session: Session; licenseId: number }) {
  const [log, setLog] = useState<DownloadLog[]>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    api
      .downloads(session.token, licenseId)
      .then(setLog)
      .catch((e: unknown) => setError(errorText(e)));
  }, [session.token, licenseId]);
  if (error) return <Notice tone="bad">{error}</Notice>;
  if (!log) return <Spinner />;
  if (log.length === 0)
    return <p className="muted">The partner has not downloaded their copy yet.</p>;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>When</th>
            <th>Wallet</th>
          </tr>
        </thead>
        <tbody>
          {log.map((d, i) => (
            <tr key={i}>
              <td data-label="When">{formatTime(d.at)}</td>
              <td data-label="Wallet">
                <Address value={d.wallet} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ReportLeak({
  session,
  licenseId,
  label,
  reportId,
  onDone,
}: {
  session: Session;
  licenseId: number;
  /** The partner's name. */
  label: string;
  /** The license's report, if it has one: the file then becomes a sighting on it. */
  reportId?: number;
  onDone: (reportId: number) => void;
}) {
  const { signer } = useSession();
  const [file, setFile] = useState<File>();
  const [source, setSource] = useState('');
  const [note, setNote] = useState('');
  const [prep, setPrep] = useState<ReportPrep>();
  const [step, setStep] = useState<'idle' | 'check' | 'sign'>('idle');
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<{
    kind: 'report' | 'sighting';
    reportId: number;
    hash?: string;
  }>();

  const sourceBytes = byteLength(source.trim());
  const noteBytes = byteLength(note.trim());
  const fieldsOk = sourceBytes <= MAX_SOURCE_BYTES && noteBytes <= MAX_NOTE_BYTES;

  async function check() {
    if (!file) return;
    setStep('check');
    setError(undefined);
    setPrep(undefined);
    setResult(undefined);
    try {
      setPrep(await api.prepareReport(session.token, licenseId, file, source.trim(), note.trim()));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setStep('idle');
    }
  }

  async function submit() {
    if (!prep) return;
    setStep('sign');
    setError(undefined);
    try {
      if (prep.mode === 'sighting' && prep.existingReportId !== undefined) {
        const reportId = prep.existingReportId;
        const r = await write<null>(session.address, signer, (c) =>
          c.add_sighting({
            owner: session.address,
            report_id: reportId,
            evidence_hash: hexBuffer(prep.evidenceHash),
            source: prep.source,
          }),
        );
        setResult({ kind: 'sighting', reportId, ...(r.hash ? { hash: r.hash } : {}) });
        onDone(reportId);
      } else {
        const r = await write<number>(session.address, signer, (c) =>
          c.file_report({
            owner: session.address,
            license_id: prep.licenseId,
            salt: hexBuffer(prep.salt),
            digests: prep.digests.map(hexBuffer),
            matched_indices: prep.matchedIndices,
            confidence_bps: prep.confidenceBps,
            evidence_hash: hexBuffer(prep.evidenceHash),
            source: prep.source,
            note: prep.note,
          }),
        );
        setResult({ kind: 'report', reportId: r.value, ...(r.hash ? { hash: r.hash } : {}) });
        onDone(r.value);
      }
      setPrep(undefined);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setStep('idle');
    }
  }

  return (
    <div className="stack divided">
      <h3>
        {reportId ? `Add a sighting to the report on ${label}` : `Report a leak of ${label}'s copy`}
      </h3>
      <p className="muted">
        Upload the leaked file. LeakTrace looks for this license's canaries in it. If they are
        there, your wallet files the proof on the ledger: the license's salt and canary digests are
        revealed so anyone holding the leaked file can check the canaries are in it. Only this
        license's canaries become known. A license has one report; later copies of the leak are
        added to it as sightings.
      </p>
      <FileDrop
        file={file}
        onFile={(f) => (setFile(f), setPrep(undefined))}
        label="Drop the leaked CSV here"
      />
      <div className="field">
        <label htmlFor={`source-${licenseId}`}>Where it was found</label>
        <input
          id={`source-${licenseId}`}
          type="text"
          value={source}
          onChange={(e) => setSource(e.target.value)}
          placeholder="https://paste.example/abc"
        />
        <div className="hint">
          Public. {sourceBytes}/{MAX_SOURCE_BYTES} bytes.
        </div>
      </div>
      {!reportId && (
        <div className="field">
          <label htmlFor={`note-${licenseId}`}>Public note</label>
          <textarea
            id={`note-${licenseId}`}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <div className="hint">
            {noteBytes}/{MAX_NOTE_BYTES} bytes. Keep it factual: it stays on the ledger.
          </div>
        </div>
      )}
      <div className="row">
        <ActionButton
          variant="secondary"
          onClick={() => void check()}
          busy={step === 'check'}
          disabled={!file || !fieldsOk}
          busyLabel="Checking..."
        >
          Check the file
        </ActionButton>
      </div>
      {error && <Notice tone="bad">{error}</Notice>}
      {prep && (
        <div className="card flat stack">
          <p>
            <strong>
              {prep.matched} of {prep.total}
            </strong>{' '}
            of {prep.label}'s canaries are in this file. Confidence {percent(prep.confidenceBps)}.
            Evidence hash <Hash value={prep.evidenceHash} />.
            {prep.revoked && ' The license is revoked; reports are still accepted.'}
          </p>
          {prep.alreadyRecorded ? (
            <Notice tone="info">
              This exact file is already on the report. Nothing to add.{' '}
              <Link to={`/reports/${prep.existingReportId}`}>Open the report</Link>
            </Notice>
          ) : prep.mode === 'sighting' ? (
            <>
              <Notice tone="info">
                {label} already has a report for this copy. A license gets one report, so this file
                will be added to it as a sighting.
              </Notice>
              <div className="row">
                <ActionButton
                  onClick={() => void submit()}
                  busy={step === 'sign'}
                  busyLabel="Waiting for wallet..."
                >
                  Add sighting to the report
                </ActionButton>
              </div>
            </>
          ) : (
            <div className="row">
              <ActionButton
                onClick={() => void submit()}
                busy={step === 'sign'}
                busyLabel="Waiting for wallet..."
              >
                File the report on the ledger
              </ActionButton>
            </div>
          )}
        </div>
      )}
      {result && (
        <Notice tone="good">
          {result.kind === 'report'
            ? `Leak report filed against ${label}.`
            : `Sighting added to the report on ${label}.`}{' '}
          {result.hash && (
            <>
              Transaction <TxLink hash={result.hash} />.{' '}
            </>
          )}
          <Link to={`/reports/${result.reportId}`}>Open the report</Link>
        </Notice>
      )}
    </div>
  );
}

function PublicChecks({ session, datasetId }: { session: Session; datasetId: number }) {
  const [log, setLog] = useState<PublicCheckLog[]>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    api
      .publicChecks(session.token, datasetId)
      .then(setLog)
      .catch((e: unknown) => setError(errorText(e)));
  }, [session.token, datasetId]);
  return (
    <div className="card stack">
      <h2>Public leak checks of this dataset</h2>
      <p className="muted">
        Every public check of a file holding this dataset's rows or canaries is logged here. Many
        checks with small edits can mean someone is probing for canaries: past a daily limit, public
        results for this dataset pause until the next day (UTC).
      </p>
      {error && <Notice tone="bad">{error}</Notice>}
      {!log && !error && <Spinner />}
      {log?.length === 0 && <p className="muted">No public checks yet.</p>}
      {log && log.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>When</th>
                <th>File hash</th>
                <th>Rows</th>
                <th>Licenses matched</th>
              </tr>
            </thead>
            <tbody>
              {log.map((c, i) => (
                <tr key={i}>
                  <td data-label="When">{formatTime(c.at)}</td>
                  <td data-label="File hash">
                    <Hash value={c.fileHash} />
                  </td>
                  <td data-label="Rows">{c.dataRows}</td>
                  <td data-label="Matched">
                    {c.matches.length === 0
                      ? 'None'
                      : c.matches
                          .map(
                            (m) =>
                              `${m.label}: ${m.matched}/${m.total}, ${percent(m.confidenceBps)}`,
                          )
                          .join('; ')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
