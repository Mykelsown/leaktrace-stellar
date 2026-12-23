/**
 * The partner's side. A partner sees the licenses issued to their wallet, signs
 * claim_copy on-chain with the copy's hash (their public receipt for exactly that file),
 * and then downloads the copy, as many times as they need. The service hands the file
 * over only when the ledger shows the claim, the license is active and the stored file
 * still has the claimed hash. Every download is logged (time and wallet) for the owner.
 */
import { bytesEqual, fileHash, fromHex } from '@leaktrace/core';
import type { Chain, ChainLicense } from '../chain.js';
import type { DownloadLog, LicenseRecord, Repo } from '../data/repo.js';
import { conflict, forbidden, notFound } from '../errors.js';

export interface PartnerLicense {
  licenseId: number;
  datasetId: number;
  datasetName: string;
  label: string;
  owner: string;
  copyHash: string;
  canaryCount: number;
  status: 'Active' | 'Revoked';
  claimedAt?: number;
  /** How many times the copy has been downloaded, and when last. */
  downloads: number;
  lastDownloadedAt?: number;
}

export interface CopyDownload {
  filename: string;
  bytes: Uint8Array;
}

/** A safe download name from the dataset name. */
export function copyFilename(datasetName: string, licenseId: number): string {
  const base = datasetName
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .toLowerCase()
    .slice(0, 48);
  return `${base || 'dataset'}-license-${licenseId}.csv`;
}

export class CopyService {
  constructor(
    private readonly repo: Repo,
    private readonly chain: Chain,
    private readonly now: () => number,
  ) {}

  /** The license, its on-chain state, and a check that the caller is its partner. */
  private async partnerLicense(
    partner: string,
    licenseId: number,
  ): Promise<[LicenseRecord, ChainLicense]> {
    const record = await this.repo.getLicense(licenseId);
    if (!record)
      throw notFound('license_not_found', `License ${licenseId} is not registered here.`);
    if (record.partner !== partner)
      throw forbidden('not_partner', 'This license was issued to another wallet.');
    const onChain = await this.chain.getLicense(licenseId);
    if (!onChain) throw notFound('not_on_chain', `License ${licenseId} is not on the ledger.`);
    return [record, onChain];
  }

  private async view(record: LicenseRecord, onChain: ChainLicense): Promise<PartnerLicense> {
    const [dataset, downloads] = await Promise.all([
      this.repo.getDataset(record.datasetId),
      this.repo.listDownloads(onChain.id),
    ]);
    const view: PartnerLicense = {
      licenseId: onChain.id,
      datasetId: record.datasetId,
      datasetName: dataset?.name ?? `Dataset ${record.datasetId}`,
      label: record.label,
      owner: record.owner,
      copyHash: record.copyHash,
      canaryCount: record.canonical.length,
      status: onChain.status,
      downloads: 0,
    };
    if (onChain.claimedAt !== undefined) view.claimedAt = onChain.claimedAt;
    view.downloads = downloads.length;
    if (downloads[0]) view.lastDownloadedAt = downloads[0].at;
    return view;
  }

  async listForPartner(partner: string): Promise<PartnerLicense[]> {
    const records = await this.repo.listForPartner(partner);
    const views = await Promise.all(
      records.map(async (record) => {
        const onChain = await this.chain.getLicense(record.chainId!);
        return onChain && this.view(record, onChain);
      }),
    );
    return views
      .filter((v): v is PartnerLicense => v !== undefined)
      .sort((a, b) => a.licenseId - b.licenseId);
  }

  async get(partner: string, licenseId: number): Promise<PartnerLicense> {
    const [record, onChain] = await this.partnerLicense(partner, licenseId);
    return this.view(record, onChain);
  }

  /**
   * Hands over the copy after the on-chain claim, as often as the partner asks, while the
   * license is active. Always the stored copy, checked against the on-chain copy hash:
   * a copy is never regenerated, since new canaries would not match the commitment.
   * Every download is logged for the owner.
   */
  async download(partner: string, licenseId: number): Promise<CopyDownload> {
    const [record, onChain] = await this.partnerLicense(partner, licenseId);
    if (onChain.status === 'Revoked') {
      throw forbidden(
        'license_revoked',
        'This license has been revoked, so its copy is no longer available.',
      );
    }
    if (onChain.claimedAt === undefined) {
      throw conflict('not_claimed', 'Sign the claim for this copy with your wallet first.');
    }
    if (onChain.copyHash !== record.copyHash) {
      throw new Error(`license ${licenseId}: on-chain copy hash differs from the stored record`);
    }
    const bytes = await this.repo.getCopy(record.draftId);
    if (!bytes || !bytesEqual(fileHash(bytes), fromHex(record.copyHash))) {
      throw new Error(`license ${licenseId}: stored copy is missing or does not match its hash`);
    }
    const dataset = await this.repo.getDataset(record.datasetId);
    const filename = copyFilename(dataset?.name ?? 'dataset', licenseId);
    await this.repo.logDownload(licenseId, { at: this.now(), wallet: partner });
    return { filename, bytes };
  }

  /** Owner only: every download of one of their licenses' copies, newest first. */
  async listDownloads(owner: string, licenseId: number): Promise<DownloadLog[]> {
    const record = await this.repo.getLicense(licenseId);
    if (!record)
      throw notFound('license_not_found', `License ${licenseId} is not registered here.`);
    if (record.owner !== owner)
      throw forbidden('not_owner', 'Only the dataset owner can see who downloaded this copy.');
    return this.repo.listDownloads(licenseId);
  }
}
