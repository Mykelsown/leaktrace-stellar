/**
 * Read-only view of the LeakTrace contract. The service never signs anything: it only
 * checks on-chain facts (who owns a dataset, whether a partner has claimed their copy,
 * whether a report exists) by simulating getter calls over RPC.
 */
import { Client, Errors, type Dataset, type License } from '@leaktrace/contract-client';
import type { Config } from './config.js';

export interface ChainDataset {
  id: number;
  owner: string;
  name: string;
  rowCount: number;
  fileHash: string;
}

export interface ChainLicense {
  id: number;
  datasetId: number;
  partner: string;
  label: string;
  commitment: string;
  copyHash: string;
  canaryCount: number;
  status: 'Active' | 'Revoked';
  /** Unix seconds when the partner claimed their copy, if they have. */
  claimedAt?: number;
}

export interface Chain {
  getDataset(id: number): Promise<ChainDataset | undefined>;
  getLicense(id: number): Promise<ChainLicense | undefined>;
  findLicense(datasetId: number, partner: string): Promise<number | undefined>;
  /** The report this leaked file is already on, as the report or a sighting. */
  findReport(licenseId: number, evidenceHash: string): Promise<number | undefined>;
  /** The license's one report, if it has one. */
  reportForLicense(licenseId: number): Promise<number | undefined>;
}

export class ChainError extends Error {
  constructor(message: string, options?: { cause: unknown }) {
    super(message, options);
    this.name = 'ChainError';
  }
}

/** The Stellar RPC could not be reached, even after retries. Worth trying again later. */
export class NetworkError extends ChainError {
  constructor(message: string, options?: { cause: unknown }) {
    super(message, options);
    this.name = 'NetworkError';
  }
}

/** The getters of the generated client that this module uses. */
type Reads = Pick<
  Client,
  'get_dataset' | 'get_license' | 'find_license' | 'find_report' | 'report_for_license'
>;

interface ResultLike<T> {
  isOk(): boolean;
  unwrap(): T;
}

/** What a simulated read returns: its parsed result and the raw simulation response. */
interface ReadTx<T> {
  result: T;
  simulation?: unknown;
}

// The SDK hands back bytes as plain Uint8Arrays, whose toString ignores 'hex'.
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

function toDataset(d: Dataset): ChainDataset {
  return {
    id: d.id,
    owner: d.owner,
    name: d.name,
    rowCount: d.row_count,
    fileHash: hex(d.file_hash),
  };
}

function toLicense(l: License): ChainLicense {
  const license: ChainLicense = {
    id: l.id,
    datasetId: l.dataset_id,
    partner: l.partner,
    label: l.label,
    commitment: hex(l.commitment),
    copyHash: hex(l.copy_hash),
    canaryCount: l.canary_count,
    status: l.status.tag,
  };
  if (l.claimed_at !== undefined && l.claimed_at !== null) license.claimedAt = Number(l.claimed_at);
  return license;
}

const TRANSIENT = /fetch failed|timeout|timed out|ECONNRESET|ETIMEDOUT|socket hang up|network/i;

/** Retries reads that failed for network reasons; reads are always safe to repeat. */
/** Short network drops are common; five tries over about three seconds ride most of them out. */
async function withRetry<T>(what: string, call: () => Promise<T>, attempts = 5): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await call();
    } catch (error) {
      const message = error instanceof Error ? `${error.message} ${String(error.cause ?? '')}` : '';
      if (!TRANSIENT.test(message)) {
        throw new ChainError(`could not read ${what} from the network`, { cause: error });
      }
      if (i >= attempts) {
        throw new NetworkError(`could not read ${what} from the network`, { cause: error });
      }
      await new Promise((resolve) => setTimeout(resolve, 300 * i));
    }
  }
}

/**
 * The contract error name of a failed read. The SDK fills an error's message from its doc
 * comment, which can be empty, so the name is looked up by the numeric code in the raw
 * simulation error ("Error(Contract, #1)") instead.
 */
export function contractErrorName(simulation: unknown): string | undefined {
  const error = (simulation as { error?: unknown } | undefined)?.error;
  const code = typeof error === 'string' ? /Error\(Contract, #(\d+)\)/.exec(error)?.[1] : undefined;
  if (code === undefined) return undefined;
  return (Errors as Record<number, { message: string } | undefined>)[Number(code)]?.message;
}

/** Not-found errors become undefined; any other contract error is unexpected. */
function okOrMissing<T>(tx: ReadTx<unknown>, missing: string): T | undefined {
  const result = tx.result as ResultLike<T>;
  if (result.isOk()) return result.unwrap();
  const name = contractErrorName(tx.simulation);
  if (name === missing) return undefined;
  throw new ChainError(`contract returned ${name ?? 'an unknown error'}`);
}

export class ContractChain implements Chain {
  constructor(private readonly client: Reads) {}

  async getDataset(id: number) {
    const tx = await withRetry('dataset', () => this.client.get_dataset({ dataset_id: id }));
    const dataset = okOrMissing<Dataset>(tx, 'DatasetNotFound');
    return dataset && toDataset(dataset);
  }

  async getLicense(id: number) {
    const tx = await withRetry('license', () => this.client.get_license({ license_id: id }));
    const license = okOrMissing<License>(tx, 'LicenseNotFound');
    return license && toLicense(license);
  }

  async findLicense(datasetId: number, partner: string) {
    const tx = await withRetry('license lookup', () =>
      this.client.find_license({ dataset_id: datasetId, partner }),
    );
    return tx.result ?? undefined;
  }

  async findReport(licenseId: number, evidenceHash: string) {
    const tx = await withRetry('report lookup', () =>
      this.client.find_report({
        license_id: licenseId,
        evidence_hash: Buffer.from(evidenceHash, 'hex'),
      }),
    );
    return tx.result ?? undefined;
  }

  async reportForLicense(licenseId: number) {
    const tx = await withRetry('report lookup', () =>
      this.client.report_for_license({ license_id: licenseId }),
    );
    return tx.result ?? undefined;
  }
}

export function contractChain(config: Config): ContractChain {
  return new ContractChain(
    new Client({
      contractId: config.contractId,
      networkPassphrase: config.networkPassphrase,
      rpcUrl: config.rpcUrl,
    }),
  );
}
