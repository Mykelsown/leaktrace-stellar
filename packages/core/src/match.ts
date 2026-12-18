/**
 * Leak check. Finds each license's canaries in a leaked file and names the partner whose
 * copy it came from. Reads only: nothing is written or stored, and the same file always
 * gives the same result.
 *
 * A canary counts as found when a leaked row matches it on identifying values (name,
 * phone, email, id) and on enough of the other mapped columns. Because identifying values
 * of canaries are unique across all licenses and absent from the real data, a found
 * canary points to exactly one license.
 */
import { fileHash, toHex } from './commitment.js';
import { detectDelimiter, parseCsv, type Row } from './csv.js';
import { IDENTIFYING_KINDS } from './canary.js';
import { mapColumns, referenceValues, type ColumnMapping } from './mapping.js';
import { FIELD_SEPARATOR, normalizeValue, type ColumnKind } from './normalize.js';
import type { DatasetProfile } from './profile.js';

/** One license's canaries, in canonical form, as the owner's service stores them. */
export interface LicenseCanaries {
  licenseId: number;
  label?: string;
  canonical: readonly string[];
}

export interface FoundCanary {
  /** Position in the license's canary list (what goes in the report's matched_indices). */
  index: number;
  /** Row number in the leaked file's data rows (0 is the first data row). */
  row: number;
  /** Mapped columns whose values matched. */
  fields: number;
  mappedFields: number;
  /** Conclusive on its own; a weak find only counts alongside another find. */
  strong: boolean;
}

export interface LicenseMatch {
  licenseId: number;
  label?: string;
  found: FoundCanary[];
  matchedIndices: number[];
  total: number;
  /** 0 to 10000, as stored on-chain. */
  confidenceBps: number;
}

export interface LeakCheckResult {
  fileHash: string;
  dataRows: number;
  hasHeader: boolean;
  mappings: ColumnMapping[];
  /** Licenses with at least one canary found, most confident first. */
  matches: LicenseMatch[];
}

/**
 * How much one row matching a canary proves. Name and email describe the same person (emails
 * are built from names), so together they are one signal; phones and ids are random digits
 * and identify on their own. A real person in an unrelated file can share a canary's name,
 * city and even email address, so:
 *   strong: two independent identifiers (person, phone, id) match, or a phone or id matches
 *           along with at least three fields and 60% of the mapped columns;
 *   weak:   an email, phone or id matches along with at least two fields and 60% of the
 *           mapped columns;
 * and names, cities or other low-information fields alone never count.
 */
export function evidence(
  hits: ReadonlySet<ColumnKind>,
  matched: number,
  mappedFields: number,
): 'strong' | 'weak' | undefined {
  const person = hits.has('name') || hits.has('email');
  const specific = hits.has('phone') || hits.has('id');
  const groups = Number(person) + Number(hits.has('phone')) + Number(hits.has('id'));
  const share = mappedFields === 0 ? 0 : matched / mappedFields;
  if (groups >= 2 || (specific && matched >= 3 && share >= 0.6)) return 'strong';
  if ((specific || hits.has('email')) && matched >= 2 && share >= 0.6) return 'weak';
  return undefined;
}

/** How conclusive one canary is when every mapped column matches. */
const PER_CANARY = 0.8;

/** Canonical canary row back to its field values. */
export function splitCanonical(canonical: string): string[] {
  return canonical.split(FIELD_SEPARATOR);
}

/**
 * Confidence that the file came from this license: 1 - product(1 - 0.8 * s) over found
 * canaries, where s is the share of mapped columns that matched. One fully matched canary
 * gives 80%, two 96%, four 99.8%.
 */
export function confidenceBps(found: readonly FoundCanary[]): number {
  const miss = found.reduce((p, f) => p * (1 - PER_CANARY * (f.fields / f.mappedFields)), 1);
  return Math.round((1 - miss) * 10_000);
}

export interface LeakCheckInput {
  /** The leaked file's bytes, or its text. */
  file: Uint8Array | string;
  profile: DatasetProfile;
  /** The master file with its header. Used to map columns; never returned. */
  masterRows: readonly Row[];
  licenses: readonly LicenseCanaries[];
}

export function checkLeak(input: LeakCheckInput): LeakCheckResult {
  const { profile, licenses } = input;
  const bytes = typeof input.file === 'string' ? new TextEncoder().encode(input.file) : input.file;
  const text = typeof input.file === 'string' ? input.file : new TextDecoder().decode(input.file);
  const leakedRows = text.trim() === '' ? [] : parseCsv(text, detectDelimiter(text));

  // Reference values: the master's own values plus every canary's, per column.
  const reference = referenceValues(profile, input.masterRows.slice(1));
  const canaryFields = licenses.map((l) => l.canonical.map(splitCanonical));
  for (const fields of canaryFields.flat()) {
    fields.forEach((value, i) => reference[i]?.add(value));
  }

  const { hasHeader, rows, mappings } = mapColumns(leakedRows, profile, reference);
  const identifying = mappings.filter((m) => IDENTIFYING_KINDS.includes(m.kind));

  // Index canaries by identifying value: "<master column>:<value>" -> [license, canary].
  const index = new Map<string, [number, number][]>();
  canaryFields.forEach((canaries, l) =>
    canaries.forEach((fields, k) => {
      for (const m of identifying) {
        const key = `${m.master}:${fields[m.master]}`;
        index.set(key, [...(index.get(key) ?? []), [l, k]]);
      }
    }),
  );

  const best = new Map<string, FoundCanary>();
  rows.forEach((row, r) => {
    const canonical = new Map<number, string>();
    for (const m of mappings) {
      const raw = row[m.leaked]?.trim();
      if (!raw) continue;
      try {
        canonical.set(m.master, normalizeValue(m.kind, raw, m.options));
      } catch {
        // Unreadable value: it simply does not match.
      }
    }
    const candidates = new Set<string>();
    for (const m of identifying) {
      const value = canonical.get(m.master);
      if (value === undefined) continue;
      for (const [l, k] of index.get(`${m.master}:${value}`) ?? []) candidates.add(`${l}:${k}`);
    }
    for (const candidate of candidates) {
      const [l, k] = candidate.split(':').map(Number) as [number, number];
      const fields = canaryFields[l]![k]!;
      let matched = 0;
      const hits = new Set<ColumnKind>();
      for (const m of mappings) {
        if (canonical.get(m.master) !== fields[m.master]) continue;
        matched++;
        hits.add(m.kind);
      }
      const strength = evidence(hits, matched, mappings.length);
      if (strength === undefined) continue;
      const strong = strength === 'strong';
      const previous = best.get(candidate);
      if (!previous || matched > previous.fields || (strong && !previous.strong)) {
        best.set(candidate, {
          index: k,
          row: r,
          fields: matched,
          mappedFields: mappings.length,
          strong,
        });
      }
    }
  });

  const matches: LicenseMatch[] = [];
  licenses.forEach((license, l) => {
    const found = [...best.entries()]
      .filter(([key]) => key.startsWith(`${l}:`))
      .map(([, f]) => f)
      .sort((a, b) => a.index - b.index);
    // One weak find can be a coincidence; it counts only alongside another find.
    if (!found.some((f) => f.strong) && found.length < 2) return;
    const match: LicenseMatch = {
      licenseId: license.licenseId,
      found,
      matchedIndices: found.map((f) => f.index),
      total: license.canonical.length,
      confidenceBps: confidenceBps(found),
    };
    if (license.label !== undefined) match.label = license.label;
    matches.push(match);
  });
  matches.sort((a, b) => b.confidenceBps - a.confidenceBps || b.found.length - a.found.length);

  return {
    fileHash: toHex(fileHash(bytes)),
    dataRows: rows.length,
    hasHeader,
    mappings,
    matches,
  };
}
