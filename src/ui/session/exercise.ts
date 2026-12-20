// Runs a drill session: a fixed number of rounds, or a timed sprint (launch.sprintSec).
import { EXERCISES, checkAnswer, makeRoundPicker } from '../../training/exercises.ts';
import type { Expected, Question, Round } from '../../training/exercises.ts';
import type { ExerciseResult, Launch } from '../../training/types.ts';
import { parseCommand } from '../../voice/parse.ts';
import type { CommandName } from '../../voice/parse.ts';
import { voice } from '../../voice/speech.ts';
import { addEvent, data, save } from '../../store.ts';
import { defaultRng } from '../../util/rng.ts';
import type { Rng } from '../../util/rng.ts';
import type { SessionShell } from './shell.ts';

const HOW: Record<Expected['kind'], string> = {
  color: 'Say light or dark.',
  yesno: 'Say yes or no.',
  number: 'Say a number.',
  square: 'Say a square, like e4.',
  squareOrNone: 'Say a square, like e4, or none.',
  piece: 'Say the piece, like white knight, or empty.',
};

/** Commands that are never a valid answer, so they are handled before the answer is checked. */
const SESSION_COMMANDS: readonly CommandName[] = ['pause', 'resume', 'slower', 'faster', 'repeat', 'solution', 'exit', 'help'];

/** The session command in what was heard, if any (the first alternative that is one wins). */
export function sessionCommand(alts: readonly string[]): CommandName | null {
  for (const a of alts) {
    const cmd = parseCommand(a)?.cmd;
    if (cmd && SESSION_COMMANDS.includes(cmd)) return cmd;
  }
  return null;
}

/**
 * Stopwatch for thinking time. It only runs between start() and stop() (while the app waits for
 * an answer), and not while the session is paused, so speech and pauses never count.
 */
export class AnswerClock {
  private ms = 0;
  private last = 0;
  private running = false;
  private readonly isPaused: () => boolean;

  constructor(isPaused: () => boolean) {
    this.isPaused = isPaused;
  }

  /** Account for the time since the last call. Call it regularly so a pause is noticed promptly. */
  tick(): void {
    const now = performance.now();
    if (this.running && !this.isPaused()) this.ms += now - this.last;
    this.last = now;
  }

  start(): void {
    this.tick();
    this.running = true;
  }

  stop(): void {
    this.tick();
    this.running = false;
  }

  reset(): void {
    this.tick();
    this.ms = 0;
  }

  get elapsed(): number {
    this.tick();
    return this.ms;
  }
}

export interface ExerciseOptions {
  /** Random source for the questions (tests pass a seeded one). */
  rng?: Rng;
}

export async function runExercise(shell: SessionShell, launch: Extract<Launch, { type: 'exercise' }>, opts: ExerciseOptions = {}): Promise<ExerciseResult> {
  const def = EXERCISES[launch.exercise];
  const res: ExerciseResult = { type: 'exercise', complete: false, total: 0, correct: 0, avgMs: 0 };
  const sprintSec = def.sprintable && launch.sprintSec && launch.sprintSec > 0 ? launch.sprintSec : 0;
  const sprintMs = sprintSec * 1000;
  const singles = def.questionsPerRound === 1;
  const totalQ = launch.rounds * def.questionsPerRound;
  const nextRound = makeRoundPicker(def, launch.level, opts.rng ?? defaultRng);
  const question = new AnswerClock(() => shell.paused); // the current question
  const sprint = new AnswerClock(() => shell.paused); // the whole sprint
  let timeSum = 0;
  let timeUp = false;
  let waiting = false;
  let recap: string[] | null = null;

  const sprintProgress = (): void => {
    const left = Math.max(0, Math.ceil((sprintMs - sprint.elapsed) / 1000));
    shell.setProgress(`${left}s left · ${res.correct} correct`);
  };
  // Keeps the clocks honest about pauses, shows the countdown and ends the sprint on time.
  const ticker = setInterval(() => {
    question.tick();
    if (!sprintSec) return;
    sprintProgress();
    if (waiting && !timeUp && sprint.elapsed >= sprintMs) {
      timeUp = true;
      voice.abort(); // ends the pending wait for an answer
    }
  }, 200);

  /** Ask one question and wait for the verdict: true/false, or null when the sprint ran out. */
  const ask = async (round: Round, q: Question): Promise<boolean | null> => {
    const full = round.repeatIntro ? [...round.intro, q.prompt] : [q.prompt];
    recap = full;
    shell.setPad(q.expected.kind);
    await shell.say(q.prompt);
    question.reset();
    for (;;) {
      let alts: string[];
      question.start();
      sprint.start();
      waiting = true;
      try {
        alts = await shell.input();
      } catch (e) {
        if (timeUp && !shell.aborted) return null;
        throw e;
      } finally {
        waiting = false;
        question.stop();
        sprint.stop();
      }
      if (timeUp) return null;
      const cmd = sessionCommand(alts);
      if (cmd === 'exit') {
        shell.abort();
        await shell.pause(0); // throws: the session is over
      } else if (cmd === 'solution') {
        return false;
      } else if (cmd === 'repeat') {
        await shell.say(full);
        if (!sprintSec) question.reset();
      } else if (cmd === 'pause') {
        await shell.pauseSession();
        await shell.say(full); // ask again: the pause may have been long
        if (!sprintSec) question.reset();
      } else if (cmd === 'slower' || cmd === 'faster') {
        shell.nudgeRate(cmd === 'slower' ? -0.1 : 0.1);
        save();
        await shell.say(cmd === 'slower' ? 'Slower.' : 'Faster.');
      } else if (cmd === 'help') {
        await shell.say(`${HOW[q.expected.kind]} Say repeat to hear the question again, or "I don't know" to skip. You can also say pause, slower or faster.`);
      } else if (cmd !== 'resume') {
        for (const a of alts) {
          const ok = checkAnswer(q.expected, a);
          if (ok !== null) return ok;
        }
        await shell.say(`Sorry, I didn't get that. ${HOW[q.expected.kind]}`);
      }
    }
  };

  const record = (q: Question, ok: boolean): void => {
    const ms = question.elapsed;
    res.total++;
    timeSum += ms;
    if (ok) res.correct++;
    addEvent(def.area, ok, 1, ok ? undefined : `${def.title}: ${q.prompt} (${q.answerText})`);
    if (q.fastSec && ok) addEvent('speed', ms <= q.fastSec * 1000, 1);
    voice.beep(ok ? 'good' : 'bad');
  };

  shell.onResume = () => recap;
  shell.setChips([
    { label: 'Repeat', cmd: 'repeat' },
    { label: "Don't know", cmd: 'solution' },
  ]);
  try {
    const firstTime = !data.exercises[def.id]?.sessions;
    if (sprintSec) {
      sprintProgress();
      await shell.say(`${def.title} sprint. ${sprintSec} seconds. Go.`);
      while (!timeUp) {
        const round = nextRound();
        const q = round.questions[0];
        const ok = await ask(round, q);
        if (ok === null) break;
        record(q, ok);
        sprintProgress();
        if (ok) shell.note(`✓ ${q.answerText}`, 'good');
        else await shell.say(q.answerText, 'bad');
        if (sprint.elapsed >= sprintMs) timeUp = true;
      }
      recap = null;
      shell.setPad(null);
      shell.setProgress(`Time · ${res.correct} correct`);
      const key = `${def.id}:${launch.level}`;
      const prev = data.sprints[key];
      const best = prev?.best ?? 0;
      const isBest = res.correct > best;
      data.sprints[key] = { best: Math.max(best, res.correct), t: isBest ? Date.now() : (prev?.t ?? Date.now()), runs: (prev?.runs ?? 0) + 1 };
      res.sprint = { seconds: sprintSec, best, isBest };
      res.complete = true;
      save();
      voice.beep('done');
      await shell.say(`Time. ${res.correct} correct.${isBest && best > 0 ? ' A new best.' : ''}`);
    } else {
      await shell.say(firstTime ? `${def.title}. ${def.description}` : `${def.title}.`);
      for (let r = 0; r < launch.rounds; r++) {
        const round = nextRound();
        shell.hideBoard();
        recap = null;
        if (round.intro.length) {
          shell.setPad(null);
          shell.setProgress(singles ? `Question ${res.total + 1} of ${totalQ} · listen` : `Round ${r + 1} of ${launch.rounds} · listen`);
          await shell.pause(400);
          await shell.say(round.intro);
        }
        for (let qi = 0; qi < round.questions.length; qi++) {
          const q = round.questions[qi];
          shell.setProgress(singles ? `Question ${res.total + 1} of ${totalQ}` : `Round ${r + 1} of ${launch.rounds} · question ${qi + 1} of ${round.questions.length}`);
          const ok = (await ask(round, q)) === true;
          record(q, ok);
          if (!ok) await shell.say(q.answerText, 'bad');
          else if (!singles) await shell.say('Correct.', 'good');
          else shell.note(`✓ ${q.answerText}`, 'good');
        }
        recap = null;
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
      res.complete = res.total >= totalQ;
    }
  } finally {
    clearInterval(ticker);
    shell.onResume = null;
    res.avgMs = res.total ? timeSum / res.total : 0;
    // Also runs when the user leaves mid-session: what was answered still counts.
    if (res.total) {
      const st = (data.exercises[def.id] ??= { attempts: 0, correct: 0, timeMs: 0, sessions: 0, bestAccuracy: 0 });
      st.attempts += res.total;
      st.correct += res.correct;
      st.timeMs += timeSum;
      st.sessions++;
      if (!sprintSec && res.complete) st.bestAccuracy = Math.max(st.bestAccuracy, res.correct / res.total);
      save();
    }
  }
  return res;
}

/** Wait for "next" (anything but a session command continues). */
export async function waitNext(shell: SessionShell): Promise<void> {
  for (;;) {
    const cmd = sessionCommand(await shell.input());
    if (cmd === 'exit') {
      shell.abort();
      await shell.pause(0);
    } else if (cmd === 'pause') {
      await shell.pauseSession();
      const back = shell.onResume?.();
      if (back) await shell.say(back);
    } else if (cmd === 'slower' || cmd === 'faster') {
      shell.nudgeRate(cmd === 'slower' ? -0.1 : 0.1);
      save();
      await shell.say(cmd === 'slower' ? 'Slower.' : 'Faster.');
    } else if (cmd !== 'resume') {
      return;
    }
  }
}
