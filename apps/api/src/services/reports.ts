/**
 * Report preparation, for the dataset owner only. The owner uploads the leaked file for
 * one of their licenses; the service finds that license's canaries in it and returns what
 * file_report needs: the salt and every digest (which reopen the license's commitment, so
 * the contract can verify the claim), the indices of the canaries found, the confidence
 * and the file's hash as evidence. The owner's wallet signs and submits it.
 *
 * A license has at most one report. When it already has one, the same check prepares a
 * sighting instead (add_sighting with the file's hash and source), so a re-saved copy of
 * a leak never becomes a second report.
 *
 * The contract refuses a report on a copy the partner never claimed, so that is checked
 * first and explained in plain words.
 *
 * The salt goes public when the report is filed, as intended: anyone holding the leaked
 * file can then check the canary rows are in it. That exposes only this license's
 * canaries; every other license has its own salt. The salt is never sent to partners or
 * the public before that.
 */
import {
  CsvError,
  checkLeak,
  fileHash,
  parseCsv,
  schemaOf,
  toHex,
  type PublicColumn,
} from '@leaktrace/core';
import type { Chain } from '../chain.js';
import type { Repo } from '../data/repo.js';
import { ApiError, badRequest, conflict, forbidden, notFound } from '../errors.js';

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
  /**
   * 'report': sign file_report. 'sighting': the license already has report
   * `existingReportId` (file_report would be refused), so sign add_sighting with
   * evidenceHash and source to add this file to it.
   */
  mode: 'report' | 'sighting';
  existingReportId?: number;
  /** This exact file is already on the license's report, so neither call would be accepted. */
  alreadyRecorded: boolean;
}

/** What anyone needs, besides the ledger, to rebuild a canary row's digest. */
export interface ReportSchema {
  licenseId: number;
  /** In the master file's order. */
  columns: PublicColumn[];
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
    if (onChain.claimedAt === undefined) {
      throw conflict(
        'not_claimed',
        onChain.status === 'Revoked'
          ? `${record.label} never claimed this copy before the license was revoked, so it cannot be reported against them.`
          : `${record.label} has not claimed this copy yet, so there is no proof they received it. A leak can be reported only after the partner signs for their copy.`,
      );
    }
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
      mode: 'report',
      alreadyRecorded: false,
    };
    const [existing, recorded] = await Promise.all([
      this.chain.reportForLicense(licenseId),
      this.chain.findReport(licenseId, evidenceHash),
    ]);
    if (existing !== undefined) {
      prep.mode = 'sighting';
      prep.existingReportId = existing;
    }
    prep.alreadyRecorded = recorded !== undefined;
    return prep;
  }

  /**
   * The schema behind a reported license's digests: column names, order, kinds and how
   * dates are read. Public once the report is on the ledger, and never any value.
   */
  async publicSchema(licenseId: number): Promise<ReportSchema> {
    const record = await this.repo.getLicense(licenseId);
    if (!record) {
      throw notFound(
        'unknown_license',
        'This service does not hold the dataset behind this report, so it cannot say how its columns were laid out.',
      );
    }
    if ((await this.chain.reportForLicense(licenseId)) === undefined) {
      throw notFound(
        'no_report',
        `License ${licenseId} has no report, so nothing is published for it.`,
      );
    }
    const dataset = await this.repo.getDataset(record.datasetId);
    if (!dataset) throw new Error(`dataset ${record.datasetId} is missing`);
    const columns = schemaOf(dataset.profile).map((column, i): PublicColumn => {
      const out: PublicColumn = { header: dataset.profile.columns[i]!.header, kind: column.kind };
      if (column.options?.dayFirst !== undefined)
        out.options = { dayFirst: column.options.dayFirst };
      return out;
    });
    return { licenseId, columns };
  }
}
