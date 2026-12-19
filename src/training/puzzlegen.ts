// Puzzle generation and verification. Positions are random but every puzzle is
// verified by search: a unique winning move (or forced mate), so the answer is fair.
import {
  ALL_SQUARES,
  BISHOP,
  BISHOP_OFFSETS,
  BLACK,
  KING,
  KING_OFFSETS,
  KNIGHT,
  KNIGHT_OFFSETS,
  PAWN,
  PIECE_VALUES,
  Position,
  QUEEN,
  ROOK,
  ROOK_OFFSETS,
  WHITE,
  fileOf,
  makePiece,
  moveToUci,
  onBoard,
  pieceColor,
  pieceType,
  rankOf,
  sameMove,
} from '../chess/board.ts';
import type { Color, Move } from '../chess/board.ts';
import { materialBalance } from '../chess/eval.ts';
import { Searcher, isMateScore, mateInOneMoves } from '../chess/search.ts';
import { Game } from '../chess/game.ts';
import { botLevel, chooseBotMove } from '../chess/bot.ts';
import { pick, randInt, shuffle } from '../util/rng.ts';
import type { Rng } from '../util/rng.ts';

export interface Puzzle {
  id: string;
  kind: 'position' | 'game';
  fen: string;
  /** For game puzzles: SAN moves from the start position. */
  moves?: string[];
  /** Reference solution line in UCI (user, reply, user…). */
  solution: string[];
  themes: string[];
  level: number;
  mate?: number;
}

export const POSITION_LEVELS: Record<number, { label: string; pieces: [number, number]; mode: 'mate1' | 'tactic' }> = {
  1: { label: 'Mate in 1 · 3–4 pieces', pieces: [3, 4], mode: 'mate1' },
  2: { label: 'Mate in 1 · 5–7 pieces', pieces: [5, 7], mode: 'mate1' },
  3: { label: 'Tactics · 5–7 pieces', pieces: [5, 7], mode: 'tactic' },
  4: { label: 'Tactics · 8–10 pieces', pieces: [8, 10], mode: 'tactic' },
  5: { label: 'Tactics · 11–14 pieces', pieces: [11, 14], mode: 'tactic' },
};

export const GAME_LEVELS: Record<number, { label: string; plies: [number, number] }> = {
  1: { label: 'Short games · 8–16 half-moves', plies: [8, 16] },
  2: { label: 'Medium games · 17–30 half-moves', plies: [17, 30] },
  3: { label: 'Long games · 31–50 half-moves', plies: [31, 50] },
};

export const THEME_HINTS: Record<string, string> = {
  mate1: 'There is a checkmate in one move.',
  mate2: 'There is a forced checkmate in two moves.',
  'back-rank': 'Look at the back rank.',
  fork: 'Look for a fork: one piece attacking two targets.',
  pin: 'Look for a pin.',
  skewer: 'Look for a skewer.',
  discovered: 'Look for a discovered attack.',
  promotion: 'A pawn wants to promote.',
  hanging: 'Something is undefended.',
  capture: 'Look at the captures.',
  check: 'Start with a check.',
  quiet: 'The winning move is a quiet move, not a capture or a check.',
};

export const THEME_NAMES: Record<string, string> = {
  mate1: 'Mate in 1',
  mate2: 'Mate in 2',
  'back-rank': 'Back-rank mate',
  fork: 'Forks',
  pin: 'Pins',
  skewer: 'Skewers',
  discovered: 'Discovered attacks',
  promotion: 'Promotion',
  hanging: 'Hanging pieces',
  capture: 'Winning captures',
  check: 'Checks',
  quiet: 'Quiet moves',
};

// ---------- attack helpers ----------

/** Squares attacked by the piece on `sq` (ignores pins). */
export function attacksFrom(pos: Position, sq: number): number[] {
  const p = pos.board[sq];
  if (!p) return [];
  const t = pieceType(p);
  const c = pieceColor(p);
  const out: number[] = [];
  if (t === PAWN) {
    const d = c === WHITE ? 16 : -16;
    for (const s of [sq + d - 1, sq + d + 1]) if (onBoard(s)) out.push(s);
    return out;
  }
  if (t === KNIGHT || t === KING) {
    for (const o of t === KNIGHT ? KNIGHT_OFFSETS : KING_OFFSETS) if (onBoard(sq + o)) out.push(sq + o);
    return out;
  }
  const offs = t === BISHOP ? BISHOP_OFFSETS : t === ROOK ? ROOK_OFFSETS : KING_OFFSETS;
  for (const o of offs) {
    let s = sq + o;
    while (onBoard(s)) {
      out.push(s);
      if (pos.board[s]) break;
      s += o;
    }
  }
  return out;
}

function valueOf(p: number): number {
  return pieceType(p) === KING ? 10000 : PIECE_VALUES[pieceType(p)];
}

/** Detect tactical themes of `m` (made by side to move in `pos`). */
export function detectThemes(pos: Position, m: Move): string[] {
  const themes: string[] = [];
  const us = pos.turn;
  const them = (us ^ 1) as Color;
  const before = new Map<number, number[]>();
  for (const { sq } of pos.pieces(us)) before.set(sq, attacksFrom(pos, sq));
  const hangingCapture = m.captured && pos.attackersOf(m.to, them).length === 0;
  pos.makeMove(m);
  const givesCheck = pos.inCheck();
  const moverVal = valueOf(pos.board[m.to]);
  // Fork: moved piece attacks 2+ worthwhile targets.
  const targets = attacksFrom(pos, m.to).filter((s) => {
    const q = pos.board[s];
    if (!q || pieceColor(q) !== them) return false;
    if (pieceType(q) === KING) return true;
    return valueOf(q) > moverVal || pos.attackersOf(s, them).length === 0;
  });
  if (targets.length >= 2) themes.push('fork');
  // Pin / skewer along lines from the moved slider.
  const mt = pieceType(pos.board[m.to]);
  if (mt === BISHOP || mt === ROOK || mt === QUEEN) {
    const offs = mt === BISHOP ? BISHOP_OFFSETS : mt === ROOK ? ROOK_OFFSETS : KING_OFFSETS;
    for (const o of offs) {
      let s = m.to + o;
      let first = -1;
      while (onBoard(s)) {
        const q = pos.board[s];
        if (q) {
          if (first < 0) {
            if (pieceColor(q) !== them) break;
            first = s;
          } else {
            if (pieceColor(q) === them) {
              const a = valueOf(pos.board[first]);
              const b = valueOf(q);
              if (b > a && a < moverVal + 1000 && pieceType(pos.board[first]) !== KING) themes.push('pin');
              else if (a > b && b >= 300) themes.push('skewer');
            }
            break;
          }
        }
        s += o;
      }
    }
  }
  // Discovered attack: another of our pieces newly attacks the king or a valuable piece.
  for (const { sq } of pos.pieces(us)) {
    if (sq === m.to) continue;
    const now = attacksFrom(pos, sq);
    const was = before.get(sq) ?? [];
    for (const s of now) {
      const q = pos.board[s];
      if (!q || pieceColor(q) !== them || was.includes(s)) continue;
      if (pieceType(q) === KING || valueOf(q) >= 500) {
        themes.push('discovered');
        break;
      }
    }
  }
  pos.unmakeMove();
  if (m.promo) themes.push('promotion');
  if (hangingCapture) themes.push('hanging');
  else if (m.captured) themes.push('capture');
  if (givesCheck) themes.push('check');
  if (!m.captured && !givesCheck && !m.promo) themes.push('quiet');
  return [...new Set(themes)];
}

// ---------- verification ----------

export type Verdict = { ok: false } | { ok: true; solution: string[]; themes: string[]; mate?: number };

export function verifyMateInOne(pos: Position): Verdict {
  const mates = mateInOneMoves(pos);
  if (mates.length < 1 || mates.length > 2) return { ok: false };
  const m = mates[0];
  const themes = ['mate1'];
  pos.makeMove(m);
  const k = pos.kings[pos.turn];
  const mover = pieceType(pos.board[m.to]);
  if ((rankOf(k) === 0 || rankOf(k) === 7) && (mover === ROOK || mover === QUEEN) && rankOf(m.to) === rankOf(k)) themes.push('back-rank');
  pos.unmakeMove();
  return { ok: true, solution: [moveToUci(m)], themes, mate: 1 };
}

/** First moves that force mate in 2 (excluding immediate mates). */
export function mateInTwoFirstMoves(pos: Position, limit = 3): Move[] {
  const out: Move[] = [];
  for (const m of pos.legalMoves()) {
    pos.makeMove(m);
    const replies = pos.legalMoves();
    let forced = replies.length > 0;
    for (const r of replies) {
      pos.makeMove(r);
      const ok = mateInOneMoves(pos).length > 0;
      pos.unmakeMove();
      if (!ok) {
        forced = false;
        break;
      }
    }
    pos.unmakeMove();
    if (forced) {
      out.push(m);
      if (out.length >= limit) break;
    }
  }
  return out;
}

export function verifyMateInTwo(pos: Position): Verdict {
  if (mateInOneMoves(pos).length) return { ok: false };
  const firsts = mateInTwoFirstMoves(pos, 3);
  if (firsts.length !== 1) return { ok: false };
  const m = firsts[0];
  // Reference line: best defence, then a mate.
  pos.makeMove(m);
  const s = new Searcher(200_000).search(pos, 2);
  const reply = s.move;
  let line = [moveToUci(m)];
  if (reply) {
    pos.makeMove(reply);
    const mate = mateInOneMoves(pos)[0];
    if (mate) line = [moveToUci(m), moveToUci(reply), moveToUci(mate)];
    pos.unmakeMove();
  }
  pos.unmakeMove();
  return { ok: true, solution: line, themes: ['mate2', ...detectThemes(pos, m).filter((t) => t === 'check' || t === 'quiet' || t === 'discovered')], mate: 2 };
}

/** A unique move that wins material (>= ~2.5 pawns) and is clearly better than every alternative. */
export function verifyTactic(pos: Position, depth = 4, maxNodes = 1_500_000): Verdict {
  if (pos.inCheck()) return { ok: false };
  const legal = pos.legalMoves();
  if (legal.length < 3) return { ok: false };
  const searcher = new Searcher(maxNodes);
  const best = searcher.search(pos, depth);
  if (searcher.aborted || !best.move) return { ok: false };
  if (isMateScore(best.score)) return { ok: false }; // mates handled by the mate verifiers
  const baseline = materialBalance(pos);
  if (best.score < 200 || best.score - baseline < 250) return { ok: false };
  if (baseline > 300) return { ok: false }; // already winning big: not a puzzle
  // Material really changes hands along the line.
  const p2 = pos.clone();
  for (const mv of best.pv.slice(0, 4)) p2.makeMove(mv);
  const pvLen = Math.min(4, best.pv.length);
  const after = pvLen % 2 === 0 ? materialBalance(p2) : -materialBalance(p2);
  if (after - baseline < 180) return { ok: false };
  const s2 = new Searcher(maxNodes);
  if (s2.anyOtherAtLeast(pos, depth, best.move, best.score - 150) || s2.aborted) return { ok: false };
  const themes = detectThemes(pos, best.move);
  return { ok: true, solution: best.pv.slice(0, 3).map(moveToUci), themes };
}

// ---------- random positions ----------

const POOL = [PAWN, PAWN, PAWN, PAWN, KNIGHT, KNIGHT, BISHOP, BISHOP, ROOK, ROOK, QUEEN];

function randomSet(n: number, rng: Rng): number[] {
  const out: number[] = [];
  let queens = 0;
  while (out.length < n) {
    const t = pick(POOL, rng);
    if (t === QUEEN && queens >= 1) continue;
    if (t === QUEEN) queens++;
    out.push(t);
  }
  return out;
}

function placeRandom(pieces: { type: number; color: Color }[], turn: Color, rng: Rng): Position | null {
  const pos = new Position();
  const free = shuffle(ALL_SQUARES.slice(), rng);
  for (const pc of pieces) {
    const idx = free.findIndex((s) => {
      if (pc.type === PAWN) return rankOf(s) >= 1 && rankOf(s) <= 6;
      if (pc.type === KING) {
        const other = pos.kings[pc.color ^ 1];
        if (other >= 0 && Math.abs(fileOf(other) - fileOf(s)) <= 1 && Math.abs(rankOf(other) - rankOf(s)) <= 1) return false;
      }
      return true;
    });
    if (idx < 0) return null;
    const sq = free.splice(idx, 1)[0];
    pos.board[sq] = makePiece(pc.type, pc.color);
    if (pc.type === KING) pos.kings[pc.color] = sq;
  }
  pos.turn = turn;
  pos.castling = 0;
  pos.ep = -1;
  pos.halfmove = 0;
  pos.fullmove = 30;
  // Re-load through FEN to normalise internal state.
  const p = Position.fromFEN(pos.toFEN());
  if (p.inCheck((turn ^ 1) as Color)) return null;
  return p;
}

/** Try to generate one position puzzle at a level. Returns null if this attempt failed (call again). */
export function tryPositionPuzzle(level: number, rng: Rng): Puzzle | null {
  const cfg = POSITION_LEVELS[level];
  const total = randInt(cfg.pieces[0], cfg.pieces[1], rng);
  const turn: Color = rng() < 0.75 ? WHITE : BLACK;
  const them = (turn ^ 1) as Color;
  const others = total - 2;
  let attacker: number[];
  let defender: number[];
  if (cfg.mode === 'mate1') {
    const na = Math.max(1, Math.ceil(others * 0.6));
    attacker = randomSet(na, rng);
    if (level === 1) attacker = [pick([QUEEN, ROOK, ROOK, QUEEN], rng), ...(others > 1 ? [pick([PAWN, ROOK, BISHOP, KNIGHT], rng)] : [])];
    defender = randomSet(others - attacker.length, rng).map((t) => (t === QUEEN ? PAWN : t));
  } else {
    const na = Math.ceil(others / 2);
    attacker = randomSet(na, rng);
    defender = randomSet(others - na, rng);
  }
  const pieces = [
    { type: KING, color: turn },
    { type: KING, color: them },
    ...attacker.map((t) => ({ type: t, color: turn })),
    ...defender.map((t) => ({ type: t, color: them })),
  ];
  const pos = placeRandom(pieces, turn, rng);
  if (!pos || pos.inCheck() || !pos.hasLegalMove()) return null;
  let v: Verdict;
  if (cfg.mode === 'mate1') v = verifyMateInOne(pos);
  else {
    v = rng() < 0.3 ? verifyMateInTwo(pos) : { ok: false };
    if (!v.ok) v = verifyTactic(pos, total > 10 ? 3 : 4);
    // Occasionally accept a mate in one at tactic levels too, for variety.
    if (!v.ok && rng() < 0.35) v = verifyMateInOne(pos);
  }
  if (!v.ok) return null;
  const fen = pos.toFEN();
  return { id: 'p' + hash(fen), kind: 'position', fen, solution: v.solution, themes: v.themes, level, mate: v.mate };
}

/** Play a bot game and stop at the first position where the side to move has a clear tactic. */
export function tryGamePuzzle(level: number, rng: Rng): Puzzle | null {
  const cfg = GAME_LEVELS[level];
  const g = new Game();
  const lv = [botLevel('b600'), botLevel('b800'), botLevel('b1000')];
  const white = pick(lv, rng);
  const black = pick(lv, rng);
  while (g.ply < cfg.plies[1] && !g.result) {
    const m = chooseBotMove(g.pos, g.turn === WHITE ? white : black, g.ply, rng);
    g.play(m);
    if (g.result) return null;
    if (g.ply >= cfg.plies[0]) {
      const pos = g.pos.clone();
      let v = verifyMateInOne(pos);
      if (!v.ok) v = verifyTactic(pos, 3, 800_000);
      if (v.ok) {
        const fen = pos.toFEN();
        return { id: 'g' + hash(g.sans().join(' ')), kind: 'game', fen, moves: g.sans(), solution: v.solution, themes: v.themes, level, mate: v.mate };
      }
    }
  }
  return null;
}

export function hash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

// ---------- checking user answers ----------

export interface AnswerCheck {
  correct: boolean;
  /** For mate-in-2: the opponent's reply to play before the next user move. */
  reply?: Move;
  done: boolean;
}

/**
 * Judge a user move at step `step` of a puzzle (pos = current puzzle position).
 * Material puzzles: the solution move, or anything the engine rates just as winning.
 */
export function judgePuzzleMove(puzzle: Puzzle, pos: Position, move: Move, step: number): AnswerCheck {
  // Any mate is always right.
  pos.makeMove(move);
  const mates = pos.isCheckmate();
  pos.unmakeMove();
  if (mates) return { correct: true, done: true };
  if (puzzle.mate === 1) return { correct: false, done: false };
  if (puzzle.mate === 2) {
    if (step > 0) return { correct: false, done: false };
    const firsts = mateInTwoFirstMoves(pos, 10);
    if (!firsts.some((f) => sameMove(f, move))) return { correct: false, done: false };
    pos.makeMove(move);
    const reply = new Searcher(200_000).search(pos, 2).move ?? undefined;
    pos.unmakeMove();
    return { correct: true, reply, done: false };
  }
  const sol = pos.moveFromText(puzzle.solution[0]);
  if (sol && sameMove(sol, move)) return { correct: true, done: true };
  // Equivalent alternative?
  const s = new Searcher(400_000);
  const best = s.search(pos.clone(), 3).score;
  const mine = new Searcher(400_000).scoreMove(pos.clone(), move, 3);
  if (mine >= best - 40 && mine - materialBalance(pos) >= 200) return { correct: true, done: true };
  return { correct: false, done: false };
}
