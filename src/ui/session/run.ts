// Starts a session (drill, puzzles or game), then shows the result and records path progress.
import { SessionShell } from './shell.ts';
import { runExercise } from './exercise.ts';
import { runPuzzles } from './puzzle.ts';
import { lastGameRecordId, runGame } from './game.ts';
import { EXERCISES } from '../../training/exercises.ts';
import { STEPS, describeResult, recordStepAttempt } from '../../training/path.ts';
import type { Launch, SessionResult } from '../../training/types.ts';
import { isAbort, voice } from '../../voice/speech.ts';
import { h } from '../dom.ts';
import { botLevel } from '../../chess/bot.ts';
import { POSITION_LEVELS, GAME_LEVELS } from '../../training/puzzlegen.ts';
import { recommendations } from '../../training/weakness.ts';

let active: SessionShell | null = null;
let onDone: (() => void) | null = null;

export function setSessionDoneHandler(fn: () => void): void {
  onDone = fn;
}

export function launchTitle(l: Launch): string {
  if (l.type === 'exercise') return EXERCISES[l.exercise].title;
  if (l.type === 'puzzles') {
    const names = l.levels.map((lv) => (l.source === 'game' ? GAME_LEVELS[lv]?.label : POSITION_LEVELS[lv]?.label)).filter(Boolean);
    return `${l.source === 'game' ? 'Game puzzles' : 'Blindfold puzzles'}${names.length === 1 ? ` · ${names[0]}` : ''}`;
  }
  return l.boards > 1 ? `${l.boards}-board simul vs ${botLevel(l.level).label}` : `Blindfold game vs ${botLevel(l.level).label}`;
}

export async function startSession(launch: Launch, stepId?: string): Promise<void> {
  if (active) return;
  voice.unlock();
  const step = stepId ? STEPS.find((s) => s.id === stepId) : undefined;
  const shell = new SessionShell(step ? step.title : launchTitle(launch));
  active = shell;
  const prevRecord = lastGameRecordId();
  let res: SessionResult | null = null;
  let aborted = false;
  try {
    if (launch.type === 'exercise') res = await runExercise(shell, launch);
    else if (launch.type === 'puzzles') res = await runPuzzles(shell, launch);
    else res = await runGame(shell, launch, stepId);
  } catch (e) {
    if (!isAbort(e)) {
      console.error(e);
      shell.note(`Something went wrong: ${(e as Error).message}`, 'bad');
    }
    aborted = true;
  }
  voice.abort();
  shell.aborted = false;

  const passedNow = step && res && !aborted ? recordStepAttempt(step.id, res) : false;
  const passed = step && res && !aborted ? step.pass(res) : false;
  const content = h('div', { class: 'result' });
  if (aborted) {
    content.append(
      h('h2', {}, launch.type === 'game' ? 'Game stopped' : 'Session stopped'),
      h('p', { class: 'muted' }, step ? 'Unfinished attempts do not count towards the step.' : 'Progress so far has been saved to your stats.'),
    );
    const id = launch.type === 'game' ? lastGameRecordId() : '';
    if (id && id !== prevRecord) content.append(h('p', {}, h('a', { class: 'btn', href: `#/review/${id}`, onclick: () => close() }, 'Review the game so far →')));
  } else if (res) {
    if (step) {
      content.append(
        h('div', { class: `result-badge ${passed ? 'pass' : 'fail'}` }, passed ? (passedNow ? '🏆 Step complete!' : '✓ Goal met') : 'Not yet'),
        h('h2', {}, step.title),
        h('p', {}, describeResult(res)),
        h('p', { class: 'muted' }, `Goal: ${step.goal}`),
      );
      if (passedNow) {
        const next = STEPS[STEPS.indexOf(step) + 1];
        content.append(h('p', { class: 'good' }, next ? `Unlocked: ${next.title}` : 'You completed the whole path. You are ready for a real 3-board blindfold simul!'));
        try {
          voice.beep('done');
          void voice.speak(next ? `Step complete! Next up: ${next.title}.` : 'You completed the final step. Congratulations!');
        } catch {
          /* ignore */
        }
      } else if (!passed) {
        void voice.speak('Not quite there yet. Have a look at the result, and try again when you are ready.');
      }
    } else {
      content.append(h('h2', {}, aborted ? 'Game stopped' : 'Session complete'), h('p', {}, describeResult(res)));
    }
    if (res.type === 'game') {
      const id = lastGameRecordId();
      if (id && id !== prevRecord) content.append(h('p', {}, h('a', { class: 'btn', href: `#/review/${id}`, onclick: () => close() }, 'Review the game' + (res.boards.length > 1 ? 's' : '') + ' →')));
    }
    const recs = recommendations(2);
    if (recs.length) {
      content.append(
        h('h3', {}, 'Your weakest areas right now'),
        h(
          'ul',
          { class: 'rec-list' },
          recs.map((r) => h('li', {}, h('strong', {}, `${r.area.name} (${r.score.score})`), ' – ', r.area.tip)),
        ),
      );
    }
  }
  const close = () => {
    shell.close();
    active = null;
    onDone?.();
  };
  content.append(
    h(
      'div',
      { class: 'result-actions' },
      h(
        'button',
        {
          class: 'btn',
          type: 'button',
          onclick: () => {
            close();
            void startSession(launch, stepId);
          },
        },
        'Again',
      ),
      h('button', { class: 'btn primary', type: 'button', onclick: close }, 'Done'),
    ),
  );
  shell.showResult(content);
  shell.onExit = close;
}

export function sessionActive(): boolean {
  return !!active;
}
