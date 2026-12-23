import { Hono } from 'hono';
import type { ReportService } from '../services/reports.js';
import { parseId } from './util.js';

/** Public: what a browser needs to check a filed report against the leaked file. */
export function reportSchemaRoutes(reports: ReportService) {
  const app = new Hono();
  app.get('/:licenseId/schema', async (c) =>
    c.json(await reports.publicSchema(parseId(c.req.param('licenseId'), 'licenseId'))),
  );
  return app;
}
