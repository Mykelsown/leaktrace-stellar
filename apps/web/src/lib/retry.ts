/** How browsers and Node word a request that never got an answer. */
const NETWORK_FAILURE =
  /failed to fetch|fetch failed|load failed|network ?error|network request failed|timeout|timed out/i;

export function isNetworkFailure(error: unknown): boolean {
  return NETWORK_FAILURE.test(error instanceof Error ? error.message : String(error));
}

/**
 * Repeats a call whose connection dropped, waiting a little longer each time. Only for
 * calls that change nothing, since a dropped request may still have been received.
 */
export async function withRetry<T>(
  call: () => Promise<T>,
  { attempts = 4, delayMs = 250 } = {},
): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await call();
    } catch (error) {
      if (i >= attempts || !isNetworkFailure(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, delayMs * i));
    }
  }
}
