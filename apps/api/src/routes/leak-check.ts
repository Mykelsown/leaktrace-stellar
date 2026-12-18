import { Hono } from 'hono';
import type { LeakCheckService } from '../services/leak-check.js';
import { uploadedFile } from './util.js';

/** Public: no wallet needed. */
export function leakCheckRoutes(leakCheck: LeakCheckService, maxUploadBytes: number) {
  const app = new Hono();
  app.post('/', async (c) => {
    const { bytes } = await uploadedFile(c, 'file', maxUploadBytes);
    return c.json(await leakCheck.check(bytes));
  });
  return app;
}
