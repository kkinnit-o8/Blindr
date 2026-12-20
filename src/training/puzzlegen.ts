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

/** Is `mid` strictly between `a` and `b` on a shared rank, file or diagonal? */
export function isBetween(a: number, b: number, mid: number): boolean {
  for (const o of KING_OFFSETS) {
    let s = a + o;
    let seen = false;
    while (onBoard(s)) {
      if (s === b) return seen;
      if (s === mid) seen = true;
      s += o;
    }
  }
  return false;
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
    if (pieceType(q) === PAWN) return false; // two loose pawns are not what anyone calls a fork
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
              const front = pieceType(pos.board[first]);
              const backLoose = pieceType(q) === KING || b > moverVal || pos.attackersOf(s, them).length === 0;
              // Pin: a piece (not a pawn) shields something more valuable behind it.
              if (b > a && front !== KING && front !== PAWN && backLoose) themes.push('pin');
              // Skewer: the valuable piece is in front and has to step off the line.
              else if (a > b && b >= 300 && (front === KING || a > moverVal)) themes.push('skewer');
            }
            break;
          }
        }
        s += o;
      }
    }
  }
  // Discovered attack: the move opens the line of one of our sliders, which now hits the
  // king, a more valuable piece or a loose piece. (Castling and en passant do not count.)
  for (const { sq, piece } of pos.pieces(us)) {
    const was = before.get(sq);
    const st = pieceType(piece);
    if (sq === m.to || !was || (st !== BISHOP && st !== ROOK && st !== QUEEN)) continue;
    let found = false;
    for (const s of attacksFrom(pos, sq)) {
      const q = pos.board[s];
      if (!q || pieceColor(q) !== them || was.includes(s) || !isBetween(sq, s, m.from)) continue;
      if (pieceType(q) === KING || valueOf(q) > valueOf(piece) || (pieceType(q) !== PAWN && pos.attackersOf(s, them).length === 0)) {
        found = true;
        break;
      }
    }
    if (found) {
      themes.push('discovered');
      break;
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

function verifyMateInOneThemes(pos: Position, m: Move): string[] {
  const themes = ['mate1'];
  pos.makeMove(m);
  const k = pos.kings[pos.turn];
  const mover = pieceType(pos.board[m.to]);
  if ((rankOf(k) === 0 || rankOf(k) === 7) && (mover === ROOK || mover === QUEEN) && rankOf(m.to) === rankOf(k)) themes.push('back-rank');
  pos.unmakeMove();
  return themes;
}

export function verifyMateInOne(pos: Position): Verdict {
  const mates = mateInOneMoves(pos);
  if (mates.length < 1 || mates.length > 2) return { ok: false };
  const m = mates[0];
  return { ok: true, solution: [moveToUci(m)], themes: verifyMateInOneThemes(pos, m), mate: 1 };
}

/** Does `m` leave the opponent with at least one reply, every one of which allows mate in one? */
export function forcesMateInTwo(pos: Position, m: Move): boolean {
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
  return forced;
}

/** First moves that force mate in 2 (excluding immediate mates). */
export function mateInTwoFirstMoves(pos: Position, limit = 3): Move[] {
  const out: Move[] = [];
  for (const m of pos.legalMoves()) {
    if (forcesMateInTwo(pos, m)) {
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

interface Placed {
  type: number;
  color: Color;
  /** fixed square (themed seeds); random when absent */
  sq?: number;
}

function placeRandom(pieces: Placed[], turn: Color, rng: Rng): Position | null {
  const pos = new Position();
  const free = shuffle(ALL_SQUARES.slice(), rng);
  for (const pc of pieces) {
    if (pc.sq === undefined) continue;
    const i = free.indexOf(pc.sq);
    if (i < 0 || (pc.type === PAWN && (rankOf(pc.sq) < 1 || rankOf(pc.sq) > 6))) return null;
    free.splice(i, 1);
    pos.board[pc.sq] = makePiece(pc.type, pc.color);
    if (pc.type === KING) pos.kings[pc.color] = pc.sq;
  }
  for (const pc of pieces) {
    if (pc.sq !== undefined) continue;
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

export interface GenOptions {
  /** Node cap per search. Lower it on the device to keep a single try short (a few dozen ms). */
  maxNodes?: number;
  /** Only return a puzzle that carries this theme. */
  theme?: string;
  /** Game puzzles: let only the one-ply bots play, whose moves take a few ms (the ~1000 bot can take 150 ms a move). */
  fastBots?: boolean;
}

const MATE_THEMES = new Set(['mate1', 'mate2', 'back-rank']);

/** Themes the on-device generator can aim for directly. */
export function canGenerateTheme(source: 'position' | 'game', theme: string): boolean {
  if (!(theme in THEME_NAMES)) return false;
  return source === 'position' || !['mate2', 'promotion', 'quiet'].includes(theme);
}

/**
 * Pre-placed pieces that make a geometric theme likely (the result is still verified by search):
 * a battery to unmask, or two enemy pieces on one line to pin or skewer.
 */
function themeSeed(theme: string, turn: Color, rng: Rng): Placed[] | null {
  const them = (turn ^ 1) as Color;
  const diag = rng() < 0.5;
  const o = pick(diag ? BISHOP_OFFSETS : ROOK_OFFSETS, rng);
  const start = pick(ALL_SQUARES, rng);
  const line: number[] = [];
  for (let s = start; onBoard(s); s += o) line.push(s);
  if (line.length < 4) return null;
  const slider = rng() < 0.2 ? QUEEN : diag ? BISHOP : ROOK;
  const i1 = randInt(1, line.length - 2, rng);
  const i2 = randInt(i1 + 1, line.length - 1, rng);
  if (theme === 'discovered') {
    // our slider, our own piece in the way (one that leaves the line when it moves), their piece behind
    const blocker = pick(diag ? [KNIGHT, ROOK, PAWN] : [KNIGHT, BISHOP], rng);
    const target = pick([KING, QUEEN, ROOK, QUEEN], rng);
    return [
      { type: slider, color: turn, sq: line[0] },
      { type: blocker, color: turn, sq: line[i1] },
      { type: target, color: them, sq: line[i2] },
    ];
  }
  if (theme === 'pin') {
    return [
      { type: pick([KNIGHT, BISHOP, ROOK].filter((t) => t !== (diag ? BISHOP : ROOK)), rng), color: them, sq: line[i1] },
      { type: pick([KING, KING, QUEEN], rng), color: them, sq: line[i2] },
      { type: slider === QUEEN ? (diag ? BISHOP : ROOK) : slider, color: turn },
    ];
  }
  if (theme === 'skewer') {
    return [
      { type: pick([KING, KING, QUEEN], rng), color: them, sq: line[i1] },
      { type: pick([ROOK, KNIGHT, BISHOP, ROOK], rng), color: them, sq: line[i2] },
      { type: slider === QUEEN ? (diag ? BISHOP : ROOK) : slider, color: turn },
    ];
  }
  return null;
}

/** Try to generate one position puzzle at a level. Returns null if this attempt failed (call again). */
export function tryPositionPuzzle(level: number, rng: Rng, opts: GenOptions = {}): Puzzle | null {
  const theme = opts.theme;
  const maxNodes = opts.maxNodes ?? 1_500_000;
  // Tactical themes do not exist at the mate-in-one levels, and vice versa: the theme wins.
  if (theme && !MATE_THEMES.has(theme) && POSITION_LEVELS[level]?.mode === 'mate1') level = 3;
  const cfg = POSITION_LEVELS[level];
  if (!cfg) return null;
  const mode: 'mate1' | 'mate2' | 'tactic' = theme === 'mate1' || theme === 'back-rank' ? 'mate1' : theme === 'mate2' ? 'mate2' : cfg.mode;
  const total = randInt(cfg.pieces[0], cfg.pieces[1], rng);
  const turn: Color = rng() < 0.75 ? WHITE : BLACK;
  const them = (turn ^ 1) as Color;
  const seed = theme ? (themeSeed(theme, turn, rng) ?? []) : [];
  const seedKings = seed.filter((p) => p.type === KING);
  const mine = seed.filter((p) => p.color === turn && p.type !== KING).length;
  const theirs = seed.filter((p) => p.color === them && p.type !== KING).length;
  const others = Math.max(0, total - 2 - mine - theirs);
  let attacker: number[];
  let defender: number[];
  if (mode === 'mate1') {
    const na = Math.max(1, Math.ceil(others * 0.6));
    attacker = randomSet(na, rng);
    if (level === 1) attacker = [pick([QUEEN, ROOK, ROOK, QUEEN], rng), ...(others > 1 ? [pick([PAWN, ROOK, BISHOP, KNIGHT], rng)] : [])];
    defender = randomSet(Math.max(0, others - attacker.length), rng).map((t) => (t === QUEEN ? PAWN : t));
  } else {
    // keep the two sides roughly balanced, counting the seeded pieces
    const na = Math.max(0, Math.min(others, Math.ceil((others + theirs - mine) / 2)));
    attacker = randomSet(na, rng);
    defender = randomSet(others - na, rng);
  }
  const pieces: Placed[] = [
    ...seed,
    ...([turn, them] as Color[]).filter((c) => !seedKings.some((k) => k.color === c)).map((c) => ({ type: KING, color: c })),
    ...attacker.map((t) => ({ type: t, color: turn })),
    ...defender.map((t) => ({ type: t, color: them })),
  ];
  const pos = placeRandom(pieces, turn, rng);
  if (!pos || pos.inCheck() || !pos.hasLegalMove()) return null;
  let v: Verdict;
  if (mode === 'mate1') v = verifyMateInOne(pos);
  else if (mode === 'mate2') v = verifyMateInTwo(pos);
  else {
    v = !theme && rng() < 0.3 ? verifyMateInTwo(pos) : { ok: false };
    if (!v.ok) v = verifyTactic(pos, total > 10 ? 3 : 4, maxNodes);
    // Occasionally accept a mate in one at tactic levels too, for variety.
    if (!v.ok && !theme && rng() < 0.35) v = verifyMateInOne(pos);
  }
  if (!v.ok || (theme && !v.themes.includes(theme))) return null;
  const fen = pos.toFEN();
  return { id: 'p' + hash(fen), kind: 'position', fen, solution: v.solution, themes: v.themes, level, ...(v.mate ? { mate: v.mate } : {}) };
}

/**
 * Play a bot game and stop at the first position where the side to move has a clear tactic.
 * A generator, so the caller can spread the work over many short slices: it yields after every
 * move of the game and returns the puzzle (or null when this game produced none).
 */
export function* gamePuzzleSteps(level: number, rng: Rng, opts: GenOptions = {}): Generator<void, Puzzle | null, void> {
  const cfg = GAME_LEVELS[level];
  if (!cfg) return null;
  const g = new Game();
  const lv = opts.fastBots ? [botLevel('b600'), botLevel('b600'), botLevel('b400')] : [botLevel('b600'), botLevel('b800'), botLevel('b1000')];
  const white = pick(lv, rng);
  const black = pick(lv, rng);
  while (g.ply < cfg.plies[1] && !g.result) {
    const m = chooseBotMove(g.pos, g.turn === WHITE ? white : black, g.ply, rng);
    g.play(m);
    if (g.result) return null;
    if (g.ply >= cfg.plies[0]) {
      const pos = g.pos.clone();
      let v = verifyMateInOne(pos);
      if (!v.ok) v = verifyTactic(pos, 3, Math.min(opts.maxNodes ?? 800_000, 800_000));
      if (v.ok && (!opts.theme || v.themes.includes(opts.theme))) {
        const fen = pos.toFEN();
        return { id: 'g' + hash(g.sans().join(' ')), kind: 'game', fen, moves: g.sans(), solution: v.solution, themes: v.themes, level, ...(v.mate ? { mate: v.mate } : {}) };
      }
    }
    yield;
  }
  return null;
}

export function tryGamePuzzle(level: number, rng: Rng, opts: GenOptions = {}): Puzzle | null {
  const it = gamePuzzleSteps(level, rng, opts);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
  }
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
 * - Any move that checkmates on the spot is right, whatever the puzzle asked for.
 * - Mate in two: every first move that forces mate next move is right (not just the stored one);
 *   the second move has to be the mate.
 * - Material puzzles: the solution move, or anything the engine rates just as winning.
 */
export function judgePuzzleMove(puzzle: Puzzle, pos: Position, move: Move, step: number): AnswerCheck {
  pos.makeMove(move);
  const mates = pos.isCheckmate();
  pos.unmakeMove();
  if (mates) return { correct: true, done: true };
  if (puzzle.mate === 1) return { correct: false, done: false };
  if (puzzle.mate === 2) {
    if (step > 0 || !forcesMateInTwo(pos, move)) return { correct: false, done: false };
    pos.makeMove(move);
    // Follow the reference line when the user chose it, otherwise let the engine defend.
    const sol = pos.moveFromText(puzzle.solution[1] ?? '');
    const viaSolution = moveToUci(move) === puzzle.solution[0] ? sol : null;
    const reply = viaSolution ?? new Searcher(200_000).search(pos, 2).move ?? pos.legalMoves()[0];
    pos.unmakeMove();
    return { correct: true, reply, done: false };
  }
  if (step > 0) return { correct: false, done: false };
  const sol = pos.moveFromText(puzzle.solution[0]);
  if (sol && sameMove(sol, move)) return { correct: true, done: true };
  // Equivalent alternative (another route to the same win, e.g. a different promotion or capture order)?
  const best = new Searcher(400_000).search(pos.clone(), 3).score;
  const mine = new Searcher(400_000).scoreMove(pos.clone(), move, 3);
  if (mine >= best - 40 && mine - materialBalance(pos) >= 200) return { correct: true, done: true };
  return { correct: false, done: false };
}

/**
 * Looser judge for positions without a single verified answer (the user's own game mistakes):
 * `bestUci` is right, so is any mate, and so is anything a quick search scores within
 * `margin` centipawns of the best move. `bannedUci` (the move originally played) is never right.
 */
export function judgeNearBest(pos: Position, move: Move, bestUci: string, bannedUci?: string, margin = 60): boolean {
  const uci = moveToUci(move);
  if (bannedUci && uci === bannedUci) return false;
  pos.makeMove(move);
  const mates = pos.isCheckmate();
  pos.unmakeMove();
  if (mates || uci === bestUci) return true;
  const depth = 3;
  const best = new Searcher(300_000).search(pos.clone(), depth).score;
  const mine = new Searcher(300_000).scoreMove(pos.clone(), move, depth);
  if (isMateScore(best) && best > 0) return isMateScore(mine) && mine > 0;
  return mine >= best - margin;
}

// ---------- validation ----------

/** Everything wrong with a puzzle (empty = sound). Used by the tests and the bank generator. */
export function validatePuzzle(p: Puzzle): string[] {
  const errs: string[] = [];
  let pos: Position;
  try {
    pos = Position.fromFEN(p.fen);
  } catch {
    return ['bad FEN'];
  }
  if (pos.kings[WHITE] < 0 || pos.kings[BLACK] < 0) return ['missing king'];
  if (pos.inCheck((pos.turn ^ 1) as Color)) errs.push('side not to move is in check');
  if (!p.solution.length) return [...errs, 'no solution'];
  const line = pos.clone();
  const moves: Move[] = [];
  for (const u of p.solution) {
    const m = line.moveFromText(u);
    if (!m) return [...errs, `illegal solution move ${u}`];
    moves.push(m);
    line.makeMove(m);
  }
  const m1 = mateInOneMoves(pos);
  if (p.mate === 1) {
    if (!m1.some((m) => sameMove(m, moves[0]))) errs.push('solution is not mate in one');
    if (!p.themes.includes('mate1')) errs.push('mate in one without the mate1 theme');
  } else if (m1.length) errs.push('has an unannounced mate in one');
  if (p.mate === 2) {
    if (!forcesMateInTwo(pos, moves[0])) errs.push('solution does not force mate in two');
    if (moves.length !== 3 || !line.isCheckmate()) errs.push('mate-in-two line does not end in mate');
    if (!p.themes.includes('mate2')) errs.push('mate in two without the mate2 theme');
  }
  if (!p.mate && (p.themes.includes('mate1') || p.themes.includes('mate2'))) errs.push('mate theme on a non-mate puzzle');
  if (!p.themes.length || p.themes.some((t) => !(t in THEME_NAMES))) errs.push('unknown or missing theme');
  if (p.kind === 'game') {
    try {
      const g = Game.fromSans(p.moves ?? []);
      if (g.pos.toFEN() !== p.fen) errs.push('moves do not lead to the FEN');
      if (g.result) errs.push('game is already over');
    } catch {
      errs.push('illegal move in the game score');
    }
  } else if (p.moves) errs.push('position puzzle with a move list');
  return errs;
}

/** Themes as the current detector sees them (mate puzzles keep their mate themes). */
export function retag(p: Puzzle): string[] {
  const pos = Position.fromFEN(p.fen);
  if (p.mate === 1) return verifyMateInOneThemes(pos, pos.moveFromText(p.solution[0])!);
  const m = pos.moveFromText(p.solution[0])!;
  const t = detectThemes(pos, m);
  return p.mate === 2 ? ['mate2', ...t.filter((x) => x === 'check' || x === 'quiet' || x === 'discovered')] : t;
}
