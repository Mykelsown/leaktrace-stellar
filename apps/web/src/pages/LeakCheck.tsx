import { useState } from 'react';
import { Art } from '../components/Art';
import {
  ActionButton,
  Address,
  Confidence,
  FileDrop,
  Hash,
  Link,
  Notice,
  Num,
} from '../components/ui';
import { api, ApiError, type PublicLeakCheck } from '../lib/api';
import { percent, plural } from '../lib/format';
import { loadSample, sample as seededSample, type Sample } from '../lib/sample';

const KIND_LABEL: Record<string, string> = {
  name: 'name',
  phone: 'phone',
  email: 'email',
  date: 'date',
  amount: 'amount',
  category: 'category',
  id: 'ID',
  text: 'text',
};

export function LeakCheck({ sample = seededSample }: { sample?: Sample | undefined }) {
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<PublicLeakCheck>();

  async function check(target: () => Promise<File>) {
    setBusy(true);
    setError(undefined);
    setResult(undefined);
    try {
      const chosen = await target();
      setFile(chosen);
      setResult(await api.leakCheck(chosen));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'The check failed. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <div className="page-head">
        <Art name="check" size={230} />
        <h1>Leak check</h1>
        <p>
          Drop a leaked CSV to see whose copy it came from. No wallet needed. The file is checked
          for the hidden canary rows planted in each partner's copy, even if columns were renamed,
          reordered or translated, the header removed, values reformatted or rows dropped. The file
          is not stored: only its hash is kept.
        </p>
      </div>

      <div className="card stack">
        <FileDrop file={file} onFile={(f) => (setFile(f), setResult(undefined))} />
        <div className="row">
          <ActionButton
            onClick={() => file && void check(async () => file)}
            busy={busy}
            disabled={!file}
            busyLabel="Checking..."
          >
            Check this file
          </ActionButton>
        </div>
        {sample && (
          <div className="row">
            <span className="muted">No file to hand?</span>
            <ActionButton
              variant="secondary"
              disabled={busy}
              onClick={() => void check(() => loadSample(sample))}
            >
              Try the sample leak
            </ActionButton>
            <a href={sample.url} download="sample-leak.csv">
              Download sample leak
            </a>
            <span className="faint">
              Invented data: a disguised copy of one partner's {sample.dataset} file.
              {sample.reportId !== undefined && (
                <>
                  {' '}
                  <Link to={`/reports/${sample.reportId}`}>See its leak report</Link>.
                </>
              )}
            </span>
          </div>
        )}
        {error && <Notice tone="bad">{error}</Notice>}
      </div>

      {result && <CheckResult result={result} />}
    </div>
  );
}

function CheckResult({ result }: { result: PublicLeakCheck }) {
  return (
    <div className="stack">
      <p className="faint">
        Checked {plural(result.dataRows, 'row')} against{' '}
        {plural(result.datasetsChecked, 'registered dataset')}. File hash{' '}
        <Hash value={result.fileHash} />
      </p>

      {result.matches.length === 0 && result.paused.length === 0 && (
        <Notice tone="good">
          No canaries found. This file does not trace back to any licensed copy registered here.
        </Notice>
      )}

      {result.paused.map((p) => (
        <Notice tone="warn" key={p.datasetId}>
          Public results for <strong>{p.datasetName}</strong> are paused for today: this dataset has
          had many public checks, which can be a sign of someone probing for its canaries. The
          dataset's owner can see every check. Try again tomorrow (UTC), or ask the owner.
        </Notice>
      ))}

      {result.matches.map((m) => (
        <div className="card framed verdict" key={m.licenseId}>
          <div className="row spread">
            <div>
              <h2>Traced to {m.label}</h2>
              <p className="muted">
                Their copy of <strong>{m.datasetName}</strong>, partner wallet{' '}
                <Address value={m.partner} /> <Num of="license" id={m.licenseId} />
              </p>
            </div>
            <div className="score">
              <div className="stat">{percent(m.confidenceBps)}</div>
              <div className="faint">confidence</div>
            </div>
          </div>
          <Confidence bps={m.confidenceBps} />
          <p style={{ marginTop: '0.75rem' }}>
            <strong>
              {m.matched} of {m.total}
            </strong>{' '}
            canaries from this partner's copy are in the file. Each canary exists only in the copy
            licensed to this partner.
          </p>
          <details>
            <summary>Column mapping used</summary>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Leaked column</th>
                    <th>Matched to</th>
                    <th>Kind</th>
                  </tr>
                </thead>
                <tbody>
                  {m.mapping.map((c) => (
                    <tr key={c.leakedColumn}>
                      <td data-label="Leaked column">
                        {c.leakedHeader ? (
                          <code>{c.leakedHeader}</code>
                        ) : (
                          `Column ${c.leakedColumn + 1}`
                        )}
                      </td>
                      <td data-label="Matched to">
                        <code>{c.masterHeader}</code>
                      </td>
                      <td data-label="Kind">{KIND_LABEL[c.kind] ?? c.kind}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </div>
      ))}
    </div>
  );
}
