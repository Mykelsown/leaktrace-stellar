import { useEffect, useState } from 'react';
import { Link, Num, Spinner } from '../components/ui';
import { explorerLink } from '../config';
import { reads, type Counts, type Dataset, type License, type Report } from '../lib/chain';
import { formatTime, percent } from '../lib/format';

const STATS = [
  {
    value: '48%',
    text: "of breaches in Verizon's 2026 report involved a third party, up from 30% a year earlier.",
    source: 'Verizon DBIR 2026',
    href: 'https://www.verizon.com/about/news/breach-industry-wide-dbir-finds',
  },
  {
    value: '69%',
    text: "of people affected in Kroll's cases (June 2025 to June 2026) were exposed through a third party.",
    source: 'Kroll 2026',
    href: 'https://www.kroll.com/en/newsroom/7-out-of-10-individuals-hit-by-data-breaches-via-third-party',
  },
  {
    value: '$4.44M',
    text: 'is the average cost of a breach, which takes 241 days to find and contain.',
    source: 'IBM 2025',
    href: 'https://newsroom.ibm.com/2025-07-30-ibm-report-13-of-organizations-reported-breaches-of-ai-models-or-applications,-97-of-which-reported-lacking-proper-ai-access-controls',
  },
  {
    value: '€4M',
    text: "fine for McDonald's Polska over a leak at its processor: the owner pays for the partner's leak.",
    source: 'EDPB',
    href: 'https://www.edpb.europa.eu/news/national-news/2025/polish-sa-administrative-fine-eur-4-022-773-mcdonalds-polska-sp-z-oo-and_it',
  },
];

const STEPS = [
  {
    title: 'Register',
    text: "The owner registers a dataset. Only the file's hash goes on the ledger; the data stays private.",
  },
  {
    title: 'License',
    text: 'Each partner gets their own copy with a few realistic fake rows (canaries). A commitment to them goes on the ledger before release, and the partner signs for their exact copy.',
  },
  {
    title: 'Check',
    text: 'When a file leaks, anyone can drop it on Leak check. The canaries name the copy it came from, even after columns are renamed or values reformatted.',
  },
  {
    title: 'Prove',
    text: 'The owner files the proof. The contract accepts it only if the revealed canaries match the commitment. The partner can reply once. Nobody can edit either.',
  },
];

interface Latest {
  report: Report;
  license?: License;
  dataset?: Dataset;
}

export function Home() {
  const [counts, setCounts] = useState<Counts | null>();
  const [latest, setLatest] = useState<Latest | null>();

  useEffect(() => {
    reads
      .counts()
      .then(async (c) => {
        setCounts(c);
        if (c.reports === 0) return setLatest(null);
        const report = await reads.report(c.reports);
        if (!report) return setLatest(null);
        const license = await reads.license(report.license_id);
        const dataset = license && (await reads.dataset(license.dataset_id));
        setLatest({ report, ...(license ? { license } : {}), ...(dataset ? { dataset } : {}) });
      })
      .catch(() => {
        // Keep the counts if only the latest report could not be read.
        setCounts((c) => c ?? null);
        setLatest(null);
      });
  }, []);

  return (
    <div className="stack">
      <section className="hero">
        <h1>Share data with partners. If it leaks, prove who leaked it.</h1>
        <p>
          When a customer file shared with delivery firms, credit bureaus and vendors turns up for
          sale, every partner says "not us". LeakTrace hides unique canary rows in each partner's
          copy and records who got which copy on Stellar before release, so a leak names its source
          with evidence neither side can edit.
        </p>
        <div className="row">
          <Link to="/check" className="button">
            Check a leaked file
          </Link>
          <Link to="/owner" className="button secondary">
            I own a dataset
          </Link>
          <Link to="/partner" className="button secondary">
            I am a partner
          </Link>
        </div>
      </section>

      <section className="stack">
        <h2>Live on the ledger</h2>
        <div className="grid four">
          {(['datasets', 'licenses', 'reports'] as const).map((key) => (
            <div className="card" key={key}>
              <div className="stat">
                {counts ? counts[key] : counts === null ? 'n/a' : <Spinner />}
              </div>
              <div className="muted">
                {key === 'reports' ? 'verified leak reports' : key} registered
              </div>
            </div>
          ))}
          <div className="card">
            <div className="faint">Contract on Stellar testnet</div>
            <a href={explorerLink.contract()} target="_blank" rel="noreferrer">
              View on stellar.expert
            </a>
          </div>
        </div>
        {latest && (
          <div className="card">
            <div className="faint">Latest verified report</div>
            <h3>
              <Link to={`/reports/${latest.report.id}`}>
                {latest.dataset ? latest.dataset.name : 'Leak report'}
              </Link>
              {latest.license && <> traced to {latest.license.label}</>}{' '}
              <Num of="report" id={latest.report.id} />
            </h3>
            <p className="muted">
              {latest.report.matched_indices.length} of {latest.report.total} canaries found,
              confidence {percent(latest.report.confidence_bps)}, filed{' '}
              {formatTime(latest.report.filed_at)}.
            </p>
          </div>
        )}
      </section>

      <section className="stack">
        <h2>How it works</h2>
        <div className="grid four steps">
          {STEPS.map((s) => (
            <div className="card" key={s.title}>
              <h3>{s.title}</h3>
              <p className="muted">{s.text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="stack">
        <h2>Why it matters</h2>
        <div className="grid four">
          {STATS.map((s) => (
            <div className="card" key={s.source}>
              <div className="stat">{s.value}</div>
              <p className="muted">{s.text}</p>
              <a className="faint" href={s.href} target="_blank" rel="noreferrer">
                {s.source}
              </a>
            </div>
          ))}
        </div>
        <p className="muted">
          The tracing trick already works: in April 2026 Elections Alberta traced a leaked voter
          list to one party's copy using fake names planted in each copy. But the record of who got
          which copy sat in the agency's own files, so the accused side could dispute it. LeakTrace
          puts that record on a public ledger before release.
        </p>
      </section>
    </div>
  );
}
