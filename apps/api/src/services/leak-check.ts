/**
 * Public leak check. Anyone can upload a file they found; it is matched against the
 * canaries of every registered license and nothing is stored, only its hash is returned.
 *
 * The answer names the partner, how many of their canaries were found and the confidence,
 * plus the column mapping for datasets that matched. It never says which rows matched or
 * what any canary is: that would let a leaker find and strip their canaries.
 */
import { CsvError, checkLeak, fileHash, parseCsv, toHex, type ColumnKind } from '@leaktrace/core';
import type { Repo } from '../data/repo.js';
import { badRequest } from '../errors.js';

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
}

export class LeakCheckService {
  constructor(private readonly repo: Repo) {}

  async check(file: Uint8Array): Promise<PublicLeakCheck> {
    let rowCount: number;
    try {
      rowCount = parseCsv(new TextDecoder('utf-8', { fatal: true }).decode(file)).length;
    } catch (error) {
      const reason = error instanceof CsvError ? `: ${error.message}` : '';
      throw badRequest('invalid_csv', `The file is not a readable UTF-8 CSV${reason}.`);
    }

    const datasets = await this.repo.listDatasets();
    const matches: PublicMatch[] = [];
    // From the matcher once it runs (it knows whether row one is a header).
    let dataRows: number | undefined;

    for (const dataset of datasets) {
      const licenses = (await this.repo.listLicenseDrafts(dataset.chainId!)).filter(
        (l) => l.chainId !== undefined,
      );
      if (licenses.length === 0) continue;
      const master = await this.repo.getMaster(dataset.draftId);
      if (!master) throw new Error(`master file for dataset ${dataset.chainId} is missing`);
      const result = checkLeak({
        file,
        profile: dataset.profile,
        masterRows: parseCsv(new TextDecoder().decode(master)),
        licenses: licenses.map((l) => ({
          licenseId: l.chainId!,
          label: l.label,
          canonical: l.canonical,
        })),
      });
      dataRows = result.dataRows;
      const mapping = result.mappings.map((m) => {
        const column: PublicMatch['mapping'][number] = {
          leakedColumn: m.leaked,
          masterHeader: m.masterHeader,
          kind: m.kind,
        };
        if (m.leakedHeader !== undefined) column.leakedHeader = m.leakedHeader;
        return column;
      });
      for (const match of result.matches) {
        const license = licenses.find((l) => l.chainId === match.licenseId)!;
        matches.push({
          datasetId: dataset.chainId!,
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
      fileHash: toHex(fileHash(file)),
      dataRows: dataRows ?? rowCount,
      datasetsChecked: datasets.length,
      matches,
    };
  }
}
