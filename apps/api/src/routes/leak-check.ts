import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { getConnInfo } from '@hono/node-server/conninfo';
import { Hono, type Context } from 'hono';
import type { Config } from '../config.js';
import type { AuthService } from '../services/auth.js';
import type { LeakCheckService } from '../services/leak-check.js';
import { requireSession, type AuthEnv } from './auth.js';
import { parseId, uploadedFile } from './util.js';

/** Same names as in apps/forwarder/src/worker.ts. */
const PROXY_SECRET_HEADER = 'x-leaktrace-proxy-secret';
const FORWARDED_IP_HEADER = 'x-leaktrace-client-ip';

/** The visitor's address from our own forwarder; undefined unless it proves itself. */
function forwardedIp(c: Context, config: Config): string | undefined {
  const given = c.req.header(PROXY_SECRET_HEADER);
  if (!config.proxySecret || !given) return undefined;
  const hash = (value: string) => createHash('sha256').update(value).digest();
  if (!timingSafeEqual(hash(given), hash(config.proxySecret))) return undefined;
  return c.req.header(FORWARDED_IP_HEADER)?.trim() || undefined;
}

/**
 * An opaque key for the caller: a salted hash of their IP, so raw addresses are never
 * stored. The IP comes from our forwarder when the request proves it came through it, else
 * from the trusted proxy header when one is configured, else from the socket.
 */
export function clientKey(c: Context, config: Config): string {
  let ip = forwardedIp(c, config);
  if (!ip && config.clientIpHeader) {
    ip = c.req.header(config.clientIpHeader)?.split(',')[0]?.trim();
  } else if (!ip) {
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
