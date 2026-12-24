import { fileHash, toHex } from '@leaktrace/core';
import { useState } from 'react';
import { Art } from '../components/Art';
import { SignInGate } from '../components/SignInGate';
import {
  ActionButton,
  Address,
  Hash,
  Link,
  Notice,
  Num,
  Spinner,
  StatusBadge,
  TxLink,
} from '../components/ui';
import { api, type PartnerLicense, type Session } from '../lib/api';
import { hexBuffer, reads, write } from '../lib/chain';
import { byteLength, formatTime, percent, plural } from '../lib/format';
import { useSession } from '../lib/session';
import { errorText, useLoad } from '../lib/use-load';

const MAX_RESPONSE_BYTES = 280;

export function Partner() {
  return (
    <div className="stack">
      <div className="page-head">
        <Art name="partner" size={230} />
        <h1>Partner</h1>
        <p>
          Get the copies licensed to your wallet. You sign a claim on the ledger first, bound to the
          hash of your exact copy: that is your public receipt. Then download it whenever you need
          it, while the license is active.
        </p>
      </div>
      <SignInGate role="partner">{(session) => <PartnerView session={session} />}</SignInGate>
    </div>
  );
}

function PartnerView({ session }: { session: Session }) {
  const {
    data: licenses,
    error,
    reload: load,
  } = useLoad(() => api.myLicenses(session.token), session.token);

  if (error) return <Notice tone="bad">{error}</Notice>;
  if (!licenses) return <Spinner />;
  if (licenses.length === 0) {
    return (
      <div className="card">
        <p className="muted">
          No licenses have been issued to <Address value={session.address} /> yet. Ask the data
          owner to license a copy to this wallet address.
        </p>
      </div>
    );
  }
  return (
    <div className="stack">
      {licenses.map((l) => (
        <LicenseCard key={l.licenseId} session={session} license={l} onChange={load} />
      ))}
    </div>
  );
}

/** Saves bytes as a file in the browser. */
function saveFile(bytes: Uint8Array, filename: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function LicenseCard({
  session,
  license,
  onChange,
}: {
  session: Session;
  license: PartnerLicense;
  onChange: () => void;
}) {
  const { signer } = useSession();
  const [busy, setBusy] = useState<'claim' | 'download'>();
  const [error, setError] = useState<string>();
  const [claimTx, setClaimTx] = useState<string>();
  const [verified, setVerified] = useState<string>();

  const active = license.status === 'Active';

  async function claim() {
    setBusy('claim');
    setError(undefined);
    try {
      const r = await write<null>(session.address, signer, (c) =>
        c.claim_copy({
          partner: session.address,
          license_id: license.licenseId,
          copy_hash: hexBuffer(license.copyHash),
        }),
      );
      if (r.hash) setClaimTx(r.hash);
      onChange();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(undefined);
    }
  }

  async function download() {
    setBusy('download');
    setError(undefined);
    setVerified(undefined);
    try {
      const { bytes, filename } = await api.downloadCopy(session.token, license.licenseId);
      // Check the file is exactly the one claimed on the ledger before saving it.
      const hash = toHex(fileHash(bytes));
      if (hash !== license.copyHash) {
        setError('The downloaded file does not match the hash on the ledger, so it was not saved.');
        return;
      }
      saveFile(bytes, filename);
      setVerified(filename);
      onChange();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <div className="card stack">
      <div className="row spread">
        <div>
          <h2>
            {license.datasetName} <Num of="license" id={license.licenseId} />
          </h2>
          <p className="muted">
            Licensed to you as <strong>{license.label}</strong> by <Address value={license.owner} />
            . Your copy has {plural(license.canaryCount, 'canary row', 'canary rows')} only you
            received. Copy hash <Hash value={license.copyHash} />.
          </p>
        </div>
        <StatusBadge status={license.status} />
      </div>

      {!license.claimedAt && active && (
        <div className="stack">
          <p>
            Step 1: sign the claim. It records on the ledger that this wallet received the copy with
            the hash above. It can be signed once.
          </p>
          <div className="row">
            <ActionButton
              onClick={() => void claim()}
              busy={busy === 'claim'}
              busyLabel="Waiting for wallet..."
            >
              Claim my copy
            </ActionButton>
          </div>
        </div>
      )}

      {license.claimedAt && (
        <div className="stack">
          <p className="faint">
            Claimed {formatTime(license.claimedAt)}.{' '}
            {license.downloads > 0
              ? `Downloaded ${plural(license.downloads, 'time')}, last ${formatTime(license.lastDownloadedAt ?? 0)}.`
              : 'Not downloaded yet.'}
          </p>
          {active ? (
            <div className="row">
              <ActionButton
                onClick={() => void download()}
                busy={busy === 'download'}
                busyLabel="Downloading..."
              >
                {license.downloads > 0 ? 'Download my copy again' : 'Download my copy'}
              </ActionButton>
            </div>
          ) : (
            <Notice tone="warn">
              This license has been revoked, so the copy is no longer available.
            </Notice>
          )}
        </div>
      )}

      {!license.claimedAt && !active && (
        <Notice tone="warn">This license was revoked before it was claimed.</Notice>
      )}
      {error && <Notice tone="bad">{error}</Notice>}
      {claimTx && (
        <Notice tone="good">
          Claimed. Transaction <TxLink hash={claimTx} />. You can download your copy now.
        </Notice>
      )}
      {verified && (
        <Notice tone="good">
          Saved <strong>{verified}</strong>. Its hash matches the one on the ledger.
        </Notice>
      )}

      <ReportAgainst session={session} licenseId={license.licenseId} />
    </div>
  );
}

/** The report against this license, if any, with its sightings and the partner's reply. */
function ReportAgainst({ session, licenseId }: { session: Session; licenseId: number }) {
  const { signer } = useSession();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string>();
  const [tx, setTx] = useState<string>();
  const loaded = useLoad(async () => {
    const id = await reads.reportForLicense(licenseId);
    if (id === undefined) return { report: null, response: null };
    const [report, response] = await Promise.all([reads.report(id), reads.response(id)]);
    return { report: report ?? null, response: response ?? null };
  }, String(licenseId));
  const report = loaded.data?.report;
  const response = loaded.data?.response;
  const error = actionError ?? loaded.error;

  if (report === undefined) return null;
  if (report === null) return <p className="faint">No leak report against this license.</p>;

  const bytes = byteLength(text.trim());
  async function respond() {
    if (!report) return;
    setBusy(true);
    setActionError(undefined);
    try {
      const r = await write<null>(session.address, signer, (c) =>
        c.respond({ partner: session.address, report_id: report.id, text: text.trim() }),
      );
      if (r.hash) setTx(r.hash);
      loaded.reload();
    } catch (e) {
      setActionError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack divided">
      <Notice tone="bad">
        <strong>A leak report</strong> was filed against this copy on {formatTime(report.filed_at)}:{' '}
        {report.matched_indices.length} of {report.total} canaries found, confidence{' '}
        {percent(report.confidence_bps)}
        {report.sightings.length > 0 &&
          `, ${plural(report.sightings.length, 'later sighting')}`}.{' '}
        <Link to={`/reports/${report.id}`}>Read the report</Link>
      </Notice>
      {response ? (
        <p>
          Your public response ({formatTime(response.responded_at)}): <em>{response.text}</em>
        </p>
      ) : (
        <div className="stack">
          <div className="field">
            <label htmlFor={`respond-${report.id}`}>Your one public response</label>
            <textarea
              id={`respond-${report.id}`}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <div className="hint">
              Shown next to the report permanently. One response only. {bytes}/{MAX_RESPONSE_BYTES}{' '}
              bytes.
            </div>
          </div>
          <div className="row">
            <ActionButton
              onClick={() => void respond()}
              busy={busy}
              disabled={bytes === 0 || bytes > MAX_RESPONSE_BYTES}
              busyLabel="Waiting for wallet..."
            >
              Post response
            </ActionButton>
          </div>
        </div>
      )}
      {error && <Notice tone="bad">{error}</Notice>}
      {tx && (
        <Notice tone="good">
          Response posted. Transaction <TxLink hash={tx} />.
        </Notice>
      )}
    </div>
  );
}
