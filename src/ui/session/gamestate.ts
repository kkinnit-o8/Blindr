// Pure helpers for blindfold games and simuls: checkpoint / resume, spoken recaps,
// the debrief and stat events. No DOM and no speech in here, so it is unit-testable.
import { PAWN, WHITE, pieceType, sqName } from '../../chess/board.ts';
import type { Color, Move, Position } from '../../chess/board.ts';
import { Game } from '../../chess/game.ts';
import type { PlayedMove } from '../../chess/game.ts';
import type { MoveAnalysis } from '../../chess/analysis.ts';
import { botLevel } from '../../chess/bot.ts';
import { Searcher } from '../../chess/search.ts';
import { parseCommand } from '../../voice/parse.ts';
import { cap, colorName, moveListSentences, moveWords, pieceWord } from '../../voice/say.ts';
import { data, saveNow } from '../../store.ts';
import type { ActiveGame, AreaId, BoardRecord, GameRecord } from '../../store.ts';
import type { Launch } from '../../training/types.ts';

export type GameLaunch = Extract<Launch, { type: 'game' }>;

export function newBoardRecord(user: Color): BoardRecord {
  return { userColor: user, sans: [], result: 'unfinished', reason: '', analysis: [], illegal: [], assists: 0, peeks: 0, undos: 0, missedOpponentBlunders: 0, opponentBlunders: 0 };
}

// ---------- answers ----------

const norm = (t: string): string =>
  t
    .toLowerCase()
    .replace(/[^a-z0-9' ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * A plain confirmation and nothing else. Unlike `parseYesNo` this never treats a move
 * ("Knight f7 check", "no, bishop b5 check") as a yes.
 */
export function isPlainYes(text: string): boolean {
  if (parseCommand(text)?.cmd === 'yes') return true;
  return /^(yes|yeah|yep|yup|sure|ok|okay)?( ?(yes|do it|play it|play it anyway|go ahead|i am sure|i'm sure|im sure|confirm|anyway))?( please)?$/.test(norm(text)) && norm(text) !== '';
}

// ---------- checkpoint / resume ----------

export interface LiveBoard {
  rec: BoardRecord;
  done: boolean;
  losingStreak: number;
}

/** Index of the next unfinished board at or after `from` (wrapping); -1 when all are done. */
export function nextTurn(done: boolean[], from: number): number {
  const n = done.length;
  for (let k = 0; k < n; k++) {
    const i = (((from + k) % n) + n) % n;
    if (!done[i]) return i;
  }
  return -1;
}

/** Build the checkpoint that goes into `data.active`. `rec.sans` must be up to date. */
export function buildActive(launch: GameLaunch, stepId: string | undefined, started: number, elapsedMs: number, turn: number, boards: LiveBoard[], now = Date.now()): ActiveGame {
  const { resume: _resume, ...rest } = launch;
  const t = nextTurn(
    boards.map((b) => b.done),
    turn,
  );
  return {
    launch: { ...rest, boards: boards.length },
    ...(stepId ? { stepId } : {}),
    started,
    elapsedMs: Math.max(0, Math.round(elapsedMs)),
    turn: t < 0 ? 0 : t,
    boards: boards.map((b) => ({ rec: b.rec, done: b.done, losingStreak: b.losingStreak })),
    savedAt: now,
  };
}

export interface RestoredBoard {
  game: Game;
  user: Color;
  rec: BoardRecord;
  done: boolean;
  losingStreak: number;
}

/** Replay as many of the stored moves as are legal (a damaged checkpoint keeps its valid prefix). */
function replay(sans: string[]): Game {
  const g = new Game();
  for (const s of sans) {
    if (g.result) break;
    const m = g.pos.moveFromText(s);
    if (!m) break;
    g.play(m);
  }
  return g;
}

/** Rebuild the boards of a checkpointed game. Returns null when there is nothing worth resuming. */
export function restoreActive(a: ActiveGame | null | undefined): { boards: RestoredBoard[]; turn: number } | null {
  if (!a || !Array.isArray(a.boards) || !a.boards.length) return null;
  const boards: RestoredBoard[] = a.boards.map((ab) => {
    const game = replay(ab.rec.sans ?? []);
    const user: Color = ab.rec.userColor === 1 ? 1 : 0;
    const ply = game.ply;
    const rec: BoardRecord = {
      ...newBoardRecord(user),
      ...ab.rec,
      userColor: user,
      sans: game.sans(),
      analysis: (ab.rec.analysis ?? []).filter((x) => x.ply < ply),
      illegal: (ab.rec.illegal ?? []).filter((x) => x.ply <= ply),
    };
    let done = !!ab.done && rec.result !== 'unfinished';
    if (!done && game.result) {
      // The app was closed between the last move and the result announcement.
      rec.result = game.result.winner === null ? 'draw' : game.result.winner === user ? 'win' : 'loss';
      rec.reason = game.result.reason;
      done = true;
    }
    if (!done) {
      rec.result = 'unfinished';
      rec.reason = '';
    }
    return { game, user, rec, done, losingStreak: ab.losingStreak || 0 };
  });
  const turn = nextTurn(
    boards.map((b) => b.done),
    a.turn || 0,
  );
  if (turn < 0) return null;
  return { boards, turn };
}

export function agoWords(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.floor(h / 24);
  return `${d} day${d > 1 ? 's' : ''} ago`;
}

/** Card text for the "continue your game" entry on the home / practice screens. */
export function describeActive(a: ActiveGame, now = Date.now()): { title: string; detail: string } {
  const nb = a.boards.length;
  const label = botLevel(a.launch.level).label;
  const title = a.launch.typed ? `Plane mode${nb > 1 ? `, ${nb} boards` : ''} vs ${label}` : nb > 1 ? `${nb}-board simul vs ${label}` : `Blindfold game vs ${label}`;
  const t = Math.max(
    0,
    nextTurn(
      a.boards.map((b) => b.done),
      a.turn,
    ),
  );
  const b = a.boards[t];
  const parts = [`Move ${Math.floor(b.rec.sans.length / 2) + 1}`];
  if (nb > 1) {
    parts.push(`board ${t + 1} to play`);
    const finished = a.boards.filter((x) => x.done).length;
    if (finished) parts.push(`${finished} finished`);
  } else parts.push(`you are ${colorName(b.rec.userColor)}`);
  parts.push(`saved ${agoWords(now - a.savedAt)}`);
  return { title, detail: parts.join(' · ') };
}

/** A record id that is unique among the stored games ('g' + start time, with a suffix on collision). */
export function uniqueGameId(started: number, existing: Iterable<string>): string {
  const taken = new Set(existing);
  const base = 'g' + started.toString(36);
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
}

export function activeToRecord(a: ActiveGame, existingIds: Iterable<string>): GameRecord | null {
  if (!a.boards.some((b) => b.rec.sans.length > 0)) return null;
  return {
    id: uniqueGameId(a.started, existingIds),
    t: a.started,
    level: a.launch.level,
    boards: a.boards.map((b) => ({ ...b.rec, sans: [...b.rec.sans], result: b.done ? b.rec.result : 'unfinished' })),
    ...(a.stepId ? { stepId: a.stepId } : {}),
    durationMs: a.elapsedMs,
  };
}

let lastRecordId = '';
/** Id of the game record written most recently in this page session ('' if none). */
export function lastGameRecordId(): string {
  return lastRecordId;
}

/** Remember a record written by the session code as the most recent one. */
export function markLastRecord(id: string): void {
  lastRecordId = id;
}

/** Move the checkpointed game into the game list (so it can still be reviewed) and clear the checkpoint. */
export function archiveActive(markLast: boolean): string {
  const a = data.active;
  data.active = null;
  let id = '';
  if (a) {
    const rec = activeToRecord(
      a,
      data.games.map((g) => g.id),
    );
    if (rec) {
      data.games.push(rec);
      id = rec.id;
      if (markLast) lastRecordId = id;
    }
  }
  saveNow();
  return id;
}

/** Give up the unfinished game: it is kept as an unfinished record for review and can no longer be resumed. */
export function discardActive(): void {
  archiveActive(true);
}

// ---------- spoken text ----------

/** "12. Nf3" for White's move at ply 22, "12… Nf6" for Black's at ply 23. */
export function numberedSan(san: string, ply: number): string {
  return `${Math.floor(ply / 2) + 1}${ply % 2 ? '…' : '.'} ${san}`;
}

/** The game (or its last `fullMoves` moves) in notation: "1. e4 e5 2. Nf3". */
export function movesNotation(sans: string[], fullMoves = Infinity): string {
  let start = Math.max(0, sans.length - fullMoves * 2);
  if (start % 2) start--;
  return sans
    .slice(start)
    .map((s, i) => (i % 2 ? s : numberedSan(s, start + i)))
    .join(' ');
}

/** Spoken-session wording turned into typed-session wording: "Say yes" -> "Type yes". */
export function typedWords(text: string): string {
  return text.replace(/\bSay\b/g, 'Type').replace(/\bsay\b/g, 'type');
}

const RESULT_WORDS: Record<BoardRecord['result'], string> = { win: 'you won', loss: 'you lost', draw: 'a draw', unfinished: 'unfinished' };

/** The last `fullMoves` full moves as sentences: "12. Knight f3, Knight c6." "13. Bishop b5, a6." */
export function lastMovesText(history: PlayedMove[], fullMoves = 2): string[] {
  if (!history.length) return [];
  let start = Math.max(0, history.length - fullMoves * 2);
  // Start on a White move so the numbering reads naturally (unless that would drop everything).
  if (start % 2 === 1 && history.length - start > 2) start++;
  return moveListSentences(history.slice(start), Math.floor(start / 2) + 1, start % 2 === 0 ? WHITE : 1);
}

/** Opening words of a resumed session: where every board stands. */
export function resumeRecap(boards: { game: Game; user: Color; done: boolean; rec: BoardRecord }[]): string[] {
  const multi = boards.length > 1;
  const out = [multi ? `Resuming your ${boards.length}-board simul.` : 'Resuming your game.'];
  boards.forEach((b, i) => {
    if (b.done) {
      if (multi) out.push(`Board ${i + 1} is finished: ${RESULT_WORDS[b.rec.result]}.`);
      return;
    }
    const last = b.game.lastMove();
    const where = `${multi ? `Board ${i + 1}, move` : 'Move'} ${b.game.pos.fullmove}, you are ${colorName(b.user)}.`;
    out.push(`${where} ${last ? `${colorName(last.color)} played ${moveWords(last.move, last.san)}.` : 'No moves yet.'}`);
  });
  return out;
}

export interface HangDetail {
  lost: number; // piece type that is captured
  square: number;
  by: number; // piece type that captures
  from: number;
}

/** What the opponent wins right after `move` (the same test the move analysis uses for 'hung-piece'). */
export function hangDetail(posBefore: Position, move: Move): HangDetail | null {
  const pos = posBefore.clone();
  pos.makeMove(move);
  const reply = new Searcher(200_000).search(pos, 1).move;
  if (!reply || !reply.captured) return null;
  return { lost: pieceType(reply.captured), square: reply.to, by: pieceType(reply.piece), from: reply.from };
}

/** Short spoken reason for the blunder check. */
export function blunderReason(posBefore: Position, move: Move, a: MoveAnalysis): string {
  if (a.tags.includes('allowed-mate')) return 'That allows a forced mate.';
  const d = hangDetail(posBefore, move);
  if (d) return `That loses your ${pieceWord(d.lost)} on ${sqName(d.square)} to the ${pieceWord(d.by)}.`;
  return 'That loses material.';
}

export const isGuardWorthy = (a: MoveAnalysis): boolean => a.tags.includes('hung-piece') || a.tags.includes('allowed-mate');

function mistakeSentence(rec: BoardRecord, a: MoveAnalysis): string {
  try {
    const g = Game.fromSans(rec.sans.slice(0, a.ply));
    const mv = g.pos.moveFromText(a.san);
    if (!mv) throw new Error('move');
    const words = moveWords(mv, a.san).replace(/, check(mate)?$/, '');
    const best = g.pos.moveFromText(a.bestSan);
    const bestWords = best ? moveWords(best, a.bestSan).replace(/, check(mate)?$/, '') : a.bestSan;
    if (a.tags.includes('allowed-mate')) return `${words} allowed a forced mate.`;
    if (a.tags.includes('missed-mate')) return `${words} missed mate in one with ${bestWords}.`;
    if (a.tags.includes('hung-piece')) {
      const d = hangDetail(g.pos, mv);
      if (d) return `${words} lost the ${pieceWord(d.lost)} to the ${pieceWord(d.by)} on ${sqName(d.from)}.`;
    }
    if (a.tags.includes('missed-capture') && best?.captured) return `${words} missed ${bestWords}, winning the ${pieceWord(pieceType(best.captured))}.`;
    return `${words} was a mistake. ${cap(bestWords)} was much stronger.`;
  } catch {
    return a.note || `${a.san} was a mistake.`;
  }
}

/** The single most costly user mistake of the session, or null when there was none worth mentioning. */
export function costliestMistake(boards: BoardRecord[]): { board: number; analysis: MoveAnalysis } | null {
  let best: { board: number; analysis: MoveAnalysis } | null = null;
  boards.forEach((rec, i) => {
    for (const a of rec.analysis) {
      if (a.kind !== 'blunder' && a.kind !== 'mistake') continue;
      if (a.ply >= rec.sans.length) continue;
      if (!best || a.loss > best.analysis.loss) best = { board: i, analysis: a };
    }
  });
  return best;
}

const REASONS: Record<string, string> = {
  checkmate: 'by checkmate',
  resign: 'by resignation',
  stalemate: 'by stalemate',
  repetition: 'by repetition',
  'fifty-move': 'by the fifty-move rule',
  insufficient: 'by insufficient material',
  agreement: 'by agreement',
};

/** One or two short sentences for the result screen to speak: the result and the most costly mistake. */
export function debriefSentences(boards: BoardRecord[]): string[] {
  if (!boards.length) return [];
  const out: string[] = [];
  const n = boards.length;
  const wins = boards.filter((b) => b.result === 'win').length;
  const draws = boards.filter((b) => b.result === 'draw').length;
  const open = boards.filter((b) => b.result === 'unfinished').length;
  if (n === 1) {
    const b = boards[0];
    const count = Math.ceil(b.sans.length / 2);
    const moves = `${count} move${count === 1 ? '' : 's'}`;
    const how = REASONS[b.reason] ?? '';
    if (b.result === 'win') out.push(`You won ${how} in ${moves}.`.replace(/ {2,}/g, ' '));
    else if (b.result === 'loss') out.push(`You lost ${how} after ${moves}.`.replace(/ {2,}/g, ' '));
    else if (b.result === 'draw') out.push(`A draw ${how} after ${moves}.`.replace(/ {2,}/g, ' '));
    else out.push(`The game is unfinished after ${moves}.`);
  } else {
    let s = `You won ${wins} of ${n}`;
    if (draws) s += ` and drew ${draws}`;
    s += '.';
    if (open) s += ` ${open} unfinished.`;
    out.push(s);
  }
  const m = costliestMistake(boards);
  if (m) {
    const move = Math.floor(m.analysis.ply / 2) + 1;
    out.push(`${n > 1 ? `Board ${m.board + 1}, move` : 'Move'} ${move}: ${mistakeSentence(boards[m.board], m.analysis)}`);
  } else if (boards.some((b) => b.sans.length >= 20)) out.push('No serious mistakes. Well played.');
  return out;
}

// ---------- stats ----------

export type StatEv = [area: AreaId, ok: boolean, weight?: number, detail?: string];

/** Could the opponent capture one of our pieces (not just a pawn) after `move`? Then there was something to hang. */
export function hasContact(posBefore: Position, move: Move): boolean {
  const pos = posBefore.clone();
  pos.makeMove(move);
  return pos.legalMoves().some((m) => m.captured && pieceType(m.captured) !== PAWN);
}

export const countMissed = (analysis: MoveAnalysis[]): number => analysis.filter((a) => a.tags.includes('missed-capture') || a.tags.includes('missed-win')).length;

/** Every how many clean moves (no illegal attempt, assist or peek in between) a memory / multiboard success is logged. */
export const CLEAN_EVERY = 4;

/**
 * Stat events for one user move. Failures are always recorded; successes only when they mean
 * something (a piece was actually attackable, a winning shot was actually there, ...), so a
 * 40-move game does not drown the other areas in automatic successes.
 */
export function moveEvents(a: MoveAnalysis, ctx: { multi: boolean; board: number; contact: boolean; cleanMoves: number }): StatEv[] {
  const out: StatEv[] = [];
  const mv = `Move ${Math.floor(a.ply / 2) + 1}`;
  const hung = isGuardWorthy(a);
  if (hung) out.push(['hanging', false, 6, `${mv} ${a.san}: ${a.note}`]);
  else if (ctx.contact) out.push(['hanging', true]);
  if (a.tags.includes('missed-capture') || a.tags.includes('missed-win')) out.push(['tactics', false, 4, `${mv} ${a.san}: ${a.note || `${a.bestSan} was winning`}`]);
  else if (a.bestScore >= 250 && a.bestScore < 90000 && a.loss < 100) out.push(['tactics', true]);
  if (a.tags.includes('missed-mate')) out.push(['mates', false, 4, `${mv}: ${a.note}`]);
  else if (a.san.endsWith('#')) out.push(['mates', true]);
  const milestone = ctx.cleanMoves > 0 && ctx.cleanMoves % CLEAN_EVERY === 0;
  if (milestone) out.push(['memory', true]);
  if (ctx.multi) {
    if (a.kind === 'blunder') out.push(['multiboard', false, 6, `Board ${ctx.board}, ${mv.toLowerCase()} ${a.san}: ${a.note}`]);
    else if (milestone) out.push(['multiboard', true]);
  }
  return out;
}
