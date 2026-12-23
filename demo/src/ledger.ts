/** What the seed needs from the ledger, and the real one: the contract on testnet. */
import { Client, rpc } from '@leaktrace/contract-client';
import type { Identity } from './identities.js';
import { withRetry } from './retry.js';

export interface LicenseState {
  status: 'Active' | 'Revoked';
  claimed: boolean;
  /** Hex. */
  commitment: string;
}

export interface ReportArgs {
  licenseId: number;
  salt: string;
  digests: string[];
  matchedIndices: number[];
  confidenceBps: number;
  evidenceHash: string;
  source: string;
  note: string;
}

/** Hashes are hex. Writes return the transaction hash. */
export interface Ledger {
  findDataset(owner: string, fileHash: string): Promise<number | undefined>;
  findLicense(datasetId: number, partner: string): Promise<number | undefined>;
  license(id: number): Promise<LicenseState | undefined>;
  reportForLicense(licenseId: number): Promise<number | undefined>;
  findReport(licenseId: number, evidenceHash: string): Promise<number | undefined>;
  response(reportId: number): Promise<string | undefined>;

  registerDataset(by: Identity, name: string, rows: number, fileHash: string): Promise<string>;
  issueLicense(
    by: Identity,
    draft: {
      datasetId: number;
      partner: string;
      label: string;
      commitment: string;
      copyHash: string;
      canaryCount: number;
    },
  ): Promise<string>;
  claimCopy(by: Identity, licenseId: number, copyHash: string): Promise<string>;
  fileReport(by: Identity, args: ReportArgs): Promise<string>;
  addSighting(
    by: Identity,
    reportId: number,
    evidenceHash: string,
    source: string,
  ): Promise<string>;
  respond(by: Identity, reportId: number, text: string): Promise<string>;
  revokeLicense(by: Identity, licenseId: number): Promise<string>;
}

const PASSPHRASE = 'Test SDF Network ; September 2015';

/**
 * How long a signed transaction stays valid. After this it can never land, so a write whose
 * answer was lost is safe to send again.
 */
export const TX_VALID_SECONDS = 60;

const bytes = (hex: string) => Buffer.from(hex, 'hex');
const hex = (value: Uint8Array) => Buffer.from(value).toString('hex');

interface Built {
  result: unknown;
  simulation?: unknown;
}
interface Sendable extends Built {
  signAndSend(): Promise<{ sendTransactionResponse?: { hash: string } }>;
}

/** The contract error in a failed simulation, such as "Error(Contract, #2)". */
function refusal(tx: Built): string | undefined {
  const simulation = tx.simulation as rpc.Api.SimulateTransactionResponse | undefined;
  if (!simulation || !rpc.Api.isSimulationError(simulation)) return undefined;
  return /Error\(Contract, #\d+\)/.exec(simulation.error)?.[0] ?? 'the simulation failed';
}

const NOT_FOUND = ['Error(Contract, #1)', 'Error(Contract, #2)', 'Error(Contract, #3)'];

async function read<T>(call: () => Promise<Built>): Promise<T | undefined> {
  const tx = await withRetry(call);
  const error = refusal(tx);
  if (error) {
    if (NOT_FOUND.includes(error)) return undefined;
    throw new Error(`the contract refused a read: ${error}`);
  }
  const result = tx.result as { isOk?: () => boolean; unwrap?: () => T } | T | null | undefined;
  if (result && typeof result === 'object' && 'isOk' in result && result.isOk) {
    return result.isOk() ? result.unwrap!() : undefined;
  }
  return (result ?? undefined) as T | undefined;
}

export class ContractLedger implements Ledger {
  constructor(
    private readonly contractId: string,
    private readonly rpcUrl = 'https://soroban-testnet.stellar.org',
  ) {}

  private client(by?: Identity): Client {
    return new Client({
      contractId: this.contractId,
      networkPassphrase: PASSPHRASE,
      rpcUrl: this.rpcUrl,
      ...(by
        ? {
            publicKey: by.address,
            signTransaction: async (xdr: string) => ({
              signedTxXdr: await by.signTransaction(xdr),
              signerAddress: by.address,
            }),
          }
        : {}),
    });
  }

  private async write(by: Identity, build: (c: Client) => Promise<Sendable>): Promise<string> {
    const tx = await withRetry(() => build(this.client(by)));
    const error = refusal(tx);
    if (error) throw new Error(`the contract refused the call: ${error}`);
    const sent = await tx.signAndSend();
    return sent.sendTransactionResponse?.hash ?? '';
  }

  async findDataset(owner: string, fileHash: string) {
    const counts = await read<{ datasets: number }>(() => this.client().counts());
    // Newest first: a dataset this script just registered is the last one.
    for (let id = counts?.datasets ?? 0; id >= 1; id--) {
      const d = await read<{ owner: string; file_hash: Uint8Array }>(() =>
        this.client().get_dataset({ dataset_id: id }),
      );
      if (d && d.owner === owner && hex(d.file_hash) === fileHash) return id;
    }
    return undefined;
  }
  findLicense(datasetId: number, partner: string) {
    return read<number>(() => this.client().find_license({ dataset_id: datasetId, partner }));
  }
  async license(id: number) {
    const l = await read<{
      status: { tag: 'Active' | 'Revoked' };
      claimed_at?: bigint | null;
      commitment: Uint8Array;
    }>(() => this.client().get_license({ license_id: id }));
    return (
      l && {
        status: l.status.tag,
        claimed: l.claimed_at !== undefined && l.claimed_at !== null,
        commitment: hex(l.commitment),
      }
    );
  }
  reportForLicense(licenseId: number) {
    return read<number>(() => this.client().report_for_license({ license_id: licenseId }));
  }
  findReport(licenseId: number, evidenceHash: string) {
    return read<number>(() =>
      this.client().find_report({ license_id: licenseId, evidence_hash: bytes(evidenceHash) }),
    );
  }
  async response(reportId: number) {
    return (await read<{ text: string }>(() => this.client().get_response({ report_id: reportId })))
      ?.text;
  }

  private readonly valid = { timeoutInSeconds: TX_VALID_SECONDS };

  registerDataset(by: Identity, name: string, rows: number, fileHash: string) {
    const args = { owner: by.address, name, row_count: rows, file_hash: bytes(fileHash) };
    return this.write(by, (c) => c.register_dataset(args, this.valid));
  }
  issueLicense(by: Identity, d: Parameters<Ledger['issueLicense']>[1]) {
    const args = {
      owner: by.address,
      dataset_id: d.datasetId,
      partner: d.partner,
      label: d.label,
      commitment: bytes(d.commitment),
      copy_hash: bytes(d.copyHash),
      canary_count: d.canaryCount,
    };
    return this.write(by, (c) => c.issue_license(args, this.valid));
  }
  claimCopy(by: Identity, licenseId: number, copyHash: string) {
    const args = { partner: by.address, license_id: licenseId, copy_hash: bytes(copyHash) };
    return this.write(by, (c) => c.claim_copy(args, this.valid));
  }
  fileReport(by: Identity, r: ReportArgs) {
    const args = {
      owner: by.address,
      license_id: r.licenseId,
      salt: bytes(r.salt),
      digests: r.digests.map(bytes),
      matched_indices: r.matchedIndices,
      confidence_bps: r.confidenceBps,
      evidence_hash: bytes(r.evidenceHash),
      source: r.source,
      note: r.note,
    };
    return this.write(by, (c) => c.file_report(args, this.valid));
  }
  addSighting(by: Identity, reportId: number, evidenceHash: string, source: string) {
    const args = {
      owner: by.address,
      report_id: reportId,
      evidence_hash: bytes(evidenceHash),
      source,
    };
    return this.write(by, (c) => c.add_sighting(args, this.valid));
  }
  respond(by: Identity, reportId: number, text: string) {
    const args = { partner: by.address, report_id: reportId, text };
    return this.write(by, (c) => c.respond(args, this.valid));
  }
  revokeLicense(by: Identity, licenseId: number) {
    const args = { owner: by.address, license_id: licenseId };
    return this.write(by, (c) => c.revoke_license(args, this.valid));
  }
}
