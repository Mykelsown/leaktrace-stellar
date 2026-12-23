/**
 * Gives a local API the demo's private side, so the sample leak traces without any account
 * or key. Only the leaker's canaries are included: they became public when its report was
 * filed. The other partners' canaries stay with the hosted site, as they would in real use.
 */
import {
  bytesEqual,
  canaryDigest,
  canonicalRow,
  fileHash,
  fromHex,
  parseCsv,
  profileDataset,
  schemaOf,
  toHex,
  commitment,
} from '@leaktrace/core';
import type { LicenseRecord, Repo } from '../../apps/api/src/data/repo.js';
import { canariesIn } from './files.js';
import { LEAKER, type SeedRecord } from './seed.js';

const encode = (text: string) => new TextEncoder().encode(text);

/** Returns false if the store already holds the demo. */
export async function restoreDemo(
  repo: Repo,
  record: SeedRecord,
  files: { master: string; leakerCopy: string },
  now = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  const leaker = record.partners.find((p) => p.label === LEAKER);
  const dataset = record.datasets.find((d) => d.id === leaker?.datasetId);
  if (!dataset || !record.reveal || !leaker) throw new Error('the demo is not seeded');
  if (await repo.getLicense(leaker.licenseId)) return false;

  const rows = parseCsv(files.master);
  const profile = profileDataset(rows);
  const canaries = canariesIn(files.leakerCopy, files.master);

  // The same check anyone can make with the published reveal: every canary row must hash to
  // one of the digests, and their order in the commitment comes from there.
  const salt = fromHex(record.reveal.salt);
  const digests = record.reveal.digests.map(fromHex);
  const ordered = digests.map((digest) => {
    const row = canaries.find((r) =>
      bytesEqual(canaryDigest(salt, canonicalRow(schemaOf(profile), r)), digest),
    );
    if (!row) throw new Error('demo/data does not match the canaries revealed on the ledger');
    return row;
  });

  const datasetDraft = 'd0'.repeat(16);
  const licenseDraft = 'c0'.repeat(16);
  await repo.saveDataset(
    {
      draftId: datasetDraft,
      owner: record.owner,
      name: dataset.name,
      fileHash: toHex(fileHash(encode(files.master))),
      rowCount: rows.length - 1,
      profile,
      createdAt: now,
      chainId: dataset.id,
    },
    encode(files.master),
  );
  await repo.linkDataset(dataset.id, datasetDraft);

  const copyRows = parseCsv(files.leakerCopy).map((row) => JSON.stringify(row));
  const license: LicenseRecord = {
    draftId: licenseDraft,
    datasetId: dataset.id,
    owner: record.owner,
    partner: leaker.address,
    label: leaker.label,
    canaries: ordered,
    canonical: ordered.map((row) => canonicalRow(schemaOf(profile), row)),
    positions: ordered.map((row) => copyRows.indexOf(JSON.stringify(row)) - 1),
    salt: record.reveal.salt,
    digests: record.reveal.digests,
    commitment: toHex(commitment(salt, digests)),
    copyHash: toHex(fileHash(encode(files.leakerCopy))),
    createdAt: now,
    chainId: leaker.licenseId,
  };
  await repo.saveLicense(license, encode(files.leakerCopy));
  await repo.linkLicense(leaker.licenseId, licenseDraft);
  await repo.indexForPartner(license);
  return true;
}
