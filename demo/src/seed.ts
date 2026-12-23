/**
 * Plays the demo story on a deployment, through the real site and the real contract:
 * three datasets, five licensed partners, one leak, its report, a second sighting, the
 * partner's response and the revoked license.
 *
 * Every step first looks at what already exists, so running it again after a failure
 * carries on where it stopped and never creates anything twice.
 */
import { fileHash, toHex } from '@leaktrace/core';
import {
  insuranceClaimsCsv,
  loanApplicantsCsv,
  mirrorLeak,
  sampleLeak,
  storeOrdersCsv,
} from './files.js';
import type { Identity } from './identities.js';
import { TX_VALID_SECONDS, type Ledger } from './ledger.js';
import { isNetworkFailure, pause } from './retry.js';
import type { LicenseView, Site } from './site.js';

/** The partner whose copy leaks. */
export const LEAKER = 'Collections Agency';
/** Where that copy is saved in demo/data. */
export const LEAKER_COPY = 'collections-agency-copy.csv';

/** Every company and person is invented. The first dataset is the one that leaks. */
export const DATASETS = [
  {
    name: 'Loan Applicants 2026',
    file: 'loan-applicants-2026.csv',
    csv: loanApplicantsCsv,
    partners: [
      { role: 'credit-bureau', label: 'Credit Bureau' },
      { role: 'collections', label: LEAKER },
      { role: 'fraud-screening', label: 'Fraud Screening AI' },
    ],
  },
  {
    name: 'Insurance Claims 2026',
    file: 'insurance-claims-2026.csv',
    csv: insuranceClaimsCsv,
    partners: [{ role: 'claims-assessor', label: 'Claims Assessor' }],
  },
  {
    name: 'Online Store Orders 2026',
    file: 'online-store-orders-2026.csv',
    csv: storeOrdersCsv,
    partners: [{ role: 'delivery', label: 'Delivery Company' }],
  },
] as const;

export const LEAKED = DATASETS[0];
export const PARTNERS = DATASETS.flatMap((d) => [...d.partners]);

export const STORY = {
  source: 'Data forum post (simulated)',
  note: 'Simulated leak of invented data: a disguised copy of the loan applicants file, posted without its header.',
  mirror: 'Paste site (simulated)',
  response: 'We are checking which of our systems this copy came from. (Simulated response.)',
};

/** The story has already been played to the end on this deployment. */
export class AlreadySeeded extends Error {
  constructor() {
    super('this deployment is already fully seeded; its files are in demo/data');
    this.name = 'AlreadySeeded';
  }
}

/** What a seeded deployment looks like. Saved to demo/data/seed.json; nothing in it is secret. */
export interface SeedRecord {
  network: 'testnet';
  contractId: string;
  site: string;
  owner: string;
  datasets: { id: number; name: string; file: string }[];
  partners: { label: string; address: string; licenseId: number; datasetId: number }[];
  reportId?: number;
  /** Public since the report: the reveal that lets anyone check the leaker's canaries. */
  reveal?: { salt: string; digests: string[] };
  sampleLeakSha256?: string;
  /** Step to transaction hash, in the order they ran. */
  transactions: Record<string, string>;
}

export interface SeedFiles {
  /** Each dataset's master file, by file name. */
  masters: Record<string, string>;
  /** The leaker's copy. Its canaries are public once the report is filed. */
  leakerCopy: string;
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
  const people = new Map<string, Identity>();
  for (const { role } of PARTNERS) people.set(role, await deps.identity(role));

  const record: SeedRecord = {
    network: 'testnet',
    contractId: deps.contractId,
    site: site.origin,
    owner: owner.address,
    datasets: [],
    partners: [],
    transactions:
      deps.previous?.contractId === deps.contractId ? { ...deps.previous.transactions } : {},
  };

  const ensure = ensurer(deps, record);

  const asOwner = await site.signIn(owner);
  const masters: Record<string, string> = {};
  let leakerLicenseId = 0;
  let leakerCopy = '';

  for (const { name, file, csv, partners } of DATASETS) {
    // -------------------------------------------------------------- the dataset
    const master = csv();
    masters[file] = master;
    const masterHash = toHex(fileHash(new TextEncoder().encode(master)));
    const uploads = (await asOwner.datasets()).filter((d) => d.fileHash === masterHash);
    const draft =
      uploads.find((d) => d.datasetId !== undefined) ??
      uploads[0] ??
      (await asOwner.uploadDataset(name, master, file));
    const datasetId =
      draft.datasetId ??
      (await ensure(
        `Register ${name}`,
        () => ledger.findDataset(owner.address, masterHash),
        () => ledger.registerDataset(owner, draft.name, draft.rowCount, draft.fileHash),
      ));
    await asOwner.confirmDataset(draft.draftId, datasetId);
    record.datasets.push({ id: datasetId, name: draft.name, file });

    // -------------------------------------------------------------- its licenses
    const issued = new Map<string, LicenseView & { licenseId: number }>();
    for (const { role, label } of partners) {
      const { address } = people.get(role)!;
      const drafts = (await asOwner.licenses(datasetId)).filter((l) => l.partner === address);
      let license = drafts.find((l) => l.licenseId !== undefined);
      if (!license) {
        const onLedger = await ledger.findLicense(datasetId, address);
        if (onLedger !== undefined) {
          // Issued earlier but never linked: only the draft it was made from can be linked.
          const { commitment } = (await ledger.license(onLedger))!;
          license = drafts.find((l) => l.commitment === commitment);
          if (!license) throw new Error(`license ${onLedger} was not made by this site`);
        }
      }
      license ??= drafts.at(-1) ?? (await asOwner.prepareLicense(datasetId, address, label));
      const chosen = license;
      const licenseId =
        chosen.licenseId ??
        (await ensure(
          `License ${name} to ${label}`,
          () => ledger.findLicense(datasetId, address),
          () => ledger.issueLicense(owner, chosen),
        ));
      await asOwner.confirmLicense(chosen.draftId, licenseId);
      issued.set(role, { ...chosen, licenseId });
      record.partners.push({ label, address, licenseId, datasetId });
    }

    // -------------------------------------------------------------- claims and downloads
    for (const { role, label } of partners) {
      const identity = people.get(role)!;
      const license = issued.get(role)!;
      const claimed = async () =>
        (await ledger.license(license.licenseId))?.claimed ? true : undefined;
      await ensure(`${label} claims its copy`, claimed, () =>
        ledger.claimCopy(identity, license.licenseId, license.copyHash),
      );
      const leaks = label === LEAKER;
      if (leaks) leakerLicenseId = license.licenseId;
      if (!leaks && license.downloads) continue;
      const state = await ledger.license(license.licenseId);
      if (state?.status === 'Revoked') {
        if (leaks) throw new AlreadySeeded();
        continue;
      }
      const copy = await (await site.signIn(identity)).downloadCopy(license.licenseId);
      if (toHex(fileHash(new TextEncoder().encode(copy))) !== license.copyHash) {
        throw new Error(`${label}: the downloaded copy does not match the hash on the ledger`);
      }
      if (leaks) leakerCopy = copy;
      log(`downloaded    ${label}'s copy, hash matches the ledger`);
    }
  }
  const licenseId = leakerLicenseId;
  const master = masters[LEAKED.file]!;

  // ---------------------------------------------------------------- the leak
  const leak = sampleLeak(leakerCopy, master);
  const mirror = mirrorLeak(leakerCopy, master);
  record.sampleLeakSha256 = toHex(fileHash(new TextEncoder().encode(leak)));
  const hasReport = await ledger.reportForLicense(licenseId);
  if (hasReport === undefined) {
    const { matches } = await site.leakCheck(leak);
    const [match, ...others] = matches;
    if (match?.licenseId !== licenseId || others.length > 0) {
      throw new Error('the public leak check did not trace the sample leak to the leaker alone');
    }
    log(`traced        ${match.matched} of ${match.total} canaries, to ${match.label}`);
  }

  const prep = await asOwner.prepareReport(licenseId, leak, STORY.source, STORY.note);
  const reportId = await ensure(
    `Report the leak from ${LEAKER}`,
    () => ledger.reportForLicense(licenseId),
    () => ledger.fileReport(owner, { licenseId, ...prep }),
  );
  record.reportId = reportId;
  record.reveal = { salt: prep.salt, digests: prep.digests };

  const leaker = people.get(PARTNERS.find((p) => p.label === LEAKER)!.role)!;
  const second = await asOwner.prepareReport(licenseId, mirror, STORY.mirror, '');
  await ensure(
    'Add a second sighting',
    () => ledger.findReport(licenseId, second.evidenceHash),
    () => ledger.addSighting(owner, reportId, second.evidenceHash, STORY.mirror),
  );
  await ensure(
    `${LEAKER} responds`,
    () => ledger.response(reportId),
    () => ledger.respond(leaker, reportId, STORY.response),
  );
  // Files first: once the license is revoked, the copy can no longer be downloaded.
  const files = { masters, leakerCopy, sampleLeak: leak };
  await deps.save(record);
  return { record, files };
}

/** The last step, run once the demo's files are safely saved. */
export async function revokeLeaker(
  deps: Pick<SeedDeps, 'ledger' | 'identity' | 'save' | 'log' | 'wait'>,
  record: SeedRecord,
): Promise<void> {
  const { licenseId } = record.partners.find((p) => p.label === LEAKER)!;
  const owner = await deps.identity('owner');
  await ensurer(deps, record)(
    `Revoke ${LEAKER}'s license`,
    async () => ((await deps.ledger.license(licenseId))?.status === 'Revoked' ? true : undefined),
    () => deps.ledger.revokeLicense(owner, licenseId),
  );
}
