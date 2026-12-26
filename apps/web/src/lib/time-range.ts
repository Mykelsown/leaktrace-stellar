/** The spans of time Activity can be narrowed to, as in its address: /activity?past=month. */
export const RANGES = [
  { key: 'day', label: '24 hours', words: 'past 24 hours', days: 1 },
  { key: 'week', label: '1 week', words: 'past week', days: 7 },
  { key: 'month', label: '1 month', words: 'past month', months: 1 },
  { key: '3-months', label: '3 months', words: 'past 3 months', months: 3 },
  { key: 'all', label: 'All time', words: 'whole history' },
] as const;

export type RangeKey = (typeof RANGES)[number]['key'];

/** The span named in an address's query; all time when there is none or it is unknown. */
export function rangeFrom(search: string): RangeKey {
  const past = new URLSearchParams(search).get('past');
  return RANGES.find((r) => r.key === past)?.key ?? 'all';
}

/** When a span starts, in Unix milliseconds. Months are calendar months. */
export function startOf(key: RangeKey, now: number): number {
  const range = RANGES.find((r) => r.key === key)!;
  if ('days' in range) return now - range.days * 86_400_000;
  if (!('months' in range)) return 0;
  const start = new Date(now);
  const day = start.getUTCDate();
  start.setUTCMonth(start.getUTCMonth() - range.months);
  // 31 May less three months is 28 February, not 3 March.
  if (start.getUTCDate() !== day) start.setUTCDate(0);
  return start.getTime();
}
