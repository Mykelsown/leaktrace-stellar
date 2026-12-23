/**
 * Dataset registration. The owner uploads the master file; the service profiles it,
 * stores it encrypted and returns the facts the owner's wallet then signs on-chain
 * (name, row count, file hash). Once the transaction lands, the owner reports the new
 * dataset id and the service checks the on-chain record before linking it.
 */
import { randomBytes } from 'node:crypto';
import {
  CsvError,
  fileHash,
  parseCsv,
  profileDataset,
  toHex,
  type ColumnKind,
} from '@leaktrace/core';
import type { Chain } from '../chain.js';
import type { DatasetRecord, Repo } from '../data/repo.js';
import { badRequest, conflict, forbidden, notFound } from '../errors.js';

export const MAX_NAME_LENGTH = 64;
/** Canaries need enough real rows to copy the dataset's style from. */
export const MIN_ROWS = 20;

export interface DatasetSummary {
  draftId: string;
  datasetId?: number;
  name: string;
  rowCount: number;
  fileHash: string;
  columns: { header: string; kind: ColumnKind }[];
  createdAt: number;
}

export function summarize(record: DatasetRecord): DatasetSummary {
  const summary: DatasetSummary = {
    draftId: record.draftId,
    name: record.name,
    rowCount: record.rowCount,
    fileHash: record.fileHash,
    columns: record.profile.columns.map((c) => ({ header: c.header, kind: c.kind })),
    createdAt: record.createdAt,
  };
  if (record.chainId !== undefined) summary.datasetId = record.chainId;
  return summary;
}

export class DatasetService {
  constructor(
    private readonly repo: Repo,
    private readonly chain: Chain,
    private readonly now: () => number,
  ) {}

  async createDraft(owner: string, name: string, file: Uint8Array): Promise<DatasetSummary> {
    const trimmed = name.trim();
    if (trimmed === '') throw badRequest('invalid_name', 'Give the dataset a name.');
    if (new TextEncoder().encode(trimmed).length > MAX_NAME_LENGTH) {
      throw badRequest('invalid_name', `Keep the name under ${MAX_NAME_LENGTH} characters.`);
    }

    let rows: string[][];
    try {
      rows = parseCsv(new TextDecoder('utf-8', { fatal: true }).decode(file));
    } catch (error) {
      const reason = error instanceof CsvError ? `: ${error.message}` : '';
      throw badRequest('invalid_csv', `The file is not a readable UTF-8 CSV${reason}.`);
    }
    if (rows.length - 1 < MIN_ROWS) {
      throw badRequest(
        'too_few_rows',
        `The file needs a header row and at least ${MIN_ROWS} data rows.`,
      );
    }

    let profile;
    try {
      profile = profileDataset(rows);
    } catch (error) {
      throw badRequest(
        'invalid_csv',
        (error as Error).message.replace(/^./, (c) => c.toUpperCase()) + '.',
      );
    }

    const record: DatasetRecord = {
      draftId: randomBytes(16).toString('hex'),
      owner,
      name: trimmed,
      fileHash: toHex(fileHash(file)),
      rowCount: profile.rowCount,
      profile,
      createdAt: this.now(),
    };
    await this.repo.saveDataset(record, file);
    return summarize(record);
  }

  /** Links a draft to the dataset the owner registered on-chain, after checking it. */
  async confirm(owner: string, draftId: string, datasetId: number): Promise<DatasetSummary> {
    const record = await this.repo.getDatasetDraft(draftId);
    if (!record) throw notFound('dataset_not_found', 'No such dataset draft.');
    if (record.owner !== owner)
      throw forbidden('not_owner', 'This dataset belongs to another wallet.');
    if (record.chainId !== undefined) {
      if (record.chainId === datasetId) return summarize(record);
      throw conflict(
        'already_confirmed',
        `This draft is already registered as dataset ${record.chainId}.`,
      );
    }

    const onChain = await this.chain.getDataset(datasetId);
    if (!onChain) throw notFound('not_on_chain', `Dataset ${datasetId} is not on the ledger yet.`);
    const mismatch =
      onChain.owner !== owner
        ? 'owner'
        : onChain.fileHash !== record.fileHash
          ? 'file hash'
          : onChain.name !== record.name
            ? 'name'
            : onChain.rowCount !== record.rowCount
              ? 'row count'
              : undefined;
    if (mismatch) {
      throw conflict(
        'chain_mismatch',
        `Dataset ${datasetId} on the ledger has a different ${mismatch}.`,
      );
    }

    // The link is created once; a retry after a failed save finds its own link and finishes.
    const linked =
      (await this.repo.linkDataset(datasetId, draftId)) ||
      (await this.repo.datasetLink(datasetId)) === draftId;
    if (!linked) {
      throw conflict(
        'already_confirmed',
        `Dataset ${datasetId} is already linked to another draft.`,
      );
    }
    record.chainId = datasetId;
    await this.repo.saveDataset(record);
    return summarize(record);
  }

  /** The owner's uploads, oldest first. Unconfirmed ones (no datasetId) can still be finished. */
  async listForOwner(owner: string): Promise<DatasetSummary[]> {
    const all = await this.repo.listDatasetDrafts();
    return all
      .filter((d) => d.owner === owner)
      .sort((a, b) => a.createdAt - b.createdAt)
      .map(summarize);
  }
}
