import { useRef, useState } from 'react';
import cages from '../assets/cages.webp';
import heroStill from '../assets/hero-still.webp';
import hero from '../assets/hero.webp';
import trace from '../assets/trace.webp';
import { Art } from '../components/Art';
import { Link, Num, Spinner } from '../components/ui';
import { explorerLink } from '../config';
import { reads, type Counts, type Dataset, type License, type Report } from '../lib/chain';
import { formatTime, percent } from '../lib/format';
import { useRefresh } from '../lib/use-refresh';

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
    art: 'register',
    text: "The owner registers a dataset. Only the file's hash goes on the ledger; the data stays private.",
  },
  {
    title: 'License',
    art: 'license',
    text: 'Each partner gets their own copy with a few realistic fake rows (canaries). A commitment to them goes on the ledger before release, and the partner signs for their exact copy.',
  },
  {
    title: 'Check',
    art: 'check',
    text: 'When a file leaks, anyone can drop it on Leak check. The canaries name the copy it came from, even after columns are renamed or values reformatted.',
  },
  {
    title: 'Prove',
    art: 'prove',
    text: 'The owner files the proof. The contract accepts it only if the revealed canaries match the commitment. The partner can reply once. Nobody can edit either.',
  },
] as const;

interface Latest {
  report: Report;
  license?: License;
  dataset?: Dataset;
}

export function Home() {
  const [counts, setCounts] = useState<Counts | null>();
  const [latest, setLatest] = useState<Latest | null>();

  // New records appear by themselves. A failed refresh keeps what is already on screen.
  const shownReport = useRef(0);
  useRefresh(async () => {
    try {
      const c = await reads.counts();
      setCounts(c);
      if (c.reports === 0) return setLatest(null);
      if (c.reports === shownReport.current) return;
      const report = await reads.report(c.reports);
      if (!report) return;
      const license = await reads.license(report.license_id);
      const dataset = license && (await reads.dataset(license.dataset_id));
      setLatest({ report, ...(license ? { license } : {}), ...(dataset ? { dataset } : {}) });
      shownReport.current = c.reports;
    } catch {
      setCounts((c) => c ?? null);
      setLatest((l) => l ?? null);
    }
  });

  return (
    <div className="home">
      <section className="hero">
        <div>
          <h1>
            Share data with partners. If it leaks, <mark>prove who leaked it.</mark>
          </h1>
          <p>
            When a customer file turns up for sale, every partner says "not us". LeakTrace hides
            unique canary rows in each partner's copy and records who got which copy on Stellar
            before release, so a leak names its source with evidence neither side can edit.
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
        </div>
        {/* The canary looks round now and then, unless the person asks for less motion. */}
        <picture>
          <source srcSet={heroStill} media="(prefers-reduced-motion: reduce)" />
          <img
            src={hero}
            alt="A canary perched beside an open brass cage, on two leather ledgers"
            width={960}
            height={1244}
            fetchPriority="high"
          />
        </picture>
      </section>

      <section className="card framed ledger" aria-label="Live on the ledger">
        <div>
          <div className="counts">
            {(['datasets', 'licenses', 'reports'] as const).map((key) => (
              <div key={key}>
                <div className="stat">
                  {counts ? counts[key] : counts === null ? 'n/a' : <Spinner />}
                </div>
                <div className="muted">{key === 'reports' ? 'verified leak reports' : key}</div>
              </div>
            ))}
          </div>
          <p className="muted totals">Totals across all owners and partners</p>
        </div>
        <div className="latest">
          {latest ? (
            <>
              <h2>
                <Link to={`/reports/${latest.report.id}`}>
                  {latest.dataset ? latest.dataset.name : 'Leak report'}
                </Link>
                {latest.license && <> traced to {latest.license.label}</>}{' '}
                <Num of="report" id={latest.report.id} />
              </h2>
              <p className="muted">
                Latest verified report: {latest.report.matched_indices.length} of{' '}
                {latest.report.total} canaries found, confidence{' '}
                {percent(latest.report.confidence_bps)}, filed {formatTime(latest.report.filed_at)}.
              </p>
            </>
          ) : (
            <h2>Live on the ledger</h2>
          )}
          <a href={explorerLink.contract()} target="_blank" rel="noreferrer">
            View the contract on stellar.expert
          </a>
        </div>
      </section>

      <section className="band">
        <h2 className="section-title">How it works</h2>
        <ol className="steps">
          {STEPS.map((s) => (
            <li key={s.title}>
              <Art name={s.art} size={200} />
              <h3>{s.title}</h3>
              <p>{s.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section>
        <img
          className="cages"
          src={cages}
          alt="Five brass birdcages on a rail. Four hold a canary. The fifth is open and its canary is out"
          width={2400}
          height={947}
          loading="lazy"
        />
        <div className="why">
          <h2 className="section-title">Partners are where the data gets out</h2>
          <dl className="facts">
            {STATS.map((s) => (
              <div key={s.source}>
                <dt className="stat">{s.value}</dt>
                <dd>
                  {s.text}{' '}
                  <a href={s.href} target="_blank" rel="noreferrer">
                    {s.source}
                  </a>
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="card deep framed proof">
        <div>
          <h2 className="section-title">The trick already works. The record did not.</h2>
          <p>
            In April 2026 Elections Alberta traced a leaked voter list to one party's copy using
            fake names planted in each copy. But the record of who got which copy sat in the
            agency's own files, so the accused side could dispute it. LeakTrace puts that record on
            a public ledger before release.
          </p>
          <Link to="/check" className="button">
            Check a leaked file
          </Link>
        </div>
        <img
          src={trace}
          alt="A magnifying glass over an open ledger, held on the one gold row"
          width={1100}
          height={692}
          loading="lazy"
        />
      </section>
    </div>
  );
}
