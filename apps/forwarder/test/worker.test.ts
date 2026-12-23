import { afterEach, describe, expect, it, vi } from 'vitest';
import worker, { CLIENT_IP_HEADER, PROXY_SECRET_HEADER, type Env } from '../src/worker';

const env: Env = { TARGET_ORIGIN: 'https://site.example', PROXY_SECRET: 's'.repeat(64) };
const HOME = 'https://leaktrace.someone.workers.dev';

afterEach(() => vi.unstubAllGlobals());

/** Sends a request through the forwarder; returns what the site received and the answer. */
async function send(
  path: string,
  init: RequestInit = {},
  using = env,
  answer = new Response('ok'),
) {
  const fetch = vi.fn<(request: Request) => Promise<Response>>().mockResolvedValue(answer);
  vi.stubGlobal('fetch', fetch);
  const response = await worker.fetch(new Request(HOME + path, init), using);
  return { received: fetch.mock.calls[0]![0], response };
}

describe('forwarder', () => {
  it('sends the same path, query, method, body and sign-in to the site', async () => {
    const { received } = await send('/api/leak-check?a=1', {
      method: 'POST',
      body: 'a,b\n1,2',
      headers: { authorization: 'Bearer t', 'content-type': 'text/csv' },
    });
    expect(received.url).toBe('https://site.example/api/leak-check?a=1');
    expect(received.method).toBe('POST');
    expect(received.headers.get('authorization')).toBe('Bearer t');
    expect(await received.text()).toBe('a,b\n1,2');
  });

  it('always goes to the configured site, whatever the path looks like', async () => {
    for (const path of ['//evil.example/x', '/https://evil.example', '/@evil.example']) {
      const { received } = await send(path);
      expect(new URL(received.url).host).toBe('site.example');
    }
  });

  it('passes on the address Cloudflare saw, with the secret, replacing forged ones', async () => {
    const { received } = await send('/', {
      headers: {
        'cf-connecting-ip': '203.0.113.7',
        [CLIENT_IP_HEADER]: '198.51.100.1',
        [PROXY_SECRET_HEADER]: 'guess',
      },
    });
    expect(received.headers.get(CLIENT_IP_HEADER)).toBe('203.0.113.7');
    expect(received.headers.get(PROXY_SECRET_HEADER)).toBe(env.PROXY_SECRET);
  });

  it('drops forged address headers when no secret is set', async () => {
    const { received } = await send(
      '/',
      { headers: { [CLIENT_IP_HEADER]: '198.51.100.1', [PROXY_SECRET_HEADER]: 'guess' } },
      { TARGET_ORIGIN: env.TARGET_ORIGIN },
    );
    expect(received.headers.has(CLIENT_IP_HEADER)).toBe(false);
    expect(received.headers.has(PROXY_SECRET_HEADER)).toBe(false);
  });

  it('never lets API answers be cached at the edge', async () => {
    expect((await send('/api/me')).received.cache).toBe('no-store');
    expect((await send('/assets/index.js')).received.cache).toBe('default');
  });

  it('returns the answer as it came, errors and redirects included', async () => {
    const refused = Response.json({ error: { code: 'unauthorized' } }, { status: 401 });
    expect((await send('/api/me', {}, env, refused)).response).toBe(refused);
    expect((await send('/')).received.redirect).toBe('manual');
  });

  it('answers 502 when the site cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));
    const response = await worker.fetch(new Request(`${HOME}/api/health`), env);
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ error: { code: 'site_unreachable' } });
  });

  it('sends plain http visitors to https without forwarding anything', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const response = await worker.fetch(
      new Request('http://leaktrace.someone.workers.dev/reports/4?a=1'),
      env,
    );
    expect(response.status).toBe(308);
    expect(response.headers.get('location')).toBe(`${HOME}/reports/4?a=1`);
    expect(fetch).not.toHaveBeenCalled();
  });
});
