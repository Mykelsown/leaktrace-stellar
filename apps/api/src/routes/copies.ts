import { Hono } from 'hono';
import type { AuthService } from '../services/auth.js';
import type { CopyService } from '../services/copies.js';
import { requireSession, type AuthEnv } from './auth.js';
import { parseId } from './util.js';

export function copyRoutes(auth: AuthService, copies: CopyService) {
  const app = new Hono<AuthEnv>();
  app.use('*', requireSession(auth));

  /** Licenses issued to the signed-in wallet. */
  app.get('/', async (c) => c.json(await copies.listForPartner(c.get('session').address)));

  /** One license, with what claim_copy needs (license id and copy hash). */
  app.get('/:licenseId', async (c) =>
    c.json(
      await copies.get(c.get('session').address, parseId(c.req.param('licenseId'), 'licenseId')),
    ),
  );

  /** The partner's copy, served once after the on-chain claim. */
  app.get('/:licenseId/copy', async (c) => {
    const licenseId = parseId(c.req.param('licenseId'), 'licenseId');
    const { filename, bytes } = await copies.download(c.get('session').address, licenseId);
    return c.body(bytes as Uint8Array<ArrayBuffer>, 200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    });
  });

  return app;
}

/** Owner only: who downloaded a license's copy, and when. */
export function downloadLogRoutes(auth: AuthService, copies: CopyService) {
  const app = new Hono<AuthEnv>();
  app.use('*', requireSession(auth));
  app.get('/:licenseId/downloads', async (c) => {
    const licenseId = parseId(c.req.param('licenseId'), 'licenseId');
    return c.json(await copies.listDownloads(c.get('session').address, licenseId));
  });
  return app;
}
