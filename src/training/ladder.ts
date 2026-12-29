// Memory ladder: N pieces are given in notation, put them on the board from memory, then N + 1. Pure logic, no DOM.
import { ALL_SQUARES, BISHOP, BLACK, KING, KNIGHT, PAWN, PIECE_LETTER, PIECE_NAMES, QUEEN, ROOK, WHITE, fileOf, makePiece, pieceColor, pieceType, rankOf, sq0x88, sqName } from '../chess/board.ts';
import type { Color } from '../chess/board.ts';
import { defaultRng, pick, shuffle } from '../util/rng.ts';
import type { Rng } from '../util/rng.ts';

/** A full set: the ladder cannot go higher. */
export const LADDER_MAX = 32;

/** Pieces by square (0x88 index -> piece code). */
export type Placement = Map<number, number>;

const FULL_SET: number[] = ([WHITE, BLACK] as Color[]).flatMap((c) => [KING, QUEEN, ROOK, ROOK, BISHOP, BISHOP, KNIGHT, KNIGHT, ...Array<number>(8).fill(PAWN)].map((t) => makePiece(t, c)));

export const clampCount = (n: number): number => Math.min(LADDER_MAX, Math.max(1, Math.round(n) || 1));

/** `count` random pieces from one chess set, on squares they could stand on (no pawns on the last ranks, kings apart). */
export function randomPlacement(count: number, rng: Rng = defaultRng): Placement {
  const pieces = shuffle([...FULL_SET], rng).slice(0, clampCount(count));
  // The pickiest first, so there is always room left: kings, then pawns, then the rest.
  const order = (p: number): number => (pieceType(p) === KING ? 0 : pieceType(p) === PAWN ? 1 : 2);
  pieces.sort((a, b) => order(a) - order(b));
  const out: Placement = new Map();
  let king = -1;
  for (const p of pieces) {
    const t = pieceType(p);
    const free = ALL_SQUARES.filter((s) => {
      if (out.has(s)) return false;
      if (t === PAWN) return rankOf(s) > 0 && rankOf(s) < 7;
      if (t === KING && king >= 0) return Math.max(Math.abs(fileOf(s) - fileOf(king)), Math.abs(rankOf(s) - rankOf(king))) > 1;
      return true;
    });
    const s = pick(free, rng);
    out.set(s, p);
    if (t === KING) king = s;
  }
  return out;
}

/** FEN of a placement (kings may be missing: it is only drawn, never played). */
export function placementFen(pl: Placement): string {
  const rows: string[] = [];
  for (let r = 7; r >= 0; r--) {
    let row = '';
    let gap = 0;
    for (let f = 0; f < 8; f++) {
      const p = pl.get(sq0x88(f, r));
      if (!p) {
        gap++;
        continue;
      }
      if (gap) row += gap;
      gap = 0;
      const ch = ' pnbrqk'[pieceType(p)];
      row += pieceColor(p) === WHITE ? ch.toUpperCase() : ch;
    }
    rows.push(row + (gap || ''));
  }
  return `${rows.join('/')} w - - 0 1`;
}

export interface NotedSide {
  color: Color;
  /** "Kg1", "Nf3", and "e4" for a pawn */
  notation: string[];
  /** the same to be read aloud: "White: king g1, knight f3, pawn e4." */
  words: string;
}

/** Where the pieces stand, in notation: White first, from the king down to the pawns. */
export function notePlacement(pl: Placement): NotedSide[] {
  return ([WHITE, BLACK] as Color[]).flatMap((color) => {
    const own = [...pl].filter(([, p]) => pieceColor(p) === color).sort(([a, p], [b, q]) => pieceType(q) - pieceType(p) || fileOf(a) - fileOf(b) || rankOf(a) - rankOf(b));
    if (!own.length) return [];
    return [
      {
        color,
        notation: own.map(([s, p]) => PIECE_LETTER[pieceType(p)] + sqName(s)),
        words: `${color === WHITE ? 'White' : 'Black'}: ${own.map(([s, p]) => `${PIECE_NAMES[pieceType(p)]} ${sqName(s)}`).join(', ')}.`,
      },
    ];
  });
}

export interface LadderCheck {
  ok: boolean;
  /** squares answered exactly right */
  right: number[];
  /** squares whose piece is missing in the answer, or is another piece there */
  missed: number[];
  /** squares where the answer has a piece that does not belong there */
  wrong: number[];
}

export function checkPlacement(target: Placement, answer: Placement): LadderCheck {
  const right: number[] = [];
  const missed: number[] = [];
  for (const [s, p] of target) (answer.get(s) === p ? right : missed).push(s);
  const wrong = [...answer].filter(([s, p]) => target.get(s) !== p).map(([s]) => s);
  return { ok: !missed.length && !wrong.length, right, missed, wrong };
}
