// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, attachmentName, SESSION_REJECTED } from '../src/lib/api';

afterEach(() => vi.unstubAllGlobals());

describe('api client', () => {
  it('reads the filename from a download header', () => {
    expect(attachmentName('attachment; filename="customers-license-3.csv"')).toBe(
      'customers-license-3.csv',
    );
    expect(attachmentName(null)).toBeUndefined();
  });

  it('sends the session token and JSON body', async () => {
    const fetch = vi.fn(async () => Response.json({ draftId: 'x' }));
    vi.stubGlobal('fetch', fetch);
    await api.confirmLicense('tok', 'abc', 7);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/licenses/drafts/abc/confirm');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
    expect(init.body).toBe('{"licenseId":7}');
  });

  it("turns the API's error body into an ApiError with its code and message", async () => {
    vi.stubGlobal('fetch', async () =>
      Response.json(
        { error: { code: 'not_claimed', message: 'Sign the claim first.' } },
        { status: 409 },
      ),
    );
    const error = await api.myLicense('tok', 3).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 409,
      code: 'not_claimed',
      message: 'Sign the claim first.',
    });
  });

  it('reports an unreachable service plainly', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(api.leakCheck(new File(['a'], 'a.csv'))).rejects.toMatchObject({
      code: 'network',
    });
  });
});

describe('rejected sessions', () => {
  it('announces a 401 for a token, so the app can sign in again', async () => {
    vi.stubGlobal('fetch', async () =>
      Response.json(
        { error: { code: 'unauthorized', message: 'Sign in with your wallet first.' } },
        { status: 401 },
      ),
    );
    const seen: string[] = [];
    const listener = (e: Event) => seen.push((e as CustomEvent<string>).detail);
    globalThis.addEventListener(SESSION_REJECTED, listener);
    await api.myDatasets('old-token').catch(() => undefined);
    await api.leakCheck(new File(['a'], 'a.csv')).catch(() => undefined);
    globalThis.removeEventListener(SESSION_REJECTED, listener);
    expect(seen).toEqual(['old-token']);
  });
});
