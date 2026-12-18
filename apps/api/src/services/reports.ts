/**
 * Report preparation, for the dataset owner only. The owner uploads the leaked file for
 * one of their licenses; the service finds that license's canaries in it and returns what
 * file_report needs: the salt and every digest (which reopen the license's commitment, so
 * the contract can verify the claim), the indices of the canaries found, the confidence
 * and the file's hash as evidence. The owner's wallet signs and submits it.
 *
 * Revealing the salt and digests is safe: digests are one-way hashes of canary rows, and
 * the rows themselves never leave the service.
 */
import { CsvError, checkLeak, fileHash, parseCsv, toHex } from '@leaktrace/core';
import type { Chain } from '../chain.js';
import type { Repo } from '../data/repo.js';
import { ApiError, badRequest, forbidden, notFound } from '../errors.js';

export const MAX_SOURCE_LENGTH = 200;
export const MAX_NOTE_LENGTH = 280;

export interface ReportPrep {
  licenseId: number;
  datasetId: number;
  partner: string;
  label: string;
  /** file_report arguments, hex encoded. */
  salt: string;
  digests: string[];
  matchedIndices: number[];
  confidenceBps: number;
  evidenceHash: string;
  source: string;
  note: string;
  /** For display. */
  matched: number;
  total: number;
  revoked: boolean;
  /** Set when this file was already reported for this license (the contract would refuse it). */
  existingReportId?: number;
}

const byteLength = (s: string) => new TextEncoder().encode(s).length;

export class ReportService {
  constructor(
    private readonly repo: Repo,
    private readonly chain: Chain,
  ) {}

  async prepare(
    owner: string,
    licenseId: number,
    file: Uint8Array,
    source = '',
    note = '',
  ): Promise<ReportPrep> {
    const record = await this.repo.getLicense(licenseId);
    if (!record)
      throw notFound('license_not_found', `License ${licenseId} is not registered here.`);
    if (record.owner !== owner)
      throw forbidden('not_owner', 'Only the dataset owner can report a leak.');
    const src = source.trim();
    const text = note.trim();
    if (byteLength(src) > MAX_SOURCE_LENGTH) {
      throw badRequest('invalid_source', `Keep the source under ${MAX_SOURCE_LENGTH} characters.`);
    }
    if (byteLength(text) > MAX_NOTE_LENGTH) {
      throw badRequest('invalid_note', `Keep the note under ${MAX_NOTE_LENGTH} characters.`);
    }

    try {
      parseCsv(new TextDecoder('utf-8', { fatal: true }).decode(file));
    } catch (error) {
      const reason = error instanceof CsvError ? `: ${error.message}` : '';
      throw badRequest('invalid_csv', `The file is not a readable UTF-8 CSV${reason}.`);
    }

    const onChain = await this.chain.getLicense(licenseId);
    if (!onChain) throw notFound('not_on_chain', `License ${licenseId} is not on the ledger.`);
    const dataset = await this.repo.getDataset(record.datasetId);
    const master = dataset && (await this.repo.getMaster(dataset.draftId));
    if (!dataset || !master)
      throw new Error(`dataset ${record.datasetId} or its master file is missing`);

    const result = checkLeak({
      file,
      profile: dataset.profile,
      masterRows: parseCsv(new TextDecoder().decode(master)),
      licenses: [{ licenseId, label: record.label, canonical: record.canonical }],
    });
    const match = result.matches[0];
    if (!match) {
      throw new ApiError(
        422,
        'no_canaries_found',
        `None of license ${licenseId}'s canaries are in this file, so there is nothing to report against it.`,
      );
    }

    const evidenceHash = toHex(fileHash(file));
    const prep: ReportPrep = {
      licenseId,
      datasetId: record.datasetId,
      partner: record.partner,
      label: record.label,
      salt: record.salt,
      digests: record.digests,
      matchedIndices: match.matchedIndices,
      confidenceBps: match.confidenceBps,
      evidenceHash,
      source: src,
      note: text,
      matched: match.found.length,
      total: match.total,
      revoked: onChain.status === 'Revoked',
    };
    const existing = await this.chain.findReport(licenseId, evidenceHash);
    if (existing !== undefined) prep.existingReportId = existing;
    return prep;
  }
}
