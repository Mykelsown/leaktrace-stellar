import { Art } from './components/Art';
import { TopBar } from './components/TopBar';
import { Link } from './components/ui';
import { WalletWait } from './components/WalletWait';
import { config, explorerLink } from './config';
import { parseRoute, usePath, type Route } from './lib/router';
import { Activity } from './pages/Activity';
import { Dataset } from './pages/Dataset';
import { Home } from './pages/Home';
import { LeakCheck } from './pages/LeakCheck';
import { Owner } from './pages/Owner';
import { Partner } from './pages/Partner';
import { ReportPage } from './pages/ReportPage';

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
        <div className="card framed gate">
          <Art name="empty" size={230} />
          <div>
            <h1>Page not found</h1>
            <p>
              <Link to="/">Go to the start page</Link>
            </p>
          </div>
        </div>
      );
  }
}

export function App() {
  const route = parseRoute(usePath());
  return (
    <>
      <TopBar page={route.page} />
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
