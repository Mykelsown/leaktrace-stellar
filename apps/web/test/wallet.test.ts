import { afterEach, describe, expect, it, vi } from 'vitest';

const authModal = vi.hoisted(() => vi.fn());
vi.mock('@creit.tech/stellar-wallets-kit/sdk', () => ({
  StellarWalletsKit: { init: vi.fn(), authModal },
}));
vi.mock('@creit.tech/stellar-wallets-kit/modules/hana', () => ({ HanaModule: class {} }));
vi.mock('@creit.tech/stellar-wallets-kit/modules/lobstr', () => ({ LobstrModule: class {} }));
vi.mock('@creit.tech/stellar-wallets-kit/modules/varial', () => ({ VarialModule: class {} }));
vi.mock('@creit.tech/stellar-wallets-kit/modules/xbull', () => ({ xBullModule: class {} }));
vi.mock('@creit.tech/stellar-wallets-kit/types', () => ({ Networks: { TESTNET: 'testnet' } }));

import { wallet } from '../src/lib/wallet';

afterEach(() => authModal.mockReset());

describe('connecting a wallet', () => {
  it('returns the chosen account', async () => {
    authModal.mockResolvedValue({ address: 'GABC' });
    await expect(wallet.connect()).resolves.toBe('GABC');
  });

  it('says what to do when the wallet window was closed or missed', async () => {
    authModal.mockRejectedValue({
      code: -3,
      message: 'Getting the address from Varial is not allowed, please request access first.',
    });
    await expect(wallet.connect()).rejects.toThrow(
      /did not connect.*try again and approve the request/,
    );
  });

  it('keeps any other message from the wallet', async () => {
    authModal.mockRejectedValue({ code: -1, message: 'The user closed the modal.' });
    await expect(wallet.connect()).rejects.toThrow('The user closed the modal.');
  });
});
