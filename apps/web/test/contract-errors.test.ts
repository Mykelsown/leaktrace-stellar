import { describe, expect, it } from 'vitest';
import { CONTRACT_ERRORS, contractErrorCode, describeChainError } from '../src/lib/contract-errors';

describe('contract errors', () => {
  it('covers every code the contract defines, in order', () => {
    expect(Object.keys(CONTRACT_ERRORS).map(Number)).toEqual(
      Array.from({ length: 24 }, (_, i) => i + 1),
    );
    expect(CONTRACT_ERRORS[22]!.name).toBe('LicenseAlreadyReported');
    expect(CONTRACT_ERRORS[24]!.name).toBe('NotClaimed');
    expect(CONTRACT_ERRORS[13]!.name).toBe('DuplicateEvidence');
  });

  it('finds the code in SDK and wallet errors', () => {
    expect(contractErrorCode(new Error('HostError: Error(Contract, #22)'))).toBe(22);
    expect(contractErrorCode('Error(Contract, #7) at ...')).toBe(7);
    expect(contractErrorCode(new Error('something else'))).toBeUndefined();
  });

  it('gives people a message they can act on', () => {
    expect(describeChainError(new Error('Error(Contract, #22)'))).toMatch(
      /add the file to it as a sighting/i,
    );
    expect(describeChainError(new Error('User declined access'))).toBe(
      'The wallet request was cancelled.',
    );
    expect(describeChainError(new Error('fetch failed'))).toMatch(/Stellar network/);
    expect(describeChainError(new Error('Error(Contract, #99)'))).toMatch(/error 99/);
  });
});
