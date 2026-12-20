// Blindfold puzzles: the position (or the game's moves) is read aloud; say the best move.
import { Position, pieceColor, pieceType, sqName } from '../../chess/board.ts';
import type { Color, Move } from '../../chess/board.ts';
import { Game } from '../../chess/game.ts';
import { THEME_HINTS, judgePuzzleMove } from '../../training/puzzlegen.ts';
import type { Puzzle } from '../../training/puzzlegen.ts';
import { generatePuzzle, markSeen, pickPuzzles } from '../../training/puzzles.ts';
import { areaForIllegal } from '../../training/weakness.ts';
import type { Launch, PuzzleResult } from '../../training/types.ts';
import { parseCommand, parseMoveAlternatives } from '../../voice/parse.ts';
import { colorName, listJoin, moveListSentences, moveWords, pieceWord, positionSentences, sidePieces } from '../../voice/say.ts';
import { voice } from '../../voice/speech.ts';
import { addEvent, data, save } from '../../store.ts';
import type { SessionShell } from './shell.ts';
import { waitNext } from './exercise.ts';

const HELP =
  'Say your move, like knight f3 or e takes d5. Commands: repeat, white pieces, black pieces, where is the white queen, what is on e4, hint, solution, next, and peek to look at the board.';

function primaryTheme(p: Puzzle): string {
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

export async function runPuzzles(shell: SessionShell, launch: Extract<Launch, { type: 'puzzles' }>): Promise<PuzzleResult> {
  const res: PuzzleResult = { type: 'puzzles', total: 0, solved: 0 };
  // TODO(sources): 'mistakes' and 'missed' are not implemented yet; they fall back to bank puzzles.
  const bankSource: 'position' | 'game' = launch.source === 'game' ? 'game' : 'position';
  let puzzles = pickPuzzles({ ...launch, source: bankSource });
  if (puzzles.length < launch.count) {
    shell.note('Generating more puzzles…');
    while (puzzles.length < launch.count) {
      const p = await generatePuzzle(bankSource, launch.levels[puzzles.length % launch.levels.length]);
      if (!p) break;
      puzzles = [...puzzles, p];
    }
  }
  shell.setChips([
    { label: 'Repeat', cmd: 'repeat' },
    { label: 'Hint', cmd: 'hint' },
    { label: 'Solution', cmd: 'solution' },
    { label: 'Peek 👁', cmd: 'peek', title: 'Look at the board (counts as not solved)' },
    { label: 'Help', cmd: 'help' },
  ]);
  await shell.say(
    launch.source === 'game'
      ? 'Listen to each game from the first move, keep the board in your head, and find the best move in the final position.'
      : 'Each position is read piece by piece. Find the best move. Say repeat to hear the position again.',
  );

  for (let i = 0; i < puzzles.length; i++) {
    const pz = puzzles[i];
    shell.hideBoard();
    shell.setProgress(`Puzzle ${i + 1} of ${puzzles.length} · solved ${res.solved}`);
    const pos = Position.fromFEN(pz.fen);
    const me: Color = pos.turn;
    const game = pz.kind === 'game' && pz.moves ? Game.fromSans(pz.moves) : null;
    const task = pz.mate ? `Find mate in ${pz.mate === 1 ? 'one' : 'two'}.` : 'Find the best move.';
    const intro = (): string[] =>
      game
        ? [...moveListSentences(game.history), `${colorName(me)} to move. ${task}`]
        : [`${colorName(me)} to move.`, ...positionSentences(pos, me), task];
    shell.setPad('move');
    await shell.say(game ? [`Puzzle ${i + 1}. Follow the game.`, ...intro()] : [`Puzzle ${i + 1}.`, ...intro()]);

    (window as unknown as { __blindrPuzzle?: unknown }).__blindrPuzzle = { fen: () => pos.toFEN(), puzzle: pz };
    const started = performance.now();
    let firstTry: boolean | null = null;
    let assisted = false;
    let peeked = false;
    let step = 0;
    let wrong = 0;
    let solved = false;
    let gaveUp = false;
    const startFen = pz.fen;

    for (;;) {
      const alts = await shell.input();
      const cmd = parseCommand(alts[0]);
      if (cmd) {
        if (cmd.cmd === 'repeat') {
          await shell.say(step > 0 ? positionSentences(pos, me) : intro());
          continue;
        }
        if (cmd.cmd === 'position' || cmd.cmd === 'mypieces' || cmd.cmd === 'theirpieces') {
          if (game) assisted = true;
          const c = cmd.cmd === 'position' ? null : cmd.cmd === 'mypieces' ? me : ((me ^ 1) as Color);
          await shell.say(c === null ? positionSentences(pos, me) : `${colorName(c)}: ${sidePieces(pos, c)}`);
          continue;
        }
        if (cmd.cmd === 'whereis') {
          if (game) assisted = true;
          const color: Color = cmd.color === 'mine' ? me : cmd.color === 'theirs' ? ((me ^ 1) as Color) : (cmd.color as Color);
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
          await shell.say(THEME_HINTS[primaryTheme(pz)] ?? 'Look for checks, captures and threats.');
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
          if (firstTry === null) firstTry = false;
          break;
        }
        if (cmd.cmd === 'exit') shell.abort();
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
      const judge = judgePuzzleMove(pz, pos, move, step);
      const words = moveWords(move, pos.san(move));
      if (!judge.correct) {
        wrong++;
        if (firstTry === null) firstTry = false;
        voice.beep('bad');
        if (wrong >= 3) {
          await shell.say(`${words} is not it.`, 'bad');
          break;
        }
        await shell.say(`${words}: not the best move. Try again, or say solution.`, 'bad');
        continue;
      }
      if (firstTry === null) firstTry = true;
      pos.makeMove(move);
      if (judge.done) {
        solved = true;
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
        await shell.say(`Good. ${colorName((me ^ 1) as Color)} plays ${replyWords}. Now finish it.`, 'good');
      }
    }

    const ok = solved && firstTry === true && !assisted && !peeked;
    res.total++;
    if (ok) res.solved++;
    const ms = performance.now() - started;
    data.puzzles.push({ id: pz.id, ok, themes: pz.themes, level: pz.level, kind: pz.kind, t: Date.now(), ms, assisted: assisted || peeked });
    markSeen(pz.id);
    const area = pz.mate ? 'mates' : 'tactics';
    const detail = `${pz.kind === 'game' ? 'Game puzzle' : 'Puzzle'} (${pz.themes.join(', ')}): ${describeLine(startFen, pz.solution.slice(0, 1))}`;
    addEvent(area, ok, 1, ok ? undefined : detail);
    if (pz.kind === 'game') addEvent('tracking', ok, 1, ok ? undefined : detail);
    save();

    if (!solved || gaveUp) {
      await shell.say(`The solution: ${describeLine(startFen, pz.solution)}.`);
    } else if (!pz.mate && pz.solution.length > 1) {
      await shell.say(`The idea: ${describeLine(startFen, pz.solution)}.`);
    }
    if (data.settings.showBoardAfterPuzzle) {
      const first = Position.fromFEN(startFen).moveFromText(pz.solution[0]);
      shell.showBoard(startFen, {
        flip: me === 1,
        label: first ? `Puzzle position · solution ${Position.fromFEN(startFen).san(first)}` : 'Puzzle position',
        highlight: first ? [first.from, first.to] : [],
      });
    }
    if (i < puzzles.length - 1) {
      shell.setPad('next');
      await shell.say('Say next when you are ready.');
      await waitNext(shell);
    }
  }
  return res;
}
