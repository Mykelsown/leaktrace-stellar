import { useId, useRef, useState, type ReactNode } from 'react';
import { explorerLink } from '../config';
import { formatBytes, shortAddress, shortHash } from '../lib/format';
import { navigate } from '../lib/router';

/** An in-app link that changes page without reloading. */
export function Link({
  to,
  children,
  className,
  current,
}: {
  to: string;
  children: ReactNode;
  className?: string;
  current?: boolean;
}) {
  return (
    <a
      href={to}
      className={className}
      aria-current={current ? 'page' : undefined}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
        event.preventDefault();
        navigate(to);
      }}
    >
      {children}
    </a>
  );
}

/** A record's number on the ledger, small beside its name. */
export function Num({ of, id }: { of: 'dataset' | 'license' | 'report'; id: number }) {
  return (
    <span className="num">
      {of} #{id}
    </span>
  );
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <span role="status">
      <span className="spinner" aria-hidden="true" /> <span className="sr-only">{label}</span>
    </span>
  );
}

export function Notice({
  tone = 'info',
  children,
}: {
  tone?: 'info' | 'good' | 'warn' | 'bad';
  children: ReactNode;
}) {
  return (
    <div className={`notice ${tone}`} role={tone === 'bad' ? 'alert' : undefined}>
      {children}
    </div>
  );
}

/** A button that shows progress while its action runs. */
export function ActionButton({
  onClick,
  busy,
  disabled,
  children,
  variant,
  busyLabel,
}: {
  onClick: () => void;
  busy?: boolean;
  disabled?: boolean;
  children: ReactNode;
  variant?: 'secondary' | 'danger';
  busyLabel?: string;
}) {
  return (
    <button type="button" className={variant} onClick={onClick} disabled={busy || disabled}>
      {busy ? (
        <>
          <span className="spinner" aria-hidden="true" /> {busyLabel ?? 'Working...'}
        </>
      ) : (
        children
      )}
    </button>
  );
}

export function Address({ value, link = true }: { value: string; link?: boolean }) {
  const text = (
    <span className="mono" title={value}>
      {shortAddress(value)}
    </span>
  );
  if (!link) return text;
  return (
    <a href={explorerLink.account(value)} target="_blank" rel="noreferrer" title={value}>
      <span className="mono">{shortAddress(value)}</span>
    </a>
  );
}

/** For an empty owner or partner page: whose records it shows, what to do, and where the rest are. */
export function OnlyYours({ address, children }: { address: string; children: ReactNode }) {
  return (
    <>
      <p className="muted">
        This page shows only your wallet's records. You are signed in as <Address value={address} />
        . {children}
      </p>
      <p className="muted">
        Recent records from every wallet are public on the <Link to="/activity">Activity page</Link>
        .
      </p>
    </>
  );
}

export function Hash({ value }: { value: string }) {
  return (
    <span className="mono" title={value}>
      {shortHash(value)}
    </span>
  );
}

export function TxLink({ hash, children }: { hash: string; children?: ReactNode }) {
  return (
    <a href={explorerLink.tx(hash)} target="_blank" rel="noreferrer">
      {children ?? <span className="mono">{shortHash(hash)}</span>}
    </a>
  );
}

export function StatusBadge({ status }: { status?: 'Active' | 'Revoked' }) {
  if (!status) return <span className="badge warn">Not on ledger yet</span>;
  return <span className={`badge ${status === 'Active' ? 'good' : 'bad'}`}>{status}</span>;
}

/** Drag-and-drop or click to choose one CSV file. */
export function FileDrop({
  file,
  onFile,
  label = 'Drop a CSV file here, or click to choose one',
}: {
  file: File | undefined;
  onFile: (file: File) => void;
  label?: string;
}) {
  const [active, setActive] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  return (
    <div
      className={`dropzone${active ? ' active' : ''}`}
      role="button"
      tabIndex={0}
      aria-describedby={id}
      onClick={() => input.current?.click()}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          input.current?.click();
        }
      }}
      onDragOver={(event) => {
        event.preventDefault();
        setActive(true);
      }}
      onDragLeave={() => setActive(false)}
      onDrop={(event) => {
        event.preventDefault();
        setActive(false);
        const dropped = event.dataTransfer.files[0];
        if (dropped) onFile(dropped);
      }}
    >
      <input
        ref={input}
        type="file"
        accept=".csv,text/csv"
        onChange={(event) => {
          const chosen = event.target.files?.[0];
          if (chosen) onFile(chosen);
          event.target.value = '';
        }}
      />
      <div id={id}>
        {file ? (
          <>
            <strong>{file.name}</strong> <span className="faint">({formatBytes(file.size)})</span>
            <div className="faint">Click or drop to choose another file</div>
          </>
        ) : (
          label
        )}
      </div>
    </div>
  );
}

export function Confidence({ bps }: { bps: number }) {
  return (
    <div className="meter" aria-hidden="true">
      <span style={{ width: `${Math.min(100, bps / 100)}%` }} />
    </div>
  );
}
