/**
 * Random sources. Real canaries must be unpredictable, so production code uses
 * `secureRandom` (Web Crypto, available in browsers and Node). Tests and demo data use
 * `seededRandom` so results are repeatable.
 */

export interface Random {
  /** A float in [0, 1). */
  next(): number;
}

export function secureRandom(): Random {
  const buffer = new Uint32Array(1);
  return {
    next() {
      globalThis.crypto.getRandomValues(buffer);
      return buffer[0]! / 2 ** 32;
    },
  };
}

/** Mulberry32: small, fast and good enough for repeatable test data. Not for canaries. */
export function seededRandom(seed: number): Random {
  let state = seed >>> 0;
  return {
    next() {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
    },
  };
}

/** An integer in [min, max], inclusive. */
export function randomInt(rng: Random, min: number, max: number): number {
  if (max < min) throw new Error(`empty range ${min}..${max}`);
  return min + Math.floor(rng.next() * (max - min + 1));
}

export function pick<T>(rng: Random, items: readonly T[]): T {
  if (items.length === 0) throw new Error('cannot pick from an empty list');
  return items[randomInt(rng, 0, items.length - 1)]!;
}

/** Picks an item with probability proportional to its weight. */
export function pickWeighted<T>(rng: Random, items: readonly T[], weights: readonly number[]): T {
  const total = weights.reduce((a, b) => a + b, 0);
  if (items.length === 0 || items.length !== weights.length || total <= 0) {
    throw new Error('need matching items and positive weights');
  }
  let roll = rng.next() * total;
  for (let i = 0; i < items.length; i++) {
    roll -= weights[i]!;
    if (roll < 0) return items[i]!;
  }
  return items[items.length - 1]!;
}

/** Fisher-Yates shuffle into a new array. */
export function shuffle<T>(rng: Random, items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(rng, 0, i);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}
