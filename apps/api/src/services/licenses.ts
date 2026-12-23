/**
 * License issuing. For each partner the service generates fresh canary rows in the
 * dataset's style, unique across every license on the dataset, hides them in a copy of
 * the master file and commits to them. The owner's wallet signs issue_license with the
 * commitment and the copy's hash; the canaries and salt stay private here.
 */
import { randomBytes } from 'node:crypto';
import {
  buildPartnerCopy,
  CanaryError,
  detectDelimiter,
  DEFAULT_CANARY_COUNT,
  generateCanaries,
  indexRows,
  parseCsv,
  toHex,
  type CanaryIndex,
  type Row,
} from '@leaktrace/core';
import { StrKey } from '@stellar/stellar-sdk';
import type { Chain } from '../chain.js';
import type { DatasetRecord, LicenseRecord, Repo } from '../data/repo.js';
import { ApiError, badRequest, conflict, forbidden, notFound } from '../errors.js';

export const MAX_LABEL_LENGTH = 48;

/** What the owner's wallet signs, and what the owner sees. Never includes canaries or salt. */
export interface LicenseSummary {
  draftId: string;
  licenseId?: number;
  datasetId: number;
  partner: string;
  label: string;
  commitment: string;
  copyHash: string;
  canaryCount: number;
  createdAt: number;
}

export function summarizeLicense(record: LicenseRecord): LicenseSummary {
  const summary: LicenseSummary = {
    draftId: record.draftId,
    datasetId: record.datasetId,
    partner: record.partner,
    label: record.label,
    commitment: record.commitment,
    copyHash: record.copyHash,
    canaryCount: record.canonical.length,
    createdAt: record.createdAt,
  };
  if (record.chainId !== undefined) summary.licenseId = record.chainId;
  return summary;
}

export interface LicenseStatusView extends LicenseSummary {
  status?: 'Active' | 'Revoked';
  claimedAt?: number;
  /** Downloads of the partner's copy; the full log is at /api/owner/licenses/:id/downloads. */
  downloads?: number;
}

export class LicenseService {
  constructor(
    private readonly repo: Repo,
    private readonly chain: Chain,
    private readonly now: () => number,
  ) {}

  /** The confirmed dataset, if the caller owns it. */
  async ownedDataset(owner: string, datasetId: number): Promise<DatasetRecord> {
    const dataset = await this.repo.getDataset(datasetId);
    if (!dataset)
      throw notFound('dataset_not_found', `Dataset ${datasetId} is not registered here.`);
    if (dataset.owner !== owner)
      throw forbidden('not_owner', 'This dataset belongs to another wallet.');
    return dataset;
  }

  async masterRows(dataset: DatasetRecord): Promise<{ rows: Row[]; text: string }> {
    const bytes = await this.repo.getMaster(dataset.draftId);
    if (!bytes) throw new Error(`master file for draft ${dataset.draftId} is missing`);
    const text = new TextDecoder().decode(bytes);
    return { rows: parseCsv(text), text };
  }

  async createDraft(
    owner: string,
    datasetId: number,
    partner: string,
    label: string,
  ): Promise<LicenseSummary> {
    const dataset = await this.ownedDataset(owner, datasetId);
    if (!StrKey.isValidEd25519PublicKey(partner)) {
      throw badRequest('invalid_partner', 'The partner must be a Stellar account address (G...).');
    }
    if (partner === owner)
      throw badRequest('self_license', 'You cannot license a dataset to yourself.');
    const trimmed = label.trim();
    if (trimmed === '')
      throw badRequest('invalid_label', 'Give the license a label, such as the partner name.');
    if (new TextEncoder().encode(trimmed).length > MAX_LABEL_LENGTH) {
      throw badRequest('invalid_label', `Keep the label under ${MAX_LABEL_LENGTH} characters.`);
    }
    const existing = await this.chain.findLicense(datasetId, partner);
    if (existing !== undefined) {
      throw conflict(
        'partner_already_licensed',
        `This partner already holds license ${existing} on this dataset.`,
        {
          licenseId: existing,
        },
      );
    }

    // Every canary ever generated for this dataset, so no row or identifying value repeats.
    const drafts = await this.repo.listLicenseDrafts(datasetId);
    const issued: CanaryIndex = { rows: new Set(), keys: new Set() };
    for (const draft of drafts) {
      const index = indexRows(dataset.profile, draft.canaries);
      index.rows.forEach((r) => issued.rows.add(r));
      index.keys.forEach((k) => issued.keys.add(k));
    }

    const { rows, text } = await this.masterRows(dataset);
    let copy;
    try {
      const canaries = generateCanaries(dataset.profile, rows, {
        count: DEFAULT_CANARY_COUNT,
        issued,
      });
      copy = buildPartnerCopy(dataset.profile, rows, canaries, {
        delimiter: detectDelimiter(text),
      });
    } catch (error) {
      if (error instanceof CanaryError) {
        throw new ApiError(
          422,
          'canaries_failed',
          'Could not make enough unique canary rows for this dataset. Datasets with more varied rows work better.',
        );
      }
      throw error;
    }

    const record: LicenseRecord = {
      draftId: randomBytes(16).toString('hex'),
      datasetId,
      owner,
      partner,
      label: trimmed,
      canaries: copy.canaries,
      canonical: copy.canonical,
      positions: copy.positions,
      salt: toHex(copy.salt),
      digests: copy.digests.map(toHex),
      commitment: toHex(copy.commitment),
      copyHash: toHex(copy.copyHash),
      createdAt: this.now(),
    };
    await this.repo.saveLicense(record, new TextEncoder().encode(copy.csv));
    return summarizeLicense(record);
  }

  /** Links a draft to the license the owner issued on-chain, after checking it. */
  async confirm(owner: string, draftId: string, licenseId: number): Promise<LicenseSummary> {
    const record = await this.repo.getLicenseDraft(draftId);
    if (!record) throw notFound('license_not_found', 'No such license draft.');
    if (record.owner !== owner)
      throw forbidden('not_owner', 'This license belongs to another wallet.');
    if (record.chainId !== undefined) {
      if (record.chainId === licenseId) {
        // Repeat the last step in case an earlier attempt stopped before it.
        await this.repo.indexForPartner(record);
        return summarizeLicense(record);
      }
      throw conflict(
        'already_confirmed',
        `This draft is already issued as license ${record.chainId}.`,
      );
    }

    const onChain = await this.chain.getLicense(licenseId);
    if (!onChain) throw notFound('not_on_chain', `License ${licenseId} is not on the ledger yet.`);
    const checks: [boolean, string][] = [
      [onChain.datasetId === record.datasetId, 'dataset'],
      [onChain.partner === record.partner, 'partner'],
      [onChain.label === record.label, 'label'],
      [onChain.commitment === record.commitment, 'commitment'],
      [onChain.copyHash === record.copyHash, 'copy hash'],
      [onChain.canaryCount === record.canonical.length, 'canary count'],
    ];
    const mismatch = checks.find(([ok]) => !ok)?.[1];
    if (mismatch) {
      throw conflict(
        'chain_mismatch',
        `License ${licenseId} on the ledger has a different ${mismatch}.`,
      );
    }

    // The link is created once; a retry after a failed save finds its own link and finishes.
    const linked =
      (await this.repo.linkLicense(licenseId, draftId)) ||
      (await this.repo.licenseLink(licenseId)) === draftId;
    if (!linked) {
      throw conflict(
        'already_confirmed',
        `License ${licenseId} is already linked to another draft.`,
      );
    }
    record.chainId = licenseId;
    await this.repo.saveLicense(record);
    await this.repo.indexForPartner(record);
    return summarizeLicense(record);
  }

  /** The owner's view of a dataset's licenses, with live status from the ledger. */
  async listForDataset(owner: string, datasetId: number): Promise<LicenseStatusView[]> {
    // Read together to save a round trip; a caller who is not the owner still gets nothing.
    const [, drafts] = await Promise.all([
      this.ownedDataset(owner, datasetId),
      this.repo.listLicenseDrafts(datasetId),
    ]);
    const views = await Promise.all(
      drafts.map(async (record): Promise<LicenseStatusView> => {
        const view: LicenseStatusView = summarizeLicense(record);
        if (record.chainId === undefined) return view;
        const [onChain, downloads] = await Promise.all([
          this.chain.getLicense(record.chainId),
          this.repo.listDownloads(record.chainId),
        ]);
        if (onChain) {
          view.status = onChain.status;
          if (onChain.claimedAt !== undefined) view.claimedAt = onChain.claimedAt;
        }
        view.downloads = downloads.length;
        return view;
      }),
    );
    return views.sort((a, b) => a.createdAt - b.createdAt || a.draftId.localeCompare(b.draftId));
  }
}
