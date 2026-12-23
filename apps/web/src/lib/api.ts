/**
 * Typed client for the LeakTrace API. Shapes mirror apps/api/src/services; the API is the
 * source of truth, so keep these in step with it.
 */
import type { PublicColumn } from '@leaktrace/core';
import { config } from '../config';

export type ColumnKind =
  'name' | 'phone' | 'email' | 'date' | 'amount' | 'category' | 'id' | 'text';

export interface DatasetSummary {
  draftId: string;
  datasetId?: number;
  name: string;
  rowCount: number;
  fileHash: string;
  columns: { header: string; kind: ColumnKind }[];
  createdAt: number;
}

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

export interface LicenseStatusView extends LicenseSummary {
  status?: 'Active' | 'Revoked';
  claimedAt?: number;
  downloads?: number;
}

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
  downloads: number;
  lastDownloadedAt?: number;
}

export interface DownloadLog {
  at: number;
  wallet: string;
}

export interface PublicMatch {
  datasetId: number;
  datasetName: string;
  licenseId: number;
  partner: string;
  label: string;
  matched: number;
  total: number;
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
  matches: PublicMatch[];
  paused: { datasetId: number; datasetName: string }[];
}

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

export interface ReportPrep {
  licenseId: number;
  datasetId: number;
  partner: string;
  label: string;
  salt: string;
  digests: string[];
  matchedIndices: number[];
  confidenceBps: number;
  evidenceHash: string;
  source: string;
  note: string;
  matched: number;
  total: number;
  revoked: boolean;
  mode: 'report' | 'sighting';
  existingReportId?: number;
  alreadyRecorded: boolean;
}

export interface Session {
  token: string;
  address: string;
  expiresAt: number;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Fired when the API rejects a session token, so the app can ask the wallet to sign in again. */
export const SESSION_REJECTED = 'leaktrace:session-rejected';

interface RequestOptions {
  method?: 'GET' | 'POST';
  token?: string | undefined;
  json?: unknown;
  form?: FormData;
}

async function send(path: string, options: RequestOptions = {}): Promise<Response> {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  let body: BodyInit | undefined;
  if (options.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.json);
  } else if (options.form) {
    body = options.form;
  }
  let res: Response;
  try {
    res = await fetch(`${config.apiUrl}${path}`, {
      method: options.method ?? (body ? 'POST' : 'GET'),
      headers,
      ...(body ? { body } : {}),
    });
  } catch {
    throw new ApiError(
      0,
      'network',
      'Could not reach the LeakTrace service. Check your connection.',
    );
  }
  if (!res.ok) {
    let code = 'http_error';
    let message = `The service answered with an error (${res.status}).`;
    try {
      const data = (await res.json()) as { error?: { code?: string; message?: string } };
      if (data.error?.code) code = data.error.code;
      if (data.error?.message) message = data.error.message;
    } catch {
      // keep the generic message
    }
    if (res.status === 401 && options.token) {
      globalThis.dispatchEvent?.(new CustomEvent(SESSION_REJECTED, { detail: options.token }));
    }
    throw new ApiError(res.status, code, message);
  }
  return res;
}

async function json<T>(path: string, options?: RequestOptions): Promise<T> {
  return (await (await send(path, options)).json()) as T;
}

function upload(fields: Record<string, string | File>): FormData {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  return form;
}

/** Filename from a Content-Disposition header, if it names one. */
export function attachmentName(header: string | null): string | undefined {
  return header ? /filename="([^"]+)"/.exec(header)?.[1] : undefined;
}

export const api = {
  challenge: (address: string) =>
    json<{ challenge: string; message: string; expiresAt: number }>('/api/auth/challenge', {
      json: { address },
    }),
  verify: (challenge: string, signature: string) =>
    json<Session>('/api/auth/verify', { json: { challenge, signature } }),

  // Owner
  uploadDataset: (token: string, name: string, file: File) =>
    json<DatasetSummary>('/api/datasets', { token, form: upload({ name, file }) }),
  confirmDataset: (token: string, draftId: string, datasetId: number) =>
    json<DatasetSummary>(`/api/datasets/drafts/${draftId}/confirm`, {
      token,
      json: { datasetId },
    }),
  myDatasets: (token: string) => json<DatasetSummary[]>('/api/datasets/mine', { token }),
  prepareLicense: (token: string, datasetId: number, partner: string, label: string) =>
    json<LicenseSummary>(`/api/datasets/${datasetId}/licenses`, {
      token,
      json: { partner, label },
    }),
  confirmLicense: (token: string, draftId: string, licenseId: number) =>
    json<LicenseSummary>(`/api/licenses/drafts/${draftId}/confirm`, {
      token,
      json: { licenseId },
    }),
  datasetLicenses: (token: string, datasetId: number) =>
    json<LicenseStatusView[]>(`/api/datasets/${datasetId}/licenses`, { token }),
  publicChecks: (token: string, datasetId: number) =>
    json<PublicCheckLog[]>(`/api/owner/datasets/${datasetId}/public-checks`, { token }),
  downloads: (token: string, licenseId: number) =>
    json<DownloadLog[]>(`/api/owner/licenses/${licenseId}/downloads`, { token }),
  prepareReport: (token: string, licenseId: number, file: File, source: string, note: string) =>
    json<ReportPrep>(`/api/licenses/${licenseId}/report-prep`, {
      token,
      form: upload({ file, source, note }),
    }),

  // Partner
  myLicenses: (token: string) => json<PartnerLicense[]>('/api/partner/licenses', { token }),
  myLicense: (token: string, licenseId: number) =>
    json<PartnerLicense>(`/api/partner/licenses/${licenseId}`, { token }),
  downloadCopy: async (token: string, licenseId: number) => {
    const res = await send(`/api/partner/licenses/${licenseId}/copy`, { token });
    return {
      bytes: new Uint8Array(await res.arrayBuffer()),
      filename:
        attachmentName(res.headers.get('Content-Disposition')) ?? `license-${licenseId}.csv`,
    };
  },

  // Public
  /** Column names and kinds behind a reported license's digests. Never any value. */
  reportSchema: (licenseId: number) =>
    json<{ licenseId: number; columns: PublicColumn[] }>(
      `/api/reported-licenses/${licenseId}/schema`,
    ),
  leakCheck: (file: File) => json<PublicLeakCheck>('/api/leak-check', { form: upload({ file }) }),
};
