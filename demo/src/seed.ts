/**
 * Plays the demo story on a deployment, through the real site and the real contract:
 * a dataset, three licensed partners, one leak, its report, a second sighting, the
 * partner's response and the revoked license.
 *
 * Every step first looks at what already exists, so running it again after a failure
 * carries on where it stopped and never creates anything twice.
 */
import { fileHash, toHex } from '@leaktrace/core';
import { customersCsv, mirrorLeak, sampleLeak } from './files.js';
import type { Identity } from './identities.js';
import { TX_VALID_SECONDS, type Ledger } from './ledger.js';
import { isNetworkFailure, pause } from './retry.js';
import type { LicenseView, Site } from './site.js';

export const DATASET_NAME = 'Demo customers (synthetic)';

export const PARTNERS = [
  { role: 'courier', label: 'Courier Co' },
  { role: 'bureau', label: 'Credit Bureau' },
  { role: 'ai-vendor', label: 'AI Vendor' },
] as const;

export const STORY = {
  source: 'Simulated data forum post',
  note: 'Demo: a disguised copy of the synthetic customer list, posted without its header.',
  mirror: 'Simulated paste site',
  response: 'Demo response: we are checking which of our systems this copy came from.',
};

/** What a seeded deployment looks like. Saved to demo/data/seed.json; nothing in it is secret. */
export interface SeedRecord {
  network: 'testnet';
  contractId: string;
  site: string;
  owner: string;
  dataset?: { id: number; name: string };
  partners: { label: string; address: string; licenseId: number }[];
  reportId?: number;
  /** Public since the report: the reveal that lets anyone check Courier Co's canaries. */
  reveal?: { salt: string; digests: string[] };
  sampleLeakSha256?: string;
  /** Step to transaction hash, in the order they ran. */
  transactions: Record<string, string>;
}

export interface SeedFiles {
  customers: string;
  /** Courier Co's copy. Its canaries are public once the report is filed. */
  courierCopy: string;
  sampleLeak: string;
}

export interface SeedDeps {
  site: Site;
  ledger: Ledger;
  identity: (role: string) => Promise<Identity>;
  contractId: string;
  /** The record of an earlier run on the same contract, to keep its transaction hashes. */
  previous?: SeedRecord;
  save: (record: SeedRecord) => Promise<void>;
  log: (line: string) => void;
  wait?: (ms: number) => Promise<void>;
}

/**
 * Makes sure something is on the ledger: looks, writes if it is missing, then looks until
 * it shows. If a write's answer was lost it waits until that transaction can no longer
 * land before sending another, so a slow network never causes a duplicate.
 */
function ensurer(deps: Pick<SeedDeps, 'save' | 'log' | 'wait'>, record: SeedRecord) {
  const wait = deps.wait ?? pause;
  return async function ensure<T>(
    step: string,
    look: () => Promise<T | undefined>,
    write: () => Promise<string>,
  ): Promise<T> {
    const existing = await look();
    if (existing !== undefined) {
      deps.log(`already done  ${step}`);
      return existing;
    }
    for (let attempt = 1; ; attempt++) {
      let failure: unknown;
      try {
        const hash = await write();
        if (hash) record.transactions[step] = hash;
      } catch (error) {
        if (!isNetworkFailure(error)) throw error;
        failure = error;
      }
      for (let waited = 0; waited <= TX_VALID_SECONDS + 15; waited += 5) {
        const found = await look();
        if (found !== undefined) {
          deps.log(`done          ${step}  ${record.transactions[step] ?? ''}`);
          await deps.save(record);
          return found;
        }
        await wait(5000);
      }
      if (!failure || attempt >= 3) {
        throw new Error(`${step}: the ledger does not show it. Run the seed again to continue.`, {
          cause: failure,
        });
      }
      deps.log(`retrying      ${step}`);
    }
  };
}

export async function seed(deps: SeedDeps): Promise<{ record: SeedRecord; files: SeedFiles }> {
  const { site, ledger, log } = deps;

  const live = await site.health();
  if (live.contractId !== deps.contractId) {
    throw new Error(
      `the site uses contract ${live.contractId}, not ${deps.contractId}: seed the contract the site shows`,
    );
  }

  const owner = await deps.identity('owner');
  const partners = [];
  for (const p of PARTNERS) partners.push({ ...p, identity: await deps.identity(p.role) });

  const record: SeedRecord = {
    network: 'testnet',
    contractId: deps.contractId,
    site: site.origin,
    owner: owner.address,
    partners: [],
    transactions:
      deps.previous?.contractId === deps.contractId ? { ...deps.previous.transactions } : {},
  };

  const ensure = ensurer(deps, record);

  // ---------------------------------------------------------------- the dataset
  const master = customersCsv();
  const masterHash = toHex(fileHash(new TextEncoder().encode(master)));
  const asOwner = await site.signIn(owner);
  const uploads = (await asOwner.datasets()).filter((d) => d.fileHash === masterHash);
  let dataset = uploads.find((d) => d.datasetId !== undefined) ?? uploads[0];
  dataset ??= await asOwner.uploadDataset(DATASET_NAME, master);
  const draft = dataset;
  const datasetId =
    draft.datasetId ??
    (await ensure(
      'Register the dataset',
      () => ledger.findDataset(owner.address, masterHash),
      () => ledger.registerDataset(owner, draft.name, draft.rowCount, draft.fileHash),
    ));
  await asOwner.confirmDataset(draft.draftId, datasetId);
  record.dataset = { id: datasetId, name: draft.name };

  // ---------------------------------------------------------------- the licenses
  const issued = new Map<string, LicenseView & { licenseId: number }>();
  for (const { role, label, identity } of partners) {
    const drafts = (await asOwner.licenses(datasetId)).filter(
      (l) => l.partner === identity.address,
    );
    let license = drafts.find((l) => l.licenseId !== undefined);
    if (!license) {
      const onLedger = await ledger.findLicense(datasetId, identity.address);
      if (onLedger !== undefined) {
        // Issued earlier but never linked: only the draft it was made from can be linked.
        const { commitment } = (await ledger.license(onLedger))!;
        license = drafts.find((l) => l.commitment === commitment);
        if (!license) throw new Error(`license ${onLedger} was not made by this site`);
      }
    }
    license ??= drafts.at(-1) ?? (await asOwner.prepareLicense(datasetId, identity.address, label));
    const chosen = license;
    const licenseId =
      chosen.licenseId ??
      (await ensure(
        `Issue the license for ${label}`,
        () => ledger.findLicense(datasetId, identity.address),
        () => ledger.issueLicense(owner, chosen),
      ));
    await asOwner.confirmLicense(chosen.draftId, licenseId);
    issued.set(role, { ...chosen, licenseId });
    record.partners.push({ label, address: identity.address, licenseId });
  }

  // ---------------------------------------------------------------- claims and downloads
  const courier = partners[0]!;
  const courierLicense = issued.get('courier')!;
  const { licenseId } = courierLicense;
  let courierCopy = '';
  for (const { role, label, identity } of partners) {
    const license = issued.get(role)!;
    const claimed = async () =>
      (await ledger.license(license.licenseId))?.claimed ? true : undefined;
    await ensure(`${label} claims its copy`, claimed, () =>
      ledger.claimCopy(identity, license.licenseId, license.copyHash),
    );
    if (role === 'courier' || !license.downloads) {
      const state = await ledger.license(license.licenseId);
      if (state?.status === 'Revoked') continue;
      const copy = await (await site.signIn(identity)).downloadCopy(license.licenseId);
      if (toHex(fileHash(new TextEncoder().encode(copy))) !== license.copyHash) {
        throw new Error(`${label}: the downloaded copy does not match the hash on the ledger`);
      }
      if (role === 'courier') courierCopy = copy;
      log(`downloaded    ${label}'s copy, hash matches the ledger`);
    }
  }
  if (!courierCopy) {
    throw new Error('this deployment is already fully seeded; its files are in demo/data');
  }

  // ---------------------------------------------------------------- the leak
  const leak = sampleLeak(courierCopy, master);
  const mirror = mirrorLeak(courierCopy, master);
  record.sampleLeakSha256 = toHex(fileHash(new TextEncoder().encode(leak)));
  const hasReport = await ledger.reportForLicense(licenseId);
  if (hasReport === undefined) {
    const { matches } = await site.leakCheck(leak);
    const [match, ...others] = matches;
    if (match?.licenseId !== licenseId || others.length > 0) {
      throw new Error('the public leak check did not trace the sample leak to Courier Co alone');
    }
    log(`traced        ${match.matched} of ${match.total} canaries, to ${match.label}`);
  }

  const prep = await asOwner.prepareReport(licenseId, leak, STORY.source, STORY.note);
  const reportId = await ensure(
    'File the leak report',
    () => ledger.reportForLicense(licenseId),
    () => ledger.fileReport(owner, { licenseId, ...prep }),
  );
  record.reportId = reportId;
  record.reveal = { salt: prep.salt, digests: prep.digests };

  const second = await asOwner.prepareReport(licenseId, mirror, STORY.mirror, '');
  await ensure(
    'Add a second sighting',
    () => ledger.findReport(licenseId, second.evidenceHash),
    () => ledger.addSighting(owner, reportId, second.evidenceHash, STORY.mirror),
  );
  await ensure(
    'Courier Co responds',
    () => ledger.response(reportId),
    () => ledger.respond(courier.identity, reportId, STORY.response),
  );
  // Files first: once the license is revoked, the copy can no longer be downloaded.
  const files = { customers: master, courierCopy, sampleLeak: leak };
  await deps.save(record);
  return { record, files };
}

/** The last step, run once the demo's files are safely saved. */
export async function revokeCourier(
  deps: Pick<SeedDeps, 'ledger' | 'identity' | 'save' | 'log' | 'wait'>,
  record: SeedRecord,
): Promise<void> {
  const { licenseId } = record.partners.find((p) => p.label === 'Courier Co')!;
  const owner = await deps.identity('owner');
  await ensurer(deps, record)(
    "Revoke Courier Co's license",
    async () => ((await deps.ledger.license(licenseId))?.status === 'Revoked' ? true : undefined),
    () => deps.ledger.revokeLicense(owner, licenseId),
  );
}
