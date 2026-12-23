const NETWORK_FAILURE =
  /fetch failed|timeout|timed out|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|network|Bad Gateway|Service Unavailable/i;

export function isNetworkFailure(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return NETWORK_FAILURE.test(`${error.message} ${String(error.cause ?? '')}`);
}

export const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Repeats a call whose connection dropped. Only for calls that change nothing. */
export async function withRetry<T>(call: () => Promise<T>, attempts = 6): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await call();
    } catch (error) {
      if (i >= attempts || !isNetworkFailure(error)) throw error;
      await pause(500 * i);
    }
  }
}
