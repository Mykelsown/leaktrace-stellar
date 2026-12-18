import { describe, expect, it } from 'vitest';
import {
  pick,
  pickWeighted,
  randomInt,
  secureRandom,
  seededRandom,
  shuffle,
} from '../src/index.js';

describe('random sources', () => {
  it('seeded random repeats for the same seed and differs across seeds', () => {
    const a = seededRandom(42);
    const b = seededRandom(42);
    const c = seededRandom(43);
    const seqA = Array.from({ length: 5 }, () => a.next());
    expect(Array.from({ length: 5 }, () => b.next())).toEqual(seqA);
    expect(Array.from({ length: 5 }, () => c.next())).not.toEqual(seqA);
    for (const v of seqA) expect(v >= 0 && v < 1).toBe(true);
  });

  it('secure random stays in range', () => {
    const rng = secureRandom();
    for (let i = 0; i < 100; i++) {
      const v = rng.next();
      expect(v >= 0 && v < 1).toBe(true);
    }
  });

  it('randomInt covers the whole inclusive range', () => {
    const rng = seededRandom(1);
    const seen = new Set(Array.from({ length: 200 }, () => randomInt(rng, 3, 6)));
    expect([...seen].sort()).toEqual([3, 4, 5, 6]);
    expect(() => randomInt(rng, 5, 4)).toThrow(/empty range/);
  });

  it('pick, pickWeighted and shuffle behave', () => {
    const rng = seededRandom(7);
    expect(() => pick(rng, [])).toThrow();
    expect(['a', 'b']).toContain(pick(rng, ['a', 'b']));
    const counts = { a: 0, b: 0 };
    for (let i = 0; i < 1000; i++) counts[pickWeighted(rng, ['a', 'b'] as const, [9, 1])]++;
    expect(counts.a).toBeGreaterThan(800);
    expect(() => pickWeighted(rng, ['a'], [0])).toThrow();
    const items = [1, 2, 3, 4, 5];
    const shuffled = shuffle(rng, items);
    expect([...shuffled].sort()).toEqual(items);
    expect(items).toEqual([1, 2, 3, 4, 5]);
  });
});
