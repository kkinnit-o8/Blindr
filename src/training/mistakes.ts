// Mistake trainer: the user's own game blunders and mistakes, replayed as puzzles.
import { Position, moveToUci } from '../chess/board.ts';
import type { Color } from '../chess/board.ts';
import { Game } from '../chess/game.ts';
import type { PlayedMove } from '../chess/game.ts';
import { data, save } from '../store.ts';
import { judgeNearBest } from './puzzlegen.ts';

export interface MistakeItem {
  /** `${gameId}:${boardIndex}:${ply}` - the key used in `data.mistakesDone` */
  key: string;
  gameId: string;
  /** timestamp of the game */
  t: number;
  /** board number in the simul, starting at 1 */
  board: number;
  /** number of boards in that game */
  boards: number;
  /** half-moves played before the mistake */
  ply: number;
  userColor: Color;
  /** position before the mistake */
  fen: string;
  /** the game up to the mistake (SAN) */
  moves: string[];
  /** what the user played (SAN / UCI) */
  played: string;
  playedUci: string;
  /** the engine's move (SAN / UCI) */
  best: string;
  bestUci: string;
  kind: 'blunder' | 'mistake';
  /** centipawns lost */
  loss: number;
  /** analysis tags such as 'hung-piece' or 'missed-mate' */
  tags: string[];
  note: string;
}

/** Game mistakes not yet fixed in the trainer, newest game first (within a game: in move order). */
export function listMistakes(): MistakeItem[] {
  const out: MistakeItem[] = [];
  const games = data.games.slice().sort((a, b) => b.t - a.t);
  for (const g of games) {
    g.boards.forEach((rec, bi) => {
      const todo = rec.analysis
        .filter((a) => (a.kind === 'blunder' || a.kind === 'mistake') && a.bestSan && a.bestSan !== a.san)
        .filter((a) => !data.mistakesDone[`${g.id}:${bi}:${a.ply}`])
        .sort((a, b) => a.ply - b.ply);
      if (!todo.length) return;
      // One replay per board; a record that does not replay (damaged data) is skipped.
      try {
        const game = new Game();
        let i = 0;
        for (const a of todo) {
          if (a.ply < 0 || a.ply >= rec.sans.length || rec.sans[a.ply] !== a.san) continue;
          for (; i < a.ply; i++) {
            const m = game.pos.moveFromText(rec.sans[i]);
            if (!m) throw new Error('illegal');
            game.play(m);
          }
          const pos = game.pos;
          if (pos.turn !== rec.userColor) continue;
          const played = pos.moveFromText(a.san);
          const best = pos.moveFromText(a.bestSan);
          if (!played || !best) continue;
          out.push({
            key: `${g.id}:${bi}:${a.ply}`,
            gameId: g.id,
            t: g.t,
            board: bi + 1,
            boards: g.boards.length,
            ply: a.ply,
            userColor: rec.userColor,
            fen: pos.toFEN(),
            moves: rec.sans.slice(0, a.ply),
            played: a.san,
            playedUci: moveToUci(played),
            best: a.bestSan,
            bestUci: moveToUci(best),
            kind: a.kind as 'blunder' | 'mistake',
            loss: a.loss,
            tags: a.tags ?? [],
            note: a.note,
          });
        }
      } catch {
        /* skip this board */
      }
    });
  }
  return out;
}

export function mistakeCount(): number {
  return listMistakes().length;
}

/** The moves of the game up to the mistake, for reading aloud. */
export function mistakeHistory(item: MistakeItem): PlayedMove[] {
  return Game.fromSans(item.moves).history;
}

/**
 * Is `uci` (a legal move in the mistake position) a good answer? The stored best move is, any
 * mate is, and so is whatever a quick search scores within ~60 centipawns of the best move.
 * The move originally played never is.
 */
export function judgeMistakeMove(item: MistakeItem, uci: string): boolean {
  const pos = Position.fromFEN(item.fen);
  const move = pos.moveFromText(uci);
  if (!move) return false;
  return judgeNearBest(pos, move, item.bestUci, item.playedUci, 60);
}

export function markMistakeDone(key: string, now: number = Date.now()): void {
  data.mistakesDone[key] = now;
  save();
}

/** "today", "yesterday", "Monday" (within a week) or "March 4" - short enough to listen to. */
export function spokenDate(t: number, now: number = Date.now()): string {
  const day = (x: number): number => {
    const d = new Date(x);
    return Math.round(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 86_400_000);
  };
  const diff = day(now) - day(t);
  const d = new Date(t);
  if (diff === 0) return 'today';
  if (diff === 1) return 'yesterday';
  if (diff > 1 && diff < 7) return ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getDay()];
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return `${months[d.getMonth()]} ${d.getDate()}${sameYear ? '' : `, ${d.getFullYear()}`}`;
}
