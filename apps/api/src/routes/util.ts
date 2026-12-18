import type { Context } from 'hono';
import { ApiError, badRequest } from '../errors.js';

/** A JSON object body, or a 400. */
export async function jsonBody(c: Context): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await c.req.json();
    if (body && typeof body === 'object' && !Array.isArray(body))
      return body as Record<string, unknown>;
  } catch {
    // fall through
  }
  throw badRequest('invalid_json', 'Send a JSON object.');
}

/** A positive integer id from a path parameter or body field, or a 400. */
export function parseId(value: unknown, what: string): number {
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isInteger(n) || n <= 0 || n > 0xffffffff) {
    throw badRequest('invalid_id', `${what} must be a positive whole number.`);
  }
  return n;
}

/** A draft id (32 hex characters) from a path, or a 400. */
export function parseDraftId(value: string): string {
  if (!/^[0-9a-f]{32}$/.test(value)) throw badRequest('invalid_id', 'Unknown draft id.');
  return value;
}

/** The uploaded file from a multipart form field, within the size limit. */
export async function uploadedFile(
  c: Context,
  field: string,
  maxBytes: number,
): Promise<{ bytes: Uint8Array; form: Record<string, unknown> }> {
  let form: Record<string, unknown>;
  try {
    form = (await c.req.parseBody()) as Record<string, unknown>;
  } catch {
    throw badRequest('invalid_upload', 'Send the file as multipart form data.');
  }
  const file = form[field];
  if (!(file instanceof File))
    throw badRequest('missing_file', `Attach the CSV file as "${field}".`);
  if (file.size === 0) throw badRequest('empty_file', 'The file is empty.');
  if (file.size > maxBytes) {
    throw new ApiError(
      413,
      'file_too_large',
      `Files up to ${Math.floor(maxBytes / 1024 / 1024)} MB are accepted.`,
    );
  }
  return { bytes: new Uint8Array(await file.arrayBuffer()), form };
}
