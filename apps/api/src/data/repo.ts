/**
 * The data layer: the only code that knows storage keys. Everything is encrypted by
 * EncryptedStore underneath.
 *
 *   datasets/drafts/<draftId>.json   dataset record (profile, owner, chain id once confirmed)
 *   datasets/chain/<chainId>.json    chain id -> draft id, created once (atomic)
 *   masters/<draftId>.csv            the master file
 *   licenses/drafts/<draftId>.json   license record (canaries, salt, commitment, chain id)
 *   licenses/by-dataset/<datasetId>/<draftId>.json   index of license drafts per dataset
 *   licenses/chain/<chainId>.json    chain id -> draft id, created once (atomic)
 *   licenses/by-partner/<address>/<draftId>.json     index of confirmed licenses per partner
 *   copies/<draftId>.csv             the partner's copy, exactly as hashed on-chain
 *   downloads/<chainId>/<n>.json     one entry per download of the copy (slots created atomically)
 *   public-checks/<datasetId>/<day>/<n>.json   public checks touching a dataset, for its owner
 *   rate/<bucket>/<n>.json           request counters (slots created atomically)
 */
import type { DatasetProfile } from '@leaktrace/core';
import type { EncryptedStore } from './encrypted-store.js';

/** One download of a partner's copy: when, and by which wallet. */
export interface DownloadLog {
  at: number;
  wallet: string;
}

export interface DatasetRecord {
  draftId: string;
  owner: string;
  name: string;
  fileHash: string;
  rowCount: number;
  profile: DatasetProfile;
  createdAt: number;
  chainId?: number;
}

export interface LicenseRecord {
  draftId: string;
  datasetId: number;
  owner: string;
  partner: string;
  label: string;
  /** Canary rows as inserted in the copy. Private. */
  canaries: string[][];
  /** Canonical canary rows, in commitment order. Private. */
  canonical: string[];
  positions: number[];
  /** Hex. Private until a report reveals it. */
  salt: string;
  digests: string[];
  commitment: string;
  copyHash: string;
  createdAt: number;
  chainId?: number;
}

/** A public leak check that touched a dataset, as its owner sees it. */
export interface PublicCheckLog {
  at: number;
  fileHash: string;
  dataRows: number;
  matches: {
    licenseId: number;
    label: string;
    matched: number;
    total: number;
    confidenceBps: number;
  }[];
}

export class Repo {
  constructor(private readonly store: EncryptedStore) {}

  // ---------------------------------------------------------------- datasets

  async saveDataset(record: DatasetRecord, master?: Uint8Array): Promise<void> {
    if (master) await this.store.setBytes(`masters/${record.draftId}.csv`, master);
    await this.store.setJson(`datasets/drafts/${record.draftId}.json`, record);
  }

  getDatasetDraft(draftId: string): Promise<DatasetRecord | undefined> {
    return this.store.getJson<DatasetRecord>(`datasets/drafts/${draftId}.json`);
  }

  /** Claims a chain id for a draft. False if the chain id is already linked. */
  linkDataset(chainId: number, draftId: string): Promise<boolean> {
    return this.store.createJson(`datasets/chain/${chainId}.json`, { draftId });
  }

  /** The draft a chain id is linked to, if any. */
  async datasetLink(chainId: number): Promise<string | undefined> {
    return (await this.store.getJson<{ draftId: string }>(`datasets/chain/${chainId}.json`))
      ?.draftId;
  }

  async getDataset(chainId: number): Promise<DatasetRecord | undefined> {
    const link = await this.store.getJson<{ draftId: string }>(`datasets/chain/${chainId}.json`);
    return link && this.getDatasetDraft(link.draftId);
  }

  async listDatasets(): Promise<DatasetRecord[]> {
    const keys = await this.store.list('datasets/chain/');
    const records = await Promise.all(
      keys.map((key) =>
        this.getDataset(Number(key.slice('datasets/chain/'.length, -'.json'.length))),
      ),
    );
    return records.filter((r): r is DatasetRecord => r !== undefined && r.chainId !== undefined);
  }

  /** Every dataset upload, confirmed or not. */
  async listDatasetDrafts(): Promise<DatasetRecord[]> {
    const keys = await this.store.list('datasets/drafts/');
    const records = await Promise.all(
      keys.map((key) =>
        this.getDatasetDraft(key.slice('datasets/drafts/'.length, -'.json'.length)),
      ),
    );
    return records.filter((r): r is DatasetRecord => r !== undefined);
  }

  getMaster(draftId: string): Promise<Uint8Array | undefined> {
    return this.store.getBytes(`masters/${draftId}.csv`);
  }

  // ---------------------------------------------------------------- licenses

  async saveLicense(record: LicenseRecord, copy?: Uint8Array): Promise<void> {
    if (copy) await this.store.setBytes(`copies/${record.draftId}.csv`, copy);
    await this.store.setJson(`licenses/drafts/${record.draftId}.json`, record);
    await this.store.setJson(`licenses/by-dataset/${record.datasetId}/${record.draftId}.json`, {});
  }

  getLicenseDraft(draftId: string): Promise<LicenseRecord | undefined> {
    return this.store.getJson<LicenseRecord>(`licenses/drafts/${draftId}.json`);
  }

  /** Every license draft on a dataset, confirmed or not. */
  async listLicenseDrafts(datasetId: number): Promise<LicenseRecord[]> {
    const prefix = `licenses/by-dataset/${datasetId}/`;
    const keys = await this.store.list(prefix);
    const records = await Promise.all(
      keys.map((key) => this.getLicenseDraft(key.slice(prefix.length, -'.json'.length))),
    );
    return records.filter((r): r is LicenseRecord => r !== undefined);
  }

  /** Claims a chain id for a license draft. False if the chain id is already linked. */
  linkLicense(chainId: number, draftId: string): Promise<boolean> {
    return this.store.createJson(`licenses/chain/${chainId}.json`, { draftId });
  }

  /** Records a confirmed license under its partner, for the partner's own list. */
  async indexForPartner(record: LicenseRecord): Promise<void> {
    await this.store.setJson(`licenses/by-partner/${record.partner}/${record.draftId}.json`, {});
  }

  async listForPartner(partner: string): Promise<LicenseRecord[]> {
    const prefix = `licenses/by-partner/${partner}/`;
    const keys = await this.store.list(prefix);
    const records = await Promise.all(
      keys.map((key) => this.getLicenseDraft(key.slice(prefix.length, -'.json'.length))),
    );
    return records.filter((r): r is LicenseRecord => r?.chainId !== undefined);
  }

  /** Marks a copy as delivered. False if it already was: each copy is served once. */
  /**
   * Records one download of a license's copy. Each entry takes its own numbered slot,
   * created atomically, so simultaneous downloads are all recorded.
   */
  async logDownload(chainId: number, entry: DownloadLog): Promise<void> {
    if (!(await this.takeSlot(`downloads/${chainId}/`, Number.MAX_SAFE_INTEGER, entry))) {
      throw new Error(`license ${chainId}: could not record the download`);
    }
  }

  /** Every download of a license's copy, newest first. */
  async listDownloads(chainId: number): Promise<DownloadLog[]> {
    const keys = await this.store.list(`downloads/${chainId}/`);
    const logs = await Promise.all(keys.map((key) => this.store.getJson<DownloadLog>(key)));
    return logs.filter((l): l is DownloadLog => l !== undefined).sort((a, b) => b.at - a.at);
  }

  /** The draft a chain id is linked to, if any. */
  async licenseLink(chainId: number): Promise<string | undefined> {
    return (await this.store.getJson<{ draftId: string }>(`licenses/chain/${chainId}.json`))
      ?.draftId;
  }

  async getLicense(chainId: number): Promise<LicenseRecord | undefined> {
    const link = await this.store.getJson<{ draftId: string }>(`licenses/chain/${chainId}.json`);
    return link && this.getLicenseDraft(link.draftId);
  }

  getCopy(draftId: string): Promise<Uint8Array | undefined> {
    return this.store.getBytes(`copies/${draftId}.csv`);
  }

  // ---------------------------------------------------------------- limits

  /**
   * Takes one of `limit` numbered slots under a prefix; false when all are taken. Each slot
   * is created atomically, so concurrent requests can never both get the same one.
   */
  async takeSlot(prefix: string, limit: number, value: unknown = {}): Promise<boolean> {
    const taken = (await this.store.list(prefix)).length;
    for (let n = taken; n < limit; n++) {
      if (await this.store.createJson(`${prefix}${String(n).padStart(4, '0')}.json`, value))
        return true;
    }
    return false;
  }

  /** Takes a public check slot for a dataset on a day, recording the check for the owner. */
  takePublicCheck(
    datasetId: number,
    day: string,
    limit: number,
    log: PublicCheckLog,
  ): Promise<boolean> {
    return this.takeSlot(`public-checks/${datasetId}/${day}/`, limit, log);
  }

  async listPublicChecks(datasetId: number): Promise<PublicCheckLog[]> {
    const keys = await this.store.list(`public-checks/${datasetId}/`);
    const logs = await Promise.all(keys.map((key) => this.store.getJson<PublicCheckLog>(key)));
    return logs.filter((l): l is PublicCheckLog => l !== undefined).sort((a, b) => b.at - a.at);
  }
}
