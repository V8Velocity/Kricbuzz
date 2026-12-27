/**
 * Deterministic 32-bit PRNG utilities (SplitMix32 / Mulberry32).
 *
 * Deriving per-delivery randomness directly from (matchSeed, seq) guarantees that
 * restarting the simulator worker after any committed delivery reproduces the exact
 * deterministic stream without storing fragile in-memory RNG state.
 */
export function mixSeed(baseSeed: number, seq: number, salt: number = 0): number {
  let h = (baseSeed ^ Math.imul(seq + 1, 0x9e3779b1) ^ Math.imul(salt + 1, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

export class SeededRng {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  /**
   * Returns a deterministic float in [0, 1).
   */
  public next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /**
   * Picks an item from a non-empty weighted table deterministically.
   */
  public pickWeighted<T>(entries: ReadonlyArray<{ item: T; weight: number }>): T {
    if (entries.length === 0) {
      throw new Error('Weighted table must not be empty');
    }

    let totalWeight = 0;
    for (const entry of entries) {
      if (entry.weight > 0) {
        totalWeight += entry.weight;
      }
    }

    if (totalWeight <= 0) {
      return entries[0]!.item;
    }

    let cursor = this.next() * totalWeight;
    for (const entry of entries) {
      if (entry.weight <= 0) {
        continue;
      }
      cursor -= entry.weight;
      if (cursor < 0) {
        return entry.item;
      }
    }

    return entries[entries.length - 1]!.item;
  }
}

export function createDeliveryRng(matchSeed: number, seq: number): SeededRng {
  return new SeededRng(mixSeed(matchSeed, seq, 0x2026));
}
