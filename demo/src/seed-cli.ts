/**
 * Seeds a testnet deployment with the demo story.
 *
 *   npm run seed -- --deployment dev --site https://...          shows what it would do
 *   npm run seed -- --deployment dev --site https://... --yes    does it
 *
 * Writes demo/data: the synthetic files, the sample leak and seed.json with every
 * transaction hash. Needs the Stellar CLI, which holds the demo accounts' keys.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';
import { parseArgs } from 'node:util';
import { demoIdentity, PREFIX, type Identity } from './identities.js';
import { ContractLedger } from './ledger.js';
import {
  AlreadySeeded,
  DATASETS,
  LEAKER_COPY,
  PARTNERS,
  revokeLeaker,
  seed,
  type SeedRecord,
} from './seed.js';
import { Site } from './site.js';

// Node gives each address 250 ms to connect, which slow connections often miss.
setDefaultAutoSelectFamilyAttemptTimeout(5000);

const { values } = parseArgs({
  options: {
    deployment: { type: 'string' },
    site: { type: 'string' },
    yes: { type: 'boolean', default: false },
  },
});
if (!values.deployment || !/^[a-z0-9-]+$/.test(values.deployment) || !values.site) {
  console.error('usage: npm run seed -- --deployment <name> --site <https://...> [--yes]');
  process.exit(2);
}

const root = new URL('../../', import.meta.url);
const data = new URL('demo/data/', root);
const deployment = JSON.parse(
  await readFile(new URL(`deployments/testnet-${values.deployment}.json`, root), 'utf8'),
) as { network: string; contractId: string };
if (deployment.network !== 'testnet') throw new Error('the demo only runs on testnet');
const site = new Site(new URL(values.site).origin);

console.log(`Contract   ${deployment.contractId} (testnet, "${values.deployment}")
Site       ${site.origin}
Accounts   ${['owner', ...PARTNERS.map((p) => p.role)].map((r) => PREFIX + r).join(', ')}
Datasets   ${DATASETS.map((d) => d.name).join(', ')}
Steps      register 3 datasets, issue and claim 5 licenses, file 1 report, add 1 sighting,
           post 1 response, revoke 1 license (17 transactions, paid in free test XLM)`);
if (!values.yes) {
  console.log('\nNothing was sent. Add --yes to run it.');
  process.exit(0);
}

await mkdir(data, { recursive: true });
const seedFile = new URL('seed.json', data);
const previous = await readFile(seedFile, 'utf8').then(
  (text) => JSON.parse(text) as SeedRecord,
  () => undefined,
);
const save = (record: SeedRecord) => writeFile(seedFile, `${JSON.stringify(record, null, 2)}\n`);
const identities = new Map<string, Promise<Identity>>();
const identity = (role: string) => {
  if (!identities.has(role)) identities.set(role, demoIdentity(role));
  return identities.get(role)!;
};
const ledger = new ContractLedger(deployment.contractId);
const log = (line: string) => console.log(line);

const result = await seed({
  site,
  ledger,
  identity,
  contractId: deployment.contractId,
  ...(previous ? { previous } : {}),
  save,
  log,
}).catch((error: unknown) => {
  if (!(error instanceof AlreadySeeded)) throw error;
  console.log('\nNothing to do: this contract already has the whole demo.');
  process.exit(0);
});
const { record, files } = result;
for (const [name, csv] of Object.entries(files.masters)) await writeFile(new URL(name, data), csv);
await writeFile(new URL(LEAKER_COPY, data), files.leakerCopy);
await writeFile(new URL('sample-leak.csv', data), files.sampleLeak);
await revokeLeaker({ ledger, identity, save, log }, record);
console.log(`\nReport: ${site.origin}/reports/${record.reportId}\nSaved:  demo/data`);
