/**
 * Public leak check. Anyone can upload a file they found; it is matched against the
 * canaries of every registered license. The file itself is never stored.
 *
 * The answer names the partner, how many of their canaries were found and the confidence,
 * plus the column mapping for datasets that matched. It never says which rows matched or
 * what any canary is.
 *
 * Probing. Any checker that answers "are canaries in this file?" can be queried over and
 * over with edited files to work out which rows are canaries. Two defences:
 *   1. Every check of a file holding a dataset's real rows or any of its canaries is logged
 *      for that dataset's owner (time, file hash, licenses matched). Probing for canaries
 *      means uploading files that contain your own canaries, so it names you to the owner.
 *   2. Each dataset gets a daily budget of such checks. Once it is used up, the dataset's
 *      public results pause until the next day (UTC), and the paused answer is the same
 *      whether or not the file holds canaries, so it gives nothing away.
 *   3. A file that is already on a public report is exempt from the budget. Its hash and the
 *      result are on the ledger, so checking it again reveals nothing new.
 * On top, each client has an hourly limit on checks of any kind.
 */
import {
  CsvError,
  IDENTIFYING_KINDS,
  checkLeak,
  fileHash,
  mapColumns,
  parseCsv,
  referenceValues,
  toHex,
  type ColumnKind,
} from '@leaktrace/core';
import type { Chain } from '../chain.js';
import type { Repo } from '../data/repo.js';
import { ApiError, badRequest, forbidden, notFound } from '../errors.js';

/** A file "targets" a dataset when an identifying column is mostly the dataset's real values. */
const TARGET_OVERLAP = 0.5;

export interface PublicMatch {
  datasetId: number;
  datasetName: string;
  licenseId: number;
  partner: string;
  label: string;
  matched: number;
  total: number;
  /** 0 to 10000. */
  confidenceBps: number;
  mapping: {
    leakedColumn: number;
    leakedHeader?: string;
    masterHeader: string;
    kind: ColumnKind;
  }[];
}

export interface PublicLeakCheck {
  fileHash: string;
  dataRows: number;
  datasetsChecked: number;
  /** Most confident first. Empty when no canary was found. */
  matches: PublicMatch[];
  /** Datasets this file relates to whose public checks are paused for today. */
  paused: { datasetId: number; datasetName: string }[];
}

export interface LeakCheckLimits {
  perClientPerHour: number;
  perDatasetPerDay: number;
}

export class LeakCheckService {
  constructor(
    private readonly repo: Repo,
    private readonly chain: Pick<Chain, 'findReport'>,
    private readonly limits: LeakCheckLimits,
    private readonly now: () => number,
  ) {}

  /** Whether this exact file is on the public report of every license it matched. */
  private async alreadyReported(licenseIds: number[], evidenceHash: string): Promise<boolean> {
    if (licenseIds.length === 0) return false;
    try {
      const reports = await Promise.all(
        licenseIds.map((id) => this.chain.findReport(id, evidenceHash)),
      );
      return reports.every((id) => id !== undefined);
    } catch {
      // The ledger could not be read: apply the budget as for any other file.
      return false;
    }
  }

  /** `client` is an opaque key for the caller (a salted hash of their IP). */
  async check(file: Uint8Array, client: string): Promise<PublicLeakCheck> {
    const now = this.now();
    const hour = Math.floor(now / 3600);
    if (
      !(await this.repo.takeSlot(
        `rate/leak-check/${client}/${hour}/`,
        this.limits.perClientPerHour,
      ))
    ) {
      throw new ApiError(
        429,
        'too_many_checks',
        'Too many checks from your connection. Please try again in an hour.',
      );
    }

    let leakedRows;
    try {
      leakedRows = parseCsv(new TextDecoder('utf-8', { fatal: true }).decode(file));
    } catch (error) {
      const reason = error instanceof CsvError ? `: ${error.message}` : '';
      throw badRequest('invalid_csv', `The file is not a readable UTF-8 CSV${reason}.`);
    }

    const hash = toHex(fileHash(file));
    const day = new Date(now * 1000).toISOString().slice(0, 10);
    const datasets = await this.repo.listDatasets();
    const matches: PublicMatch[] = [];
    const paused: PublicLeakCheck['paused'] = [];
    // From the matcher once it runs (it knows whether row one is a header).
    let dataRows: number | undefined;

    for (const dataset of datasets) {
      const datasetId = dataset.chainId!;
      const licenses = (await this.repo.listLicenseDrafts(datasetId)).filter(
        (l) => l.chainId !== undefined,
      );
      if (licenses.length === 0) continue;
      const master = await this.repo.getMaster(dataset.draftId);
      if (!master) throw new Error(`master file for dataset ${datasetId} is missing`);
      const masterRows = parseCsv(new TextDecoder().decode(master));

      const result = checkLeak({
        file,
        profile: dataset.profile,
        masterRows,
        licenses: licenses.map((l) => ({
          licenseId: l.chainId!,
          label: l.label,
          canonical: l.canonical,
        })),
      });
      dataRows = result.dataRows;

      // Measured against the real rows only, so whether a file counts never depends on canaries.
      const targeted = mapColumns(
        leakedRows,
        dataset.profile,
        referenceValues(dataset.profile, masterRows.slice(1)),
      ).mappings.some((m) => IDENTIFYING_KINDS.includes(m.kind) && m.overlap >= TARGET_OVERLAP);
      if (!targeted && result.matches.length === 0) continue;

      const found = result.matches.map((match) => {
        const license = licenses.find((l) => l.chainId === match.licenseId)!;
        return { match, license };
      });
      const reported = await this.alreadyReported(
        found.map(({ match }) => match.licenseId),
        hash,
      );
      const allowed =
        reported ||
        (await this.repo.takePublicCheck(datasetId, day, this.limits.perDatasetPerDay, {
          at: now,
          fileHash: hash,
          dataRows: result.dataRows,
          matches: found.map(({ match, license }) => ({
            licenseId: match.licenseId,
            label: license.label,
            matched: match.found.length,
            total: match.total,
            confidenceBps: match.confidenceBps,
          })),
        }));
      if (!allowed) {
        paused.push({ datasetId, datasetName: dataset.name });
        continue;
      }

      const mapping = result.mappings.map((m) => {
        const column: PublicMatch['mapping'][number] = {
          leakedColumn: m.leaked,
          masterHeader: m.masterHeader,
          kind: m.kind,
        };
        if (m.leakedHeader !== undefined) column.leakedHeader = m.leakedHeader;
        return column;
      });
      for (const { match, license } of found) {
        matches.push({
          datasetId,
          datasetName: dataset.name,
          licenseId: match.licenseId,
          partner: license.partner,
          label: license.label,
          matched: match.found.length,
          total: match.total,
          confidenceBps: match.confidenceBps,
          mapping,
        });
      }
    }

    matches.sort((a, b) => b.confidenceBps - a.confidenceBps || b.matched - a.matched);
    return {
      fileHash: hash,
      dataRows: dataRows ?? leakedRows.length,
      datasetsChecked: datasets.length,
      matches,
      paused,
    };
  }

  /** The owner's view: every public check that touched their dataset, newest first. */
  async listForOwner(owner: string, datasetId: number) {
    const dataset = await this.repo.getDataset(datasetId);
    if (!dataset || dataset.chainId === undefined) {
      throw notFound('dataset_not_found', `Dataset ${datasetId} is not registered here.`);
    }
    if (dataset.owner !== owner)
      throw forbidden('not_owner', 'This dataset belongs to another wallet.');
    return this.repo.listPublicChecks(datasetId);
  }
}
