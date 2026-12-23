# The Cloudflare forwarder

Some networks and browsers cannot reach the addresses `vercel.app` sites use. The forwarder
(`apps/forwarder`) is a small Cloudflare Worker that serves the same site from a second
address ending in `workers.dev`. It passes each request to the Vercel site and returns the
answer unchanged. It stores and logs nothing, and works on Cloudflare's free plan (100,000
requests a day).

Uploads and downloads pass through Cloudflare on the way to Vercel, as they do with any CDN.

## Visitor addresses

The API limits leak checks per visitor. Behind the forwarder all visitors would share
Cloudflare's addresses, so the forwarder adds the visitor's address to each request, together
with `PROXY_SECRET`. The API believes the address only when the secret matches. Without the
secret everything still works, but visitors using the forwarder share one limit.

## Setup

Run these from `apps/forwarder`. Wrangler, Cloudflare's tool, needs Node 22.19 or newer.

1. Sign in: `npx wrangler@4.177.0 login`. A free Cloudflare account is enough.
2. Deploy: `npm run deploy`. The first deploy asks you to choose your `workers.dev`
   subdomain, then prints the address: `https://leaktrace.<subdomain>.workers.dev`.
3. Generate a secret with `openssl rand -hex 32`. Enter the same value in both places:
   - Cloudflare: `npx wrangler@4.177.0 secret put PROXY_SECRET`
   - Vercel: an environment variable named `PROXY_SECRET`, type Secret
4. In Vercel, set `APP_ORIGIN` to the forwarder's address, so the wallet sign-in message names
   the address people use. Redeploy.

## Checking it

- `https://leaktrace.<subdomain>.workers.dev/api/health` answers with the contract id.
- `/reports/1` loads the app, and signing in names the forwarder's address.
- A `502 site_unreachable` answer means Cloudflare could not reach the Vercel site.
