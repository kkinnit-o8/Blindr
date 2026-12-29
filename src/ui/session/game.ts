// Blindfold games and simuls. An announcer goes board to board: "Board 2. Knight f6."
// You answer with your move. Bots are human-like (~400–1400).
//
// The game is checkpointed into `data.active` after every half-move, so it survives a reload
// or the OS killing the app, and can be resumed with `launch.resume`.
import { BLACK, PIECE_NAMES, WHITE, pieceColor, pieceType, sameMove, sqName } from '../../chess/board.ts';
import type { Color, Move } from '../../chess/board.ts';
import { Game } from '../../chess/game.ts';
import type { GameResult, PlayedMove } from '../../chess/game.ts';
import { botLevel, chooseBotMove } from '../../chess/bot.ts';
import type { BotLevel } from '../../chess/bot.ts';
import { analyzeMove } from '../../chess/analysis.ts';
import type { MoveAnalysis } from '../../chess/analysis.ts';
import { Searcher, isMateScore } from '../../chess/search.ts';
import { areaForIllegal } from '../../training/weakness.ts';
import type { GameSessionResult, Strictness } from '../../training/types.ts';
import { isNotation, parseCommand, parseMoveAlternatives, parseTypedMove } from '../../voice/parse.ts';
import type { MoveParse } from '../../voice/parse.ts';
import { colorName, listJoin, moveListSentences, moveWords, pieceWord, positionSentences, scoreWords, sidePieces } from '../../voice/say.ts';
import { voice } from '../../voice/speech.ts';
import { addEvent, data, save, saveNow } from '../../store.ts';
import type { BoardRecord, GameRecord } from '../../store.ts';
import type { BoardStatus, SessionShell, Shown } from './shell.ts';
import {
  archiveActive,
  blunderReason,
  buildActive,
  countMissed,
  debriefSentences,
  hasContact,
  isGuardWorthy,
  isPlainYes,
  lastMovesText,
  markLastRecord,
  moveEvents,
  movesNotation,
  newBoardRecord,
  nextTurn,
  numberedSan,
  restoreActive,
  resumeRecap,
  typedWords,
  uniqueGameId,
} from './gamestate.ts';
import type { GameLaunch, StatEv } from './gamestate.ts';

export { describeActive, discardActive, lastGameRecordId } from './gamestate.ts';

interface Board {
  n: number; // 1-based board number
  game: Game;
  user: Color;
  bot: BotLevel;
  pending: Move | null; // bot reply chosen but not yet announced
  pendingBlunder: boolean; // the pending reply hangs material
  rec: BoardRecord;
  done: boolean;
  losingStreak: number;
  prevStreak: number; // losingStreak before the user's last move (restored by a take-back)
  lastAnnounce: string;
  lastAnalysis: MoveAnalysis | null; // analysis of the user's last move (reused for the bot's eval)
  events: StatEv[] | null; // stat events of the user's last move, held back until it can no longer be taken back
  cleanMoves: number; // legal moves in a row without an illegal attempt, assist or peek
  oppBlunderPly: number; // ply of the last bot move counted as an opponent blunder
  drawPly: number; // ply at which the last draw offer was declined
  seenPly: number; // ply at which the board was last looked at (plane mode counts a look once per move)
  warnedMate: boolean; // the user was warned by the blunder check and played the move anyway
}

function resultFor(b: Board, r: GameResult): BoardRecord['result'] {
  if (r.winner === null) return 'draw';
  return r.winner === b.user ? 'win' : 'loss';
}

const REASON_TEXT: Record<string, string> = {
  stalemate: 'stalemate',
  repetition: 'threefold repetition',
  'fifty-move': 'the fifty-move rule',
  insufficient: 'insufficient material',
  agreement: 'agreement',
};

function materialText(b: Board): string {
  const mine = b.game.pos.material(b.user);
  const theirs = b.game.pos.material((b.user ^ 1) as Color);
  const d = mine - theirs;
  if (Math.abs(d) < 50) return 'Material is equal.';
  const pawns = Math.round(Math.abs(d) / 100);
  return d > 0 ? `You are up about ${pawns} pawn${pawns > 1 ? 's' : ''} in material.` : `You are down about ${pawns} pawn${pawns > 1 ? 's' : ''} in material.`;
}

/** Longest stretch between two checkpoints that still counts as play time (thinking, not "app in the pocket"). */
const IDLE_CAP_MS = 10 * 60_000;
const points = (boards: Board[]): number => boards.reduce((s, b) => s + (b.rec.result === 'win' ? 1 : b.rec.result === 'draw' ? 0.5 : 0), 0);

export async function runGame(shell: SessionShell, launchIn: GameLaunch, stepIdIn?: string): Promise<GameSessionResult> {
  let launch = launchIn;
  let stepId = stepIdIn;
  // ----- new game or resume -----
  const restored = launch.resume ? restoreActive(data.active) : null;
  let started = Date.now();
  let elapsed = 0;
  if (restored && data.active) {
    launch = { ...data.active.launch, resume: true };
    stepId = data.active.stepId ?? stepIdIn;
    started = data.active.started;
    elapsed = data.active.elapsedMs;
  } else if (data.active) {
    // Starting a new game over an unfinished one: keep the old one as a record for review.
    archiveActive(false);
  }
  const level = botLevel(launch.level);
  const strict: Strictness = launch.strict;
  const nb = restored ? restored.boards.length : Math.max(1, Math.min(6, launch.boards));
  const boards: Board[] = [];
  const blank = { pending: null, pendingBlunder: false, prevStreak: 0, lastAnnounce: '', lastAnalysis: null, events: null, cleanMoves: 0, oppBlunderPly: -1, drawPly: -1, seenPly: -1, warnedMate: false };
  for (let i = 0; i < nb; i++) {
    const r = restored?.boards[i];
    if (r) {
      boards.push({ ...blank, n: i + 1, game: r.game, user: r.user, bot: level, rec: r.rec, done: r.done, losingStreak: r.losingStreak });
      continue;
    }
    let user: Color = WHITE;
    if (launch.color === 'black') user = 1;
    else if (launch.color === 'random') user = Math.random() < 0.5 ? 0 : 1;
    else if (launch.color === 'alternate') user = (i % 2) as Color;
    boards.push({ ...blank, n: i + 1, game: new Game(), user, bot: level, rec: newBoardRecord(user), done: false, losingStreak: 0 });
  }
  const multi = nb > 1;
  /** Plane mode: moves are typed, shown in notation and spoken; the board can be left open. */
  const typed = !!launch.typed;
  const say = (text: string | string[], kind: 'app' | 'good' | 'bad' = 'app', as?: Shown): Promise<void> =>
    typed ? shell.say(Array.isArray(text) ? text.map(typedWords) : typedWords(text), kind, as) : shell.say(text, kind);
  const parseAnswer = (b: Board, alts: string[]): MoveParse => (typed ? parseTypedMove(b.game.pos, alts[0]) : parseMoveAlternatives(b.game.pos, alts));
  const commandOf = (text: string): ReturnType<typeof parseCommand> => (typed && isNotation(text) ? null : parseCommand(text));
  // Read-only hook for automated tests.
  (window as unknown as { __blindrGame?: unknown }).__blindrGame = { fens: () => boards.map((b) => b.game.pos.toFEN()), done: () => boards.map((b) => b.done) };
  const prefix = (b: Board): string => (multi ? `Board ${b.n}. ` : '');
  const opp = (b: Board): Color => (b.user ^ 1) as Color;
  const result: GameSessionResult = { type: 'game', boards: [], points: 0, peeks: 0, assists: 0, aborted: false };

  let turn = restored ? restored.turn : 0; // board whose turn it is in the rotation
  let cur: Board | null = launch.typed ? boards[turn] : null; // board being handled (plane mode can show it during the intro)
  let opening = !!launch.typed; // until the first "your move": a move typed during the intro counts
  let awaiting: Board | null = null; // board that is waiting for the user's move
  let tick = Date.now();
  let finalized = false;

  /** Add the time since the last call to the play time (long gaps are capped: the app was put away). */
  const touch = (): void => {
    const now = Date.now();
    elapsed += Math.min(Math.max(0, now - tick), IDLE_CAP_MS);
    tick = now;
  };

  const strip = (): void => {
    const list: BoardStatus[] = boards.map((b) => ({
      n: b.n,
      label: `move ${b.game.pos.fullmove}`,
      state: b.done && b.rec.result !== 'unfinished' ? b.rec.result : b === cur ? 'active' : 'waiting',
    }));
    shell.setBoardStrip(list);
    drawBoard();
  };

  // ----- plane mode: latest move in notation, and a board that stays open until it is hidden -----
  let boardOpen = false;
  /** Count a look at the board: once per move, however often it is toggled. */
  const countLook = (b: Board): void => {
    if (b.done || b.seenPly === b.game.ply) return;
    b.seenPly = b.game.ply;
    b.rec.peeks++;
    result.peeks++;
    b.cleanMoves = 0;
  };
  function drawBoard(): void {
    if (!typed || !boardOpen || !cur) return;
    const last = cur.game.lastMove();
    shell.showBoard(cur.game.pos.toFEN(), { flip: cur.user === BLACK, highlight: last ? [last.move.from, last.move.to] : [], label: multi ? `Board ${cur.n}` : undefined });
  }
  const toggleBoard = (on = !boardOpen): void => {
    if (on === boardOpen || finalized) return;
    boardOpen = on;
    shell.markBoardToggle(on);
    if (!on) {
      shell.hideBoard();
      return;
    }
    if (cur) {
      if (!cur.done && cur.seenPly !== cur.game.ply) addEvent('memory', false, 3, 'Looked at the board');
      countLook(cur);
      drawBoard();
      checkpoint(false);
    }
  };
  /** "board", "show board", "hide board": handled here because "board" otherwise reads the position. */
  const boardCommand = (text: string): boolean => {
    const m = typed ? /^\s*(show|hide|close|see)?\s*(me\s+)?(the\s+)?(board|peek)\s*$/i.exec(text) : null;
    if (!m) return false;
    const verb = m[1]?.toLowerCase();
    toggleBoard(verb === 'hide' || verb === 'close' ? false : verb ? true : !boardOpen);
    return true;
  };
  const showLastMove = (b: Board): void => {
    if (!typed) return;
    const last = b.game.lastMove();
    const where = multi ? `Board ${b.n} · ` : '';
    shell.setMove(last ? { who: `${where}${last.color === b.user ? 'You' : colorName(last.color)} played`, san: numberedSan(last.san, b.game.ply - 1) } : null);
  };

  /** Write the game into data.active. `now`: write to storage immediately (after every half-move). */
  const checkpoint = (now = true): void => {
    if (finalized) return;
    touch();
    for (const b of boards) b.rec.sans = b.game.sans();
    data.active = buildActive(launch, stepId, started, elapsed, turn, boards);
    if (now) saveNow();
    else save();
    strip();
  };

  const flushEvents = (b: Board): void => {
    if (!b.events) return;
    for (const [area, ok, w, d] of b.events) addEvent(area, ok, w, d);
    b.events = null;
  };

  /** Run engine work: show the busy indicator and let the UI paint / speech start first. */
  const think = async <T>(fn: () => T): Promise<T> => {
    shell.setBusy(true);
    try {
      await shell.pause(16);
      return fn();
    } finally {
      shell.setBusy(false);
    }
  };

  // ----- input -----
  // An input that arrived before a board was announced cannot be an answer to it (in a simul it
  // would be played on the wrong board), so it is dropped. Input given while the announcement is
  // being spoken (barge-in) is kept.
  let pendingIn: Promise<string[]> | null = null;
  const input = async (): Promise<string[]> => {
    const p = pendingIn ?? shell.input();
    pendingIn = null;
    const r = await p;
    return r;
  };
  /** The answer to a yes / no question. Typed sessions get buttons for it, and "y" / "n" work. */
  const confirm = async (question: string, kind: 'app' | 'bad' = 'app'): Promise<string[]> => {
    if (typed) shell.setPad('yesno');
    await say(question, kind);
    if (!typed) return input();
    const a = await input();
    shell.setPad('move');
    return /^(y|n)$/i.test(a[0]) ? [a[0].toLowerCase() === 'y' ? 'yes' : 'no'] : a;
  };
  const dropStale = async (): Promise<void> => {
    let p = pendingIn;
    if (!p) {
      p = shell.input();
      p.catch(() => undefined);
    }
    pendingIn = null;
    const stale = await Promise.race([p.then(() => true), shell.pause(0).then(() => false)]);
    if (stale) shell.note('Ignored: that came before the move was announced.');
    else pendingIn = p;
  };

  const chips = [
    { label: 'Repeat', cmd: 'repeat' },
    { label: 'Last moves', cmd: 'last moves', title: 'Read the last two moves of this board' },
    { label: 'Moves', cmd: 'moves' },
    ...(strict === 'pure' ? [] : [{ label: 'Position', cmd: 'position', title: 'Read the position (counts as an assist)' }]),
    ...(strict === 'free' ? [{ label: 'Peek 👁', cmd: 'peek' }] : []),
    { label: 'Take back', cmd: 'undo', title: 'Take back your last move (if it was misheard)' },
    { label: 'Draw?', cmd: 'draw' },
    { label: 'Resign', cmd: 'resign' },
    { label: 'Help', cmd: 'help' },
  ];
  // Reading a position aloud is what the board button is for in plane mode.
  shell.setChips(typed ? chips.filter((c) => !['position', 'peek', 'last moves'].includes(c.cmd)) : chips);
  if (typed) shell.addBoardToggle(() => toggleBoard());

  /** "Board 2. Knight f6." (the opponent's last move) or "Board 2. Your move." */
  const announceFor = (b: Board): string => {
    const last = b.game.lastMove();
    if (!last || last.color === b.user) return `${prefix(b)}Your move.`;
    const words = moveWords(last.move, last.san);
    return multi ? `${prefix(b)}${words}.` : `${colorName(opp(b))}: ${words}.`;
  };
  /** How "your turn" looks in plane mode: the move itself is in the card above. */
  const yourMove: Shown = { prompt: 'Your move.', log: '' };
  const recap = (b: Board): string => {
    const a = b.lastAnnounce || announceFor(b);
    return /Your move\.$/.test(a) ? a : `${a} Your move.`;
  };
  shell.onResume = () => {
    tick = Date.now(); // time spent paused or in the background is not play time
    return awaiting && !awaiting.done ? recap(awaiting) : null;
  };

  const finish = async (b: Board, r: GameResult, brief = false): Promise<void> => {
    b.done = true;
    b.pending = null;
    b.rec.result = resultFor(b, r);
    b.rec.reason = r.reason;
    flushEvents(b);
    awaiting = null;
    turn = Math.max(
      0,
      nextTurn(
        boards.map((x) => x.done),
        boards.indexOf(b) + 1,
      ),
    );
    checkpoint();
    let text: string;
    if (b.rec.result === 'win') {
      text = r.reason === 'checkmate' ? `Checkmate! You win${multi ? ` board ${b.n}` : ''}.` : `Your opponent resigns${multi ? ` on board ${b.n}` : ''}. You win!`;
      voice.beep('done');
    } else if (b.rec.result === 'loss') {
      text = r.reason === 'checkmate' ? `${brief ? '' : 'That is checkmate. '}You lost${multi ? ` board ${b.n}` : ''}.` : `You resigned${multi ? ` board ${b.n}` : ''}.`;
      voice.beep('bad');
    } else {
      text = `${multi ? `Board ${b.n} is` : 'The game is'} drawn by ${REASON_TEXT[r.reason] ?? r.reason}.`;
    }
    await say(text, b.rec.result === 'win' ? 'good' : b.rec.result === 'loss' ? 'bad' : 'app');
  };

  /** Choose the bot's reply (announced when the rotation comes back to this board). */
  const computeBotReply = (b: Board): void => {
    const pos = b.game.pos;
    const m = chooseBotMove(pos, b.bot, b.game.ply);
    b.pending = m;
    b.pendingBlunder = false;
    // Did the bot just hang something? (for "missed opponent blunder" stats.) The value of the
    // position before its move is already known from the analysis of the user's move.
    const la = b.lastAnalysis;
    if (la && la.ply === b.game.ply - 1) {
      const c = pos.clone();
      c.makeMove(m);
      if (c.hasLegalMove()) {
        const after = new Searcher(80_000).search(c, 2).score; // user's perspective
        b.pendingBlunder = after - la.playedScore >= 250 && after >= 200;
      }
    }
  };

  /** Track hopeless positions for resignation, using the analysis of the user's move (no extra search). */
  const botShouldResign = (b: Board, a: MoveAnalysis): boolean => {
    if (!data.settings.botResigns || b.game.ply < 30) return false;
    const userScore = isMateScore(a.playedScore) ? Math.sign(a.playedScore) * 10000 : a.playedScore;
    b.losingStreak = userScore >= 1000 ? b.losingStreak + 1 : 0;
    return b.losingStreak >= 3;
  };

  const undoLimit = strict === 'free' ? 99 : 2;

  /** Take back the user's last move and the reply to it. Returns the user's move, or null if there is none. */
  const takeBack = (b: Board): PlayedMove | null => {
    const h = b.game.history;
    if (!(h.length >= 2 && h[h.length - 1].color !== b.user && h[h.length - 2].color === b.user)) return null;
    const botPly = h.length - 1;
    b.game.undo();
    const mine = b.game.undo()!;
    const ply = b.game.ply;
    b.rec.undos++;
    b.rec.analysis = b.rec.analysis.filter((x) => x.ply < ply);
    // Illegal attempts made in the position that no longer exists would point at the wrong move in the review.
    b.rec.illegal = b.rec.illegal.filter((x) => x.ply <= ply);
    if (b.oppBlunderPly === botPly) b.rec.opponentBlunders = Math.max(0, b.rec.opponentBlunders - 1);
    b.oppBlunderPly = -1;
    b.rec.missedOpponentBlunders = countMissed(b.rec.analysis);
    b.events = null; // the move never happened: no stats for it
    b.cleanMoves = Math.max(0, b.cleanMoves - 1);
    b.losingStreak = b.prevStreak;
    b.prevStreak = 0;
    b.lastAnalysis = null;
    b.pending = null;
    b.warnedMate = false;
    b.drawPly = -1;
    b.seenPly = -1;
    b.lastAnnounce = announceFor(b);
    turn = boards.indexOf(b);
    checkpoint();
    return mine;
  };

  /** Announce (and play) the bot's move. Returns false when the game on this board is over. */
  const announceBotMove = async (b: Board): Promise<boolean> => {
    if (!b.pending) await think(() => computeBotReply(b));
    const m = b.pending!;
    b.pending = null;
    const words = moveWords(m, b.game.pos.san(m));
    if (b.pendingBlunder) {
      b.rec.opponentBlunders++;
      b.oppBlunderPly = b.game.ply;
    }
    b.pendingBlunder = false;
    b.game.play(m);
    b.lastAnnounce = multi ? `${prefix(b)}${words}.` : `${colorName(opp(b))}: ${words}.`;
    turn = boards.indexOf(b);
    checkpoint();
    await dropStale();
    voice.beep('move');
    showLastMove(b);
    const over = b.game.result;
    await say(b.lastAnnounce, 'app', { prompt: over ? '' : 'Your move.', log: `${prefix(b)}${colorName(opp(b))}: ${numberedSan(b.game.lastMove()!.san, b.game.ply - 1)}` });
    const r = b.game.result;
    if (!r) return true;
    // A (probably misheard) move walked into mate: offer the take-back before the game is closed.
    const la = b.lastAnalysis;
    if (r.reason === 'checkmate' && la?.tags.includes('allowed-mate') && !b.warnedMate && b.rec.undos < undoLimit) {
      await say('Checkmate. Say take back to undo your last move, or say done.', 'bad');
      let ans = await input();
      // Typed: a typo or "board" must not end the game, so ask until the answer is clear.
      while (typed && parseCommand(ans[0])?.cmd !== 'undo' && !/^\s*(done|no?|ok|exit|stop|quit|resign)\s*$/i.test(ans[0])) {
        if (!boardCommand(ans[0])) await say('Checkmate. Say take back to undo your last move, or say done.', 'bad');
        ans = await input();
      }
      if (parseCommand(ans[0])?.cmd === 'undo') {
        const mine = takeBack(b);
        if (mine) {
          showLastMove(b);
          await say(`Took back your move ${moveWords(mine.move, mine.san)} and the reply. ${recap(b)}`);
          return true;
        }
      }
      await finish(b, r, true);
      return false;
    }
    await finish(b, r);
    return false;
  };

  const assist = (b: Board, what: string): boolean => {
    if (strict === 'pure') return false;
    b.rec.assists++;
    result.assists++;
    b.cleanMoves = 0;
    addEvent('memory', false, 2, `Asked for help: ${what}`);
    checkpoint(false);
    return true;
  };

  const typedHelp = `Type your move in notation, like Nf3, exd5, O-O or e8=Q. Other commands: board, repeat, moves, take back, draw, resign, pause, and questions like "where is my knight" or "what is on e4".`;
  const help = `Say your move, like knight f3, e takes d5, or castles kingside. Commands: repeat, last moves, moves, ${strict === 'pure' ? '' : 'position, where is my knight, what is on e4, '}take back, offer draw, resign, pause, slower, faster.${strict === 'free' ? ' Say peek to look at the board.' : ''}`;

  /** Ask for the user's move on board b. `first`: an answer that was already given (to another question). */
  const getMove = async (b: Board, first: string[] | null): Promise<Move | 'resign' | 'draw' | 'undone'> => {
    shell.setPad('move');
    let carry = first;
    for (;;) {
      const pos = b.game.pos;
      awaiting = b;
      const alts = carry ?? (await input());
      carry = null;
      if (boardCommand(alts[0])) {
        shell.setPrompt('Your move.');
        continue;
      }
      const cmd = commandOf(alts[0]);
      if (cmd) {
        switch (cmd.cmd) {
          case 'repeat':
            await say(b.lastAnnounce || `${prefix(b)}Your move.`, 'app', yourMove);
            continue;
          case 'moves':
            if (!b.game.history.length) await say('No moves yet. Your move.');
            else await say([`${prefix(b)}Moves:`, ...moveListSentences(b.game.history)], 'app', { prompt: movesNotation(b.game.sans()), log: '' });
            continue;
          case 'lastmoves':
            if (!b.game.history.length) await say('No moves yet. Your move.');
            else await say([`${prefix(b)}Last moves:`, ...lastMovesText(b.game.history), 'Your move.'], 'app', { prompt: movesNotation(b.game.sans(), 2), log: '' });
            continue;
          case 'pause':
            touch();
            await shell.pauseSession();
            tick = Date.now();
            await say(recap(b), 'app', yourMove);
            continue;
          case 'slower':
          case 'faster': {
            const before = data.settings.rate;
            const rate = shell.nudgeRate(cmd.cmd === 'slower' ? -0.1 : 0.1);
            save();
            await say(rate === before ? `That is the ${cmd.cmd === 'slower' ? 'slowest' : 'fastest'} speed.` : cmd.cmd === 'slower' ? 'Slower.' : 'Faster.');
            continue;
          }
          case 'position':
          case 'mypieces':
          case 'theirpieces': {
            if (!assist(b, 'the position')) {
              await say('Not allowed in this step. You can say repeat or moves.');
              continue;
            }
            const named = cmd.color === WHITE || cmd.color === BLACK ? (cmd.color as Color) : null; // "white pieces" / "black pieces"
            const c = named !== null ? named : cmd.cmd === 'mypieces' ? b.user : cmd.cmd === 'theirpieces' ? opp(b) : null;
            await say(c === null ? positionSentences(pos, b.user) : `${colorName(c)}: ${sidePieces(pos, c)}`);
            continue;
          }
          case 'whereis': {
            const color: Color = cmd.color === 'mine' ? b.user : cmd.color === 'theirs' ? opp(b) : (cmd.color as Color);
            if (!assist(b, `where is the ${PIECE_NAMES[cmd.piece!]}`)) {
              await say('Not allowed in this step.');
              continue;
            }
            const sqs = pos
              .pieces(color)
              .filter((p) => pieceType(p.piece) === cmd.piece)
              .map((p) => sqName(p.sq));
            const whose = color === b.user ? 'Your' : 'Their';
            await say(sqs.length ? `${whose} ${pieceWord(cmd.piece!, sqs.length > 1)}: ${listJoin(sqs)}.` : `${whose === 'Your' ? 'You have' : 'They have'} no ${pieceWord(cmd.piece!)}.`);
            continue;
          }
          case 'whatson': {
            if (!assist(b, `what is on ${sqName(cmd.square!)}`)) {
              await say('Not allowed in this step.');
              continue;
            }
            const p = pos.board[cmd.square!];
            await say(p ? `${sqName(cmd.square!)}: ${pieceColor(p) === b.user ? 'your' : 'their'} ${pieceWord(pieceType(p))}.` : `${sqName(cmd.square!)} is empty.`);
            continue;
          }
          case 'status': {
            const base = `${prefix(b)}Move ${pos.fullmove}. You are ${colorName(b.user)}.`;
            if (strict === 'pure' || !assist(b, 'material count')) await say(base);
            else await say(`${base} ${materialText(b)}`);
            continue;
          }
          case 'peek':
            if (typed) {
              toggleBoard(true);
              shell.setPrompt('Your move.');
              continue;
            }
            if (strict !== 'free') {
              await say('Peeking is not allowed in this step.');
              continue;
            }
            b.rec.peeks++;
            result.peeks++;
            b.cleanMoves = 0;
            addEvent('memory', false, 3, 'Peeked at the board');
            checkpoint(false);
            shell.showBoard(pos.toFEN(), { flip: b.user === 1, ms: 5000, label: `${multi ? `Board ${b.n} · ` : ''}peek` });
            await say('Here is the board for five seconds.');
            continue;
          case 'undo': {
            if (b.rec.undos >= undoLimit) {
              await say('No more take-backs in this game.');
              continue;
            }
            const mine = takeBack(b);
            if (mine) {
              showLastMove(b);
              await say(`Took back your move ${moveWords(mine.move, mine.san)} and the reply. ${recap(b)}`, 'app', { prompt: `Took back ${mine.san}. Your move.` });
              return 'undone';
            }
            await say('There is no move of yours to take back here.');
            continue;
          }
          case 'resign': {
            const a = await confirm(`Resign${multi ? ` board ${b.n}` : ''}? Say yes to confirm.`);
            if (isPlainYes(a[0])) return 'resign';
            // Anything but a plain yes cancels. A move or another command given instead is acted on.
            const c2 = commandOf(a[0])?.cmd;
            if (c2 && c2 !== 'no') carry = a;
            else if (!c2 && parseAnswer(b, a).type !== 'none') {
              shell.note('Not resigning.');
              carry = a;
            } else await say('Okay, game on. Your move.');
            continue;
          }
          case 'draw': {
            if (b.drawPly === b.game.ply) {
              await say('Your opponent already declined. Your move.');
              continue;
            }
            // The opponent accepts only when it is clearly worse.
            const s = await think(() => new Searcher(100_000).search(b.game.pos.clone(), 2).score); // user's perspective
            if (s < 150) {
              b.drawPly = b.game.ply;
              await say('Your opponent declines the draw. Your move.');
              continue;
            }
            // It would accept, which means you are better: make sure "draw" was not misheard.
            const a = await confirm(`Your opponent would accept. Agree a draw${multi ? ` on board ${b.n}` : ''}? Say yes to confirm.`);
            if (isPlainYes(a[0])) return 'draw';
            const c2 = commandOf(a[0])?.cmd;
            if ((c2 && c2 !== 'no') || (!c2 && parseAnswer(b, a).type !== 'none')) carry = a;
            else await say('Okay, game on. Your move.');
            continue;
          }
          case 'help':
            await say(typed ? typedHelp : help);
            continue;
          case 'exit':
            await say('To stop, press the X at the top. The game is saved and you can continue it later. Your move.');
            continue;
          default:
            // hint, solution, next, yes, no, resume ...: nothing to do in a game.
            await say(`${prefix(b)}Your move.`);
            continue;
        }
      }
      const r = parseAnswer(b, alts);
      if (r.type === 'none') {
        if (typed) {
          await say(`I can't read “${alts[0].slice(0, 24)}” as a move. Use notation like Nf3, exd5 or O-O.`, 'bad');
          continue;
        }
        await say("Sorry, I didn't catch a move. For example: knight f3. Say help for commands.");
        continue;
      }
      if (r.type === 'ambiguous') {
        await say(r.message);
        continue;
      }
      if (r.type === 'illegal') {
        voice.beep('bad');
        b.rec.illegal.push({ ply: b.game.ply, text: alts[0], reason: r.reason, piece: r.piece });
        b.cleanMoves = 0;
        data.illegal[r.reason] = (data.illegal[r.reason] ?? 0) + 1;
        addEvent(areaForIllegal(r.reason, r.piece), false, 3, `Illegal move in a game: "${alts[0]}" (${r.message})`);
        checkpoint(false);
        await say(`${r.message} ${prefix(b)}Your move.`, 'bad');
        continue;
      }
      if (data.settings.confirmMoves && !typed) {
        await say(`${moveWords(r.move, pos.san(r.move))}?`);
        const a = await input();
        if (!isPlainYes(a[0])) {
          // "No", or a correction: a move or command said instead of yes is taken as the new answer.
          const c2 = commandOf(a[0])?.cmd;
          if ((c2 && c2 !== 'no') || (!c2 && parseAnswer(b, a).type !== 'none')) carry = a;
          else await say('Okay, say your move again.');
          continue;
        }
      }
      return r.move;
    }
  };

  const guardOn = strict === 'free' && data.settings.blunderGuard;

  /** The user's turn on board b: ask for a move (again after a take-back), check it, play it, prepare the reply. */
  const userTurn = async (b: Board): Promise<void> => {
    let warnings = 0;
    let carry: string[] | null = null;
    for (;;) {
      if (typed && boardOpen) countLook(b);
      const got = await getMove(b, carry);
      carry = null;
      if (got === 'undone') {
        warnings = 0;
        continue;
      }
      if (got === 'resign') {
        await finish(b, { winner: opp(b), reason: 'resign' });
        return;
      }
      if (got === 'draw') {
        await say('Your opponent accepts the draw.');
        await finish(b, { winner: null, reason: 'agreement' });
        return;
      }
      let mv: Move = got;
      awaiting = null;
      touch();
      let a = await think(() => analyzeMove(b.game.pos, mv, b.game.ply));
      let warned = false;
      if (guardOn && warnings < 2 && isGuardWorthy(a)) {
        warnings++;
        voice.beep('bad');
        awaiting = b;
        const ans = await confirm(`Blunder check. ${blunderReason(b.game.pos, mv, a)} Say yes to play it anyway, or give another move.`, 'bad');
        awaiting = null;
        if (isPlainYes(ans[0])) warned = true;
        else {
          const other = commandOf(ans[0]) ? null : parseAnswer(b, ans);
          if (other?.type !== 'move') {
            carry = ans; // a command, "no", an illegal or unclear move: handled like any other answer
            continue;
          }
          if (sameMove(other.move, mv)) warned = true;
          else {
            const m2 = other.move;
            mv = m2;
            a = await think(() => analyzeMove(b.game.pos, m2, b.game.ply));
          }
        }
      }
      // ----- the move is played -----
      flushEvents(b); // the previous move can no longer be taken back
      b.cleanMoves++;
      b.events = moveEvents(a, { multi, board: b.n, contact: hasContact(b.game.pos, mv), cleanMoves: b.cleanMoves });
      // A move found while looking at the board says nothing about blindfold skill; mistakes still count.
      if (b.seenPly === b.game.ply) b.events = b.events.filter(([, ok]) => !ok);
      b.rec.analysis.push(a);
      b.rec.missedOpponentBlunders = countMissed(b.rec.analysis);
      b.lastAnalysis = a;
      b.warnedMate = warned;
      const pm = b.game.play(mv);
      showLastMove(b);
      if (b.game.result) {
        await finish(b, b.game.result);
        return;
      }
      b.prevStreak = b.losingStreak;
      if (botShouldResign(b, a)) {
        await finish(b, { winner: b.user, reason: 'resign' });
        return;
      }
      turn = (boards.indexOf(b) + 1) % nb;
      checkpoint();
      // Read the move back while the reply is being worked out.
      const words = moveWords(pm.move, pm.san);
      let spoken: Promise<void> = Promise.resolve();
      if (typed) {
        shell.setPrompt('Thinking…');
      } else if (data.settings.readBackMoves) spoken = say(`${multi ? '' : 'You: '}${words}.`);
      else shell.note(`You played ${words}`);
      spoken.catch(() => undefined);
      await think(() => computeBotReply(b));
      await spoken;
      return;
    }
  };

  const playTurn = async (b: Board): Promise<void> => {
    cur = b;
    const progress = (): void => shell.setProgress(`${multi ? `Board ${b.n} of ${nb} · ` : ''}move ${b.game.pos.fullmove} · you are ${colorName(b.user)}`);
    progress();
    strip();
    if (b.game.turn !== b.user) {
      if (!multi && data.settings.botDelay) await shell.pause(500 + Math.random() * 1500);
      if (!(await announceBotMove(b))) return;
    } else {
      // Game start as White, or a resumed game: say where we are.
      b.lastAnnounce = announceFor(b);
      if (!opening) await dropStale();
      showLastMove(b);
      await say(recap(b), 'app', yourMove);
    }
    opening = false;
    progress();
    strip();
    await userTurn(b);
  };

  const finalize = (): void => {
    if (finalized) return;
    for (const b of boards) {
      flushEvents(b);
      b.rec.sans = b.game.sans();
    }
    touch();
    result.boards = boards.map((b) => ({ result: b.rec.result }));
    result.points = points(boards);
    result.debrief = debriefSentences(boards.map((b) => b.rec));
    finalized = true;
    data.active = null;
    if (boards.some((b) => b.game.ply > 0)) {
      const rec: GameRecord = {
        id: uniqueGameId(
          started,
          data.games.map((g) => g.id),
        ),
        t: started,
        level: launch.level,
        boards: boards.map((b) => ({ ...b.rec })),
        stepId,
        durationMs: Math.round(elapsed),
      };
      data.games.push(rec);
      markLastRecord(rec.id);
    }
    saveNow();
    cur = null;
    strip();
  };

  try {
    const lvlName = level.label;
    if (typed && !restored) {
      const colors = multi ? `${nb} boards. ` : `You play ${colorName(boards[0].user)}. `;
      await say(`Plane mode against ${multi ? `${lvlName} opponents` : `a ${lvlName} opponent`}. ${colors}Type your moves.`);
    } else if (restored) {
      await say(resumeRecap(boards));
    } else if (multi) {
      const colors = boards.every((b) => b.user === WHITE) ? 'You play White on every board.' : boards.every((b) => b.user !== WHITE) ? 'You play Black on every board.' : 'Colours alternate.';
      await say([
        `Blindfold simul on ${nb} boards against ${lvlName} opponents. ${colors}`,
        'I will go from board to board and announce each opponent move with the board number. Answer with your move for that board.',
        'Say help at any time for commands. Good luck!',
      ]);
    } else {
      await say([`Blindfold game against a ${lvlName} opponent. You play ${colorName(boards[0].user)}.`, 'Say help at any time for commands. Good luck!']);
    }
    tick = Date.now();

    for (let i = turn; boards.some((b) => !b.done); i = (i + 1) % nb) {
      if (!boards[i].done) await playTurn(boards[i]);
    }
    finalize();
    if (multi) await say(`The simul is over. You scored ${scoreWords(result.points)} out of ${nb}.`);
  } catch (e) {
    result.aborted = true;
    shell.setBusy(false);
    if (!finalized) {
      if (boards.every((b) => b.done)) finalize(); // stopped during the last announcement: the game is complete
      else {
        // Left mid-game: keep the checkpoint so the game can be resumed. No game record yet.
        for (const b of boards) flushEvents(b);
        if (boards.some((b) => b.game.ply > 0)) checkpoint();
        else {
          data.active = null;
          saveNow();
        }
      }
    }
    throw e;
  } finally {
    shell.onResume = null;
  }
  return result;
}
