import { Address, Link } from './components/ui';
import { WalletWait } from './components/WalletWait';
import { config, explorerLink } from './config';
import { parseRoute, usePath, type Route } from './lib/router';
import { useSession } from './lib/session';
import { Activity } from './pages/Activity';
import { Dataset } from './pages/Dataset';
import { Home } from './pages/Home';
import { LeakCheck } from './pages/LeakCheck';
import { Owner } from './pages/Owner';
import { Partner } from './pages/Partner';
import { ReportPage } from './pages/ReportPage';

const NAV: { to: string; label: string; pages: Route['page'][] }[] = [
  { to: '/check', label: 'Leak check', pages: ['check'] },
  { to: '/owner', label: 'Owner', pages: ['owner', 'dataset'] },
  { to: '/partner', label: 'Partner', pages: ['partner'] },
  { to: '/activity', label: 'Activity', pages: ['activity', 'report'] },
];

function Page({ route }: { route: Route }) {
  switch (route.page) {
    case 'home':
      return <Home />;
    case 'check':
      return <LeakCheck />;
    case 'owner':
      return <Owner />;
    case 'dataset':
      return <Dataset datasetId={route.datasetId} />;
    case 'partner':
      return <Partner />;
    case 'report':
      return <ReportPage reportId={route.reportId} />;
    case 'activity':
      return <Activity />;
    default:
      return (
        <div className="card">
          <h1>Page not found</h1>
          <p>
            <Link to="/">Go to the start page</Link>
          </p>
        </div>
      );
  }
}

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

/** Bends what passes behind the top bar, like thick glass. Only Chromium can do this. */
function LiquidGlass() {
  if (!('userAgentData' in navigator)) return null;
  return (
    <>
      <style>{`.topbar-inner {
        background: linear-gradient(180deg, rgb(255 255 255 / 0.8), rgb(255 255 255 / 0.58));
        backdrop-filter: url(#liquid) blur(5px) saturate(1.6);
      }`}</style>
      <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
        <filter id="liquid" colorInterpolationFilters="sRGB">
          <feTurbulence type="fractalNoise" baseFrequency="0.006 0.02" numOctaves="1" seed="4" />
          <feGaussianBlur stdDeviation="3" result="ripple" />
          <feDisplacementMap in="SourceGraphic" in2="ripple" scale="46" yChannelSelector="G" />
        </filter>
      </svg>
    </>
  );
}

export function App() {
  const route = parseRoute(usePath());
  return (
    <>
      <LiquidGlass />
      <header className="topbar">
        <div className="topbar-inner">
          <Link to="/" className="logo">
            <img src="/favicon.png" alt="" width={34} height={34} />
            LeakTrace
          </Link>
          <nav className="nav" aria-label="Main">
            {NAV.map((item) => (
              <Link key={item.to} to={item.to} current={item.pages.includes(route.page)}>
                {item.label}
              </Link>
            ))}
          </nav>
          <span className="network-pill">Testnet</span>
          <WalletButton />
        </div>
      </header>
      <main>
        <Page route={route} />
      </main>
      <footer>
        <div className="inner">
          <span>LeakTrace: canary-based leak attribution on Stellar.</span>
          <a href={explorerLink.contract()} target="_blank" rel="noreferrer" className="mono">
            {config.contractId.slice(0, 8)}...{config.contractId.slice(-6)}
          </a>
        </div>
      </footer>
      <WalletWait />
    </>
  );
}
