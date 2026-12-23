/**
 * Plain messages for the contract's error codes (contracts/leaktrace/src/errors.rs). The
 * codes are stable; the wallet and RPC only report "Error(Contract, #N)".
 */
import { isNetworkFailure } from './retry';

export const CONTRACT_ERRORS: Record<number, { name: string; message: string }> = {
  1: { name: 'DatasetNotFound', message: 'That dataset is not on the ledger.' },
  2: { name: 'LicenseNotFound', message: 'That license is not on the ledger.' },
  3: { name: 'ReportNotFound', message: 'That report is not on the ledger.' },
  4: { name: 'NotDatasetOwner', message: 'Only the dataset owner can do this.' },
  5: { name: 'NotLicensedPartner', message: 'Only the licensed partner can do this.' },
  6: { name: 'SelfLicense', message: 'You cannot license a dataset to your own wallet.' },
  7: {
    name: 'PartnerAlreadyLicensed',
    message: 'This partner already holds a license for this dataset.',
  },
  8: {
    name: 'DuplicateCommitment',
    message: 'Another license on this dataset has the same canary commitment.',
  },
  9: { name: 'LicenseRevoked', message: 'This license has been revoked.' },
  10: { name: 'AlreadyClaimed', message: 'This copy has already been claimed.' },
  11: {
    name: 'CopyHashMismatch',
    message: 'The claim does not name the copy that was licensed.',
  },
  12: {
    name: 'CommitmentMismatch',
    message: "The revealed canaries do not match the license's commitment.",
  },
  13: {
    name: 'DuplicateEvidence',
    message: "This leaked file is already on the license's report.",
  },
  14: { name: 'AlreadyResponded', message: 'This report already has a response.' },
  15: { name: 'AlreadyRevoked', message: 'This license is already revoked.' },
  16: { name: 'EmptyField', message: 'A required field is empty.' },
  17: { name: 'FieldTooLong', message: 'A field is longer than the ledger allows.' },
  18: { name: 'InvalidCanaryCount', message: 'The canary count is out of range.' },
  19: { name: 'InvalidMatchedIndices', message: 'The matched canary list is not valid.' },
  20: { name: 'InvalidConfidence', message: 'The confidence is out of range.' },
  21: { name: 'InvalidRowCount', message: 'The row count must be above zero.' },
  22: {
    name: 'LicenseAlreadyReported',
    message: 'This license already has a report. Add the file to it as a sighting instead.',
  },
  23: {
    name: 'TooManySightings',
    message: 'This report already holds the most sightings allowed.',
  },
  24: {
    name: 'NotClaimed',
    message: 'The partner has not signed for this copy, so it cannot be reported against them.',
  },
};

/** The contract error code inside an error from the SDK or a wallet, if there is one. */
export function contractErrorCode(error: unknown): number | undefined {
  const text =
    error instanceof Error ? `${error.message} ${String(error.cause ?? '')}` : String(error);
  const code = /Error\(Contract, #(\d+)\)/.exec(text)?.[1];
  return code === undefined ? undefined : Number(code);
}

/** A message a person can act on, for any error from a contract call. */
export function describeChainError(error: unknown): string {
  const code = contractErrorCode(error);
  if (code !== undefined) {
    return CONTRACT_ERRORS[code]?.message ?? `The contract refused the call (error ${code}).`;
  }
  const text = error instanceof Error ? error.message : String(error);
  if (/reject|declin|denied|cancel/i.test(text)) return 'The wallet request was cancelled.';
  if (isNetworkFailure(error) || /network/i.test(text)) {
    return 'Could not reach the Stellar network. Check your connection and try again.';
  }
  return text || 'Something went wrong with the transaction.';
}
