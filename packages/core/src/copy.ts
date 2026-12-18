/**
 * Partner copies. A copy is the master file with one license's canaries inserted at
 * random positions. Its hash is what the partner signs for when they claim it, and the
 * commitment over its canaries is what goes on-chain when the license is issued.
 */
import { commitCanaries, fileHash, newSalt } from './commitment.js';
import { writeCsv, type Delimiter, type Row } from './csv.js';
import { canonicalRow } from './normalize.js';
import { schemaOf, type DatasetProfile } from './profile.js';
import { randomInt, secureRandom, type Random } from './random.js';

export interface PartnerCopy {
  /** Header followed by the master rows with canaries inserted. */
  rows: Row[];
  csv: string;
  copyHash: Uint8Array;
  canaries: Row[];
  /** Where each canary sits in the copy's data rows (0 is the first row after the header). */
  positions: number[];
  /** Canonical canary rows, in the same order as `canaries`. Private: never published. */
  canonical: string[];
  salt: Uint8Array;
  digests: Uint8Array[];
  commitment: Uint8Array;
}

export interface CopyOptions {
  /** Defaults to a cryptographic source. Pass a seeded one only for tests and demos. */
  rng?: Random;
  /** Defaults to a fresh random salt. */
  salt?: Uint8Array;
  delimiter?: Delimiter;
}

const encoder = new TextEncoder();

/** Builds one partner's copy. `rows` is the master file with its header. */
export function buildPartnerCopy(
  profile: DatasetProfile,
  rows: readonly Row[],
  canaries: readonly Row[],
  options: CopyOptions = {},
): PartnerCopy {
  const [header, ...body] = rows;
  if (!header) throw new Error('the master file has no header row');
  if (canaries.length === 0) throw new Error('a copy needs at least one canary');
  const rng = options.rng ?? secureRandom();

  // Insert canaries one by one at random positions, tracking where each one ends up.
  const data: { row: Row; canary: number }[] = body.map((row) => ({ row, canary: -1 }));
  canaries.forEach((row, i) => {
    data.splice(randomInt(rng, 0, data.length), 0, { row, canary: i });
  });
  const positions = canaries.map((_, i) => data.findIndex((d) => d.canary === i));

  const copyRows = [header, ...data.map((d) => d.row)];
  const csv = writeCsv(copyRows, options.delimiter ?? ',');
  const canonical = canaries.map((row) => canonicalRow(schemaOf(profile), row));
  const salt = options.salt ?? newSalt();
  const { digests, commitment } = commitCanaries(salt, canonical);

  return {
    rows: copyRows,
    csv,
    copyHash: fileHash(encoder.encode(csv)),
    canaries: [...canaries],
    positions,
    canonical,
    salt,
    digests,
    commitment,
  };
}
