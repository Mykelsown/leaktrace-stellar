/**
 * Gives a local API the demo's private side, so the sample leak traces without any account
 * or key. Only Courier Co's canaries are included: they became public when its report was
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
import type { SeedRecord } from './seed.js';

const encode = (text: string) => new TextEncoder().encode(text);

/** Returns false if the store already holds the demo. */
export async function restoreDemo(
  repo: Repo,
  record: SeedRecord,
  files: { customers: string; courierCopy: string },
  now = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  const courier = record.partners.find((p) => p.label === 'Courier Co');
  if (!record.dataset || !record.reveal || !courier) throw new Error('the demo is not seeded');
  if (await repo.getLicense(courier.licenseId)) return false;

  const rows = parseCsv(files.customers);
  const profile = profileDataset(rows);
  const canaries = canariesIn(files.courierCopy, files.customers);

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
      name: record.dataset.name,
      fileHash: toHex(fileHash(encode(files.customers))),
      rowCount: rows.length - 1,
      profile,
      createdAt: now,
      chainId: record.dataset.id,
    },
    encode(files.customers),
  );
  await repo.linkDataset(record.dataset.id, datasetDraft);

  const copyRows = parseCsv(files.courierCopy).map((row) => JSON.stringify(row));
  const license: LicenseRecord = {
    draftId: licenseDraft,
    datasetId: record.dataset.id,
    owner: record.owner,
    partner: courier.address,
    label: courier.label,
    canaries: ordered,
    canonical: ordered.map((row) => canonicalRow(schemaOf(profile), row)),
    positions: ordered.map((row) => copyRows.indexOf(JSON.stringify(row)) - 1),
    salt: record.reveal.salt,
    digests: record.reveal.digests,
    commitment: toHex(commitment(salt, digests)),
    copyHash: toHex(fileHash(encode(files.courierCopy))),
    createdAt: now,
    chainId: courier.licenseId,
  };
  await repo.saveLicense(license, encode(files.courierCopy));
  await repo.linkLicense(courier.licenseId, licenseDraft);
  await repo.indexForPartner(license);
  return true;
}
