import { fileHash, toHex, verifyReport, type VerifyResult } from '@leaktrace/core';
import { useState } from 'react';
import { api } from '../lib/api';
import { bytesHex, type Report } from '../lib/chain';
import { errorText } from '../lib/use-load';
import { FileDrop, Link, Notice, Spinner } from './ui';

interface Checked extends VerifyResult {
  hash: string;
}

const positions = (indices: readonly number[]) => indices.map((i) => i + 1).join(', ');

/**
 * Checks the report against the leaked file in this browser. The salt and digests come from
 * the ledger; the service only names the columns, which cannot create a match. The file is
 * never uploaded.
 */
export function VerifyReport({ report }: { report: Report }) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [checked, setChecked] = useState<Checked>();

  async function check(chosen: File) {
    setFile(chosen);
    setBusy(true);
    setError(undefined);
    setChecked(undefined);
    try {
      const [bytes, { columns }] = await Promise.all([
        chosen.arrayBuffer().then((b) => new Uint8Array(b)),
        api.reportSchema(report.license_id),
      ]);
      // Let the spinner appear before the hashing takes over the page.
      await new Promise((resolve) => setTimeout(resolve, 30));
      const result = verifyReport({
        file: bytes,
        columns,
        salt: report.salt,
        digests: report.digests,
      });
      setChecked({ ...result, hash: toHex(fileHash(bytes)) });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card stack">
      <h2>Verify this yourself</h2>
      <p className="muted">
        If you have the leaked file, you do not have to trust us. Your browser hashes every row with
        the salt stored in this report and looks for the canary digests stored beside it, both read
        from the Stellar ledger. The file stays on your device.
      </p>
      {!open ? (
        <div className="row">
          <button type="button" onClick={() => setOpen(true)}>
            Verify this yourself
          </button>
        </div>
      ) : (
        <FileDrop
          file={file}
          onFile={(f) => void check(f)}
          label="Drop the leaked CSV here, or click to choose it"
        />
      )}
      {busy && <Spinner />}
      {error && <Notice tone="bad">{error}</Notice>}
      {checked && <Outcome report={report} checked={checked} />}
      <p className="faint">
        A digest covers a whole row, so this check misses a canary if any of its values was changed,
        and finds nothing if a column was deleted. LeakTrace's own{' '}
        <Link to="/check">leak check</Link> can still trace such a file. Only this license's
        canaries become known: every other license has its own salt.
      </p>
    </div>
  );
}

function Outcome({ report, checked }: { report: Report; checked: Checked }) {
  const { found, hash } = checked;
  const claimed = report.matched_indices;
  const missing = claimed.filter((i) => !found.includes(i));
  const which =
    hash === bytesHex(report.evidence_hash)
      ? 'This is the exact file the report names.'
      : report.sightings.some((s) => bytesHex(s.evidence_hash) === hash)
        ? 'This is the exact file of one of the later sightings.'
        : checked.missingColumns
          ? 'This is not the exact file the report names.'
          : 'This is not the exact file the report names, but its rows can still be checked.';
  return (
    <Notice tone={found.length === 0 ? 'warn' : missing.length === 0 ? 'good' : 'info'}>
      <p>
        <strong>
          {found.length} of {report.digests.length} canary digests found in this file
        </strong>
        {found.length > 0 &&
          ` (${found.length === 1 ? 'position' : 'positions'} ${positions(found)})`}
        .
      </p>
      <p>
        The report claims {claimed.length} of {report.total} (positions {positions(claimed)}).{' '}
        {found.length === 0
          ? checked.missingColumns
            ? 'This file has fewer columns than the original, so whole rows cannot be hashed.'
            : 'None could be confirmed from this file.'
          : missing.length === 0
            ? 'Every one of them is confirmed.'
            : `Not confirmed from this file: ${positions(missing)}.`}
      </p>
      <p>{which}</p>
    </Notice>
  );
}
