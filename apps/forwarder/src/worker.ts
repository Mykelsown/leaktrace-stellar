/**
 * Serves the LeakTrace site from a workers.dev address, for networks that cannot reach
 * vercel.app. Every request goes to the one site named in TARGET_ORIGIN, unchanged, and
 * the answer comes back unchanged. Nothing is stored or logged here.
 *
 * Seen from the API, all of these requests come from Cloudflare, so the per-visitor leak
 * check limit would treat everyone as one visitor. The forwarder therefore passes on the
 * visitor's address, with a secret that proves the forwarder wrote it.
 */
export interface Env {
  TARGET_ORIGIN: string;
  PROXY_SECRET?: string;
}

/** Same names as in apps/api/src/routes/leak-check.ts. */
export const PROXY_SECRET_HEADER = 'x-leaktrace-proxy-secret';
export const CLIENT_IP_HEADER = 'x-leaktrace-client-ip';

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    // Only the path and query come from the visitor; the host is always the configured one.
    const incoming = new URL(request.url);
    // workers.dev also answers plain http; sign-ins and files must only travel encrypted.
    if (incoming.protocol === 'http:') {
      incoming.protocol = 'https:';
      return Response.redirect(incoming.href, 308);
    }
    const target = new URL(env.TARGET_ORIGIN);
    target.pathname = incoming.pathname;
    target.search = incoming.search;

    const headers = new Headers(request.headers);
    headers.delete('host');
    headers.delete(PROXY_SECRET_HEADER);
    headers.delete(CLIENT_IP_HEADER);
    // Cloudflare sets this from the connection.
    const ip = request.headers.get('cf-connecting-ip');
    if (env.PROXY_SECRET && ip) {
      headers.set(PROXY_SECRET_HEADER, env.PROXY_SECRET);
      headers.set(CLIENT_IP_HEADER, ip);
    }

    const forwarded = new Request(new Request(target, request), {
      headers,
      redirect: 'manual',
      // API answers are private to one wallet, so they must never be kept at the edge.
      ...(target.pathname.startsWith('/api/') ? { cache: 'no-store' as const } : {}),
    });
    try {
      return await fetch(forwarded);
    } catch {
      return Response.json(
        {
          error: {
            code: 'site_unreachable',
            message: 'LeakTrace could not be reached. Please try again in a moment.',
          },
        },
        { status: 502 },
      );
    }
  },
};
