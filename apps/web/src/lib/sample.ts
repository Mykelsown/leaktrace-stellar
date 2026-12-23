/**
 * The demo's sample leak, if this build's contract has been seeded with it (npm run seed
 * writes demo/data). Both globs are empty before that, and the page then offers no sample.
 */
import { config } from '../config';

const seeds = import.meta.glob<{
  contractId: string;
  reportId?: number;
  datasets: { name: string }[];
}>('../../../../demo/data/seed.json', { eager: true, import: 'default' });
const files = import.meta.glob<string>('../../../../demo/data/sample-leak.csv', {
  eager: true,
  query: '?url',
  import: 'default',
});

export interface Sample {
  url: string;
  reportId?: number;
  /** The dataset it leaked from. */
  dataset: string;
}

const seed = Object.values(seeds)[0];
const url = Object.values(files)[0];

export const sample: Sample | undefined =
  seed && url && seed.contractId === config.contractId
    ? {
        url,
        dataset: seed.datasets[0]?.name ?? 'the demo dataset',
        ...(seed.reportId === undefined ? {} : { reportId: seed.reportId }),
      }
    : undefined;

export async function loadSample({ url }: Sample): Promise<File> {
  const res = await fetch(url);
  if (!res.ok) throw new Error('The sample could not be loaded. Please try again.');
  return new File([await res.arrayBuffer()], 'sample-leak.csv', { type: 'text/csv' });
}
