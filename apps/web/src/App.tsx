import { Link } from './components/ui';
import { config, explorerLink } from './config';
import { parseRoute, usePath, type Route } from './lib/router';

const NAV: { to: string; label: string; pages: Route['page'][] }[] = [];

function Page({ route }: { route: Route }) {
  switch (route.page) {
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

export function App() {
  const route = parseRoute(usePath());
  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <Link to="/" className="logo">
            <img src="/favicon.svg" alt="" width={26} height={26} />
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
    </>
  );
}
