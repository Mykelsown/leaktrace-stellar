/**
 * The HTTP app. Handlers only parse input and shape output; the work happens in
 * services, and only the data layer touches storage.
 */
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import { secureHeaders } from 'hono/secure-headers';
import type { Config } from './config.js';
import { ApiError } from './errors.js';
import { contractChain, NetworkError, type Chain } from './chain.js';
import { createStore, type EncryptedStore } from './data/index.js';
import { Repo } from './data/repo.js';
import { authRoutes, requireSession } from './routes/auth.js';
import { datasetRoutes } from './routes/datasets.js';
import { copyRoutes, downloadLogRoutes } from './routes/copies.js';
import { leakCheckRoutes, publicCheckLogRoutes } from './routes/leak-check.js';
import { reportSchemaRoutes } from './routes/report-schema.js';
import { licenseRoutes } from './routes/licenses.js';
import { AuthService } from './services/auth.js';
import { DatasetService } from './services/datasets.js';
import { CopyService } from './services/copies.js';
import { LeakCheckService } from './services/leak-check.js';
import { LicenseService } from './services/licenses.js';
import { ReportService } from './services/reports.js';

/** Room for multipart boundaries and form fields around an upload of the maximum size. */
const BODY_OVERHEAD_BYTES = 64 * 1024;

export function tooLarge(maxUploadBytes: number) {
  const mb = Math.floor(maxUploadBytes / 1024 / 1024);
  return { error: { code: 'file_too_large', message: `Files up to ${mb} MB are accepted.` } };
}

export interface Deps {
  config: Config;
  /** Private error log. Defaults to console.error. */
  log?: (message: string, error: unknown) => void;
  /** Clock in Unix seconds, for tests. */
  now?: () => number;
  /** Defaults to the store chosen by STORAGE. */
  store?: EncryptedStore;
  /** Defaults to the contract over RPC. */
  chain?: Chain;
}

export function createApp(deps: Deps): Hono {
  const app = new Hono();
  const log = deps.log ?? ((message, error) => console.error(message, error));

  app.use(
    '*',
    cors({ origin: deps.config.corsOrigins, allowHeaders: ['Authorization', 'Content-Type'] }),
  );
  // Standard hardening headers. Cross-origin reads stay governed by CORS above.
  app.use('*', secureHeaders({ crossOriginResourcePolicy: false }));
  // Refuse oversized requests while they stream in, before anything is buffered.
  app.use(
    '*',
    bodyLimit({
      maxSize: deps.config.maxUploadBytes + BODY_OVERHEAD_BYTES,
      onError: (c) => c.json(tooLarge(deps.config.maxUploadBytes), 413),
    }),
  );

  app.onError((error, c) => {
    if (error instanceof ApiError) {
      return c.json(
        { error: { code: error.code, message: error.message, ...error.details } },
        error.status,
      );
    }
    if (error instanceof HTTPException) {
      const message = error.message || 'The request could not be processed.';
      return c.json({ error: { code: 'bad_request', message } }, error.status);
    }
    log(`${c.req.method} ${c.req.path} failed`, error);
    if (error instanceof NetworkError) {
      return c.json(
        {
          error: {
            code: 'network_unavailable',
            message: 'Could not reach the Stellar network. Please try again in a moment.',
          },
        },
        503,
      );
    }
    return c.json(
      {
        error: { code: 'internal', message: 'Something went wrong on our side. Please try again.' },
      },
      500,
    );
  });

  app.notFound((c) => c.json({ error: { code: 'not_found', message: 'No such endpoint.' } }, 404));

  app.get('/api/health', (c) =>
    c.json({ ok: true, network: deps.config.network, contractId: deps.config.contractId }),
  );

  const now = deps.now ?? (() => Math.floor(Date.now() / 1000));
  const repo = new Repo(deps.store ?? createStore(deps.config));
  const chain = deps.chain ?? contractChain(deps.config);
  const auth = new AuthService(deps.config.sessionSecret, deps.config.appOrigin, now);
  const datasets = new DatasetService(repo, chain, now);
  const licenses = new LicenseService(repo, chain, now);
  const copies = new CopyService(repo, chain, now);
  const leakCheck = new LeakCheckService(
    repo,
    chain,
    {
      perClientPerHour: deps.config.leakChecksPerHour,
      perDatasetPerDay: deps.config.publicChecksPerDatasetPerDay,
    },
    now,
  );
  const reports = new ReportService(repo, chain);
  app.route('/api/auth', authRoutes(auth));
  app.get('/api/me', requireSession(auth), (c) => c.json(c.get('session')));
  app.route('/api/datasets', datasetRoutes(auth, datasets, deps.config.maxUploadBytes));
  app.route('/api/leak-check', leakCheckRoutes(leakCheck, deps.config));
  app.route('/api/reported-licenses', reportSchemaRoutes(reports));
  app.route('/api/owner/datasets', publicCheckLogRoutes(auth, leakCheck));
  app.route('/api/partner/licenses', copyRoutes(auth, copies));
  app.route('/api/owner/licenses', downloadLogRoutes(auth, copies));
  app.route('/api', licenseRoutes(auth, licenses, reports, deps.config.maxUploadBytes));

  return app;
}
