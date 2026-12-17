import type { PieceKind } from './pieces.ts';
import { PIECE_KINDS } from './pieces.ts';

/*
 * Seeded randomness. Every player of a round builds the same piece sequence from the one seed the server sends,
 * so the generator must be bit-for-bit identical in every browser and in Node: 32-bit integer math only.
 */

/** mulberry32: one uint32 of state, good enough for shuffling and fully serialisable. */
export function nextRandom(state: number): { value: number; state: number } {
  const s = (state + 0x6d2b79f5) >>> 0;
  let t = s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return { value, state: s };
}

/** Normalise any number to a valid uint32 seed. */
export function toSeed(n: number): number {
  return (Math.floor(Math.abs(n)) % 4294967296) >>> 0;
}

/** A 7-bag: all seven kinds in random order, then the next seven, and so on. */
export interface BagState {
  rng: number;
  /** Kinds left in the current bag, in the order they will come out. */
  rest: PieceKind[];
}

export function createBag(seed: number): BagState {
  return { rng: toSeed(seed), rest: [] };
}

/** Next piece and the advanced bag (pure). */
export function drawPiece(bag: BagState): { piece: PieceKind; bag: BagState } {
  let rng = bag.rng;
  let rest = bag.rest;
  if (rest.length === 0) {
    const fresh = [...PIECE_KINDS];
    for (let i = fresh.length - 1; i > 0; i--) {
      const r = nextRandom(rng);
      rng = r.state;
      const j = Math.floor(r.value * (i + 1));
      [fresh[i], fresh[j]] = [fresh[j], fresh[i]];
    }
    rest = fresh;
  }
  return { piece: rest[0], bag: { rng, rest: rest.slice(1) } };
}

/** The first `n` pieces of a seed (tests, bots, previews). */
export function sequence(seed: number, n: number): PieceKind[] {
  let bag = createBag(seed);
  const out: PieceKind[] = [];
  for (let i = 0; i < n; i++) {
    const d = drawPiece(bag);
    out.push(d.piece);
    bag = d.bag;
  }
  return out;
}
