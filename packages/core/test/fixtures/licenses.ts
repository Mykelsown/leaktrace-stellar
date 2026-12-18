/**
 * Three licensed partner copies of the synthetic customer file, issued the way the
 * service will issue them: canaries unique across licenses, each copy with its own salt.
 */
import {
  buildPartnerCopy,
  generateCanaries,
  indexRows,
  profileDataset,
  seededRandom,
  type CanaryIndex,
  type LicenseCanaries,
  type PartnerCopy,
} from '../../src/index.js';
import { customers } from './customers.js';

export const LABELS = ['Courier Co', 'Credit Bureau', 'AI Vendor'] as const;

export function issueLicenses(rowCount = 400, seed = 21) {
  const master = customers(rowCount, seed);
  const profile = profileDataset(master);
  const issued: CanaryIndex = { rows: new Set(), keys: new Set() };
  const copies: PartnerCopy[] = LABELS.map((_, i) => {
    const canaries = generateCanaries(profile, master, {
      rng: seededRandom(seed * 10 + i),
      issued,
    });
    const index = indexRows(profile, canaries);
    index.rows.forEach((r) => issued.rows.add(r));
    index.keys.forEach((k) => issued.keys.add(k));
    return buildPartnerCopy(profile, master, canaries, { rng: seededRandom(seed * 100 + i) });
  });
  const licenses: LicenseCanaries[] = copies.map((copy, i) => ({
    licenseId: i + 1,
    label: LABELS[i]!,
    canonical: copy.canonical,
  }));
  return { master, profile, copies, licenses };
}
