/**
 * Canary commitments.
 *
 *   digest_i   = sha256(salt || utf8(canonical_row_i))
 *   commitment = sha256(salt || digest_1 || ... || digest_n)
 *
 * Only the commitment is published when a license is issued, so nobody can read the
 * canaries from the ledger. To file a leak report the owner reveals the salt and the
 * digests; the contract recomputes the commitment and rejects any mismatch. Digests are
 * salted hashes, so the raw canary values are never published.
 *
 * The contract implements the second line with the same byte layout. Shared vectors in
 * test-vectors/commitment.json are checked on both sides.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { randomBytes } from '@noble/hashes/utils.js';

export const SALT_BYTES = 32;
export const DIGEST_BYTES = 32;
/** Upper bound on canaries per license; the contract enforces the same limit. */
export const MAX_CANARIES = 16;

const encoder = new TextEncoder();

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function checkLength(name: string, bytes: Uint8Array, length: number): void {
  if (bytes.length !== length) {
    throw new Error(`${name} must be ${length} bytes, got ${bytes.length}`);
  }
}

export function newSalt(): Uint8Array {
  return randomBytes(SALT_BYTES);
}

/** Salted digest of one canary row, given in canonical form (see canonicalRow). */
export function canaryDigest(salt: Uint8Array, canonical: string): Uint8Array {
  checkLength('salt', salt, SALT_BYTES);
  if (canonical.length === 0) throw new Error('canonical row is empty');
  return sha256(concat([salt, encoder.encode(canonical)]));
}

/** Commitment over an ordered list of canary digests. */
export function commitment(salt: Uint8Array, digests: readonly Uint8Array[]): Uint8Array {
  checkLength('salt', salt, SALT_BYTES);
  if (digests.length === 0 || digests.length > MAX_CANARIES) {
    throw new Error(`need 1 to ${MAX_CANARIES} digests, got ${digests.length}`);
  }
  digests.forEach((d, i) => checkLength(`digest ${i}`, d, DIGEST_BYTES));
  return sha256(concat([salt, ...digests]));
}

/** Convenience: digests and commitment for canonical canary rows. */
export function commitCanaries(
  salt: Uint8Array,
  canonicalRows: readonly string[],
): { digests: Uint8Array[]; commitment: Uint8Array } {
  if (new Set(canonicalRows).size !== canonicalRows.length) {
    throw new Error('canary rows must be distinct');
  }
  const digests = canonicalRows.map((row) => canaryDigest(salt, row));
  return { digests, commitment: commitment(salt, digests) };
}

/** Hash of a whole file (master file, partner copy or leaked file). */
export function fileHash(bytes: Uint8Array): Uint8Array {
  return sha256(bytes);
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function fromHex(hex: string): Uint8Array {
  if (!/^([0-9a-fA-F]{2})*$/.test(hex)) throw new Error('invalid hex string');
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}
