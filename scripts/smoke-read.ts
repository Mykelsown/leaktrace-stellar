/**
 * Read-only check through the generated TypeScript client: reads a report and the counts
 * from a deployed contract by simulation, with no signing. Used by scripts/smoke.sh.
 *
 *   npx tsx scripts/smoke-read.ts <contractId> <reportId>
 */
import { Client, Networks } from '@leaktrace/contract-client';

const [contractId, reportArg] = process.argv.slice(2);
if (!contractId || !reportArg) throw new Error('usage: smoke-read.ts <contractId> <reportId>');

const client = new Client({
  contractId,
  networkPassphrase: Networks.TESTNET,
  rpcUrl: 'https://soroban-testnet.stellar.org',
});

const report = (await client.get_report({ report_id: Number(reportArg) })).result.unwrap();
const counts = (await client.counts()).result;
const matched = report.matched_indices.length;
if (
  report.id !== Number(reportArg) ||
  matched === 0 ||
  report.sightings.length === 0 ||
  counts.reports < report.id
) {
  throw new Error(`unexpected data: ${JSON.stringify({ report, counts })}`);
}
console.log(
  `report ${report.id}: ${matched} of ${report.total} canaries, ${report.sightings.length} sighting(s), counts ${JSON.stringify(counts)}`,
);
