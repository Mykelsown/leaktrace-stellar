/**
 * Writes test-vectors/commitment.json: fixed inputs with their canonical rows, digests and
 * commitments. The TypeScript tests and the contract's Rust tests both check against it.
 * Run with `npm run vectors` after a deliberate change to the scheme, then review the diff.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { canonicalRow, commitCanaries, toHex, type SchemaColumn } from '../src/index.js';

interface VectorInput {
  name: string;
  salt: Uint8Array;
  schema: SchemaColumn[];
  rows: string[][];
}

const customerSchema: SchemaColumn[] = [
  { kind: 'name' },
  { kind: 'phone' },
  { kind: 'email' },
  { kind: 'date', options: { dayFirst: true } },
  { kind: 'amount' },
  { kind: 'category' },
];

const inputs: VectorInput[] = [
  {
    name: 'five customer canaries, counting salt',
    salt: Uint8Array.from({ length: 32 }, (_, i) => i),
    schema: customerSchema,
    rows: [
      [
        'Adaeze Okafor',
        '+234 803 555 0142',
        'adaeze.okafor@mailbox.ng',
        '03/04/2024',
        '₦12,500.00',
        'Gold',
      ],
      ['Tunde  Bakare', '0805-555-0198', 'TBakare@Inbox.com', '2023-11-19', '8,040', 'silver'],
      [
        'Chioma Eze-Nwosu',
        '(0809) 555 0177',
        'chioma.en@post.ng',
        '19 Jan 2025',
        '1.250,75',
        'Gold',
      ],
      ['Ibrahim Musa', '+2348025550111', 'ibrahim.musa@mailbox.ng', '2022/07/30', '0', 'Bronze'],
      ['Ngozi Obi', '08125550166', 'ngozi_obi@inbox.com', 'Feb 28, 2021', '$315.5', 'Platinum'],
    ],
  },
  {
    name: 'single canary, all-ones salt',
    salt: new Uint8Array(32).fill(0xff),
    schema: [{ kind: 'id' }, { kind: 'text' }],
    rows: [['AC-0042-77', 'Café  Owner']],
  },
];

const cases = inputs.map((input) => {
  const canonical = input.rows.map((row) => canonicalRow(input.schema, row));
  const { digests, commitment } = commitCanaries(input.salt, canonical);
  return {
    name: input.name,
    salt: toHex(input.salt),
    schema: input.schema,
    rows: input.rows,
    canonical,
    digests: digests.map(toHex),
    commitment: toHex(commitment),
  };
});

const target = fileURLToPath(new URL('../test-vectors/commitment.json', import.meta.url));
writeFileSync(target, JSON.stringify({ scheme: 'leaktrace-commitment-v1', cases }, null, 2) + '\n');
console.log(`wrote ${cases.length} vectors to ${target}`);
