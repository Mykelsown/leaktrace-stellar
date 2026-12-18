import { createHmac } from 'node:crypto';
import { getConnInfo } from '@hono/node-server/conninfo';
import { Hono, type Context } from 'hono';
import type { Config } from '../config.js';
import type { AuthService } from '../services/auth.js';
import type { LeakCheckService } from '../services/leak-check.js';
import { requireSession, type AuthEnv } from './auth.js';
import { parseId, uploadedFile } from './util.js';

/**
 * An opaque key for the caller: a salted hash of their IP, so raw addresses are never
 * stored. The IP comes from the trusted proxy header when one is configured, else from
 * the socket.
 */
export function clientKey(c: Context, config: Config): string {
  let ip: string | undefined;
  if (config.clientIpHeader) {
    ip = c.req.header(config.clientIpHeader)?.split(',')[0]?.trim();
  } else {
    try {
      ip = getConnInfo(c).remote.address;
    } catch {
      ip = undefined;
    }
  }
  return createHmac('sha256', config.sessionSecret)
    .update(`leaktrace client v1:${ip || 'unknown'}`)
    .digest('hex')
    .slice(0, 32);
}

/** Public: no wallet needed. */
export function leakCheckRoutes(leakCheck: LeakCheckService, config: Config) {
  const app = new Hono();
  app.post('/', async (c) => {
    const { bytes } = await uploadedFile(c, 'file', config.maxUploadBytes);
    return c.json(await leakCheck.check(bytes, clientKey(c, config)));
  });
  return app;
}

/** Owner only: public checks that touched one of their datasets. */
export function publicCheckLogRoutes(auth: AuthService, leakCheck: LeakCheckService) {
  const app = new Hono<AuthEnv>();
  app.use('*', requireSession(auth));
  app.get('/:datasetId/public-checks', async (c) => {
    const datasetId = parseId(c.req.param('datasetId'), 'datasetId');
    return c.json(await leakCheck.listForOwner(c.get('session').address, datasetId));
  });
  return app;
}
