// Static evaluation: material + piece-square tables (+ mop-up in won endgames).
import { ALL_SQUARES, BISHOP, KING, KNIGHT, PAWN, PIECE_VALUES, Position, QUEEN, ROOK, WHITE, fileOf, pieceColor, pieceType, rankOf } from './board.ts';

// Tables are written rank 8 → rank 1 (as seen from White), a → h.
const PST_PAWN = [
  0, 0, 0, 0, 0, 0, 0, 0, 50, 50, 50, 50, 50, 50, 50, 50, 10, 10, 20, 30, 30, 20, 10, 10, 5, 5, 10, 25, 25, 10, 5, 5, 0, 0, 0, 20, 20, 0, 0,
  0, 5, -5, -10, 0, 0, -10, -5, 5, 5, 10, 10, -20, -20, 10, 10, 5, 0, 0, 0, 0, 0, 0, 0, 0,
];
const PST_KNIGHT = [
  -50, -40, -30, -30, -30, -30, -40, -50, -40, -20, 0, 0, 0, 0, -20, -40, -30, 0, 10, 15, 15, 10, 0, -30, -30, 5, 15, 20, 20, 15, 5, -30, -30,
  0, 15, 20, 20, 15, 0, -30, -30, 5, 10, 15, 15, 10, 5, -30, -40, -20, 0, 5, 5, 0, -20, -40, -50, -40, -30, -30, -30, -30, -40, -50,
];
const PST_BISHOP = [
  -20, -10, -10, -10, -10, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 10, 10, 5, 0, -10, -10, 5, 5, 10, 10, 5, 5, -10, -10, 0, 10,
  10, 10, 10, 0, -10, -10, 10, 10, 10, 10, 10, 10, -10, -10, 5, 0, 0, 0, 0, 5, -10, -20, -10, -10, -10, -10, -10, -10, -20,
];
const PST_ROOK = [
  0, 0, 0, 0, 0, 0, 0, 0, 5, 10, 10, 10, 10, 10, 10, 5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0,
  0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, 0, 0, 0, 5, 5, 0, 0, 0,
];
const PST_QUEEN = [
  -20, -10, -10, -5, -5, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 5, 5, 5, 0, -10, -5, 0, 5, 5, 5, 5, 0, -5, 0, 0, 5, 5, 5, 5, 0,
  -5, -10, 5, 5, 5, 5, 5, 0, -10, -10, 0, 5, 0, 0, 0, 0, -10, -20, -10, -10, -5, -5, -10, -10, -20,
];
const PST_KING_MG = [
  -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50,
  -50, -40, -40, -30, -20, -30, -30, -40, -40, -30, -30, -20, -10, -20, -20, -20, -20, -20, -20, -10, 20, 20, 0, 0, 0, 0, 20, 20, 20, 30, 10,
  0, 0, 10, 30, 20,
];
const PST_KING_EG = [
  -50, -40, -30, -20, -20, -30, -40, -50, -30, -20, -10, 0, 0, -10, -20, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -10, 30, 40, 40, 30,
  -10, -30, -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -30, 0, 0, 0, 0, -30, -30, -50, -30, -30, -30, -30,
  -30, -30, -50,
];

const TABLES: number[][] = [[], PST_PAWN, PST_KNIGHT, PST_BISHOP, PST_ROOK, PST_QUEEN, PST_KING_MG];

function pstIndex(sq: number, white: boolean): number {
  const f = fileOf(sq);
  const r = rankOf(sq);
  return white ? (7 - r) * 8 + f : r * 8 + f;
}

function centerDistance(sq: number): number {
  const f = fileOf(sq);
  const r = rankOf(sq);
  return Math.max(3 - f, f - 4) + Math.max(3 - r, r - 4);
}

/** Evaluation in centipawns from the side to move's perspective. */
export function evaluate(pos: Position): number {
  let score = 0;
  let nonPawn = [0, 0];
  let mat = [0, 0];
  const b = pos.board;
  for (const sq of ALL_SQUARES) {
    const p = b[sq];
    if (!p) continue;
    const t = pieceType(p);
    const c = pieceColor(p);
    const v = PIECE_VALUES[t];
    mat[c] += v;
    if (t !== PAWN && t !== KING) nonPawn[c] += v;
    if (t === KING) continue;
    const s = v + TABLES[t][pstIndex(sq, c === WHITE)];
    score += c === WHITE ? s : -s;
  }
  // King placement blends middlegame → endgame by remaining non-pawn material.
  const phase = Math.min(1, (nonPawn[0] + nonPawn[1]) / 3200); // 1 = opening, 0 = bare endgame
  for (const c of [0, 1]) {
    const k = pos.kings[c];
    if (k < 0) continue;
    const i = pstIndex(k, c === WHITE);
    const s = PST_KING_MG[i] * phase + PST_KING_EG[i] * (1 - phase);
    score += c === WHITE ? s : -s;
  }
  // Mop-up: help the stronger side drive the enemy king to the edge in won endgames.
  const diff = mat[0] - mat[1];
  if (Math.abs(diff) >= 400 && phase < 0.5) {
    const strong = diff > 0 ? 0 : 1;
    const weakK = pos.kings[strong ^ 1];
    const strongK = pos.kings[strong];
    if (weakK >= 0 && strongK >= 0) {
      const dist = Math.abs(fileOf(weakK) - fileOf(strongK)) + Math.abs(rankOf(weakK) - rankOf(strongK));
      const bonus = 10 * centerDistance(weakK) + 4 * (14 - dist);
      score += strong === 0 ? bonus : -bonus;
    }
  }
  return pos.turn === WHITE ? Math.round(score) : -Math.round(score);
}

/** Pure material balance from the side to move's perspective. */
export function materialBalance(pos: Position): number {
  const m = pos.material(WHITE) - pos.material((WHITE ^ 1) as 0 | 1);
  return pos.turn === WHITE ? m : -m;
}

export const VALUE = { pawn: PIECE_VALUES[PAWN], knight: PIECE_VALUES[KNIGHT], bishop: PIECE_VALUES[BISHOP], rook: PIECE_VALUES[ROOK], queen: PIECE_VALUES[QUEEN] };
