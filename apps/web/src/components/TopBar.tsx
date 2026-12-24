import { useEffect, useRef, useState } from 'react';
import type { Route } from '../lib/router';
import { useSession } from '../lib/session';
import { Address, Link } from './ui';

const NAV: { to: string; label: string; pages: Route['page'][] }[] = [
  { to: '/check', label: 'Leak check', pages: ['check'] },
  { to: '/owner', label: 'Owner', pages: ['owner', 'dataset'] },
  { to: '/partner', label: 'Partner', pages: ['partner'] },
  { to: '/activity', label: 'Activity', pages: ['activity', 'report'] },
];

function WalletButton() {
  const { address, session, connect, disconnect, connecting } = useSession();
  if (!address) {
    return (
      <button
        type="button"
        className="secondary"
        onClick={() => void connect()}
        disabled={connecting}
      >
        {connecting ? 'Connecting...' : 'Connect wallet'}
      </button>
    );
  }
  return (
    <div className="row account">
      <span>
        <Address value={address} link={false} />
        {session && <span className="sr-only"> signed in</span>}
      </span>
      <button type="button" className="secondary" onClick={disconnect}>
        Disconnect
      </button>
    </div>
  );
}

/** The bar at the top. On small screens everything but the logo is behind a menu button. */
export function TopBar({ page }: { page: Route['page'] }) {
  const [open, setOpen] = useState(false);
  const bar = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  // The menu closes on a tap outside it, on Escape, and on the browser's back button.
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const outside = (event: PointerEvent) => {
      if (!bar.current?.contains(event.target as Node)) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      close();
      toggle.current?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    window.addEventListener('popstate', close);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
      window.removeEventListener('popstate', close);
    };
  }, [open]);

  return (
    <header
      className="topbar"
      ref={bar}
      onClick={(event) => {
        if ((event.target as Element).closest('a')) setOpen(false);
      }}
    >
      <div className="topbar-inner">
        <Link to="/" className="logo">
          <img src="/favicon.svg" alt="" width={32} height={32} />
          LeakTrace
        </Link>
        <button
          type="button"
          className="menu-button"
          ref={toggle}
          aria-expanded={open}
          aria-controls="menu"
          aria-label={open ? 'Close menu' : 'Open menu'}
          onClick={() => setOpen(!open)}
        >
          <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
            <path d={open ? 'M5 5l14 14M19 5L5 19' : 'M3 6h18M3 12h18M3 18h18'} />
          </svg>
        </button>
        <div id="menu" className={open ? 'menu open' : 'menu'}>
          <nav className="nav" aria-label="Main">
            {NAV.map((item) => (
              <Link key={item.to} to={item.to} current={item.pages.includes(page)}>
                {item.label}
              </Link>
            ))}
          </nav>
          <span className="network-pill">Testnet</span>
          <WalletButton />
        </div>
      </div>
    </header>
  );
}
