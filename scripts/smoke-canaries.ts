/**
 * Prints a fresh canary set for scripts/smoke.sh as JSON: a random salt, the digests and
 * commitment for five canary rows (computed by @leaktrace/core, the same code the service
 * uses), a second commitment for duplicate checks, and random file hashes (the leaked file and a later sighting).
 */
import { randomBytes } from 'node:crypto';
import { canonicalRow, commitCanaries, newSalt, toHex, type SchemaColumn } from '@leaktrace/core';

const schema: SchemaColumn[] = [{ kind: 'name' }, { kind: 'phone' }, { kind: 'email' }];
const run = toHex(randomBytes(4));
const rows = Array.from({ length: 5 }, (_, i) =>
  canonicalRow(schema, [
    `Smoke Canary ${run} ${i}`,
    `0803 555 ${1000 + i}`,
    `c${i}.${run}@smoke.test`,
  ]),
);

const salt = newSalt();
const { digests, commitment } = commitCanaries(salt, rows);
const other = commitCanaries(newSalt(), rows);
const hash = () => toHex(randomBytes(32));

console.log(
  JSON.stringify({
    salt: toHex(salt),
    digests: digests.map(toHex),
    commitment: toHex(commitment),
    otherCommitment: toHex(other.commitment),
    fileHash: hash(),
    copyHash: hash(),
    evidenceHash: hash(),
    sightingHash: hash(),
  }),
);
