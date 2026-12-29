// A lesson before a drill: a few cards with a board, then practice that does not count.
import { ALL_SQUARES, isLightSquare, sqName } from '../../chess/board.ts';
import { checkAnswer } from '../../training/exercises.ts';
import { LESSONS, colourReason, markedSquares } from '../../training/lessons.ts';
import type { ExerciseId } from '../../training/exercises.ts';
import { voice } from '../../voice/speech.ts';
import { data, save } from '../../store.ts';
import { pick } from '../../util/rng.ts';
import { sessionCommand } from './exercise.ts';
import type { SessionShell } from './shell.ts';

const EMPTY = '8/8/8/8/8/8/8/8 w - - 0 1';
/** Right answers in a row that end the practice. */
const STREAK = 4;

export async function runLesson(shell: SessionShell, id: ExerciseId): Promise<void> {
  const lesson = LESSONS[id];
  if (!lesson) return;
  const wasDark = shell.eyesClosed;
  if (wasDark) shell.setEyesClosed(false); // there is something to look at
  let current = '';

  // The words are always shown here, also when the text is turned off for the drills.
  const say = (text: string, kind: 'app' | 'good' | 'bad' = 'app'): Promise<void> => shell.say(text, kind, { prompt: text });
  const board = (squares: number[]): void => shell.showBoard(EMPTY, { marks: squares.map((sq) => ({ sq, color: 'var(--accent)' })) });

  /** Say something and wait for the answer. Null: the user wants to skip the rest. */
  const ask = async (text: string, kind: 'app' | 'good' | 'bad' = 'app'): Promise<string[] | null> => {
    current = text;
    await say(text, kind);
    for (;;) {
      const alts = await shell.input();
      if (alts.some((a) => /^\s*skip\b/i.test(a))) return null;
      const cmd = sessionCommand(alts);
      if (cmd === 'exit') {
        shell.abort();
        await shell.pause(0); // throws: the session is over
      } else if (cmd === 'pause') {
        await shell.pauseSession();
        await say(text, kind);
      } else if (cmd === 'slower' || cmd === 'faster') {
        shell.nudgeRate(cmd === 'slower' ? -0.1 : 0.1);
        save();
        await say(text, kind);
      } else if (cmd === 'repeat' || cmd === 'help') await say(text, kind);
      else if (cmd !== 'resume') return alts;
    }
  };

  const teach = async (): Promise<void> => {
    for (const [i, card] of lesson.cards.entries()) {
      shell.setProgress(`Lesson · ${i + 1} of ${lesson.cards.length}`);
      shell.setPad('next');
      board(markedSquares(card));
      if (!(await ask(card.text))) return;
    }
    let streak = 0;
    let last = -1;
    let intro = 'Now you. This is practice, it does not count. ';
    while (streak < STREAK) {
      shell.setProgress(`Practice · ${streak} of ${STREAK} in a row`);
      const s = pick(ALL_SQUARES.filter((x) => x !== last));
      last = s;
      shell.hideBoard();
      shell.setPad('color');
      const question = `${sqName(s)}: light or dark?`;
      let ok: boolean | null = null;
      for (let text = intro + question; ok === null; text = `Say light or dark. ${question}`) {
        const alts = await ask(text);
        if (!alts) return;
        ok = sessionCommand(alts) === 'solution' ? false : (alts.map((a) => checkAnswer({ kind: 'color', value: isLightSquare(s) ? 'light' : 'dark' }, a)).find((r) => r !== null) ?? null);
      }
      intro = '';
      streak = ok ? streak + 1 : 0;
      shell.setProgress(`Practice · ${streak} of ${STREAK} in a row`);
      voice.beep(ok ? 'good' : 'bad');
      shell.setPad('next');
      board([s]);
      if (!(await ask(`${ok ? 'Right.' : 'Not quite.'} ${colourReason(s)}`, ok ? 'good' : 'bad'))) return;
    }
    shell.hideBoard();
    shell.setProgress('Lesson done');
    shell.setPad('next');
    await ask('You have got it. Now the real thing, without the board. Be quick: the time counts too.');
  };

  shell.onResume = () => (current ? [current] : null);
  shell.setChips([
    { label: 'Repeat', cmd: 'repeat' },
    { label: 'Skip the lesson', cmd: 'skip' },
  ]);
  shell.setLesson(true);
  try {
    await teach();
    data.lessons[id] = Date.now();
    save();
  } finally {
    shell.onResume = null;
    shell.setLesson(false);
  }
  shell.hideBoard();
  shell.setPad(null);
  if (wasDark) shell.setEyesClosed(true);
}
