/** Node entry point for local runs: `npm run dev -w @leaktrace/api`. */
import { setDefaultResultOrder } from 'node:dns';
import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { loadConfig } from './config.js';

// Some networks have no working IPv6; Node's fetch would otherwise time out on the RPC.
setDefaultResultOrder('ipv4first');

const config = loadConfig();
const app = createApp({ config });
serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(
    `LeakTrace API on http://localhost:${info.port} (${config.network}, ${config.contractId})`,
  );
});
