import { Hono } from 'hono';
import { badRequest } from '../errors.js';
import type { AuthService } from '../services/auth.js';
import type { LicenseService } from '../services/licenses.js';
import type { ReportService } from '../services/reports.js';
import { requireSession, type AuthEnv } from './auth.js';
import { jsonBody, parseDraftId, parseId, uploadedFile } from './util.js';

export function licenseRoutes(
  auth: AuthService,
  licenses: LicenseService,
  reports: ReportService,
  maxUploadBytes: number,
) {
  const app = new Hono<AuthEnv>();
  // Mounted at /api, so sign-in is required on these paths only, not on every /api route.
  const session = requireSession(auth);
  app.use('/datasets/*', session);
  app.use('/licenses/*', session);

  /** Prepare a license for a partner: canaries, copy, and the values to sign. */
  app.post('/datasets/:datasetId/licenses', async (c) => {
    const datasetId = parseId(c.req.param('datasetId'), 'datasetId');
    const { partner, label } = await jsonBody(c);
    if (typeof partner !== 'string')
      throw badRequest('invalid_partner', "Send the partner's wallet address.");
    if (typeof label !== 'string') throw badRequest('invalid_label', 'Give the license a label.');
    return c.json(
      await licenses.createDraft(c.get('session').address, datasetId, partner.trim(), label),
      201,
    );
  });

  app.get('/datasets/:datasetId/licenses', async (c) => {
    const datasetId = parseId(c.req.param('datasetId'), 'datasetId');
    return c.json(await licenses.listForDataset(c.get('session').address, datasetId));
  });

  /** After issue_license lands: link the draft to its on-chain id. */
  app.post('/licenses/drafts/:draftId/confirm', async (c) => {
    const draftId = parseDraftId(c.req.param('draftId'));
    const licenseId = parseId((await jsonBody(c)).licenseId, 'licenseId');
    return c.json(await licenses.confirm(c.get('session').address, draftId, licenseId));
  });

  /** Owner only: the leaked file in, the file_report arguments out. */
  app.post('/licenses/:licenseId/report-prep', async (c) => {
    const licenseId = parseId(c.req.param('licenseId'), 'licenseId');
    const { bytes, form } = await uploadedFile(c, 'file', maxUploadBytes);
    const text = (field: string) =>
      typeof form[field] === 'string' ? (form[field] as string) : '';
    return c.json(
      await reports.prepare(
        c.get('session').address,
        licenseId,
        bytes,
        text('source'),
        text('note'),
      ),
    );
  });

  return app;
}
