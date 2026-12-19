/** Display helpers. Pure, so they are unit tested. */

/** G... or C... address shortened for display: GABC...WXYZ. */
export function shortAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 4)}...${address.slice(-4)}` : address;
}

/** A long hex hash shortened for display. */
export function shortHash(hash: string): string {
  return hash.length > 16 ? `${hash.slice(0, 8)}...${hash.slice(-6)}` : hash;
}

/** Basis points (0 to 10000) as a percentage, e.g. 9234 -> "92.3%". */
export function percent(bps: number): string {
  const value = Math.round(bps / 10) / 10;
  return `${Number.isInteger(value) ? value.toFixed(0) : value.toFixed(1)}%`;
}

/** Unix seconds as a readable UTC time, e.g. "19 Dec 2026, 14:05 UTC". */
export function formatTime(seconds: number | bigint): string {
  const date = new Date(Number(seconds) * 1000);
  const day = date.getUTCDate();
  const month = date.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' });
  const time = date.toISOString().slice(11, 16);
  return `${day} ${month} ${date.getUTCFullYear()}, ${time} UTC`;
}

/** Byte count in a short human form. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** UTF-8 byte length, which is what the contract's length limits count. */
export function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}
