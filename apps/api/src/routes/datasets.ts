import { Hono } from 'hono';
import { badRequest } from '../errors.js';
import type { AuthService } from '../services/auth.js';
import type { DatasetService } from '../services/datasets.js';
import { requireSession, type AuthEnv } from './auth.js';
import { jsonBody, parseId, uploadedFile } from './util.js';

export function datasetRoutes(auth: AuthService, datasets: DatasetService, maxUploadBytes: number) {
  const app = new Hono<AuthEnv>();
  app.use('*', requireSession(auth));

  /** Upload a master file. Returns the facts to register on-chain. */
  app.post('/', async (c) => {
    const { bytes, form } = await uploadedFile(c, 'file', maxUploadBytes);
    const name = form.name;
    if (typeof name !== 'string') throw badRequest('invalid_name', 'Give the dataset a name.');
    return c.json(await datasets.createDraft(c.get('session').address, name, bytes), 201);
  });

  /** After register_dataset lands: link the draft to its on-chain id. */
  app.post('/drafts/:draftId/confirm', async (c) => {
    const body = await jsonBody(c);
    const datasetId = parseId(body.datasetId, 'datasetId');
    const draftId = c.req.param('draftId');
    if (!/^[0-9a-f]{32}$/.test(draftId)) throw badRequest('invalid_id', 'Unknown draft id.');
    return c.json(await datasets.confirm(c.get('session').address, draftId, datasetId));
  });

  app.get('/mine', async (c) => c.json(await datasets.listForOwner(c.get('session').address)));

  return app;
}
