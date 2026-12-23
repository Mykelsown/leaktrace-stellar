/**
 * The LeakTrace API as one Vercel Function. vercel.json sends every /api/* request here,
 * and Hono routes it by its original path. The API is compiled to apps/api/dist during
 * the build (see vercel.json), so this file imports plain JavaScript.
 *
 * Configuration comes from the project's environment variables (apps/api/.env.example).
 * It is read on the first request, so a missing setting answers with a clear error
 * instead of failing the deployment.
 */
/* global console, Response */
import { createApp } from '../apps/api/dist/app.js';
import { ConfigError, loadConfig } from '../apps/api/dist/config.js';

let app;

export default {
  async fetch(request) {
    if (!app) {
      try {
        app = createApp({ config: loadConfig() });
      } catch (error) {
        if (!(error instanceof ConfigError)) throw error;
        console.error(`LeakTrace API is not configured: ${error.message}`);
        return Response.json(
          { error: { code: 'not_configured', message: 'The service is not configured yet.' } },
          { status: 503 },
        );
      }
    }
    return app.fetch(request);
  },
};
