/**
 * The demo's files. Everything here is synthetic: invented people, example.com addresses
 * and phone numbers from the range Ofcom reserves for drama (07700 900000 to 900999).
 */
import {
  parseCsv,
  pick,
  randomInt,
  seededRandom,
  shuffle,
  writeCsv,
  type Row,
} from '@leaktrace/core';

const FIRST =
  'Amelia Oliver Isla George Ava Noah Mia Arthur Ivy Leo Freya Oscar Lily Theo Grace Finn Ella Jude Ruby Hugo Nadia Omar Priya Kofi Leila Tariq Anika Marek Sofia Diego'.split(
    ' ',
  );
const LAST =
  'Ashdown Barlow Calder Denholm Easton Fairley Garrick Hartwell Ingram Jessop Kendrick Lockley Marlow Norwood Oakden Penrose Quayle Radcliffe Selwyn Thornby Underhay Vickers Wexford Yardley Mensah Rahman Kapoor Novak Moreau Santos'.split(
    ' ',
  );
const CITIES = ['Leeds', 'Bristol', 'Cardiff', 'Glasgow', 'Norwich', 'Exeter', 'Derby', 'Swansea'];
const PLANS = ['Basic', 'Plus', 'Family', 'Business'];

export const HEADER = [
  'Full Name',
  'Phone',
  'Email',
  'City',
  'Date Joined',
  'Plan',
  'Monthly Spend',
];

const two = (n: number) => String(n).padStart(2, '0');

function people(count: number, seed: number, emailPrefix = ''): Row[] {
  const rng = seededRandom(seed);
  // Each phone number is used once, so a row can be told apart by any identifying column.
  const phones = shuffle(
    rng,
    Array.from({ length: 1000 }, (_, i) => `07700 900${String(i).padStart(3, '0')}`),
  );
  const names = shuffle(
    rng,
    FIRST.flatMap((f) => LAST.map((l) => [f, l] as const)),
  );
  return Array.from({ length: count }, (_, i) => {
    const [first, last] = names[i]!;
    return [
      `${first} ${last}`,
      phones[i]!,
      `${emailPrefix}${first}.${last}@example.com`.toLowerCase(),
      pick(rng, CITIES),
      `${randomInt(rng, 2019, 2025)}-${two(randomInt(rng, 1, 12))}-${two(randomInt(rng, 1, 28))}`,
      pick(rng, PLANS),
      `${randomInt(rng, 8, 240)}.${two(randomInt(rng, 0, 99))}`,
    ];
  });
}

/** The owner's master file: 500 invented customers, the same on every run. */
export function customersCsv(): string {
  return writeCsv([HEADER, ...people(500, 2026)]);
}

/** The rows a partner's copy has that the master does not: its canaries, in file order. */
export function canariesIn(copyCsv: string, masterCsv: string): Row[] {
  const master = new Set(parseCsv(masterCsv).map((row) => JSON.stringify(row)));
  return parseCsv(copyCsv).filter((row) => !master.has(JSON.stringify(row)));
}

/** 07700 900123 as +44 (7700) 900-123. */
const reformatPhone = (phone: string) =>
  phone.replace(/^0(\d{4}) (\d{3})(\d{3})$/, '+44 ($1) $2-$3');

/**
 * The sample leak, as someone hiding its origin might post it: no header, columns
 * reordered, phones reformatted, 30% of customers and one canary gone, and rows from an
 * unrelated list mixed in. Same copy in, same file out.
 */
export function sampleLeak(copyCsv: string, masterCsv: string): string {
  const rng = seededRandom(41);
  const canaries = canariesIn(copyCsv, masterCsv);
  const customers = shuffle(rng, parseCsv(masterCsv).slice(1));
  const rows = shuffle(rng, [
    ...customers.slice(0, Math.round(customers.length * 0.7)),
    ...canaries.slice(1),
    ...people(40, 77, 'list.'),
  ]);
  return writeCsv(
    rows.map(([name, phone, email, city, joined, plan, spend]) => [
      email!,
      reformatPhone(phone!),
      name!.toUpperCase(),
      plan!,
      spend!,
      city!,
      joined!,
    ]),
  );
}

/** A second sighting: a smaller extract with renamed columns and three of the canaries. */
export function mirrorLeak(copyCsv: string, masterCsv: string): string {
  const rng = seededRandom(43);
  const customers = shuffle(rng, parseCsv(masterCsv).slice(1));
  const rows = shuffle(rng, [
    ...customers.slice(0, 120),
    ...canariesIn(copyCsv, masterCsv).slice(0, 3),
  ]);
  return writeCsv([
    ['contact', 'mail', 'mobile', 'town', 'since'],
    ...rows.map(([name, phone, email, city, joined]) => [name!, email!, phone!, city!, joined!]),
  ]);
}
