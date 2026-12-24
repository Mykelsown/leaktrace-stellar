import type { ReactNode } from 'react';
import type { Session } from '../lib/api';
import { useSession } from '../lib/session';
import { Art } from './Art';
import { ActionButton, Address, Notice } from './ui';

/** Shows its children only to a signed-in wallet; otherwise explains and offers sign-in. */
export function SignInGate({
  role,
  children,
}: {
  role: string;
  children: (session: Session) => ReactNode;
}) {
  const { address, session, signIn, signingIn, error } = useSession();
  if (session) return <>{children(session)}</>;
  return (
    <div className="card framed gate">
      <Art name="signin" size={210} />
      <div className="stack">
        <h2>Sign in with your wallet</h2>
        <p className="muted">
          The {role} view needs to know which wallet you are. Your wallet will show a short sign-in
          message naming this website. Signing it costs nothing and sends no transaction.
        </p>
        {address && (
          <p className="faint">
            Connected wallet: <Address value={address} />
          </p>
        )}
        <div className="row">
          <ActionButton
            onClick={() => void signIn()}
            busy={signingIn}
            busyLabel="Waiting for wallet..."
          >
            {address ? 'Sign in' : 'Connect wallet and sign in'}
          </ActionButton>
        </div>
        {error && <Notice tone="bad">{error}</Notice>}
      </div>
    </div>
  );
}
