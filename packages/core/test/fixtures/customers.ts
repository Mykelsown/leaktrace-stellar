/**
 * Synthetic customer file for tests. Every value is generated from a seed; no real people.
 */
import { seededRandom, randomInt, pick, type Row } from '../../src/index.js';

const FIRST = [
  'Adaeze',
  'Tunde',
  'Chioma',
  'Ibrahim',
  'Ngozi',
  'Emeka',
  'Funke',
  'Musa',
  'Kemi',
  'Obinna',
  'Zainab',
  'Segun',
  'Amaka',
  'Yusuf',
  'Bisi',
  'Chidi',
  'Halima',
  'Femi',
  'Ifeoma',
  'Sani',
];
const LAST = [
  'Okafor',
  'Bakare',
  'Eze',
  'Musa',
  'Obi',
  'Adeyemi',
  'Balogun',
  'Nwosu',
  'Bello',
  'Okeke',
  'Afolabi',
  'Lawal',
  'Uche',
  'Danjuma',
  'Ogunleye',
  'Ibe',
  'Garba',
  'Ojo',
  'Nnamdi',
  'Abubakar',
];
const DOMAINS = ['mailbox.ng', 'inbox.com', 'post.ng', 'webmail.com'];
const CITIES = ['Lagos', 'Abuja', 'Port Harcourt', 'Ibadan', 'Kano', 'Enugu', 'Benin City'];
const PLANS = ['Bronze', 'Silver', 'Gold', 'Platinum'];
const PREFIXES = ['803', '805', '806', '809', '812', '813', '816', '701', '703', '706'];

export const CUSTOMER_HEADER = [
  'Full Name',
  'Phone',
  'Email',
  'Date Joined',
  'Plan',
  'Monthly Spend',
  'Customer ID',
  'City',
];

function pad(n: number, width: number): string {
  return String(n).padStart(width, '0');
}

/** Header plus `count` rows. */
export function customers(count: number, seed = 1): Row[] {
  const rng = seededRandom(seed);
  const rows: Row[] = [CUSTOMER_HEADER];
  const used = new Set<string>();
  for (let i = 0; rows.length <= count; i++) {
    const first = pick(rng, FIRST);
    const last = pick(rng, LAST);
    const name = `${first} ${last}`;
    const local =
      `${first}.${last}`.toLowerCase() + (rng.next() < 0.3 ? String(randomInt(rng, 1, 99)) : '');
    const email = `${local}@${pick(rng, DOMAINS)}`;
    if (used.has(email)) continue;
    used.add(email);
    const phone = `+234 ${pick(rng, PREFIXES)} ${pad(randomInt(rng, 0, 999), 3)} ${pad(randomInt(rng, 0, 9999), 4)}`;
    const date = `${pad(randomInt(rng, 1, 28), 2)}/${pad(randomInt(rng, 1, 12), 2)}/${randomInt(rng, 2019, 2025)}`;
    const spend = randomInt(rng, 2000, 90000) + (rng.next() < 0.5 ? 0.5 : 0);
    const spendText = `₦${spend.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const id = `CUS-${pad(10000 + i, 6)}`;
    rows.push([name, phone, email, date, pick(rng, PLANS), spendText, id, pick(rng, CITIES)]);
  }
  return rows;
}
