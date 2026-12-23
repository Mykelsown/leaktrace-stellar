// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WalletWait } from '../src/components/WalletWait';
import { waitForWallet, walletRequest } from '../src/lib/wallet-wait';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const never = () => new Promise<string>(() => {});

describe('waiting for the wallet', () => {
  it('passes on the answer, or the refusal, and stops waiting', async () => {
    await expect(waitForWallet(Promise.resolve('signed'))).resolves.toBe('signed');
    await expect(waitForWallet(Promise.reject(new Error('declined')))).rejects.toThrow('declined');
    expect(walletRequest.get()).toBeUndefined();
  });

  it('can be cancelled when the popup was closed, and hides the notice', async () => {
    render(<WalletWait />);
    expect(screen.queryByRole('status')).toBeNull();
    let result!: Promise<string>;
    act(() => {
      result = waitForWallet(never());
    });
    const refused = expect(result).rejects.toThrow('Nothing was sent');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await refused;
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('drops an answer that arrives after cancelling, without ending the next request', async () => {
    let answer!: (value: string) => void;
    const first = waitForWallet(new Promise<string>((resolve) => (answer = resolve)));
    const refused = expect(first).rejects.toThrow('Cancelled');
    walletRequest.get()!.cancel();
    await refused;

    const second = waitForWallet(never());
    answer('late signature');
    await Promise.resolve();
    expect(walletRequest.get()).toBeDefined();
    const ended = expect(second).rejects.toThrow('Cancelled');
    walletRequest.get()!.cancel();
    await ended;
  });

  it('gives up after the time limit', async () => {
    vi.useFakeTimers();
    const refused = expect(waitForWallet(never(), 1000)).rejects.toThrow('did not answer in time');
    await vi.advanceTimersByTimeAsync(1000);
    await refused;
    expect(walletRequest.get()).toBeUndefined();
  });
});
