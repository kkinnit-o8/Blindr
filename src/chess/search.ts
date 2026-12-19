// Alpha-beta search with quiescence. Small and predictable: used for bots,
// puzzle generation/verification and post-game analysis.
import { KING, PIECE_VALUES, Position, pieceType, sameMove } from './board.ts';
import type { Move } from './board.ts';
import { evaluate } from './eval.ts';

export const MATE = 100000;
export const INF = 1000000;

export const isMateScore = (s: number): boolean => Math.abs(s) > MATE - 1000;
/** Moves until mate for a mate score (positive = side to move mates). */
export const mateIn = (s: number): number => Math.ceil((MATE - Math.abs(s)) / 2);

function orderScore(m: Move): number {
  let s = 0;
  if (m.captured) s += 10000 + PIECE_VALUES[pieceType(m.captured)] * 10 - PIECE_VALUES[pieceType(m.piece)] / 10;
  if (m.promo) s += 9000 + PIECE_VALUES[m.promo];
  return s;
}

export function orderMoves(moves: Move[], first?: Move | null): Move[] {
  const scored = moves.map((m) => ({ m, s: first && sameMove(m, first) ? 1e9 : orderScore(m) }));
  scored.sort((a, b) => b.s - a.s);
  return scored.map((x) => x.m);
}

export class Searcher {
  nodes = 0;
  maxNodes: number;
  aborted = false;
  private pv: Move[][] = [];

  constructor(maxNodes = 2_000_000) {
    this.maxNodes = maxNodes;
  }

  qsearch(pos: Position, alpha: number, beta: number, ply: number): number {
    this.nodes++;
    const inCheck = pos.inCheck();
    if (!inCheck) {
      const stand = evaluate(pos);
      if (stand >= beta) return stand;
      if (stand > alpha) alpha = stand;
    }
    if (ply > 40) return evaluate(pos);
    // In check: all evasions; otherwise captures/promotions only.
    const moves = orderMoves(pos.generatePseudo(!inCheck));
    let legal = 0;
    let best = inCheck ? -INF : alpha;
    for (const m of moves) {
      if (!pos.tryMove(m)) continue;
      legal++;
      const s = -this.qsearch(pos, -beta, -alpha, ply + 1);
      pos.unmakeMove();
      if (s > best) best = s;
      if (s > alpha) alpha = s;
      if (alpha >= beta) return alpha;
    }
    if (inCheck && legal === 0) return -MATE + ply;
    return inCheck ? best : alpha;
  }

  negamax(pos: Position, depth: number, alpha: number, beta: number, ply: number): number {
    this.pv[ply] = [];
    if (depth <= 0) return this.qsearch(pos, alpha, beta, ply);
    this.nodes++;
    if (this.nodes > this.maxNodes) {
      this.aborted = true;
      return evaluate(pos);
    }
    // Mate distance pruning
    alpha = Math.max(alpha, -MATE + ply);
    beta = Math.min(beta, MATE - ply - 1);
    if (alpha >= beta) return alpha;

    const inCheck = pos.inCheck();
    const moves = orderMoves(pos.generatePseudo());
    let legal = 0;
    let best = -INF;
    for (const m of moves) {
      if (!pos.tryMove(m)) continue;
      legal++;
      const ext = inCheck ? 1 : 0;
      const s = -this.negamax(pos, depth - 1 + (ply < 6 ? ext : 0), -beta, -alpha, ply + 1);
      pos.unmakeMove();
      if (s > best) {
        best = s;
        if (s > alpha) {
          alpha = s;
          this.pv[ply] = [m, ...(this.pv[ply + 1] ?? [])];
        }
      }
      if (alpha >= beta) break;
    }
    if (legal === 0) return inCheck ? -MATE + ply : 0;
    return best;
  }

  /** Best move + score + principal variation. */
  search(pos: Position, depth: number): { move: Move | null; score: number; pv: Move[] } {
    let bestMove: Move | null = null;
    let bestScore = -INF;
    let pv: Move[] = [];
    // Iterative deepening keeps move ordering useful and lets the node cap degrade gracefully.
    for (let d = 1; d <= depth; d++) {
      let alpha = -INF;
      const moves = orderMoves(pos.legalMoves(), bestMove);
      if (!moves.length) return { move: null, score: pos.inCheck() ? -MATE : 0, pv: [] };
      let iterBest: Move | null = null;
      let iterScore = -INF;
      let iterPv: Move[] = [];
      for (const m of moves) {
        pos.makeMove(m);
        const s = -this.negamax(pos, d - 1, -INF, -alpha, 1);
        pos.unmakeMove();
        if (this.aborted && d > 1) break;
        if (s > iterScore) {
          iterScore = s;
          iterBest = m;
          iterPv = [m, ...(this.pv[1] ?? [])];
        }
        if (s > alpha) alpha = s;
      }
      if (this.aborted && d > 1) break;
      bestMove = iterBest;
      bestScore = iterScore;
      pv = iterPv;
      if (isMateScore(bestScore) && bestScore > 0) break;
    }
    return { move: bestMove, score: bestScore, pv };
  }

  /** Exact score for every legal root move (full window). Keep depth small. */
  scoreAll(pos: Position, depth: number): { move: Move; score: number }[] {
    const out: { move: Move; score: number }[] = [];
    for (const m of orderMoves(pos.legalMoves())) {
      pos.makeMove(m);
      const s = depth <= 1 ? -this.qsearch(pos, -INF, INF, 1) : -this.negamax(pos, depth - 1, -INF, INF, 1);
      pos.unmakeMove();
      out.push({ move: m, score: s });
    }
    out.sort((a, b) => b.score - a.score);
    return out;
  }

  /** Score of one specific move (from the mover's perspective). */
  scoreMove(pos: Position, m: Move, depth: number): number {
    pos.makeMove(m);
    const s = depth <= 1 ? -this.qsearch(pos, -INF, INF, 1) : -this.negamax(pos, depth - 1, -INF, INF, 1);
    pos.unmakeMove();
    return s;
  }

  /** True if some move other than `exclude` scores >= threshold (null-window test). */
  anyOtherAtLeast(pos: Position, depth: number, exclude: Move, threshold: number): boolean {
    for (const m of orderMoves(pos.legalMoves())) {
      if (sameMove(m, exclude)) continue;
      pos.makeMove(m);
      const s = -this.negamax(pos, depth - 1, -threshold, -threshold + 1, 1);
      pos.unmakeMove();
      if (s >= threshold) return true;
    }
    return false;
  }
}

/** All moves that checkmate immediately. */
export function mateInOneMoves(pos: Position): Move[] {
  const out: Move[] = [];
  for (const m of pos.legalMoves()) {
    pos.makeMove(m);
    if (pos.isCheckmate()) out.push(m);
    pos.unmakeMove();
  }
  return out;
}

/** Does the side to move have a forced mate within `n` of its own moves? */
export function hasMateIn(pos: Position, n: number): boolean {
  const s = new Searcher(400_000);
  const r = s.negamax(pos, n * 2 - 1, MATE - 2 * n - 1, INF, 0);
  return r >= MATE - 2 * n && !s.aborted;
}

/** Static exchange-ish check: is the piece on sq attacked and insufficiently defended? */
export function isHanging(pos: Position, sq: number): boolean {
  const p = pos.board[sq];
  if (!p || pieceType(p) === KING) return false;
  const owner = (p >> 3) as 0 | 1;
  const enemy = (owner ^ 1) as 0 | 1;
  const attackers = pos.attackersOf(sq, enemy);
  if (!attackers.length) return false;
  const defenders = pos.attackersOf(sq, owner);
  if (!defenders.length) return true;
  const value = PIECE_VALUES[pieceType(p)];
  const cheapest = Math.min(...attackers.map((a) => PIECE_VALUES[pieceType(pos.board[a])] || 1000));
  return cheapest < value;
}
