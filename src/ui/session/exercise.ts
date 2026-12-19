// Runs a drill session (square colours, diagonals, knight, checks, memory, tracking, two boards).
import { EXERCISES, checkAnswer } from '../../training/exercises.ts';
import type { Expected } from '../../training/exercises.ts';
import type { ExerciseResult, Launch } from '../../training/types.ts';
import { parseCommand } from '../../voice/parse.ts';
import { voice } from '../../voice/speech.ts';
import { addEvent, data, save } from '../../store.ts';
import { defaultRng } from '../../util/rng.ts';
import type { SessionShell } from './shell.ts';

const HOW: Record<Expected['kind'], string> = {
  color: 'Say light or dark.',
  yesno: 'Say yes or no.',
  number: 'Say a number.',
  square: 'Say a square, like e4.',
  squareOrNone: 'Say a square, like e4, or none.',
  piece: 'Say the piece, like white knight, or empty.',
};

export async function runExercise(shell: SessionShell, launch: Extract<Launch, { type: 'exercise' }>): Promise<ExerciseResult> {
  const def = EXERCISES[launch.exercise];
  const res: ExerciseResult = { type: 'exercise', complete: false, total: 0, correct: 0, avgMs: 0 };
  let timeSum = 0;
  const singles = def.questionsPerRound === 1;
  const totalQ = launch.rounds * def.questionsPerRound;
  shell.setChips([
    { label: 'Repeat', cmd: 'repeat' },
    { label: "Don't know", cmd: 'solution' },
  ]);
  try {
    await shell.say(`${def.title}. ${def.description}`);
    for (let r = 0; r < launch.rounds; r++) {
      const round = def.makeRound(defaultRng, launch.level);
      shell.hideBoard();
      if (round.intro.length) {
        shell.setPad(null);
        shell.setProgress(`Round ${r + 1} of ${launch.rounds} · listen`);
        await shell.pause(400);
        await shell.say(round.intro);
      }
      for (let qi = 0; qi < round.questions.length; qi++) {
        const q = round.questions[qi];
        shell.setProgress(singles ? `Question ${res.total + 1} of ${totalQ}` : `Round ${r + 1} of ${launch.rounds} · question ${qi + 1} of ${round.questions.length}`);
        shell.setPad(q.expected.kind);
        await shell.say(q.prompt);
        let t0 = performance.now();
        let ok: boolean | null = null;
        while (ok === null) {
          const alts = await shell.input();
          for (const a of alts) {
            ok = checkAnswer(q.expected, a);
            if (ok !== null) break;
          }
          if (ok !== null) break;
          const cmd = parseCommand(alts[0]);
          if (cmd?.cmd === 'repeat') {
            await shell.say(q.prompt);
            t0 = performance.now();
          } else if (cmd?.cmd === 'solution') {
            ok = false;
          } else if (cmd?.cmd === 'exit') {
            shell.abort();
          } else if (cmd?.cmd === 'help') {
            await shell.say(`${HOW[q.expected.kind]} Say repeat to hear the question again, or "I don't know" to skip.`);
          } else {
            await shell.say(`Sorry, I didn't get that. ${HOW[q.expected.kind]}`);
          }
        }
        const ms = performance.now() - t0;
        res.total++;
        timeSum += ms;
        if (ok) res.correct++;
        addEvent(def.area, ok, 1, ok ? undefined : `${def.title}: ${q.prompt} (${q.answerText})`);
        if (q.fastSec) addEvent('speed', ok && ms <= q.fastSec * 1000, 1);
        if (ok) {
          voice.beep('good');
          if (!singles) await shell.say('Correct.', 'good');
          else shell.note(`✓ ${q.answerText}`, 'good');
        } else {
          voice.beep('bad');
          await shell.say(q.answerText, 'bad');
        }
      }
      if (round.reveal?.length) {
        if (round.reveal.length === 1) shell.showBoard(round.reveal[0].fen, { label: round.reveal[0].label });
        else shell.showBoards(round.reveal);
        if (r < launch.rounds - 1) {
          shell.setPad('next');
          await shell.say('Here is the position. Say next to continue.');
          await waitNext(shell);
        }
      }
    }
  } finally {
    res.avgMs = res.total ? timeSum / res.total : 0;
    res.complete = res.total >= totalQ;
    if (res.total) {
      const st = (data.exercises[def.id] ??= { attempts: 0, correct: 0, timeMs: 0, sessions: 0, bestAccuracy: 0 });
      st.attempts += res.total;
      st.correct += res.correct;
      st.timeMs += timeSum;
      st.sessions++;
      if (res.total >= totalQ) st.bestAccuracy = Math.max(st.bestAccuracy, res.correct / res.total);
      save();
    }
  }
  return res;
}

export async function waitNext(shell: SessionShell): Promise<void> {
  for (;;) {
    const alts = await shell.input();
    const cmd = parseCommand(alts[0]);
    if (cmd?.cmd === 'exit') shell.abort();
    return;
  }
}
