// Blindfold games and simuls. An announcer goes board to board: "Board 2. Knight f6."
// You answer with your move. Bots are human-like (~400–1400).
import { PIECE_NAMES, WHITE, pieceColor, pieceType, sqName } from '../../chess/board.ts';
import type { Color, Move } from '../../chess/board.ts';
import { Game } from '../../chess/game.ts';
import type { GameResult } from '../../chess/game.ts';
import { botEval, botLevel, chooseBotMove } from '../../chess/bot.ts';
import type { BotLevel } from '../../chess/bot.ts';
import { analyzeMove } from '../../chess/analysis.ts';
import { Searcher } from '../../chess/search.ts';
import { areaForIllegal } from '../../training/weakness.ts';
import type { GameSessionResult, Launch, Strictness } from '../../training/types.ts';
import { parseCommand, parseMoveAlternatives, parseYesNo } from '../../voice/parse.ts';
import { colorName, listJoin, moveListSentences, moveWords, pieceWord, positionSentences, scoreWords, sidePieces } from '../../voice/say.ts';
import { voice } from '../../voice/speech.ts';
import { addEvent, data, save } from '../../store.ts';
import type { BoardRecord, GameRecord } from '../../store.ts';
import type { SessionShell } from './shell.ts';

interface Board {
  n: number; // 1-based board number
  game: Game;
  user: Color;
  bot: BotLevel;
  pending: Move | null; // bot reply chosen but not yet announced
  rec: BoardRecord;
  done: boolean;
  losingStreak: number;
  lastAnnounce: string;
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

export async function runGame(shell: SessionShell, launch: Extract<Launch, { type: 'game' }>, stepId?: string): Promise<GameSessionResult> {
  const level = botLevel(launch.level);
  const strict: Strictness = launch.strict;
  const nb = Math.max(1, Math.min(6, launch.boards));
  const started = Date.now();
  const boards: Board[] = [];
  for (let i = 0; i < nb; i++) {
    let user: Color = WHITE;
    if (launch.color === 'black') user = 1;
    else if (launch.color === 'random') user = Math.random() < 0.5 ? 0 : 1;
    else if (launch.color === 'alternate') user = (i % 2) as Color;
    boards.push({
      n: i + 1,
      game: new Game(),
      user,
      bot: level,
      pending: null,
      done: false,
      losingStreak: 0,
      lastAnnounce: '',
      rec: {
        userColor: user,
        sans: [],
        result: 'unfinished',
        reason: '',
        analysis: [],
        illegal: [],
        assists: 0,
        peeks: 0,
        undos: 0,
        missedOpponentBlunders: 0,
        opponentBlunders: 0,
      },
    });
  }
  const multi = nb > 1;
  // Read-only hook for automated tests.
  (window as unknown as { __blindrGame?: unknown }).__blindrGame = { fens: () => boards.map((b) => b.game.pos.toFEN()), done: () => boards.map((b) => b.done) };
  const prefix = (b: Board): string => (multi ? `Board ${b.n}. ` : '');
  const result: GameSessionResult = { type: 'game', boards: [], points: 0, peeks: 0, assists: 0, aborted: false };

  const chips = [
    { label: 'Repeat', cmd: 'repeat' },
    { label: 'Moves', cmd: 'moves' },
    ...(strict === 'pure' ? [] : [{ label: 'Position', cmd: 'position', title: 'Read the position (counts as an assist)' }]),
    ...(strict === 'free' ? [{ label: 'Peek 👁', cmd: 'peek' }] : []),
    { label: 'Take back', cmd: 'undo', title: 'Take back your last move (if it was misheard)' },
    { label: 'Draw?', cmd: 'draw' },
    { label: 'Resign', cmd: 'resign' },
    { label: 'Help', cmd: 'help' },
  ];
  shell.setChips(chips);

  const finish = async (b: Board, r: GameResult): Promise<void> => {
    b.done = true;
    b.rec.result = resultFor(b, r);
    b.rec.reason = r.reason;
    b.rec.sans = b.game.sans();
    let text: string;
    if (b.rec.result === 'win') {
      text = r.reason === 'checkmate' ? `Checkmate! You win${multi ? ` board ${b.n}` : ''}.` : `Your opponent resigns${multi ? ` on board ${b.n}` : ''}. You win!`;
      voice.beep('done');
    } else if (b.rec.result === 'loss') {
      text = r.reason === 'checkmate' ? `That is checkmate. You lost${multi ? ` board ${b.n}` : ''}.` : `You resigned${multi ? ` board ${b.n}` : ''}.`;
      voice.beep('bad');
    } else {
      text = `${multi ? `Board ${b.n} is` : 'The game is'} drawn by ${REASON_TEXT[r.reason] ?? r.reason}.`;
    }
    await shell.say(text, b.rec.result === 'win' ? 'good' : b.rec.result === 'loss' ? 'bad' : 'app');
  };

  const computeBotReply = (b: Board): void => {
    b.pending = chooseBotMove(b.game.pos, b.bot, b.game.ply);
  };

  /** Bot's eval after the user's move (bot to move): track hopeless positions for resignation. */
  const botShouldResign = (b: Board): boolean => {
    if (!data.settings.botResigns || b.game.ply < 30) return false;
    const e = botEval(b.game.pos);
    b.losingStreak = e <= -1000 ? b.losingStreak + 1 : 0;
    return b.losingStreak >= 3;
  };

  const announceBotMove = async (b: Board): Promise<boolean> => {
    const m = b.pending!;
    b.pending = null;
    const pos = b.game.pos;
    const words = moveWords(m, pos.san(m));
    // Did the bot just hang something? (for "missed opponent blunder" stats)
    const before = new Searcher(80_000).search(pos.clone(), 2).score;
    b.game.play(m);
    const after = new Searcher(80_000).search(b.game.pos.clone(), 2).score; // user's perspective
    const blundered = -before - after <= -250 && after >= 200;
    if (blundered) b.rec.opponentBlunders++;
    b.lastAnnounce = multi ? `${prefix(b)}${words}.` : `${colorName((b.user ^ 1) as Color)}: ${words}.`;
    voice.beep('move');
    await shell.say(b.lastAnnounce);
    if (b.game.result) {
      await finish(b, b.game.result);
      return false;
    }
    return true;
  };

  const assist = (b: Board, what: string): boolean => {
    if (strict === 'pure') return false;
    b.rec.assists++;
    result.assists++;
    addEvent('memory', false, 2, `Asked for help: ${what}`);
    return true;
  };

  const help = `Say your move, like knight f3, e takes d5, or castles kingside. Commands: repeat, moves, ${strict === 'pure' ? '' : 'position, where is my knight, what is on e4, '}take back, offer draw, resign.${strict === 'free' ? ' Say peek to look at the board.' : ''}`;

  /** Ask for the user's move on board b. Returns the move or 'resign' / 'draw'. */
  const getMove = async (b: Board): Promise<Move | 'resign' | 'draw' | 'undone'> => {
    shell.setPad('move');
    for (;;) {
      const pos = b.game.pos;
      const alts = await shell.input();
      const cmd = parseCommand(alts[0]);
      if (cmd) {
        switch (cmd.cmd) {
          case 'repeat':
            await shell.say(b.lastAnnounce || `${prefix(b)}Your move.`);
            continue;
          case 'moves':
            if (!b.game.history.length) await shell.say('No moves yet. Your move.');
            else await shell.say([`${prefix(b)}Moves:`, ...moveListSentences(b.game.history)]);
            continue;
          case 'position':
          case 'mypieces':
          case 'theirpieces': {
            if (!assist(b, 'the position')) {
              await shell.say('Not allowed in this step. You can say repeat or moves.');
              continue;
            }
            const c = cmd.cmd === 'mypieces' ? b.user : cmd.cmd === 'theirpieces' ? ((b.user ^ 1) as Color) : null;
            await shell.say(c === null ? positionSentences(pos, b.user) : `${colorName(c)}: ${sidePieces(pos, c)}`);
            continue;
          }
          case 'whereis': {
            const color: Color = cmd.color === 'mine' ? b.user : cmd.color === 'theirs' ? ((b.user ^ 1) as Color) : (cmd.color as Color);
            if (!assist(b, `where is the ${PIECE_NAMES[cmd.piece!]}`)) {
              await shell.say('Not allowed in this step.');
              continue;
            }
            const sqs = pos
              .pieces(color)
              .filter((p) => pieceType(p.piece) === cmd.piece)
              .map((p) => sqName(p.sq));
            const whose = color === b.user ? 'Your' : 'Their';
            await shell.say(sqs.length ? `${whose} ${pieceWord(cmd.piece!, sqs.length > 1)}: ${listJoin(sqs)}.` : `${whose === 'Your' ? 'You have' : 'They have'} no ${pieceWord(cmd.piece!)}.`);
            continue;
          }
          case 'whatson': {
            if (!assist(b, `what is on ${sqName(cmd.square!)}`)) {
              await shell.say('Not allowed in this step.');
              continue;
            }
            const p = pos.board[cmd.square!];
            await shell.say(p ? `${sqName(cmd.square!)}: ${pieceColor(p) === b.user ? 'your' : 'their'} ${pieceWord(pieceType(p))}.` : `${sqName(cmd.square!)} is empty.`);
            continue;
          }
          case 'status': {
            const base = `${prefix(b)}Move ${pos.fullmove}. You are ${colorName(b.user)}.`;
            if (strict === 'pure' || !assist(b, 'material count')) await shell.say(base);
            else await shell.say(`${base} ${materialText(b)}`);
            continue;
          }
          case 'peek':
            if (strict !== 'free') {
              await shell.say('Peeking is not allowed in this step.');
              continue;
            }
            b.rec.peeks++;
            result.peeks++;
            addEvent('memory', false, 3, 'Peeked at the board');
            shell.showBoard(pos.toFEN(), { flip: b.user === 1, ms: 5000, label: `${multi ? `Board ${b.n} · ` : ''}peek` });
            await shell.say('Here is the board for five seconds.');
            continue;
          case 'undo': {
            const h = b.game.history;
            const limit = strict === 'free' ? 99 : 2;
            if (b.rec.undos >= limit) {
              await shell.say('No more take-backs in this game.');
              continue;
            }
            if (h.length >= 2 && h[h.length - 1].color !== b.user && h[h.length - 2].color === b.user) {
              b.game.undo();
              const mine = b.game.undo()!;
              b.rec.undos++;
              b.rec.analysis.pop();
              b.lastAnnounce = '';
              await shell.say(`Took back your move ${moveWords(mine.move, mine.san)} and the reply. ${prefix(b)}Your move.`);
              return 'undone';
            }
            await shell.say('There is no move of yours to take back here.');
            continue;
          }
          case 'resign': {
            await shell.say(`Resign${multi ? ` board ${b.n}` : ''}? Say yes to confirm.`);
            const a = await shell.input();
            if (parseYesNo(a[0]) === true) return 'resign';
            await shell.say('Okay, game on. Your move.');
            continue;
          }
          case 'draw': {
            // The opponent accepts only when it is clearly worse.
            const s = new Searcher(100_000).search(b.game.pos.clone(), 2).score; // user's perspective
            if (s >= 150) return 'draw';
            await shell.say('Your opponent declines the draw. Your move.');
            continue;
          }
          case 'help':
            await shell.say(help);
            continue;
          case 'exit':
            await shell.say('To stop, press the X at the top. Your move.');
            continue;
          case 'hint':
          case 'solution':
          case 'next':
          case 'yes':
          case 'no':
            await shell.say(`${prefix(b)}Your move.`);
            continue;
        }
      }
      const r = parseMoveAlternatives(pos, alts);
      if (r.type === 'none') {
        await shell.say("Sorry, I didn't catch a move. For example: knight f3. Say help for commands.");
        continue;
      }
      if (r.type === 'ambiguous') {
        await shell.say(r.message);
        continue;
      }
      if (r.type === 'illegal') {
        voice.beep('bad');
        b.rec.illegal.push({ ply: b.game.ply, text: alts[0], reason: r.reason, piece: r.piece });
        data.illegal[r.reason] = (data.illegal[r.reason] ?? 0) + 1;
        addEvent(areaForIllegal(r.reason, r.piece), false, 3, `Illegal move in a game: "${alts[0]}" (${r.message})`);
        await shell.say(`${r.message} ${prefix(b)}Your move.`, 'bad');
        continue;
      }
      if (data.settings.confirmMoves) {
        await shell.say(`${moveWords(r.move, pos.san(r.move))}?`);
        const a = await shell.input();
        if (parseYesNo(a[0]) !== true && parseCommand(a[0])?.cmd !== 'yes') {
          await shell.say('Okay, say your move again.');
          continue;
        }
      }
      return r.move;
    }
  };

  const recordMoveEvents = (b: Board, a: ReturnType<typeof analyzeMove>): void => {
    const hung = a.tags.includes('hung-piece') || a.tags.includes('allowed-mate');
    addEvent('hanging', !hung, 6, hung ? `Move ${Math.floor(a.ply / 2) + 1} ${a.san}: ${a.note}` : undefined);
    if (a.tags.includes('missed-capture') || a.tags.includes('missed-win')) {
      b.rec.missedOpponentBlunders++;
      addEvent('tactics', false, 4, `Move ${Math.floor(a.ply / 2) + 1} ${a.san}: ${a.note || `${a.bestSan} was winning`}`);
    } else if (a.bestScore >= 250 && a.loss < 100) addEvent('tactics', true);
    if (a.tags.includes('missed-mate')) addEvent('mates', false, 4, `Move ${Math.floor(a.ply / 2) + 1}: ${a.note}`);
    else if (a.playedScore > 90000) addEvent('mates', true);
    addEvent('memory', true);
    if (multi) addEvent('multiboard', a.kind !== 'blunder', 6, a.kind === 'blunder' ? `Board ${b.n}, move ${Math.floor(a.ply / 2) + 1} ${a.san}: ${a.note}` : undefined);
  };

  try {
    const lvlName = level.label;
    if (multi) {
      const colors = boards.every((b) => b.user === WHITE) ? 'You play White on every board.' : boards.every((b) => b.user !== WHITE) ? 'You play Black on every board.' : 'Colours alternate.';
      await shell.say([
        `Blindfold simul on ${nb} boards against ${lvlName} opponents. ${colors}`,
        'I will go from board to board and announce each opponent move with the board number. Answer with your move for that board.',
        'Say help at any time for commands. Good luck!',
      ]);
    } else {
      await shell.say([`Blindfold game against a ${lvlName} opponent. You play ${colorName(boards[0].user)}.`, 'Say help at any time for commands. Good luck!']);
    }
    for (const b of boards) if (b.user !== WHITE) computeBotReply(b);

    while (boards.some((b) => !b.done)) {
      for (const b of boards) {
        if (b.done) continue;
        shell.setProgress(`${multi ? `Board ${b.n} of ${nb} · ` : ''}move ${b.game.pos.fullmove} · you are ${colorName(b.user)}`);
        if (b.pending) {
          if (!multi && data.settings.botDelay) await shell.pause(500 + Math.random() * 1500);
          if (!(await announceBotMove(b))) continue;
        } else {
          b.lastAnnounce = `${prefix(b)}Your move.`;
          await shell.say(b.lastAnnounce);
        }
        // User move (repeat after a take-back).
        for (;;) {
          const before = b.game.pos.clone();
          const mv = await getMove(b);
          if (mv === 'undone') continue;
          if (mv === 'resign') {
            await finish(b, { winner: (b.user ^ 1) as Color, reason: 'resign' });
            break;
          }
          if (mv === 'draw') {
            await shell.say('Your opponent accepts the draw.');
            await finish(b, { winner: null, reason: 'agreement' });
            break;
          }
          const a = analyzeMove(before, mv, b.game.ply);
          b.rec.analysis.push(a);
          recordMoveEvents(b, a);
          const pm = b.game.play(mv);
          if (b.game.result) {
            await finish(b, b.game.result);
            break;
          }
          if (botShouldResign(b)) {
            await finish(b, { winner: b.user, reason: 'resign' });
            break;
          }
          computeBotReply(b);
          if (data.settings.readBackMoves) await shell.say(`${multi ? '' : 'You: '}${moveWords(pm.move, pm.san)}.`);
          else shell.note(`You played ${moveWords(pm.move, pm.san)}`);
          break;
        }
        save();
      }
    }
    // Summary
    for (const b of boards) result.boards.push({ result: b.rec.result });
    result.points = boards.reduce((s, b) => s + (b.rec.result === 'win' ? 1 : b.rec.result === 'draw' ? 0.5 : 0), 0);
    if (multi) await shell.say(`The simul is over. You scored ${scoreWords(result.points)} out of ${nb}.`);
  } catch (e) {
    result.aborted = true;
    for (const b of boards) {
      b.rec.sans = b.game.sans();
      if (!b.done) b.rec.result = 'unfinished';
    }
    result.boards = boards.map((b) => ({ result: b.rec.result }));
    result.points = boards.reduce((s, b) => s + (b.rec.result === 'win' ? 1 : b.rec.result === 'draw' ? 0.5 : 0), 0);
    saveRecord(boards, launch, stepId, started);
    throw e;
  }
  saveRecord(boards, launch, stepId, started);
  return result;
}

let lastRecordId = '';
export function lastGameRecordId(): string {
  return lastRecordId;
}

function saveRecord(boards: Board[], launch: Extract<Launch, { type: 'game' }>, stepId: string | undefined, started: number): void {
  if (!boards.some((b) => b.game.ply > 0)) return;
  const rec: GameRecord = {
    id: 'g' + started.toString(36),
    t: started,
    level: launch.level,
    boards: boards.map((b) => ({ ...b.rec, sans: b.game.sans() })),
    stepId,
    durationMs: Date.now() - started,
  };
  lastRecordId = rec.id;
  data.games.push(rec);
  save();
}

