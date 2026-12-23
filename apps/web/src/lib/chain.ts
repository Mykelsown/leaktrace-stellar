/**
 * The LeakTrace contract from the browser. Reads are simulations and need no wallet.
 * Writes are built and simulated first, so a call the contract would refuse is reported
 * before the wallet asks the person to sign anything; then the wallet signs and the
 * transaction is sent.
 */
import {
  Client,
  rpc,
  type Counts,
  type Dataset,
  type License,
  type Report,
  type Response,
} from '@leaktrace/contract-client';
import { Buffer } from 'buffer';
import { config } from '../config';
import { CONTRACT_ERRORS } from './contract-errors';
import { withRetry } from './retry';

export { describeChainError } from './contract-errors';

export type { Counts, Dataset, License, Report, Response };

/** What a wallet must provide to sign a transaction (Freighter-style). */
export type Signer = (
  xdr: string,
  opts?: { networkPassphrase?: string; address?: string },
) => Promise<{ signedTxXdr: string; signerAddress?: string }>;

function client(publicKey?: string, signTransaction?: Signer): Client {
  return new Client({
    contractId: config.contractId,
    networkPassphrase: config.networkPassphrase,
    rpcUrl: config.rpcUrl,
    ...(publicKey ? { publicKey } : {}),
    ...(signTransaction ? { signTransaction } : {}),
  });
}

interface ResultLike<T> {
  isOk(): boolean;
  unwrap(): T;
}

const isResult = (value: unknown): value is ResultLike<unknown> =>
  typeof value === 'object' && value !== null && 'isOk' in value && 'unwrap' in value;

/** An error carrying the contract's code, so messages can be looked up. */
export class ContractCallError extends Error {
  constructor(
    message: string,
    readonly code?: number,
  ) {
    super(message);
    this.name = 'ContractCallError';
  }
}

function simulationError(simulation: unknown): ContractCallError | undefined {
  if (!simulation || !rpc.Api.isSimulationError(simulation as rpc.Api.SimulateTransactionResponse))
    return undefined;
  const text = (simulation as rpc.Api.SimulateTransactionErrorResponse).error;
  const code = /Error\(Contract, #(\d+)\)/.exec(text)?.[1];
  if (code !== undefined) {
    const known = CONTRACT_ERRORS[Number(code)];
    return new ContractCallError(
      known?.message ?? `The contract refused the call (Error(Contract, #${code})).`,
      Number(code),
    );
  }
  return new ContractCallError(`The network could not run this call: ${text.slice(0, 200)}`);
}

/** Runs a read and returns its value; `undefined` when the record is not found. */
async function read<T>(
  call: () => Promise<{ result: unknown; simulation?: unknown }>,
): Promise<T | undefined> {
  const tx = await withRetry(call);
  const failure = simulationError(tx.simulation);
  if (failure) {
    if (failure.code !== undefined && [1, 2, 3].includes(failure.code)) return undefined;
    throw failure;
  }
  const result = tx.result;
  if (isResult(result)) return result.isOk() ? (result.unwrap() as T) : undefined;
  return (result ?? undefined) as T | undefined;
}

export const reads = {
  counts: async () => (await read<Counts>(() => client().counts()))!,
  dataset: (id: number) => read<Dataset>(() => client().get_dataset({ dataset_id: id })),
  license: (id: number) => read<License>(() => client().get_license({ license_id: id })),
  report: (id: number) => read<Report>(() => client().get_report({ report_id: id })),
  response: (reportId: number) =>
    read<Response>(() => client().get_response({ report_id: reportId })),
  reportForLicense: (licenseId: number) =>
    read<number>(() => client().report_for_license({ license_id: licenseId })),
  findLicense: (datasetId: number, partner: string) =>
    read<number>(() => client().find_license({ dataset_id: datasetId, partner })),
};

export interface WriteResult<T> {
  value: T;
  hash?: string;
}

/**
 * Builds, checks and sends one write. `build` gets a client for the signing wallet;
 * nothing is signed if the simulation shows the contract would refuse the call.
 */
export async function write<T>(
  address: string,
  signer: Signer,
  build: (c: Client) => Promise<{
    simulation?: unknown;
    signAndSend: () => Promise<{
      result: unknown;
      sendTransactionResponse?: { hash: string };
    }>;
  }>,
): Promise<WriteResult<T>> {
  // Building only simulates, so it is safe to repeat; signing and sending are never retried.
  const tx = await withRetry(() => build(client(address, signer)));
  const failure = simulationError(tx.simulation);
  if (failure) throw failure;
  const sent = await tx.signAndSend();
  const result = sent.result;
  let value: T;
  if (isResult(result)) {
    if (!result.isOk()) throw new ContractCallError('The contract refused the call.');
    value = result.unwrap() as T;
  } else {
    value = result as T;
  }
  const hash = sent.sendTransactionResponse?.hash;
  return hash ? { value, hash } : { value };
}

/** Hex of bytes read from the contract. In the browser these are plain Uint8Arrays, whose toString ignores 'hex'. */
export function bytesHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Bytes from hex, for BytesN arguments. */
export function hexBuffer(hex: string): Buffer {
  return Buffer.from(hex, 'hex');
}
