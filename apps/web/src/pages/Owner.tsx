import { useState } from 'react';
import { Art } from '../components/Art';
import { SignInGate } from '../components/SignInGate';
import {
  ActionButton,
  FileDrop,
  Hash,
  Link,
  Notice,
  Num,
  OnlyYours,
  Spinner,
  TxLink,
} from '../components/ui';
import { api, ApiError, type DatasetSummary, type Session } from '../lib/api';
import { describeChainError, hexBuffer, write } from '../lib/chain';
import { byteLength, formatTime, plural } from '../lib/format';
import { pending } from '../lib/pending';
import { useSession } from '../lib/session';
import { useLoad } from '../lib/use-load';

const MAX_NAME_BYTES = 64;

export function Owner() {
  return (
    <div className="stack">
      <div className="page-head">
        <Art name="owner" size={230} />
        <h1>Data owner</h1>
        <p>
          Register a dataset, then license a canary-marked copy to each partner. Only the file's
          hash goes on the ledger; the data stays private with the LeakTrace service, encrypted.
        </p>
      </div>
      <SignInGate role="owner">{(session) => <Datasets session={session} />}</SignInGate>
    </div>
  );
}

function Datasets({ session }: { session: Session }) {
  const {
    data: datasets,
    error,
    reload: load,
  } = useLoad(() => api.myDatasets(session.token), session.token);
  const [finished, setFinished] = useState(0);

  return (
    <div className="stack">
      {/* A fresh form once an unfinished upload is finished, so its old error goes away. */}
      <RegisterDataset key={finished} session={session} onDone={load} />
      <div className="card">
        <h2>Your datasets</h2>
        {error && <Notice tone="bad">{error}</Notice>}
        {!datasets && !error && <Spinner />}
        {datasets?.length === 0 && (
          <OnlyYours address={session.address}>
            This wallet has no datasets yet. Register one above.
          </OnlyYours>
        )}
        {datasets && datasets.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Rows</th>
                  <th>File hash</th>
                  <th>Added</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {datasets.map((d) => (
                  <tr key={d.draftId}>
                    <td className="lead">
                      <strong>{d.name}</strong>
                      {d.datasetId && (
                        <>
                          {' '}
                          <Num of="dataset" id={d.datasetId} />
                        </>
                      )}
                    </td>
                    <td data-label="Rows">{d.rowCount}</td>
                    <td data-label="File hash">
                      <Hash value={d.fileHash} />
                    </td>
                    <td className="faint" data-label="Added">
                      {formatTime(d.createdAt)}
                    </td>
                    <td>
                      {d.datasetId ? (
                        <Link to={`/owner/datasets/${d.datasetId}`} className="button secondary">
                          Open
                        </Link>
                      ) : (
                        <FinishRegistration
                          session={session}
                          draft={d}
                          onDone={() => {
                            setFinished((n) => n + 1);
                            load();
                          }}
                        />
                      )}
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

/** Signs register_dataset for a draft, then links the new id to it in the API. */
async function registerOnChain(
  session: Session,
  signer: ReturnType<typeof useSession>['signer'],
  draft: DatasetSummary,
): Promise<{ datasetId: number; hash?: string }> {
  let datasetId = pending.get(draft.draftId);
  let hash: string | undefined;
  if (datasetId === undefined) {
    const result = await write<number>(session.address, signer, (c) =>
      c.register_dataset({
        owner: session.address,
        name: draft.name,
        row_count: draft.rowCount,
        file_hash: hexBuffer(draft.fileHash),
      }),
    );
    datasetId = result.value;
    hash = result.hash;
    pending.set(draft.draftId, datasetId);
  }
  await api.confirmDataset(session.token, draft.draftId, datasetId);
  pending.clear(draft.draftId);
  return hash ? { datasetId, hash } : { datasetId };
}

function RegisterDataset({ session, onDone }: { session: Session; onDone: () => void }) {
  const { signer } = useSession();
  const [name, setName] = useState('');
  const [file, setFile] = useState<File>();
  const [step, setStep] = useState<'idle' | 'upload' | 'sign'>('idle');
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<{ name: string; datasetId: number; hash?: string }>();

  const nameBytes = byteLength(name.trim());
  const valid = file && nameBytes > 0 && nameBytes <= MAX_NAME_BYTES;

  async function submit() {
    if (!file || !valid) return;
    setError(undefined);
    setDone(undefined);
    setStep('upload');
    let draft: DatasetSummary;
    try {
      draft = await api.uploadDataset(session.token, name.trim(), file);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'The upload failed.');
      setStep('idle');
      return;
    }
    setStep('sign');
    try {
      setDone({ name: draft.name, ...(await registerOnChain(session, signer, draft)) });
      setName('');
      setFile(undefined);
    } catch (e) {
      setError(
        `${e instanceof ApiError ? e.message : describeChainError(e)} The upload is saved: use "Finish registering" in the list below to try again.`,
      );
    } finally {
      setStep('idle');
      onDone();
    }
  }

  return (
    <div className="card stack">
      <h2>Register a dataset</h2>
      <p className="muted">
        Upload the clean master CSV (at least 20 rows). Its columns are profiled so each partner's
        canaries match the data's own style. Your wallet then signs one transaction that records the
        file's hash, row count and name on the ledger.
      </p>
      <div className="field">
        <label htmlFor="dataset-name">Dataset name</label>
        <input
          id="dataset-name"
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Loan Applicants 2026"
        />
        <div className="hint">
          Public on the ledger. {nameBytes}/{MAX_NAME_BYTES} bytes.
        </div>
      </div>
      <FileDrop
        file={file}
        onFile={setFile}
        label="Drop the master CSV here, or click to choose it"
      />
      <div className="row">
        <ActionButton
          onClick={() => void submit()}
          busy={step !== 'idle'}
          disabled={!valid}
          busyLabel={step === 'upload' ? 'Uploading and profiling...' : 'Waiting for wallet...'}
        >
          Upload and register
        </ActionButton>
      </div>
      {error && <Notice tone="bad">{error}</Notice>}
      {done && (
        <Notice tone="good">
          <strong>{done.name}</strong> is registered. <Num of="dataset" id={done.datasetId} />{' '}
          {done.hash && (
            <>
              Transaction <TxLink hash={done.hash} />.{' '}
            </>
          )}
          <Link to={`/owner/datasets/${done.datasetId}`}>Open it to license copies.</Link>
        </Notice>
      )}
    </div>
  );
}

function FinishRegistration({
  session,
  draft,
  onDone,
}: {
  session: Session;
  draft: DatasetSummary;
  onDone: () => void;
}) {
  const { signer } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const waiting = pending.get(draft.draftId) !== undefined;
  return (
    <div className="stack" style={{ minWidth: 180 }}>
      <ActionButton
        variant="secondary"
        busy={busy}
        busyLabel="Waiting for wallet..."
        onClick={() => {
          setBusy(true);
          setError(undefined);
          registerOnChain(session, signer, draft)
            .then(onDone)
            .catch((e: unknown) =>
              setError(e instanceof ApiError ? e.message : describeChainError(e)),
            )
            .finally(() => setBusy(false));
        }}
      >
        {waiting ? 'Finish linking' : 'Finish registering'}
      </ActionButton>
      <div className="faint">
        {waiting
          ? 'On the ledger; not linked yet.'
          : `Not on the ledger yet (${plural(draft.columns.length, 'column')}).`}
      </div>
      {error && <Notice tone="bad">{error}</Notice>}
    </div>
  );
}
