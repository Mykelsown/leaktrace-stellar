/**
 * Who is using the app: the connected wallet, and an API session proved by a signed
 * sign-in message (SEP-53). The session token lives in sessionStorage only, so it ends
 * with the browser tab and is never shared across sites.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { api, SESSION_REJECTED, type Session } from './api';
import type { Signer } from './chain';

/** The wallet kit is large, so it loads only when someone uses a wallet. */
const loadWallet = () => import('./wallet').then((m) => m.wallet);

const lazySigner: Signer = async (xdr, opts) => (await loadWallet()).signTransaction(xdr, opts);

const STORAGE_KEY = 'leaktrace.session';

function loadSession(): Session | undefined {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    const session = raw ? (JSON.parse(raw) as Session) : undefined;
    return session && session.expiresAt > Date.now() / 1000 + 60 ? session : undefined;
  } catch {
    return undefined;
  }
}

export interface SessionState {
  /** The connected wallet, if any. */
  address?: string;
  /** A signed-in API session for that wallet, if any. */
  session?: Session;
  connecting: boolean;
  signingIn: boolean;
  error?: string;
  connect: () => Promise<string | undefined>;
  signIn: () => Promise<Session | undefined>;
  disconnect: () => void;
  signer: Signer;
}

const SessionContext = createContext<SessionState | undefined>(undefined);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | undefined>(loadSession);
  const [address, setAddress] = useState<string | undefined>(session?.address);
  const [connecting, setConnecting] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (session) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    else sessionStorage.removeItem(STORAGE_KEY);
  }, [session]);

  // An expired or revoked token: forget it, so the sign-in card shows again.
  useEffect(() => {
    const onRejected = (event: Event) => {
      const token = (event as CustomEvent<string>).detail;
      setSession((current) => (current?.token === token ? undefined : current));
    };
    window.addEventListener(SESSION_REJECTED, onRejected);
    return () => window.removeEventListener(SESSION_REJECTED, onRejected);
  }, []);

  const connect = useCallback(async () => {
    setConnecting(true);
    setError(undefined);
    try {
      const next = await (await loadWallet()).connect();
      setAddress(next);
      // A session belongs to one wallet; switching wallets ends it.
      setSession((current) => (current?.address === next ? current : undefined));
      return next;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not connect the wallet.');
      return undefined;
    } finally {
      setConnecting(false);
    }
  }, []);

  const signIn = useCallback(async () => {
    setSigningIn(true);
    setError(undefined);
    try {
      const wallet = await loadWallet();
      const who = address ?? (await wallet.connect());
      setAddress(who);
      const { challenge, message } = await api.challenge(who);
      const signature = await wallet.signMessage(message, who);
      const next = await api.verify(challenge, signature);
      setSession(next);
      return next;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sign-in failed.');
      return undefined;
    } finally {
      setSigningIn(false);
    }
  }, [address]);

  const disconnect = useCallback(() => {
    void loadWallet().then((w) => w.disconnect());
    setSession(undefined);
    setAddress(undefined);
    setError(undefined);
  }, []);

  const value = useMemo<SessionState>(
    () => ({
      ...(address ? { address } : {}),
      ...(session && session.address === address ? { session } : {}),
      connecting,
      signingIn,
      ...(error ? { error } : {}),
      connect,
      signIn,
      disconnect,
      signer: lazySigner,
    }),
    [address, session, connecting, signingIn, error, connect, signIn, disconnect],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionState {
  const state = useContext(SessionContext);
  if (!state) throw new Error('useSession must be used inside SessionProvider');
  return state;
}
