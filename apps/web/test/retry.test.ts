import { describe, expect, it, vi } from 'vitest';
import { describeChainError } from '../src/lib/contract-errors';
import { withRetry } from '../src/lib/retry';

const quick = { delayMs: 1 };

describe('retrying reads', () => {
  it.each(['Failed to fetch', 'fetch failed', 'Load failed', 'NetworkError when attempting'])(
    'repeats a call that failed with "%s"',
    async (message) => {
      const call = vi.fn().mockRejectedValueOnce(new TypeError(message)).mockResolvedValue(7);
      await expect(withRetry(call, quick)).resolves.toBe(7);
      expect(call).toHaveBeenCalledTimes(2);
    },
  );

  it('gives up after four tries, with a message a person can act on', async () => {
    const call = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const error = await withRetry(call, quick).catch((e: unknown) => e);
    expect(call).toHaveBeenCalledTimes(4);
    expect(describeChainError(error)).toContain('Could not reach the Stellar network');
  });

  it('does not repeat other errors', async () => {
    const call = vi.fn().mockRejectedValue(new Error('Error(Contract, #1)'));
    await expect(withRetry(call, quick)).rejects.toThrow('#1');
    expect(call).toHaveBeenCalledTimes(1);
  });
});
