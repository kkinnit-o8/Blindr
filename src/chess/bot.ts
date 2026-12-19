// Human-like opponents at approximate club ratings. Weak levels behave like real
// beginners: they follow a few opening moves, often ignore the opponent's threats
// ("oblivious" moves that only look at their own gain), and sometimes play aimlessly.
import type { Move, Position } from './board.ts';
import { bookMoves } from './book.ts';
import { evaluate } from './eval.ts';
import { INF, Searcher, isMateScore } from './search.ts';
import { defaultRng, gaussian, pick } from '../util/rng.ts';
import type { Rng } from '../util/rng.ts';

export interface BotLevel {
  id: string;
  elo: number;
  label: string;
  bookPlies: number; // follow the book up to this ply
  bookProb: number; // chance to use a book move when available
  oblivious: number; // chance to pick a move by its own immediate gain only (ignores replies)
  depth: number; // search depth when thinking properly
  temperature: number; // softmax temperature in centipawns (randomness among decent moves)
  random: number; // chance of a completely aimless move
}

export const BOT_LEVELS: BotLevel[] = [
  { id: 'b400', elo: 400, label: '~400 (beginner)', bookPlies: 6, bookProb: 0.6, oblivious: 0.45, depth: 1, temperature: 90, random: 0.12 },
  { id: 'b600', elo: 600, label: '~600 (casual)', bookPlies: 8, bookProb: 0.85, oblivious: 0.3, depth: 1, temperature: 60, random: 0.06 },
  { id: 'b800', elo: 800, label: '~800', bookPlies: 10, bookProb: 0.8, oblivious: 0.18, depth: 2, temperature: 45, random: 0.03 },
  { id: 'b1000', elo: 1000, label: '~1000', bookPlies: 12, bookProb: 0.85, oblivious: 0.1, depth: 2, temperature: 30, random: 0.015 },
  { id: 'b1200', elo: 1200, label: '~1200', bookPlies: 14, bookProb: 0.9, oblivious: 0.05, depth: 3, temperature: 20, random: 0.005 },
  { id: 'b1400', elo: 1400, label: '~1400', bookPlies: 16, bookProb: 0.9, oblivious: 0.02, depth: 3, temperature: 12, random: 0 },
];

export function botLevel(id: string): BotLevel {
  return BOT_LEVELS.find((l) => l.id === id) ?? BOT_LEVELS[1];
}

const clampScore = (s: number): number => (isMateScore(s) ? Math.sign(s) * 5000 : Math.max(-4000, Math.min(4000, s)));

function softmaxPick(scored: { move: Move; score: number }[], temperature: number, rng: Rng): Move {
  const max = Math.max(...scored.map((s) => clampScore(s.score)));
  const weights = scored.map((s) => Math.exp((clampScore(s.score) - max) / Math.max(1, temperature)));
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rng() * total;
  for (let i = 0; i < scored.length; i++) {
    r -= weights[i];
    if (r <= 0) return scored[i].move;
  }
  return scored[0].move;
}

export function chooseBotMove(pos: Position, level: BotLevel, ply: number, rng: Rng = defaultRng): Move {
  const legal = pos.legalMoves();
  if (legal.length === 0) throw new Error('No legal moves');
  if (legal.length === 1) return legal[0];

  if (ply < level.bookPlies && rng() < level.bookProb) {
    const book = bookMoves(pos);
    if (book.length) {
      const m = pos.moveFromText(pick(book, rng));
      if (m) return m;
    }
  }

  const r = rng();
  if (r < level.random) {
    // Aimless, but not suicidal for the king: prefer non-king moves.
    const nonKing = legal.filter((m) => (m.piece & 7) !== 6);
    return pick(nonKing.length ? nonKing : legal, rng);
  }

  if (r < level.random + level.oblivious) {
    // Look only at the position right after our move (no opponent reply).
    const scored = legal.map((m) => {
      pos.makeMove(m);
      let s = -evaluate(pos);
      if (pos.isCheckmate()) s = INF / 2;
      pos.unmakeMove();
      return { move: m, score: s + gaussian(rng) * 25 };
    });
    scored.sort((a, b) => b.score - a.score);
    return softmaxPick(scored, level.temperature, rng);
  }

  const searcher = new Searcher(300_000);
  const scored = searcher.scoreAll(pos, level.depth).map((s) => ({ move: s.move, score: s.score + gaussian(rng) * level.temperature * 0.3 }));
  scored.sort((a, b) => b.score - a.score);
  return softmaxPick(scored, level.temperature, rng);
}

/** Should the bot accept a draw offer? (Bots accept when they are clearly worse.) */
export function botAcceptsDraw(pos: Position): boolean {
  const s = new Searcher(100_000).search(pos, 2).score;
  return s <= -150;
}

/** Bot's evaluation of its own position (for resign decisions), side to move = bot. */
export function botEval(pos: Position): number {
  return new Searcher(100_000).search(pos, 2).score;
}
