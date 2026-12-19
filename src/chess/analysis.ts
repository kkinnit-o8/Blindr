// Classifies the user's moves so the app can detect recurring weaknesses.
import { KING, PAWN, PIECE_NAMES, PIECE_VALUES, Position, ALL_SQUARES, pieceType, sameMove, sqName } from './board.ts';
import type { Move } from './board.ts';
import { Searcher, isMateScore, mateInOneMoves } from './search.ts';

export type MoveKind = 'ok' | 'inaccuracy' | 'mistake' | 'blunder';
export type MoveTag = 'hung-piece' | 'missed-capture' | 'missed-mate' | 'allowed-mate' | 'missed-win';

export interface MoveAnalysis {
  ply: number;
  san: string;
  bestSan: string;
  bestScore: number;
  playedScore: number;
  loss: number;
  kind: MoveKind;
  tags: MoveTag[];
  phase: 'opening' | 'middlegame' | 'endgame';
  note: string; // human readable explanation
}

const clamp = (s: number): number => (isMateScore(s) ? Math.sign(s) * 10000 : s);

export function gamePhase(pos: Position, ply: number): 'opening' | 'middlegame' | 'endgame' {
  let nonPawn = 0;
  for (const sq of ALL_SQUARES) {
    const p = pos.board[sq];
    const t = pieceType(p);
    if (p && t !== PAWN && t !== KING) nonPawn += PIECE_VALUES[t];
  }
  if (nonPawn <= 2600) return 'endgame';
  if (ply < 20) return 'opening';
  return 'middlegame';
}

/** Analyse `played` in `posBefore` (position is restored afterwards). */
export function analyzeMove(posBefore: Position, played: Move, ply: number, depth = 2): MoveAnalysis {
  const pos = posBefore.clone();
  const legal = pos.legalMoves();
  const san = pos.san(played, legal);
  const searcher = new Searcher(600_000);
  const scored = searcher.scoreAll(pos, depth);
  const best = scored[0];
  const playedEntry = scored.find((s) => sameMove(s.move, played));
  const playedScore = playedEntry ? playedEntry.score : best.score;
  const loss = Math.max(0, clamp(best.score) - clamp(playedScore));
  const tags: MoveTag[] = [];
  const phase = gamePhase(pos, ply);

  const mates = mateInOneMoves(pos);
  const playedMates = mates.some((m) => sameMove(m, played));
  if (mates.length && !playedMates) tags.push('missed-mate');
  if (isMateScore(playedScore) && playedScore < 0 && !(isMateScore(best.score) && best.score < 0)) tags.push('allowed-mate');

  let note = '';
  if (loss >= 200 && !tags.includes('allowed-mate')) {
    // What does the opponent win after our move?
    pos.makeMove(played);
    const reply = new Searcher(200_000).search(pos, 1);
    if (reply.move && reply.move.captured) {
      tags.push('hung-piece');
      note = `After ${san}, the opponent can play ${pos.san(reply.move)}, winning your ${PIECE_NAMES[pieceType(reply.move.captured)]} on ${sqName(reply.move.to)}.`;
    }
    pos.unmakeMove();
  }
  if (loss >= 200 && best.move.captured && !sameMove(best.move, played) && clamp(best.score) >= 200) {
    tags.push('missed-capture');
    if (!note)
      note = `You could have won material with ${pos.san(best.move, legal)} (the ${PIECE_NAMES[pieceType(best.move.captured)]} on ${sqName(best.move.to)} was available).`;
  } else if (loss >= 200 && clamp(best.score) >= 300 && !tags.includes('missed-mate')) {
    tags.push('missed-win');
  }
  if (tags.includes('missed-mate')) note = `You had mate in one with ${pos.san(mates[0], legal)}.`;
  if (tags.includes('allowed-mate')) note = `After ${san} the opponent has a forced mate.`;
  if (!note && loss >= 200) note = `${pos.san(best.move, legal)} was much stronger.`;

  let kind: MoveKind = 'ok';
  if (loss >= 250 || tags.includes('missed-mate') || tags.includes('allowed-mate')) kind = 'blunder';
  else if (loss >= 120) kind = 'mistake';
  else if (loss >= 60) kind = 'inaccuracy';

  return { ply, san, bestSan: pos.san(best.move, legal), bestScore: best.score, playedScore, loss, kind, tags, phase, note };
}

/** Did the opponent's last move hang material we could take? (used for "missed opponent blunder" stats) */
export function capturablePiece(pos: Position): { square: number; value: number } | null {
  const s = new Searcher(100_000).search(pos, 1);
  if (s.move && s.move.captured && s.score >= 200) return { square: s.move.to, value: PIECE_VALUES[pieceType(s.move.captured)] };
  return null;
}
