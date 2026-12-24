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
  type Random,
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
const two = (n: number) => String(n).padStart(2, '0');
const date2026 = (rng: Random) =>
  `2026-${two(randomInt(rng, 1, 11))}-${two(randomInt(rng, 1, 28))}`;
const pence = (rng: Random, min: number, max: number) =>
  `${randomInt(rng, min, max)}.${two(randomInt(rng, 0, 99))}`;

interface Person {
  name: string;
  phone: string;
  email: string;
}

/**
 * Everyone in the demo, in one fixed order. Each file takes its own stretch of the list, so
 * nobody is in two files and every phone, name and email points to one row.
 */
const PEOPLE: Person[] = (() => {
  const rng = seededRandom(2026);
  const phones = shuffle(
    rng,
    Array.from({ length: 1000 }, (_, i) => `07700 900${String(i).padStart(3, '0')}`),
  );
  const names = shuffle(
    rng,
    FIRST.flatMap((f) => LAST.map((l) => [f, l] as const)),
  );
  return names.map(([first, last], i) => ({
    name: `${first} ${last}`,
    phone: phones[i]!,
    email: `${first}.${last}@example.com`.toLowerCase(),
  }));
})();

const LOANS = PEOPLE.slice(0, 450);
const CLAIMS = PEOPLE.slice(450, 630);
const ORDERS = PEOPLE.slice(630, 850);
const STRANGERS = PEOPLE.slice(850, 890);

const EMPLOYMENT = ['Full-time', 'Part-time', 'Self-employed', 'Contract', 'Retired', 'Student'];
const PURPOSES = [
  'Home improvement',
  'Car',
  'Debt consolidation',
  'Wedding',
  'Education',
  'Medical',
];

function loanRows(people: readonly Person[], seed: number): Row[] {
  const rng = seededRandom(seed);
  return people.map(({ name, phone, email }) => [
    name,
    phone,
    email,
    pick(rng, CITIES),
    date2026(rng),
    pick(rng, EMPLOYMENT),
    pick(rng, PURPOSES),
    String(randomInt(rng, 1000, 35000)),
  ]);
}

/** Loan Applicants 2026: 450 invented people, the same on every run. This file leaks. */
export function loanApplicantsCsv(): string {
  return writeCsv([
    [
      'Full Name',
      'Phone',
      'Email',
      'City',
      'Application Date',
      'Employment',
      'Loan Purpose',
      'Loan Amount',
    ],
    ...loanRows(LOANS, 11),
  ]);
}

/** Reference numbers such as POL-482913, each used once. */
function references(rng: Random, prefix: string, count: number): string[] {
  const used = new Set<string>();
  while (used.size < count) used.add(`${prefix}-${randomInt(rng, 100000, 999999)}`);
  return [...used];
}

const CLAIM_TYPES = ['Motor', 'Home', 'Travel', 'Health', 'Pet'];

/** Insurance Claims 2026: 180 other invented people. */
export function insuranceClaimsCsv(): string {
  const rng = seededRandom(12);
  const policies = references(rng, 'POL', CLAIMS.length);
  return writeCsv([
    ['Full Name', 'Phone', 'Email', 'Policy Number', 'Claim Type', 'Claim Date', 'Claim Amount'],
    ...CLAIMS.map(({ name, phone, email }, i) => [
      name,
      phone,
      email,
      policies[i]!,
      pick(rng, CLAIM_TYPES),
      date2026(rng),
      pence(rng, 80, 9500),
    ]),
  ]);
}

const PRODUCTS = ['Clothing', 'Electronics', 'Homeware', 'Books', 'Toys', 'Garden'];

/** Online Store Orders 2026: 220 other invented people. */
export function storeOrdersCsv(): string {
  const rng = seededRandom(13);
  const orders = references(rng, 'ORD', ORDERS.length);
  return writeCsv([
    [
      'Full Name',
      'Phone',
      'Email',
      'City',
      'Order Number',
      'Order Date',
      'Product Type',
      'Order Total',
    ],
    ...ORDERS.map(({ name, phone, email }, i) => [
      name,
      phone,
      email,
      pick(rng, CITIES),
      orders[i]!,
      date2026(rng),
      pick(rng, PRODUCTS),
      pence(rng, 6, 640),
    ]),
  ]);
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
 * reordered, names in capitals, phones reformatted, 30% of applicants and one canary gone,
 * and rows from an unrelated list mixed in. Same copy in, same file out.
 *
 * Canaries are drawn at random from the same names, so one can share a name or phone with
 * someone on the unrelated list. That person is left out, or they could pass for the canary
 * that is gone.
 */
export function sampleLeak(copyCsv: string, masterCsv: string): string {
  const rng = seededRandom(41);
  const canaries = canariesIn(copyCsv, masterCsv);
  const taken = new Set(canaries.flatMap(([name, phone]) => [name, phone]));
  const strangers = loanRows(STRANGERS, 77).filter(
    ([name, phone]) => !taken.has(name) && !taken.has(phone),
  );
  const applicants = shuffle(rng, parseCsv(masterCsv).slice(1));
  const rows = shuffle(rng, [
    ...applicants.slice(0, Math.round(applicants.length * 0.7)),
    ...canaries.slice(1),
    ...strangers,
  ]);
  return writeCsv(
    rows.map(([name, phone, email, city, applied, employment, purpose, amount]) => [
      email!,
      reformatPhone(phone!),
      name!.toUpperCase(),
      amount!,
      purpose!,
      city!,
      employment!,
      applied!,
    ]),
  );
}

/** A second sighting: a smaller extract with renamed columns and three of the canaries. */
export function mirrorLeak(copyCsv: string, masterCsv: string): string {
  const rng = seededRandom(43);
  const applicants = shuffle(rng, parseCsv(masterCsv).slice(1));
  const rows = shuffle(rng, [
    ...applicants.slice(0, 120),
    ...canariesIn(copyCsv, masterCsv).slice(0, 3),
  ]);
  return writeCsv([
    ['contact', 'mail', 'mobile', 'town', 'applied'],
    ...rows.map(([name, phone, email, city, applied]) => [name!, email!, phone!, city!, applied!]),
  ]);
}
