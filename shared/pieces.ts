/*
 * The seven pieces, their rotation states and the SRS wall kicks.
 * Coordinates: x grows to the right, y grows UP, y = 0 is the bottom row of the matrix.
 * A piece's cells are offsets from its box origin, the box's TOP-LEFT cell (so offsets have dy <= 0).
 */

export const PIECE_KINDS = ['I', 'O', 'T', 'S', 'Z', 'J', 'L'] as const;
export type PieceKind = (typeof PIECE_KINDS)[number];

/** Rotation state: 0 = spawn, 1 = R (clockwise once), 2 = 180, 3 = L. */
export type Rotation = 0 | 1 | 2 | 3;

/** Cell values stored in the matrix: 0 empty, 1-7 a locked piece (PIECE_KINDS index + 1), 8 garbage. */
export const EMPTY = 0;
export const GARBAGE = 8;
export type Cell = number;

export function cellOf(kind: PieceKind): Cell {
  return PIECE_KINDS.indexOf(kind) + 1;
}

export function kindOfCell(cell: Cell): PieceKind | 'garbage' | null {
  if (cell === EMPTY) return null;
  if (cell === GARBAGE) return 'garbage';
  return PIECE_KINDS[cell - 1] ?? null;
}

/** Spawn states, as rows of the bounding box from top to bottom. */
const SPAWN_SHAPES: Record<PieceKind, string[]> = {
  I: ['....', 'IIII', '....', '....'],
  O: ['OO', 'OO'],
  T: ['.T.', 'TTT', '...'],
  S: ['.SS', 'SS.', '...'],
  Z: ['ZZ.', '.ZZ', '...'],
  J: ['J..', 'JJJ', '...'],
  L: ['..L', 'LLL', '...'],
};

export type Offset = readonly [dx: number, dy: number];

function cellsOfRows(rows: string[]): [number, number][] {
  const out: [number, number][] = [];
  rows.forEach((row, r) => [...row].forEach((ch, c) => ch !== '.' && out.push([c, r])));
  return out;
}

/** Rotate box cells (column, row-from-top) clockwise inside an n x n box. */
function rotateCw(cells: [number, number][], n: number): [number, number][] {
  return cells.map(([c, r]) => [n - 1 - r, c]);
}

/** SHAPES[kind][rotation] = cell offsets from the box's top-left (dx >= 0, dy <= 0). */
export const SHAPES: Record<PieceKind, readonly (readonly Offset[])[]> = Object.fromEntries(
  PIECE_KINDS.map((k) => {
    const n = SPAWN_SHAPES[k].length;
    const states: [number, number][][] = [cellsOfRows(SPAWN_SHAPES[k])];
    for (let i = 1; i < 4; i++) states.push(rotateCw(states[i - 1], n));
    return [k, states.map((s) => s.map(([c, r]) => [c, -r] as const))];
  }),
) as unknown as Record<PieceKind, readonly (readonly Offset[])[]>;

export function boxSize(kind: PieceKind): number {
  return SPAWN_SHAPES[kind].length;
}

/** Spawn position of the box's top-left cell: columns 3-5 (I 3-6, O 4-5); the piece's top row in row 21 (the 2nd hidden row). */
export function spawnPosition(kind: PieceKind): { x: number; y: number } {
  if (kind === 'O') return { x: 4, y: 21 };
  return { x: 3, y: 21 };
}

/*
 * SRS kick tests, y up (the usual published tables). Key: `${from}${to}`.
 */
const JLSTZ_KICKS: Record<string, Offset[]> = {
  '01': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  '10': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  '12': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  '21': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  '23': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  '32': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  '30': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  '03': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
};
const I_KICKS: Record<string, Offset[]> = {
  '01': [[0, 0], [-2, 0], [1, 0], [-2, -1], [1, 2]],
  '10': [[0, 0], [2, 0], [-1, 0], [2, 1], [-1, -2]],
  '12': [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
  '21': [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]],
  '23': [[0, 0], [2, 0], [-1, 0], [2, 1], [-1, -2]],
  '32': [[0, 0], [-2, 0], [1, 0], [-2, -1], [1, 2]],
  '30': [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]],
  '03': [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
};

export function kicks(kind: PieceKind, from: Rotation, to: Rotation): readonly Offset[] {
  if (kind === 'O') return [[0, 0]];
  return (kind === 'I' ? I_KICKS : JLSTZ_KICKS)[`${from}${to}`];
}
