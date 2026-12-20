// Blindfold puzzles: the position (or the game's moves) is read aloud; say the best move.
// Four sources: bank positions, bank games, bank puzzles you missed before (retry queue),
// and mistakes from your own games.
import { BLACK, Position, WHITE, moveToUci, pieceColor, pieceType, sqName } from '../../chess/board.ts';
import type { Color, Move } from '../../chess/board.ts';
import { Game } from '../../chess/game.ts';
import { THEME_HINTS, judgePuzzleMove } from '../../training/puzzlegen.ts';
import type { AnswerCheck, Puzzle } from '../../training/puzzlegen.ts';
import { markSeen, preparePuzzles, puzzleById } from '../../training/puzzles.ts';
import { pickMissed, recordPuzzleOutcome } from '../../training/missed.ts';
import { judgeMistakeMove, listMistakes, markMistakeDone, spokenDate } from '../../training/mistakes.ts';
import type { MistakeItem } from '../../training/mistakes.ts';
import { areaForIllegal } from '../../training/weakness.ts';
import type { Launch, PuzzleResult } from '../../training/types.ts';
import { parseCommand, parseMoveAlternatives } from '../../voice/parse.ts';
import { colorName, listJoin, moveListSentences, moveWords, pieceWord, positionSentences, sidePieces } from '../../voice/say.ts';
import { voice } from '../../voice/speech.ts';
import { addEvent, data, save } from '../../store.ts';
import type { AreaId } from '../../store.ts';
import type { SessionShell } from './shell.ts';
import { waitNext } from './exercise.ts';

const HELP =
  'Say your move, like knight f3 or e takes d5. Commands: repeat, white pieces, black pieces, where is the white queen, what is on e4, last moves, hint, solution, next, pause, slower, faster, and peek to look at the board.';

/** A game is read move by move when it is this short; longer ones are read as a position. */
const READ_MOVES_MAX_PLY = 16;

interface Task {
  pz: Puzzle;
  /** a bank puzzle from the retry queue */
  missed?: boolean;
  /** a mistake from the user's own game (then `pz` is built from it) */
  mistake?: MistakeItem;
}

function primaryTheme(p: Puzzle): string | undefined {
  return p.themes.find((t) => t !== 'check' && t !== 'capture') ?? p.themes[0];
}

function describeLine(fen: string, uciLine: string[]): string {
  const pos = Position.fromFEN(fen);
  const words: string[] = [];
  for (const u of uciLine) {
    const m = pos.moveFromText(u);
    if (!m) break;
    words.push(moveWords(m, pos.san(m)));
    pos.makeMove(m);
  }
  return words.join(', ');
}

function mistakeTask(m: MistakeItem): Task {
  const readMoves = m.moves.length > 0 && m.moves.length <= READ_MOVES_MAX_PLY;
  return {
    mistake: m,
    pz: { id: `m:${m.key}`, kind: readMoves ? 'game' : 'position', fen: m.fen, ...(readMoves ? { moves: m.moves } : {}), solution: [m.bestUci], themes: [], level: 0 },
  };
}

function mistakeArea(m: MistakeItem): AreaId {
  if (m.tags.includes('missed-mate')) return 'mates';
  if (m.tags.includes('hung-piece') || m.tags.includes('allowed-mate')) return 'hanging';
  return 'tactics';
}

async function loadTasks(shell: SessionShell, launch: Extract<Launch, { type: 'puzzles' }>): Promise<Task[]> {
  const count = Math.max(1, launch.count);
  if (launch.source === 'mistakes') return listMistakes().slice(0, count).map(mistakeTask);
  if (launch.source === 'missed') return pickMissed(count).map((pz) => ({ pz, missed: true }));
  shell.setBusy(true);
  try {
    const list = await preparePuzzles({ source: launch.source, levels: launch.levels, themes: launch.themes, count }, () => shell.note('Generating more puzzles…'));
    return list.map((pz) => ({ pz }));
  } finally {
    shell.setBusy(false);
  }
}

const OPENING: Record<Extract<Launch, { type: 'puzzles' }>['source'], string> = {
  position: 'Each position is read piece by piece. Find the best move. Say repeat to hear the position again.',
  game: 'Listen to each game from the first move, keep the board in your head, and find the best move in the final position.',
  missed: 'These are puzzles you missed before. Find the best move.',
  mistakes: 'These positions come from your own games. Each time, find a better move than the one you played.',
};

const EMPTY: Record<Extract<Launch, { type: 'puzzles' }>['source'], string> = {
  position: 'No puzzles match this selection.',
  game: 'No puzzles match this selection.',
  missed: 'No missed puzzles are due right now. Puzzles you miss come back here after a day.',
  mistakes: 'No mistakes to fix. Play a game, and your blunders will show up here.',
};

export async function runPuzzles(shell: SessionShell, launch: Extract<Launch, { type: 'puzzles' }>): Promise<PuzzleResult> {
  const res: PuzzleResult = { type: 'puzzles', total: 0, solved: 0 };
  const tasks = await loadTasks(shell, launch);
  if (!tasks.length) {
    await shell.say(EMPTY[launch.source]);
    return res;
  }
  shell.setChips([
    { label: 'Repeat', cmd: 'repeat' },
    { label: 'Hint', cmd: 'hint' },
    { label: 'Solution', cmd: 'solution' },
    { label: 'Peek', cmd: 'peek', title: 'Look at the board (counts as not solved)' },
    { label: 'Help', cmd: 'help' },
  ]);
  await shell.say(OPENING[launch.source]);

  try {
    for (let i = 0; i < tasks.length; i++) {
      const { pz, mistake, missed } = tasks[i];
      const last = i === tasks.length - 1;
      shell.hideBoard();
      shell.setProgress(`Puzzle ${i + 1} of ${tasks.length} · solved ${res.solved}`);
      const pos = Position.fromFEN(pz.fen);
      const me: Color = pos.turn;
      const them = (me ^ 1) as Color;
      const game = pz.kind === 'game' && pz.moves ? Game.fromSans(pz.moves) : null;
      let step = 0;
      const task = (): string => {
        if (mistake) return 'Find a better move.';
        if (!pz.mate) return 'Find the best move.';
        return `Find mate in ${pz.mate === 2 && step === 0 ? 'two' : 'one'}.`;
      };
      const body = (): string[] => {
        if (step > 0) return [`${colorName(me)} to move.`, ...positionSentences(pos, me), task()];
        if (mistake) {
          const when = spokenDate(mistake.t);
          const where = mistake.boards > 1 ? `, board ${mistake.board}` : '';
          return [
            `From your game ${/^(today|yesterday)$/.test(when) ? when : `on ${when}`}${where}. You are ${colorName(me)}.`,
            ...(game ? moveListSentences(game.history) : positionSentences(pos, me)),
            `Here you played ${describeLine(pz.fen, [mistake.playedUci])}. ${task()}`,
          ];
        }
        return game ? [...moveListSentences(game.history), `${colorName(me)} to move. ${task()}`] : [`${colorName(me)} to move.`, ...positionSentences(pos, me), task()];
      };
      const intro = (): string[] => [`Puzzle ${i + 1}.${missed ? ' You missed this one before.' : ''}${game && !mistake ? ' Follow the game.' : ''}`, ...body()];
      shell.onResume = () => `Puzzle ${i + 1}. ${colorName(me)} to move. ${task()} Say repeat to hear it again.`;
      shell.setPad('move');
      (window as unknown as { __blindrPuzzle?: unknown }).__blindrPuzzle = { fen: () => pos.toFEN(), puzzle: pz };
      const started = performance.now();
      await shell.say(intro());

      let pausedMs = 0;
      let assisted = false;
      let peeked = false;
      let wrong = 0;
      let solved = false;
      let gaveUp = false;
      let altWords = '';
      const startFen = pz.fen;

      for (;;) {
        const alts = await shell.input();
        const cmd = parseCommand(alts[0]);
        if (cmd) {
          if (cmd.cmd === 'next' && performance.now() - started < 800) {
            // A second "next" from the previous puzzle (double tap): it interrupted the reading, so read again.
            await shell.say(intro());
            continue;
          }
          if (cmd.cmd === 'repeat') {
            await shell.say(body());
            continue;
          }
          if (cmd.cmd === 'moves' || cmd.cmd === 'lastmoves') {
            if (!game || !game.history.length) {
              await shell.say('This puzzle has no moves, only a position. Say repeat to hear it.');
              continue;
            }
            const n = cmd.cmd === 'moves' ? game.history.length : Math.min(game.history.length, game.history.length % 2 === 0 ? 4 : 3);
            const from = game.history.length - n;
            const lines = moveListSentences(game.history.slice(from), Math.floor(from / 2) + 1, from % 2 === 0 ? 0 : 1);
            await shell.say(cmd.cmd === 'moves' ? lines : ['The last moves.', ...lines]);
            continue;
          }
          if (cmd.cmd === 'position' || cmd.cmd === 'mypieces' || cmd.cmd === 'theirpieces') {
            if (game) assisted = true;
            const named = cmd.cmd !== 'position' && (cmd.color === WHITE || cmd.color === BLACK) ? (cmd.color as Color) : null;
            const c = cmd.cmd === 'position' ? null : named !== null ? named : cmd.cmd === 'mypieces' ? me : them;
            await shell.say(c === null ? positionSentences(pos, me) : `${colorName(c)}: ${sidePieces(pos, c)}`);
            continue;
          }
          if (cmd.cmd === 'whereis') {
            if (game) assisted = true;
            const color: Color = cmd.color === 'mine' ? me : cmd.color === 'theirs' ? them : (cmd.color as Color);
            const sqs = pos
              .pieces(color)
              .filter((p) => pieceType(p.piece) === cmd.piece)
              .map((p) => sqName(p.sq));
            const name = `${colorName(color)} ${pieceWord(cmd.piece!, sqs.length > 1)}`;
            await shell.say(sqs.length ? `${name}: ${listJoin(sqs)}.` : `There is no ${colorName(color).toLowerCase()} ${pieceWord(cmd.piece!)}.`);
            continue;
          }
          if (cmd.cmd === 'whatson') {
            if (game) assisted = true;
            const p = pos.board[cmd.square!];
            await shell.say(p ? `${sqName(cmd.square!)}: ${colorName(pieceColor(p)).toLowerCase()} ${pieceWord(pieceType(p))}.` : `${sqName(cmd.square!)} is empty.`);
            continue;
          }
          if (cmd.cmd === 'hint') {
            assisted = true;
            const theme = primaryTheme(pz);
            const hint = mistake ? mistake.note : step > 0 ? 'It is mate in one now.' : theme ? THEME_HINTS[theme] : '';
            await shell.say(hint || 'Look for checks, captures and threats.');
            continue;
          }
          if (cmd.cmd === 'peek') {
            peeked = true;
            shell.showBoard(pos.toFEN(), { flip: me === 1, ms: 5000, label: 'Peek (counts as not solved)' });
            await shell.say('Here is the board for five seconds.');
            continue;
          }
          if (cmd.cmd === 'solution' || cmd.cmd === 'next') {
            gaveUp = true;
            break;
          }
          if (cmd.cmd === 'exit') shell.abort();
          if (cmd.cmd === 'pause') {
            const t = performance.now();
            await shell.pauseSession();
            pausedMs += performance.now() - t;
            const back = shell.onResume?.();
            if (back) await shell.say(back);
            continue;
          }
          if (cmd.cmd === 'resume') continue;
          if (cmd.cmd === 'slower' || cmd.cmd === 'faster') {
            const before = data.settings.rate;
            const after = shell.nudgeRate(cmd.cmd === 'slower' ? -0.1 : 0.1);
            await shell.say(after === before ? `That is the ${cmd.cmd === 'slower' ? 'slowest' : 'fastest'} I can speak.` : cmd.cmd === 'slower' ? 'Slower.' : 'Faster.');
            continue;
          }
          if (cmd.cmd === 'status') {
            await shell.say(`Puzzle ${i + 1} of ${tasks.length}. ${res.solved} solved so far.`);
            continue;
          }
          if (cmd.cmd === 'help') {
            await shell.say(HELP);
            continue;
          }
        }
        const r = parseMoveAlternatives(pos, alts);
        if (r.type === 'none') {
          await shell.say("Sorry, I didn't catch a move. Say for example knight f3, or say help.");
          continue;
        }
        if (r.type === 'ambiguous') {
          await shell.say(r.message);
          continue;
        }
        if (r.type === 'illegal') {
          voice.beep('bad');
          addEvent(areaForIllegal(r.reason, r.piece), false, 1, `Puzzle: illegal move "${alts[0]}" (${r.reason})`);
          data.illegal[r.reason] = (data.illegal[r.reason] ?? 0) + 1;
          await shell.say(`${r.message} Try again.`, 'bad');
          continue;
        }
        const move: Move = r.move;
        const uci = moveToUci(move);
        const words = moveWords(move, pos.san(move));
        shell.setBusy(true);
        let judge: AnswerCheck;
        try {
          judge = mistake ? { correct: judgeMistakeMove(mistake, uci), done: true } : judgePuzzleMove(pz, pos, move, step);
        } finally {
          shell.setBusy(false);
        }
        if (!judge.correct) {
          wrong++;
          voice.beep('bad');
          if (wrong >= 3) {
            await shell.say(`${words} is not it.`, 'bad');
            break;
          }
          const why = mistake && uci === mistake.playedUci ? `${words} is what you played.` : mistake ? `${words} is not good enough.` : `${words}: not the best move.`;
          await shell.say(`${why} Try again, or say solution.`, 'bad');
          continue;
        }
        pos.makeMove(move);
        if (judge.done) {
          solved = true;
          if (mistake && uci !== mistake.bestUci) altWords = words;
          voice.beep('good');
          await shell.say(`Correct! ${words}.`, 'good');
          break;
        }
        // Mate in two: opponent defends, user must finish.
        step++;
        if (judge.reply) {
          const replyWords = moveWords(judge.reply, pos.san(judge.reply));
          pos.makeMove(judge.reply);
          voice.beep('good');
          await shell.say(`Good. ${colorName(them)} plays ${replyWords}. Now finish it.`, 'good');
        }
      }

      // Clean solve: right on the first try at every step, no hint, no peek.
      const ok = solved && wrong === 0 && !assisted && !peeked;
      res.total++;
      if (ok) res.solved++;
      const ms = Math.max(0, performance.now() - started - pausedMs);
      const solutionWords = describeLine(startFen, pz.solution.slice(0, 1));
      if (mistake) {
        // Fixed once the better move was found without being told (a hint is fine, the solution is not).
        if (solved) markMistakeDone(mistake.key);
        const m = Math.floor(mistake.ply / 2) + 1;
        addEvent(mistakeArea(mistake), ok, 1, ok ? undefined : `Your own mistake again (move ${m}, ${mistake.played}): ${mistake.best} was better`);
      } else {
        data.puzzles.push({ id: pz.id, ok, themes: pz.themes, level: pz.level, kind: pz.kind, t: Date.now(), ms, assisted: assisted || peeked });
        markSeen(pz.id);
        if (puzzleById(pz.id)) recordPuzzleOutcome(pz.id, ok);
        const detail = `${pz.kind === 'game' ? 'Game puzzle' : 'Puzzle'} (${pz.themes.join(', ')}): ${solutionWords}`;
        addEvent(pz.mate ? 'mates' : 'tactics', ok, 1, ok ? undefined : detail);
        if (pz.kind === 'game') addEvent('tracking', ok, 1, ok ? undefined : detail);
      }
      save();
      shell.setProgress(`Puzzle ${i + 1} of ${tasks.length} · solved ${res.solved}`);

      if (mistake) {
        if (!solved || gaveUp) await shell.say([`The better move was ${solutionWords}.`, ...(mistake.note ? [mistake.note] : [])]);
        else if (altWords) await shell.say(`The engine's choice was ${solutionWords}.`);
      } else if (!solved || gaveUp) {
        await shell.say(`The solution: ${describeLine(startFen, pz.solution)}.`);
      } else if (!pz.mate && pz.solution.length > 1) {
        await shell.say(`The idea: ${describeLine(startFen, pz.solution)}.`);
      }
      const reveal = data.settings.showBoardAfterPuzzle;
      if (reveal) {
        const first = Position.fromFEN(startFen).moveFromText(pz.solution[0]);
        const san = first ? Position.fromFEN(startFen).san(first) : '';
        shell.showBoard(startFen, {
          flip: me === 1,
          label: !first ? 'Puzzle position' : mistake ? `You played ${mistake.played} · better: ${san}` : `Puzzle position · solution ${san}`,
          highlight: first ? [first.from, first.to] : [],
        });
      }
      shell.onResume = () => (last ? 'Say next to see your result.' : 'Say next when you are ready.');
      shell.setPad('next');
      if (!last) {
        await shell.say('Say next when you are ready.');
        await waitNext(shell);
      } else if (reveal) {
        // Leave the last board on screen for a moment instead of jumping straight to the result.
        await shell.say('Say next to see your result.');
        const wait = waitNext(shell);
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([wait, new Promise<void>((r) => (timer = setTimeout(r, 8000)))]);
        } finally {
          clearTimeout(timer);
          wait.catch(() => undefined); // the session ends: the pending wait is cancelled
        }
        while (shell.paused) await shell.pause(300);
      }
    }
  } finally {
    shell.onResume = null;
  }
  return res;
}
