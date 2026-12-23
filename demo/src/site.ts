/** The few LeakTrace API calls the seed makes, as the web app makes them. */
import type { Identity } from './identities.js';
import { withRetry } from './retry.js';

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface DatasetView {
  draftId: string;
  datasetId?: number;
  name: string;
  rowCount: number;
  fileHash: string;
}
export interface LicenseView {
  draftId: string;
  licenseId?: number;
  datasetId: number;
  partner: string;
  label: string;
  commitment: string;
  copyHash: string;
  canaryCount: number;
  downloads?: number;
}
export interface ReportPrep {
  salt: string;
  digests: string[];
  matchedIndices: number[];
  confidenceBps: number;
  evidenceHash: string;
  source: string;
  note: string;
  matched: number;
  total: number;
  mode: 'report' | 'sighting';
}
export interface LeakCheck {
  matches: { licenseId: number; label: string; matched: number; total: number }[];
  paused: unknown[];
}

const csvFile = (csv: string, name: string) => new File([csv], name, { type: 'text/csv' });

export class Site {
  constructor(
    readonly origin: string,
    private readonly fetch: Fetch = (url, init) => globalThis.fetch(url, init),
  ) {}

  private async call(path: string, init: RequestInit = {}): Promise<Response> {
    const res = await this.fetch(this.origin + path, init);
    if (!res.ok) {
      const body = (await res.json().catch(() => undefined)) as
        { error?: { code?: string; message?: string } } | undefined;
      const e = body?.error;
      // 502, 503 and 504 are worth another try; name them so reads are retried.
      const kind = res.status >= 502 ? 'network: ' : '';
      throw new Error(
        `${kind}${path.split('?')[0]} answered ${res.status} ${e?.code ?? ''}: ${e?.message ?? ''}`,
      );
    }
    return res;
  }

  private post(path: string, body: unknown, token?: string) {
    return this.call(path, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
  }

  health = () =>
    withRetry(
      async () => (await (await this.call('/api/health')).json()) as { contractId: string },
    );

  leakCheck = (csv: string) =>
    withRetry(async () => {
      const form = new FormData();
      form.append('file', csvFile(csv, 'leak.csv'));
      return (await (
        await this.call('/api/leak-check', { method: 'POST', body: form })
      ).json()) as LeakCheck;
    });

  async signIn(identity: Identity): Promise<Account> {
    const token = await withRetry(async () => {
      const { challenge, message } = (await (
        await this.post('/api/auth/challenge', { address: identity.address })
      ).json()) as { challenge: string; message: string };
      if (!message.includes('sign in to LeakTrace') || !message.includes(identity.address)) {
        throw new Error('the site asked to sign something other than a LeakTrace sign-in');
      }
      const signature = await identity.signMessage(message);
      return (
        (await (await this.post('/api/auth/verify', { challenge, signature })).json()) as {
          token: string;
        }
      ).token;
    });
    const get = <T>(path: string) =>
      withRetry(
        async () =>
          (await (
            await this.call(path, { headers: { Authorization: `Bearer ${token}` } })
          ).json()) as T,
      );
    const upload = async <T>(path: string, fields: Record<string, string | File>) => {
      const form = new FormData();
      for (const [key, value] of Object.entries(fields)) form.append(key, value);
      return (await (
        await this.call(path, {
          method: 'POST',
          body: form,
          headers: { Authorization: `Bearer ${token}` },
        })
      ).json()) as T;
    };
    return {
      datasets: () => get<DatasetView[]>('/api/datasets/mine'),
      // Uploads and prepared licenses are private drafts until they are on the ledger, so a
      // spare one from a repeated call is never used and harms nothing.
      uploadDataset: (name, csv, file) =>
        withRetry(() => upload<DatasetView>('/api/datasets', { name, file: csvFile(csv, file) })),
      // Confirming twice is fine, so a lost answer can be asked for again.
      confirmDataset: async (draftId, datasetId) => {
        await withRetry(() =>
          this.post(`/api/datasets/drafts/${draftId}/confirm`, { datasetId }, token),
        );
      },
      licenses: (datasetId) => get<LicenseView[]>(`/api/datasets/${datasetId}/licenses`),
      prepareLicense: (datasetId, partner, label) =>
        withRetry(
          async () =>
            (await (
              await this.post(`/api/datasets/${datasetId}/licenses`, { partner, label }, token)
            ).json()) as LicenseView,
        ),
      confirmLicense: async (draftId, licenseId) => {
        await withRetry(() =>
          this.post(`/api/licenses/drafts/${draftId}/confirm`, { licenseId }, token),
        );
      },
      prepareReport: (licenseId, csv, source, note) =>
        withRetry(() =>
          upload<ReportPrep>(`/api/licenses/${licenseId}/report-prep`, {
            file: csvFile(csv, 'leak.csv'),
            source,
            note,
          }),
        ),
      downloadCopy: (licenseId) =>
        withRetry(async () =>
          (
            await this.call(`/api/partner/licenses/${licenseId}/copy`, {
              headers: { Authorization: `Bearer ${token}` },
            })
          ).text(),
        ),
    };
  }
}

export interface Account {
  datasets(): Promise<DatasetView[]>;
  uploadDataset(name: string, csv: string, file: string): Promise<DatasetView>;
  confirmDataset(draftId: string, datasetId: number): Promise<void>;
  licenses(datasetId: number): Promise<LicenseView[]>;
  prepareLicense(datasetId: number, partner: string, label: string): Promise<LicenseView>;
  confirmLicense(draftId: string, licenseId: number): Promise<void>;
  prepareReport(licenseId: number, csv: string, source: string, note: string): Promise<ReportPrep>;
  downloadCopy(licenseId: number): Promise<string>;
}
